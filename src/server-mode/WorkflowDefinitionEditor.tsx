import {workflowImageSizes, type WorkflowImageSize} from '@/infrastructure/repository/workflow-image-sizes'
import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent,type ReactNode} from 'react'
import {Copy,Maximize,Minus,Plus,Redo2,Trash2,Undo2} from 'lucide-react'
import {DropdownMenu} from 'radix-ui'
import {Select} from '@/components/ui/select'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import {layoutWorkflowGraph,NodeIcon,nodeNumber,workflowEdgePath} from './workflow-editor-graph'
import {useWorkflowRead,workflowReadError} from './workflow-read'

const manifestKey=(type:string,schema:number,registry:string)=>`${type} · ${schema} · ${registry}`
type Node=WorkflowDefinitionV2['nodes'][number]
type GraphSnapshot={
  nodes:readonly Node[]
  edges:WorkflowDefinitionV2['edges']
  levels:ReadonlyMap<string,number>
  swaps:readonly [string,string][]
}
type Endpoint={nodeId:string;portId:string}
type Point={x:number;y:number}
type GraphDrag={pointer:number;start:Point}&({kind:'node';id:string}|{kind:'port';source:Endpoint})
function createsCycle(edges:WorkflowDefinitionV2['edges'],from:string,to:string){
  const pending=[to],visited=new Set<string>()
  while(pending.length){
    const id=pending.pop()!
    if(id===from)return true
    if(visited.has(id))continue
    visited.add(id)
    for(const edge of edges)if(edge.relationType!=='reference'&&edge.from.nodeId===id)pending.push(edge.to.nodeId)
  }
  return false
}
const nodeKey=(node:Node)=>manifestKey(node.type,node.nodeSchemaVersion,node.registryVersion)
const keyFor=(item:NodeManifest)=>manifestKey(item.typeId,item.nodeSchemaVersion,item.registryVersion)
const nodeLabels:Record<string,string>={'asset.text@1':'文本输入','asset.image@1':'图片输入',
  'ai.text.generate@1':'生成文本','ai.image.generate@1':'生成图片','ai.image.describe@1':'生成文本','output.canvas@1':'画布输出'}
const portLabels:Record<string,string>={'text@1':'文本','material.image@1':'图片','json@1':'JSON','boolean@1':'布尔值'}
const isInputManifest=(item:NodeManifest)=>item.category==='asset'&&item.inputs.length===0
const isOutputManifest=(item:NodeManifest)=>item.category==='ai'||item.category==='output'
const manifestTitle=(item:NodeManifest)=>nodeLabels[item.typeId]??item.title
const canAddManifest=(item:NodeManifest)=>!['output.canvas@1','ai.image.describe@1'].includes(item.typeId)&&
  item.configSchema.properties.canvasId===undefined&&
  (item.registryVersion!=='forge-workflow-d2-tokenbox-reference-v1'||item.typeId==='ai.image.generate@1')
