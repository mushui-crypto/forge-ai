import { useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ImagePlus, Plus, X } from 'lucide-react'

export type CanvasImageAction='prompt'

export function CanvasImagePrompt({name,modelControl,onClose,onSend}:{name:string;modelControl:ReactNode;onClose:()=>void;onSend:(prompt:string,includeReference:boolean)=>Promise<void>}){
 const [prompt,setPrompt]=useState('')
 const [includeReference,setIncludeReference]=useState(true)
 const [sending,setSending]=useState(false)
 const [error,setError]=useState('')
 const request=useRef(false)
 const send=async()=>{
  if(!prompt.trim()||request.current)return
  request.current=true;setSending(true);setError('')
  try{await onSend(prompt.trim(),includeReference);onClose()}
  catch(reason){setError(reason instanceof Error?reason.message:'发送失败，请重试。')}
  finally{request.current=false;setSending(false)}
 }
 return <form className="canvas-image-prompt" aria-label="使用提示编辑" onSubmit={event=>{event.preventDefault();void send()}} onKeyDown={event=>{
  if(event.key==='Escape'&&!sending){event.preventDefault();event.stopPropagation();onClose()}
 }}>
  <textarea autoFocus rows={2} aria-label="编辑提示" placeholder="描述你想怎么改…" value={prompt} maxLength={10000} disabled={sending} onChange={event=>setPrompt(event.target.value)} onKeyDown={event=>{
   if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void send()}
  }}/>
  <div className="canvas-image-prompt-row">
   <button type="button" className={includeReference?'canvas-image-reference-chip':''}
    title={includeReference?name:'引用当前图片'} aria-label={includeReference?'取消引用图片':'引用当前图片'} disabled={sending} onClick={()=>setIncludeReference(value=>!value)}>
    {includeReference?<><ImagePlus size={15}/>图片<X size={13}/></>:<Plus size={16}/>}
   </button>
   <div className="canvas-image-model">{modelControl}</div>
   <button className="canvas-image-send" type="submit" title="发送" aria-label="发送" disabled={sending||!prompt.trim()}><ArrowUp size={16}/></button>
  </div>
  {error&&<p role="alert">{error}</p>}
 </form>
}
