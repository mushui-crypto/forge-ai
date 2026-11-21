import { closesCanvasReferenceCycle, type CanvasGeneration, type CanvasOutputRequest } from '../../infrastructure/repository/canvas-generation'
import type { NodeRegistry } from '../../infrastructure/repository/workflow-node-registry'
import { useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ImagePlus, Type, X, Undo2, Redo2, Trash2 } from 'lucide-react'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import type { CanvasObjectView } from '../../presentation/canvas-mapper'
import type { WorkflowDefinitionV2 } from '../../infrastructure/repository/domain'
import { readWorkflowBinding, type WorkflowBinding } from '../../infrastructure/repository/workflow-binding'
import { applyConnectionChange, browserConnectionJournal, createConnectionCoordinator, type ConnectionChange, type ConnectionEdge, type ConnectionPort, type ConnectionJournal } from '../../services/workflow/canvas-connections'
import { connectionAnchor, connectionAnchors, connectionSides, directionalConnectionCurve, type ConnectionSide } from './workflow-connection-geometry'
import './workflow-connections.css'



type Projection = { registry?:NodeRegistry; upgrades?: {id:string;revision:number}[]; definitions: WorkflowDefinitionV2[]; bindings: Map<string, WorkflowBinding> }
type Draft = { definition: WorkflowDefinitionV2; before: ConnectionEdge | null; edge: ConnectionEdge }
const sides=connectionSides
type Side=ConnectionSide
const anchorPoint=connectionAnchor
const closestAnchor=(object:CanvasObjectView,point:{x:number;y:number})=>
 sides.map(side=>anchorPoint(object,side)).reduce((a,b)=>Math.hypot(a.x-point.x,a.y-point.y)<=Math.hypot(b.x-point.x,b.y-point.y)?a:b)
type WorkflowRole='input'|'output'
const roleColor=(role:WorkflowRole)=>`var(--color-workflow-${role})`
function ConnectionStroke({path,start,end,zoom,marker,sourceRole,targetRole,invalid=false}:{path:string;start:{x:number;y:number};end:{x:number;y:number};zoom:number;marker:string;sourceRole?:WorkflowRole;targetRole?:WorkflowRole;invalid?:boolean}){
 const id=useId()
 if(invalid)return <path className="connection-line connection-line-invalid" d={path}/>
 return <>
  <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1={start.x*zoom} y1={start.y*zoom} x2={end.x*zoom} y2={end.y*zoom}>
   <stop offset="0%" stopColor={sourceRole?roleColor(sourceRole):'var(--canvas-accent-orange)'}/>
   {!sourceRole&&!targetRole&&<>
    <stop offset="35%" stopColor="var(--canvas-accent-peach)"/>
    <stop offset="65.385%" stopColor="var(--canvas-accent-ice)"/>
   </>}
   <stop offset="100%" stopColor={targetRole?roleColor(targetRole):'var(--canvas-accent-cyan)'}/>
  </linearGradient></defs>
  <path className="connection-line" stroke={`url(#${id})`} d={path} markerEnd={marker}/>
  <ConnectionLight path={path} stroke={`url(#${id})`}/>
 </>
}
function ConnectionLight({path,stroke}:{path:string;stroke:string}) {
 return <g className="connection-light" aria-hidden="true" stroke={stroke}>
  <path className="connection-light-trail is-faint" d={path} pathLength={100}/>
  <path className="connection-light-trail is-mid" d={path} pathLength={100}/>
  <path className="connection-light-trail is-bright" d={path} pathLength={100}/>
  <path className="connection-light-trail is-head" d={path} pathLength={100}/>
 </g>
}
type WorkflowInput=NonNullable<NonNullable<CanvasObjectView['references']>[number]['workflowInput']>
export type OpenCanvasOutputPicker = (request:CanvasOutputRequest&{clientX:number;clientY:number})=>void
type Props = { outputPickerRef?: RefObject<OpenCanvasOutputPicker|null>; workflowVisible?:boolean; onDefinitions?: (definitions:WorkflowDefinitionV2[])=>void; draftOnly?:boolean; draftJournal?:ConnectionJournal; flowList?:HTMLElement|null; upgradePanel?:HTMLElement|null; allObjects?:CanvasObjectView[]; onSelectFlow?: (ids:string[])=>void; onConnectWorkflowInput?:(source:string,target:string,input:WorkflowInput,replaceTarget?:string)=>void; onCreateOutput?:(output:CanvasOutputRequest,type:CanvasGeneration['type'],prompt:string)=>Promise<void>; formalOutputObjectIds?:ReadonlySet<string>; formalInputObjectIds?:ReadonlySet<string>; showFormalAnchors?:boolean; lockedIds?:ReadonlySet<string>; hoveredId?:string; zoom?:number; showAnchors?:boolean; onReferenceChange?:(source:string,target:string,remove?:boolean,replacement?:string)=>void; port: ConnectionPort; objects: CanvasObjectView[]; selected: string[]; revision: number; enabled: boolean; board: RefObject<HTMLDivElement | null>; onSaved: () => Promise<void>; onHistory?: (direction:'new'|'undo'|'redo'|'reset')=>void; onRequestHistory?: (direction:'undo'|'redo')=>void }
const names = { reference: 'Reference · 引用', dependency: 'Dependency · 执行顺序', data: 'Data · 数据流' }
const portLabels=new Map([
  ['image','图片'],['reference','参考图'],['text','文本'],['prompt','提示词'],
  ['source','来源'],['result','结果'],['value','值'],['version','资产版本'],
  ['video','视频'],['model','模型'],['in','输入'],['out','输出'],
])
function dataEdgePorts(definition:WorkflowDefinitionV2,edge:ConnectionEdge){
  const from=definition.nodes.find(node=>node.id===edge.from.nodeId)?.outputs.find(port=>port.id===edge.from.portId)
  const to=definition.nodes.find(node=>node.id===edge.to.nodeId)?.inputs.find(port=>port.id===edge.to.portId)
  return {from,to}
}
function dataEdgeLabel(definition:WorkflowDefinitionV2,edge:ConnectionEdge){
  const {from,to}=dataEdgePorts(definition,edge)
  const output=from?.name??edge.from.portId??'out'
  const input=to?.name??edge.to.portId??'in'
  return `${portLabels.get(output)??output} → ${portLabels.get(input)??input}`
}

