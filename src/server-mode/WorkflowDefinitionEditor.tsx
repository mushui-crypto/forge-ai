import {useUndoToast} from '@/components/ui/undo-toast'
import {useModalDepth, modalMenuStyle} from '@/components/ui/modal'
import {isWorkflowImageSize,workflowImageSizes,type WorkflowImageSize} from '@/infrastructure/repository/workflow-image-sizes'
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type ReactNode} from 'react'
import {Copy,Maximize,Minus,Plus,Redo2,Trash2,Undo2} from 'lucide-react'
import {DropdownMenu} from 'radix-ui'
import {Select} from '@/components/ui/select'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {DangerConfirmation,type DangerAction} from '@/components/ui/danger-confirmation'
import type {WorkflowDefinitionV2,WorkflowImageInput,WorkflowOutputDeclaration} from '@/infrastructure/repository/domain'
import {WORKFLOW_OUTPUT_NAME_MAX_LENGTH} from '@/infrastructure/repository/workflow-graph'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import type {CanvasOutput} from '@/services/workflow/canvas-output'
import {nextWorkflowNodeName,workflowNodeRole,workflowNodeTitle} from '@/presentation/workflow-node-titles'
import {layoutWorkflowGraph,NodeIcon,nodeNumber} from './workflow-editor-graph'
import {imageResolutionManifest,isManagedOutputVersion,managedOutputManifest} from './workflow-editor-manifests'
import {WorkflowInputFields} from './WorkflowInputFields'
import {WorkflowPortOutputSettings} from './WorkflowPortOutputSettings'
import {incompatibleInputConnections,inputSourceMode,switchInputOutput,switchInputSource,workflowInputMode,
  workflowInputValues,type WorkflowDraftNode,type WorkflowInputMode} from './workflow-input-draft'
import {useWorkflowRead,workflowReadError} from './workflow-read'
import {useMaterialResource} from '@/app/service-access/material-preview'
import {workflowConnectionIssue,workflowCreatesCycle} from './workflow-editor-connections'

const manifestKey=(type:string,schema:number,registry:string)=>`${type} · ${schema} · ${registry}`
type Node=WorkflowDraftNode
type GraphSnapshot={
  nodes:readonly Node[]
  edges:WorkflowDefinitionV2['edges']
  workflowOutputs:readonly WorkflowOutputDeclaration[]
  levels:ReadonlyMap<string,number>
  swaps:readonly [string,string][]
}
type Endpoint={nodeId:string;portId:string}
const sameEndpoint=(a:Endpoint,b:Endpoint)=>a.nodeId===b.nodeId&&a.portId===b.portId
const noWorkflowOutputs:readonly WorkflowOutputDeclaration[]=[]
type Point={x:number;y:number}
type GraphDrag={pointer:number;start:Point}&({kind:'node';id:string}|{kind:'port';source:Endpoint})
const nodeKey=(node:Node)=>manifestKey(node.type,node.nodeSchemaVersion,node.registryVersion)
const keyFor=(item:NodeManifest)=>manifestKey(item.typeId,item.nodeSchemaVersion,item.registryVersion)
const nodeLabels:Record<string,string>={'asset.text@1':'文本输入','asset.image@1':'图片输入',
  'ai.text.generate@1':'Output · 文本','ai.image.generate@1':'Output · 图片','ai.image.describe@1':'Output · 文本','output.canvas@1':'画布输出'}
const portLabels:Record<string,string>={'text@1':'文本','material.image@1':'图片','json@1':'JSON','boolean@1':'布尔值'}
const peerPortLabels:Record<string,string>={prompt:'提示词',reference:'参考图',text:'文本',image:'图片'}
const isInputManifest=(item:NodeManifest)=>item.category==='asset'&&item.inputs.length===0
const isGenerationManifest=(item:NodeManifest)=>item.category==='ai'
const isLegacyOutput=(node:Node)=>node.type.startsWith('output.')
const manifestTitle=(item:NodeManifest)=>nodeLabels[item.typeId]??item.title
const inputManifestMode=(item:NodeManifest)=>inputSourceMode({type:item.typeId,inputs:item.inputs})
const canAddManifest=(item:NodeManifest)=>item.category!=='output'&&!item.typeId.startsWith('output.')&&item.typeId!=='ai.image.describe@1'&&
  !isManagedOutputVersion(item.registryVersion)&&item.configSchema.properties.canvasId===undefined&&
  (item.registryVersion!=='forge-workflow-d2-tokenbox-reference-v1'||item.typeId==='ai.image.generate@1')
