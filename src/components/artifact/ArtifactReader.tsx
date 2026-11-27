import {ModalDialog, ModalHeader, ModalBody} from '@/components/ui/modal'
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

function ArtifactReaderBody({children}: {children: ReactNode}) {
 const body = useRef<HTMLDivElement>(null)
 const [headings,setHeadings]=useState<{element:HTMLElement;label:string;level:number}[]>([])
 useEffect(()=>{
  const root=body.current
  if(!root)return
  const scan=()=>setHeadings(Array.from(root.querySelectorAll<HTMLElement>('.director-reply :is(h1,h2,h3,h4,h5,h6)'),
    element=>({element,label:element.textContent??'',level:Number(element.tagName[1])})).filter(entry=>entry.label.trim()))
  scan()
  const observer=new MutationObserver(scan)
  observer.observe(root,{childList:true,characterData:true,subtree:true})
  return ()=>observer.disconnect()
 },[])
 return <div className="artifact-reader-layout" data-toc={headings.length>0||undefined}>
     {headings.length>0&&<details className="artifact-toc" open><summary>目录</summary>
       <nav aria-label="文档目录">{headings.map(({element,label,level},index)=>
         <button type="button" key={index} style={{paddingInlineStart:Math.min(level-1,3)*10+8}}
           onClick={()=>element.scrollIntoView({block:'start',behavior:'instant'})}>{label}</button>)}</nav>
     </details>}
     <ModalBody className="artifact-reader-body" tabIndex={0} role="region" aria-label="完整正文" ref={body}>
       {children}
     </ModalBody>
   </div>
}

export function ArtifactReaderPanel({content,title,children,onAdd,onQuote,open,onOpenChange,trigger,opener}:{
 open:boolean;onOpenChange:(open:boolean)=>void;trigger?:ReactNode;opener?:HTMLElement|null
 content?:ArtifactContent;title?:string;children?:ReactNode;onAdd?:()=>boolean;onQuote?:()=>void
}){
 const focusComposer=useRef(false)
 const [full,setFull]=useState(false),[status,setStatus]=useState('')
 return <ModalDialog open={open} onOpenChange={next=>{
   if(next){setFull(false);setStatus('');focusComposer.current=false}
   onOpenChange(next)
 }} trigger={trigger} opener={opener} size={full ? 'full' : 'xl'} contentClassName="artifact-reader server-director-messages" data-reading-mode="comfortable" data-expanded={full||undefined}
   onCloseAutoFocus={event=>{if(focusComposer.current)event.preventDefault()}}>
   <ModalHeader title={<>{content?.title??title??'完整阅读'}{content?.version!==undefined&&<small> v{content.version}</small>}</>} className="artifact-toolbar" closeLabel="关闭" actions={<>
     {content&&<Button type="button" variant="ghost" size="sm" onClick={async()=>{
       try{await navigator.clipboard.writeText(content.text);setStatus('已复制完整内容。')}
       catch{setStatus('复制失败，请选中正文后手动复制。')}
     }}>复制完整内容</Button>}
     {onAdd&&<Button type="button" variant="ghost" size="sm" onClick={()=>setStatus(onAdd()?'已添加到画布。':'暂时无法添加，请检查画布保存状态。')}>添加到画布</Button>}
     {onQuote&&<Dialog.Close asChild><Button type="button" variant="ghost" size="sm" onClick={()=>{focusComposer.current=true;onQuote()}}>引用内容</Button></Dialog.Close>}
     <Button type="button" variant="ghost" size="sm" aria-pressed={full} onClick={()=>setFull(value=>!value)}>{full?'退出全屏':'全屏'}</Button>
   </>}/>
   {status&&<p className="artifact-reader-status" role="status">{status}</p>}
   <ArtifactReaderBody>{content?<DirectorReply text={content.text}/>:children}</ArtifactReaderBody>
 </ModalDialog>
}

export function ArtifactReader({content,title,children,opener,onClose,onAdd,onQuote}:{
 content?:ArtifactContent;title?:string;children?:ReactNode;opener?:HTMLElement|null;onClose:()=>void;onAdd?:()=>boolean;onQuote?:()=>void
}){
 return <ArtifactReaderPanel open onOpenChange={open=>{if(!open)onClose()}} opener={opener} content={content}
   title={title} onAdd={onAdd} onQuote={onQuote}>{children}</ArtifactReaderPanel>
}
