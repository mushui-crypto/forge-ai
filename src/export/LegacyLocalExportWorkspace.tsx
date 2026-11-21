import {useMemo} from 'react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {Result} from '@/infrastructure/result/result'
import type {ExportRecord} from '@/infrastructure/repository/domain'
import {ExportWorkspace,type ExportWorkspaceBackend} from './ExportWorkspace'

const value=<T,>(r:Result<T>):T=>{if(!r.ok)throw Error([r.error.code,r.error.message,r.error.recoveryId].filter(Boolean).join(' · '));return r.value}

/** @deprecated Retired browser-only export adapter kept for IndexedDB regression fixtures. */
export default function LegacyLocalExportWorkspace(props:{projectId:string;projectName?:string}){
 const runtime=useServiceAccess(),{projectId}=props
 const backend=useMemo<ExportWorkspaceBackend>(()=>{
 const access=()=>runtime.connectExisting().then(value)
 return {
  load:async()=>{
   const a=await access()
   let cursor:string|undefined;const recoveryErrors:string[]=[];do{const page=value(await a.recovery.pending({scope:{kind:'project',projectId},cursor}));for(const op of page.items){if(op.service!=='ExportService'||!['create','generate'].includes(op.operationName))continue;const r=await a.recovery.recover({scope:{kind:'project',projectId},operationId:op.id,actorId:'local-user',idempotencyKey:'export-recover:'+op.id});if(!r.ok)recoveryErrors.push(r.error.message)}cursor=page.nextCursor??undefined}while(cursor);const items=value(await a.asset.list(projectId)),details=await Promise.all(items.map(item=>a.asset.details({projectId,assetId:item.id})));const history:ExportRecord[]=[];cursor=undefined;do{const exportPage:{items:ExportRecord[];nextCursor:string|null}=value(await a.exports.list({projectId,cursor}));history.push(...exportPage.items);cursor=exportPage.nextCursor??undefined}while(cursor);
   return {assets:details.map(value),records:history,warning:recoveryErrors.join('\n')}
  },
  create:async(format,sources,idempotencyKey)=>{
   const result=value(await (await access()).exports.create({projectId,actorId:'local-user',idempotencyKey,format,sources}))
   if(result.state!=='committed')throw Error('导出请求待恢复，请刷新。')
   return result.value
  },
  generate:async id=>{
   const result=value(await (await access()).exports.generate({projectId,actorId:'local-user',idempotencyKey:id+':generate',exportId:id,expectedRevision:1}))
   if(result.state!=='committed')throw Error('文件生成待恢复。')
  },
  download:async record=>{
   const file=value(await (await access()).exports.getFile({projectId,exportId:record.id}))
   return {bytes:file.bytes,fileName:file.metadata.fileName}
  },
 }
 },[runtime,projectId])
 return <ExportWorkspace {...props} backend={backend}/>
}