type AssetChoicePage={items:{id:string;name:string}[];nextCursor:string|null}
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
  const [assetChoices,setAssetChoices]=useState<{id:string;name:string}[]>([])
  const [assetNextCursor,setAssetNextCursor]=useState<string|null>(null)
  const [assetsLoading,setAssetsLoading]=useState(true)
  const [loadingMoreAssets,setLoadingMoreAssets]=useState(false)
  const [assetsError,setAssetsError]=useState('')
  const [assetListRevision,setAssetListRevision]=useState(0)
  const [resolvedAsset,setResolvedAsset]=useState<{id:string;name:string}|null>(null)
  useEffect(()=>{
    const controller=new AbortController();setAssetsLoading(true);setAssetsError('');setAssetChoices([]);setAssetNextCursor(null)
    void apiClient.get<AssetChoicePage>(`${project}/assets?limit=50`,controller.signal).then(page=>{
      if(!controller.signal.aborted){setAssetChoices(page.items);setAssetNextCursor(page.nextCursor)}
    }).catch(reason=>{if(!controller.signal.aborted)setAssetsError(workflowReadError(reason))})
      .finally(()=>{if(!controller.signal.aborted)setAssetsLoading(false)})
    return()=>controller.abort()
  },[project,assetListRevision])
  const loadMoreAssets=async()=>{
    if(!assetNextCursor||loadingMoreAssets)return
    const controller=new AbortController();setLoadingMoreAssets(true)
    try{
      const page=await apiClient.get<AssetChoicePage>(`${project}/assets?limit=50&cursor=${encodeURIComponent(assetNextCursor)}`,controller.signal)
      setAssetChoices(current=>[...current,...page.items]);setAssetNextCursor(page.nextCursor)
    }catch(reason){if(!controller.signal.aborted)setAssetsError(workflowReadError(reason))}
    finally{if(!controller.signal.aborted)setLoadingMoreAssets(false)}
  }
  const assetName=assetChoices.find(item=>item.id===assetId)?.name??(resolvedAsset?.id===assetId?resolvedAsset.name:undefined)
  useEffect(()=>{
    if(!assetId||assetChoices.some(item=>item.id===assetId)||assetsLoading){setResolvedAsset(null);return}
    const controller=new AbortController()
    void apiClient.get<{asset:{id:string;name:string}}>(`${project}/assets/${encodeURIComponent(assetId)}`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setResolvedAsset(value.asset)})
      .catch(()=>{if(!controller.signal.aborted)setResolvedAsset(null)})
    return()=>controller.abort()
  },[project,assetId,assetChoices,assetsLoading])
  const versions=useWorkflowRead<{versions:{id:string;versionNumber:number;material:{id:string;mediaType:string|null;mock:boolean}}[]}>(
    assetId?`${project}/assets/${encodeURIComponent(assetId)}/versions`:null)
  const images=versions.data?.versions.filter(item=>!item.material.mock&&
    ['image/png','image/jpeg','image/webp'].includes(item.material.mediaType??''))??[]
  const selected=images.find(item=>item.id===versionId)
  const projectId=decodeURIComponent(project.split('/')[4]??'')
  const preview=useMaterialResource(projectId,selected?.material.id,'preview',Boolean(selected))
  const fallback=useMaterialResource(projectId,selected?.material.id,'original',Boolean(selected)&&(preview.status!==undefined&&preview.status!=='ready'||Boolean(preview.error)))
  const [failedUrl,setFailedUrl]=useState<string>()
  const url=preview.status==='ready'?preview.url:fallback.url
  const previewFailed=Boolean(fallback.error||(url&&failedUrl===url))
  const assetOptions=resolvedAsset&&resolvedAsset.id===assetId&&!assetChoices.some(item=>item.id===assetId)?[resolvedAsset,...assetChoices]:assetChoices
  return <div className="workflow-image-input">
    <div className="workflow-image-input-selectors">
      <div className="workflow-inspector-field"><span>图片资产</span>
        <Select label="图片资产" appearance="workspace" placeholder="选择图片资产" value={assetId}
          options={assetOptions.map(asset=>({value:asset.id,label:asset.name}))}
          disabled={disabled||assetsLoading} onValueChange={id=>onChange({assetId:id,versionId:''})}/>
      </div>
      {assetNextCursor&&<Button type="button" size="sm" variant="outline" disabled={loadingMoreAssets} onClick={()=>void loadMoreAssets()}>{loadingMoreAssets?'正在加载…':'加载更多资产'}</Button>}
      <div className="workflow-inspector-field"><span>图片版本</span>
        <Select label="图片版本" appearance="workspace" placeholder="选择固定版本" value={versionId}
          options={images.map(item=>({value:item.id,label:`v${item.versionNumber}`}))}
          disabled={disabled||!images.length||versions.loading} onValueChange={id=>onChange({assetId,versionId:id})}/>
      </div>
    </div>
    {assetsError&&<p role="alert">{assetsError} <Button size="sm" onClick={()=>setAssetListRevision(value=>value+1)}>重试</Button></p>}
    {versions.error&&<p role="alert">{versions.error} <Button size="sm" onClick={versions.retry}>重试</Button></p>}
    <div className="workflow-image-preview" aria-label="图片预览" aria-busy={versions.loading||preview.loading||fallback.loading}>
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
function DraftGraph({nodes,edges,workflowOutputs,selected,highlighted,onHighlight,onSelect,title,renderInput,incompatibleEdges,uploads,addNodeMenu,levels,onCopy,onDelete,onConnect,onDisconnect,
  swaps,onSwap,canUndo,canRedo,onUndo,onRedo}:{
  nodes:readonly Node[];edges:WorkflowDefinitionV2['edges'];selected:string
  workflowOutputs:readonly WorkflowOutputDeclaration[]
  highlighted:readonly string[];onHighlight:(id:string,peers:readonly string[])=>void
  onSelect:(id:string)=>void;title:(node:Node)=>string
  renderInput:(node:Node,mode:WorkflowInputMode)=>ReactNode
  incompatibleEdges:ReadonlySet<string>;uploads:ReadonlySet<string>
  addNodeMenu:(label:string,level:number,after?:string,options?:{generationOnly?:boolean;withLabel?:boolean})=>ReactNode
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
  const [connectionFeedback,setConnectionFeedback]=useState('')
  const {width,height,positions,sizes,portPoint,routes}=layoutWorkflowGraph(nodes,edges,levels,swaps,true)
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
    return !workflowConnectionIssue(nodes,edges,from,to)
  }
  function connect(from:Endpoint,to:Endpoint){
    const issue=workflowConnectionIssue(nodes,edges,from,to)
    setConnectionFeedback(issue)
    if(issue){setSource(from);return}
    onConnect(from,to)
    clearDrag()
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
  const fromRight=source&&sizes.get(source.nodeId)?.rightOutput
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
      {edgeSelected&&edges.some(edge=>edge.id===edgeSelected)&&<Button variant="outline" size="icon-sm" className="danger-trigger" aria-label="删除选中连线"
        onClick={()=>{onDisconnect(edgeSelected);setEdgeSelected('')}}><Trash2/></Button>}
    </div>
    {connectionFeedback&&<p className="workflow-input-issue" role="status">{connectionFeedback}</p>}
    <div ref={board} className="workflow-create-board" aria-label="流程图节点" onKeyDown={event=>{
      if(event.key==='Escape'){clearDrag();setConnectionFeedback('')}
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
      }else if(node&&port){
        connect(current.source,{nodeId:node,portId:port})
      }else if(!moved)setSource(current.source)
    }} onPointerCancel={clearDrag} onLostPointerCapture={()=>{if(drag.current)clearDrag()}}>
    {!nodes.length&&<div className="workflow-graph-empty">{addNodeMenu('添加第一个节点',0)}</div>}
    {nodes.length>0&&
      <div ref={surface} className="workflow-graph-surface" style={{width,height,zoom}}>
        <svg aria-label="节点连线" width={width} height={height}>
          {routes.map(({edge,path:line})=><g key={edge.id} data-selected={edge.id===edgeSelected}>
              <path className="workflow-graph-connection" data-relation={edge.relationType} data-incompatible={incompatibleEdges.has(edge.id)||undefined} d={line}/>
              <path className="workflow-edge-hit" d={line} role="button" tabIndex={0}
                aria-label={`选择连线 ${edge.from.portId??'依赖'} 到 ${edge.to.portId??'依赖'}${incompatibleEdges.has(edge.id)?'，类型不匹配':''}`}
                aria-pressed={edge.id===edgeSelected} onClick={()=>setEdgeSelected(edge.id)} onKeyDown={event=>{
                  if(event.key==='Enter'||event.key===' '){event.preventDefault();setEdgeSelected(edge.id)}
                  if(event.key==='Delete'){event.preventDefault();onDisconnect(edge.id)}
                }}/>
            </g>)}
          {cursor&&start&&<path className="workflow-graph-wire" d={fromRight?
            `M ${start.x} ${start.y} C ${start.x+40} ${start.y}, ${cursor.x} ${cursor.y-32}, ${cursor.x} ${cursor.y}`:
            `M ${start.x} ${start.y} C ${start.x} ${(start.y+cursor.y)/2}, ${cursor.x} ${(start.y+cursor.y)/2}, ${cursor.x} ${cursor.y}`}/>}
        </svg>
        {nodes.map((node,index)=>{
          const point=positions.get(node.id)!
          const size=sizes.get(node.id)!
          const kind=node.type.split('.')[0]
          const mode=workflowInputMode(node)
          const handle=<button type="button" className={mode?'workflow-input-title':'workflow-graph-node'} data-kind={kind} aria-pressed={selected===node.id}
              onMouseEnter={()=>onHighlight(node.id,edges.flatMap(edge=>edge.relationType!=='data'?[]:
                edge.from.nodeId===node.id?[edge.to.nodeId]:edge.to.nodeId===node.id?[edge.from.nodeId]:[]))}
              onMouseLeave={()=>onHighlight('',[])}
              onClick={()=>onSelect(node.id)} onPointerDown={event=>{
                if(event.button!==0)return
                event.currentTarget.setPointerCapture(event.pointerId)
                drag.current={kind:'node',id:node.id,pointer:event.pointerId,start:{x:event.clientX,y:event.clientY}}
              }}>
              <span className="workflow-node-icon"><NodeIcon type={mode?'input':node.type}/></span>
              <strong title={title(node)}>{title(node)}</strong>
            </button>
          return <div key={node.id} className="workflow-graph-node-wrap" data-graph-node={node.id}
            data-input-card={mode||undefined} data-swap-target={target===node.id} data-connected-highlight={highlighted.includes(node.id)}
            style={{left:point.x,top:point.y,width:size.width,height:size.height}}>
            <span className="workflow-node-number workflow-graph-node-number">{nodeNumber(index)}</span>
            {mode?<div className="workflow-graph-node workflow-input-node" data-selected={selected===node.id} onFocus={()=>onSelect(node.id)}>
              {handle}{renderInput(node,mode)}
            </div>:handle}
            {(['inputs','outputs'] as const).flatMap(direction=>node[direction].map(port=>{
              const endpoint={nodeId:node.id,portId:port.id},input=direction==='inputs'
              const location=portPoint(endpoint,direction)!
              const previewName=node.previewInputMode==='video'?'Video':node.previewInputMode==='file'?'File':undefined
              const name=input?port.name:previewName??port.name
              const declaration=!input&&!node.previewInputMode?workflowOutputs.find(output=>sameEndpoint(output,endpoint)):undefined
              const mark=declaration?` · 流程结果${declaration.name.trim()?` · ${declaration.name.trim()}`:''}`:''
              const issue=input&&source?workflowConnectionIssue(nodes,edges,source,endpoint):''
              return <button key={direction+port.id} type="button" className="workflow-graph-port" data-direction={direction}
                data-input-port={input?port.id:undefined} data-compatible={input&&source?allowed(source,endpoint):undefined}
                data-workflow-output={declaration?true:undefined}
                style={{left:location.x-point.x+size.width/2,top:location.y-point.y}}
                aria-disabled={!input&&node.previewInputMode?true:undefined}
                title={`${input?'输入':'输出'} · ${name}${!input&&previewName?'（暂不可连接）':''}${mark}${issue?` · ${issue}`:''}`}
                onMouseEnter={()=>onHighlight(node.id,edges.flatMap(edge=>{
                  const local=input?edge.to:edge.from
                  return edge.relationType==='data'&&local.nodeId===node.id&&local.portId===port.id?
                    [(input?edge.from:edge.to).nodeId]:[]
                }))}
                onMouseLeave={()=>onHighlight('',[])}
                aria-label={`${title(node)} ${input?'输入':'输出'} ${name}${mark}${issue?` · ${issue}`:''}`}
                onClick={event=>{
                  if(!input&&node.previewInputMode)return
                  if(!input&&event.detail===0){setSource(endpoint);setConnectionFeedback('')}
                  if(input&&source)connect(source,endpoint)
                }} onPointerDown={event=>{
                  if(input||node.previewInputMode||event.button!==0)return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  drag.current={kind:'port',source:endpoint,pointer:event.pointerId,start:{x:event.clientX,y:event.clientY}}
                  setSource(endpoint)
                  setConnectionFeedback('')
                }}/>
            }))}
            <div className="workflow-graph-node-actions">
              {!isLegacyOutput(node)&&<Button variant="outline" size="icon-sm" title="复制节点" aria-label={`复制 ${title(node)}`} onClick={()=>onCopy(node,point.level)}><Copy size={15}/></Button>}
              <Button variant="outline" size="icon-sm" disabled={node.id===nodes[0]?.id||uploads.has(node.id)} className="danger-trigger" title="删除节点" aria-label={`删除 ${title(node)}`} onClick={()=>onDelete(node.id)}><Trash2 size={15}/></Button>
            </div>
            {selected===node.id&&<>
              <div className="workflow-graph-add-right">{addNodeMenu('在右侧添加节点',point.level,node.id)}</div>
              <div className="workflow-graph-add-below">{addNodeMenu('在下方添加 Output',point.level+1,node.id,{generationOnly:true})}</div>
            </>}
          </div>
        })}
      </div>}
    </div>
  </div>
}

