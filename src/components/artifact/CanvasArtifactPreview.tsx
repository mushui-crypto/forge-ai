import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import type { ArtifactMessageReference } from '@/agent/artifact'
import { ArtifactReader, type ArtifactContent } from './ArtifactReader'

export function CanvasArtifactPreview({projectId,canvasId,objectId,title,text,reference,onQuote}:{
 projectId:string;canvasId:string;objectId:string;title:string;text?:string;reference?:ArtifactMessageReference;onQuote?:()=>void
}){
 const [expanded,setExpanded]=useState(false),[open,setOpen]=useState(false),[opener,setOpener]=useState<HTMLElement|null>(null)
 const [remote,setRemote]=useState<{key:string;text?:string;failed?:boolean}>()
 const key=reference?JSON.stringify([projectId,canvasId,reference.conversationId,reference.messageId]):null
 const load=Boolean(key&&(expanded||open))
 useEffect(()=>{
  if(!load||!key)return
  const [p,c,conversation,message]=JSON.parse(key) as [string,string,string,string]
  const controller=new AbortController()
  void apiClient.get<{conversation:{canvasId:string};messages:{id:string;role:string;content:string}[]}>(
   `/api/v1/projects/${encodeURIComponent(p)}/conversations/${encodeURIComponent(conversation)}`,controller.signal
  ).then(result=>{
   if(controller.signal.aborted)return
   const source=result.conversation.canvasId===c?result.messages.find(row=>row.id===message&&row.role==='assistant'):undefined
   setRemote(source?{key,text:source.content}:{key,failed:true})
  }).catch(()=>{if(!controller.signal.aborted)setRemote({key,failed:true})})
  return ()=>controller.abort()
 },[key,load])
 const content=reference?(remote?.key===key?remote?.text:text):text
 const excerpt=content?content.replace(/\s+/g,' ').trim():''
 const shortExcerpt=excerpt.length>96?`${excerpt.slice(0,96)}…`:excerpt
 const reading:ArtifactContent|undefined=content===undefined?undefined:{
  title,text:content,reference:reference??{kind:'canvas-text',canvasId,objectId},
 }
 return <div className="canvas-artifact-preview" onPointerDown={event=>{if(event.target instanceof Element&&event.target.closest('button,p'))event.stopPropagation()}} onDoubleClick={event=>event.stopPropagation()}>
  <strong><FileText size={14}/>{title}</strong>
  {expanded?<p>{content===undefined?(remote?.key===key&&remote?.failed?'正文不可用。':'正在读取正文…'):content.slice(0,280)}</p>:shortExcerpt?<p className="canvas-artifact-excerpt">{shortExcerpt}</p>:null}
  <div>
   <Button type="button" variant="ghost" size="xs" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>{expanded?'折叠':'预览'}</Button>
   <Button type="button" variant="ghost" size="xs" onClick={event=>{setOpener(event.currentTarget);setOpen(true)}}>完整阅读</Button>
  </div>
  {open&&<ArtifactReader content={reading} title={title} opener={opener} onClose={()=>setOpen(false)} onQuote={reading?onQuote:undefined}>
   <p role="status">{remote?.key===key&&remote?.failed?'正文不可用。':'正在读取正文…'}</p>
  </ArtifactReader>}
 </div>
}
