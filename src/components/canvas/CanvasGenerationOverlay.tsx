import { useEffect, useEffectEvent, useState } from 'react'
import { apiClient } from '@/api/client'
import { getMaterialPreview } from '@/app/service-access/material-preview'
import { Button } from '@/components/ui/button'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import type { CanvasGenerationRun, CanvasNodeRun } from '@/infrastructure/repository/canvas-generation'
import type { ConnectionCanvas } from '@/services/workflow/canvas-connections'

export function CanvasGenerationOverlay({projectId,canvasId,canEdit,canConfirm,onSaved,onError,onNodeRuns,onFocusGeneration}:{
 projectId:string;canvasId:string;canEdit:boolean;canConfirm:boolean;onSaved:(data:ConnectionCanvas)=>Promise<void>;onError:(message:string)=>void;onNodeRuns:(runs:CanvasNodeRun[])=>void
 onFocusGeneration:(runs:CanvasGenerationRun[])=>void
}){
 const [runs,setRuns]=useState<CanvasGenerationRun[]>([])
 const [selected,setSelected]=useState<Record<string,string[]>>({})
 const [busy,setBusy]=useState<string|null>(null)
 const [previews,setPreviews]=useState<Record<string,string>>({})
 const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
 const route=`${path}/canvases/${encodeURIComponent(canvasId)}/generations` as const
 const focusGeneration=useEffectEvent(onFocusGeneration)
 useEffect(()=>{if(runs.length)focusGeneration(runs)},[runs])
 useEffect(()=>{
  const controller=new AbortController()
  const previewRequests=new Set<string>()
  const loadedResults=new Set<string>()
  let timer:ReturnType<typeof setTimeout>
  async function poll(){
   try{
    const data=await apiClient.get<{runs:CanvasGenerationRun[];nodeRuns?:CanvasNodeRun[]}>(route,controller.signal)
    if(controller.signal.aborted)return
    setRuns(data.runs)
    onNodeRuns(data.nodeRuns??[])
    const finished=(data.nodeRuns??[]).filter(run=>run.state==='completed'&&!loadedResults.has(run.runId))
    if(finished.length){
     const canvas=await apiClient.get<ConnectionCanvas>(`${path}/canvases/${encodeURIComponent(canvasId)}`,controller.signal)
     if(controller.signal.aborted)return
     await onSaved(canvas)
     finished.forEach(run=>loadedResults.add(run.runId))
    }
    const materialIds=data.runs.flatMap(run=>run.candidates?.map(candidate=>candidate.materialId)??[])
    for(const id of materialIds){
     if(previewRequests.has(id))continue
     previewRequests.add(id)
     void getMaterialPreview(projectId,id,controller.signal)
      .then(({url})=>{if(!controller.signal.aborted)setPreviews(current=>({...current,[id]:url}))})
      .catch(()=>previewRequests.delete(id))
    }
   }catch{/* Preserve the current canvas while retrying. */}
   finally{if(!controller.signal.aborted)timer=setTimeout(poll,1500)}
  }
  void poll()
  return ()=>{controller.abort();clearTimeout(timer)}
 },[route,path,canvasId,onNodeRuns,onSaved])
 return runs.filter(run=>!run.generation.targetObjectId).map(run=>{
  const first=run.generation.slots[0]
  if(!first)return null
  const left=Math.min(...run.generation.slots.map(slot=>slot.x)),top=Math.min(...run.generation.slots.map(slot=>slot.y))
  const width=Math.max(...run.generation.slots.map(slot=>slot.x+slot.width))-left,height=Math.max(...run.generation.slots.map(slot=>slot.y+slot.height))-top
  const emptySlot=run.generation.emptySlot
  const imageCount=run.generation.slots.length
  const isBatch=run.generation.type==='image'&&imageCount>1
  const ids=selected[run.runId]??[]
  return <section key={run.runId} className="canvas-generation" data-canvas-generation aria-label={run.candidates?'候选图片':run.generation.type==='image'?'正在生成图片':'正在生成文本'}
   style={{left:left+50,top:top+68,width,height}}>
   {run.generation.slots.map((slot,index)=>{
    const candidate=run.candidates?.find((item,position)=>(item.slotIndex??position)===index),checked=!!candidate&&ids.includes(candidate.id)
    const style={left:slot.x-left,top:slot.y-top,width:slot.width,height:slot.height}
    const preview=candidate&&previews[candidate.materialId]
    return candidate&&preview?<button type="button" className="canvas-generation-tile" key={candidate.id} style={style} aria-label={candidate.name} aria-pressed={checked}
     disabled={!canEdit||busy===run.runId} onClick={()=>setSelected(current=>({...current,[run.runId]:checked?ids.filter(id=>id!==candidate.id):[...ids,candidate.id]}))}>
     <img src={preview} alt="" draggable={false}/>
    </button>:<div key={index} className={`canvas-generation-tile${run.interrupted?'':' is-loading'}`} style={style} aria-hidden="true">{!run.interrupted&&!candidate&&<GenerationSpinner/>}</div>
   })}
   {emptySlot&&<div className="canvas-generation-tile is-empty" aria-hidden="true" style={{left:emptySlot.x-left,top:emptySlot.y-top,width:emptySlot.width,height:emptySlot.height}}/>}
   {isBatch&&<div className="canvas-generation-footer">
    <span role="status">已生成 {run.candidates?.length??0} / {imageCount} 张{run.interrupted&&' · 生成中断'}</span>
    {canEdit&&<Button className="ui-button primary" disabled={!run.ready||!ids.length||!!busy||!canConfirm} onClick={async()=>{
    setBusy(run.runId)
    try{
     const data=await apiClient.post<ConnectionCanvas>(`${route}/${encodeURIComponent(run.runId)}`,{ids})
     await onSaved(data);setRuns(current=>current.filter(item=>item.runId!==run.runId))
    }catch(error){onError(error instanceof Error?error.message:'添加图片失败。')}
    finally{setBusy(null)}
   }}>确认添加{ids.length>0&&` · ${ids.length}`}</Button>}
   </div>}
  </section>
 })
}
