import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '@/api/client'
import { getMaterialPreview } from './material-preview'
import type { AssetVersion } from '@/infrastructure/repository/domain'
import type { MaterialRef } from '@/infrastructure/material/material-storage'

export type CanvasResource = {assetId:string;assetName:string;versionId:string;materialId?:string;materialMediaType?:string;materialMock?:boolean;ref?:MaterialRef;image?:string}
type AssetRow = {id:string;projectId:string;name:string;currentVersionId:string|null;materialId?:string|null;materialMediaType?:string|null;materialMock?:boolean;currentMaterial?:MaterialRef|null}
type ResourceState={projectId:string;query:string;items:CanvasResource[];error:string;revision:number;nextCursor:string|null;loadingMore:boolean}
type AssetPage={items?:AssetRow[];assets?:AssetRow[];nextCursor:string|null}
type CachedResourceState={state:ResourceState;cachedAt:number}
const resourceCache=new Map<string,CachedResourceState>()
const invalidationListeners=new Map<string,Set<()=>void>>()
const resourceCacheTtlMs=20_000
function resourceCacheKey(projectId:string,revision:number,query:string){return `${projectId}\u0000${revision}\u0000${query.trim().toLocaleLowerCase()}`}
function rememberResources(key:string,state:ResourceState){resourceCache.delete(key);resourceCache.set(key,{state,cachedAt:Date.now()});while(resourceCache.size>32)resourceCache.delete(resourceCache.keys().next().value!)}

export function invalidateCanvasResourceCache(projectId:string){
 for(const key of resourceCache.keys())if(key.startsWith(`${projectId}\u0000`))resourceCache.delete(key)
 for(const listener of invalidationListeners.get(projectId)??[])listener()
}

export function useCanvasResources(projectId:string,enabled:boolean,revision:number,query=''){
 const [state,setState]=useState<ResourceState|null>(null)
 const [loading,setLoading]=useState(false)
 const [requestRevision,setRequestRevision]=useState(0)
 const generation=useRef(0),moreLoading=useRef(false)
 useEffect(()=>{
  const listeners=invalidationListeners.get(projectId)??new Set<()=>void>()
  invalidationListeners.set(projectId,listeners)
  const invalidate=()=>setRequestRevision(value=>value+1)
  listeners.add(invalidate)
  return()=>{listeners.delete(invalidate);if(!listeners.size)invalidationListeners.delete(projectId)}
 },[projectId])
 useEffect(()=>{
  const request=++generation.current
  moreLoading.current=false
  if(!enabled){setLoading(false);return}
  const cacheKey=resourceCacheKey(projectId,revision,query),cached=resourceCache.get(cacheKey)
  if(cached&&Date.now()-cached.cachedAt<resourceCacheTtlMs&&!cached.state.error){
   resourceCache.delete(cacheKey);resourceCache.set(cacheKey,cached)
   const restored={...cached.state,query}
   setState(restored);setLoading(false)
   const timer=setTimeout(()=>{resourceCache.delete(cacheKey);setRequestRevision(value=>value+1)},resourceCacheTtlMs-(Date.now()-cached.cachedAt))
   return()=>clearTimeout(timer)
  }
  if(cached)resourceCache.delete(cacheKey)
  const controller=new AbortController(),signal=controller.signal
  let refreshTimer:ReturnType<typeof setTimeout>|undefined
  setLoading(true)
  const timer=setTimeout(()=>{
   const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
   const params=new URLSearchParams({limit:'50'})
   if(query.trim())params.set('q',query.trim())
   void apiClient.get<AssetPage>(`${path}/assets?${params}` as `/api/v1/${string}`,signal).then(page=>{
    if(signal.aborted||request!==generation.current)return
    const items=(page.items??page.assets??[]).filter(row=>row.projectId===projectId&&row.currentVersionId).map(row=>({
     assetId:row.id,assetName:row.name,versionId:row.currentVersionId!,materialId:row.materialId??row.currentMaterial?.id,
     materialMediaType:row.materialMediaType??row.currentMaterial?.mediaType??undefined,materialMock:row.materialMock??row.currentMaterial?.mock,
     ref:row.currentMaterial??undefined,
    }))
    const next={projectId,query,items,error:'',revision,nextCursor:page.nextCursor,loadingMore:false}
    rememberResources(cacheKey,next);setState(next)
    refreshTimer=setTimeout(()=>{resourceCache.delete(cacheKey);setRequestRevision(value=>value+1)},resourceCacheTtlMs)
   }).catch(()=>{
    if(!signal.aborted&&request===generation.current)setState({projectId,query,items:[],error:'资源加载失败，重新打开资源库可重试。',revision,nextCursor:null,loadingMore:false})
   }).finally(()=>{if(!signal.aborted)setLoading(false)})
  },query.trim()?220:0)
  return ()=>{clearTimeout(timer);if(refreshTimer)clearTimeout(refreshTimer);controller.abort()}
 },[projectId,enabled,revision,query,requestRevision])
 const loadMore=useCallback(async()=>{
  const current=state
  if(!enabled||!current?.nextCursor||current.loadingMore||moreLoading.current||current.projectId!==projectId||current.query!==query)return
  const request=generation.current
  moreLoading.current=true
  setState(value=>value?{...value,loadingMore:true}:value)
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const params=new URLSearchParams({limit:'50',cursor:current.nextCursor})
  if(query.trim())params.set('q',query.trim())
  try{
   const page=await apiClient.get<AssetPage>(`${path}/assets?${params}` as `/api/v1/${string}`)
   const items=(page.items??page.assets??[]).filter(row=>row.projectId===projectId&&row.currentVersionId).map(row=>({
    assetId:row.id,assetName:row.name,versionId:row.currentVersionId!,materialId:row.materialId??row.currentMaterial?.id,
    materialMediaType:row.materialMediaType??row.currentMaterial?.mediaType??undefined,materialMock:row.materialMock??row.currentMaterial?.mock,
    ref:row.currentMaterial??undefined,
   }))
   if(request===generation.current&&state?.projectId===projectId&&state.query===query){
    const next={...state,items:[...state.items,...items],nextCursor:page.nextCursor,loadingMore:false}
    rememberResources(resourceCacheKey(projectId,revision,query),next);setState(next)
   }
  }catch{
   if(request===generation.current)setState(value=>value?{...value,error:'继续加载资源失败，请重试。',loadingMore:false}:value)
  }finally{
   if(request===generation.current)moreLoading.current=false
  }
 },[enabled,projectId,query,revision,requestRevision])
 const retry=useCallback(()=>{resourceCache.delete(resourceCacheKey(projectId,revision,query));setRequestRevision(value=>value+1)},[projectId,query,revision])
 return state?.projectId===projectId&&state.query===query?{...state,loading,loadMore,retry}:null
}

export async function resolveCanvasResource(projectId:string,item:CanvasResource,signal:AbortSignal):Promise<CanvasResource>{
 const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
 let ref=item.ref
 if(!ref){
  const {version}=await apiClient.get<{version:AssetVersion}>(`${path}/assets/${encodeURIComponent(item.assetId)}/versions/${encodeURIComponent(item.versionId)}`,signal)
  ref=version.material
 }
 if(!ref?.mediaType?.startsWith('image/'))return {...item,ref}
 const image=await getMaterialPreview(projectId,ref.id,signal).then(link=>link.url).catch(error=>{
  if(signal.aborted)throw error
  return undefined
 })
 return {...item,ref,image}
}

export async function canvasResourcePreview(projectId:string,ref:MaterialRef,signal:AbortSignal){
 return (await getMaterialPreview(projectId,ref.id,signal)).url
}
