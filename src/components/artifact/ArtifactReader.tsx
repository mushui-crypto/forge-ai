import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog } from 'radix-ui'
import { Button } from '@/components/ui/button'
import type { ArtifactMessageReference } from '@/agent/artifact'
import { DirectorReply } from './DirectorReply'
import './artifact.css'

export type ArtifactReference = ArtifactMessageReference
 | {kind:'canvas-text';canvasId:string;objectId:string}
 | {kind:'output';path:string}
 | {kind:'material';projectId:string;materialId:string}
export type ArtifactContent = {reference:ArtifactReference;title:string;text:string;version?:number}

export function ArtifactReaderPanel({content,title,children,onAdd,onQuote}:{
 content?:ArtifactContent;title?:string;children?:ReactNode;onAdd?:()=>boolean;onQuote?:()=>void
}){
 const [body,setBody]=useState<HTMLDivElement|null>(null)
 const focusComposer=useRef(false)
 const [full,setFull]=useState(false),[status,setStatus]=useState('')
 const [headings,setHeadings]=useState<{element:HTMLElement;label:string;level:number}[]>([])
 useEffect(()=>{
  const root=body
  if(!root)return
  const scan=()=>setHeadings(Array.from(root.querySelectorAll<HTMLElement>('.director-reply :is(h1,h2,h3,h4,h5,h6)'),
    element=>({element,label:element.textContent??'',level:Number(element.tagName[1])})).filter(entry=>entry.label.trim()))
  scan()
  const observer=new MutationObserver(scan)
  observer.observe(root,{childList:true,subtree:true})
  return ()=>observer.disconnect()
 },[body,content?.text])
 return <Dialog.Portal>
  <Dialog.Overlay className="director-reading-overlay"/>
  <Dialog.Content className="artifact-reader server-director-messages" data-reading-mode="comfortable" data-expanded={full||undefined}
   aria-describedby={undefined} onCloseAutoFocus={event=>{if(focusComposer.current)event.preventDefault()}}>
   <header className="artifact-toolbar">
    <Dialog.Title>{content?.title??title??'完整阅读'}{content?.version!==undefined&&<small> v{content.version}</small>}</Dialog.Title>
    <div>
     {content&&<Button type="button" variant="ghost" size="sm" onClick={async()=>{
      try{await navigator.clipboard.writeText(content.text);setStatus('已复制完整内容。')}
      catch{setStatus('复制失败，请选中正文后手动复制。')}
     }}>复制完整内容</Button>}
     {onAdd&&<Button type="button" variant="ghost" size="sm" onClick={()=>setStatus(onAdd()?'已添加到画布。':'暂时无法添加，请检查画布保存状态。')}>添加到画布</Button>}
     {onQuote&&<Dialog.Close asChild><Button type="button" variant="ghost" size="sm" onClick={()=>{focusComposer.current=true;onQuote()}}>引用内容</Button></Dialog.Close>}
     <Button type="button" variant="ghost" size="sm" aria-pressed={full} onClick={()=>setFull(value=>!value)}>{full?'退出全屏':'全屏'}</Button>
     <Dialog.Close asChild><Button type="button" variant="ghost" size="sm">关闭</Button></Dialog.Close>
    </div>
   </header>
   {status&&<p className="artifact-reader-status" role="status">{status}</p>}
   <div className="artifact-reader-layout" data-toc={headings.length>0||undefined}>
    {headings.length>0&&<details className="artifact-toc" open><summary>目录</summary>
     <nav aria-label="文档目录">{headings.map(({element,label,level},index)=>
      <button type="button" key={index} style={{paddingInlineStart:Math.min(level-1,3)*10+8}}
       onClick={()=>element.scrollIntoView({block:'start',behavior:'instant'})}>{label}</button>)}</nav>
    </details>}
    <div className="artifact-reader-body" tabIndex={0} role="region" aria-label="完整正文" ref={setBody}>
     {content?<DirectorReply text={content.text}/>:children}
    </div>
   </div>
  </Dialog.Content>
 </Dialog.Portal>
}

export function ArtifactReader({content,title,children,opener,onClose,onAdd,onQuote}:{
 content?:ArtifactContent;title?:string;children?:ReactNode;opener?:HTMLElement|null;onClose:()=>void;onAdd?:()=>boolean;onQuote?:()=>void
}){
 return <Dialog.Root open onOpenChange={open=>{
  if(!open){onClose();requestAnimationFrame(()=>{if(document.activeElement===document.body)opener?.focus()})}
 }}>
  <ArtifactReaderPanel content={content} title={title} onAdd={onAdd} onQuote={onQuote}>{children}</ArtifactReaderPanel>
 </Dialog.Root>
}
