import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X, Undo2, Redo2, Trash2 } from 'lucide-react'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import type { CanvasObjectView } from '../../presentation/canvas-mapper'
import type { WorkflowDefinitionV2 } from '../../infrastructure/repository/domain'
import { readWorkflowBinding, type WorkflowBinding } from '../../infrastructure/repository/workflow-binding'
import { applyConnectionChange, browserConnectionJournal, createConnectionCoordinator, type ConnectionChange, type ConnectionEdge, type ConnectionPort } from '../../services/workflow/canvas-connections'
import './workflow-connections.css'

type Projection = { upgrades?: {id:string;revision:number}[]; definitions: WorkflowDefinitionV2[]; bindings: Map<string, WorkflowBinding> }
type Draft = { definition: WorkflowDefinitionV2; before: ConnectionEdge | null; edge: ConnectionEdge }
type Props = { port: ConnectionPort; objects: CanvasObjectView[]; selected: string[]; revision: number; enabled: boolean; board: RefObject<HTMLDivElement | null>; onSaved: () => Promise<void>; onHistory?: (direction:'new'|'undo'|'redo'|'reset')=>void; onRequestHistory?: (direction:'undo'|'redo')=>void }
const names = { reference: 'Reference · 引用', dependency: 'Dependency · 执行顺序', data: 'Data · 数据流' }
export function connectionCurve(a: {x:number;y:number}, b: {x:number;y:number}, lane=0) {
  const bend=Math.max(65,Math.abs(b.x-a.x)*0.45)+lane*24
  return `M ${a.x} ${a.y} C ${a.x+bend} ${a.y+lane*26}, ${b.x-bend} ${b.y+lane*26}, ${b.x} ${b.y}`
}
export function WorkflowConnections({port,objects,selected,revision,enabled,board,onSaved,onHistory,onRequestHistory}:Props) {
  const [projection,setProjection]=useState<Projection>({definitions:[],bindings:new Map()})
  const [draft,setDraft]=useState<Draft|null>(null),[drag,setDrag]=useState<{source:string;x:number;y:number;target:string|null;reason:string;pointer?:boolean}|null>(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[pending,setPending]=useState(false)
  const [past,setPast]=useState<ConnectionChange[]>([]),[future,setFuture]=useState<ConnectionChange[]>([])
  const pendingHistory=useRef<'new'|'undo'|'redo'>('new')
  const active=useRef(true),generation=useRef(0),saving=useRef(false),svg=useRef<SVGSVGElement>(null),panel=useRef<HTMLDivElement>(null)
  const journal=useMemo(()=>browserConnectionJournal(port.scope,localStorage),[port.scope])
  const coordinator=useMemo(()=>createConnectionCoordinator(port,journal,()=>active.current),[port,journal])
  useEffect(()=>{active.current=true;return()=>{active.current=false;generation.current++}},[])
  const reload=useCallback(async()=>{
    const epoch=++generation.current
    try {
      const canvas=await port.canvas()
      const bindings=new Map<string,WorkflowBinding>();const groups=new Map<string,number>()
      for(const object of canvas.objects){const binding=readWorkflowBinding(object);if(binding){bindings.set(object.id,binding);if(groups.has(binding.workflowDefinitionId)&&groups.get(binding.workflowDefinitionId)!==binding.definitionRevision)throw Error('绑定版本不一致，已停止显示连接。');groups.set(binding.workflowDefinitionId,binding.definitionRevision)}}
      const definitions=(await Promise.all([...groups].map(([id,rev])=>port.definition(id,rev)))).filter((d):d is WorkflowDefinitionV2=>!!d&&d.projectId===port.projectId)
      const upgrades=port.canEdit&&port.latest?(await Promise.all([...groups].map(async([id,revision])=>({id,revision:await port.latest!(id),source:revision})))).filter(d=>d.revision>d.source):[]
      if(active.current&&epoch===generation.current){setProjection({definitions,bindings,upgrades});setPending(!!journal.read())}
    }catch(cause){if(active.current&&epoch===generation.current)setError(cause instanceof Error?cause.message:'连接读取失败，请重新加载。')}
  },[port,journal])
  useEffect(()=>{void reload()},[reload,revision])
  useEffect(()=>{if(draft)panel.current?.querySelector<HTMLButtonElement>('button')?.focus()},[draft?.edge.id])
  useEffect(()=>{if(!notice||busy||pending)return;const timer=setTimeout(()=>setNotice(''),3500);return()=>clearTimeout(timer)},[notice,busy,pending])
  const available=enabled&&port.canEdit&&!busy&&!pending
  function targetReason(sourceId:string,targetId:string){
    const a=projection.bindings.get(sourceId),b=projection.bindings.get(targetId)
    if(sourceId===targetId)return '不能连接对象自身。'
    if(!a||!b)return '普通对象尚未绑定 Workflow 节点。'
    if(a.workflowDefinitionId!==b.workflowDefinitionId)return '不能跨 Workflow 连接。'
    if(a.definitionRevision!==b.definitionRevision)return '绑定版本不一致，请重新加载。'
    const d=projection.definitions.find(d=>d.id===a.workflowDefinitionId)
    if(!d||![a.nodeId,b.nodeId].every(id=>d.nodes.some(n=>n.id===id)))return '固定版本或目标节点不可用。'
    return ''
  }
  function begin(source:string,target:string){
    const reason=targetReason(source,target);if(reason){setError(reason);return}
    const a=projection.bindings.get(source)!,b=projection.bindings.get(target)!,definition=projection.definitions.find(d=>d.id===a.workflowDefinitionId)!
    setError('');setDraft({definition,before:null,edge:{id:crypto.randomUUID(),from:{nodeId:a.nodeId,portId:null},to:{nodeId:b.nodeId,portId:null},relationType:'reference'}})
  }
  async function save(change:ConnectionChange,history:'new'|'undo'|'redo'|'retry'='new'){
    if(saving.current||!enabled||!port.canEdit)return
    if(history!=='retry')pendingHistory.current=history
    saving.current=true;setBusy(true);setError('');setNotice('正在保存连接并升级当前画布…')
    try {
      const upgrading=history==='retry'&&journal.read()?.upgradeOnly
      const result=history==='retry'?await coordinator.retry():await coordinator.run(change)
      if(!active.current)return
      const direction=history==='retry'?pendingHistory.current:history
      if(upgrading){setPast([]);setFuture([]);onHistory?.('reset')}
      else if(direction==='undo'){setPast(p=>p.slice(0,-1));setFuture(f=>[...f,change])}
      else if(direction==='redo'){setFuture(f=>f.slice(0,-1));setPast(p=>[...p,result])}
      else {setPast(p=>[...p.slice(-39),result]);setFuture([])}
      if(!upgrading)onHistory?.(direction)
      setDraft(null);setPending(false);await onSaved();await reload()
      if(active.current)setNotice('连接已保存，当前画布绑定已升级。')
    }catch(cause){if(active.current){setError(cause instanceof Error?cause.message:'保存失败。');let operation;try{operation=journal.read()}catch{/* Keep corrupt context and report original failure. */}setPending(!!operation);setNotice(operation?.targetRevision?'Definition 已保存，画布仍保持原版本。请重试升级。':'连接尚未提交，请重试或重新加载。')}}
    finally{saving.current=false;if(active.current)setBusy(false)}
  }
  async function upgrade(id:string,revision:number){
    if(saving.current||!available)return
    saving.current=true;setBusy(true);setError('')
    try{await coordinator.upgrade(id,revision);if(!active.current)return;setPast([]);setFuture([]);onHistory?.('reset');setDraft(null);await onSaved();await reload();setNotice('当前画布已升级。')}
    catch(cause){if(active.current){setError(cause instanceof Error?cause.message:'升级失败。');setPending(!!journal.read())}}
    finally{saving.current=false;if(active.current)setBusy(false)}
  }
  const undo=()=>{const change=past.at(-1);if(change)void save({...change,before:change.after,after:change.before},'undo')}
  const redo=()=>{const change=future.at(-1);if(change)void save({...change,before:change.after,after:change.before},'redo')}
  useEffect(()=>{
    const stage=board.current;if(!stage)return
    const handle=(event:KeyboardEvent)=>{
      const target=event.target as HTMLElement
      if(target.closest('input,textarea,select,[contenteditable="true"]'))return
      if(event.key==='Escape'){setDrag(null);setDraft(null);setError('');return}
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&(draft||target.closest('.workflow-connections,.workflow-connection-panel'))){event.preventDefault();event.stopPropagation();if(available){if(onRequestHistory)onRequestHistory(event.shiftKey?'redo':'undo');else if(event.shiftKey)redo();else undo()}}
      if((event.key==='Delete'||event.key==='Backspace')&&draft?.before&&available){event.preventDefault();event.stopPropagation();void save({definitionId:draft.definition.id,before:draft.before,after:null})}
    }
    const history=(event:Event)=>{if(available){if((event as CustomEvent).detail==='redo')redo();else undo()}}
    stage.addEventListener('forge-connection-history',history)
    stage.parentElement?.addEventListener('keydown',handle,true)
    return()=>{stage.parentElement?.removeEventListener('keydown',handle,true);stage.removeEventListener('forge-connection-history',history)}
  })
  const endpoints=(edge:ConnectionEdge,definitionId:string)=>{
    const bound=(nodeId:string)=>objects.find(o=>{const b=projection.bindings.get(o.id);return b?.workflowDefinitionId===definitionId&&b.nodeId===nodeId})
    const a=bound(edge.from.nodeId),b=bound(edge.to.nodeId)
    return a&&b?{a:{x:a.x+50+a.width,y:a.y+68+a.height/2},b:{x:b.x+50,y:b.y+68+b.height/2}}:null
  }
  const point=(clientX:number,clientY:number)=>{const matrix=svg.current?.getScreenCTM();return matrix?new DOMPoint(clientX,clientY).matrixTransform(matrix.inverse()):{x:0,y:0}}
  // Observe the full gesture at window level, including pointer capture retargeting.
  useEffect(()=>{
    if(!drag?.pointer)return
    const source=drag.source
    const locate=(event:PointerEvent)=>{const p=point(event.clientX,event.clientY);const target=[...objects].reverse().find(o=>p.x>=o.x+50&&p.x<=o.x+50+o.width&&p.y>=o.y+68&&p.y<=o.y+68+o.height);return{source,pointer:true,x:p.x,y:p.y,target:target?.id??null,reason:target?targetReason(source,target.id):''}}
    const move=(event:PointerEvent)=>{if(event.buttons===1)setDrag(locate(event))}
    const end=(event:PointerEvent)=>{const next=locate(event);if(next.target)begin(source,next.target);else setError('请释放到同一 Workflow 的已绑定对象上。');setDrag(null)}
    const cancel=()=>setDrag(null)
    window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',end,true);window.addEventListener('pointercancel',cancel)
    return()=>{window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',end,true);window.removeEventListener('pointercancel',cancel)}
  },[drag?.source,drag?.pointer,objects,projection])
  const changeType=(relationType:ConnectionEdge['relationType'])=>{if(draft)setDraft({...draft,edge:{...draft.edge,relationType,from:{...draft.edge.from,portId:null},to:{...draft.edge.to,portId:null}}})}
  let validation=''
  if(draft)try{applyConnectionChange(draft.definition,{definitionId:draft.definition.id,before:draft.before,after:draft.edge})}catch(cause){validation=cause instanceof Error?cause.message:'连接无效'}
  const stage=board.current?.parentElement
  return <>
    <svg ref={svg} className="workflow-connections" aria-label="Workflow 连接" width="1" height="1">
      <defs>{(['reference','dependency','data'] as const).map(type=><marker key={type} id={`connection-arrow-${type}`} markerWidth="9" markerHeight="9" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L8,4 L0,8" className={`connection-arrow ${type}`}/></marker>)}</defs>
      {projection.definitions.flatMap(d=>d.edges.map((edge,index)=>{
        const p=endpoints(edge,d.id);if(!p)return null
        const lane=d.edges.slice(0,index).filter(e=>[edge.from.nodeId,edge.to.nodeId].includes(e.from.nodeId)&&[edge.from.nodeId,edge.to.nodeId].includes(e.to.nodeId)).length
        const path=connectionCurve(p.a,p.b,lane),isSelected=draft?.edge.id===edge.id
        return <g key={`${d.id}:${edge.id}`} className={`workflow-edge ${edge.relationType}${isSelected?' selected':''}`} data-edge-id={edge.id} data-relation={edge.relationType} tabIndex={0} role="button" aria-label={`${names[edge.relationType]} ${edge.from.nodeId} → ${edge.to.nodeId}`} onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setDraft({definition:d,before:edge,edge});setError('')}} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setDraft({definition:d,before:edge,edge})}}}>
          <path className="connection-hit" d={path}/><path className="connection-line" d={path} markerEnd={`url(#connection-arrow-${edge.relationType})`}/>
          {edge.relationType==='data'&&<text x={(p.a.x+p.b.x)/2} y={(p.a.y+p.b.y)/2+lane*19-10}>{edge.from.portId} → {edge.to.portId}</text>}
        </g>
      }))}
      {drag&&(()=>{const source=objects.find(o=>o.id===drag.source);return source?<path className="connection-draft" d={connectionCurve({x:source.x+50+source.width,y:source.y+68+source.height/2},{x:drag.x,y:drag.y})}/>:null})()}
    </svg>
    {objects.map(object=>{
      const binding=projection.bindings.get(object.id),definition=projection.definitions.find(d=>d.id===binding?.workflowDefinitionId)
      const valid=drag&&!targetReason(drag.source,object.id)
      return <div key={object.id} className={`connection-object-overlay${valid?' valid-target':''}${drag?.target===object.id&&drag.reason?' invalid-target':''}`} style={{left:object.x+50,top:object.y+68,width:object.width,height:object.height}}>
        {binding&&definition&&port.canEdit&&(selected.includes(object.id)||drag)&&<button className="connection-anchor" aria-label={`从 ${object.name} 创建连接`} title="拖动连接；Enter 选择目标" disabled={!available} onClick={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();setDrag({source:object.id,x:object.x+50+object.width+50,y:object.y+68+object.height/2,target:null,reason:''})}}}
          onPointerDown={event=>{if(!available||event.button!==0)return;event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);setDraft(null);setError('');const p=point(event.clientX,event.clientY);setDrag({source:object.id,pointer:true,x:p.x,y:p.y,target:null,reason:''})}}
          ><span/></button>}
      </div>
    })}
    {stage&&createPortal(<div ref={panel} className="workflow-connection-panel" onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
      {!onHistory&&(past.length>0||future.length>0)&&<div className="connection-history"><Button className="ui-button" aria-label="撤销连接" disabled={!available||!past.length} onClick={undo}><Undo2 size={14}/></Button><Button className="ui-button" aria-label="重做连接" disabled={!available||!future.length} onClick={redo}><Redo2 size={14}/></Button></div>}
      {!pending&&projection.upgrades?.map(update=><section key={update.id}><p>当前绑定有新版本 v{update.revision}。</p><Button className="ui-button" disabled={!available} onClick={()=>void upgrade(update.id,update.revision)}>升级当前画布至 v{update.revision}</Button></section>)}
      {drag&&<section aria-label="选择连接目标"><div className="connection-panel-heading"><strong>连接到</strong><Button className="ui-button" aria-label="取消连接" onClick={()=>setDrag(null)}><X size={14}/></Button></div><Select label="连接目标" placeholder="拖到对象，或选择目标" value="" options={[{value:'',label:'拖到对象，或选择目标'},...objects.filter(o=>!targetReason(drag.source,o.id)).map(o=>({value:o.id,label:o.name}))]} onValueChange={id=>{begin(drag.source,id);setDrag(null)}}/>{drag.reason&&<p role="status">{drag.reason}</p>}</section>}
      {draft&&<section aria-label="连接属性"><div className="connection-panel-heading"><strong>{draft.before?'编辑连接':'创建连接'}</strong><Button className="ui-button" aria-label="关闭连接属性" disabled={busy} onClick={()=>setDraft(null)}><X size={14}/></Button></div><label>连接类型<Select label="连接类型" value={draft.edge.relationType} disabled={!available} options={Object.entries(names).map(([value,label])=>({value,label}))} onValueChange={value=>changeType(value as ConnectionEdge['relationType'])}/></label>
        <p>{draft.edge.relationType==='reference'?'仅引用，不调度、不传值。':draft.edge.relationType==='dependency'?'控制执行顺序，不传递数据。':'传递端口数据，并建立执行依赖。'}</p>
        {draft.edge.relationType==='data'&&<>{(['from','to'] as const).map(side=>{const node=draft.definition.nodes.find(n=>n.id===draft.edge[side].nodeId);return <label key={side}>{side==='from'?'输出端口':'输入端口'}<Select label={side==='from'?'输出端口':'输入端口'} disabled={!available} value={draft.edge[side].portId??''} options={[{value:'',label:'选择端口'},...(side==='from'?node?.outputs:node?.inputs)?.map(p=>({value:p.id,label:`${p.name} · ${p.dataType}`}))??[]]} onValueChange={portId=>setDraft({...draft,edge:{...draft.edge,[side]:{...draft.edge[side],portId}}})}/></label>})}</>}
        {validation&&validation!=='连接没有变化。'&&<p className="connection-validation" role="status">{validation}</p>}
        {port.canEdit&&<><Button className="ui-button primary" disabled={!available||!!validation} onClick={()=>void save({definitionId:draft.definition.id,before:draft.before,after:draft.edge})}>{busy?'保存中…':'保存连接并升级当前画布'}</Button>{draft.before&&<Button className="ui-button" disabled={!available} onClick={()=>void save({definitionId:draft.definition.id,before:draft.before,after:null})}><Trash2 size={14}/>删除连接</Button>}</>}
      </section>}
      {(error||pending||notice)&&<section className="connection-feedback" aria-live="polite">{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{pending&&<><p>未完成的操作已保留。</p><Button className="ui-button primary" disabled={busy||!enabled||!port.canEdit} onClick={()=>{const op=journal.read();if(op)void save(op.change,'retry')}}>重试连接保存</Button><Button className="ui-button" disabled={busy} onClick={()=>{journal.clear();setPending(false);setDraft(null);setError('');setNotice('已结束恢复；已保存的 Definition 历史保持不变。');void reload()}}>保留历史并结束恢复</Button></>}<Button className="ui-button" disabled={busy} onClick={()=>{setDraft(null);setError('');setNotice('');void reload()}}>重新加载连接</Button></section>}
    </div>,stage)}
  </>
}
