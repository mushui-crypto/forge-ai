import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '@/api/client'

export type MaterialImageVariant='thumbnail'|'preview'|'original'
export type MaterialResourceState='ready'|'pending'|'failed'|'unsupported'
type ResourceResponse={url?:string;expiresAt?:string;expiresIn?:number;state:MaterialResourceState;resourceVersion?:string}
type CachedResource=ResourceResponse&{expiresAtMs:number}
const links=new Map<string,CachedResource>()
const pending=new Map<string,Promise<CachedResource>>()
const refreshMargin=15_000
const maxEntries=512
let accessScope='anonymous'
const derivativeProcessorVersion='image-v1'

function cacheKey(projectId:string,materialId:string,variant:MaterialImageVariant){return `${accessScope}\u0000${projectId}\u0000${materialId}\u0000${variant}\u0000${variant==='original'?'original-v1':derivativeProcessorVersion}`}
function clearResources(){links.clear();pending.clear()}
function abortError(){return new DOMException('The operation was aborted.','AbortError')}
function observeAbort<T>(promise:Promise<T>,signal?:AbortSignal):Promise<T>{
  if(!signal)return promise
  if(signal.aborted)return Promise.reject(abortError())
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal.removeEventListener('abort',abort);reject(abortError())}
    signal.addEventListener('abort',abort,{once:true})
    promise.then(value=>{signal.removeEventListener('abort',abort);resolve(value)},error=>{signal.removeEventListener('abort',abort);reject(error)})
  })
}

/** Prevent signed private URLs from crossing account/session boundaries in the shared browser cache. */
export function setMaterialPreviewAccessScope(scope:string){
  const next=scope||'anonymous'
  if(next===accessScope)return
  accessScope=next;clearResources()
}

export function invalidateMaterialResource(projectId:string,materialId:string,variant?:MaterialImageVariant){
  for(const item of ['thumbnail','preview','original'] as const){
    if(variant&&item!==variant)continue
    const key=cacheKey(projectId,materialId,item)
    links.delete(key);pending.delete(key)
  }
}
/** Backwards-compatible invalidator used by PR-02 call sites. */
export const invalidateMaterialPreview=invalidateMaterialResource

export async function getMaterialResource(projectId:string,materialId:string,variant:MaterialImageVariant='original',signal?:AbortSignal):Promise<CachedResource>{
  const key=cacheKey(projectId,materialId,variant),cached=links.get(key)
  const cacheIsFresh=cached&&(cached.state==='ready'?cached.expiresAtMs>Date.now()+refreshMargin:cached.expiresAtMs>Date.now())
  if(cached&&cacheIsFresh)return observeAbort(Promise.resolve(cached),signal)
  if(cached)links.delete(key)
  let request=pending.get(key)
  if(!request){
    const base=`/api/v1/projects/${encodeURIComponent(projectId)}/storage/materials/${encodeURIComponent(materialId)}/preview`
    const path=`${base}?variant=${variant}` as `/api/v1/${string}`
    request=apiClient.get<ResourceResponse>(path).then(result=>{
      const parsed=Date.parse(result.expiresAt??'')
      const expiry=Number.isFinite(parsed)?parsed:result.expiresIn?Date.now()+result.expiresIn*1000:
        Date.now()+(result.state==='pending'?1200:result.state==='ready'?0:20_000)
      const value={...result,expiresAtMs:expiry}
      if(pending.get(key)===request&&expiry>Date.now()+100){
        links.delete(key);links.set(key,value)
        while(links.size>maxEntries)links.delete(links.keys().next().value!)
      }
      return value
    }).finally(()=>{if(pending.get(key)===request)pending.delete(key)})
    pending.set(key,request)
  }
  return observeAbort(request,signal)
}

/** Existing callers keep receiving Original because the unqualified preview API is unchanged. */
export async function getMaterialPreview(projectId:string,materialId:string,signal?:AbortSignal){
  const result=await getMaterialResource(projectId,materialId,'original',signal)
  if(result.state!=='ready'||!result.url)throw new Error('无法读取原始素材。')
  return {url:result.url,expiresAt:result.expiresAtMs}
}

export function useMaterialResource(projectId:string|undefined,materialId:string|undefined,variant:MaterialImageVariant,enabled=true){
  const [state,setState]=useState<{url?:string;status?:MaterialResourceState;expiresAt?:number;error?:unknown;loading:boolean}>({loading:false})
  const [attempt,setAttempt]=useState(0)
  const retry=useCallback(()=>{
    if(projectId&&materialId)invalidateMaterialResource(projectId,materialId,variant)
    setAttempt(value=>value+1)
  },[projectId,materialId,variant])
  useEffect(()=>{
    if(!enabled||!projectId||!materialId){setState({loading:false});return}
    const controller=new AbortController()
    let timer:ReturnType<typeof setTimeout>|undefined
    setState({loading:true})
    void getMaterialResource(projectId,materialId,variant,controller.signal).then(resource=>{
      if(controller.signal.aborted)return
      setState({url:resource.url,status:resource.state,expiresAt:resource.expiresAtMs,loading:false})
      if(resource.state==='pending')timer=setTimeout(()=>setAttempt(value=>value+1),1200)
      else if(resource.state==='ready'){
        const delay=Math.max(1000,resource.expiresAtMs-Date.now()-refreshMargin)
        timer=setTimeout(()=>{invalidateMaterialResource(projectId,materialId,variant);setAttempt(value=>value+1)},delay)
      }
    }).catch(error=>{if(!controller.signal.aborted)setState({error,loading:false})})
    return()=>{controller.abort();if(timer)clearTimeout(timer)}
  },[projectId,materialId,variant,enabled,attempt])
  return {...state,retry}
}

/** PR-02 compatibility hook. Its implicit variant remains Original. */
export function useMaterialPreview(projectId:string|undefined,materialId:string|undefined,enabled=true){
  const resource=useMaterialResource(projectId,materialId,'original',enabled)
  return {...resource,retry:resource.retry}
}
