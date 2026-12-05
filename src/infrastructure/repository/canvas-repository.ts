import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import type {MaterialRef,MaterialStorage} from '../material/material-storage.ts'
import type {Page,WriteBatch} from './contract.ts'
import type {Asset,AssetVersion,CanvasDocument,CanvasObject} from './domain.ts'
import {allStores,boundary,createRow,err,isDate,isJson,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,requireProject,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {isObject,same} from '../../shared/value-identity.ts'
type CanvasData={document:CanvasDocument;objects:CanvasObject[]}
type AssetData={asset:Asset;versions:AssetVersion[]}
type TaskData={runs:{id:string}[]}
type WorkflowData={taskRunId:string}
function materialRefs(value:unknown,refs:MaterialRef[]):void {
 if(typeof value==='string'&&(value.startsWith('blob:')||value.startsWith('data:')))err('VALIDATION_ERROR','画布不得持久化临时素材 URL。')
 if(Array.isArray(value)){for(const v of value)materialRefs(v,refs);return}
 if(!isObject(value))return
 if(typeof value.uri==='string'&&value.uri.startsWith('forge-material:')){
  if(!isString(value.id)||!(value.mediaType===null||typeof value.mediaType==='string')||typeof value.mock!=='boolean')err('VALIDATION_ERROR','画布素材引用无效。')
  refs.push(value as MaterialRef);return
 }
 for(const v of Object.values(value))materialRefs(v,refs)
}
export function createCanvasRepository(config:RepositoryConfig & {materials?:MaterialStorage}) {
 const {db,context}=config
 return {
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>lookupReceipt<CanvasData>(config,'canvas_documents',q),
  getRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<CanvasData>(config,'canvas_documents',q),
  async get(q:{projectId:string;id:string}):AsyncResult<CanvasData>{const r=await db.transaction(['canvas_documents'],'readonly',tx=>tx.get<AggregateRow<CanvasData>>('canvas_documents',q.id));if(!r.ok)return r;if(!r.value)return fail(contractError('NOT_FOUND','画布不存在。',false));if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','画布属于其他项目。',false));return ok(r.value.data)},
  async listDocuments(q:{projectId:string;cursor?:string}):AsyncResult<Page<CanvasDocument>>{const r=await db.transaction(['canvas_documents'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<CanvasData>>('canvas_documents','projectId',q.projectId));if(!r.ok)return r;const list=r.value.map(x=>x.data.document).sort((a,b)=>a.id.localeCompare(b.id)).filter(x=>!q.cursor||x.id>q.cursor);return ok({items:list.slice(0,50),nextCursor:list.length>50?list[49].id:null})},
  async getObject(q:{projectId:string;documentId:string;objectId:string}):AsyncResult<CanvasObject>{const r=await this.get({projectId:q.projectId,id:q.documentId});if(!r.ok)return r;const object=r.value.objects.find(x=>x.id===q.objectId);return object?ok(object):fail(contractError('NOT_FOUND','画布对象不存在。',false))},
  commit(b:WriteBatch<CanvasDocument|CanvasObject>):AsyncResult<number>{return boundary(async()=>{
   if(!isString(b.projectId)||!isString(b.aggregateId)||!Array.isArray(b.records)||b.records.some(x=>!x||typeof x!=='object'))err('VALIDATION_ERROR','画布批次无效。')
   const held=config.guard.check(context,projectScope(b.projectId));if(!held.ok)return held
   const refs:MaterialRef[]=[];for(const item of b.records)if('content'in item)materialRefs(item.content,refs)
   if(refs.length&&!config.materials)err('RECOVERY_REQUIRED','缺少素材校验依赖。',b.receipt.operationId)
   for(const ref of refs){const check=await config.materials!.get({projectId:b.projectId,ref});if(!check.ok)return check}
   return db.transaction(allStores,'readwrite',async tx=>{
    const old=await tx.get<AggregateRow<CanvasData>>('canvas_documents',b.aggregateId),again=replay(old,b);if(again!==null)return again
    await requireProject(tx,b.projectId);await requireJournal(tx,b.receipt,b.projectId,'canvas_documents',b.aggregateId)
    const docs=b.records.filter((x):x is CanvasDocument=>'objectIds'in x),objects=b.records.filter((x):x is CanvasObject=>'documentId'in x)
    if(docs.length>1||docs.length+objects.length!==b.records.length)err('VALIDATION_ERROR','画布记录类型重复或未知。')
    const document=docs[0]??old?.data.document;if(!document)return err('VALIDATION_ERROR','缺少画布文档。')
    if(document.id!==b.aggregateId||document.projectId!==b.projectId||!Array.isArray(document.objectIds)||new Set(document.objectIds).size!==document.objectIds.length||!Number.isInteger(document.revision)||!isDate(document.createdAt)||!isDate(document.updatedAt))err('VALIDATION_ERROR','画布文档无效。')
    if(!old)await requireAllocated(tx,'canvas_document',document.id,projectScope(b.projectId))
    if(!old&&document.revision!==1)err('REVISION_CONFLICT','新画布文档 revision 必须从 1 开始。')
    if(old&&!same(old.data.document,document)&&document.revision!==old.data.document.revision+1)err('REVISION_CONFLICT','画布文档 revision 必须递增。')
    const removed=new Set(b.deleteIds??[]),merged=new Map((old?.data.objects??[]).map(o=>[o.id,o]))
    for(const id of removed){if(!merged.has(id))err('NOT_FOUND','画布对象不存在。');merged.delete(id)}
    for(const object of objects){
      if(!isString(object.id)||object.documentId!==document.id||object.projectId!==b.projectId||!object.position||!object.size||!Number.isFinite(object.position.x)||!Number.isFinite(object.position.y)||!Number.isFinite(object.size.width)||object.size.width<0||!Number.isFinite(object.size.height)||object.size.height<0||!Array.isArray(object.references)||!object.source||!isJson(object.content))err('VALIDATION_ERROR','画布对象无效。')
      if(removed.has(object.id))err('VALIDATION_ERROR','同一对象不能同时删除和保存。')
      const before=merged.get(object.id)
      if(!before){await requireAllocated(tx,'canvas_object',object.id,projectScope(b.projectId));if(object.revision!==1)err('REVISION_CONFLICT','新画布对象 revision 必须从 1 开始。')}
      else if(before.projectId!==object.projectId||before.documentId!==object.documentId||object.revision!==before.revision+1&&!same(before,object))err('REVISION_CONFLICT','画布对象 revision 或归属无效。')
      const source=object.source
      if(!['manual','canvas','task','workflow','legacy'].includes(source.kind))err('VALIDATION_ERROR','画布对象来源无效。')
      if(source.canvasDocumentId||source.canvasObjectId){const sourceDocumentId=source.canvasDocumentId,sourceObjectId=source.canvasObjectId;if(!sourceDocumentId||!sourceObjectId)err('VALIDATION_ERROR','画布来源必须同时包含文档和对象。');const sourceDocument=await tx.get<AggregateRow<CanvasData>>('canvas_documents',sourceDocumentId!);const historical=!!before&&same(before.source,source);if(!sourceDocument||sourceDocument.projectId!==b.projectId||(!sourceDocument.data.objects.some(item=>item.id===sourceObjectId)||sourceDocumentId===document.id&&removed.has(sourceObjectId!))&&!historical)err('PROJECT_MISMATCH','画布对象来源不属于当前项目。')}
      if(source.taskRunId){const taskRows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',source.taskRunId);const owner=taskRows.find(row=>row.data.runs.some(run=>run.id===source.taskRunId));if(!owner||owner.projectId!==b.projectId||source.taskId&&owner.id!==source.taskId)err('PROJECT_MISMATCH','画布对象 TaskRun 来源不属于当前项目。')}
      if(source.workflowExecutionId){const flow=await tx.get<AggregateRow<WorkflowData|null>>('workflow_executions',source.workflowExecutionId);if(!flow||flow.projectId!==b.projectId||!flow.data||(source.taskRunId&&flow.data.taskRunId!==source.taskRunId))err('PROJECT_MISMATCH','画布对象 Workflow 来源不属于当前项目。')}
      for(const reference of object.references){if(reference.assetId){const asset=await tx.get<AggregateRow<AssetData>>('assets',reference.assetId),historical=!!before&&before.references.some(existing=>same(existing,reference));if(!asset&&!historical)err('NOT_FOUND','引用资产不存在。');if(asset&&asset.projectId!==b.projectId)err('PROJECT_MISMATCH','引用资产属于其他项目。');if(asset&&reference.versionId&&!asset.data.versions.some(v=>v.id===reference.versionId))err('VALIDATION_ERROR','引用版本不属于资产。')}else if(reference.versionId)err('VALIDATION_ERROR','版本引用缺少资产。')}
      merged.set(object.id,object)
    }
    if(document.objectIds.length!==merged.size||document.objectIds.some(id=>!merged.has(id)))err('VALIDATION_ERROR','画布对象索引不一致。')
    for(const object of merged.values())for(const r of object.references)if(r.objectId&&!merged.has(r.objectId))err('VALIDATION_ERROR','引用的画布对象不存在。')
    const data={document,objects:document.objectIds.map(id=>merged.get(id)!)}
    const allRefs:MaterialRef[]=[];for(const object of data.objects)materialRefs(object.content,allRefs)
    for(const ref of allRefs){const meta=await tx.get<{projectId:string;uri:string;mediaType:string|null;mock:boolean}>('material_metadata',ref.id);if(!meta)err('MATERIAL_MISSING','画布素材不存在。');if(meta!.projectId!==b.projectId||meta!.uri!==ref.uri||meta!.mediaType!==ref.mediaType||meta!.mock!==ref.mock)err('PROJECT_MISMATCH','画布素材项目不匹配。')}
    const row=createRow(old,b,data,{materialIds:[...new Set(allRefs.map(ref=>ref.id))]});await tx.put('canvas_documents',row);return row.revision
   },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
  })},
 }
}
