import {useEffect, useRef, useState} from 'react'
import {Button} from './button'

type UndoNotice = {message: string; undo: () => void | Promise<void>; historyToken?:unknown}
/** One transient action, scoped to the mounted workspace; never intercept text editing. */
export function useUndoToast(scope?:string, historyToken?:unknown) {
 const [notice,setNotice]=useState<UndoNotice|null>(null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const running=useRef(false)
 useEffect(()=>{setNotice(null);setError('')},[scope])
 const tokenRef=useRef(historyToken)
 tokenRef.current=historyToken
 useEffect(()=>{if(notice?.historyToken!==undefined&&notice.historyToken!==historyToken)setNotice(null)},[historyToken,notice])
 const perform=async()=>{
  if(!notice||running.current)return
  if(notice.historyToken!==undefined&&notice.historyToken!==tokenRef.current){setNotice(null);return}
  running.current=true;setBusy(true);setError('')
  try{await notice.undo();setNotice(null)}catch(reason){setError(reason instanceof Error?reason.message:'撤销失败，请重试')}finally{running.current=false;setBusy(false)}
 }
 useEffect(()=>{
  if(!notice||busy||error)return
  const timer=setTimeout(()=>setNotice(null),10000)
  return()=>clearTimeout(timer)
 },[notice,busy,error])
 useEffect(()=>{
  if(!notice)return
  const key=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.shiftKey||!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='z')return
   if(event.target instanceof Element&&event.target.closest('input,textarea,[contenteditable="true"],[role="dialog"],[role="alertdialog"]'))return
   event.preventDefault();event.stopImmediatePropagation();void perform()
  }
  window.addEventListener('keydown',key,true)
  return()=>window.removeEventListener('keydown',key,true)
 })
 return {notify:(message:string,undo:UndoNotice['undo'],historyToken?:unknown)=>{setError('');setNotice({message,undo,historyToken})},toast:notice&&<div className="undo-toast" role="status" aria-live="polite"><span>{error||notice.message}</span><Button variant="outline" size="sm" disabled={busy} onClick={()=>void perform()}>{busy?'正在撤销…':'撤销'}</Button><Button variant="ghost" size="icon-sm" aria-label="关闭提示" disabled={busy} onClick={()=>setNotice(null)}>×</Button></div>}
}
