import type { BrowserLocks, LockContext, WriteGuard } from '../concurrency/lock-types.ts'
import { DatabaseManager, StorageFailure, type TransactionAccess } from '../database/database.ts'
import { createCandidateGenerator } from '../identity/id-generator.ts'
import { key, reserveCandidate, scopeKey, withRegistryLock } from '../identity/persistent-id-generator.ts'
import { contractError, fail, ok, type AsyncResult, type Result } from '../result/result.ts'
import { inspectImageMetadata } from './image-metadata.ts'
import { validateMaterialPinReceipt, validateScope } from '../validation/scope-validator.ts'
import {hasMaterialReferenceInTransaction} from '../repository/material-reference-checks.ts'

type Scope = {projectId:string}
type Command = Scope & {idempotencyKey:string;actorId:string}
export type MaterialRef = {id:string;uri:string;mediaType:string|null;mock:boolean}
export type ActualMetadata = {width:number|null;height:number|null;format:string|null;sizeBytes:number|null}
export type MaterialMetadata = {projectId:string;materialId:string;uri:string;originalFileName:string|null;mediaType:string|null;sizeBytes:number;sha256:string;actual:ActualMetadata;mock:boolean;state:'temporary'|'pinned';createdAt:string}
export type MaterialSaved = {ref:MaterialRef;metadata:MaterialMetadata}
export type MaterialPinReceipt = {readonly projectId:string;readonly operationId:string;readonly materialId:string;readonly idempotencyKey:string;readonly payloadHash:string;readonly committedAt:string}
export type MaterialStageReceipt = Readonly<{projectId:string;rootOperationId:string;subOperationId:string;materialId:string;idempotencyKey:string;payloadHash:string;committedAt:string}>
export type PreparedMaterialStage = {bytes:Blob;saved:MaterialSaved;receipt:MaterialStageReceipt;commandKey:string}
export interface MaterialStorage {
  save(c:Command & {bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean}):AsyncResult<MaterialSaved>
  prepareCanvasImportStage(c:Command & {bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean;ref:MaterialRef;rootOperationId:string;subOperationId:string;idempotencyKey:string}):AsyncResult<PreparedMaterialStage>
  getCanvasImportStage(q:Scope & {operationId:string;subOperationId:string;materialId:string}):AsyncResult<{saved:MaterialSaved;receipt:MaterialStageReceipt}>
  get(q:Scope & {ref:MaterialRef}):AsyncResult<Blob>
  exists(q:Scope & {ref:MaterialRef}):AsyncResult<boolean>
  getMetadata(q:Scope & {ref:MaterialRef}):AsyncResult<MaterialMetadata>
  pin(c:Command & {ref:MaterialRef;operationId:string}):AsyncResult<{metadata:MaterialMetadata;receipt:MaterialPinReceipt}>
  getPinReceipt(q:Scope & {operationId:string;materialId:string}):AsyncResult<MaterialPinReceipt|null>
  deleteTemporary(c:Command & {ref:MaterialRef}):AsyncResult<{deleted:boolean}>
  cleanupPinned(c:Command & {ref:MaterialRef;operationId:string;assetId:string}):AsyncResult<{deleted:boolean;referenced:boolean}>
}
type BlobRecord={materialId:string;projectId:string;blob:Blob}
type CommandReceipt={commandKey:string;payloadHash:string;result:unknown;committedAt:string}
type PinRecord=MaterialPinReceipt & {receiptKey:string}
type LegacyMaterialMetadata=Omit<MaterialMetadata,'originalFileName'> & {originalFileName?:string|null}
const valid=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0
const raise=(code:'VALIDATION_ERROR'|'PROJECT_MISMATCH'|'MATERIAL_MISSING'|'MATERIAL_REFERENCED'|'IDEMPOTENCY_CONFLICT'|'CORRUPT_DATA'|'RECOVERY_REQUIRED',message:string):never=>{throw new StorageFailure(contractError(code,message,false))}
const base64url=(value:string)=>{const bytes=new TextEncoder().encode(value);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
export const materialUri=(projectId:string,id:string):string=>`forge-material:///p/${base64url(projectId)}/${id}`
async function sha256(data:BufferSource):Promise<string>{const hash=await crypto.subtle.digest('SHA-256',data);return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')}
async function payload(parts:unknown[]):Promise<string>{return sha256(new TextEncoder().encode(JSON.stringify(parts)))}
const cmdKey=(projectId:string,operation:string,idempotencyKey:string)=>key(projectId,'MaterialStorage',operation,idempotencyKey)
const pinKey=(projectId:string,operationId:string,materialId:string)=>key(projectId,operationId,materialId)
export const assetDeletionReceiptKey=(projectId:string,operationId:string)=>key(projectId,'AssetService','permanent_delete',operationId)
const stageSaveKey=(projectId:string,operationId:string)=>cmdKey(projectId,'canvasImportStage',`${operationId}:materialStage`)
function validateProject(projectId:string):void {if(!validateScope({kind:'project',projectId}).ok)raise('VALIDATION_ERROR','项目标识无效。')}
function validateCommand(c:Command):void {validateProject(c.projectId);if(!valid(c.actorId)||!valid(c.idempotencyKey))raise('VALIDATION_ERROR','命令参数无效。')}
function validateRef(projectId:string,ref:MaterialRef):void {
  validateProject(projectId)
  if(!ref||!valid(ref.id)||typeof ref.uri!=='string'||!(ref.mediaType===null||typeof ref.mediaType==='string')||typeof ref.mock!=='boolean'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ref.id))raise('VALIDATION_ERROR','素材引用无效。')
  if(ref.uri!==materialUri(projectId,ref.id)) {
    if(ref.uri.startsWith('forge-material:///p/')&&ref.uri.endsWith(`/${ref.id}`))raise('PROJECT_MISMATCH','素材项目归属不匹配。')
    raise('VALIDATION_ERROR','素材 URI 无效。')
  }
}
async function load(tx:TransactionAccess,projectId:string,ref:MaterialRef):Promise<{metadata:MaterialMetadata;blob:Blob}> {
  const stored=await tx.get<LegacyMaterialMetadata>('material_metadata',ref.id)
  const data=await tx.get<BlobRecord>('materials',ref.id)
  if(stored?.projectId && stored.projectId!==projectId)raise('PROJECT_MISMATCH','素材项目归属不匹配。')
  if(data?.projectId && data.projectId!==projectId)raise('PROJECT_MISMATCH','素材项目归属不匹配。')
  if(!stored||!data||!(data.blob instanceof Blob))return raise('MATERIAL_MISSING','素材不存在或已丢失，请从备份重新导入。')
  const metadata:MaterialMetadata={...stored,originalFileName:stored.originalFileName??null}
  const dimension=(v:unknown)=>v===null||(Number.isSafeInteger(v)&&Number(v)>0)
  if(!(metadata.originalFileName===null||typeof metadata.originalFileName==='string')||metadata.materialId!==ref.id||metadata.uri!==ref.uri||metadata.mediaType!==ref.mediaType||metadata.mock!==ref.mock||!['temporary','pinned'].includes(metadata.state)||!Number.isSafeInteger(metadata.sizeBytes)||metadata.sizeBytes<=0||metadata.sizeBytes!==data.blob.size||!metadata.actual||metadata.actual.sizeBytes!==metadata.sizeBytes||!dimension(metadata.actual.width)||!dimension(metadata.actual.height)||!(metadata.actual.format===null||typeof metadata.actual.format==='string')||typeof metadata.createdAt!=='string'||!Number.isFinite(Date.parse(metadata.createdAt))||typeof metadata.sha256!=='string'||!/^[0-9a-f]{64}$/.test(metadata.sha256))return raise('CORRUPT_DATA','素材元数据损坏，请从备份恢复。')
  return {metadata,blob:data.blob}
}
function sameStageMetadata(a:MaterialMetadata,b:MaterialMetadata):boolean{return a.projectId===b.projectId&&a.materialId===b.materialId&&a.uri===b.uri&&a.originalFileName===b.originalFileName&&a.mediaType===b.mediaType&&a.sizeBytes===b.sizeBytes&&a.sha256===b.sha256&&a.mock===b.mock&&a.state===b.state&&a.createdAt===b.createdAt&&a.actual.width===b.actual.width&&a.actual.height===b.actual.height&&a.actual.format===b.actual.format&&a.actual.sizeBytes===b.actual.sizeBytes}
async function receipt(tx:TransactionAccess,commandKey:string,hash:string,legacyHash?:string):Promise<CommandReceipt|undefined>{const old=await tx.get<CommandReceipt>('command_receipts',commandKey);if(old&&(old.commandKey!==commandKey||typeof old.payloadHash!=='string'||!/^[a-f0-9]{64}$/.test(old.payloadHash)||!valid(old.committedAt)||!old.result||typeof old.result!=='object'))raise('CORRUPT_DATA','素材命令收据损坏。');if(old&&old.payloadHash!==hash&&old.payloadHash!==legacyHash)raise('IDEMPOTENCY_CONFLICT','幂等键对应不同的素材输入。');return old}
function failure(cause:unknown):Result<never>{if(cause instanceof StorageFailure)return fail(cause.detail);return fail(contractError('STORAGE_UNAVAILABLE','素材操作失败，已保留原数据。',true,{cause}))}
export function createMaterialStorage(config:{db:DatabaseManager;guard:WriteGuard;context:LockContext;locks?:BrowserLocks|null;fault?:(point:string,operationId:string)=>void;journalCheck?:(projectId:string,operationId:string,materialId:string)=>AsyncResult<boolean>;referenceCheck?:(projectId:string,materialId:string)=>AsyncResult<boolean>}):MaterialStorage {
  const {db,guard,context}=config
  const locks=config.locks===undefined?(typeof navigator==='undefined'?null:navigator.locks??null):config.locks
  const scope=(projectId:string)=>({kind:'project' as const,projectId})
  return {
    async save(c){
      try {
        validateCommand(c);if(!(c.bytes instanceof Blob)||c.bytes.size===0||!(c.fileName===null||typeof c.fileName==='string'&&c.fileName.length>0)||!(c.mediaType===null||typeof c.mediaType==='string')||typeof c.mock!=='boolean')raise('VALIDATION_ERROR','素材输入无效或内容为空。')
        const permission=guard.check(context,scope(c.projectId));if(!permission.ok)return permission
        const bytes=await c.bytes.arrayBuffer(),digest=await sha256(bytes),actual=inspectImageMetadata(new Uint8Array(bytes),c.bytes.size)
        const hash=await payload(['save',c.projectId,c.actorId,digest,c.bytes.size,c.bytes.type,c.fileName,c.mediaType,c.mock])
        const legacyHash=c.fileName===null?await payload(['save',c.projectId,c.actorId,digest,c.bytes.size,c.bytes.type,c.mediaType,c.mock]):undefined
        for(let attempt=0;attempt<3;attempt++){
        const proposed=createCandidateGenerator().candidate({namespace:'material'});if(!proposed.ok)return proposed
        const saved=await withRegistryLock(guard,context,scope(c.projectId),locks,()=>db.transaction(['id_registry','materials','material_metadata','command_receipts'],'readwrite',async tx=>{
          const commandKey=cmdKey(c.projectId,'save',c.idempotencyKey),prior=await receipt(tx,commandKey,hash,legacyHash)
          if(prior){const old=prior.result as MaterialSaved;if(!old.ref||!old.metadata) return raise('CORRUPT_DATA','素材保存收据损坏。');validateRef(c.projectId,old.ref);const current=await load(tx,c.projectId,old.ref),oldName=(old.metadata as LegacyMaterialMetadata).originalFileName??null;if(old.metadata.projectId!==c.projectId||old.metadata.materialId!==old.ref.id||old.metadata.uri!==old.ref.uri||old.metadata.sha256!==current.metadata.sha256||old.metadata.sizeBytes!==current.metadata.sizeBytes||old.metadata.state!=='temporary'||oldName!==c.fileName||prior.payloadHash===legacyHash&&c.fileName!==null)return raise('CORRUPT_DATA','素材保存收据损坏。');return {ref:old.ref,metadata:current.metadata}}
          const allocated=await reserveCandidate(tx,{scope:scope(c.projectId),namespace:'material',candidate:proposed.value,idempotencyKey:`MaterialStorage:save:${c.idempotencyKey}`,actorId:c.actorId,payloadHash:hash})
          const ref:MaterialRef={id:allocated.id,uri:materialUri(c.projectId,allocated.id),mediaType:c.mediaType,mock:c.mock}
          const metadata:MaterialMetadata={projectId:c.projectId,materialId:ref.id,uri:ref.uri,originalFileName:c.fileName,mediaType:c.mediaType,sizeBytes:c.bytes.size,sha256:digest,actual,mock:c.mock,state:'temporary',createdAt:new Date().toISOString()}
          const result={ref,metadata}
          await tx.add('materials',{materialId:ref.id,projectId:c.projectId,blob:c.bytes} satisfies BlobRecord)
          await tx.add('material_metadata',metadata)
          await tx.add('command_receipts',{commandKey,payloadHash:hash,result,committedAt:metadata.createdAt} satisfies CommandReceipt)
          return result
        },{context,scope:scope(c.projectId)}))
        if(saved.ok||saved.error.code!=='ID_COLLISION'||attempt===2)return saved
        }
        return fail(contractError('ID_COLLISION','素材 ID 重复。',true))
      } catch(cause){return failure(cause)}
    },
    async prepareCanvasImportStage(c){
      try {
        validateCommand(c);validateRef(c.projectId,c.ref)
        if(!(c.bytes instanceof Blob)||c.bytes.size===0||!(c.fileName===null||typeof c.fileName==='string'&&c.fileName.length>0)||!(c.mediaType===null||typeof c.mediaType==='string')||typeof c.mock!=='boolean'||!valid(c.rootOperationId)||!valid(c.subOperationId)||!valid(c.idempotencyKey)||c.ref.mediaType!==c.mediaType||c.ref.mock!==c.mock)raise('VALIDATION_ERROR','素材导入阶段参数无效。')
        const permission=guard.check(context,scope(c.projectId));if(!permission.ok)return permission
        const buffer=await c.bytes.arrayBuffer(),digest=await sha256(buffer),actual=inspectImageMetadata(new Uint8Array(buffer),c.bytes.size),createdAt=new Date().toISOString()
        const metadata:MaterialMetadata={projectId:c.projectId,materialId:c.ref.id,uri:c.ref.uri,originalFileName:c.fileName,mediaType:c.mediaType,sizeBytes:c.bytes.size,sha256:digest,actual,mock:c.mock,state:'temporary',createdAt}
        const idempotencyKey=`${c.rootOperationId}:materialStage`,hash=await payload(['canvasImportStage',c.projectId,c.actorId,c.rootOperationId,c.subOperationId,c.ref.id,c.ref.uri,c.fileName,c.mediaType,c.mock,c.bytes.size,digest])
        const receipt:MaterialStageReceipt={projectId:c.projectId,rootOperationId:c.rootOperationId,subOperationId:c.subOperationId,materialId:c.ref.id,idempotencyKey,payloadHash:hash,committedAt:createdAt}
        return ok({bytes:c.bytes,saved:{ref:c.ref,metadata},receipt,commandKey:cmdKey(c.projectId,'canvasImportStage',idempotencyKey)})
      } catch(cause){return failure(cause)}
    },
    async getCanvasImportStage(q){
      try {
        validateProject(q.projectId);if(!valid(q.operationId)||!valid(q.subOperationId)||!valid(q.materialId))raise('VALIDATION_ERROR','素材阶段收据查询参数无效。')
        const ck=stageSaveKey(q.projectId,q.operationId)
        const result=await db.transaction(['operation_journal','command_receipts','materials','material_metadata'],'readonly',async tx=>{
          const row=await tx.get<CommandReceipt>('command_receipts',ck),journal=await tx.get<{operationKey:string;scopeKey:string;operation:{id:string;actorId:string;projectId:string|null;targetProjectId:string;commandScope:{kind:'global'|'project';projectId?:string};service:string;operationName:string;targets:{repository:string;aggregateId:string}[];input:unknown}}>('operation_journal',key(scopeKey({kind:'project',projectId:q.projectId}),q.operationId))
          return {row,journal}
        })
        if(!result.ok)return result
        const {row,journal}=result.value
        if(!row)return fail(contractError('RECOVERY_REQUIRED','素材阶段收据不存在。',false,{recoveryId:q.operationId}))
        if(!journal)return raise('PROJECT_MISMATCH','素材阶段与导入根操作不匹配。')
        if(journal.operation.id!==q.operationId||journal.operation.projectId!==q.projectId||journal.operation.targetProjectId!==q.projectId||journal.operation.commandScope.kind!=='project'||journal.operation.commandScope.projectId!==q.projectId||journal.operation.service!=='CanvasService'||journal.operation.operationName!=='importMaterial'||!journal.operation.targets.some(t=>t.repository==='material'&&t.aggregateId===q.materialId)||!journal.operation.targets.some(t=>t.repository==='canvas'))raise('PROJECT_MISMATCH','素材阶段与导入根操作不匹配。')
        const rootInput=journal.operation.input as {kind?:string;materialRef?:MaterialRef;fileName?:string|null;mediaType?:string|null;mock?:boolean;sizeBytes?:number;sha256?:string;subOperationIds?:{materialStage?:string}}
        const savedResult=row.result as {saved?:MaterialSaved;receipt?:MaterialStageReceipt}
        const receiptValue=savedResult?.receipt
        if(row.commandKey!==ck||!receiptValue||receiptValue.rootOperationId!==q.operationId||receiptValue.subOperationId!==q.subOperationId||receiptValue.materialId!==q.materialId||receiptValue.projectId!==q.projectId||receiptValue.idempotencyKey!==`${q.operationId}:materialStage`||!/^[a-f0-9]{64}$/.test(receiptValue.payloadHash)||!savedResult.saved?.ref||!savedResult.saved.metadata||rootInput.kind!=='canvas.materialImport'||rootInput.materialRef?.id!==q.materialId||rootInput.fileName!==savedResult.saved.metadata.originalFileName||rootInput.mediaType!==savedResult.saved.metadata.mediaType||rootInput.sizeBytes!==savedResult.saved.metadata.sizeBytes||rootInput.sha256!==savedResult.saved.metadata.sha256||rootInput.mock!==savedResult.saved.metadata.mock||rootInput.subOperationIds?.materialStage!==q.subOperationId)return fail(contractError('CORRUPT_DATA','素材阶段收据损坏，已保留原记录。',false,{recoveryId:q.operationId}))
        const expectedHash=await payload(['canvasImportStage',q.projectId,journal.operation.actorId,q.operationId,q.subOperationId,q.materialId,savedResult.saved.ref.uri,rootInput.fileName,rootInput.mediaType,rootInput.mock,rootInput.sizeBytes,rootInput.sha256])
        if(receiptValue.payloadHash!==expectedHash)return fail(contractError('CORRUPT_DATA','素材阶段 payload hash 与根操作不匹配。',false,{recoveryId:q.operationId}))
        const loaded=await db.transaction(['materials','material_metadata'],'readonly',tx=>load(tx,q.projectId,savedResult.saved!.ref));if(!loaded.ok)return loaded
        const digest=await sha256(await loaded.value.blob.arrayBuffer())
        if(digest!==loaded.value.metadata.sha256||digest!==savedResult.saved.metadata.sha256||loaded.value.metadata.materialId!==q.materialId||!sameStageMetadata(savedResult.saved.metadata,loaded.value.metadata))return fail(contractError('CORRUPT_DATA','素材阶段摘要或元数据校验失败。',false,{recoveryId:q.operationId}))
        return ok({saved:{ref:savedResult.saved.ref,metadata:loaded.value.metadata},receipt:receiptValue})
      } catch(cause){return failure(cause)}
    },
    async get(q){
      try{validateRef(q.projectId,q.ref);const r=await db.transaction(['materials','material_metadata'],'readonly',tx=>load(tx,q.projectId,q.ref));if(!r.ok)return r
        if(await sha256(await r.value.blob.arrayBuffer())!==r.value.metadata.sha256)return fail(contractError('CORRUPT_DATA','素材摘要校验失败，请从备份恢复。',false))
        return ok(r.value.blob)
      }catch(cause){return failure(cause)}
    },
    async exists(q){try{validateRef(q.projectId,q.ref);const r=await db.transaction(['materials','material_metadata'],'readonly',tx=>load(tx,q.projectId,q.ref));return r.ok?ok(true):r.error.code==='MATERIAL_MISSING'?ok(false):r}catch(cause){return failure(cause)}},
    async getMetadata(q){try{validateRef(q.projectId,q.ref);const r=await db.transaction(['materials','material_metadata'],'readonly',tx=>load(tx,q.projectId,q.ref));return r.ok?ok(r.value.metadata):r}catch(cause){return failure(cause)}},
    async pin(c){
      try{validateCommand(c);validateRef(c.projectId,c.ref);if(!valid(c.operationId))raise('VALIDATION_ERROR','操作 ID 无效。')
        const permission=guard.check(context,scope(c.projectId));if(!permission.ok)return permission
        if(!config.journalCheck)return fail(contractError('RECOVERY_REQUIRED','尚无法确认操作日志，素材不会固定。',false,{recoveryId:c.operationId}))
        const journal=await config.journalCheck(c.projectId,c.operationId,c.ref.id);if(!journal.ok)return journal;if(!journal.value)return fail(contractError('RECOVERY_REQUIRED','未找到有效的操作日志，素材不会固定。',false,{recoveryId:c.operationId}))
        const checked=await db.transaction(['materials','material_metadata'],'readonly',tx=>load(tx,c.projectId,c.ref));if(!checked.ok)return checked
        if(await sha256(await checked.value.blob.arrayBuffer())!==checked.value.metadata.sha256)return fail(contractError('CORRUPT_DATA','素材摘要校验失败，请从备份恢复。',false))
        const hash=await payload(['pin',c.projectId,c.actorId,c.operationId,c.ref.id,c.ref.uri,c.ref.mediaType,c.ref.mock])
        return db.transaction(['materials','material_metadata','material_pin_receipts','command_receipts'],'readwrite',async tx=>{
          const ck=cmdKey(c.projectId,'pin',c.idempotencyKey),pk=pinKey(c.projectId,c.operationId,c.ref.id)
          const previous=await receipt(tx,ck,hash),existing=await tx.get<PinRecord>('material_pin_receipts',pk)
          if(existing){const checked=validateMaterialPinReceipt(existing,c.projectId);if(!checked.ok)throw new StorageFailure(checked.error);if(existing.idempotencyKey!==c.idempotencyKey||existing.payloadHash!==hash)raise('IDEMPOTENCY_CONFLICT','素材固定操作与已有收据冲突。')}
          if(previous){if(!existing)return raise('CORRUPT_DATA','素材固定收据缺失。');const {metadata}=await load(tx,c.projectId,c.ref),saved=previous.result as {metadata:MaterialMetadata;receipt:MaterialPinReceipt};if(metadata.state!=='pinned'||!saved.metadata||!saved.receipt||saved.metadata.materialId!==metadata.materialId||saved.metadata.projectId!==metadata.projectId||saved.metadata.state!=='pinned'||saved.receipt.projectId!==existing.projectId||saved.receipt.operationId!==existing.operationId||saved.receipt.materialId!==existing.materialId||saved.receipt.idempotencyKey!==existing.idempotencyKey||saved.receipt.payloadHash!==existing.payloadHash||saved.receipt.committedAt!==existing.committedAt)return raise('CORRUPT_DATA','素材固定状态或命令收据损坏。');return saved}
          if(existing) return raise('CORRUPT_DATA','素材命令收据缺失。')
          const {metadata}=await load(tx,c.projectId,c.ref),pinned={...metadata,state:'pinned' as const}
          const pin:MaterialPinReceipt={projectId:c.projectId,operationId:c.operationId,materialId:c.ref.id,idempotencyKey:c.idempotencyKey,payloadHash:hash,committedAt:new Date().toISOString()}
          const result={metadata:pinned,receipt:pin}
          await tx.put('material_metadata',pinned)
          await tx.add('material_pin_receipts',{...pin,receiptKey:pk} satisfies PinRecord)
          await tx.add('command_receipts',{commandKey:ck,payloadHash:hash,result,committedAt:pin.committedAt} satisfies CommandReceipt)
          return result
        },{context,scope:scope(c.projectId),operationId:c.operationId})
      }catch(cause){return failure(cause)}
    },
    async getPinReceipt(q){try{validateProject(q.projectId);if(!valid(q.operationId)||!valid(q.materialId))raise('VALIDATION_ERROR','收据查询参数无效。');const r=await db.transaction(['material_pin_receipts','material_metadata'],'readonly',async tx=>{const metadata=await tx.get<MaterialMetadata>('material_metadata',q.materialId);if(metadata&&metadata.projectId!==q.projectId)return raise('PROJECT_MISMATCH','素材项目归属不匹配。');return tx.get<PinRecord>('material_pin_receipts',pinKey(q.projectId,q.operationId,q.materialId))});if(!r.ok)return r;if(!r.value)return ok(null);const check=validateMaterialPinReceipt(r.value,q.projectId);if(!check.ok)return check;if(r.value.operationId!==q.operationId||r.value.materialId!==q.materialId||!valid(r.value.idempotencyKey)||!valid(r.value.committedAt)||!/^[a-f0-9]{64}$/.test(r.value.payloadHash))return raise('CORRUPT_DATA','素材固定收据损坏。');const {receiptKey:unused,...value}=r.value;void unused;return ok(value)}catch(cause){return failure(cause)}},
    async cleanupPinned(c){
      try{validateCommand(c);validateRef(c.projectId,c.ref);if(!valid(c.operationId)||!valid(c.assetId))raise('VALIDATION_ERROR','永久删除操作参数无效。')
        const permission=guard.check(context,scope(c.projectId));if(!permission.ok)return permission
        const hash=await payload(['cleanupPinned',c.projectId,c.actorId,c.operationId,c.assetId,c.ref]),ck=cmdKey(c.projectId,'cleanupPinned',c.idempotencyKey)
        return db.transaction(['projects','assets','canvas_documents','tasks','workflow_definitions','workflow_executions','review_records','export_records','operation_journal','materials','material_metadata','material_pin_receipts','command_receipts'],'readwrite',async tx=>{
          const old=await receipt(tx,ck,hash);if(old){const result=old.result as {deleted:boolean;referenced:boolean};if(typeof result.deleted!=='boolean'||typeof result.referenced!=='boolean')return raise('CORRUPT_DATA','素材清理收据损坏。');return result}
          const root=await tx.get<{operation:{id:string;projectId:string;targetProjectId:string;service:string;operationName:string;state:string;input:{assetId?:string;materials?:MaterialRef[]}}}>('operation_journal',key(scopeKey(scope(c.projectId)),c.operationId))
          const marker=await tx.get<{projectId:string;assetId:string;operationId:string}>('command_receipts',assetDeletionReceiptKey(c.projectId,c.operationId))
          if(!root||root.operation.id!==c.operationId||root.operation.projectId!==c.projectId||root.operation.targetProjectId!==c.projectId||root.operation.service!=='AssetService'||root.operation.operationName!=='permanent_delete'||root.operation.state!=='domain_committed'||root.operation.input.assetId!==c.assetId||!root.operation.input.materials?.some(ref=>ref.id===c.ref.id&&ref.uri===c.ref.uri)||!marker||marker.projectId!==c.projectId||marker.assetId!==c.assetId||marker.operationId!==c.operationId)return raise('RECOVERY_REQUIRED','缺少已提交资产删除的可信日志和收据。')
          if(await tx.get('assets',c.assetId))return raise('RECOVERY_REQUIRED','资产仍存在，拒绝清理素材。')
          const referenced=await hasMaterialReferenceInTransaction(tx,c.ref.id,c.operationId)
          if(referenced){const result={deleted:false,referenced:true};await tx.add('command_receipts',{commandKey:ck,payloadHash:hash,result,committedAt:new Date().toISOString()} satisfies CommandReceipt);return result}
          const metadata=await tx.get<MaterialMetadata>('material_metadata',c.ref.id),data=await tx.get<BlobRecord>('materials',c.ref.id)
          if(!metadata||!data)return raise('CORRUPT_DATA','素材或元数据缺失，无法确认清理状态。')
          await load(tx,c.projectId,c.ref);if(metadata.state!=='pinned')return raise('VALIDATION_ERROR','正式清理仅接受已固定素材。')
          const pins=await tx.getAllFromIndex<PinRecord>('material_pin_receipts','materialId',c.ref.id)
          for(const pin of pins){const checked=validateMaterialPinReceipt(pin,pin.projectId);if(!checked.ok||pin.materialId!==c.ref.id||pin.projectId!==c.projectId||typeof pin.receiptKey!=='string')return raise('CORRUPT_DATA','素材固定收据损坏；保留素材待检查。')}
          config.fault?.('material.cleanupPinned.before-delete',c.operationId)
          await tx.delete('materials',c.ref.id);config.fault?.('material.cleanupPinned.after-blob-delete',c.operationId)
          await tx.delete('material_metadata',c.ref.id);config.fault?.('material.cleanupPinned.after-metadata-delete',c.operationId)
          for(const pin of pins)await tx.delete('material_pin_receipts',pin.receiptKey)
          config.fault?.('material.cleanupPinned.after-pin-receipts-delete',c.operationId)
          const result={deleted:true,referenced:false};await tx.add('command_receipts',{commandKey:ck,payloadHash:hash,result,committedAt:new Date().toISOString()} satisfies CommandReceipt);return result
        },{context,scope:scope(c.projectId),operationId:c.operationId})
      }catch(cause){return failure(cause)}
    },
    async deleteTemporary(c){
      try{validateCommand(c);validateRef(c.projectId,c.ref);const permission=guard.check(context,scope(c.projectId));if(!permission.ok)return permission
        const hash=await payload(['deleteTemporary',c.projectId,c.actorId,c.ref.id,c.ref.uri,c.ref.mediaType,c.ref.mock]),ck=cmdKey(c.projectId,'deleteTemporary',c.idempotencyKey)
        const before=await db.transaction(['materials','material_metadata','command_receipts'],'readonly',async tx=>({old:await receipt(tx,ck,hash),metadata:await tx.get<MaterialMetadata>('material_metadata',c.ref.id),data:await tx.get<BlobRecord>('materials',c.ref.id)}));if(!before.ok)return before
        if(before.value.old){const previous=before.value.old.result as {deleted:boolean};return typeof previous.deleted==='boolean'?ok(previous):raise('CORRUPT_DATA','素材清理收据损坏。')}
        if(before.value.metadata||before.value.data){
          if((before.value.metadata&&before.value.metadata.projectId!==c.projectId)||(before.value.data&&before.value.data.projectId!==c.projectId))return fail(contractError('PROJECT_MISMATCH','素材项目归属不匹配。',false))
          if(!before.value.metadata||!before.value.data)return fail(contractError('CORRUPT_DATA','素材记录不完整，请恢复而非删除。',false))
          const validated=await db.transaction(['materials','material_metadata'],'readonly',tx=>load(tx,c.projectId,c.ref));if(!validated.ok)return validated
          if(before.value.metadata.state==='pinned')return fail(contractError('MATERIAL_REFERENCED','已固定素材不可清理。',false))
          if(!config.referenceCheck)return fail(contractError('RECOVERY_REQUIRED','尚无法验证资产、画布和未完成操作的引用；保留素材。',false))
          const refs=await config.referenceCheck(c.projectId,c.ref.id);if(!refs.ok)return refs;if(refs.value)return fail(contractError('MATERIAL_REFERENCED','素材仍被引用。',false))
        }
        return db.transaction(['materials','material_metadata','command_receipts','material_pin_receipts'],'readwrite',async tx=>{
          const prior=await receipt(tx,ck,hash);if(prior){const previous=prior.result as {deleted:boolean};if(typeof previous.deleted!=='boolean')return raise('CORRUPT_DATA','素材清理收据损坏。');return previous}
          const metadata=await tx.get<MaterialMetadata>('material_metadata',c.ref.id),data=await tx.get<BlobRecord>('materials',c.ref.id)
          if((metadata&&metadata.projectId!==c.projectId)||(data&&data.projectId!==c.projectId))return raise('PROJECT_MISMATCH','素材项目归属不匹配。')
          if(metadata?.state==='pinned')return raise('MATERIAL_REFERENCED','已固定素材不可清理。')
          if(await tx.getFromIndex<PinRecord>('material_pin_receipts','materialId',c.ref.id))return raise('MATERIAL_REFERENCED','素材存在固定收据，不可清理。')
          if((metadata&&!data)||(!metadata&&data))return raise('CORRUPT_DATA','素材记录不完整，请恢复而非删除。')
          if(metadata)await load(tx,c.projectId,c.ref)
          if(metadata){await tx.delete('materials',c.ref.id);await tx.delete('material_metadata',c.ref.id)}
          const result={deleted:!!metadata};await tx.add('command_receipts',{commandKey:ck,payloadHash:hash,result,committedAt:new Date().toISOString()} satisfies CommandReceipt);return result
        },{context,scope:scope(c.projectId)})
      }catch(cause){return failure(cause)}
    },
  }
}
