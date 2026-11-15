import { CanvasExecutionPanel } from '../components/canvas/CanvasExecutionPanel'
import type { RunDetail } from '../services/workflow/canvas-execution'
import { readWorkflowBinding } from '../infrastructure/repository/workflow-binding'
import { useEffect, useMemo, useRef, useState } from 'react'
import { apiClient } from '../api/client'
import { serverConnectionPort } from '../app/service-access/connection-ports'
import { canvasObjectView } from '../presentation/canvas-mapper'
import { WorkflowConnections } from '../components/canvas/WorkflowConnections'
import { Button } from '../components/ui/button'
import type { ConnectionCanvas } from '../services/workflow/canvas-connections'
import '../components/canvas/canvas.css'

export function ServerConnectionCanvas({data,actorId,authEpoch,canEdit,onSaved}:{data:ConnectionCanvas;actorId:string;authEpoch:number;canEdit:boolean;onSaved:()=>Promise<void>}) {
  const {projectId,id:canvasId}=data.document
  const port=useMemo(()=>serverConnectionPort(projectId,canvasId,actorId,canEdit),[projectId,canvasId,actorId,canEdit])
  const [objects,setObjects]=useState(data.objects),[selected,setSelected]=useState<string[]>([]),[camera,setCamera]=useState({x:0,y:0,zoom:1})
  const [projection,setProjection]=useState<RunDetail|null>(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [past,setPast]=useState<typeof objects[]>([]),[future,setFuture]=useState<typeof objects[]>([])
  const board=useRef<HTMLDivElement>(null),active=useRef(true)
  const drag=useRef<{id:string|null;x:number;y:number;camera:typeof camera;objects:typeof objects;changed:boolean}|null>(null)
  useEffect(()=>{setObjects(data.objects)},[data.objects])
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  async function persist(next:typeof objects,kind:'new'|'undo'|'redo'='new'){
    if(busy||!canEdit)return
    setBusy(true);setError('')
    try {
      const desired=next.map(o=>({...o,content:data.objects.find(current=>current.id===o.id)?.content??o.content}))
      await apiClient.patch(`/api/v1/projects/${projectId}/canvases/${canvasId}`,{expectedRevision:data.document.revision,upsert:desired,deleteIds:[]})
      if(!active.current)return
      if(kind==='undo'){setPast(p=>p.slice(0,-1));setFuture(f=>[...f,data.objects])}
      else if(kind==='redo'){setFuture(f=>f.slice(0,-1));setPast(p=>[...p,data.objects])}
      else{setPast(p=>[...p.slice(-39),data.objects]);setFuture([])}
      await onSaved()
    }catch(cause){if(active.current){setObjects(data.objects);setError(cause instanceof Error?cause.message:'对象保存失败，请重新加载。')}}finally{if(active.current)setBusy(false)}
  }
  useEffect(()=>{
    const stage=board.current;if(!stage)return
    const wheel=(e:WheelEvent)=>{e.preventDefault();const rect=stage.getBoundingClientRect();setCamera(c=>{if(e.ctrlKey||e.metaKey){const zoom=Math.max(.1,Math.min(8,c.zoom*Math.exp(-e.deltaY/300))),ratio=zoom/c.zoom,x=e.clientX-rect.left,y=e.clientY-rect.top;return{x:x-(x-c.x)*ratio,y:y-(y-c.y)*ratio,zoom}}return{...c,x:c.x-e.deltaX,y:c.y-e.deltaY}})}
    stage.addEventListener('wheel',wheel,{passive:false});return()=>stage.removeEventListener('wheel',wheel)
  },[])
  return <><CanvasExecutionPanel projectId={projectId} canvasId={canvasId} actorId={actorId} authEpoch={authEpoch} revision={data.document.revision} onProjection={setProjection}/><div className="server-visual-canvas" aria-label="Workflow 可视化画布" tabIndex={0} onKeyDown={event=>{if((event.target as HTMLElement).closest('input,textarea,select,button,[contenteditable]'))return;if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){event.preventDefault();const list=event.shiftKey?future:past;if(list.length)void persist(list.at(-1)!,event.shiftKey?'redo':'undo')}else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)&&selected.length&&canEdit){event.preventDefault();const step=event.shiftKey?10:1;void persist(objects.map(o=>selected.includes(o.id)?{...o,position:{x:o.position.x+(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0),y:o.position.y+(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0)}}:o))}}}>
    <div ref={board} className="canvas-stage-scroll" onPointerDown={event=>{if(event.button!==0&&event.button!==1||busy)return;const target=(event.target as HTMLElement).closest<HTMLElement>('[data-canvas-object-id]');const id=event.button===1?null:target?.dataset.canvasObjectId??null;if(id){setSelected([id]);if(!canEdit)return}else setSelected([]);drag.current={id,x:event.clientX,y:event.clientY,camera,objects,changed:false};event.currentTarget.setPointerCapture(event.pointerId)}} onPointerMove={event=>{const start=drag.current;if(!start)return;const dx=event.clientX-start.x,dy=event.clientY-start.y;if(Math.hypot(dx,dy)<3)return;start.changed=true;if(start.id)setObjects(start.objects.map(o=>o.id===start.id?{...o,position:{x:Math.round(o.position.x+dx/camera.zoom),y:Math.round(o.position.y+dy/camera.zoom)}}:o));else setCamera({...start.camera,x:start.camera.x+dx,y:start.camera.y+dy})}} onPointerUp={()=>{const start=drag.current;drag.current=null;if(start?.id&&start.changed)void persist(objects)}} onPointerCancel={()=>{drag.current=null;setObjects(data.objects)}}>
      <div className="canvas-world" style={{transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`}}>
        <WorkflowConnections key={port.scope} port={port} objects={objects.map(o=>canvasObjectView(o))} selected={selected} zoom={camera.zoom} revision={data.document.revision} enabled={!busy} board={board} onSaved={onSaved}/>
        {objects.map(object=>{const view=canvasObjectView(object),binding=readWorkflowBinding(object),run=projection?.execution,node=binding&&run?.workflowId===binding.workflowDefinitionId&&run.definitionRevision===binding.definitionRevision?projection?.nodes.find(n=>n.nodeId===binding.nodeId):null;return <div key={object.id} className={`canvas-object${selected.includes(object.id)?' selected':''}`} data-canvas-object-id={object.id} role="button" tabIndex={0} aria-label={`${view.name}，画布对象`} aria-pressed={selected.includes(object.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected([object.id])}}} style={{left:view.x+50,top:view.y+68,width:view.width,height:view.height}}>{view.text||view.name}{node&&<span className={`canvas-node-run run-${node.status}`} aria-label={`节点执行状态 ${node.nodeId}`}>{node.status}</span>}</div>})}
      </div>
    </div>
    <div className="server-visual-toolbar"><Button className="ui-button" aria-label="缩小画布" onClick={()=>setCamera(c=>({...c,zoom:Math.max(.1,c.zoom/.8*.64)}))}>−</Button><span>{Math.round(camera.zoom*100)}%</span><Button className="ui-button" aria-label="放大画布" onClick={()=>setCamera(c=>({...c,zoom:Math.min(8,c.zoom*1.25)}))}>+</Button><Button className="ui-button" onClick={()=>setCamera({x:0,y:0,zoom:1})}>复位</Button><Button className="ui-button" aria-label="撤销移动" disabled={busy||!past.length||!canEdit} onClick={()=>void persist(past.at(-1)!,'undo')}>撤销</Button><Button className="ui-button" aria-label="重做移动" disabled={busy||!future.length||!canEdit} onClick={()=>void persist(future.at(-1)!,'redo')}>重做</Button></div>
    {error&&<div className="canvas-toast" role="alert">{error}<Button className="ui-button" onClick={()=>void onSaved()}>重新加载</Button></div>}
  </div></>
}
