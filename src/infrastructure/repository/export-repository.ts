import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import type {ExportRecord,ExportFileMetadata} from './domain.ts'
import type {WriteBatch} from './contract.ts'
import {allStores,boundary,createRow,err,isDate,isJson,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,requireProject,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {same} from '../../shared/value-identity.ts'

type FileRow={id:string;projectId:string;exportId:string;metadata:ExportFileMetadata;bytes:Blob}
export const exportTransitions={prepared:['generating','failed'],generating:['ready','failed'],failed:['generating'],ready:[]} as const
const fixed=(r:ExportRecord)=>({id:r.id,projectId:r.projectId,actorId:r.actorId,idempotencyKey:r.idempotencyKey,payloadHash:r.payloadHash,format:r.format,sourceSnapshot:r.sourceSnapshot,createdAt:r.createdAt})
export function createExportRepository(config:RepositoryConfig){
 const {db,context}=config
 const get=(q:{projectId:string;exportId:string}):AsyncResult<ExportRecord>=>boundary(async()=>{
  if(!isString(q.projectId)||!isString(q.exportId))return fail(contractError('VALIDATION_ERROR','导出查询无效。',false))
  const r=await db.transaction(['export_records'],'readonly',tx=>tx.get<AggregateRow<ExportRecord>>('export_records',q.exportId));if(!r.ok)return r
  if(!r.value)return fail(contractError('NOT_FOUND','导出记录不存在。',false));if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','导出属于其他项目。',false))
  if(!r.value.data||!isJson(r.value.data)||!Object.hasOwn(exportTransitions,r.value.data.status))return fail(contractError('CORRUPT_DATA','导出记录损坏。',false))
  return ok(r.value.data)
 })
 return {get,
  getRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<ExportRecord>(config,'export_records',q),
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>lookupReceipt<ExportRecord>(config,'export_records',q),
  list:(q:{projectId:string;cursor?:string})=>boundary(async()=>{
   if(!isString(q.projectId))return fail(contractError('VALIDATION_ERROR','项目无效。',false))
   const r=await db.transaction(['export_records'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<ExportRecord>>('export_records','projectId',q.projectId));if(!r.ok)return r
   const items=r.value.map(row=>row.data).sort((a,b)=>a.id.localeCompare(b.id)).filter(row=>!q.cursor||row.id>q.cursor)
   return ok({items:items.slice(0,50),nextCursor:items.length>50?items[49].id:null})
  }),
  getFile:(q:{projectId:string;exportId:string}):AsyncResult<{metadata:ExportFileMetadata;bytes:Blob}>=>boundary(async()=>{
   const record=await get(q);if(!record.ok)return record
   if(record.value.status!=='ready'||!record.value.file)return fail(contractError('INVALID_TRANSITION','导出文件尚未生成。',false))
   const r=await db.transaction(['export_files','export_records'],'readonly',async tx=>{const aggregate=await tx.get<AggregateRow<ExportRecord>>('export_records',q.exportId);if(!aggregate?.receipts.some(receipt=>{const result=receipt.resultSnapshot as unknown as ExportRecord;return receipt.service==='ExportService'&&receipt.operationName==='generate'&&receipt.projectId===q.projectId&&result?.id===q.exportId&&result.status==='ready'&&same(result.file,record.value.file)}))return err('RECOVERY_REQUIRED','文件缺少权威导出收据。');return tx.get<FileRow>('export_files',record.value.file!.id)});if(!r.ok)return r
   if(!r.value)return fail(contractError('MATERIAL_MISSING','导出文件已丢失，请检查浏览器存储或备份。',false))
   if(r.value.projectId!==q.projectId||r.value.exportId!==q.exportId||!same(r.value.metadata,record.value.file)||!(r.value.bytes instanceof Blob))return fail(contractError('CORRUPT_DATA','导出文件关联损坏。',false))
   return ok({metadata:r.value.metadata,bytes:r.value.bytes})
  }),
  commit:(b:WriteBatch<ExportRecord>&{file:{metadata:ExportFileMetadata;bytes:Blob}|null}):AsyncResult<number>=>boundary(async()=>{
   if(!isString(b.projectId)||!isString(b.aggregateId)||b.records?.length!==1||b.deleteIds?.length)return fail(contractError('VALIDATION_ERROR','导出批次无效。',false))
   const permission=config.guard.check(context,projectScope(b.projectId));if(!permission.ok)return permission
   return db.transaction(allStores,'readwrite',async tx=>{
    const old=await tx.get<AggregateRow<ExportRecord>>('export_records',b.aggregateId),again=replay(old,b);if(again!==null)return again
    await requireProject(tx,b.projectId);await requireJournal(tx,b.receipt,b.projectId,'export_records',b.aggregateId)
    const r=b.records[0]
    if(!isJson(r)||r.id!==b.aggregateId||r.projectId!==b.projectId||!isString(r.actorId)||!isString(r.idempotencyKey)||!isString(r.payloadHash)||!isDate(r.createdAt)||!isDate(r.updatedAt)||!['original','zip'].includes(r.format)||!Array.isArray(r.sourceSnapshot)||!r.sourceSnapshot.length||r.format==='original'&&r.sourceSnapshot.length!==1||!Object.hasOwn(exportTransitions,r.status))err('VALIDATION_ERROR','导出字段无效。')
    if(r.revision!==(old?.revision??0)+1)err('REVISION_CONFLICT','导出 revision 无效。')
    if(old){
     if(!same(fixed(old.data),fixed(r)))err('VERSION_IMMUTABLE','导出来源快照不可修改。')
     if(!(exportTransitions[old.data.status] as readonly string[]).includes(r.status))err('INVALID_TRANSITION','导出状态转换无效。')
     if(old.data.status==='failed'&&!old.data.failure?.retryable)err('INVALID_TRANSITION','不可重试的导出需要人工处理。')
    }else{
     await requireAllocated(tx,'export',r.id,projectScope(b.projectId))
     if(r.status!=='prepared')err('INVALID_TRANSITION','导出必须从 prepared 创建。')
     for(const source of r.sourceSnapshot){
      if(source.asset.projectId!==b.projectId||source.version.projectId!==b.projectId||source.material.projectId!==b.projectId)err('PROJECT_MISMATCH','导出来源项目不匹配。')
      const asset=await tx.get<AggregateRow<{asset:typeof source.asset;versions:typeof source.version[]}>>('assets',source.asset.id)
      if(!asset||asset.projectId!==b.projectId||asset.data.asset.deletedAt||!asset.data.versions.some(v=>same(v,source.version))||source.version.assetId!==source.asset.id||source.version.material.id!==source.material.materialId)err('DEPENDENCY_INVALID','导出来源已失效。')
     }
    }
    if((r.status==='failed')!==(r.failure!==null)||(r.status==='ready')!==(r.file!==null))err('VALIDATION_ERROR','导出状态与文件或错误不匹配。')
    if(r.status==='ready'){
     const f=b.file
     if(!f)return err('VALIDATION_ERROR','缺少文件内容。')
     if(!f||!same(f.metadata,r.file)||f.metadata.projectId!==b.projectId||!(f.bytes instanceof Blob)||f.bytes.size!==f.metadata.sizeBytes||f.bytes.size===0||!isString(f.metadata.fileName)||!isString(f.metadata.mediaType)||!isDate(f.metadata.createdAt)||!/^[a-f0-9]{64}$/.test(f.metadata.sha256))err('VALIDATION_ERROR','文件元信息与内容不一致。')
     await requireAllocated(tx,'export_file',f.metadata.id,projectScope(b.projectId))
     await tx.add('export_files',{id:f.metadata.id,projectId:b.projectId,exportId:r.id,...f} satisfies FileRow)
    }else if(b.file)err('VALIDATION_ERROR','未完成导出不能写文件。')
    await tx.put('export_records',createRow(old,b,r));return r.revision
   },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
  }),
 }
}
