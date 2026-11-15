import { useEffect, useRef, useState } from 'react'
import { File } from 'lucide-react'
import { apiClient } from '@/api/client'

export function MaterialThumbnail({projectId,materialId}:{projectId:string;materialId:string}){
 const thumbnail=useRef<HTMLSpanElement>(null)
 const [url,setUrl]=useState<string>()
 useEffect(()=>{
  const element=thumbnail.current
  if(!element)return
  const controller=new AbortController()
  const observer=new IntersectionObserver(entries=>{
   if(!entries.some(entry=>entry.isIntersecting))return
   observer.disconnect()
   void apiClient.get<{url:string}>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/storage/materials/${encodeURIComponent(materialId)}/preview`,
    controller.signal,
   ).then(result=>{
    if(!controller.signal.aborted)setUrl(result.url)
   }).catch(()=>{/* Keep the file icon when preview is unavailable. */})
  },{rootMargin:'160px'})
  observer.observe(element)
  return ()=>{observer.disconnect();controller.abort()}
 },[projectId,materialId])
 return <span ref={thumbnail} className="server-material-thumbnail" aria-hidden="true">
  {url?<img src={url} alt="" decoding="async" onError={()=>setUrl(undefined)}/>:<File size={24}/>}
 </span>
}
