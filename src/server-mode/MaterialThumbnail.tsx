import { useEffect, useRef, useState } from 'react'
import { File } from 'lucide-react'
import { useMaterialResource } from '@/app/service-access/material-preview'

export function MaterialThumbnail({projectId,materialId}:{projectId:string;materialId:string}){
 const thumbnail=useRef<HTMLSpanElement>(null)
 const [visible,setVisible]=useState(false)
 const preview=useMaterialResource(projectId,materialId,'thumbnail',visible)
 useEffect(()=>{
  const element=thumbnail.current
  if(!element)return
  const observer=new IntersectionObserver(entries=>{
   if(!entries.some(entry=>entry.isIntersecting))return
   observer.disconnect()
   setVisible(true)
  },{rootMargin:'160px'})
  observer.observe(element)
  return ()=>observer.disconnect()
 },[projectId,materialId])
 return <span ref={thumbnail} className="server-material-thumbnail" >
  {preview.imageFailed?<button type="button" data-image-retry aria-label="重新加载图片" onClick={event=>{event.stopPropagation();preview.retry()}}>重试</button>:preview.url?<img src={preview.url} alt="" loading="lazy" decoding="async" onError={preview.reportImageError} onLoad={preview.reportImageLoad}/>:<File size={24}/>}
 </span>
}