const initialParameters=(manifest:NodeManifest)=>Object.fromEntries(
  Object.entries(manifest.configSchema.properties).filter(([,rule])=>rule.required)
    .map(([key,rule])=>[key,rule.type==='boolean'?false:rule.type==='number'?0:'']),
)
function AssetImageFields({root,parameters,onChange,disabled}:{
  root:`/api/v1/${string}`;parameters:Record<string,string|number|boolean>
  onChange:(parameters:Record<string,string>)=>void;disabled:boolean
}){
  const project=root.replace(/\/workflows$/,'') as `/api/v1/${string}`
  const assetId=String(parameters.assetId??''),versionId=String(parameters.versionId??'')
  const assets=useWorkflowRead<{assets:{id:string;name:string}[]}>(`${project}/assets`)
  const versions=useWorkflowRead<{versions:{id:string;versionNumber:number;material:{id:string;mediaType:string|null;mock:boolean}}[]}>(
    assetId?`${project}/assets/${encodeURIComponent(assetId)}/versions`:null)
  const images=versions.data?.versions.filter(item=>!item.material.mock&&
    ['image/png','image/jpeg','image/webp'].includes(item.material.mediaType??''))??[]
  const selected=images.find(item=>item.id===versionId)
  const preview=useWorkflowRead<{url:string}>(selected?.material.id?
    `${project}/storage/materials/${encodeURIComponent(selected.material.id)}/preview`:null)
  const [failedUrl,setFailedUrl]=useState<string>()
  const url=preview.data?.url
  const previewFailed=Boolean(preview.error||(url&&failedUrl===url))
  const assetName=assets.data?.assets.find(item=>item.id===assetId)?.name
  return <div className="workflow-image-input">
    <div className="workflow-image-input-selectors">
      <div className="workflow-inspector-field"><span>图片资产</span>
        <Select label="图片资产" appearance="workspace" placeholder="选择图片资产" value={assetId}
          options={(assets.data?.assets??[]).map(asset=>({value:asset.id,label:asset.name}))}
          disabled={disabled||assets.loading} onValueChange={id=>onChange({assetId:id,versionId:''})}/>
      </div>
      <div className="workflow-inspector-field"><span>图片版本</span>
        <Select label="图片版本" appearance="workspace" placeholder="选择固定版本" value={versionId}
          options={images.map(item=>({value:item.id,label:`v${item.versionNumber}`}))}
          disabled={disabled||!images.length||versions.loading} onValueChange={id=>onChange({assetId,versionId:id})}/>
      </div>
    </div>
    {assets.error&&<p role="alert">{assets.error} <Button size="sm" onClick={assets.retry}>重试</Button></p>}
    {versions.error&&<p role="alert">{versions.error} <Button size="sm" onClick={versions.retry}>重试</Button></p>}
    <div className="workflow-image-preview" aria-label="图片预览" aria-busy={versions.loading||preview.loading}>
      {url&&!previewFailed?<img src={url} alt={`${assetName||'图片资产'} · v${selected?.versionNumber}`} onError={()=>setFailedUrl(url)}/>:
        previewFailed?<div role="alert">无法加载图片预览。 <Button type="button" size="sm" variant="outline" onClick={()=>{
          setFailedUrl(undefined)
          preview.retry()
        }}>重试</Button></div>:
        <span role="status">{versions.loading||preview.loading?'正在加载图片…':
          versions.data&&!images.length?'此资产没有可用的图片版本。':assetId?'选择图片版本以预览':'选择图片资产以预览'}</span>}
    </div>
  </div>
}
function DraftGraph({nodes,edges,selected,highlighted,onHighlight,onSelect,title,addNodeMenu,levels,onCopy,onDelete,onConnect,onDisconnect,
  swaps,onSwap,canUndo,canRedo,onUndo,onRedo}:{
  nodes:readonly Node[];edges:WorkflowDefinitionV2['edges'];selected:string
  highlighted:readonly string[];onHighlight:(id:string,peers:readonly string[])=>void
  onSelect:(id:string)=>void;title:(node:Node)=>string
  addNodeMenu:(label:string,level:number,after?:string,options?:{outputOnly?:boolean;withLabel?:boolean})=>ReactNode
  levels:ReadonlyMap<string,number>;onCopy:(node:Node,level:number)=>void;onDelete:(id:string)=>void
  onConnect:(from:Endpoint,to:Endpoint)=>void;onDisconnect:(id:string)=>void
  swaps:GraphSnapshot['swaps'];onSwap:(from:string,to:string)=>void
  canUndo:boolean;canRedo:boolean;onUndo:()=>void;onRedo:()=>void
}){
  const board=useRef<HTMLDivElement>(null)
  const surface=useRef<HTMLDivElement>(null)
  const drag=useRef<GraphDrag|null>(null)
  const zoomAnchor=useRef<{point:Point;offset:Point}|null>(null)
  const [zoom,setZoom]=useState(1)
  const [source,setSource]=useState<Endpoint|null>(null)
  const [cursor,setCursor]=useState<Point|null>(null)
  const [target,setTarget]=useState('')
  const [edgeSelected,setEdgeSelected]=useState('')
  const {width,height,positions,portPoint}=layoutWorkflowGraph(nodes,edges,levels,swaps)
  function zoomAt(next:number,client?:Point){
    const viewport=board.current,graph=surface.current
    if(!viewport||!graph)return
    const value=Math.max(.25,Math.min(2.5,next))
    if(value===zoom)return
    const box=viewport.getBoundingClientRect(),bounds=graph.getBoundingClientRect()
    const point=client??{x:box.left+box.width/2,y:box.top+box.height/2}
    zoomAnchor.current={point:{x:(point.x-bounds.left)/zoom,y:(point.y-bounds.top)/zoom},
      offset:{x:point.x-box.left,y:point.y-box.top}}
    setZoom(value)
  }
  useLayoutEffect(()=>{
    const anchor=zoomAnchor.current,viewport=board.current,graph=surface.current
    if(!anchor||!viewport||!graph)return
    zoomAnchor.current=null
    const box=viewport.getBoundingClientRect(),bounds=graph.getBoundingClientRect()
    viewport.scrollLeft+=bounds.left-box.left+anchor.point.x*zoom-anchor.offset.x
    viewport.scrollTop+=bounds.top-box.top+anchor.point.y*zoom-anchor.offset.y
  },[zoom])
  useEffect(()=>{
    const viewport=board.current
    if(!viewport)return
    const wheel=(event:WheelEvent)=>{
      if(!event.ctrlKey&&!event.metaKey)return
      event.preventDefault()
      zoomAt(zoom*Math.exp(-event.deltaY*.005),{x:event.clientX,y:event.clientY})
    }
    viewport.addEventListener('wheel',wheel,{passive:false})
    return ()=>viewport.removeEventListener('wheel',wheel)
  })
  function allowed(from:Endpoint,to:Endpoint){
    const output=nodes.find(node=>node.id===from.nodeId)?.outputs.find(port=>port.id===from.portId)
    const input=nodes.find(node=>node.id===to.nodeId)?.inputs.find(port=>port.id===to.portId)
    return Boolean(output&&input&&from.nodeId!==to.nodeId&&output.dataType===input.dataType&&output.dataType!=='any@1'&&
      !edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===to.nodeId&&edge.to.portId===to.portId&&
        (!input.multiple||edge.from.nodeId===from.nodeId&&edge.from.portId===from.portId))&&
      !createsCycle(edges,from.nodeId,to.nodeId))
  }
  function hit(event:PointerEvent){
    const item=document.elementFromPoint(event.clientX,event.clientY)
    const node=item?.closest<HTMLElement>('[data-graph-node]')
    const port=item?.closest<HTMLElement>('[data-input-port]')
    return {node:node?.dataset.graphNode??'',port:port?.dataset.inputPort??''}
  }
  function clearDrag(){
    drag.current=null
    setCursor(null);setSource(null);setTarget('')
  }
  const start=source&&portPoint(source,'outputs')
  return <div className="workflow-graph-viewport">
    <div className="workflow-graph-toolbar" aria-label="流程图工具">
      <Button variant="ghost" size="xs" aria-label="重置缩放" onClick={()=>zoomAt(1)}>{Math.round(zoom*100)}%</Button>
      <Button variant="outline" size="icon-xs" aria-label="缩小" disabled={!nodes.length||zoom<=.25} onClick={()=>zoomAt(zoom/1.2)}><Minus/></Button>
      <Button variant="outline" size="icon-xs" aria-label="放大" disabled={!nodes.length||zoom>=2.5} onClick={()=>zoomAt(zoom*1.2)}><Plus/></Button>
      <Button variant="outline" size="icon-xs" aria-label="适应视图" disabled={!nodes.length} onClick={()=>{
        const viewport=board.current
        if(!viewport)return
        zoomAnchor.current=null
        setZoom(Math.max(.25,Math.min(1,viewport.clientWidth/width,viewport.clientHeight/height)))
        viewport.scrollTo(0,0)
      }}><Maximize/></Button>
      <Button variant="outline" size="icon-xs" aria-label="撤销" title="撤销" disabled={!canUndo} onClick={onUndo}><Undo2/></Button>
      <Button variant="outline" size="icon-xs" aria-label="重做" title="重做" disabled={!canRedo} onClick={onRedo}><Redo2/></Button>
      {edgeSelected&&edges.some(edge=>edge.id===edgeSelected)&&<Button variant="outline" size="icon-sm" aria-label="删除选中连线"
        onClick={()=>{onDisconnect(edgeSelected);setEdgeSelected('')}}><Trash2/></Button>}
    </div>
    <div ref={board} className="workflow-create-board" aria-label="流程图节点" onKeyDown={event=>{
      if(event.key==='Escape')clearDrag()
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='z'){
        event.preventDefault()
        if(event.shiftKey){if(canRedo)onRedo()}
        else if(canUndo)onUndo()
      }
    }} onPointerMove={event=>{
      const current=drag.current, bounds=surface.current?.getBoundingClientRect()
      if(!current||!bounds||current.pointer!==event.pointerId)return
      if(current.kind==='port')setCursor({x:(event.clientX-bounds.left)/zoom,y:(event.clientY-bounds.top)/zoom})
      else if(Math.hypot(event.clientX-current.start.x,event.clientY-current.start.y)>5){
        const {node}=hit(event)
        setTarget(node!==current.id?node:'')
      }
    }} onPointerUp={event=>{
      const current=drag.current
      if(!current||current.pointer!==event.pointerId)return
      const {node,port}=hit(event)
      const moved=Math.hypot(event.clientX-current.start.x,event.clientY-current.start.y)>5
      clearDrag()
      if(current.kind==='node'){
        if(moved&&node&&node!==current.id)onSwap(current.id,node)
        onSelect(current.id)
      }else if(node&&port&&allowed(current.source,{nodeId:node,portId:port})){
        onConnect(current.source,{nodeId:node,portId:port})
      }else if(!moved)setSource(current.source)
    }} onPointerCancel={clearDrag} onLostPointerCapture={()=>{if(drag.current)clearDrag()}}>
    {!nodes.length&&<div className="workflow-graph-empty">{addNodeMenu('添加第一个节点',0)}</div>}
    {nodes.length>0&&
      <div ref={surface} className="workflow-graph-surface" style={{width,height,zoom}}>
        <svg aria-label="节点连线" width={width} height={height}>
          {edges.map(edge=>{
            const from=portPoint(edge.from,'outputs'),to=portPoint(edge.to,'inputs')
            if(!from||!to)return null
            const line=workflowEdgePath(from,to)
            return <g key={edge.id} data-selected={edge.id===edgeSelected}>
              <path d={line}/>
              <path className="workflow-edge-hit" d={line} role="button" tabIndex={0}
                aria-label={`选择连线 ${edge.from.portId??'依赖'} 到 ${edge.to.portId??'依赖'}`}
                aria-pressed={edge.id===edgeSelected} onClick={()=>setEdgeSelected(edge.id)} onKeyDown={event=>{
                  if(event.key==='Enter'||event.key===' '){event.preventDefault();setEdgeSelected(edge.id)}
                  if(event.key==='Delete'){event.preventDefault();onDisconnect(edge.id)}
                }}/>
            </g>
          })}
          {cursor&&start&&<path className="workflow-graph-wire" d={`M ${start.x} ${start.y} C ${start.x} ${(start.y+cursor.y)/2}, ${cursor.x} ${(start.y+cursor.y)/2}, ${cursor.x} ${cursor.y}`}/>}
        </svg>
        {nodes.map((node,index)=>{
          const point=positions.get(node.id)!
          const kind=node.type.split('.')[0]
          return <div key={node.id} className="workflow-graph-node-wrap" data-graph-node={node.id}
            data-swap-target={target===node.id} data-connected-highlight={highlighted.includes(node.id)} style={{left:point.x,top:point.y}}>
            <span className="workflow-node-number workflow-graph-node-number">{nodeNumber(index)}</span>
            <button type="button" className="workflow-graph-node" data-kind={kind} aria-pressed={selected===node.id}
              onMouseEnter={()=>onHighlight(node.id,edges.flatMap(edge=>edge.relationType!=='data'?[]:
                edge.from.nodeId===node.id?[edge.to.nodeId]:edge.to.nodeId===node.id?[edge.from.nodeId]:[]))}
              onMouseLeave={()=>onHighlight('',[])}
              onClick={()=>onSelect(node.id)} onPointerDown={event=>{
                if(event.button!==0)return
                event.currentTarget.setPointerCapture(event.pointerId)
                drag.current={kind:'node',id:node.id,pointer:event.pointerId,start:{x:event.clientX,y:event.clientY}}
              }}>
              <span className="workflow-node-icon"><NodeIcon type={node.type}/></span>
              <strong>{node.name||title(node)}</strong>
            </button>
            {(['inputs','outputs'] as const).flatMap(direction=>node[direction].map((port,index)=>{
              const endpoint={nodeId:node.id,portId:port.id},input=direction==='inputs'
              return <button key={direction+port.id} type="button" className="workflow-graph-port" data-direction={direction}
                data-input-port={input?port.id:undefined} data-compatible={input&&source?allowed(source,endpoint):undefined}
                style={{left:`calc(50% + ${(index-(node[direction].length-1)/2)*24}px)`}}
                title={`${input?'输入':'输出'} · ${port.name}`}
                onMouseEnter={()=>onHighlight(node.id,edges.flatMap(edge=>{
                  const local=input?edge.to:edge.from
                  return edge.relationType==='data'&&local.nodeId===node.id&&local.portId===port.id?
                    [(input?edge.from:edge.to).nodeId]:[]
                }))}
                onMouseLeave={()=>onHighlight('',[])}
                aria-label={`${node.name||title(node)} ${input?'输入':'输出'} ${port.name}`}
                onClick={event=>{
                  if(!input&&event.detail===0)setSource(endpoint)
                  if(input&&source&&allowed(source,endpoint)){onConnect(source,endpoint);clearDrag()}
                }} onPointerDown={event=>{
                  if(input||event.button!==0)return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  drag.current={kind:'port',source:endpoint,pointer:event.pointerId,start:{x:event.clientX,y:event.clientY}}
                  setSource(endpoint)
                }}/>
            }))}
            <div className="workflow-graph-node-actions">
              <Button variant="outline" size="icon-sm" title="复制节点" aria-label={`复制 ${node.name||title(node)}`} onClick={()=>onCopy(node,point.level)}><Copy size={15}/></Button>
              <Button variant="outline" size="icon-sm" disabled={node.id===nodes[0]?.id} title="删除节点" aria-label={`删除 ${node.name||title(node)}`} onClick={()=>onDelete(node.id)}><Trash2 size={15}/></Button>
            </div>
            {selected===node.id&&<>
              <div className="workflow-graph-add-right">{addNodeMenu('在右侧添加节点',point.level,node.id)}</div>
              <div className="workflow-graph-add-below">{addNodeMenu('在下方添加输出节点',point.level+1,node.id,{outputOnly:true})}</div>
            </>}
          </div>
        })}
      </div>}
    </div>
  </div>
}

