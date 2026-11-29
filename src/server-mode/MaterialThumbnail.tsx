import { useEffect, useRef, useState, type ReactNode } from 'react'
import { File, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMaterialResource } from '@/app/service-access/material-preview'

export function MaterialThumbnail({projectId,materialId,renderAction,disabled=false}:{projectId:string;materialId:string;renderAction?:(thumbnail:ReactNode)=>ReactNode;disabled?:boolean}){
 const thumbnail=useRef<HTMLSpanElement>(null)
 const [visible,setVisible]=useState(false)
 const [retried,setRetried]=useState(false)
 const retryControl=useRef<HTMLButtonElement>(null)
 const restoreRetryFocus=useRef(false)
 const preview=useMaterialResource(projectId,materialId,'thumbnail',visible)
 useEffect(()=>{setRetried(false);restoreRetryFocus.current=false},[projectId,materialId])
 useEffect(()=>{
  if(restoreRetryFocus.current&&!preview.loading&&!disabled){
   if(document.activeElement===document.body||document.activeElement===retryControl.current)retryControl.current?.focus()
   restoreRetryFocus.current=false
  }
 },[preview.loading,disabled])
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
 const retry=(preview.imageFailed||retried)&&<Button ref={retryControl} type="button" variant="outline" size="icon-xs" className="material-thumbnail-retry" data-image-retry data-image-failed={preview.imageFailed||undefined} aria-label="重新加载图片" aria-busy={preview.loading} disabled={disabled||preview.loading} onClick={()=>{restoreRetryFocus.current=true;setRetried(true);preview.retry()}}><RotateCw size={14}/></Button>
 const image=<span ref={thumbnail} className="server-material-thumbnail">
  {preview.url?<img src={preview.url} alt="" decoding="async" onError={preview.reportImageError} onLoad={preview.reportImageLoad}/>:<File size={24} aria-hidden="true"/>}
  {!renderAction&&retry}
 </span>
 // Interactive consumers render their original action around only the image.
 // The recovery control remains its sibling, never interactive button content.
 return renderAction?<>{renderAction(image)}{retry}</>:image
}