export function WorkflowDefinitionEditor({root,definition,boundCanvasId,canvasTarget,onSaved,onCancel,discardFallbackFocus,renderCreation}:{
  root:`/api/v1/${string}`;definition?:WorkflowDefinitionV2
  canvasTarget?:{id:string;revision:number}
  boundCanvasId?:string;onSaved:(value:WorkflowDefinitionV2 & {canvasId?:string})=>void;onCancel:()=>void
  discardFallbackFocus?:()=>HTMLElement|null
  renderCreation?:(slots:{cancel:ReactNode;requestCancel:(opener:HTMLElement)=>void;graph:ReactNode;inspector:ReactNode})=>ReactNode
}){
  const depth = useModalDepth()
  const manifests=useWorkflowRead<{manifests:NodeManifest[];models?:{text:string[];image:string[];vision:string[]}}>(`${root}/node-manifests`)
  const canvasPath=canvasTarget
    ?`${root.slice(0,-'/workflows'.length)}/canvases/${encodeURIComponent(canvasTarget.id)}` as `/api/v1/${string}`
    :null
  const canvasOutputs=useWorkflowRead<{items:CanvasOutput[]}>(canvasPath&&definition?.nodes.some(node=>isManagedOutputVersion(node.registryVersion))
    ?`${canvasPath}/workflow-outputs`:null)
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
  const savedOutputs=definition?.workflowOutputs??noWorkflowOutputs
  const [workflowOutputs,setWorkflowOutputs]=useState(savedOutputs)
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
  const graphToken=useMemo(()=>({nodes,edges,workflowOutputs,levels,swaps}),[nodes,edges,workflowOutputs,levels,swaps])
  const undoToast=useUndoToast(definition?.id,graphToken)
  const pendingDeleteToast=useRef(false)
  const [historyCounts,setHistoryCounts]=useState({undo:0,redo:0})
  const undoStack=useRef<GraphSnapshot[]>([])
  const redoStack=useRef<GraphSnapshot[]>([])
  const currentGraph=useRef<GraphSnapshot|null>(null)
  const [variantSource,setVariantSource]=useState('')
  const [variantPrompt,setVariantPrompt]=useState('')
  const [busy,setBusy]=useState(false)
  const [uploads,setUploads]=useState<ReadonlySet<string>>(()=>new Set())
  const [error,setError]=useState('')
  const [conflict,setConflict]=useState(false)
  const [confirmation,setConfirmation]=useState<(DangerAction & {discardChanges?:true})|null>(null)
  const registry=manifests.data?.manifests??[]
  const unifiedImage=registry.find(item=>item.typeId==='ai.image.generate@1'&&!isManagedOutputVersion(item.registryVersion)&&item.executable&&
    item.inputs.some(port=>port.id==='reference'&&!port.required))
  const ordinaryText=registry.filter(item=>item.typeId==='ai.text.generate@1'&&!isManagedOutputVersion(item.registryVersion)&&item.executable)
  const unifiedText=ordinaryText.find(item=>item.inputs.some(port=>port.id==='image'))??ordinaryText[0]
  const managedOutputEditor=!boundCanvasId&&!definition?.nodes.some(node=>node.type==='output.canvas@1')
  const available=registry.filter(item=>canAddManifest(item)&&
    (!unifiedText||item.typeId!=='ai.text.generate@1'||item===unifiedText)&&
    (!unifiedImage||item.typeId!=='ai.image.generate@1'||item===unifiedImage)&&
    (item.availability==='available'||isInputManifest(item)&&['asset.text@1','asset.image@1'].includes(item.typeId)&&
      !registry.some(candidate=>candidate.typeId===item.typeId&&candidate.availability==='available')))
    .map(item=>managedOutputEditor&&['ai.text.generate@1','ai.image.generate@1'].includes(item.typeId)?
      managedOutputManifest(registry,item.typeId==='ai.text.generate@1'?'text':'image')??item:item)
  const inputOptions=available.filter(isInputManifest)
  const initialInput=inputOptions.find(item=>inputManifestMode(item)==='text')
  const imageInput=inputOptions.find(item=>inputManifestMode(item)==='image')
  const editorOptions=available.filter(item=>!inputManifestMode(item)||item===initialInput)
  const addOptions=nodes.length?editorOptions:editorOptions.filter(isInputManifest)
  const compatible=nodes.every(node=>registry.some(item=>keyFor(item)===nodeKey(node)))
  const graphChanged=!definition||nodes!==definition.nodes||edges!==definition.edges
  const outputsChanged=workflowOutputs.length!==savedOutputs.length||workflowOutputs.some((output,index)=>{
    const saved=savedOutputs[index]
    return !saved||!sameEndpoint(saved,output)||saved.name!==output.name.trim()
  })
  const changed=graphChanged||name.trim()!==definition?.name||outputsChanged
  const creating=!definition
  const visualEditor=Boolean(renderCreation&&!boundCanvasId)
  const incompatibleEdges=incompatibleInputConnections(nodes,edges)
  const inputIssue=nodes.some(node=>node.previewInputMode)?'视频和文件输入暂不支持保存，请切换为文本或图片。':
    incompatibleEdges.size?`${incompatibleEdges.size} 条连线类型不匹配，请调整输入类型或重新连线。`:''
  const outputIssue=workflowOutputs.some(output=>!output.name.trim())?'请输入流程结果名称。':''
  useLayoutEffect(()=>{
    if(!visualEditor)return
    const previous=currentGraph.current
    currentGraph.current={nodes,edges,workflowOutputs,levels,swaps}
    if(!previous?.nodes.length||(previous.nodes===nodes&&previous.edges===edges&&previous.workflowOutputs===workflowOutputs&&previous.levels===levels&&previous.swaps===swaps))return
    undoStack.current.push(previous)
    if(undoStack.current.length>80)undoStack.current.shift()
    redoStack.current=[]
    setHistoryCounts({undo:undoStack.current.length,redo:0})
  },[visualEditor,nodes,edges,workflowOutputs,levels,swaps])

  function replayGraph(redo:boolean){
    if(busy||uploads.size)return
    const source=redo?redoStack.current:undoStack.current
    const destination=redo?undoStack.current:redoStack.current
    const previous=currentGraph.current
    if(!previous)return
    const next=source.pop()
    if(!next)return
    destination.push(previous)
    currentGraph.current=next
    setNodes(next.nodes);setEdges(next.edges);setWorkflowOutputs(next.workflowOutputs);setLevels(next.levels);setSwaps(next.swaps)
    setHistoryCounts({undo:undoStack.current.length,redo:redoStack.current.length})
  }
  const undoGraphLatest=useRef<()=>void>(()=>{})
  undoGraphLatest.current=()=>{if(busy||uploads.size)throw new Error('正在保存，请稍后撤销。');replayGraph(false)}
  useEffect(()=>{
    if(!pendingDeleteToast.current)return
    pendingDeleteToast.current=false
    undoToast.notify('已删除节点',()=>undoGraphLatest.current(),graphToken)
  },[graphToken])
  const activeNode=nodes.find(node=>node.id===selected)??nodes[0]
  useEffect(()=>{
    if(!creating||!initialInput)return
    setNodes(current=>current.length?current:[{
      id:crypto.randomUUID(),type:initialInput.typeId,nodeSchemaVersion:initialInput.nodeSchemaVersion,
      registryVersion:initialInput.registryVersion,inputs:initialInput.inputs,outputs:initialInput.outputs,
      parameters:initialParameters(initialInput),
    }])
  },[creating,initialInput])
  const nodeTitle=(node:Node)=>{
    const role=visualEditor?workflowNodeRole(node):undefined
    if(role)return workflowNodeTitle(role)
    const item=registry.find(manifest=>keyFor(manifest)===nodeKey(node))
    return item?manifestTitle(item):nodeLabels[node.type]??node.type
  }
  const displayNodeTitle=(node:Node)=>{
    const role=visualEditor?workflowNodeRole(node):undefined
    return role?workflowNodeTitle(role,node.name):node.name?.trim()||nodeTitle(node)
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
    const role=workflowNodeRole({type:item.typeId,inputs:item.inputs,registryVersion:item.registryVersion})
    insertNode({
      id,name:role?nextWorkflowNodeName(nodes,role):undefined,
      type:item.typeId,nodeSchemaVersion:item.nodeSchemaVersion,
      registryVersion:item.registryVersion,inputs:item.inputs,outputs:item.outputs,parameters,
    },level,after)
    const anchor=nodes.find(node=>node.id===after)
    if(!anchor||anchor.previewInputMode)return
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

  function markWorkflowOutput(node:Node,port:Node['outputs'][number]){
    if(busy||node.previewInputMode)return
    const declaration={nodeId:node.id,portId:port.id,
      name:`${node.name?.trim()||nodeTitle(node)} · ${port.name}`.slice(0,WORKFLOW_OUTPUT_NAME_MAX_LENGTH).trim()}
    setWorkflowOutputs(current=>current.some(output=>sameEndpoint(output,declaration))?current:[...current,declaration])
  }

  function renameWorkflowOutput(selected:WorkflowOutputDeclaration,name:string){
    setWorkflowOutputs(current=>current.map(output=>sameEndpoint(output,selected)?{...output,name}:output))
  }

  function removeWorkflowOutput(selected:WorkflowOutputDeclaration){
    setWorkflowOutputs(current=>current.filter(output=>!sameEndpoint(output,selected)))
  }

  function keepWorkflowOutputs(node:Node,nextPorts:Node['outputs']){
    setWorkflowOutputs(current=>{
      const retained=current.filter(output=>output.nodeId!==node.id||nextPorts.some(port=>port.id===output.portId&&
        node.outputs.some(previous=>previous.id===port.id&&previous.dataType===port.dataType)))
      return retained.length===current.length?current:retained
    })
  }

  function deleteNode(id:string){
    if(uploads.has(id)||visualEditor&&nodes[0]?.id===id)return
    const node=nodes.find(item=>item.id===id)
    if(node)keepWorkflowOutputs(node,[])
    setNodes(current=>current.filter(node=>node.id!==id))
    setEdges(current=>current.filter(edge=>edge.from.nodeId!==id&&edge.to.nodeId!==id))
    setSelected(current=>current===id?'':current)
    pendingDeleteToast.current=true
  }

  function changeNodeType(node:Node,next:NodeManifest){
    if(isManagedOutputVersion(node.registryVersion)||nodeKey(node)===keyFor(next))return
    const incompatible=edges.filter(edge=>{
      const endpoint=edge.from.nodeId===node.id?edge.from:edge.to.nodeId===node.id?edge.to:null
      if(!endpoint?.portId)return false
      const output=edge.from.nodeId===node.id
      const previous=(output?node.outputs:node.inputs).find(port=>port.id===endpoint.portId)
      const port=(output?next.outputs:next.inputs).find(port=>port.id===endpoint.portId)
      return !port||port.dataType!==previous?.dataType||(!output&&!port.multiple&&
        edges.filter(link=>link.relationType==='data'&&link.to.nodeId===node.id&&link.to.portId===port.id).length>1)
    })
    const apply=()=>{
      keepWorkflowOutputs(node,next.outputs)
      setEdges(current=>current.filter(edge=>!incompatible.some(link=>link.id===edge.id)))
      setNodes(current=>current.map(item=>{
        if(item.id!==node.id)return item
        const replacement={...item,type:next.typeId,nodeSchemaVersion:next.nodeSchemaVersion,registryVersion:next.registryVersion,
          inputs:next.inputs,outputs:next.outputs,parameters:defaultsFor(next)}
        delete replacement.inputSettings
        delete replacement.previewInputMode
        return replacement
      }))
    }
    if(!incompatible.length){apply();return}
    setConfirmation({title:'更换节点类型？',description:`这将断开 ${incompatible.length} 条不兼容的连线。`,
      confirmLabel:'更换并断开',opener:document.activeElement instanceof HTMLElement?document.activeElement:null,
      run:async()=>apply()})
  }

  function changeInputMode(node:Node,mode:WorkflowInputMode){
    if(busy||uploads.has(node.id)||workflowInputMode(node)===mode)return
    if(mode==='video'||mode==='file'){
      setNodes(current=>current.map(item=>item.id===node.id?{...item,previewInputMode:mode}:item))
      return
    }
    const manifest=mode==='text'?initialInput:imageInput
    if(!manifest)return
    const next=switchInputSource(node,manifest)
    keepWorkflowOutputs(node,next.outputs)
    setNodes(current=>current.map(item=>item.id===node.id?next:item))
    setEdges(current=>switchInputOutput(current,node,next,nodes))
  }

  function updateInput(nodeId:string,parameters:WorkflowImageInput|{text:string}){
    const mode='text' in parameters?'text':'image'
    setNodes(current=>current.map(item=>item.id===nodeId&&inputSourceMode(item)===mode?{...item,parameters}:item))
  }

  function trackUpload(nodeId:string,active:boolean){
    setUploads(current=>{
      const next=new Set(current)
      if(active)next.add(nodeId)
      else next.delete(nodeId)
      return next
    })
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
    if(busy||workflowCreatesCycle(edges,from.nodeId,to.nodeId))return
    setEdges(current=>[...current,{id:crypto.randomUUID(),relationType:'data',from,to}])
    setError('')
  }

  async function save(){
    if(busy||uploads.size||inputIssue||outputIssue||conflict||!compatible||!name.trim()||!nodes.length||!changed)return
    setBusy(true)
    setError('')
    try{
      const configuredNodes=graphChanged?nodes.map(node=>{
        const parameters=node.parameters as Record<string,string|number|boolean>
        const hasImage=readsImage(node)
        const options=modelsFor(node.type,hasImage)
        if(hasImage&&!options.length)throw new Error('接入图片的生成文本节点需要可用的视觉模型。')
        const model=options[0]
        return model&&(parameters?.model===''||hasImage&&!options.includes(String(parameters?.model)))?
          {...node,parameters:{...parameters,model}}:node
      }):nodes
      const outputConfiguration=!definition||definition.workflowOutputs!==undefined||workflowOutputs.length
        ?{workflowOutputs:workflowOutputs.map(output=>({...output,name:output.name.trim()}))}:{}
      const graphConfiguration=graphChanged||boundCanvasId?{schemaVersion:2,nodes:configuredNodes,edges,placeOnCanvas:boundCanvasId}:{}
      const input={name:name.trim(),...graphConfiguration,...outputConfiguration,
        ...(canvasTarget?{expectedCanvasRevision:canvasTarget.revision}:{})}
      const path=canvasPath?`${canvasPath}/workflows` as const:`${root}/definitions` as const
      const result=definition
        ?await apiClient.patch<WorkflowDefinitionV2 & {canvasId?:string}>(`${path}/${encodeURIComponent(definition.id)}`,{...input,expectedRevision:definition.revision})
        :await apiClient.post<WorkflowDefinitionV2 & {canvasId?:string}>(path,input)
      if(canvasTarget&&result.canvasId!==canvasTarget.id)throw new Error('无法确认 Workflow 已绑定到当前画布。')
      onSaved(result)
    }catch(cause){
      if(cause instanceof ApiClientError&&cause.status===409){
        setConflict(true)
        setError('服务器已有更新。当前草稿仍保留。关闭编辑后重新读取最新版本。')
      }else setError(workflowReadError(cause))
    }finally{setBusy(false)}
  }

  function requestCancel(opener:HTMLElement){
    if(!changed){onCancel();return}
    setConfirmation({discardChanges:true,title:'放弃未保存的 Workflow？',description:'本次编辑的内容将会丢失。',
      confirmLabel:'放弃修改',opener,run:async()=>onCancel()})
  }
  const cancel=<Button variant="outline" type="button" data-workflow-cancel disabled={busy}
    onClick={event=>requestCancel(event.currentTarget)}>取消</Button>
  const confirmDialog=<>{undoToast.toast}{confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}
    appearance={confirmation.discardChanges?'glass':undefined}
    fallbackFocus={confirmation.discardChanges?discardFallbackFocus:undefined}/>}</>
  const status=<>
    {error&&<p role="alert" className="server-error">{error}</p>}
    {inputIssue&&<p role="status" className="workflow-input-issue">{inputIssue}</p>}
    {outputIssue&&<p role="status" className="workflow-input-issue">{outputIssue}</p>}
    {manifests.loading&&<p role="status">正在读取节点目录…</p>}
    {manifests.error&&<p role="alert">{manifests.error} <Button variant="outline" onClick={manifests.retry}>重试</Button></p>}
  </>
  const nameField=!boundCanvasId&&<label>Workflow 名称<input className="workspace-field" autoFocus={creating} placeholder="输入流程名称" value={name} maxLength={160}
    onFocus={event=>{if(creating&&event.currentTarget.value==='未命名 Workflow')event.currentTarget.select()}}
    onChange={event=>setName(event.target.value)}/></label>
  const addNodeMenu=(label:string,level:number,after?:string,{generationOnly=false,withLabel=false}={})=>{
    const anchor=nodes.find(node=>node.id===after)
    const anchorManifest=anchor&&registry.find(item=>keyFor(item)===nodeKey(anchor))
    const fromResult=anchorManifest&&(isGenerationManifest(anchorManifest)||anchorManifest.category==='output')
    const fromImage=anchor?.outputs.some(port=>port.dataType==='material.image@1')
    const menuOptions=fromImage?[...addOptions].sort((a,b)=>{
      const priority=(item:NodeManifest)=>item.inputs.some(port=>port.id==='reference'&&port.dataType==='material.image@1')?0:
        item.inputs.some(port=>port.dataType==='material.image@1')?1:2
      return priority(a)-priority(b)
    }):addOptions
    const groups=[
      {label:'输入',items:generationOnly?[]:menuOptions.filter(isInputManifest)},
      {label:'Output',items:menuOptions.filter(isGenerationManifest)},
      {label:'其他',items:generationOnly?[]:menuOptions.filter(item=>!isInputManifest(item)&&!isGenerationManifest(item))},
    ].filter(group=>group.items.length)
    return groups.length?<DropdownMenu.Root><DropdownMenu.Trigger asChild>
      <Button type="button" className={withLabel?undefined:'workflow-graph-plus'} variant="outline"
        size={withLabel?'sm':'icon-lg'} title={label} aria-label={label} disabled={busy}><Plus size={16}/>{withLabel&&label}</Button>
    </DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content style={modalMenuStyle(depth)} className={`select-content${depth ? ' select-content-modal' : ''}`} sideOffset={6} collisionPadding={12}>
      {groups.map(group=><DropdownMenu.Group key={group.label} aria-label={group.label}>
        <DropdownMenu.Label className="workflow-node-menu-label">{group.label}</DropdownMenu.Label>
        {group.items.map(item=><DropdownMenu.Item className="select-item" key={keyFor(item)} onSelect={()=>addNode(item,fromResult&&isInputManifest(item)?level-1:level,after)}>
          <span className="select-option-label"><NodeIcon type={inputManifestMode(item)?'input':item.typeId}/>{inputManifestMode(item)?'Input':manifestTitle(item)}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>)}
    </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>:null
  }
  const graph=visualEditor&&<div className="workflow-create-graph">
      <DraftGraph nodes={nodes} edges={edges} workflowOutputs={workflowOutputs} selected={activeNode?.id??''} highlighted={highlighted} onHighlight={highlight} onSelect={setSelected} title={displayNodeTitle}
        incompatibleEdges={incompatibleEdges} uploads={uploads} renderInput={(node,mode)=><WorkflowInputFields
          root={root} mode={mode} values={workflowInputValues(node)} disabled={busy} uploading={uploads.has(node.id)} hasImageMode={Boolean(imageInput)}
          onModeChange={value=>changeInputMode(node,value)} onTextChange={text=>updateInput(node.id,{text})}
          onImageChange={image=>updateInput(node.id,image)} onUploadState={active=>trackUpload(node.id,active)}/>}
        levels={levels} onCopy={(node,level)=>insertNode({...node,id:crypto.randomUUID()},level,node.id)} onDelete={deleteNode}
        onConnect={connectGraph} onDisconnect={id=>setEdges(current=>current.filter(edge=>edge.id!==id))}
        swaps={swaps} onSwap={(from,to)=>setSwaps(current=>[...current,[from,to]])}
        canUndo={!busy&&!uploads.size&&historyCounts.undo>0} canRedo={!busy&&!uploads.size&&historyCounts.redo>0}
        onUndo={()=>replayGraph(false)} onRedo={()=>replayGraph(true)}
        addNodeMenu={addNodeMenu}/>
      </div>
  const outputSettings=workflowOutputs.flatMap(output=>{
    const node=nodes.find(item=>item.id===output.nodeId)
    const port=node?.outputs.find(item=>item.id===output.portId)
    return node&&port?[{output,sourceLabel:`${displayNodeTitle(node)} · ${port.name}`,dataType:port.dataType}]:[]
  })
  const inspector=<div className="d02-editor">
      {visualEditor&&!activeNode&&<p className="muted">选择一个节点以编辑。</p>}
      {nodes.map((node,index)=>{
        if(visualEditor&&node.id!==activeNode?.id)return <div className="workflow-node-summary-row" data-connected-highlight={highlighted.includes(node.id)} key={node.id}>
          <span className="workflow-node-number">{nodeNumber(index)}</span>
          <button type="button" className="workflow-node-summary" aria-expanded={false} onClick={()=>{highlight('',[]);setSelected(node.id)}}>
          <strong>{displayNodeTitle(node)}</strong>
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
        const inputMode=visualEditor?workflowInputMode(node):undefined
        const previewType=node.previewInputMode==='video'?'Video':node.previewInputMode==='file'?'File':undefined
        const assetImage=config?.typeId==='asset.image@1'&&config.inputs.length===0
        const imageUpgrade=assetImage&&!config?.executable?available.find(item=>item.typeId==='asset.image@1'&&item.executable):undefined
        const parameters=(node.parameters??{}) as Record<string,string|number|boolean>
        const fixed=Boolean(boundCanvasId&&definition?.nodes.some(item=>item.id===node.id))
        const hasImage=readsImage(node)
        const modelOptions=modelsFor(node.type,hasImage)
        const selectedModel=typeof parameters.model==='string'?parameters.model:''
        const displayedModel=hasImage&&!modelOptions.includes(selectedModel)?modelOptions[0]??'':selectedModel||modelOptions[0]||''
        const managed=isManagedOutputVersion(node.registryVersion)
        const imageGenerator=node.type==='ai.image.generate@1'
        const generationType=imageGenerator?'image':'text'
        const requiresBinding=managed&&Boolean(canvasPath&&definition?.nodes.some(item=>item.id===node.id))
        const instance=requiresBinding?canvasOutputs.data?.items.find(item=>!item.retiredAt&&
          item.definitionId===definition?.id&&item.nodeId===node.id&&item.definitionRevision===definition.revision&&
          item.generationType===generationType&&node.outputs.some(port=>port.id===item.resultPortId)):undefined
        const bindingIssue=requiresBinding&&!instance?(canvasOutputs.loading?'正在核对画布 Output…':
          canvasOutputs.error?'无法读取画布 Output。':'画布 Output 绑定已变更，请重新打开编辑器。'):''
        const promptEdges=edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId==='prompt')
        const promptEdge=promptEdges[0]
        const promptNode=nodes.find(item=>item.id===promptEdge?.from.nodeId)
        const promptParams=promptNode?.parameters as Record<string,unknown>|undefined
        const promptMismatch=Boolean(promptEdge&&incompatibleEdges.has(promptEdge.id))
        const prompt=promptMismatch?undefined:promptParams?.text
        const promptSources=promptEdges.map(edge=>{
          const source=nodes.find(item=>item.id===edge.from.nodeId)
          const text=(source?.parameters as {text?:unknown}|null)?.text
          return {edge,source,text:!incompatibleEdges.has(edge.id)&&source?.type==='asset.text@1'&&typeof text==='string'?text:undefined}
        })
        const resolutionManifest=imageResolutionManifest(node,registry)
        const resolutionUnavailable=managed&&imageGenerator&&manifests.data&&!bindingIssue&&
          (!resolutionManifest||!modelOptions.includes(displayedModel))
        function updateResolution(size:WorkflowImageSize){
          if(!resolutionManifest||bindingIssue||resolutionUnavailable)return
          keepWorkflowOutputs(node,resolutionManifest.outputs)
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
        const typeOptions=(index===0?editorOptions.filter(isInputManifest):editorOptions).filter(item=>!inputMode||!inputManifestMode(item))
        function setParam(key:string,value:string|number|boolean|undefined){
          const next={...parameters}
          if(value===undefined)delete next[key]
          else next[key]=value
          setNodes(current=>current.map(item=>item.id===node.id?{...item,parameters:next}:item))
        }
        return <section className={visualEditor?'workflow-node-inspector':'d02-node'} key={node.id} data-connected-highlight={highlighted.includes(node.id)} aria-label={`节点 ${index+1}`}>
          <div className="d02-heading"><strong>{visualEditor?<><span className="workflow-node-number">{nodeNumber(index)}</span><NodeIcon type={inputMode?'input':node.type}/>{displayNodeTitle(node)}</>:<>{index+1}. {nodeTitle(node)}</>}{config?.executable||config&&isInputManifest(config)?'':' · 不可执行'}</strong>
            <div className="workflow-node-header-actions">{visualEditor&&!isLegacyOutput(node)&&<Button variant="outline" size="icon-sm" aria-label="复制节点" onClick={()=>{
              const role=workflowNodeRole(node)
              insertNode({...node,id:crypto.randomUUID(),...(role?{name:nextWorkflowNodeName(nodes,role)}:{})},levels.get(node.id)??0,node.id)
            }}><Copy size={16}/></Button>}
            {canAdd&&<Button type="button" size="sm" variant="outline" aria-expanded={variantSource===node.id} onClick={()=>{
              setVariantSource(variantSource===node.id?'':node.id)
              setVariantPrompt('')
            }}>添加变体</Button>}
            {!fixed&&<Button size={visualEditor?'icon-sm':'sm'} variant="outline" disabled={visualEditor&&index===0||uploads.has(node.id)} aria-label={`删除节点 ${index+1}`} onClick={()=>{
              deleteNode(node.id)
            }}>{visualEditor?<Trash2 size={16}/>: '删除节点'}</Button>}</div></div>
          {variantSource===node.id&&<div className="d02-section d02-variant">
            <label>变体提示词<textarea autoFocus value={variantPrompt} onChange={event=>setVariantPrompt(event.target.value)}/></label>
            <Button type="button" disabled={!variantPrompt.trim()} onClick={()=>addVariant(node)}>添加图生图</Button>
          </div>}
          <div className={visualEditor?'workflow-node-fields':undefined}>
          {visualEditor&&<label className="workflow-inspector-field"><span>节点名称</span><input className="workspace-field" maxLength={160} placeholder={nodeTitle(node)} value={node.name??''}
            onChange={event=>{const name=event.target.value;setNodes(current=>current.map(item=>item.id===node.id?{...item,name}:item))}}/></label>}
          {visualEditor&&<>
            {managed?<div className="workflow-inspector-field"><span>生成类型</span>
              <span className="workspace-field-display">{imageGenerator?'图片':'文本'}{instance?.typeLocked?' · 已锁定':''}</span>
              {bindingIssue?<small role={canvasOutputs.loading?'status':'alert'}>{bindingIssue}</small>:
                instance&&!instance.typeLocked?<small className="d02-meta">首次成功前，可在画布 Output 中切换类型。</small>:null}
              {requiresBinding&&canvasOutputs.error&&<Button type="button" size="sm" variant="outline" onClick={canvasOutputs.retry}>重新读取 Output</Button>}
            </div>:(!inputMode||typeOptions.length>0)&&<div className="workflow-inspector-field"><span>节点类型</span>
              <Select label="节点类型" appearance="workspace" value={nodeKey(node)} disabled={busy||uploads.has(node.id)}
                options={[
                  ...(inputMode?[{value:nodeKey(node),label:'Input',icon:<NodeIcon type="input"/>}]:[]),
                  ...typeOptions.map(item=>({value:keyFor(item),label:inputManifestMode(item)?'Input':manifestTitle(item),icon:<NodeIcon type={inputManifestMode(item)?'input':item.typeId}/>})),
                ]}
                onValueChange={value=>{const next=typeOptions.find(item=>keyFor(item)===value);if(next)changeNodeType(node,next)}}/>
            </div>}
            {([['输入端口',node.inputs],['输出端口',node.outputs]] as const)
              .filter(([,ports])=>ports.length>0)
              .map(([label,ports])=>
              <section className="workflow-inspector-field" key={label} aria-label={label}>
                <span>{label}</span>
                <div className="workflow-inspector-ports">
                {ports.map((port,index)=>{
                  const input=label==='输入端口'
                  const connected=portConnections(node.id,input,port.id)
                  const marked=!input&&workflowOutputs.some(output=>sameEndpoint(output,{nodeId:node.id,portId:port.id}))
                  const portTypeLabel=!input&&previewType?'暂不可连接':portLabels[port.dataType]??port.dataType
                  const showTypeLabel=portTypeLabel!==port.name||port.required
                  return <div className="workflow-inspector-port workspace-field-display" key={port.id}
                    onMouseEnter={()=>highlight(node.id,connected.map(({peer})=>peer.nodeId))}
                    onMouseLeave={()=>highlight('',[])}>
                  <span className="workflow-node-number">{index+1}</span><strong>{input?port.name:previewType??port.name}</strong>
                  {showTypeLabel&&<small>{portTypeLabel}{port.required?' · 必填':''}</small>}
                  {!input&&!previewType&&(marked?<small className="workflow-port-output-action" data-marked="true">已作为流程结果</small>:
                    <Button type="button" size="sm" variant="outline" className="workflow-port-output-action" disabled={busy}
                      aria-label={`将 ${port.name} 作为流程结果`} onClick={()=>markWorkflowOutput(node,port)}>作为流程结果</Button>)}
                  {connected.map(({edgeId,peer})=>{
                    const peerIndex=nodeIndexes.get(peer.nodeId)!
                    const peerNode=nodes[peerIndex]!
                    return <small className="workflow-inspector-port-link" key={edgeId}
                      onMouseEnter={()=>highlight(node.id,[peer.nodeId])}
                      onMouseLeave={()=>highlight(node.id,connected.map(({peer})=>peer.nodeId))}>
                      {input?'来自':'连接到'} <span className="workflow-node-number">{nodeNumber(peerIndex)}</span> {displayNodeTitle(peerNode)} · {peer.portId?(peerPortLabels[peer.portId]??peer.portId):'依赖'}
                    </small>
                  })}
                </div>})}
                </div>
              </section>)}
          </>}
          {!fixed&&imageUpgrade&&!previewType&&<Button size="sm" variant="outline" disabled={uploads.has(node.id)} onClick={()=>setNodes(current=>current.map(item=>item.id===node.id?
            {...item,nodeSchemaVersion:imageUpgrade.nodeSchemaVersion,registryVersion:imageUpgrade.registryVersion}:item))}>启用图片输入执行</Button>}
          </div>
          <div className="workflow-node-prompt-fields">
          {!fixed&&assetImage&&!previewType&&<AssetImageFields root={root} parameters={parameters} disabled={busy||uploads.has(node.id)}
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
                {promptNode&&typeof prompt==='string'?<textarea className="workspace-field" rows={5} value={prompt} onChange={event=>updatePrompt(promptNode.id,event.target.value)}/>:<span className="workflow-inspector-port-empty workspace-field-display">{promptMismatch?'输入类型与提示词端口不匹配。':promptNode?'提示词由上游节点生成。':
                  node.type==='ai.image.generate@1'&&node.inputs.some(port=>port.id==='prompt'&&!port.required)?
                    '可以只接参考图。想指定怎么改，就再接一条文本。':hasImage?'只接图片时，默认提取生图提示词。想指定读图任务，就再接一条文本。':'接入文本后，这里会显示提示词或来源。'}</span>}
                {promptNode&&typeof prompt==='string'&&<small>来源：{promptNode.name||nodeTitle(promptNode)}</small>}
              </label>}
          {!fixed&&!assetImage&&!inputMode&&Object.entries(config?.configSchema.properties??{}).filter(([key])=>key!=='size').map(([key,rule])=>{
            const paramLabel=({text:visualEditor?'提示词':'文本 / 提示词',instruction:'提取要求',assetId:'图片资产',versionId:'图片版本'} as Record<string,string>)[key]??key
            return key==='model'?
            <div className={resolutionManifest?'workflow-model-resolution':undefined} key={key}>
              <div className="workflow-inspector-field"><span>模型</span>
              <Select label="模型" appearance="workspace"
                value={displayedModel}
                placeholder={hasImage?'暂无可用视觉模型':'暂无可用模型'} disabled={busy||Boolean(bindingIssue)||!modelOptions.length}
                options={[...new Set([...modelOptions,...(!hasImage&&selectedModel?[selectedModel]:[])])]
                  .map(model=>({value:model,label:model,disabled:!modelOptions.includes(model)}))}
                onValueChange={value=>setParam('model',value)}/>
              </div>
              {resolutionManifest&&<div className="workflow-inspector-field"><span>分辨率</span>
                <Select label="分辨率" appearance="workspace" value={String(parameters.size??workflowImageSizes[0])}
                  disabled={busy||Boolean(bindingIssue)||Boolean(resolutionUnavailable)}
                  options={workflowImageSizes.map((size,index)=>({value:size,label:`${['标准','2K','4K'][index]} · ${size.replace('x',' × ')}`}))}
                  onValueChange={value=>{if(isWorkflowImageSize(value))updateResolution(value)}}/>
              </div>}
            </div>:<label key={key}
            className={visualEditor&&['text','instruction'].includes(key)?'workflow-inspector-field workflow-inspector-prompt':undefined}>
            <span>{paramLabel}{rule.required?' *':''}</span>
            {rule.type==='boolean'?<Select label={paramLabel} appearance="workspace" value={typeof parameters[key]==='boolean'?String(parameters[key]):'__unset__'}
              disabled={busy}
              options={[...(!rule.required?[{value:'__unset__',label:'未设置'}]:[]),{value:'true',label:'是'},{value:'false',label:'否'}]}
              onValueChange={value=>setParam(key,value==='__unset__'?undefined:value==='true')}/>:
              key==='text'||key==='instruction'?<textarea className={visualEditor?'workspace-field workflow-prompt-textarea':undefined} rows={4}
                placeholder={key==='instruction'?'默认提取可复用的生图提示词':undefined}
                value={String(parameters[key]??'')} onChange={event=>setParam(key,event.target.value)}/>:
              <input className={visualEditor?'workspace-field':undefined} type={rule.type==='number'?'number':'text'} step="any" value={String(parameters[key]??'')} onChange={event=>
                setParam(key,event.target.value===''&&!rule.required?undefined:rule.type==='number'?event.target.valueAsNumber:event.target.value)}/>}
          </label>})}
          {resolutionUnavailable&&<p className="d02-meta" role="status">当前模型或节点版本不支持修改此 Output 的分辨率。</p>}
          </div>
        </section>
      })}
      {visualEditor&&addNodeMenu('添加节点',0,undefined,{withLabel:true})}
      {visualEditor&&<WorkflowPortOutputSettings outputs={outputSettings} disabled={busy} onRename={renameWorkflowOutput} onRemove={removeWorkflowOutput}/>}
      </div>
  const saveDisabledReason=busy?'正在保存…':
    uploads.size?'正在上传图片，请稍候…':
    !name.trim()?'请输入 Workflow 名称':
    !nodes.length?'请至少保留一个节点':
    inputIssue?inputIssue:
    outputIssue?outputIssue:
    conflict?'服务器已有更新，请关闭后重新读取':
    !compatible?'当前流程包含不兼容的节点版本':
    !changed?'当前内容尚未修改':undefined
  const saveButton=<Button variant={visualEditor?'brand':'default'}
    disabled={Boolean(saveDisabledReason)} title={saveDisabledReason} onClick={()=>void save()}>
    {busy?'正在保存…':canvasTarget?'保存到画布':creating?'保存为 Workflow':boundCanvasId?'保存到画布':'保存 Workflow'}
  </Button>
  if(visualEditor&&renderCreation)return <>{renderCreation({
    cancel,
    requestCancel,
    graph:<fieldset disabled={busy} className="d02-editor workflow-create-content">
      <div className="workflow-create-save">{nameField}{saveButton}</div>
      {graph}
      {(error||inputIssue||outputIssue||manifests.loading||manifests.error)&&<div className="workflow-create-footer">
        {status}
      </div>}
    </fieldset>,
    inspector:<fieldset disabled={busy} className="d02-editor workflow-create-inspector">
      <h3>节点编辑</h3>{inspector}
    </fieldset>,
  })}{confirmDialog}</>
  return <section className="d02-section" aria-label="Definition 编辑器">
    <h3>{boundCanvasId?'添加图片变体':`编辑 Definition v${definition?.revision}`}</h3>
    {status}
    <fieldset disabled={busy} className="d02-editor">{nameField}{inspector}
      <div className="d02-actions">{saveButton}<Button variant="ghost" onClick={event=>requestCancel(event.currentTarget)}>关闭编辑</Button></div>
    </fieldset>
    {confirmDialog}
  </section>
}
