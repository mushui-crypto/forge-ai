import {useCallback,useEffect,useRef,useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import type {CanvasSaveState} from '@/app/providers/useCanvasController'
import {canvasObjectInput,canvasObjectView,type CanvasObjectView} from '@/presentation/canvas-mapper'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'

type Saved={canvas:ConnectionCanvas;definitionId?:string}
type Request=(base:ConnectionCanvas)=>Promise<Saved>

export function useDirectCanvasSave(enabled:boolean,data:ConnectionCanvas,onSaved:(data:ConnectionCanvas)=>Promise<void>){
  const id=data.document.id
  const path=`/api/v1/canvas-drafts/${encodeURIComponent(id)}` as const
  const route=`/api/v1/projects/${encodeURIComponent(id)}/canvases/${encodeURIComponent(id)}` as const
  const confirmed=useRef(data)
  const latest=useRef<CanvasObjectView[]|null>(null)
  const pending=useRef<Request|null>(null)
  const pendingExternal=useRef(false)
  const [createdDefinition,setCreatedDefinition]=useState<string>()
  const inFlight=useRef(false)
  const [status,setStatus]=useState<CanvasSaveState>(data.document.revision?'Saved':'Unsaved')
  const [error,setError]=useState('')
  const alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  useEffect(()=>{
    if(!inFlight.current&&!pending.current&&data.document.revision>=confirmed.current.document.revision)confirmed.current=data
  },[data])
  useEffect(()=>{
    if(!enabled||!['Creating','Saving','Error','Conflict'].includes(status))return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[enabled,status])

  async function save(nextRequest?:Request,external=false):Promise<Saved|undefined>{
    if(inFlight.current||!alive.current)return
    inFlight.current=true
    setError('')
    let externalResult:Saved|undefined
    try{
      if(nextRequest){pending.current=nextRequest;pendingExternal.current=external}
      while(alive.current&&(pending.current||latest.current)){
        const base=confirmed.current
        if(!pending.current&&latest.current){
          const entries=latest.current.map(object=>[object.id,canvasObjectInput(object)] as const)
          latest.current=null
          const before=new Map(base.objects.map(object=>[object.id,canvasObjectInput(canvasObjectView(object))]))
          const objectIds=entries.map(([objectId])=>objectId)
          const toObject=([objectId,fields]:typeof entries[number])=>({...fields,id:objectId,projectId:id,documentId:id,revision:1})
          const upsert=entries.filter(([objectId,fields])=>JSON.stringify(fields)!==JSON.stringify(before.get(objectId))).map(toObject)
          const deleteIds=base.document.objectIds.filter(id=>!objectIds.includes(id))
          if(!upsert.length&&!deleteIds.length&&JSON.stringify(objectIds)===JSON.stringify(base.document.objectIds))continue
          const key=crypto.randomUUID()
          pending.current=base.document.revision
            ?async()=>({canvas:await apiClient.patch<ConnectionCanvas>(route,{expectedRevision:base.document.revision,upsert,deleteIds,objectIds},key)})
            :()=>apiClient.post<Saved>(path,{expectedRevision:0,objects:entries.map(toObject)},key)
        }
        if(!pending.current)continue
        setStatus(base.document.revision?'Saving':'Creating')
        const saved=await pending.current(base)
        const savedExternal=pendingExternal.current
        pendingExternal.current=false
        pending.current=null
        confirmed.current=saved.canvas
        if(saved.definitionId)setCreatedDefinition(saved.definitionId)
        if(savedExternal){
          externalResult=saved
          const edited=latest.current
          if(edited){
            const previous=new Set(base.document.objectIds)
            latest.current=[...edited,...saved.canvas.objects.filter(object=>!previous.has(object.id)).map(object=>canvasObjectView(object))]
          }
        }
        await onSaved(saved.canvas)
      }
      setStatus(confirmed.current.document.revision?'Saved':'Unsaved')
      return externalResult
    }catch(cause){
      const conflict=cause instanceof ApiClientError&&cause.status===409
      const uncertain=cause instanceof ApiClientError&&(cause.retryable||cause.code==='INVALID_RESPONSE')
      if(pendingExternal.current&&!uncertain){pending.current=null;pendingExternal.current=false}
      const rejectedExternal=external&&!externalResult&&!pending.current&&!latest.current
      setStatus(rejectedExternal?(confirmed.current.document.revision?'Saved':'Unsaved'):conflict?'Conflict':'Error')
      if(!rejectedExternal)setError(conflict?'其他会话已更新草稿。当前修改仍在此页面。':'保存未确认。当前修改仍在此页面。')
      if(external&&!externalResult)throw cause
      return externalResult
    }finally{inFlight.current=false}
  }

  function persist(next:CanvasObjectView[]){
    latest.current=next
    if(!pending.current&&!inFlight.current)void save()
  }
  const dirty=useCallback(()=>Boolean(inFlight.current||pending.current||latest.current),[])
  const retry=()=>{if(status==='Error')void save()}
  async function discard(){
    if(inFlight.current)return
    let fresh:ConnectionCanvas
    try{fresh=await apiClient.get<ConnectionCanvas>(path)}
    catch{setError('无法读取已保存版本。当前修改仍在此页面。');return}
    pending.current=null
    pendingExternal.current=false
    latest.current=null
    confirmed.current=fresh
    await onSaved(fresh)
    setStatus('Saved')
    setError('')
  }
  async function command(request:Request){
    if(dirty())throw Error('请先等待画布保存。')
    const result=await save(request,true)
    if(!result)throw Error('无法确认保存。')
    return result
  }
  return {status,error,persist,dirty,retry,discard,command,createdDefinition}
}
