import { useEffect, useState } from 'react'
import { apiClient } from '@/api/client'
import type { AssetVersion } from '@/infrastructure/repository/domain'
import type { MaterialRef } from '@/infrastructure/material/material-storage'

export type CanvasResource = {assetId:string;assetName:string;versionId:string;materialId?:string;materialMediaType?:string;materialMock?:boolean;ref?:MaterialRef;image?:string}
type AssetRow = {id:string;projectId:string;name:string;currentVersionId:string|null;materialId?:string|null;materialMediaType?:string|null;materialMock?:boolean}

export function useCanvasResources(projectId:string,enabled:boolean,revision:number){
 const [state,setState]=useState<{projectId:string;items:CanvasResource[];error:string;revision:number}|null>(null)
 useEffect(()=>{
  if(!enabled)return
  const controller=new AbortController(),signal=controller.signal
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  void (async()=>{
   try{
    const items:CanvasResource[]=[]
    let cursor:string|null=null
    do{
     const page:{assets:AssetRow[];nextCursor:string|null}=await apiClient.get(`${path}/assets?paged=true${cursor?'&cursor='+encodeURIComponent(cursor):''}`,signal)
     for(const row of page.assets)if(row.projectId===projectId&&row.currentVersionId)items.push({
      assetId:row.id,assetName:row.name,versionId:row.currentVersionId,materialId:row.materialId??undefined,
      materialMediaType:row.materialMediaType??undefined,materialMock:row.materialMock,
     })
     cursor=page.nextCursor
    }while(cursor)
    if(!signal.aborted)setState({projectId,items,error:'',revision})
   }catch{
    if(!signal.aborted)setState({projectId,items:[],error:'资源加载失败，重新打开资源库可重试。',revision})
   }
  })()
  return ()=>controller.abort()
 },[projectId,enabled,revision])
 return state?.projectId===projectId?state:null
}

export async function resolveCanvasResource(projectId:string,item:CanvasResource,signal:AbortSignal):Promise<CanvasResource>{
 const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
 const {version}=await apiClient.get<{version:AssetVersion}>(`${path}/assets/${encodeURIComponent(item.assetId)}/versions/${encodeURIComponent(item.versionId)}`,signal)
 const ref=version.material
 if(!ref?.mediaType?.startsWith('image/'))return item
 const image=await canvasResourcePreview(projectId,ref,signal).catch(error=>{
  if(signal.aborted)throw error
  return undefined
 })
 return {...item,ref,image}
}

export async function canvasResourcePreview(projectId:string,ref:MaterialRef,signal:AbortSignal){
 const {url}=await apiClient.get<{url:string}>(`/api/v1/projects/${encodeURIComponent(projectId)}/storage/materials/${encodeURIComponent(ref.id)}/preview`,signal)
 return url
}
