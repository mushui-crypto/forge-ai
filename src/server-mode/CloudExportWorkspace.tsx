import {useMemo} from 'react'
import {apiClient} from '@/api/client'
import {ExportWorkspace,type ExportWorkspaceBackend} from '@/export/ExportWorkspace'
import type {Asset,AssetVersion,ExportRecord} from '@/infrastructure/repository/domain'

export function CloudExportWorkspace({projectId}:{projectId:string}){
 const backend=useMemo<ExportWorkspaceBackend>(()=>{
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const route=`${path}/exports` as const
  const loadAssetPage=async(cursor?:string)=>{
   const params=new URLSearchParams({limit:'50'});if(cursor)params.set('cursor',cursor)
   const page=await apiClient.get<{items:Asset[];nextCursor:string|null}>(`${path}/assets?${params}`)
   const details=await Promise.all(page.items.filter(asset=>asset.currentVersionId)
    .map(asset=>apiClient.get<{asset:Asset;versions:AssetVersion[]}>(`${path}/assets/${encodeURIComponent(asset.id)}`)))
   return {assets:details.filter(item=>item.versions.some(version=>version.id===item.asset.currentVersionId)),nextCursor:page.nextCursor}
  }
  return {
   async load(){
    const [assets,{exports}]=await Promise.all([loadAssetPage(),apiClient.get<{exports:ExportRecord[]}>(route)])
    return {...assets,records:exports}
   },
   loadMoreAssets:cursor=>loadAssetPage(cursor),
   create:(format,sources,key)=>apiClient.post<ExportRecord>(route,{format,sources},key),
   async generate(id){
    await apiClient.post(`${route}/${encodeURIComponent(id)}/generate`,{},undefined,{timeoutMs:60_000})
   },
   async download(record){
    const file=await apiClient.download(`${route}/${encodeURIComponent(record.id)}/download`,undefined,record.file?.mediaType,{timeoutMs:60_000})
    return {bytes:file.blob,fileName:file.fileName}
   },
  }
 },[projectId])
 return <ExportWorkspace backend={backend} embedded/>
}
