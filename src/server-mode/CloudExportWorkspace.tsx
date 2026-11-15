import {useMemo} from 'react'
import {apiClient} from '@/api/client'
import {ExportWorkspace,type ExportWorkspaceBackend} from '@/export/ExportWorkspace'
import type {Asset,AssetVersion,ExportRecord} from '@/infrastructure/repository/domain'

export function CloudExportWorkspace({projectId}:{projectId:string}){
 const backend=useMemo<ExportWorkspaceBackend>(()=>{
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const route=`${path}/exports` as const
  return {
   async load(){
    const {assets}=await apiClient.get<{assets:Asset[]}>(`${path}/assets`)
    const details=await Promise.all(assets.filter(asset=>!asset.deletedAt&&asset.currentVersionId)
     .map(asset=>apiClient.get<{asset:Asset;versions:AssetVersion[]}>(`${path}/assets/${encodeURIComponent(asset.id)}`)))
    const {exports}=await apiClient.get<{exports:ExportRecord[]}>(route)
    return {assets:details.filter(item=>item.versions.some(version=>version.id===item.asset.currentVersionId)),records:exports}
   },
   create:(format,sources,key)=>apiClient.post<ExportRecord>(route,{format,sources},key),
   async generate(id){
    await apiClient.post(`${route}/${encodeURIComponent(id)}/generate`,{},undefined,{timeoutMs:60_000})
   },
   async download(record){
    const file=await apiClient.download(`${route}/${encodeURIComponent(record.id)}/download`,AbortSignal.timeout(60_000),record.file?.mediaType)
    return {bytes:file.blob,fileName:file.fileName}
   },
  }
 },[projectId])
 return <ExportWorkspace backend={backend} embedded/>
}