export function WorkflowDefinitionEditor({root,definition,boundCanvasId,canvasTarget,onSaved,onCancel,renderCreation}:{
  root:`/api/v1/${string}`;definition?:WorkflowDefinitionV2
  canvasTarget?:{id:string;revision:number}
  boundCanvasId?:string;onSaved:(value:WorkflowDefinitionV2 & {canvasId?:string})=>void;onCancel:()=>void
  renderCreation?:(slots:{cancel:ReactNode;graph:ReactNode;inspector:ReactNode})=>ReactNode
}){
  const manifests=useWorkflowRead<{manifests:NodeManifest[];models?:{text:string[];image:string[];vision:string[]}}>(`${root}/node-manifests`)
  const modelsFor=(type:string,hasImage=false)=>manifests.data?.models?.[type==='ai.image.generate@1'?'image':hasImage?'vision':'text']??[]
  const defaultsFor=(manifest:NodeManifest)=>{
    const parameters=initialParameters(manifest)
    const model=modelsFor(manifest.typeId)[0]
    if(model&&manifest.configSchema.properties.model)parameters.model=model
    return parameters
  }
  const [name,setName]=useState(definition?.name??'未命名 Workflow')
  const [nodes,setNodes]=useState<readonly Node[]>(definition?.nodes??[])
  const [edges,setEdges]=useState<WorkflowDefinitionV2['edges']>(definition?.edges??[])
  const readsImage=(node:Node)=>node.type==='ai.text.generate@1'&&edges.some(edge=>
    edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId==='image')
  const [highlighted,setHighlighted]=useState<readonly string[]>([])
  const nodeIndexes=new Map(nodes.map((node,index)=>[node.id,index]))
  const highlight=(id:string,peers:readonly string[])=>setHighlighted(id?[id,...peers]:[])
  const portConnections=(id:string,input:boolean,portId?:string)=>edges.flatMap(edge=>{
    const local=input?edge.to:edge.from
    const peer=input?edge.from:edge.to
    return edge.relationType==='data'&&local.nodeId===id&&(portId===undefined||local.portId===portId)&&
      nodeIndexes.has(peer.nodeId)?[{edgeId:edge.id,peer}]:[]
  })
  const [selected,setSelected]=useState('')
  const [levels,setLevels]=useState<ReadonlyMap<string,number>>(()=>new Map())
  const [swaps,setSwaps]=useState<GraphSnapshot['swaps']>([])
  const [historyCounts,setHistoryCounts]=useState({undo:0,redo:0})
  const undoStack=useRef<GraphSnapshot[]>([])
  const redoStack=useRef<GraphSnapshot[]>([])
  const currentGraph=useRef<GraphSnapshot|null>(null)
  const [variantSource,setVariantSource]=useState('')
  const [variantPrompt,setVariantPrompt]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [conflict,setConflict]=useState(false)
  const registry=manifests.data?.manifests??[]
  const unifiedImage=registry.find(item=>item.typeId==='ai.image.generate@1'&&item.executable&&
    item.inputs.some(port=>port.id==='reference'&&!port.required))
  const unifiedText=registry.find(item=>item.typeId==='ai.text.generate@1'&&item.executable&&
    item.inputs.some(port=>port.id==='image'))??registry.find(item=>item.typeId==='ai.text.generate@1'&&item.executable)
  const available=registry.filter(item=>canAddManifest(item)&&
    (!unifiedText||item.typeId!=='ai.text.generate@1'||item===unifiedText)&&
    (!unifiedImage||item.typeId!=='ai.image.generate@1'||item===unifiedImage)&&
    (item.availability==='available'||isInputManifest(item)&&['asset.text@1','asset.image@1'].includes(item.typeId)&&
      !registry.some(candidate=>candidate.typeId===item.typeId&&candidate.availability==='available')))
  const inputOptions=available.filter(isInputManifest)
  const addOptions=nodes.length?available:inputOptions
  const compatible=nodes.every(node=>registry.some(item=>keyFor(item)===nodeKey(node)))
  const changed=!definition||name.trim()!==definition.name||nodes!==definition.nodes||edges!==definition.edges
  const creating=!definition
  const visualEditor=Boolean(renderCreation&&!boundCanvasId)
  useLayoutEffect(()=>{
    if(!visualEditor)return
    const previous=currentGraph.current
    currentGraph.current={nodes,edges,levels,swaps}
    if(!previous?.nodes.length||(previous.nodes===nodes&&previous.edges===edges&&previous.levels===levels&&previous.swaps===swaps))return
    undoStack.current.push(previous)
    if(undoStack.current.length>80)undoStack.current.shift()
    redoStack.current=[]
    setHistoryCounts({undo:undoStack.current.length,redo:0})
  },[visualEditor,nodes,edges,levels,swaps])

  function replayGraph(redo:boolean){
    if(busy)return
    const source=redo?redoStack.current:undoStack.current
    const destination=redo?undoStack.current:redoStack.current
    const previous=currentGraph.current
    if(!previous)return
    const next=source.pop()
    if(!next)return
    destination.push(previous)
    currentGraph.current=next
    setNodes(next.nodes);setEdges(next.edges);setLevels(next.levels);setSwaps(next.swaps)
    setHistoryCounts({undo:undoStack.current.length,redo:redoStack.current.length})
  }
  const activeNode=nodes.find(node=>node.id===selected)??nodes[0]
  const initialInput=inputOptions.find(item=>item.typeId==='asset.text@1')
  useEffect(()=>{
    if(!creating||!initialInput)return
    setNodes(current=>current.length?current:[{
      id:crypto.randomUUID(),type:initialInput.typeId,nodeSchemaVersion:initialInput.nodeSchemaVersion,
      registryVersion:initialInput.registryVersion,inputs:initialInput.inputs,outputs:initialInput.outputs,
      parameters:initialParameters(initialInput),
    }])
  },[creating,initialInput])
  const nodeTitle=(node:Node)=>{
    const item=registry.find(manifest=>keyFor(manifest)===nodeKey(node))
    return item?manifestTitle(item):nodeLabels[node.type]??node.type
  }
  function insertNode(node:Node,level:number,after?:string){
    setNodes(current=>{
      const index=after?current.findIndex(item=>item.id===after)+1:current.length
      return [...current.slice(0,index),node,...current.slice(index)]
    })
    setLevels(current=>{
      const next=new Map(current)
      if(level<0){
        for(const existing of nodes)next.set(existing.id,(current.get(existing.id)??0)+1)
      }
      return next.set(node.id,Math.max(0,level))
    })
    setSelected(node.id)
  }

  function addNode(item:NodeManifest,level=0,after?:string){
    const parameters=defaultsFor(item)
    const id=crypto.randomUUID()
    insertNode({
      id,type:item.typeId,nodeSchemaVersion:item.nodeSchemaVersion,
      registryVersion:item.registryVersion,inputs:item.inputs,outputs:item.outputs,parameters,
    },level,after)
    const anchor=nodes.find(node=>node.id===after)
    if(!anchor)return
    const pair=(source:Pick<Node,'id'|'outputs'>,target:Pick<Node,'id'|'inputs'>)=>{
      for(const input of [...target.inputs].sort((a,b)=>Number(b.required)-Number(a.required))){
        if(!input.multiple&&edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===target.id&&edge.to.portId===input.id))continue
        const output=source.outputs.find(port=>port.dataType!=='any@1'&&port.dataType===input.dataType)
        if(output)return {from:{nodeId:source.id,portId:output.id},to:{nodeId:target.id,portId:input.id}}
      }
    }
    const added={id,inputs:item.inputs,outputs:item.outputs}
    const connection=pair(anchor,added)??pair(added,anchor)
    if(connection)connectGraph(connection.from,connection.to)
  }

  function deleteNode(id:string){
    if(visualEditor&&nodes[0]?.id===id)return
    setNodes(current=>current.filter(node=>node.id!==id))
    setEdges(current=>current.filter(edge=>edge.from.nodeId!==id&&edge.to.nodeId!==id))
    setSelected(current=>current===id?'':current)
  }

  function changeNodeType(node:Node,next:NodeManifest){
    if(nodeKey(node)===keyFor(next))return
    const incompatible=edges.filter(edge=>{
      const endpoint=edge.from.nodeId===node.id?edge.from:edge.to.nodeId===node.id?edge.to:null
      if(!endpoint?.portId)return false
      const output=edge.from.nodeId===node.id
      const previous=(output?node.outputs:node.inputs).find(port=>port.id===endpoint.portId)
      const port=(output?next.outputs:next.inputs).find(port=>port.id===endpoint.portId)
      return !port||port.dataType!==previous?.dataType||(!output&&!port.multiple&&
        edges.filter(link=>link.relationType==='data'&&link.to.nodeId===node.id&&link.to.portId===port.id).length>1)
    })
    if(incompatible.length&&!window.confirm(`更换节点类型将断开 ${incompatible.length} 条不兼容的连线，是否继续？`))return
    setEdges(current=>current.filter(edge=>!incompatible.some(link=>link.id===edge.id)))
    setNodes(current=>current.map(item=>item.id===node.id?{...item,type:next.typeId,
      nodeSchemaVersion:next.nodeSchemaVersion,registryVersion:next.registryVersion,
      inputs:next.inputs,outputs:next.outputs,parameters:defaultsFor(next)}:item))
  }

  const variantManifest=registry.find(item=>item.typeId==='ai.image.generate@1'&&item.nodeSchemaVersion===2&&item.executable)

  function addVariant(base:Node){
    const textManifest=registry.find(item=>item.typeId==='asset.text@1'&&item.nodeSchemaVersion===1&&item.executable)
    const model=base.parameters&&typeof base.parameters==='object'&&'model' in base.parameters?base.parameters.model:undefined
    if(!variantManifest||!textManifest||typeof model!=='string'||!model||!variantPrompt.trim())return
    const makeNode=(item:NodeManifest,parameters:Node['parameters']):Node=>({
      id:crypto.randomUUID(),type:item.typeId,nodeSchemaVersion:item.nodeSchemaVersion,
      registryVersion:item.registryVersion,inputs:item.inputs,outputs:item.outputs,parameters,
    })
    const prompt=makeNode(textManifest,{text:variantPrompt.trim()}),variant=makeNode(variantManifest,{model})
    setNodes([...nodes,prompt,variant])
    setEdges([...edges,
      {id:crypto.randomUUID(),relationType:'data',from:{nodeId:base.id,portId:'image'},to:{nodeId:variant.id,portId:'reference'}},
      {id:crypto.randomUUID(),relationType:'data',from:{nodeId:prompt.id,portId:'text'},to:{nodeId:variant.id,portId:'prompt'}},
    ])
    setVariantSource('')
    setVariantPrompt('')
  }

  function connectGraph(from:Endpoint,to:Endpoint){
    if(busy||createsCycle(edges,from.nodeId,to.nodeId))return
    setEdges(current=>[...current,{id:crypto.randomUUID(),relationType:'data',from,to}])
    setError('')
  }

  async function save(){
    if(busy||conflict||!compatible||!name.trim()||!nodes.length||!changed)return
    setBusy(true)
    setError('')
    try{
      const configuredNodes=nodes.map(node=>{
        const parameters=node.parameters as Record<string,string|number|boolean>
        const hasImage=readsImage(node)
        const options=modelsFor(node.type,hasImage)
        if(hasImage&&!options.length)throw new Error('接入图片的生成文本节点需要可用的视觉模型。')
        const model=options[0]
        return model&&(parameters?.model===''||hasImage&&!options.includes(String(parameters?.model)))?
          {...node,parameters:{...parameters,model}}:node
      })
      const input={schemaVersion:2,name:name.trim(),nodes:configuredNodes,edges,
        placeOnCanvas:canvasTarget?.id??boundCanvasId,...(canvasTarget?{expectedCanvasRevision:canvasTarget.revision}:{})}
      const path=`${root}/definitions` as const
      const result=definition
        ?await apiClient.patch<WorkflowDefinitionV2 & {canvasId?:string}>(`${path}/${encodeURIComponent(definition.id)}`,{...input,expectedRevision:definition.revision})
        :await apiClient.post<WorkflowDefinitionV2 & {canvasId?:string}>(path,input)
      onSaved(result)
    }catch(cause){
      if(cause instanceof ApiClientError&&cause.status===409){
        setConflict(true)
        setError('服务器已有更新。当前草稿仍保留。关闭编辑后重新读取最新版本。')
      }else setError(workflowReadError(cause))
    }finally{setBusy(false)}
  }

  const cancel=<Button variant="outline" disabled={busy} onClick={()=>{
        if((!name&&!nodes.length)||window.confirm('放弃未保存的 Workflow？'))onCancel()
      }}>取消</Button>
  const status=<>
    {error&&<p role="alert" className="server-error">{error}</p>}
    {manifests.loading&&<p role="status">正在读取节点目录…</p>}
    {manifests.error&&<p role="alert">{manifests.error} <Button variant="outline" onClick={manifests.retry}>重试</Button></p>}
  </>
  const nameField=!boundCanvasId&&<label>Workflow 名称<input className="workspace-field" autoFocus={creating} value={name} maxLength={160} onChange={event=>setName(event.target.value)}/></label>
  const addNodeMenu=(label:string,level:number,after?:string,{outputOnly=false,withLabel=false}={})=>{
    const anchor=nodes.find(node=>node.id===after)
    const anchorManifest=anchor&&registry.find(item=>keyFor(item)===nodeKey(anchor))
    const fromOutput=anchorManifest&&isOutputManifest(anchorManifest)
    const fromImage=anchor?.outputs.some(port=>port.dataType==='material.image@1')
    const menuOptions=fromImage?[...addOptions].sort((a,b)=>{
      const priority=(item:NodeManifest)=>item.inputs.some(port=>port.id==='reference'&&port.dataType==='material.image@1')?0:
        item.inputs.some(port=>port.dataType==='material.image@1')?1:2
      return priority(a)-priority(b)
    }):addOptions
    const groups=[
      {label:'输入',items:outputOnly?[]:menuOptions.filter(isInputManifest)},
      {label:'输出',items:menuOptions.filter(isOutputManifest)},
      {label:'其他',items:outputOnly?[]:menuOptions.filter(item=>!isInputManifest(item)&&!isOutputManifest(item))},
    ].filter(group=>group.items.length)
    return groups.length?<DropdownMenu.Root><DropdownMenu.Trigger asChild>
      <Button type="button" className={withLabel?undefined:'workflow-graph-plus'} variant="outline"
        size={withLabel?'sm':'icon-lg'} title={label} aria-label={label} disabled={busy}><Plus size={16}/>{withLabel&&label}</Button>
    </DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="select-content" sideOffset={6} collisionPadding={12}>
      {groups.map(group=><DropdownMenu.Group key={group.label} aria-label={group.label}>
        <DropdownMenu.Label className="workflow-node-menu-label">{group.label}</DropdownMenu.Label>
        {group.items.map(item=><DropdownMenu.Item className="select-item" key={keyFor(item)} onSelect={()=>addNode(item,fromOutput&&isInputManifest(item)?level-1:level,after)}>
          <span className="select-option-label"><NodeIcon type={item.typeId}/>{manifestTitle(item)}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>)}
    </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>:null
  }
  const graph=visualEditor&&<div className="workflow-create-graph">
      <DraftGraph nodes={nodes} edges={edges} selected={activeNode?.id??''} highlighted={highlighted} onHighlight={highlight} onSelect={setSelected} title={nodeTitle}
        levels={levels} onCopy={(node,level)=>insertNode({...node,id:crypto.randomUUID()},level,node.id)} onDelete={deleteNode}
        onConnect={connectGraph} onDisconnect={id=>setEdges(current=>current.filter(edge=>edge.id!==id))}
        swaps={swaps} onSwap={(from,to)=>setSwaps(current=>[...current,[from,to]])}
        canUndo={!busy&&historyCounts.undo>0} canRedo={!busy&&historyCounts.redo>0}
        onUndo={()=>replayGraph(false)} onRedo={()=>replayGraph(true)}
        addNodeMenu={addNodeMenu}/>
      </div>
  const inspector=<div className="d02-editor">
      {visualEditor&&!activeNode&&<p className="muted">选择一个节点以编辑。</p>}
      {nodes.map((node,index)=>{
        if(visualEditor&&node.id!==activeNode?.id)return <div className="workflow-node-summary-row" data-connected-highlight={highlighted.includes(node.id)} key={node.id}>
          <span className="workflow-node-number">{nodeNumber(index)}</span>
          <button type="button" className="workflow-node-summary" aria-expanded={false} onClick={()=>{highlight('',[]);setSelected(node.id)}}>
          <strong>{node.name||nodeTitle(node)}</strong>
          {([true,false] as const).map(input=>{
            const label=input?'输入':'输出'
            const peers=[...new Set(portConnections(node.id,input).map(({peer})=>peer.nodeId))]
            const numbers=peers.map(id=>nodeNumber(nodeIndexes.get(id)!)).join('、')
            return <span key={label} title={numbers?`${label} ${numbers}`:undefined}
              onMouseEnter={()=>highlight(node.id,peers)} onMouseLeave={()=>highlight('',[])}>{label} {numbers||'—'}</span>
          })}
          </button>
        </div>
        const config=registry.find(item=>keyFor(item)===nodeKey(node))
        const assetImage=config?.typeId==='asset.image@1'&&config.inputs.length===0
        const imageUpgrade=assetImage&&!config?.executable?available.find(item=>item.typeId==='asset.image@1'&&item.executable):undefined
        const parameters=(node.parameters??{}) as Record<string,string|number|boolean>
        const fixed=Boolean(boundCanvasId&&definition?.nodes.some(item=>item.id===node.id))
        const hasImage=readsImage(node)
        const modelOptions=modelsFor(node.type,hasImage)
        const selectedModel=typeof parameters.model==='string'?parameters.model:''
        const displayedModel=hasImage&&!modelOptions.includes(selectedModel)?modelOptions[0]??'':selectedModel||modelOptions[0]||''
        const promptEdges=edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId==='prompt')
        const promptEdge=promptEdges[0]
        const promptNode=nodes.find(item=>item.id===promptEdge?.from.nodeId)
        const promptParams=promptNode?.parameters as Record<string,unknown>|undefined
        const prompt=promptParams?.text
        const promptSources=promptEdges.map(edge=>{
          const source=nodes.find(item=>item.id===edge.from.nodeId)
          const text=(source?.parameters as {text?:unknown}|null)?.text
          return {edge,source,text:source?.type==='asset.text@1'&&typeof text==='string'?text:undefined}
        })
        const resolutionManifest=registry.find(item=>item.executable&&item.typeId===node.type&&
          item.nodeSchemaVersion===node.nodeSchemaVersion&&item.configSchema.properties.size&&
          item.inputs.length===node.inputs.length&&item.inputs.every(port=>node.inputs.some(input=>input.id===port.id)))
        function updateResolution(size:WorkflowImageSize){
          if(!resolutionManifest)return
          setNodes(current=>current.map(item=>item.id===node.id?{...item,
            registryVersion:resolutionManifest.registryVersion,inputs:resolutionManifest.inputs,outputs:resolutionManifest.outputs,
            parameters:{...parameters,size},
          }:item))
        }
        function updatePrompt(sourceId:string,text:string){
          setNodes(current=>current.map(item=>item.id===sourceId?
            {...item,parameters:{...item.parameters as Record<string,string|number|boolean>,text}}:item))
        }
        const canAdd=Boolean((!visualEditor||canvasTarget)&&variantManifest&&config?.executable&&node.type==='ai.image.generate@1'&&parameters.model)
        if(fixed&&node.type!=='ai.image.generate@1')return null
        function setParam(key:string,value:string|number|boolean|undefined){
          const next={...parameters}
          if(value===undefined)delete next[key]
          else next[key]=value
          setNodes(current=>current.map(item=>item.id===node.id?{...item,parameters:next}:item))
        }
        return <section className={visualEditor?'workflow-node-inspector':'d02-node'} key={node.id} data-connected-highlight={highlighted.includes(node.id)} aria-label={`节点 ${index+1}`}>
          <div className="d02-heading"><strong>{visualEditor?<><span className="workflow-node-number">{nodeNumber(index)}</span><NodeIcon type={node.type}/>{node.name||nodeTitle(node)}</>:<>{index+1}. {nodeTitle(node)}</>}{config?.executable?'':' · 不可执行'}</strong>
            <div className="workflow-node-header-actions">{visualEditor&&<Button variant="outline" size="icon-sm" aria-label="复制节点" onClick={()=>{
              insertNode({...node,id:crypto.randomUUID()},levels.get(node.id)??0,node.id)
            }}><Copy size={16}/></Button>}
            {canAdd&&<Button type="button" size="sm" variant="outline" aria-expanded={variantSource===node.id} onClick={()=>{
              setVariantSource(variantSource===node.id?'':node.id)
              setVariantPrompt('')
            }}>添加变体</Button>}
            {!fixed&&<Button size={visualEditor?'icon-sm':'sm'} variant="outline" disabled={visualEditor&&index===0} aria-label={`删除节点 ${index+1}`} onClick={()=>{
              deleteNode(node.id)
            }}>{visualEditor?<Trash2 size={16}/>: '删除节点'}</Button>}</div></div>
          {variantSource===node.id&&<div className="d02-section d02-variant">
            <label>变体提示词<textarea autoFocus value={variantPrompt} onChange={event=>setVariantPrompt(event.target.value)}/></label>
            <Button type="button" disabled={!variantPrompt.trim()} onClick={()=>addVariant(node)}>添加图生图</Button>
          </div>}
          <div className={visualEditor?'workflow-node-fields':undefined}>
          {visualEditor&&<label className="workflow-inspector-field"><span>节点名称</span><input className="workspace-field" maxLength={160} placeholder={nodeTitle(node)} value={node.name??''}
            onChange={event=>{const name=event.target.value;setNodes(current=>current.map(item=>item.id===node.id?{...item,name}:item))}}/></label>}
          {visualEditor&&<><div className="workflow-inspector-field"><span>节点类型</span>
            <Select label="节点类型" appearance="workspace" value={nodeKey(node)} disabled={busy}
              options={(index===0?inputOptions:available).map(item=>({value:keyFor(item),label:manifestTitle(item),icon:<NodeIcon type={item.typeId}/>}))}
              onValueChange={value=>{const next=(index===0?inputOptions:available).find(item=>keyFor(item)===value);if(next)changeNodeType(node,next)}}/>
          </div>
            {([['输入端口',node.inputs],['输出端口',node.outputs]] as const).map(([label,ports])=>
              <section className="workflow-inspector-field" key={label} aria-label={label}>
                <span>{label}</span>
                <div className="workflow-inspector-ports">
                {ports.length?ports.map((port,index)=>{
                  const input=label==='输入端口'
                  const connected=portConnections(node.id,input,port.id)
                  return <div className="workflow-inspector-port workspace-field-display" key={port.id}
                    onMouseEnter={()=>highlight(node.id,connected.map(({peer})=>peer.nodeId))}
                    onMouseLeave={()=>highlight('',[])}>
                  <span className="workflow-node-number">{index+1}</span><strong>{port.name}</strong><small>{portLabels[port.dataType]??port.dataType}{port.required?' · 必填':''}</small>
                  {connected.map(({edgeId,peer})=>{
                    const peerIndex=nodeIndexes.get(peer.nodeId)!
                    const peerNode=nodes[peerIndex]!
                    return <small className="workflow-inspector-port-link" key={edgeId}
                      onMouseEnter={()=>highlight(node.id,[peer.nodeId])}
                      onMouseLeave={()=>highlight(node.id,connected.map(({peer})=>peer.nodeId))}>
                      {input?'来自':'连接到'} <span className="workflow-node-number">{nodeNumber(peerIndex)}</span> {peerNode.name||nodeTitle(peerNode)} · {peer.portId}
                    </small>
                  })}
                </div>}):<span className="workflow-inspector-port-empty workspace-field-display">—</span>}
                </div>
              </section>)}
          </>}
          {!fixed&&imageUpgrade&&<Button size="sm" variant="outline" onClick={()=>setNodes(current=>current.map(item=>item.id===node.id?
            {...item,nodeSchemaVersion:imageUpgrade.nodeSchemaVersion,registryVersion:imageUpgrade.registryVersion}:item))}>启用图片输入执行</Button>}
          </div>
          <div className="workflow-node-prompt-fields">
          {!fixed&&assetImage&&<AssetImageFields root={root} parameters={parameters} disabled={busy}
            onChange={next=>setNodes(current=>current.map(item=>item.id===node.id?{...item,parameters:next}:item))}/>}
            {!fixed&&promptEdges.length>1&&<div className="d02-editor">
              <span>提示词</span>
              {promptSources.map(({edge,source,text})=>{
                const title=source?.name||(source?nodeTitle(source):edge.from.nodeId)
                const fieldId=`workflow-prompt-${edge.id}`
                return <div className="d02-editor" key={edge.id}>
                  <label htmlFor={text!==undefined?fieldId:undefined}>{title}</label>
                  {text!==undefined&&<textarea id={fieldId} className="workspace-field" rows={2} value={text}
                    onChange={event=>updatePrompt(edge.from.nodeId,event.target.value)}/>}
                </div>
              })}
            </div>}
            {visualEditor&&promptEdges.length<=1&&node.type.startsWith('ai.')&&node.inputs.some(port=>port.id==='prompt')&&
              <label className="workflow-inspector-field workflow-inspector-prompt"><span>提示词</span>
                {promptNode&&typeof prompt==='string'?<textarea className="workspace-field" rows={5} value={prompt} onChange={event=>updatePrompt(promptNode.id,event.target.value)}/>:<span className="workflow-inspector-port-empty workspace-field-display">{promptNode?'提示词由上游节点生成。':
                  node.type==='ai.image.generate@1'&&node.inputs.some(port=>port.id==='prompt'&&!port.required)?
                    '可以只接参考图。想指定怎么改，就再接一条文本。':hasImage?'只接图片时，默认提取生图提示词。想指定读图任务，就再接一条文本。':'接入文本后，这里会显示提示词或来源。'}</span>}
                {promptNode&&typeof prompt==='string'&&<small>来源：{promptNode.name||nodeTitle(promptNode)}</small>}
              </label>}
          {!fixed&&!assetImage&&Object.entries(config?.configSchema.properties??{}).filter(([key])=>key!=='size').map(([key,rule])=>key==='model'?
            <div className={resolutionManifest?'workflow-model-resolution':undefined} key={key}>
              <div className="workflow-inspector-field"><span>模型</span>
              <Select label="模型" appearance="workspace"
                value={displayedModel}
                placeholder={hasImage?'暂无可用视觉模型':'暂无可用模型'} disabled={busy||!modelOptions.length}
                options={[...new Set([...modelOptions,...(!hasImage&&selectedModel?[selectedModel]:[])])]
                  .map(model=>({value:model,label:model,disabled:!modelOptions.includes(model)}))}
                onValueChange={value=>setParam('model',value)}/>
              </div>
              {resolutionManifest&&<div className="workflow-inspector-field"><span>分辨率</span>
                <Select label="分辨率" appearance="workspace" value={String(parameters.size??workflowImageSizes[0])} disabled={busy}
                  options={workflowImageSizes.map((size,index)=>({value:size,label:`${['标准','2K','4K'][index]} · ${size.replace('x',' × ')}`}))}
                  onValueChange={value=>updateResolution(value as WorkflowImageSize)}/>
              </div>}
            </div>:<label key={key}
            className={visualEditor&&['text','instruction'].includes(key)?'workflow-inspector-field workflow-inspector-prompt':undefined}>
            <span>{({text:visualEditor?'提示词':'文本 / 提示词',instruction:'提取要求',assetId:'图片资产 ID',versionId:'图片版本 ID'} as Record<string,string>)[key]??key}{rule.required?' *':''}</span>
            {rule.type==='boolean'?<select value={typeof parameters[key]==='boolean'?String(parameters[key]):''} onChange={event=>setParam(key,event.target.value?event.target.value==='true':undefined)}>
              {!rule.required&&<option value="">未设置</option>}<option value="true">是</option><option value="false">否</option></select>:
              key==='text'||key==='instruction'?<textarea className={visualEditor?'workspace-field workflow-prompt-textarea':undefined} rows={4}
                placeholder={key==='instruction'?'默认提取可复用的生图提示词':undefined}
                value={String(parameters[key]??'')} onChange={event=>setParam(key,event.target.value)}/>:
              <input className={visualEditor?'workspace-field':undefined} type={rule.type==='number'?'number':'text'} step="any" value={String(parameters[key]??'')} onChange={event=>
                setParam(key,event.target.value===''&&!rule.required?undefined:rule.type==='number'?event.target.valueAsNumber:event.target.value)}/>}
          </label>)}
          </div>
        </section>
      })}
      {visualEditor&&addNodeMenu('添加节点',0,undefined,{withLabel:true})}
      </div>
  const saveButton=<Button variant={visualEditor?'brand':'default'}
    disabled={busy||!changed||conflict||!compatible||!name.trim()||!nodes.length} onClick={()=>void save()}>
    {busy?'正在保存…':creating?'保存为 Workflow':boundCanvasId?'保存到画布':'保存 Workflow'}
  </Button>
  if(visualEditor&&renderCreation)return renderCreation({
    cancel,
    graph:<fieldset disabled={busy} className="d02-editor workflow-create-content">
      <div className="workflow-create-save">{nameField}{saveButton}</div>
      {graph}
      {(error||manifests.loading||manifests.error)&&<div className="workflow-create-footer">
        {status}
      </div>}
    </fieldset>,
    inspector:<fieldset disabled={busy} className="d02-editor workflow-create-inspector">
      <h3>节点编辑</h3>{inspector}
    </fieldset>,
  })
  return <section className="d02-section" aria-label="Definition 编辑器">
    <h3>{boundCanvasId?'添加图片变体':`编辑 Definition v${definition?.revision}`}</h3>
    {status}
    <fieldset disabled={busy} className="d02-editor">{nameField}{inspector}
      <div className="d02-actions">{saveButton}<Button variant="ghost" onClick={onCancel}>关闭编辑</Button></div>
    </fieldset>
  </section>
}
