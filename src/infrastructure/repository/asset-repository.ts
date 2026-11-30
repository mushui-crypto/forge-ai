import {key,scopeKey} from '../identity/persistent-id-generator.ts'
import {StorageFailure} from '../database/database.ts'
import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import {assetDeletionReceiptKey,type MaterialStorage} from '../material/material-storage.ts'
import type {Page,WriteBatch} from './contract.ts'
import type {Asset,AssetOperationReceipt,AssetSpecification,AssetVersion,CanvasDocument,CanvasObject,TaskRun,WorkflowExecution} from './domain.ts'
import {allStores,boundary,createRow,err,isDate,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,requireProject,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {same} from '../../shared/value-identity.ts'
import {validateAssetOperationReceipt} from '../validation/scope-validator.ts'
type AssetData={asset:Asset;specification:AssetSpecification;versions:AssetVersion[];assetReceipts:AssetOperationReceipt[]}
type CanvasData={document:CanvasDocument;objects:CanvasObject[]}
type TaskData={runs:TaskRun[]}
export function createAssetRepository(config:RepositoryConfig & {materials:MaterialStorage}){
 const {db,context}=config
 return {
  permanentDelete(c:{projectId:string;assetId:string;expectedRevision:number;receipt:import('./contract.ts').ProjectCommandReceipt}):AsyncResult<{assetId:string;versionIds:string[]}>{return boundary(async()=>{
   const permission=config.guard.check(context,projectScope(c.projectId));if(!permission.ok)return permission
   return db.transaction([...allStores,'command_receipts'],'readwrite',async tx=>{
    const markerKey=assetDeletionReceiptKey(c.projectId,c.receipt.operationId),marker=await tx.get<{projectId:string;assetId:string;operationId:string;payloadHash:string;result:{assetId:string;versionIds:string[]}}>('command_receipts',markerKey)
    if(marker){if(marker.projectId!==c.projectId||marker.assetId!==c.assetId||marker.operationId!==c.receipt.operationId||marker.payloadHash!==c.receipt.payloadHash)err('IDEMPOTENCY_CONFLICT','资产删除收据冲突。');return marker.result}
    if(c.receipt.service!=='AssetService'||c.receipt.operationName!=='permanent_delete')err('VALIDATION_ERROR','资产删除必须使用正式删除命令。')
    await requireProject(tx,c.projectId);await requireJournal(tx,c.receipt,c.projectId,'assets',c.assetId)
    const row=await tx.get<AggregateRow<AssetData>>('assets',c.assetId);if(!row)err('NOT_FOUND','资产不存在。');if(row!.projectId!==c.projectId)err('PROJECT_MISMATCH','资产属于其他项目。');if(row!.data.asset.revision!==c.expectedRevision)err('REVISION_CONFLICT','资产已变化。');if(!row!.data.asset.deletedAt)err('INVALID_TRANSITION','只有垃圾箱中的资产可以永久删除。')
    const root=await tx.get<{operation:{input:{assetId:string;expectedRevision:number;materials:unknown[]}}}>('operation_journal',key(scopeKey(projectScope(c.projectId)),c.receipt.operationId))
    if(!root||root.operation.input.assetId!==c.assetId||root.operation.input.expectedRevision!==c.expectedRevision||!same(root.operation.input.materials,[...new Map(row!.data.versions.map(v=>[v.material.id,v.material])).values()]))err('VALIDATION_ERROR','删除日志与资产素材清单不一致。')
    const ids=new Set([c.assetId,...row!.data.versions.map(v=>v.id)]),contains=(x:unknown):boolean=>typeof x==='string'?ids.has(x):Array.isArray(x)?x.some(contains):!!x&&typeof x==='object'&&Object.values(x).some(contains)
    const [tasks,flows,reviews,journals,assets,canvases]=await Promise.all([
     tx.getAll('tasks'),tx.getAll('workflow_executions'),tx.getAll('review_records'),
     tx.getAll('operation_journal'),tx.getAll('assets'),tx.getAll('canvas_documents')
    ])
    for(const value of tasks){const t=value as AggregateRow<{task:unknown;plan:{status:string};runs:TaskRun[]}>;if(!t?.data||!Array.isArray(t.data.runs)||!t.data.plan)err('CORRUPT_DATA','任务记录损坏，不能确认活动引用。');for(const run of t.data.runs)if(!['succeeded','failed','cancelled'].includes(run.status)&&contains(run))err('DEPENDENCY_INVALID','存在未终结的任务运行。');if(!t.data.runs.length&&t.data.plan.status!=='cancelled'&&contains(t.data.task))err('DEPENDENCY_INVALID','存在尚未结束的任务计划。')}
    const runOwners=new Map<string,{projectId:string;run:TaskRun}>()
    for(const value of tasks){const t=value as AggregateRow<{task:unknown;plan:{status:string};runs:TaskRun[]}>;if(t?.data&&Array.isArray(t.data.runs))for(const run of t.data.runs){if(runOwners.has(run.id))err('CORRUPT_DATA','TaskRun 关联到多个任务，不能确认 Workflow 活动状态。');runOwners.set(run.id,{projectId:t.projectId,run})}}
    for(const value of flows){
     const w=value as AggregateRow<WorkflowExecution|null>&{taskRunId?:string;operations?:{state:string;contextSnapshot?:unknown;taskRunId?:string}[]}
     if(!w)err('CORRUPT_DATA','Workflow 记录损坏。')
     if(w.projectId!==c.projectId)continue
     if(!w.data)err('RECOVERY_REQUIRED','存在尚未完成的工作流记录。')
     const flow=w.data!,owner=runOwners.get(flow.taskRunId)
     if(flow.projectId!==c.projectId||w.taskRunId!==flow.taskRunId||!owner||owner.projectId!==c.projectId)err('CORRUPT_DATA','Workflow 与 TaskRun 归属不一致，拒绝永久删除。')
     const active=!['succeeded','failed','cancelled'].includes(flow.status),related=contains(flow.contextSnapshot)
     if(active&&related){
      const expected:Record<string,string>={pending:'running',running:'running',paused:'paused',awaiting_review:'awaiting_approval',needs_revision:'awaiting_approval'}
      if(!expected[flow.status]||owner!.run.status!==expected[flow.status])err('RECOVERY_REQUIRED','Workflow 与 TaskRun 状态不一致，需先恢复状态后再删除。')
      err('DEPENDENCY_INVALID',flow.status==='awaiting_review'||flow.status==='needs_revision'?'存在等待人工审核的 Workflow。':'存在正在执行的 Workflow。')
     }
     for(const op of w.operations??[]){if(!op||!['prepared','execution_committed','run_linked','completed','aborted'].includes(op.state))err('CORRUPT_DATA','Workflow 操作记录损坏。');if(!['completed','aborted'].includes(op.state)&&(related||contains(op.contextSnapshot)||op.taskRunId===flow.taskRunId))err('RECOVERY_REQUIRED','Workflow 中断恢复期间不能永久删除关联资产。')}
    }
    for(const value of reviews){const r=value as AggregateRow<{review:{status:string;targetAssetId:string|null;targetVersionId:string|null}|null}>;if(!r?.data)err('CORRUPT_DATA','审核记录损坏。');if(r.data.review&&['open','committing'].includes(r.data.review.status)&&contains(r.data.review))err('DEPENDENCY_INVALID','存在待处理审核。')}
    for(const row of await tx.getAll<AggregateRow<import('./domain.ts').ExportRecord>>('export_records')){if(!row?.data||!['prepared','generating','failed','ready'].includes(row.data.status))err('CORRUPT_DATA','导出记录损坏，无法确认活动引用。');if(row.data.status!=='ready'&&contains(row.data.sourceSnapshot))err('DEPENDENCY_INVALID','存在未完成的导出。')}
    for(const value of journals){const j=value as {operation:{id:string;state:string;targets:unknown;input:unknown}};if(!j?.operation||!['prepared','domain_committed','completed','aborted'].includes(j.operation.state))err('CORRUPT_DATA','操作日志损坏。');if(j.operation.id!==c.receipt.operationId&&['prepared','domain_committed'].includes(j.operation.state)&&contains([j.operation.targets,j.operation.input]))err('DEPENDENCY_INVALID','存在未完成的关联操作。')}
    for(const value of assets){const a=value as AggregateRow<AssetData>;if(!a?.data||!a.data.specification)err('CORRUPT_DATA','资产引用无法校验。');if(a.id!==c.assetId&&a.data.specification.referenceAssetIds.includes(c.assetId))err('DEPENDENCY_INVALID','其他资产规范仍引用此资产。')}
    for(const value of canvases){const canvas=value as AggregateRow<CanvasData>;if(!canvas?.data||!Array.isArray(canvas.data.objects))err('CORRUPT_DATA','画布引用无法校验。')}
    const result={assetId:c.assetId,versionIds:row!.data.versions.map(v=>v.id)}
    await tx.delete('assets',c.assetId);await tx.add('command_receipts',{commandKey:markerKey,projectId:c.projectId,assetId:c.assetId,operationId:c.receipt.operationId,payloadHash:c.receipt.payloadHash,result,committedAt:c.receipt.committedAt});return result
   },{context,scope:projectScope(c.projectId),operationId:c.receipt.operationId})
  })},
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>lookupReceipt<AssetData>(config,'assets',q),
  getRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<AssetData>(config,'assets',q),
  async get(q:{projectId:string;assetId:string}):AsyncResult<{asset:Asset;specification:AssetSpecification;versions:AssetVersion[]}>{const r=await db.transaction(['assets'],'readonly',tx=>tx.get<AggregateRow<AssetData>>('assets',q.assetId));if(!r.ok)return r;if(!r.value)return fail(contractError('NOT_FOUND','资产不存在。',false));if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','资产属于其他项目。',false));const {asset,specification,versions}=r.value.data;return ok({asset,specification,versions})},
  async list(q:{projectId:string;cursor?:string}):AsyncResult<Page<Asset>>{const r=await db.transaction(['assets'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',q.projectId));if(!r.ok)return r;const items=r.value.map(x=>x.data.asset).sort((a,b)=>a.id.localeCompare(b.id)).filter(x=>!q.cursor||x.id>q.cursor);return ok({items:items.slice(0,50),nextCursor:items.length>50?items[49].id:null})},
  async findByCanvas(q:{projectId:string;documentId:string;objectId:string}):AsyncResult<Asset[]>{const r=await db.transaction(['assets'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<AssetData>>('assets','canvasObjectIds',q.objectId));if(!r.ok)return r;return ok(r.value.filter(x=>x.projectId===q.projectId&&x.data.asset.source.canvasDocumentId===q.documentId).map(x=>x.data.asset))},
  async getReceipt(q:{projectId:string;operationId:string}):AsyncResult<AssetOperationReceipt>{const r=await db.transaction(['assets'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',q.projectId));if(!r.ok)return r;const receipt=r.value.flatMap(x=>x.data.assetReceipts).find(x=>x.operationId===q.operationId);if(!receipt)return fail(contractError('NOT_FOUND','资产收据不存在。',false));const valid=validateAssetOperationReceipt(receipt,q.projectId);return valid.ok?ok(receipt):fail(valid.error)},
  async findReceipt(q:{projectId:string;operationName:AssetOperationReceipt['operationName'];idempotencyKey:string}):AsyncResult<AssetOperationReceipt|null>{const r=await db.transaction(['assets'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',q.projectId));return r.ok?ok(r.value.flatMap(x=>x.data.assetReceipts).find(x=>x.operationName===q.operationName&&x.idempotencyKey===q.idempotencyKey)??null):r},
  commit(b:WriteBatch<Asset|AssetSpecification|AssetVersion>&{assetReceipt:AssetOperationReceipt}):AsyncResult<number>{return boundary(async()=>{
   if(!isString(b.projectId)||!isString(b.aggregateId)||!Array.isArray(b.records)||b.deleteIds?.length)err('VALIDATION_ERROR','资产批次无效。')
   const held=config.guard.check(context,projectScope(b.projectId));if(!held.ok)return held
   const ar=b.assetReceipt,r=b.receipt
   const scopedAssetReceipt=validateAssetOperationReceipt(ar,b.projectId);if(!scopedAssetReceipt.ok)throw new StorageFailure(scopedAssetReceipt.error)
   const reviewOutputReceipt=ar?.operationName==='review_output'&&r.service==='ReviewService'&&r.operationName==='decide'
   if(!ar||ar.assetId!==b.aggregateId||ar.projectId!==b.projectId||ar.operationId!==r.operationId||ar.idempotencyKey!==r.idempotencyKey||ar.payloadHash!==r.payloadHash||ar.operationName!==r.operationName&&!reviewOutputReceipt||!same(ar.resultSnapshot,r.resultSnapshot)||!isDate(ar.committedAt))err('VALIDATION_ERROR','资产收据与命令收据不一致。')
   const incomingVersions=b.records.filter((x):x is AssetVersion=>'versionNumber'in x)
   for(const version of incomingVersions){const checked=await config.materials.get({projectId:b.projectId,ref:version.material});if(!checked.ok)return checked}
   return db.transaction(allStores,'readwrite',async tx=>{
    const old=await tx.get<AggregateRow<AssetData>>('assets',b.aggregateId),again=replay(old,b);if(again!==null){const prior=old?.data.assetReceipts.find(x=>x.operationId===ar.operationId);if(!prior||!same(prior,ar))err('IDEMPOTENCY_CONFLICT','资产收据重放不一致。');return again}
    await requireProject(tx,b.projectId);await requireJournal(tx,r,b.projectId,'assets',b.aggregateId)
    const existingAssets=await tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',b.projectId)
    if(existingAssets.some(row=>row.data.assetReceipts.some(x=>x.operationId===ar.operationId||(x.operationName===ar.operationName&&x.idempotencyKey===ar.idempotencyKey))&&!row.data.assetReceipts.some(x=>x.operationId===ar.operationId&&same(x,ar))))err('IDEMPOTENCY_CONFLICT','资产操作 ID 或幂等键已用于其他输入。')
    const assets=b.records.filter((x):x is Asset=>'specificationId'in x),specs=b.records.filter((x):x is AssetSpecification=>'referenceAssetIds'in x)
    if(assets.length>1||specs.length>1||assets.length+specs.length+incomingVersions.length!==b.records.length)err('VALIDATION_ERROR','资产记录类型重复或未知。')
    const asset=assets[0]??old?.data.asset,spec=specs[0]??old?.data.specification
    if(!asset||!spec)return err('VALIDATION_ERROR','缺少资产或规范。')
    if(asset.id!==b.aggregateId||asset.projectId!==b.projectId||spec.projectId!==b.projectId||spec.assetId!==asset.id||spec.id!==asset.specificationId||!isString(asset.name)||!isString(asset.type)||!Array.isArray(spec.referenceAssetIds)||!Array.isArray(spec.constraints)||!asset.source||!Number.isInteger(asset.revision)||!Number.isInteger(spec.revision)||!isDate(asset.createdAt)||!isDate(asset.updatedAt)||!isDate(spec.createdAt)||!isDate(spec.updatedAt))err('VALIDATION_ERROR','资产或规范无效。')
    if(!old){await requireAllocated(tx,'asset',asset.id,projectScope(b.projectId));await requireAllocated(tx,'asset_specification',spec.id,projectScope(b.projectId))}
    if(old&&asset.specificationId!==old.data.asset.specificationId)err('VALIDATION_ERROR','不能替换资产规范身份。')
    if(old&&!same(asset.source,old.data.asset.source))err('VERSION_IMMUTABLE','资产历史来源不可修改。')
    if(old&&!same(asset,old.data.asset)&&asset.revision!==old.data.asset.revision+1)err('REVISION_CONFLICT','资产修订冲突。')
    if(old&&!same(spec,old.data.specification)&&spec.revision!==old.data.specification.revision+1)err('REVISION_CONFLICT','规范修订冲突。')
    for(const id of spec.referenceAssetIds){const referenced=await tx.get<AggregateRow<AssetData>>('assets',id);if(!referenced)err('NOT_FOUND','参考资产不存在。');if(referenced!.projectId!==b.projectId)err('PROJECT_MISMATCH','参考资产属于其他项目。')}
    const versions=[...(old?.data.versions??[])]
    const initialVersionCount=versions.length
    for(const version of incomingVersions){
      if(version.projectId!==b.projectId||version.assetId!==asset.id||!isString(version.id)||!version.specificationSnapshot||version.specificationSnapshot.projectId!==b.projectId||version.specificationSnapshot.assetId!==asset.id||!version.material||!version.source||!Number.isInteger(version.versionNumber)||version.versionNumber<1)err('VALIDATION_ERROR','资产版本无效。')
      const prior=versions.find(v=>v.id===version.id);if(prior){if(!same(prior,version))err('VERSION_IMMUTABLE','历史资产版本不可修改。');continue}
      if(version.versionNumber!==versions.length+1)err('VALIDATION_ERROR','版本序号必须递增。')
      if(version.parentVersionId!==null&&!versions.some(v=>v.id===version.parentVersionId))err('VALIDATION_ERROR','父版本不存在。')
      if(version.restoredFromVersionId!==null){const source=versions.find(v=>v.id===version.restoredFromVersionId);if(!source||version.parentVersionId!==source.id||!same(version.specificationSnapshot,source.specificationSnapshot)||!same(version.material,source.material)||!same(version.actualMetadata,source.actualMetadata))err('VALIDATION_ERROR','恢复版本必须保留原快照和素材。')}
      await requireAllocated(tx,'asset_version',version.id,projectScope(b.projectId))
      const meta=await tx.get<{projectId:string;uri:string;state:string;actual:unknown}>('material_metadata',version.material.id)
      const data=await tx.get<{projectId:string}>('materials',version.material.id)
      const pin=await tx.get<{projectId:string;operationId:string}>('material_pin_receipts',key(b.projectId,r.operationId,version.material.id))
      if(!meta||!data)err('MATERIAL_MISSING','素材不存在。');if(meta!.projectId!==b.projectId||data!.projectId!==b.projectId||meta!.uri!==version.material.uri)err('PROJECT_MISMATCH','素材不属于当前项目。')
      if(meta!.state!=='pinned'||!pin||pin.projectId!==b.projectId)err('RECOVERY_REQUIRED','缺少当前操作的素材固定收据。',r.operationId)
      if(!same(version.actualMetadata,meta!.actual))err('VALIDATION_ERROR','实际素材元数据不一致。')
      versions.push(version)
    }
    if(!versions.length||!versions.some(v=>v.id===asset.currentVersionId))err('VALIDATION_ERROR','当前版本不存在。')
    if(ar.outputVersionId!==null&&!versions.some(v=>v.id===ar.outputVersionId))err('VALIDATION_ERROR','输出版本不属于该资产。')
    const appended=versions.length-initialVersionCount
    const operationRequirements:Record<AssetOperationReceipt['operationName'],{needsVersion:boolean;needsOutput:boolean}>={create:{needsVersion:true,needsOutput:true},update_specification:{needsVersion:false,needsOutput:false},update_metadata:{needsVersion:false,needsOutput:false},trash:{needsVersion:false,needsOutput:false},restore_asset:{needsVersion:false,needsOutput:false},append_version:{needsVersion:true,needsOutput:true},restore:{needsVersion:true,needsOutput:true},review_output:{needsVersion:true,needsOutput:true},select_current:{needsVersion:false,needsOutput:false}}
    const requirement=ar.operationName==='create'&&old?{needsVersion:false,needsOutput:true}:operationRequirements[ar.operationName]
    if(!requirement||appended!==(requirement.needsVersion?1:0)||(requirement.needsOutput!==(ar.outputVersionId!==null)))err('VALIDATION_ERROR','资产操作类型与版本/输出收据不匹配。')
    if(ar.operationName==='create'&&!old&&(initialVersionCount!==0||versions[0]?.versionNumber!==1))err('INVALID_TRANSITION','新资产必须以 V1.0 创建。')
    if(ar.operationName==='create'&&old&&ar.outputVersionId!==old.data.asset.currentVersionId)err('INVALID_TRANSITION','复用资产必须返回当前版本且不得创建新版本。')
    if(ar.operationName==='append_version'&&(!old||incomingVersions.length!==1||incomingVersions[0].parentVersionId!==old.data.asset.currentVersionId||incomingVersions[0].restoredFromVersionId!==null))err('INVALID_TRANSITION','追加版本必须以当前版本为父版本。')
    if(ar.operationName==='restore'&&(!old||incomingVersions.length!==1||!incomingVersions[0].restoredFromVersionId))err('INVALID_TRANSITION','恢复操作必须追加带有历史来源的新版本。')
    if(ar.operationName==='review_output'&&(!old||incomingVersions.length!==1))err('INVALID_TRANSITION','审核输出必须追加一个新版本。')
    if(ar.operationName==='update_specification'&&(!old||same(spec,old.data.specification)||same(asset,old.data.asset)))err('INVALID_TRANSITION','规范修改必须改变规范并递增资产 revision，不能创建版本。')
    if(ar.operationName==='select_current'&&(!old||same(asset,old.data.asset)||!same(spec,old.data.specification)))err('INVALID_TRANSITION','切换当前版本只能更新 Asset 指针。')
    if(old&&['update_metadata','trash','restore_asset'].includes(ar.operationName)){
      const previous=old.data.asset
      if(!same(spec,old.data.specification)||asset.currentVersionId!==previous.currentVersionId||asset.type!==previous.type||asset.createdAt!==previous.createdAt)err('INVALID_TRANSITION','资产操作不能修改版本、类型或规范。')
      if(ar.operationName==='update_metadata'&&(asset.deletedAt??null)!==(previous.deletedAt??null))err('INVALID_TRANSITION','元数据操作不能修改删除状态。')
      if(ar.operationName==='trash'&&((previous.deletedAt??null)!==null||!isDate(asset.deletedAt)||asset.name!==previous.name||!same(asset.description,previous.description)||!same(asset.tags,previous.tags)))err('INVALID_TRANSITION','资产不能移入垃圾箱。')
      if(ar.operationName==='restore_asset'&&(!previous.deletedAt||asset.deletedAt!==null||asset.name!==previous.name||!same(asset.description,previous.description)||!same(asset.tags,previous.tags)))err('INVALID_TRANSITION','资产不能从垃圾箱恢复。')
      if(asset.description!==undefined&&typeof asset.description!=='string'||asset.tags!==undefined&&(!Array.isArray(asset.tags)||asset.tags.some(tag=>typeof tag!=='string')))err('VALIDATION_ERROR','资产元数据无效。')
    }
    for(const source of [asset.source,...incomingVersions.map(v=>v.source)]){
      if(source.canvasObjectId||source.canvasDocumentId){if(!source.canvasObjectId||!source.canvasDocumentId)err('VALIDATION_ERROR','画布来源不完整。');const canvas=await tx.get<AggregateRow<CanvasData>>('canvas_documents',source.canvasDocumentId!);const historical=!!old&&(same(source,old.data.asset.source)||old.data.versions.some(version=>same(source,version.source)));if(!canvas||canvas.projectId!==b.projectId||!canvas.data.objects.some(o=>o.id===source.canvasObjectId)&&!historical)err('PROJECT_MISMATCH','画布来源不属于当前项目。')}
      if(source.taskRunId){const tasks=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',source.taskRunId);const task=tasks.find(x=>x.data.runs.some(run=>run.id===source.taskRunId));if(!task||task.projectId!==b.projectId)err('PROJECT_MISMATCH','TaskRun 来源不属于当前项目。');if(source.taskId&&task!.id!==source.taskId)err('VALIDATION_ERROR','任务来源不匹配。')}
      if(source.workflowExecutionId){const flow=await tx.get<AggregateRow<WorkflowExecution|null>>('workflow_executions',source.workflowExecutionId);if(!flow||flow.projectId!==b.projectId||!flow.data||(source.taskRunId&&flow.data.taskRunId!==source.taskRunId))err('PROJECT_MISMATCH','Workflow 来源不属于当前项目或运行。')}
    }
    const data={asset,specification:spec,versions,assetReceipts:[...(old?.data.assetReceipts??[]),ar]},row=createRow(old,b,data,{materialIds:[...new Set(versions.map(v=>v.material.id))],canvasObjectIds:asset.source.canvasObjectId?[asset.source.canvasObjectId]:[]})
    await tx.put('assets',row);return row.revision
   },{context,scope:projectScope(b.projectId),operationId:r.operationId})
  })},
 }
}
