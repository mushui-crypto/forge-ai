import type {ExportRecord,ExportRequest,ExportSourceSnapshot,ExportFileMetadata} from '../../infrastructure/repository/domain.ts'
import type {ProjectCommandOperation,ProjectCommandReceipt} from '../../infrastructure/repository/contract.ts'
import type {AsyncResult,Commit} from '../../infrastructure/result/result.ts'
import {allocateId,completeRoot,findExistingRoot,hashPayload,injectFault,nowIso,operationPayload,prepareRoot,projectScope,receiptFor,runProject,serviceError,unwrap,failure,ServiceFault,type ServiceDependencies,type ServiceRuntime} from '../shared.ts'
import {digest,EXPORT_MAX_BYTES,EXPORT_MAX_ENTRIES,safeName,zip} from '../../shared/export-file-builder.ts'
type Command={projectId:string;actorId:string;idempotencyKey:string}
const valid=(s:unknown):s is string=>typeof s==='string'&&s.trim().length>0
const committed=(value:ExportRecord):Commit<ExportRecord>=>({state:'committed',value})
export function createExportService(deps:ServiceDependencies){
 const list=(q:{projectId:string;cursor?:string})=>runProject(deps,q.projectId,r=>r.repos.export.list(q).then(unwrap))
 const get=(q:{projectId:string;exportId:string})=>runProject(deps,q.projectId,r=>r.repos.export.get(q).then(unwrap))
 async function replay(r:ServiceRuntime,op:ProjectCommandOperation):Promise<Commit<ExportRecord>|null>{
  if(op.state==='completed')return op.resultSnapshot as unknown as Commit<ExportRecord>
  if(op.state==='aborted')throw serviceError('INVALID_TRANSITION','导出操作已终止。',false,{recoveryId:op.id})
  const target=op.targets.find(t=>t.repository==='export')!,receipt=unwrap(await r.repos.export.getCommandReceipt({projectId:op.targetProjectId,aggregateId:target.aggregateId,operationId:op.id}))
  if(receipt)return completeRoot(r,op,committed(receipt.resultSnapshot as unknown as ExportRecord))
  return null
 }
 async function commit(r:ServiceRuntime,op:ProjectCommandOperation,record:ExportRecord,expectedRevision:number|null,file:{metadata:ExportFileMetadata;bytes:Blob}|null=null){
  unwrap(await r.repos.export.commit({projectId:record.projectId,aggregateId:record.id,expectedRevision,records:[record],file,receipt:receiptFor(op,record,nowIso(deps)) as ProjectCommandReceipt}))
  await injectFault(r,'export.after-domain',op.id)
  return completeRoot(r,op,committed(record))
 }
 const create=(c:ExportRequest):AsyncResult<Commit<ExportRecord>>=>runProject(deps,c.projectId,async r=>{
  if(!valid(c.actorId)||!valid(c.idempotencyKey)||!['original','zip'].includes(c.format)||!Array.isArray(c.sources)||!c.sources.length||c.sources.some(s=>!s||!valid(s.assetId)||!valid(s.assetVersionId)))throw serviceError('VALIDATION_ERROR','导出请求无效。')
  const sources=[...new Map(c.sources.map(s=>[JSON.stringify([s.assetId,s.assetVersionId]),{assetId:s.assetId,assetVersionId:s.assetVersionId}])).values()].sort((a,b)=>a.assetId.localeCompare(b.assetId)||a.assetVersionId.localeCompare(b.assetVersionId))
  if(c.format==='original'&&sources.length!==1||sources.length>=EXPORT_MAX_ENTRIES)throw serviceError('VALIDATION_ERROR','原文件导出只允许一个版本；批量最多 999 个版本。')
  const semantic={format:c.format,sources},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'ExportService',operationName:'create',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(r,args)
  if(prior){const done=await replay(r,prior.operation);if(done)return done;const saved=operationPayload<{record:ExportRecord}>(prior.operation);return commit(r,prior.operation,saved.record,null)}
  const snapshots:ExportSourceSnapshot[]=[];let total=0
  const reviews=await r.db.transaction(['review_records'],'readonly',tx=>tx.getAllFromIndex<{data:{review:import('../../infrastructure/repository/domain.ts').ReviewRecord;actions:import('../../infrastructure/repository/domain.ts').ApprovalAction[]}}>('review_records','projectId',c.projectId));const reviewRows=unwrap(reviews)
  for(const s of sources){
   const asset=unwrap(await r.repos.asset!.get({projectId:c.projectId,assetId:s.assetId})),version=asset.versions.find(v=>v.id===s.assetVersionId)
   if(asset.asset.deletedAt||!version)throw serviceError('DEPENDENCY_INVALID','资产在垃圾箱中或指定版本不存在。')
   const material=unwrap(await r.materials.getMetadata({projectId:c.projectId,ref:version.material}));unwrap(await r.materials.get({projectId:c.projectId,ref:version.material}));total+=material.sizeBytes
   if(total>EXPORT_MAX_BYTES)throw serviceError('VALIDATION_ERROR','导出超过 128 MiB 上限。')
   let canvasSource:ExportSourceSnapshot['canvasSource']=null
   if(version.source.taskRunId){const run=await r.repos.task.getRun({projectId:c.projectId,runId:version.source.taskRunId});if(run.ok)canvasSource=run.value.contextSnapshot.canvasSource??null;else if(run.error.code!=='NOT_FOUND')throw serviceError(run.error.code,run.error.message)}
   snapshots.push({asset:asset.asset,version,material,reviews:reviewRows.filter(v=>v.data.review?.targetVersionId===version.id).map(v=>({review:v.data.review,actions:v.data.actions})),canvasSource})
  }
  const hash=await hashPayload(semantic),id=await allocateId(r,args.scope,'export',c.actorId,`export:${c.idempotencyKey}`,hash),at=nowIso(deps)
  const record:ExportRecord={id,projectId:c.projectId,actorId:c.actorId,idempotencyKey:c.idempotencyKey,payloadHash:hash,format:c.format,sourceSnapshot:snapshots,status:'prepared',file:null,failure:null,revision:1,createdAt:at,updatedAt:at}
  const root=(await prepareRoot(r,{...args,storedInput:{record},targets:[{repository:'export',aggregateId:id}]})).operation
  return commit(r,root,record,null)
 })
 const generate=(c:Command&{exportId:string;expectedRevision:number}):AsyncResult<Commit<ExportRecord>>=>runProject(deps,c.projectId,async r=>{
  if(!valid(c.actorId)||!valid(c.idempotencyKey)||!valid(c.exportId)||!Number.isInteger(c.expectedRevision))throw serviceError('VALIDATION_ERROR','生成命令无效。')
  const semantic={exportId:c.exportId,expectedRevision:c.expectedRevision},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'ExportService',operationName:'generate',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(r,args)
  if(prior){const done=await replay(r,prior.operation);if(done)return done}
  let record=unwrap(await r.repos.export.get({projectId:c.projectId,exportId:c.exportId}))
  if(!prior&&record.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','导出记录已变化。')
  if(record.status==='ready')return committed(record)
  if(record.status==='failed'&&!record.failure?.retryable)throw serviceError('INVALID_TRANSITION','导出失败不可自动重试，请查看诊断。')
  const root=prior?.operation??(await prepareRoot(r,{...args,storedInput:semantic,targets:[{repository:'export',aggregateId:record.id}]})).operation
  if(record.status!=='generating'){
   const step=(await prepareRoot(r,{...args,operationName:'generate.begin',idempotencyKey:root.id+':begin:'+record.revision,semanticInput:{rootOperationId:root.id},storedInput:{rootOperationId:root.id},targets:root.targets})).operation
   const done=await replay(r,step)
   if(!done){const next={...record,status:'generating' as const,failure:null,revision:record.revision+1,updatedAt:nowIso(deps)};await commit(r,step,next,record.revision);record=next}
   else record=unwrap(await r.repos.export.get({projectId:c.projectId,exportId:c.exportId}))
  }
  try{
   await injectFault(r,'export.before-file',root.id)
   const entries:{path:string;bytes:Blob}[]=[],manifest:{source:ExportSourceSnapshot;path:string}[]=[],paths=new Map<string,string>()
   let total=0
   for(const source of record.sourceSnapshot){
    const live=unwrap(await r.repos.asset!.get({projectId:c.projectId,assetId:source.asset.id}));if(live.asset.deletedAt||!live.versions.some(v=>v.id===source.version.id))throw serviceError('DEPENDENCY_INVALID','导出来源已失效。')
    let path=paths.get(source.material.materialId)
    if(!path){const bytes=unwrap(await r.materials.get({projectId:c.projectId,ref:source.version.material}));if(await digest(bytes)!==source.material.sha256)throw serviceError('CORRUPT_DATA','素材摘要与固定快照不一致。');total+=bytes.size;if(total>EXPORT_MAX_BYTES)throw serviceError('VALIDATION_ERROR','导出超过 128 MiB 上限。');path=`materials/${source.material.materialId}/${safeName(source.material.originalFileName,source.material.materialId,source.material.mediaType)}`;paths.set(source.material.materialId,path);entries.push({path,bytes})}
    manifest.push({source,path})
   }
   const first=record.sourceSnapshot[0],mime=first.material.mediaType??'application/octet-stream'
   const bytes=record.format==='original'?new Blob([entries[0].bytes],{type:mime}):await zip([...entries,{path:'manifest.json',bytes:new Blob([JSON.stringify({schemaVersion:1,projectId:c.projectId,exportId:record.id,sources:manifest},null,2)],{type:'application/json'})}])
   const id=await allocateId(r,args.scope,'export_file',root.actorId,root.id+':file',root.payloadHash),file:ExportFileMetadata={id,projectId:c.projectId,fileName:record.format==='original'?safeName(first.material.originalFileName,first.material.materialId,first.material.mediaType):record.id+'.zip',mediaType:bytes.type,sizeBytes:bytes.size,sha256:await digest(bytes),createdAt:root.createdAt}
   await injectFault(r,'export.before-file-commit',root.id)
   return await commit(r,root,{...record,status:'ready',file,failure:null,revision:record.revision+1,updatedAt:nowIso(deps)},record.revision,{metadata:file,bytes})
  }catch(cause){
   // A committed file is authoritative even if Journal completion failed.
   const saved=unwrap(await r.repos.export.getCommandReceipt({projectId:c.projectId,aggregateId:record.id,operationId:root.id}));if(saved)throw serviceError('RECOVERY_REQUIRED','文件已提交，请恢复操作日志。',true,{recoveryId:root.id,cause})
   const error=cause instanceof ServiceFault?{...failure(cause,root.id),retryable:cause.detail.code==='RECOVERY_REQUIRED'||cause.detail.retryable}:{code:'STORAGE_UNAVAILABLE' as const,message:'文件生成中断，请恢复重试。',retryable:true},failed={...record,status:'failed' as const,file:null,failure:{code:error.code,message:error.message,retryable:error.retryable,operationId:root.id},revision:record.revision+1,updatedAt:nowIso(deps)}
   const child=(await prepareRoot(r,{...args,operationName:'generate.failure',idempotencyKey:root.id+':failure:'+record.revision,semanticInput:{rootOperationId:root.id,revision:record.revision},storedInput:{rootOperationId:root.id},targets:root.targets})).operation
   await commit(r,child,failed,record.revision)
   throw serviceError('RECOVERY_REQUIRED',error.message,error.retryable,{recoveryId:root.id,cause})
  }
 })
 const getFile=(q:{projectId:string;exportId:string})=>runProject(deps,q.projectId,async r=>{const file=unwrap(await r.repos.export.getFile(q));if(file.bytes.size!==file.metadata.sizeBytes||await digest(file.bytes)!==file.metadata.sha256)throw serviceError('CORRUPT_DATA','导出文件摘要不一致。');return file})
 const recoverOperation=(c:Command&{operationId:string}):AsyncResult<Commit<ExportRecord>>=>runProject(deps,c.projectId,async r=>unwrap(await r.repos.journal.get({scope:projectScope(c.projectId),operationId:c.operationId}))).then(result=>{
  if(!result.ok)return result
  const op=result.value
  if(op.service!=='ExportService'||!['create','generate'].includes(op.operationName))return {ok:false as const,error:{code:'VALIDATION_ERROR' as const,message:'不是可恢复的导出根操作。',retryable:false}}
  if(op.operationName==='create'){const record=operationPayload<{record:ExportRecord}>(op).record;return create({projectId:c.projectId,actorId:op.actorId,idempotencyKey:op.idempotencyKey,format:record.format,sources:record.sourceSnapshot.map(s=>({assetId:s.asset.id,assetVersionId:s.version.id}))})}
  const input=operationPayload<{exportId:string;expectedRevision:number}>(op);return generate({...input,projectId:c.projectId,actorId:op.actorId,idempotencyKey:op.idempotencyKey})
 })
 return {create,list,get,generate,getFile,recoverOperation}
}
export type ExportService=ReturnType<typeof createExportService>