export function connectionCurve(a: {x:number;y:number}, b: {x:number;y:number}, lane=0,side:Side='right',scale=1) {
  const bend=Math.max(65,Math.abs(b.x-a.x)*0.45)+lane*24
  const dx=side==='right'?bend:side==='left'?-bend:0
  const dy=side==='top'?-bend:side==='bottom'?bend:lane*26
  const coordinates=(x:number,y:number)=>`${x*scale} ${y*scale}`
  return `M ${coordinates(a.x,a.y)} C ${coordinates(a.x+dx,a.y+dy)}, ${coordinates(b.x-bend,b.y+lane*26)}, ${coordinates(b.x,b.y)}`
}
type FlowEdge={from:string;to:string;id:string;detail:string}
function groupFlows(edges:FlowEdge[],labels:Map<string,string>){
  const adjacent=new Map<string,Set<string>>()
  const outgoing=new Map<string,Set<string>>()
  const incoming=new Map<string,Set<string>>()
  const add=(map:Map<string,Set<string>>,from:string,to:string)=>{
    const neighbors=map.get(from)??new Set<string>()
    neighbors.add(to)
    map.set(from,neighbors)
  }
  for(const {from,to} of edges){
    add(adjacent,from,to);add(adjacent,to,from)
    add(outgoing,from,to);add(incoming,to,from)
  }
  const visited=new Set<string>()
  const flows=[]
  for(const first of adjacent.keys()){
    if(visited.has(first))continue
    const nodes=[first]
    visited.add(first)
    for(const node of nodes){
      for(const neighbor of adjacent.get(node)??[]){
        if(visited.has(neighbor))continue
        visited.add(neighbor)
        nodes.push(neighbor)
      }
    }
    const roots=nodes.filter(node=>!incoming.has(node))
    const chain=[]
    if(roots.length===1&&nodes.every(node=>(outgoing.get(node)?.size??0)<=1&&(incoming.get(node)?.size??0)<=1)){
      for(let current:string|undefined=roots[0];current&&chain.length<nodes.length;current=outgoing.get(current)?.values().next().value)chain.push(current)
    }
    const name=(id:string)=>labels.get(id)??id
    const starts=roots.length?roots:nodes
    const summary=starts.slice(0,2).map(name).join('、')+(starts.length>2?'…':'')
    flows.push({key:JSON.stringify([...nodes].sort()),nodes,label:chain.length===nodes.length?chain.map(name).join(' → '):summary})
  }
  return flows
}
export function WorkflowConnections({outputPickerRef,port,objects,selected,revision,enabled,board,onSaved,onHistory,onRequestHistory,lockedIds,hoveredId,zoom=1,showAnchors=true,formalOutputObjectIds,formalInputObjectIds,showFormalAnchors=showAnchors,onReferenceChange,onCreateOutput,onConnectWorkflowInput,workflowVisible,onDefinitions,draftOnly=false,draftJournal,flowList,upgradePanel,allObjects=objects,onSelectFlow}:Props) {
  const markerId = useId()
  const previewEdgeId = useId()
  const inverseZoom = 1 / zoom
  const [hoveredEdge,setHoveredEdge]=useState<string|null>(null)
  const [focusedEdge,setFocusedEdge]=useState<string|null>(null)
  const [inputPicker,setInputPicker]=useState<{source:string;target:string;definitionId:string;nodeId:string;replaceTarget?:string}|null>(null)
  const [dataPicker,setDataPicker]=useState<{source:string;target:string}|null>(null)
  const [projection,setProjection]=useState<Projection>({definitions:[],bindings:new Map()})
  const [draft,setDraft]=useState<Draft|null>(null),[drag,setDrag]=useState<{source:string;side:Side;x:number;y:number;target:string|null;targetSide?:Side;reason:string;pointer?:{x:number;y:number}}|null>(null)
  const pointerGesture=useRef<{id:number;source:string;side:Side;origin:{x:number;y:number}}|null>(null)
  const keyboardAnchor=useRef<HTMLButtonElement>(null)
  const keyboardPicker=useRef<HTMLElement>(null)
  const choosingTarget=Boolean(drag&&!drag.pointer)
  const [output,setOutput]=useState<(CanvasOutputRequest&{clientX:number;clientY:number})|null>(null)
  const [outputError,setOutputError]=useState('')
  const [outputBusy,setOutputBusy]=useState(false)
  const submittingOutput=useRef(false)
  const outputPicker=useRef<HTMLElement>(null)
  const suppressEdgeClick=useRef<string|null>(null)
  const disconnectGesture=useRef<{id:string;pointerId:number;x:number;y:number;remove:()=>void;reconnect:(targetId:string)=>void}|null>(null)
  const [disconnect,setDisconnect]=useState<{id:string;pointerId:number;x:number;y:number;end:{x:number;y:number}}|null>(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[pending,setPending]=useState(false)
  const [past,setPast]=useState<ConnectionChange[]>([]),[future,setFuture]=useState<ConnectionChange[]>([])
  const pendingHistory=useRef<'new'|'undo'|'redo'>('new')
  const active=useRef(true),generation=useRef(0),saving=useRef(false),svg=useRef<SVGSVGElement>(null),panel=useRef<HTMLDivElement>(null)
  const journal=useMemo(()=>draftJournal??browserConnectionJournal(port.scope,localStorage),[port.scope,draftJournal])
  const coordinator=useMemo(()=>createConnectionCoordinator(port,journal,()=>active.current),[port,journal])
  useEffect(()=>{active.current=true;return()=>{active.current=false;generation.current++}},[])
  const reload=useCallback(async()=>{
    const epoch=++generation.current
    try {
      const [canvas,registry]=await Promise.all([port.canvas(),port.registry?.()])
      const bindings=new Map<string,WorkflowBinding>();const groups=new Map<string,number>()
      for(const object of canvas.objects){const binding=readWorkflowBinding(object);if(binding){bindings.set(object.id,binding);if(groups.has(binding.workflowDefinitionId)&&groups.get(binding.workflowDefinitionId)!==binding.definitionRevision)throw Error('绑定版本不一致，已停止显示连接。');groups.set(binding.workflowDefinitionId,binding.definitionRevision)}}
      const definitions=(await Promise.all([...groups].map(([id,rev])=>port.definition(id,rev)))).filter((d):d is WorkflowDefinitionV2=>!!d&&d.projectId===port.projectId)
      const upgrades=port.canEdit&&port.latest?(await Promise.all([...groups].map(async([id,revision])=>({id,revision:await port.latest!(id),source:revision})))).filter(d=>d.revision>d.source):[]
      if(active.current&&epoch===generation.current){
        setProjection({definitions,bindings,upgrades,registry})
        onDefinitions?.(definitions)
        setPending(!!journal.read())
      }
    }catch(cause){if(active.current&&epoch===generation.current)setError(cause instanceof Error?cause.message:'连接读取失败，请重新加载。')}
  },[port,journal,onDefinitions])
  useEffect(()=>{void reload()},[reload,revision])
  useEffect(()=>{if(draft)panel.current?.querySelector<HTMLButtonElement>('button')?.focus()},[draft?.edge.id])
  useEffect(()=>{
    if(!output)return
    outputPicker.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const close=(event:PointerEvent)=>{
      const target=event.target
      if(target instanceof Element&&target.closest('.canvas-output-picker'))return
      setOutput(null);setOutputError('')
    }
    document.addEventListener('pointerdown',close,true)
    return()=>document.removeEventListener('pointerdown',close,true)
  },[output])
  useEffect(()=>{
    if(!choosingTarget)return
    const picker=keyboardPicker.current
    const control=picker?.querySelector<HTMLButtonElement>('[role="combobox"]:not(:disabled)')??picker?.querySelector<HTMLButtonElement>('button')
    control?.focus()
  },[choosingTarget])
  useEffect(()=>{if(!notice||busy||pending)return;const timer=setTimeout(()=>setNotice(''),3500);return()=>clearTimeout(timer)},[notice,busy,pending])
  const referenceNodes=useMemo(()=>new Map(objects.map(object=>[object.id,object])),[objects])
  const available=enabled&&port.canEdit&&!busy&&!pending
  const isFormal=(objectId:string)=>Boolean(formalOutputObjectIds?.has(objectId)||formalInputObjectIds?.has(objectId))
  function requiresFormalData(sourceId:string,targetId:string){
    if(formalOutputObjectIds?.has(sourceId)||formalOutputObjectIds?.has(targetId))return true
    if(!formalInputObjectIds?.has(sourceId))return false
    const source=projection.bindings.get(sourceId),target=projection.bindings.get(targetId)
    return !source||source.workflowDefinitionId!==target?.workflowDefinitionId
  }
  function formalDataConnections(sourceId:string,targetId:string){
    const a=projection.bindings.get(sourceId), b=projection.bindings.get(targetId)
    if(!formalOutputObjectIds?.has(targetId))return {reason:'请选择接收数据的 Output 节点。',choices:[]}
    if(!a||!b)return {reason:'请选择当前 Workflow 中已绑定的 Input 或 Output。',choices:[]}
    if(a.workflowDefinitionId!==b.workflowDefinitionId)return {reason:'不能跨 Workflow 连接。',choices:[]}
    if(a.definitionRevision!==b.definitionRevision)return {reason:'绑定版本不一致，请重新加载。',choices:[]}
    const definition=projection.definitions.find(item=>item.id===a.workflowDefinitionId)
    const source=definition?.nodes.find(node=>node.id===a.nodeId), target=definition?.nodes.find(node=>node.id===b.nodeId)
    if(!definition||!source||!target)return {reason:'固定版本或目标节点不可用。',choices:[]}
    if(!formalOutputObjectIds.has(sourceId)&&source.type!=='asset.text@1'&&source.type!=='asset.image@1')
      return {reason:'当前节点没有可供 Output 使用的结果。',choices:[]}
    const choices: {id:string;label:string;change:ConnectionChange}[]=[]
    let reason='输出与输入端口类型不兼容。'
    for(const output of source.outputs){
      for(const input of target.inputs){
        if(output.multiple||output.dataType!==input.dataType||output.dataType==='any@1')continue
        if(!input.multiple&&allObjects.some(object=>object.references?.some(ref=>
          ref.objectId===targetId&&ref.workflowInput?.portId===input.id))){
          reason='目标输入端口已有数据连接。'
          continue
        }
        const edge:ConnectionEdge={id:previewEdgeId,relationType:'data',
          from:{nodeId:source.id,portId:output.id},to:{nodeId:target.id,portId:input.id}}
        const change={definitionId:definition.id,before:null,after:edge}
        try{
          applyConnectionChange(definition,change,projection.registry,port.canvasInputDraft)
          const id=JSON.stringify([output.id,input.id])
          choices.push({id,label:dataEdgeLabel(definition,edge),change})
        }catch(cause){reason=cause instanceof Error?cause.message:'连接无效。'}
      }
    }
    return {reason:choices.length?'':reason,choices}
  }
  function isOutputSink(id:string){
    const binding=projection.bindings.get(id)
    return projection.definitions.find(definition=>definition.id===binding?.workflowDefinitionId)
      ?.nodes.some(node=>node.id===binding?.nodeId&&node.type==='output.canvas@1')??false
  }
  function workflowRole(objectId:string):WorkflowRole|undefined{
    if(formalOutputObjectIds?.has(objectId)||isOutputSink(objectId))return 'output'
    if(formalInputObjectIds?.has(objectId))return 'input'
  }
  const arrowMarker=(type:ConnectionEdge['relationType'],role:WorkflowRole|undefined)=>`url(#${markerId}-${type}-${role??'default'})`
  function targetReason(sourceId:string,targetId:string){
    const a=projection.bindings.get(sourceId),b=projection.bindings.get(targetId)
    if(sourceId===targetId)return 'self'
    if(isOutputSink(sourceId))return 'Output 只接收上游数据。'
    if(lockedIds?.has(sourceId)||objects.find(object=>object.id===sourceId)?.locked)return '图层已锁定。'
    if(requiresFormalData(sourceId,targetId))return formalDataConnections(sourceId,targetId).reason
    if(b&&a?.workflowDefinitionId!==b.workflowDefinitionId&&compatibleInputs(sourceId,targetId).length)return ''
    if((!a||!b)&&onReferenceChange){
      const source=objects.find(object=>object.id===sourceId)
      if(source?.references?.some(reference=>reference.objectId===targetId))return '这两个图层已经连接。'
      if(closesCanvasReferenceCycle(referenceNodes,sourceId,targetId))return '不能创建循环连线。'
      return ''
    }
    if(!a||!b)return '普通对象尚未绑定 Workflow 节点。'
    if(a.workflowDefinitionId!==b.workflowDefinitionId)return '不能跨 Workflow 连接。'
    if(a.definitionRevision!==b.definitionRevision)return '绑定版本不一致，请重新加载。'
    const d=projection.definitions.find(d=>d.id===a.workflowDefinitionId)
    if(!d||![a.nodeId,b.nodeId].every(id=>d.nodes.some(n=>n.id===id)))return '固定版本或目标节点不可用。'
    return ''
  }
  function compatibleInputs(sourceId:string,targetId:string){
    const binding=projection.bindings.get(targetId)
    const source=objects.find(object=>object.id===sourceId)
    if(!onConnectWorkflowInput||!binding||!source||sourceId===targetId||source.container||lockedIds?.has(sourceId)||source.locked||source.references?.some(ref=>ref.objectId===targetId&&ref.workflowInput))return []
    const definition=projection.definitions.find(item=>item.id===binding.workflowDefinitionId)
    const node=definition?.nodes.find(item=>item.id===binding.nodeId)
    return (node?.inputs??[]).filter(port=>{
      const matches=port.dataType==='text@1'?Boolean(source.text?.trim()):port.dataType==='material.image@1'&&
        ['image/png','image/jpeg'].includes(source.material?.mediaType??'')
      const multipleText=port.multiple&&port.dataType==='text@1'&&node?.registryVersion.endsWith('-canvas-output-v1')
      return matches&&(multipleText||(!definition?.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node?.id&&edge.to.portId===port.id)&&
        !objects.some(object=>object.references?.some(ref=>ref.objectId===targetId&&ref.workflowInput?.portId===port.id))))
    })
  }
  function begin(source:string,target:string){
    if(source===target||isOutputSink(source))return
    if(requiresFormalData(source,target)){
      const reason=targetReason(source,target)
      if(reason){setError(reason);return}
      const {choices}=formalDataConnections(source,target)
      if(choices.length===1)saveFormalConnection(choices[0].change)
      else if(choices.length>1)setDataPicker({source,target})
      return
    }
    const binding=projection.bindings.get(target)
    const sourceObject=objects.find(object=>object.id===source)
    const sourceHasContent=Boolean(sourceObject?.text?.trim()||sourceObject?.material?.mediaType?.startsWith('image/'))
    if(onConnectWorkflowInput&&binding&&projection.bindings.get(source)?.workflowDefinitionId!==binding.workflowDefinitionId&&sourceHasContent&&source!==target){
      const options=compatibleInputs(source,target)
      const input={definitionId:binding.workflowDefinitionId,nodeId:binding.nodeId}
      if(options.length===1)onConnectWorkflowInput(source,target,{...input,portId:options[0].id})
      else if(options.length>1)setInputPicker({source,target,...input})
      else if(!projection.bindings.has(source))setError('目标节点没有可用的兼容输入端口。')
      if(options.length||!projection.bindings.has(source))return
    }

    const reason=targetReason(source,target);if(reason){setError(reason);return}
    if(onReferenceChange&&(!projection.bindings.has(source)||!projection.bindings.has(target))){
      setError('');onReferenceChange(source,target);return
    }
    const a=projection.bindings.get(source)!,b=projection.bindings.get(target)!,definition=projection.definitions.find(d=>d.id===a.workflowDefinitionId)!
    setError('');setDraft({definition,before:null,edge:{id:crypto.randomUUID(),from:{nodeId:a.nodeId,portId:null},to:{nodeId:b.nodeId,portId:null},relationType:'reference'}})
  }
  function saveFormalConnection(change:ConnectionChange){
    if(!change.after)return
    setDataPicker(null)
    void save({...change,after:{...change.after,id:crypto.randomUUID()}})
  }
  async function save(change:ConnectionChange,history:'new'|'undo'|'redo'|'retry'='new'){
    if(saving.current||!enabled||!port.canEdit)return
    if(history!=='retry')pendingHistory.current=history
    saving.current=true;setBusy(true);setError('');setNotice(draftOnly?'正在更新草稿连接…':'正在保存连接并升级当前画布…')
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
      if(active.current)setNotice(draftOnly?'草稿连接已更新。':'连接已保存，当前画布绑定已升级。')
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
  function closeKeyboardPicker(){
    pointerGesture.current=null
    disconnectGesture.current=null
    setDrag(null)
    keyboardAnchor.current?.focus({preventScroll:true})
    keyboardAnchor.current=null
  }
  useEffect(()=>{
    const stage=board.current;if(!stage)return
    const handle=(event:KeyboardEvent)=>{
      const target=event.target as HTMLElement
      if(target.closest('input,textarea,select,[contenteditable="true"]'))return
      if(event.key==='Escape'){setInputPicker(null);setDataPicker(null);closeKeyboardPicker();setDisconnect(null);setDraft(null);setOutput(null);setOutputError('');setError('');return}
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&(draft||target.closest('.workflow-connections,.workflow-connection-panel'))){event.preventDefault();event.stopPropagation();if(available){if(onRequestHistory)onRequestHistory(event.shiftKey?'redo':'undo');else if(event.shiftKey)redo();else undo()}}
      if((event.key==='Delete'||event.key==='Backspace')&&draft?.before&&available&&
        target.closest('.workflow-edge.selected,[aria-label="连接属性"]')){
        event.preventDefault();event.stopPropagation();void save({definitionId:draft.definition.id,before:draft.before,after:null})
      }
    }
    const history=(event:Event)=>{if(available){if((event as CustomEvent).detail==='redo')redo();else undo()}}
    stage.addEventListener('forge-connection-history',history)
    stage.parentElement?.addEventListener('keydown',handle,true)
    return()=>{stage.parentElement?.removeEventListener('keydown',handle,true);stage.removeEventListener('forge-connection-history',history)}
  })
  const endpoints=(edge:ConnectionEdge,definitionId:string)=>{
    const bound=(nodeId:string)=>objects.find(o=>{const b=projection.bindings.get(o.id);return b?.workflowDefinitionId===definitionId&&b.nodeId===nodeId})
    const a=bound(edge.from.nodeId),b=bound(edge.to.nodeId)
    if(!a||!b)return null
    const directional=isFormal(a.id)||isFormal(b.id)
    const anchors=directional?connectionAnchors(a,b):{a:anchorPoint(a,'right'),b:anchorPoint(b,'left')}
    return {source:a,target:b,directional,...anchors}
  }
  const point=(clientX:number,clientY:number)=>{const matrix=svg.current?.getScreenCTM();return matrix?new DOMPoint(clientX,clientY).matrixTransform(matrix.inverse()):{x:0,y:0}}
  const edgeDragTarget=(path:string,id:string,start:ReturnType<typeof anchorPoint>,remove:()=>void,reconnect:(targetId:string)=>void,showDragHint=true,directional=false)=>{
    const moving=disconnect?.id===id?disconnect:null
    return <>
      {moving&&suppressEdgeClick.current===id&&<path className="connection-draft" d={directional?directionalConnectionCurve(start,moving.end,0,zoom):connectionCurve(start,moving.end,0,start.side,zoom)}/>}
      <path className="connection-hit connection-hit-draggable" d={path} aria-hidden="true"
        onPointerDown={event=>{
          if(!available||event.button!==0||!event.isPrimary)return
          suppressEdgeClick.current=null
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          disconnectGesture.current={id,pointerId:event.pointerId,x:event.clientX,y:event.clientY,remove,reconnect}
          setDisconnect({id,pointerId:event.pointerId,x:event.clientX,y:event.clientY,end:start})
        }}
        onPointerMove={event=>{
          if(moving?.pointerId!==event.pointerId)return
          if(Math.hypot(event.clientX-moving.x,event.clientY-moving.y)>=8)suppressEdgeClick.current=id
          if(suppressEdgeClick.current===id)setDisconnect({...moving,end:point(event.clientX,event.clientY)})
        }}
        onPointerCancel={()=>{disconnectGesture.current=null;setDisconnect(null)}}
        onLostPointerCapture={()=>{disconnectGesture.current=null;setDisconnect(null)}}
        onClick={event=>{if(event.detail&&suppressEdgeClick.current===id)event.stopPropagation();suppressEdgeClick.current=null}}>
        {showDragHint&&<title>拖到图层换绑，拖到空白处断开</title>}
      </path>
    </>
  }
  function reconnectEdge(definition:WorkflowDefinitionV2,edge:ConnectionEdge,sourceId:string,targetId:string){
    if(sourceId===targetId)return
    const target=projection.bindings.get(targetId)
    if(target?.workflowDefinitionId===definition.id&&target.nodeId===edge.to.nodeId)return
    const reason=targetReason(sourceId,targetId)
    if(reason||!target||target.workflowDefinitionId!==definition.id){
      setError(reason||'请选择已绑定同一 Workflow 的图层。');return
    }
    const changeFor=(portId:string|null):ConnectionChange=>({
      definitionId:definition.id,before:edge,after:{...edge,to:{nodeId:target.nodeId,portId}},
    })
    if(edge.relationType!=='data'){void save(changeFor(null));return}
    const node=definition.nodes.find(item=>item.id===target.nodeId)
    const compatible=(node?.inputs??[]).flatMap(input=>{
      const change=changeFor(input.id)
      try{applyConnectionChange(definition,change,projection.registry,port.canvasInputDraft);return [change]}catch{return []}
    })
    const match=compatible.find(change=>change.after?.to.portId===edge.to.portId)
    if(match||compatible.length===1){void save(match??compatible[0]);return}
    if(compatible.length>1){
      setError('')
      setDraft({definition,before:edge,edge:{...edge,to:{nodeId:target.nodeId,portId:null}}})
    }else setError('目标没有可用的兼容输入端口。')
  }
  function locatePointer(clientX:number,clientY:number){
    const surface=document.elementFromPoint(clientX,clientY)
    const data=surface?.closest<HTMLElement>('[data-canvas-object-id],[data-canvas-label-id],[data-connection-anchor-id]')?.dataset
    const target=objects.find(object=>object.id===(data?.canvasObjectId??data?.canvasLabelId??data?.connectionAnchorId))
    return {surface,p:point(clientX,clientY),target,
      side:sides.find(side=>side===data?.connectionAnchorSide)}
  }
  useEffect(()=>{
    const release=(event:PointerEvent)=>{
      const reconnecting=disconnectGesture.current
      if(reconnecting?.pointerId===event.pointerId){
        disconnectGesture.current=null;setDisconnect(null)
        if(!available||Math.hypot(event.clientX-reconnecting.x,event.clientY-reconnecting.y)<8)return
        suppressEdgeClick.current=reconnecting.id
        const {surface,target}=locatePointer(event.clientX,event.clientY)
        if(!surface||!board.current?.contains(surface))return
        if(target)reconnecting.reconnect(target.id)
        else if(surface.matches('.canvas-world,.canvas-world-space,.canvas-stage-scroll'))reconnecting.remove()
        return
      }
      const gesture=pointerGesture.current
      if(gesture?.id!==event.pointerId)return
      pointerGesture.current=null;setDrag(null)
      if(!available||Math.hypot(event.clientX-gesture.origin.x,event.clientY-gesture.origin.y)<8)return
      const {surface,p,target}=locatePointer(event.clientX,event.clientY)
      if(target)begin(gesture.source,target.id)
      else if(onCreateOutput&&surface&&board.current?.contains(surface)&&surface.matches('.canvas-world,.canvas-world-space,.canvas-stage-scroll'))
        openOutputPicker({sourceId:gesture.source,x:Math.round(p.x-50),y:Math.round(p.y-68),clientX:event.clientX,clientY:event.clientY})
    }
    const cancel=()=>{
      if(pointerGesture.current){pointerGesture.current=null;setDrag(null)}
      if(disconnectGesture.current){disconnectGesture.current=null;setDisconnect(null)}
    }
    // A release over a child control still completes the gesture if native capture is interrupted.
    window.addEventListener('pointerup',release,true)
    window.addEventListener('pointercancel',cancel,true)
    window.addEventListener('blur',cancel)
    return()=>{window.removeEventListener('pointerup',release,true);window.removeEventListener('pointercancel',cancel,true);window.removeEventListener('blur',cancel)}
  })
  const changeType=(relationType:ConnectionEdge['relationType'])=>{if(draft)setDraft({...draft,edge:{...draft.edge,relationType,from:{...draft.edge.from,portId:null},to:{...draft.edge.to,portId:null}}})}
  const openOutputPicker:OpenCanvasOutputPicker=useCallback(request=>{
    setOutputBusy(false);setOutputError('');setOutput(request)
  },[])
  useImperativeHandle(outputPickerRef,()=>openOutputPicker,[openOutputPicker])
  async function createOutput(type:CanvasGeneration['type']){
    if(!output||!onCreateOutput||!available||submittingOutput.current)return
    submittingOutput.current=true;setOutputBusy(true);setOutputError('')
    try{
      await onCreateOutput({sourceId:output.sourceId,x:output.x,y:output.y},type,'')
      setOutput(null)
      board.current?.focus({preventScroll:true})
    }catch(cause){setOutputError(cause instanceof Error?cause.message:'添加 Output 失败，请重试。')}
    finally{submittingOutput.current=false;setOutputBusy(false)}
  }
  let validation=''
  if(draft)try{applyConnectionChange(draft.definition,{definitionId:draft.definition.id,before:draft.before,after:draft.edge},projection.registry,port.canvasInputDraft)}catch(cause){validation=cause instanceof Error?cause.message:'连接无效'}
  const showEdge=(sourceId:string,targetId:string)=>workflowVisible===undefined||
    (workflowVisible&&(selected.includes(sourceId)||selected.includes(targetId)))
  const flowLabels=new Map(allObjects.map(object=>[object.id,object.name]))
  const flowEdges=flowList?[
    ...projection.definitions.flatMap(definition=>{
      const bound=new Map<string,string>()
      for(const [objectId,binding] of projection.bindings){
        if(binding.workflowDefinitionId===definition.id)bound.set(binding.nodeId,objectId)
      }
      const endpoint=(nodeId:string)=>{
        const layerId=bound.get(nodeId)
        if(layerId)return layerId
        const key=JSON.stringify([definition.id,nodeId])
        flowLabels.set(key,nodeId)
        return key
      }
      return definition.edges.map(edge=>({id:`${definition.id}:${edge.id}`,from:endpoint(edge.from.nodeId),to:endpoint(edge.to.nodeId),detail:names[edge.relationType]}))
    }),
    ...allObjects.flatMap(source=>source.references?.flatMap(ref=>
      ref.objectId&&flowLabels.has(ref.objectId)?[{id:JSON.stringify([source.id,ref.objectId,ref.workflowInput?.portId]),from:source.id,to:ref.objectId,
        detail:ref.workflowInput?`Workflow 输入 · ${ref.workflowInput.portId}`:'画布引用'}]:[])??[]),
  ]:[]
  const flows=groupFlows(flowEdges,flowLabels)
  const stage=board.current?.parentElement
  const upgradeNotices=!pending&&projection.upgrades?.map(update=><section key={update.id}>
    <p>当前绑定有新版本 v{update.revision}。</p>
    <Button className="ui-button" disabled={!available} onClick={()=>void upgrade(update.id,update.revision)}>升级当前画布至 v{update.revision}</Button>
  </section>)
  const keyboardTargets=drag&&!drag.pointer?objects.flatMap(object=>{
    const reason=targetReason(drag.source,object.id)
    if(!reason)return [{value:object.id,label:object.name}]
    if(isFormal(drag.source)&&formalOutputObjectIds?.has(object.id)&&object.id!==drag.source)
      return [{value:object.id,label:`${object.name} · ${reason}`,disabled:true}]
    return []
  }):[]
  const showDefinitionEdge=(definition:WorkflowDefinitionV2,sourceId:string,targetId:string)=>
    draftOnly||isFormal(sourceId)||isFormal(targetId)||workflowVisible&&definition.nodes.some(node=>node.type==='output.canvas@1')||showEdge(sourceId,targetId)
  const visibleEdges=projection.definitions.flatMap(definition=>definition.edges.flatMap((edge,index)=>{
    const pair=endpoints(edge,definition.id)
    if(!pair||!showDefinitionEdge(definition,pair.source.id,pair.target.id))return []
    const lane=definition.edges.slice(0,index).filter(other=>
      [edge.from.nodeId,edge.to.nodeId].includes(other.from.nodeId)&&[edge.from.nodeId,edge.to.nodeId].includes(other.to.nodeId)).length
    const label=edge.relationType==='data'?dataEdgeLabel(definition,edge):null
    const {from,to}=pair.directional&&edge.relationType==='data'?dataEdgePorts(definition,edge):{}
    const invalid=pair.directional&&edge.relationType==='data'&&(!from||!to||from.dataType!==to.dataType)
    return [{definition,edge,pair,lane,label,invalid,key:`${definition.id}:${edge.id}`}]
  }))
  const visibleDefinitionPairs=new Set(visibleEdges.map(({pair})=>JSON.stringify([pair.source.id,pair.target.id])))
  const referenceConnections=onReferenceChange?objects.flatMap(source=>[...new Set(source.references?.flatMap(reference=>reference.objectId?[reference.objectId]:[]))].flatMap(id=>{
    const target=objects.find(object=>object.id===id)
    if(!target||id===source.id||!showEdge(source.id,id))return []
    const input=source.references?.find(ref=>ref.objectId===id&&ref.workflowInput)?.workflowInput
    if(!input&&visibleDefinitionPairs.has(JSON.stringify([source.id,id])))return []
    return [{key:`reference:${source.id}:${id}`,sourceId:source.id,targetId:id}]
  })):[]
  const selectedEdgeKey=draft?`${draft.definition.id}:${draft.edge.id}`:null
  const activeKey=hoveredEdge??focusedEdge??selectedEdgeKey
  const activeEdge=visibleEdges.find(item=>item.key===activeKey)
  const activeReference=referenceConnections.find(item=>item.key===activeKey)
  const activeConnection=activeEdge?{key:activeEdge.key,sourceId:activeEdge.pair.source.id,targetId:activeEdge.pair.target.id}:activeReference
  const edgeLabel=!drag&&!disconnect&&activeEdge?.label?activeEdge:undefined
  return <>
    <svg ref={svg} className={`workflow-connections${activeConnection?' has-active-connection':''}`} aria-label="Workflow 连接" width="1" height="1">
      <defs>{(['reference','dependency','data'] as const).flatMap(type=>(['default','input','output'] as const).map(role=><marker key={`${type}-${role}`} id={`${markerId}-${type}-${role}`} markerWidth="8" markerHeight="8" viewBox="0 0 8 8" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L8,4 L0,8 Z" className={`connection-arrow ${type}`} data-workflow-role={role}/></marker>))}</defs>
      {/* Draw in screen pixels while keeping the SVG origin attached to the canvas. */}
      <g transform={`scale(${inverseZoom})`}>
      {visibleEdges.map(({definition:d,edge,pair:p,lane,label,invalid,key})=>{
        const path=p.directional?directionalConnectionCurve(p.a,p.b,lane,zoom):connectionCurve(p.a,p.b,lane,'right',zoom)
        const isSelected=key===selectedEdgeKey
        const source=p.source
        const canDisconnect=available&&source&&!source.locked&&!lockedIds?.has(source.id)
        const isActive=activeConnection?.key===key
        const isDimmed=Boolean(activeConnection)&&!isActive
        return <g key={key} className={`workflow-edge ${edge.relationType}${isSelected?' selected':''}${isActive?' active':''}${isDimmed?' dimmed':''}${disconnect?.id===key?' disconnecting':''}`}
          data-edge-id={edge.id} data-relation={edge.relationType} data-invalid={invalid||undefined}
          data-source-object={p.source.id} data-target-object={p.target.id}
          data-source-role={workflowRole(p.source.id)} data-target-role={workflowRole(p.target.id)}
          data-source-side={p.a.side} data-target-side={p.b.side}
          data-from-port={edge.from.portId??undefined} data-to-port={edge.to.portId??undefined} tabIndex={0} role="button"
          aria-label={`${names[edge.relationType]} ${p.source.name} → ${p.target.name}${label?' · '+label:''}${invalid?' · 端口类型不兼容':''}`}
          onPointerEnter={()=>setHoveredEdge(key)} onPointerLeave={()=>setHoveredEdge(current=>current===key?null:current)}
          onFocus={()=>setFocusedEdge(key)} onBlur={()=>setFocusedEdge(current=>current===key?null:current)}
          onPointerDown={e=>e.stopPropagation()}
          onClick={e=>{e.stopPropagation();setDraft({definition:d,before:edge,edge});setError('')}}
          onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setDraft({definition:d,before:edge,edge})}}}>
          <ConnectionStroke path={path} start={p.a} end={p.b} zoom={zoom} marker={arrowMarker(edge.relationType,workflowRole(p.target.id))} sourceRole={workflowRole(p.source.id)} targetRole={workflowRole(p.target.id)} invalid={invalid}/>
          {isActive&&<><circle className="connection-endpoint source" data-workflow-role={workflowRole(p.source.id)} cx={p.a.x*zoom} cy={p.a.y*zoom} r={5*zoom}/><circle className="connection-endpoint target" data-workflow-role={workflowRole(p.target.id)} cx={p.b.x*zoom} cy={p.b.y*zoom} r={5*zoom}/></>}
          {canDisconnect?edgeDragTarget(path,key,p.a,()=>void save({definitionId:d.id,before:edge,after:null}),targetId=>reconnectEdge(d,edge,source.id,targetId),!label,p.directional):<path className="connection-hit" d={path}/>}
        </g>
      })}
      {onReferenceChange&&objects.flatMap(source=>[...new Set(source.references?.flatMap(reference=>reference.objectId?[reference.objectId]:[]))].map(id=>{
        const target=objects.find(object=>object.id===id)
        if(!target||id===source.id||!showEdge(source.id,id))return null
        const from=sides.reduce((best,side)=>{
          const distance=(candidate:Side)=>{const p=anchorPoint(source,candidate);return Math.hypot(p.x-target.x-50-target.width/2,p.y-target.y-68-target.height/2)}
          return distance(side)<distance(best)?side:best
        },'right')
        const start=anchorPoint(source,from),end=closestAnchor(target,start),path=connectionCurve(start,end,0,from,zoom)
        const input=source.references?.find(ref=>ref.objectId===id&&ref.workflowInput)?.workflowInput
        if(!input&&visibleDefinitionPairs.has(JSON.stringify([source.id,id])))return null
        const key=`reference:${source.id}:${id}`
        const isActive=activeConnection?.key===key
        const isDimmed=Boolean(activeConnection)&&!isActive
        return <g key={key} className={`workflow-edge ${input?'data':'reference'}${isActive?' active':''}${isDimmed?' dimmed':''}${disconnect?.id===key?' disconnecting':''}`} tabIndex={0} role="button"
         data-source-role={workflowRole(source.id)} data-target-role={workflowRole(target.id)}
         aria-label={`${input?'Workflow 输入':'画布引用'} ${source.name} → ${target.name}${input?' · '+input.portId:''}`} onPointerEnter={()=>setHoveredEdge(key)} onPointerLeave={()=>setHoveredEdge(current=>current===key?null:current)}
         onFocus={()=>setFocusedEdge(key)} onBlur={()=>setFocusedEdge(current=>current===key?null:current)} onPointerDown={event=>event.stopPropagation()}
         onClick={event=>{event.stopPropagation();event.currentTarget.focus()}} onKeyDown={event=>{
          if(available&&!source.locked&&(event.key==='Delete'||event.key==='Backspace')){
           event.preventDefault();event.stopPropagation();onReferenceChange(source.id,id,true)
          }
         }}>
          <ConnectionStroke path={path} start={start} end={end} zoom={zoom} marker={arrowMarker(input?'data':'reference',workflowRole(target.id))} sourceRole={workflowRole(source.id)} targetRole={workflowRole(target.id)}/>
          {isActive&&<><circle className="connection-endpoint source" data-workflow-role={workflowRole(source.id)} cx={start.x*zoom} cy={start.y*zoom} r={5*zoom}/><circle className="connection-endpoint target" data-workflow-role={workflowRole(target.id)} cx={end.x*zoom} cy={end.y*zoom} r={5*zoom}/></>}
          {available&&!source.locked&&!lockedIds?.has(source.id)?edgeDragTarget(path,key,start,()=>onReferenceChange(source.id,id,true),targetId=>{
            if(targetId===id||targetId===source.id)return
            if(input){
              const binding=projection.bindings.get(targetId)
              const options=compatibleInputs(source.id,targetId)
              if(!binding||!options.length){setError('目标节点没有可用的兼容输入端口。');return}
              const selection={source:source.id,target:targetId,definitionId:binding.workflowDefinitionId,nodeId:binding.nodeId,replaceTarget:id}
              if(options.length===1)onConnectWorkflowInput?.(source.id,targetId,{definitionId:selection.definitionId,nodeId:selection.nodeId,portId:options[0].id},id)
              else setInputPicker(selection)
              return
            }
            if(source.references?.some(reference=>reference.objectId===targetId)){
              setError('这两个图层已经连接。');return
            }
            if(closesCanvasReferenceCycle(referenceNodes,source.id,targetId)){setError('不能创建循环连线。');return}
            setError('')
            onReferenceChange(source.id,id,true,targetId)
          }):<path className="connection-hit" d={path}/>}
        </g>
      }))}
      {drag&&(()=>{const source=objects.find(o=>o.id===drag.source);if(!source)return null
       const start=anchorPoint(source,drag.side),target=objects.find(object=>object.id===drag.target)
       if(drag.target===drag.source)return null
       if(isFormal(source.id)||(target&&isFormal(target.id))){
        const end=target&&!drag.reason?connectionAnchors(source,target,drag.side,drag.targetSide).b:drag
        return <path className="connection-draft" data-workflow-role={workflowRole(source.id)} data-invalid={!!drag.reason||undefined} d={directionalConnectionCurve(start,end,0,zoom)}/>
       }
       const end=target&&!drag.reason?(isOutputSink(target.id)?anchorPoint(target,'left'):closestAnchor(target,drag)):drag
       return <path className="connection-draft" data-workflow-role={workflowRole(source.id)} data-invalid={!!drag.reason||undefined} d={connectionCurve(start,end,0,drag.side,zoom)}/>})()}
      </g>
    </svg>
    {edgeLabel&&<span className="workflow-edge-label" aria-hidden="true" style={{
      left:(edgeLabel.pair.a.x+edgeLabel.pair.b.x)/2,
      top:(edgeLabel.pair.a.y+edgeLabel.pair.b.y)/2+edgeLabel.lane*19-8*inverseZoom,
      transform:`translate(-50%,-100%) scale(${inverseZoom})`,
    }}>{edgeLabel.label}{edgeLabel.invalid?' · 端口类型不兼容':''}</span>}
    {objects.map(object=>{
      const binding=projection.bindings.get(object.id),definition=projection.definitions.find(d=>d.id===binding?.workflowDefinitionId)
      const sink=definition?.nodes.some(node=>node.id===binding?.nodeId&&node.type==='output.canvas@1')
      const input=sink?anchorPoint(object,'left'):null
      const valid=drag?.target===object.id&&!drag.reason
      const formal=isFormal(object.id)
      const edgeSource=activeConnection?.sourceId===object.id
      const edgeTarget=activeConnection?.targetId===object.id
      const edgeRelated=edgeSource||edgeTarget
      const outputHandles=!drag?.pointer||drag.source===object.id
      return <div key={object.id} className={`connection-object-overlay${formal?' formal-node':''}${valid?' valid-target':''}${drag?.target===object.id&&drag.source!==object.id&&drag.reason?' invalid-target':''}${edgeRelated?' edge-related':''}${edgeSource?' edge-source':''}${edgeTarget?' edge-target':''}`}
        data-workflow-role={workflowRole(object.id)} style={{left:object.x+50,top:object.y+68,width:object.width,height:object.height}}>
        {input&&
          <span className={`canvas-workflow-output-port${edgeTarget?' edge-related':''}`} aria-hidden="true"
            style={{left:input.x-object.x-50,top:input.y-object.y-68,'--connection-inverse-zoom':inverseZoom} as CSSProperties}/>}
        {formalOutputObjectIds?.has(object.id)&&showFormalAnchors&&drag?.pointer&&drag.source!==object.id&&sides.map(side=>{
          const p=anchorPoint(object,side)
          return <span key={side} className={`connection-anchor-target${valid?' active':''}`} aria-hidden="true"
            data-connection-anchor-id={object.id} data-connection-anchor-side={side} style={{
              left:p.x-object.x-50,top:p.y-object.y-68,'--connection-inverse-zoom':inverseZoom,
            } as CSSProperties}/>
        })}
        {!sink&&(formal?showFormalAnchors&&outputHandles:showAnchors)&&port.canEdit&&!object.locked&&!lockedIds?.has(object.id)&&!object.id.startsWith('draft:')&&((binding&&definition)||onReferenceChange)&&
         (hoveredId===object.id||selected.includes(object.id)||drag?.source===object.id||disconnect)&&sides.map(side=>{
          const p=anchorPoint(object,side)
          return <button key={side} className="connection-anchor" data-connection-anchor-id={object.id} data-connection-anchor-side={side}
           style={{left:p.x-object.x-50,top:p.y-object.y-68,'--connection-inverse-zoom':inverseZoom} as CSSProperties}
           aria-label={side==='right'?`从 ${object.name} 创建连接`:`从 ${object.name} 的${{left:'左',top:'上',bottom:'下'}[side]}侧创建连接`}
           disabled={!available} onClick={event=>{
            event.stopPropagation()
            if(event.detail===0){keyboardAnchor.current=event.currentTarget;setDraft(null);setDrag({source:object.id,x:p.x,y:p.y,side,target:null,reason:''})}
           }} onKeyDown={event=>{
            if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();keyboardAnchor.current=event.currentTarget;setDraft(null);setDrag({source:object.id,x:p.x,y:p.y,side,target:null,reason:''})}
           }} onPointerDown={event=>{
            if(!available||event.button!==0)return
            event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId)
            const origin={x:event.clientX,y:event.clientY}
            pointerGesture.current={id:event.pointerId,source:object.id,side,origin}
            setDraft(null);setError('');setDrag({source:object.id,x:p.x,y:p.y,side,target:null,reason:'',pointer:origin})
           }} onPointerMove={event=>{
            const gesture=pointerGesture.current
            if(gesture?.id!==event.pointerId)return
            const {p,target,side:targetSide}=locatePointer(event.clientX,event.clientY)
            const targetId=target?.id??null
            const reason=drag?.target===targetId?drag.reason:targetId?targetReason(gesture.source,targetId):''
            setDrag({source:gesture.source,side:gesture.side,x:p.x,y:p.y,target:targetId,targetSide,reason,pointer:{x:event.clientX,y:event.clientY}})
           }} onLostPointerCapture={event=>{
            if(pointerGesture.current?.id===event.pointerId){pointerGesture.current=null;setDrag(null)}
           }}><span/></button>
         })}

      </div>
    })}
    {output&&createPortal(
      <section
        ref={outputPicker}
        className="canvas-output-picker"
        role="menu"
        aria-label="选择 Output 类型"
        style={{
          left:`clamp(12px, ${output.clientX+12}px, calc(100vw - min(260px, 100vw - 24px) - 12px))`,
          top:`clamp(12px, ${output.clientY+12}px, calc(100dvh - min(172px, 100dvh - 24px) - 12px))`,
        }}
        onPointerDown={event=>event.stopPropagation()}
        onKeyDown={event=>event.stopPropagation()}>
        <div className="canvas-output-picker-heading">
          <strong>选择 Output</strong>
          <Button variant="ghost" size="icon-sm" className="canvas-output-picker-close" type="button" aria-label="取消添加 Output" disabled={outputBusy} onClick={()=>{setOutput(null);setOutputError('')}}><X size={14}/></Button>
        </div>
        <div className="canvas-output-picker-options">
          <Button className="canvas-output-picker-option" type="button" role="menuitem" disabled={outputBusy||!available} onClick={()=>void createOutput('text')}>
            <Type size={16}/><span>文本 Output</span>
          </Button>
          <Button className="canvas-output-picker-option" type="button" role="menuitem" disabled={outputBusy||!available} onClick={()=>void createOutput('image')}>
            <ImagePlus size={16}/><span>图片 Output</span>
          </Button>
        </div>
        {outputError&&<p className="canvas-output-picker-error" role="alert">{outputError}</p>}
        {outputBusy&&<p className="canvas-output-picker-status" role="status">正在创建…</p>}
      </section>,document.body)}
    {flowList&&createPortal(<>
      <h3>流程</h3>
      {flows.length?<ul className="canvas-flow-list">{flows.map(flow=>{
        const ids=flow.nodes.filter(id=>objects.some(object=>object.id===id))
        const active=ids.length>0&&ids.length===selected.length&&ids.every(id=>selected.includes(id))
        const nodes=new Set(flow.nodes)
        return <li key={flow.key}><button type="button" disabled={!ids.length} aria-pressed={active}
          onClick={()=>onSelectFlow?.(ids)}><span>{flow.label}</span><small>{flow.nodes.length} 个节点</small></button>
          {active&&<ul className="canvas-flow-details" aria-label="流程连接">{flowEdges.filter(edge=>nodes.has(edge.from)).map(edge=>
            <li key={edge.id}><span>{flowLabels.get(edge.from)} → {flowLabels.get(edge.to)}</span><small>{edge.detail}</small></li>)}</ul>}
        </li>
      })}</ul>:<p>暂无连线</p>}
    </>,flowList)}
    {drag?.pointer&&drag.target!==drag.source&&createPortal(
      <div className="canvas-connection-drag-hint" aria-hidden="true" style={{
        left:Math.max(8,Math.min(drag.pointer.x+14,window.innerWidth-202)),
        top:Math.max(8,Math.min(drag.pointer.y+16,window.innerHeight-46)),
      }}>{drag.reason|| (drag.target?'松开连接':onCreateOutput?'连到节点 / 空白处新建':'拖到节点')}</div>,document.body)}
      {stage&&drag&&!drag.pointer&&createPortal(<section className="canvas-connection-picker" ref={keyboardPicker} onPointerDown={event=>event.stopPropagation()} aria-label="选择连接目标"><div className="connection-panel-heading"><strong>连接到</strong><Button className="ui-button" aria-label="取消连接" onClick={closeKeyboardPicker}><X size={14}/></Button></div>
        {keyboardTargets.length?<Select label="连接目标" placeholder="选择图层" value="" options={keyboardTargets} onValueChange={id=>{begin(drag.source,id);closeKeyboardPicker()}}/>:<p role="status">当前画布没有可连接的目标。</p>}
        {onCreateOutput&&<Button variant="outline" size="sm" disabled={!available} onClick={()=>{
        const source=objects.find(object=>object.id===drag.source),matrix=svg.current?.getScreenCTM()
        if(!source||!matrix)return
        const x=source.x+50+source.width+72,y=source.y+68
        const client=new DOMPoint(x,y).matrixTransform(matrix)
        openOutputPicker({sourceId:source.id,x:x-50,y:y-68,clientX:client.x,clientY:client.y})
        setDrag(null)
      }}>添加 Output</Button>}</section>,stage)}
    {upgradePanel&&upgradeNotices&&upgradeNotices.length>0&&createPortal(
      <div className="workflow-connection-panel workflow-upgrade-panel" onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>{upgradeNotices}</div>,upgradePanel)}
    {stage&&createPortal(<div ref={panel} className="workflow-connection-panel" onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
      {!onHistory&&(past.length>0||future.length>0)&&<div className="connection-history"><Button className="ui-button" aria-label="撤销连接" disabled={!available||!past.length} onClick={undo}><Undo2 size={14}/></Button><Button className="ui-button" aria-label="重做连接" disabled={!available||!future.length} onClick={redo}><Redo2 size={14}/></Button></div>}
      {!upgradePanel&&upgradeNotices}
      {dataPicker&&<section aria-label="选择 Workflow 数据端口">
        <div className="connection-panel-heading"><strong>输入端口</strong><Button aria-label="取消选择数据端口" onClick={()=>setDataPicker(null)}><X size={14}/></Button></div>
        <Select label="Workflow 数据端口" value="" placeholder="选择数据端口"
          options={formalDataConnections(dataPicker.source,dataPicker.target).choices.map(({id,label})=>({value:id,label}))}
          onValueChange={id=>{
            const choice=formalDataConnections(dataPicker.source,dataPicker.target).choices.find(option=>option.id===id)
            if(available&&choice)saveFormalConnection(choice.change)
          }}/>
      </section>}
      {inputPicker&&<section aria-label="选择 Workflow 输入端口">
        <div className="connection-panel-heading"><strong>输入端口</strong><Button aria-label="取消选择端口" onClick={()=>setInputPicker(null)}><X size={14}/></Button></div>
        <Select label="Workflow 输入端口" placeholder="选择输入端口"
          options={compatibleInputs(inputPicker.source,inputPicker.target).map(port=>({value:port.id,label:port.name}))}
          onValueChange={portId=>{
            const {source,target,definitionId,nodeId,replaceTarget}=inputPicker
            if(available&&compatibleInputs(source,target).some(port=>port.id===portId)){
              onConnectWorkflowInput?.(source,target,{definitionId,nodeId,portId},replaceTarget)
              setInputPicker(null)
            }
          }}/>
      </section>}
      {draft&&<section aria-label="连接属性"><div className="connection-panel-heading"><strong>{draft.before?'编辑连接':'创建连接'}</strong><Button className="ui-button" aria-label="关闭连接属性" disabled={busy} onClick={()=>setDraft(null)}><X size={14}/></Button></div><label>连接类型<Select label="连接类型" value={draft.edge.relationType} disabled={!available} options={Object.entries(names).map(([value,label])=>({value,label}))} onValueChange={value=>changeType(value as ConnectionEdge['relationType'])}/></label>
        <p>{draft.edge.relationType==='reference'?'仅引用，不调度、不传值。':draft.edge.relationType==='dependency'?'控制执行顺序，不传递数据。':'传递端口数据，并建立执行依赖。'}</p>
        {draft.edge.relationType==='data'&&<>{(['from','to'] as const).map(side=>{const node=draft.definition.nodes.find(n=>n.id===draft.edge[side].nodeId);return <label key={side}>{side==='from'?'输出端口':'输入端口'}<Select label={side==='from'?'输出端口':'输入端口'} disabled={!available} value={draft.edge[side].portId??''} placeholder="选择端口" options={(side==='from'?node?.outputs:node?.inputs)?.map(p=>({value:p.id,label:`${p.name} · ${p.dataType}`}))??[]} onValueChange={portId=>setDraft({...draft,edge:{...draft.edge,[side]:{...draft.edge[side],portId}}})}/></label>})}</>}
        {validation&&validation!=='连接没有变化。'&&<p className="connection-validation" role="status">{validation}</p>}
        {port.canEdit&&<><Button className="ui-button primary" disabled={!available||!!validation} onClick={()=>void save({definitionId:draft.definition.id,before:draft.before,after:draft.edge})}>{busy?'保存中…':draftOnly?'应用到草稿':'保存连接并升级当前画布'}</Button>{draft.before&&<Button className="ui-button" disabled={!available} onClick={()=>void save({definitionId:draft.definition.id,before:draft.before,after:null})}><Trash2 size={14}/>删除连接</Button>}</>}
      </section>}
      {(error||pending||notice)&&<section className="connection-feedback" aria-live="polite">{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{pending&&<><p>未完成的操作已保留。</p><Button className="ui-button primary" disabled={busy||!enabled||!port.canEdit} onClick={()=>{const op=journal.read();if(op)void save(op.change,'retry')}}>重试连接保存</Button><Button className="ui-button" disabled={busy} onClick={()=>{journal.clear();setPending(false);setDraft(null);setError('');setNotice('已结束恢复；已保存的 Definition 历史保持不变。');void reload()}}>保留历史并结束恢复</Button></>}<Button className="ui-button" disabled={busy} onClick={()=>{setDraft(null);setError('');setNotice('');void reload()}}>重新加载连接</Button></section>}
    </div>,stage)}
  </>
}
