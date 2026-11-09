import type {LockContext,WriteGuard} from '../concurrency/lock-types.ts'
import {DatabaseManager,StorageFailure,type Store,type TransactionAccess} from '../database/database.ts'
import {key,scopeKey,type Allocation} from '../identity/persistent-id-generator.ts'
import type {IdScope} from '../identity/id-types.ts'
import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import {validateProjectCommandOperation,validateScope} from '../validation/scope-validator.ts'
import type {CommandReceipt,JournalKey,JournalQuery,ProjectCommandOperation,Page} from './contract.ts'
import {assetDeletionReceiptKey,type PreparedMaterialStage} from '../material/material-storage.ts'

type JournalRow={operationKey:string;commandKey:string;scopeKey:string;operation:ProjectCommandOperation}
const str=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0
const error=(code:'VALIDATION_ERROR'|'PROJECT_MISMATCH'|'NOT_FOUND'|'IDEMPOTENCY_CONFLICT'|'INVALID_TRANSITION'|'CORRUPT_DATA'|'RECOVERY_REQUIRED',message:string,recoveryId?:string)=>new StorageFailure(contractError(code,message,false,{recoveryId}))
const canonical=(x:unknown):string=>{if(Array.isArray(x))return `[${x.map(canonical).join(',')}]`;if(x&&typeof x==='object')return `{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${canonical((x as Record<string,unknown>)[k])}`).join(',')}}`;return JSON.stringify(x)}
const payloadHash=async(value:unknown):Promise<string>=>{const bytes=new TextEncoder().encode(JSON.stringify(value)),digest=await crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')}
const json=(x:unknown):boolean=>x===null||typeof x==='string'||typeof x==='boolean'||(typeof x==='number'&&Number.isFinite(x))||(Array.isArray(x)&&x.every(json))||(!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.values(x).every(json))
const operationKey=(s:IdScope,id:string)=>key(scopeKey(s),id)
const commandKey=(s:IdScope,service:string,name:string,idempotency:string)=>key(scopeKey(s),service,name,idempotency)
const validTypes=['project_directory','project','canvas','material','asset','task','workflow','review','export']
function validate(op:ProjectCommandOperation,scope:IdScope):void {
  const scoped=validateProjectCommandOperation(op);if(!scoped.ok)throw new StorageFailure(scoped.error)
  if(canonical(op.commandScope)!==canonical(scope))throw error('PROJECT_MISMATCH','日志作用域不匹配。')
  if(!str(op.id)||!str(op.service)||!str(op.operationName)||!str(op.actorId)||!str(op.idempotencyKey)||!str(op.payloadHash)||!str(op.createdAt)||!Number.isFinite(Date.parse(op.createdAt))||!json(op.input)||!json(op.resultSnapshot)||!Array.isArray(op.targets)||op.targets.some(t=>!t||!validTypes.includes(t.repository)||!str(t.aggregateId))||!['prepared','domain_committed','completed','aborted'].includes(op.state)||!(op.domainReceiptOperationId===null||str(op.domainReceiptOperationId)))throw error('VALIDATION_ERROR','日志结构无效。')
  if(scope.kind==='global'){
    if(op.service!=='ProjectService'||op.operationName!=='create')throw error('VALIDATION_ERROR','全局日志只允许创建项目。')
    if(!op.targets.some(target=>target.repository==='project'&&target.aggregateId===op.targetProjectId)||!op.targets.some(target=>target.repository==='project_directory'&&target.aggregateId==='directory'))throw error('PROJECT_MISMATCH','全局创建日志必须声明目标项目及项目目录。')
  }
}
const storesByTarget:Record<string,Store[]>={project:['projects'],canvas:['canvas_documents'],material:['material_metadata'],asset:['assets'],task:['tasks'],workflow:['workflow_definitions','workflow_executions'],review:['review_records'],export:['export_records']}
async function checkTargets(tx:TransactionAccess,op:ProjectCommandOperation):Promise<void>{
  for(const target of op.targets){
    if(target.repository==='project_directory'){if(op.commandScope.kind!=='global')throw error('PROJECT_MISMATCH','项目日志不能修改全局目录。');continue}
    for(const store of storesByTarget[target.repository]??[]){const record=await tx.get<{projectId?:string;id?:string}>(store,target.aggregateId);if(record){const project=store==='projects'?record.id:record.projectId;if(project!==op.targetProjectId)throw error('PROJECT_MISMATCH','日志目标属于其他项目。')}}
  }
}
export function createOperationJournalRepository(config:{db:DatabaseManager;guard:WriteGuard;context:LockContext}) {
 const {db,guard,context}=config
 const stores:Store[]=['operation_journal','id_registry','project_directory','projects','canvas_documents','materials','material_metadata','command_receipts','material_pin_receipts','assets','tasks','workflow_definitions','workflow_executions','review_records','export_records']
 const check=(scope:IdScope)=>{const v=validateScope(scope);if(!v.ok)throw new StorageFailure(v.error)}
 const catchError=(cause:unknown)=>fail(cause instanceof StorageFailure?cause.detail:contractError('VALIDATION_ERROR','日志参数无效。',false,{cause}))
 return {
  async prepare(c:{scope:IdScope;operation:ProjectCommandOperation}):AsyncResult<ProjectCommandOperation>{
   try{check(c.scope);validate(c.operation,c.scope);if(c.operation.state!=='prepared'||c.operation.domainReceiptOperationId!==null||c.operation.resultSnapshot!==null)throw error('VALIDATION_ERROR','新日志必须为 prepared。')
    const permission=guard.check(context,c.scope);if(!permission.ok)return permission
    if(c.scope.kind==='global'){const project=guard.check(context,{kind:'project',projectId:c.operation.targetProjectId});if(!project.ok)return project}
    return db.transaction(stores,'readwrite',async tx=>{
      const sk=scopeKey(c.scope),op=c.operation,ck=commandKey(c.scope,op.service,op.operationName,op.idempotencyKey),id=operationKey(c.scope,op.id)
      const previous=await tx.getFromIndex<JournalRow>('operation_journal','commandKey',ck)
      if(previous){validate(previous.operation,c.scope);const comparable=(value:ProjectCommandOperation)=>({...value,state:'prepared',domainReceiptOperationId:null,resultSnapshot:null,createdAt:''});if(previous.operation.payloadHash!==op.payloadHash||canonical(comparable(previous.operation))!==canonical(comparable(op)))throw error('IDEMPOTENCY_CONFLICT','幂等键与原命令不同。');return previous.operation}
      if(await tx.get<JournalRow>('operation_journal',id))throw error('IDEMPOTENCY_CONFLICT','operationId 已使用。')
      const allocated=await tx.get<Allocation>('id_registry',key('operation',op.id));if(!allocated||allocated.id!==op.id||allocated.scopeKey!==sk)throw error('VALIDATION_ERROR','operationId 尚未按作用域分配。')
      await checkTargets(tx,op)
      await tx.add('operation_journal',{operationKey:id,commandKey:ck,scopeKey:sk,operation:op} satisfies JournalRow)
      return op
    },{context,scope:c.scope,operationId:c.operation.id})
   }catch(cause){return catchError(cause)}
  },
  async prepareWithMaterialStage(c:{scope:Extract<IdScope,{kind:'project'}>;operation:ProjectCommandOperation;stage:PreparedMaterialStage}):AsyncResult<ProjectCommandOperation>{
   try{
    check(c.scope);validate(c.operation,c.scope)
    const op=c.operation,stage=c.stage,ref=stage?.saved?.ref,metadata=stage?.saved?.metadata,receipt=stage?.receipt
    if(op.state!=='prepared'||op.domainReceiptOperationId!==null||op.resultSnapshot!==null||op.service!=='CanvasService'||op.operationName!=='importMaterial'||!ref||!metadata||!receipt||!(stage.bytes instanceof Blob))throw error('VALIDATION_ERROR','Canvas 素材导入根操作无效。')
    const input=op.input as Record<string,unknown>,documentId=input.documentId,subIds=input.subOperationIds as Record<string,unknown>|undefined,recordedRef=input.materialRef as Record<string,unknown>|undefined
    if(typeof documentId!=='string'||!Array.isArray(op.targets)||!op.targets.some(t=>t.repository==='canvas'&&t.aggregateId===documentId)||!op.targets.some(t=>t.repository==='material'&&t.aggregateId===ref.id)||!recordedRef||recordedRef.id!==ref.id||recordedRef.uri!==ref.uri||recordedRef.mediaType!==ref.mediaType||recordedRef.mock!==ref.mock||subIds?.materialStage!==receipt.subOperationId||receipt.rootOperationId!==op.id||receipt.projectId!==c.scope.projectId||receipt.materialId!==ref.id||metadata.projectId!==c.scope.projectId||metadata.materialId!==ref.id||metadata.uri!==ref.uri||metadata.originalFileName!==input.fileName||metadata.mediaType!==ref.mediaType||metadata.sizeBytes!==stage.bytes.size||metadata.mock!==ref.mock||metadata.state!=='temporary'||stage.bytes.size<=0||!/^([a-f0-9]{64})$/.test(metadata.sha256)||!Number.isSafeInteger(metadata.sizeBytes)||!metadata.actual||metadata.actual.sizeBytes!==metadata.sizeBytes||metadata.sha256!==(input.sha256 as string))throw error('PROJECT_MISMATCH','暂存素材与 Canvas 导入根操作的项目、目标或元数据不匹配。')
    const expectedStageKey=key(c.scope.projectId,'MaterialStorage','canvasImportStage',receipt.idempotencyKey)
    const expectedStageHash=await payloadHash(['canvasImportStage',c.scope.projectId,op.actorId,op.id,receipt.subOperationId,ref.id,ref.uri,input.fileName,input.mediaType,input.mock,input.sizeBytes,input.sha256])
    if(receipt.idempotencyKey!==`${op.id}:materialStage`||stage.commandKey!==expectedStageKey||!str(receipt.subOperationId)||!/^([a-f0-9]{64})$/.test(receipt.payloadHash)||receipt.payloadHash!==expectedStageHash||!str(receipt.committedAt)||!Number.isFinite(Date.parse(receipt.committedAt)))throw error('VALIDATION_ERROR','素材阶段收据或稳定子操作 ID 无效。')
    const permission=guard.check(context,c.scope);if(!permission.ok)return permission
    const sk=scopeKey(c.scope),operationKey=key(sk,op.id),journalCommandKey=commandKey(c.scope,op.service,op.operationName,op.idempotencyKey),stageCommandKey=stage.commandKey
    return db.transaction(stores,'readwrite',async tx=>{
      const previous=await tx.getFromIndex<JournalRow>('operation_journal','commandKey',journalCommandKey)
      if(previous){
        validate(previous.operation,c.scope)
        const comparable=(value:ProjectCommandOperation)=>({...value,state:'prepared',domainReceiptOperationId:null,resultSnapshot:null,createdAt:''})
        if(previous.operation.payloadHash!==op.payloadHash||canonical(comparable(previous.operation))!==canonical(comparable(op)))throw error('IDEMPOTENCY_CONFLICT','Canvas 导入幂等键与原操作不同。',op.id)
        const saved=await tx.get<CommandReceipt>('command_receipts',stageCommandKey),blob=await tx.get<{materialId:string;projectId:string;blob:Blob}>('materials',ref.id),meta=await tx.get<{projectId:string;sha256:string}>('material_metadata',ref.id)
        if(!saved||!blob||!meta||blob.projectId!==c.scope.projectId||meta.projectId!==c.scope.projectId||meta.sha256!==metadata.sha256||saved.payloadHash!==receipt.payloadHash)throw error('CORRUPT_DATA','已有 Canvas 导入日志缺少对应素材阶段记录。',previous.operation.id)
        return previous.operation
      }
      if(await tx.get<JournalRow>('operation_journal',operationKey))throw error('IDEMPOTENCY_CONFLICT','Canvas 导入 operationId 已被占用。')
      const operationAllocation=await tx.get<{idKey:string;id:string;scopeKey:string}>('id_registry',key('operation',op.id)),materialAllocation=await tx.get<{idKey:string;id:string;scopeKey:string}>('id_registry',key('material',ref.id))
      if(!operationAllocation||operationAllocation.id!==op.id||operationAllocation.scopeKey!==sk||!materialAllocation||materialAllocation.id!==ref.id||materialAllocation.scopeKey!==sk)throw error('VALIDATION_ERROR','导入根操作或素材 ID 尚未在当前项目正式分配。')
      await checkTargets(tx,op)
      const oldStage=await tx.get<CommandReceipt>('command_receipts',stageCommandKey),oldBlob=await tx.get('materials',ref.id),oldMetadata=await tx.get('material_metadata',ref.id)
      if(oldStage||oldBlob||oldMetadata)throw error('CORRUPT_DATA','发现未关联的素材暂存冲突，保留原始记录。',op.id)
      await tx.add('operation_journal',{operationKey,commandKey:journalCommandKey,scopeKey:sk,operation:op} satisfies JournalRow)
      await tx.add('materials',{materialId:ref.id,projectId:c.scope.projectId,blob:stage.bytes})
      await tx.add('material_metadata',metadata)
      await tx.add('command_receipts',{commandKey:stageCommandKey,payloadHash:receipt.payloadHash,result:{saved:stage.saved,receipt},committedAt:receipt.committedAt})
      return op
    },{context,scope:c.scope,operationId:op.id})
   }catch(cause){return catchError(cause)}
  },
  async get(q:JournalQuery):AsyncResult<ProjectCommandOperation>{
   try{check(q.scope);if(!str(q.operationId))throw error('VALIDATION_ERROR','操作 ID 无效。');const r=await db.transaction(['operation_journal'],'readonly',tx=>tx.get<JournalRow>('operation_journal',operationKey(q.scope,q.operationId)));if(!r.ok)return r;if(!r.value)return fail(error('NOT_FOUND','操作日志不存在。').detail);validate(r.value.operation,q.scope);return ok(r.value.operation)}catch(cause){return catchError(cause)}
  },
  async findByKey(q:JournalKey):AsyncResult<ProjectCommandOperation|null>{
   try{check(q.scope);if(!str(q.service)||!str(q.operationName)||!str(q.idempotencyKey))throw error('VALIDATION_ERROR','日志查询参数无效。');const r=await db.transaction(['operation_journal'],'readonly',tx=>tx.getFromIndex<JournalRow>('operation_journal','commandKey',commandKey(q.scope,q.service,q.operationName,q.idempotencyKey)));if(!r.ok)return r;if(!r.value)return ok(null);validate(r.value.operation,q.scope);return ok(r.value.operation)}catch(cause){return catchError(cause)}
  },
  async listPending(q:{scope:IdScope;cursor?:string}):AsyncResult<Page<ProjectCommandOperation>>{
   try{check(q.scope);const r=await db.transaction(['operation_journal'],'readonly',tx=>tx.getAllFromIndex<JournalRow>('operation_journal','scopeKey',scopeKey(q.scope)));if(!r.ok)return r;const items:ProjectCommandOperation[]=[];for(const row of r.value){validate(row.operation,q.scope);if(row.operation.state==='prepared'||row.operation.state==='domain_committed')items.push(row.operation)}items.sort((a,b)=>a.id.localeCompare(b.id));return ok({items:items.filter(item=>!q.cursor||item.id>q.cursor).slice(0,50),nextCursor:items.filter(item=>!q.cursor||item.id>q.cursor).length>50?items.filter(item=>!q.cursor||item.id>q.cursor)[49].id:null})}catch(cause){return catchError(cause)}
  },
  async advance(c:{scope:IdScope;operationId:string;expectedState:ProjectCommandOperation['state'];next:ProjectCommandOperation}):AsyncResult<ProjectCommandOperation>{
   try{check(c.scope);validate(c.next,c.scope);if(c.operationId!==c.next.id)throw error('VALIDATION_ERROR','操作 ID 不匹配。');const permission=guard.check(context,c.scope);if(!permission.ok)return permission
    if(c.scope.kind==='global'){const p=guard.check(context,{kind:'project',projectId:c.next.targetProjectId});if(!p.ok)return p}
    return db.transaction(stores,'readwrite',async tx=>{
      const id=operationKey(c.scope,c.operationId),row=await tx.get<JournalRow>('operation_journal',id);if(!row)throw error('NOT_FOUND','操作日志不存在。');const old=row.operation;validate(old,c.scope)
      if(canonical(old)===canonical(c.next))return old
      if(old.state!==c.expectedState)throw error('INVALID_TRANSITION','日志状态已变化。')
      const immutable=(o:ProjectCommandOperation)=>({...o,state:'prepared',domainReceiptOperationId:null,resultSnapshot:null})
      if(canonical(immutable(old))!==canonical(immutable(c.next)))throw error('IDEMPOTENCY_CONFLICT','不能更改日志的命令输入。')
      const allowed:Record<ProjectCommandOperation['state'],string[]>={prepared:['domain_committed','aborted'],domain_committed:['completed'],completed:[],aborted:[]}
      if(!allowed[old.state].includes(c.next.state))throw error('INVALID_TRANSITION','不允许的日志状态转换。')
      if(c.next.state==='aborted'){
        let domainCommitted=false
        if(old.service==='AssetService'&&old.operationName==='permanent_delete'&&await tx.get('command_receipts',assetDeletionReceiptKey(old.targetProjectId,old.id)))domainCommitted=true
        if(old.service==='AgentRuntimeService'){
          const receipt=await tx.get<{projectId:string;operationId:string;payloadHash:string}>('command_receipts',commandKey(c.scope,old.service,old.operationName,old.idempotencyKey))
          if(receipt&&receipt.projectId===old.targetProjectId&&receipt.operationId===old.id&&receipt.payloadHash===old.payloadHash)domainCommitted=true
        }
        for(const target of old.targets){
          if(target.repository==='material')continue // A pin is preserved; it is not deleted by abort.
          if(target.repository==='project_directory'){const directory=await tx.get<{receipts:{operationId:string}[]}>('project_directory','directory');if(directory?.receipts.some(item=>item.operationId===old.id))domainCommitted=true;continue}
          for(const store of storesByTarget[target.repository]??[]){const row=await tx.get<{projectId?:string;id?:string;receipts?:{operationId:string}[]}>(store,target.aggregateId);if(row&&row.receipts?.some(item=>item.operationId===old.id))domainCommitted=true}
        }
        if(domainCommitted||old.domainReceiptOperationId!==null)throw error('RECOVERY_REQUIRED','已存在领域收据，操作只能向前恢复。',old.id)
        if(c.next.domainReceiptOperationId!==null||!c.next.resultSnapshot||typeof c.next.resultSnapshot!=='object'||!('error'in c.next.resultSnapshot))throw error('VALIDATION_ERROR','中止结果必须保存明确的类型化错误。')
      }
      if(c.next.state==='domain_committed'&&!str(c.next.domainReceiptOperationId))throw error('VALIDATION_ERROR','领域提交必须引用收据。')
      if(c.next.state==='completed'&&(!str(c.next.domainReceiptOperationId)||c.next.resultSnapshot===null))throw error('VALIDATION_ERROR','完成操作必须包含领域收据引用和结果快照。')
      if(old.domainReceiptOperationId!==null&&c.next.domainReceiptOperationId!==old.domainReceiptOperationId)throw error('IDEMPOTENCY_CONFLICT','不能更改领域收据引用。')
      if(c.next.state==='domain_committed'){
        let found=false
        if(old.service==='AssetService'&&old.operationName==='permanent_delete'){
          const marker=await tx.get<{projectId:string;assetId:string;operationId:string;payloadHash:string}>('command_receipts',assetDeletionReceiptKey(old.targetProjectId,old.id))
          if(marker&&marker.projectId===old.targetProjectId&&marker.operationId===old.id&&marker.payloadHash===old.payloadHash&&old.targets.some(t=>t.repository==='asset'&&t.aggregateId===marker.assetId))found=true
        }
        if(old.service==='AgentRuntimeService'){
          const receipt=await tx.get<{projectId:string;operationId:string;payloadHash:string;resultSnapshot:unknown;committedAt:string}>('command_receipts',commandKey(c.scope,old.service,old.operationName,old.idempotencyKey))
          if(receipt&&receipt.projectId===old.targetProjectId&&receipt.operationId===c.next.domainReceiptOperationId&&receipt.payloadHash===old.payloadHash&&receipt.resultSnapshot&&Number.isFinite(Date.parse(receipt.committedAt)))found=true
        }
        for(const target of old.targets){
          if(target.repository==='project_directory'){const d=await tx.get<{receipts:{operationId:string}[]}>('project_directory','directory');if(d?.receipts.some(r=>r.operationId===c.next.domainReceiptOperationId))found=true;continue}
          if(target.repository==='material'){const pins=await tx.getAllFromIndex<{operationId:string;projectId:string}>('material_pin_receipts','materialId',target.aggregateId);if(pins.some(r=>r.operationId===c.next.domainReceiptOperationId&&r.projectId===old.targetProjectId))found=true;continue}
          for(const store of storesByTarget[target.repository]??[]){if(store==='material_metadata')continue;const domain=await tx.get<{projectId:string;receipts:{operationId:string}[]}>(store,target.aggregateId);if(domain?.projectId===old.targetProjectId&&domain.receipts?.some(r=>r.operationId===c.next.domainReceiptOperationId))found=true}
        }
        if(!found)throw error('RECOVERY_REQUIRED','未找到权威领域收据。',old.id)
      }
      await tx.put('operation_journal',{...row,operation:c.next})
      return c.next
    },{context,scope:c.scope,operationId:c.operationId})
   }catch(cause){return catchError(cause)}
  },
 }
}
