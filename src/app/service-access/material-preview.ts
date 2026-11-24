import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '@/api/client'

type PreviewLink={url:string;expiresAt?:string;expiresIn?:number}
type CachedLink={url:string;expiresAt:number}
const links=new Map<string,CachedLink>()
const pending=new Map<string,Promise<CachedLink>>()
const refreshMargin=15_000
const maxEntries=512

function cacheKey(projectId:string,materialId:string){return `${projectId}\u0000${materialId}`}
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

export function invalidateMaterialPreview(projectId:string,materialId:string){
  const key=cacheKey(projectId,materialId)
  links.delete(key)
  pending.delete(key)
}

export async function getMaterialPreview(projectId:string,materialId:string,signal?:AbortSignal):Promise<CachedLink>{
  const key=cacheKey(projectId,materialId),cached=links.get(key)
  if(cached&&cached.expiresAt>Date.now()+refreshMargin)return observeAbort(Promise.resolve(cached),signal)
  if(cached)links.delete(key)
  let request=pending.get(key)
  if(!request){
    const path=`/api/v1/projects/${encodeURIComponent(projectId)}/storage/materials/${encodeURIComponent(materialId)}/preview` as `/api/v1/${string}`
    request=apiClient.get<PreviewLink>(path).then(result=>{
      const expiry=Date.parse(result.expiresAt??'')||Date.now()+(result.expiresIn??0)*1000
      const value={url:result.url,expiresAt:expiry}
      if(pending.get(key)===request&&expiry>Date.now()+1000){
        links.delete(key);links.set(key,value)
        while(links.size>maxEntries)links.delete(links.keys().next().value!)
      }
      return value
    }).finally(()=>{if(pending.get(key)===request)pending.delete(key)})
    pending.set(key,request)
  }
  return observeAbort(request,signal)
}

export function useMaterialPreview(projectId:string|undefined,materialId:string|undefined,enabled=true){
  const [state,setState]=useState<{url?:string;expiresAt?:number;error?:unknown;loading:boolean}>({loading:false})
  const [attempt,setAttempt]=useState(0)
  const retry=useCallback(()=>{
    if(projectId&&materialId)invalidateMaterialPreview(projectId,materialId)
    setAttempt(value=>value+1)
  },[projectId,materialId])
  useEffect(()=>{
    if(!enabled||!projectId||!materialId){setState({loading:false});return}
    const controller=new AbortController()
    let refreshTimer:ReturnType<typeof setTimeout>|undefined
    setState({loading:true})
    void getMaterialPreview(projectId,materialId,controller.signal).then(link=>{
      if(controller.signal.aborted)return
      setState({url:link.url,expiresAt:link.expiresAt,loading:false})
      const delay=Math.max(1000,link.expiresAt-Date.now()-refreshMargin)
      refreshTimer=setTimeout(()=>{
        invalidateMaterialPreview(projectId,materialId)
        setAttempt(value=>value+1)
      },delay)
    }).catch(error=>{if(!controller.signal.aborted)setState({error,loading:false})})
    return ()=>{controller.abort();if(refreshTimer)clearTimeout(refreshTimer)}
  },[projectId,materialId,enabled,attempt])
  return {...state,retry}
}
