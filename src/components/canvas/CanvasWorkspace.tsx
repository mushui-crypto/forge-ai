import {ModalDialog, AlertModalDialog, ModalHeader, ModalBody, ModalFooter} from '@/components/ui/modal'
import {Disclosure} from '@/components/ui/disclosure'
import {stageGeometry} from '@/production/domain'
import type {CanvasPlan} from '@/production/domain'
import {ProductionBoard} from './ProductionBoard'
import { readArtifactMessageReference, type ArtifactMessageReference } from '@/agent/artifact'
import { CanvasArtifactPreview } from '@/components/artifact/CanvasArtifactPreview'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import { displayedWorkflowNodeStatus, runStatusLabels } from '@/services/workflow/canvas-execution'
import { assetCategoryOptions, classifyProjectAsset } from '@/presentation/project-asset-categories'
import {apiClient,ApiClientError} from '@/api/client'
import {readCanvasReferenceSelection,resolveCanvasGenerationSources,isCanvasGenerationNode,readCanvasOutputDraft,type CanvasGenerationRun,type CanvasNodeRun,type CanvasOutputRequest} from '@/infrastructure/repository/canvas-generation'
import { CanvasImagePrompt, type CanvasImageAction } from './CanvasImageActions'
import { CanvasApplyWorkflowModal } from './CanvasApplyWorkflowModal'
import type { WorkflowApplyAnalysis, WorkflowVisualAnchorSelection } from './canvas-workflow-apply'
import { VisualAnchorsPopover, type ProjectVisualAnchorsController, type VisualAnchorTarget } from './VisualAnchorUI'
import { CanvasGenerationStatus } from './CanvasGenerationStatus'
import { CanvasGenerationOverlay } from './CanvasGenerationOverlay'
import { CanvasErrorBoundary } from './CanvasErrorBoundary'
import { CanvasWorkflowInputCard } from './CanvasWorkflowInputCard'
import { CanvasManagedOutput } from './CanvasManagedOutput'
import type {CharacterPreviewFrame,CharacterPreviewPayload} from './CharacterMultiviewPreview'
import {workflowOutputReadiness,type WorkflowInputIssue} from '@/server-mode/workflow-output-readiness'
import {workflowDraftKey} from '@/server-mode/workflow-execution-drafts'
import type { CanvasOutput, CanvasOutputMutation, CanvasOutputType } from '@/services/workflow/canvas-output'
import type { useProjectWorkflowNodes } from '@/server-mode/useProjectWorkflowNodes'
import type { PromotedAsset } from '@/server-mode/promotion-intent'
import { WorkflowOutputNode, workflowOutputKind } from '@/server-mode/WorkflowOutputNode'
import { inputSourceMode, workflowInputValues } from '@/server-mode/workflow-input-draft'
import { workflowOutputStatus } from '@/presentation/workflow-outputs'
import { workflowNodeRole, workflowNodeTitle } from '@/presentation/workflow-node-titles'
import type { WorkflowDefinitionV2 } from '@/infrastructure/repository/domain'
import { useWorkflowImagePreviews } from './useWorkflowImagePreviews'
import type { ConnectionCanvas } from '@/services/workflow/canvas-connections'
import { AlertDialog, ContextMenu, DropdownMenu, Popover } from 'radix-ui'
import { CanvasPanelResizeHandle } from './CanvasPanelResizeHandle'
import {historyObjects,historyStepAllowed,type CanvasHistory} from './canvas-history'
import { layerFamily, layerRows, rootLayers } from './layer-hierarchy'
import { arrangeSelection, normalizeRotation, selectionBounds, snapAxis, snapSpacing, transformLayer, visualBounds, type Arrangement, type SpacingGuide } from './selection-geometry'
import { computeFramedViewport, computeSafeViewportRect, productionPlanFrameBounds, type FramingMode } from './viewport-framing'
import { CanvasResourceLibrary } from './CanvasResourceLibrary'
import { resolveCanvasResource, useCanvasResources, type CanvasResource } from '@/app/service-access/canvas-resources'
import { AgentComposer } from './AgentComposer'
import {WorkflowConnections,type OpenCanvasOutputPicker} from './WorkflowConnections'
import { lazy, memo, Suspense, useCallback, useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type ReactNode, type MouseEvent, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { AlignLeft, AlignCenter, AlignRight, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceBetween, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceBetween, FlipHorizontal2, FlipVertical2, RotateCwSquare, RotateCw } from 'lucide-react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Eye, EyeOff, Film, Lock, Unlock, ChevronDown, ChevronRight, Circle, ClipboardPaste, Copy, Ellipsis, Eraser, Expand, File, Group, ImageUp, Scan, ExternalLink, Hand, ImagePlus, Layers3, LayoutDashboard, LogIn, LogOut, Minus, MousePointer2, Move, PackagePlus, Palette, Pencil, Play, Plus, Redo2, Ruler, Save, Sparkles, Square, Trash2, Type, Undo2, UserPlus, UserRound, Workflow, X } from 'lucide-react'
import { SequenceFrameModal } from './SequenceFrameModal'
import { getMaterialDisplayUrl } from '@/app/service-access/material-preview'
import { analyzeCharacterImageElement, inferCharacterPlayConfig } from '@/game/character-inference'
import { computePlayableCameraFollow, extractWorldColliders, stepPlayableCharacter, type PlayableCharacterState, type PlayableInput } from '@/game/playable-world'
import { isSequenceFramesComplete, selectSequenceDirection, type SequenceDirection, type SequenceFacing, type SequencePerspective } from '@/game/sequence-frame-pipeline'
import { computeSequenceJobProgress, isPixelArtStyle, isSequenceJobActive, isSequenceJobSettled, pickSequenceJob, SEQUENCE_PERSPECTIVE_LABELS, sequenceSeedFromFrames, shouldApplySequenceJob, type SequenceSheetAction } from '@/game/sequence-frame-plan'
import { useSequenceFrameJobs, useSequenceViewpoint } from '@/server-mode/sequence-frame-jobs'
import { Button } from '@/components/ui/button'
import { InlineName } from '@/components/ui/inline-name'
import { restoreDialogFocus } from '@/components/ui/dialog-focus'
import { Select } from '@/components/ui/select'
import { DotMatrix, type DotMatrixHandle } from './DotMatrix'
import type {useCanvasController} from '@/app/providers/useCanvasController'
import {resolveSnapshotIds,canvasObjectView,canvasObjectInput,canvasTextDefaultSize,canvasTextPurposes,canvasTextFonts,canvasTextWeights,normalizeCanvasTextSize,normalizeCanvasTextMetric,type CanvasObjectView,type ImageFillMode,type ImageCrop} from '@/presentation/canvas-mapper'
import {cropFromPlacement,cropImageEdge,imagePlacement,resizeImageFrame} from './image-geometry'
import layersSelectedIcon from './icons/layers-selected.svg'
import pointerSelectedIcon from './icons/pointer-selected.svg'
import rulerSelectedIcon from './icons/ruler-selected.svg'
import './canvas.css'

const CharacterMultiviewPreview=lazy(()=>import('./CharacterMultiviewPreview').then(module=>({default:module.CharacterMultiviewPreview})))

type ResizeDirection = {x:number;y:number;label:string}
const resizeCorners:ResizeDirection[]=[
 {x:-1,y:-1,label:'左上角'},{x:1,y:-1,label:'右上角'},
 {x:-1,y:1,label:'左下角'},{x:1,y:1,label:'右下角'},
]
const resizeEdges:ResizeDirection[]=[
 {x:0,y:-1,label:'上边'},{x:1,y:0,label:'右边'},{x:0,y:1,label:'下边'},{x:-1,y:0,label:'左边'},
]
const resizeCursors=['ew-resize','nwse-resize','ns-resize','nesw-resize'] as const
type CanvasObject = CanvasObjectView
type CanvasViewport={zoom:number;x:number;y:number}
type CanvasPanel='info'|'properties'|'generate'|'compare'|'agent'|'workflow'
type CanvasView='canvas'|'compare'
type CanvasWorkspaceState={viewport:CanvasViewport;selected:string[];panel:CanvasPanel;view:CanvasView;inspectorOpen:boolean;layersOpen:boolean}
const canvasWorkspaceStateKey=(projectId:string,canvasId:string)=>`forge.canvas.workspace.v1:${JSON.stringify([projectId,canvasId])}`
const canvasPanels:readonly CanvasPanel[]=['info','properties','generate','compare','agent','workflow']
const canvasViews:readonly CanvasView[]=['canvas','compare']
function focusedSelectionId(target:Element){
 if(!(target instanceof HTMLElement))return
 return target.dataset.planNodeHandle??target.dataset.canvasObjectId??target.dataset.canvasSelectionId
}

function readCanvasWorkspaceState(key:string):CanvasWorkspaceState|null{
 try{
  const raw=JSON.parse(localStorage.getItem(key)??'null') as Partial<CanvasWorkspaceState>|null
  const viewport=raw?.viewport
  if(!viewport||!Number.isFinite(viewport.zoom)||!Number.isFinite(viewport.x)||!Number.isFinite(viewport.y))return null
  const panel=canvasPanels.includes(raw.panel as CanvasPanel)?raw.panel as CanvasPanel:'info'
  const view=canvasViews.includes(raw.view as CanvasView)?raw.view as CanvasView:'canvas'
  return {viewport:{zoom:Math.min(25600,Math.max(1,viewport.zoom)),x:viewport.x,y:viewport.y},
   selected:Array.isArray(raw.selected)?raw.selected.filter((id):id is string=>typeof id==='string').slice(0,50):[],panel,view,
   inspectorOpen:raw.inspectorOpen!==false,layersOpen:raw.layersOpen!==false}
 }catch{return null}
}
function writeCanvasWorkspaceState(key:string,state:CanvasWorkspaceState){
 try{localStorage.setItem(key,JSON.stringify(state))}catch{/* a full canvas remains usable when storage is unavailable */}
}
type ProjectWorkflowNodes=Pick<ReturnType<typeof useProjectWorkflowNodes>,
 'addConnectedOutput'|'outputs'|'saving'|'inputTypes'|'outputTypes'|'changeInput'|'changeOutput'|'register'|'inputErrors'|'textDrafts'|'inputTaskStates'|'setTextDraft'|'trackInputTask'|'catalog'> & {
 actorId:string
 prepare:(target?:CanvasOutput)=>Promise<number>;refresh:(mutation?:CanvasOutputMutation)=>Promise<void>
 onBranch:(id:string,sourceId:string)=>void;onOpenAsset:(asset:PromotedAsset)=>void
}

type Props = { project:{id:string;name:string;genre:string;style:string;description?:string;specs?:Record<string,string>;cover?:string|null}; onNavigate:(page:'dashboard'|'projects'|'context'|'creative'|'assets'|'workflow'|'export'|'review')=>void }
const shortcutModifier=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl+'
const toolShortcuts={v:'select',h:'hand',r:'rectangle',o:'ellipse',f:'frame',p:'pen',t:'text'} as const
function textColorForBackground(background:string,opacity=100){
 const channels=background.slice(1).match(/.{2}/g) ?? []
 const [r,g,b]=channels.map(value=>{
  const alpha=opacity/100
  const channel=(parseInt(value,16)*alpha+16*(1-alpha))/255
  return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4
 })
 return 0.2126*r+0.7152*g+0.0722*b>0.179?'#000000':'#ffffff'
}
const groups={reference:'方向与参考',concept:'角色概念',note:'便笺',text:'文本'}
const alignmentGroups = [
 { label: '水平对齐', actions: [
  { action: 'left', label: '左对齐', Icon: AlignStartVertical },
  { action: 'center', label: '水平居中', Icon: AlignCenterVertical },
  { action: 'right', label: '右对齐', Icon: AlignEndVertical },
 ] },
 { label: '垂直对齐', actions: [
  { action: 'top', label: '顶对齐', Icon: AlignStartHorizontal },
  { action: 'middle', label: '垂直居中', Icon: AlignCenterHorizontal },
  { action: 'bottom', label: '底对齐', Icon: AlignEndHorizontal },
 ] },
] as const
const distributionActions = [
 { action: 'space-y', label: '垂直等距', Icon: AlignVerticalSpaceBetween },
 { action: 'space-x', label: '水平等距', Icon: AlignHorizontalSpaceBetween },
] as const
const clone=(objects:CanvasObject[])=>objects.map(o=>({...o}))
const contentRecord=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
const characterDirectionLabels:Record<string,string>={front:'正面',front_right:'右前',right:'右侧',back_right:'右后',back:'背面',back_left:'左后',left:'左侧',front_left:'左前'}
const characterDirectionYaw:Record<string,number>={front:0,front_right:45,right:90,back_right:135,back:180,back_left:225,left:270,front_left:315}
function GamePrototypeFrame({html,title,objectId}:{html:string;title:string;objectId?:string}){
 const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
 const meta=`<meta http-equiv="Content-Security-Policy" content="${policy.replaceAll('&','&amp;').replaceAll('"','&quot;')}">`
 const head=html.match(/<head\b[^>]*>/i),root=html.match(/<html\b[^>]*>/i)
 const inputBridge=`<script>(()=>{const objectId=${JSON.stringify(objectId||null)};document.documentElement.style.userSelect="none";document.documentElement.style.webkitUserSelect="none";let panning=false,clickStart=null;const send=(phase,event)=>parent.postMessage({type:"forge-canvas-pan",phase,x:event.clientX,y:event.clientY},"*");const sendObjectDrag=(phase,event)=>parent.postMessage({type:"forge-canvas-object-drag",phase,objectId,x:event.clientX,y:event.clientY},"*");window.addEventListener("message",event=>{if(event.source===parent&&event.data?.type==="forge-canvas-pan-cancel"){panning=false;document.documentElement.style.cursor=""}},true);if(objectId)window.addEventListener("contextmenu",event=>{event.preventDefault();parent.postMessage({type:"forge-canvas-context-menu",objectId,x:event.clientX,y:event.clientY},"*")},true);window.addEventListener("wheel",event=>{event.preventDefault();parent.postMessage({type:"forge-canvas-wheel",deltaX:event.deltaX,deltaY:event.deltaY,deltaMode:event.deltaMode,x:event.clientX,y:event.clientY,ctrlKey:event.ctrlKey,metaKey:event.metaKey},"*")},{capture:true,passive:false});window.addEventListener("pointerdown",event=>{if(event.button===0)clickStart={x:event.clientX,y:event.clientY,moved:false};if(event.pointerType==="mouse"&&event.button===1){event.preventDefault();event.stopPropagation();panning=true;document.documentElement.style.cursor="grabbing";event.target.setPointerCapture?.(event.pointerId);send("start",event)}},true);window.addEventListener("pointermove",event=>{if(clickStart&&!clickStart.moved&&Math.hypot(event.clientX-clickStart.x,event.clientY-clickStart.y)>4){clickStart.moved=true;if(objectId)sendObjectDrag("start",event)}if(clickStart?.moved&&objectId)sendObjectDrag("move",event);if(panning)send("move",event)},true);const finish=event=>{if(panning){panning=false;document.documentElement.style.cursor="";send("end",event)}if(clickStart?.moved&&objectId)sendObjectDrag(event.type==="pointerup"?"end":"cancel",event);else if(event.type==="pointerup"&&clickStart&&!clickStart.moved&&objectId)parent.postMessage({type:"forge-canvas-select"},"*");clickStart=null};window.addEventListener("pointerup",finish,true);window.addEventListener("pointercancel",finish,true)})()</script>`
 const srcDoc=head?html.replace(head[0],`${head[0]}${meta}${inputBridge}`):root?html.replace(root[0],`${root[0]}<head>${meta}${inputBridge}</head>`):`<!doctype html><html><head>${meta}${inputBridge}</head><body>${html}</body></html>`
 return <iframe className="canvas-game-prototype" title={`${title} · 可玩预览`} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={srcDoc}/>
}
function PlayableCanvasWorld({onRestart}:{onRestart:()=>void}){
 const canvasRef=useRef<HTMLCanvasElement>(null); const [score,setScore]=useState(0)
 useEffect(()=>{const canvas=canvasRef.current;if(!canvas)return;const ctx=canvas.getContext('2d');if(!ctx)return;let x=80,y=180,vy=0;const keys=new Set<string>();const down=(e:KeyboardEvent)=>{keys.add(e.key.toLowerCase());if([' ','arrowup','w'].includes(e.key.toLowerCase()))vy=-7};const up=(e:KeyboardEvent)=>keys.delete(e.key.toLowerCase());window.addEventListener('keydown',down);window.addEventListener('keyup',up);let raf=0;const draw=()=>{if(keys.has('a')||keys.has('arrowleft'))x-=3;if(keys.has('d')||keys.has('arrowright'))x+=3;vy+=.35;y+=vy;if(y>180){y=180;vy=0}ctx.fillStyle='#132027';ctx.fillRect(0,0,640,360);ctx.fillStyle='#294b4b';ctx.fillRect(0,230,640,130);ctx.fillStyle='#e58d50';ctx.fillRect(x, y, 28, 36);ctx.fillStyle='#d9c28f';ctx.fillRect(0,220,640,10);ctx.fillStyle='#f2c14e';ctx.fillText(`Score ${score}`,16,24);raf=requestAnimationFrame(draw)};draw();return()=>{cancelAnimationFrame(raf);window.removeEventListener('keydown',down);window.removeEventListener('keyup',up)}},[score]);return <div className="canvas-playable-runtime"><canvas ref={canvasRef} width={640} height={360} aria-label="试玩世界画布"/><div className="canvas-playable-runtime-controls"><span>WASD / 方向键移动 · 空格跳跃</span><button type="button" onClick={()=>{setScore(0);onRestart()}}>重开</button></div></div>
}

function GameGenerationAnimation(){
 const [motionAllowed,setMotionAllowed]=useState(()=>!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
 useEffect(()=>{const query=window.matchMedia('(prefers-reduced-motion: reduce)'),update=()=>setMotionAllowed(!query.matches);query.addEventListener('change',update);return()=>query.removeEventListener('change',update)},[])
 return <div className="canvas-game-loading-visual"><video src="/assets/game-preview-generating.mp4" autoPlay={motionAllowed} loop muted playsInline preload="auto" aria-hidden="true"/><div><strong className="generation-status-inline"><GenerationSpinner/>正在生成游戏原型</strong><small>Game Director 正在构建可玩的预览</small></div><span className="canvas-game-loading-progress"/></div>
}
function CanvasNumberField({label,value,precision=0,readOnly,onValueChange}:{label:string;value:number;precision?:number;readOnly?:boolean;onValueChange:(value:number)=>void}){
 const format=(number:number)=>precision?number.toFixed(precision):String(number)
 const [draft,setDraft]=useState(()=>format(value))
 const lastEmittedValue=useRef<number|null>(null)
 useEffect(()=>{if(lastEmittedValue.current===value){lastEmittedValue.current=null;return}setDraft(format(value))},[value,precision])
 return <input aria-label={label} type="text" readOnly={readOnly} inputMode={precision?'decimal':'numeric'} value={draft} onChange={e=>{const next=e.target.value;setDraft(next);if(/^-?(?:\d+\.?\d*|\.\d+)$/.test(next)){const parsed=Number(next);if(Number.isFinite(parsed)){lastEmittedValue.current=parsed;onValueChange(parsed)}}}} onBlur={()=>setDraft(format(value))} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setDraft(format(value));e.currentTarget.blur()}}}/>
}
function TextMetricField({label,value,onCommit,placeholder}:{label:string;value:number|undefined;onCommit:(value:number|undefined)=>void;placeholder?:string}){
 const [draft,setDraft]=useState<string|null>(null)
 const cancelled=useRef(false)
 return <label className="canvas-text-metric">
  <span>{label}</span>
  <span className="canvas-inline-field">
   <input type="text" inputMode="decimal" aria-label={label} placeholder={placeholder} value={draft??value??''}
    onFocus={()=>{cancelled.current=false}}
    onChange={event=>setDraft(event.target.value)}
    onBlur={()=>{
     const input=draft?.trim()
     if(!cancelled.current&&input==='')onCommit(undefined)
     else if(!cancelled.current&&input&&/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(input)&&Number.isFinite(Number(input)))onCommit(Number(input))
     setDraft(null)
    }}
    onKeyDown={event=>{
     if(!event.nativeEvent.isComposing&&event.key==='Enter'){event.preventDefault();event.currentTarget.blur()}
     if(!event.nativeEvent.isComposing&&event.key==='Escape'){event.stopPropagation();cancelled.current=true;event.currentTarget.blur()}
    }}/>
   <span>px</span>
  </span>
 </label>
}
function textTypography(layer:CanvasObject):CSSProperties{
 return {
  fontFamily:canvasTextFonts.find(font=>font.value===layer.textFont)?.family,
  fontSize:`${layer.textFontSize??canvasTextDefaultSize}px`,
  fontWeight:layer.textFontWeight??'normal',
  lineHeight:layer.textLineHeight===undefined?undefined:`${layer.textLineHeight}px`,
  letterSpacing:layer.textLetterSpacing===undefined?undefined:`${layer.textLetterSpacing}px`,
  textAlign:layer.textAlign,
 }
}
const textHorizontalActions=[
 {value:'left',label:'文字左对齐',Icon:AlignLeft},
 {value:'center',label:'文字水平居中',Icon:AlignCenter},
 {value:'right',label:'文字右对齐',Icon:AlignRight},
] as const
const textVerticalActions=[
 {value:'top',label:'文字顶对齐',Icon:AlignStartHorizontal},
 {value:'middle',label:'文字垂直居中',Icon:AlignCenterHorizontal},
 {value:'bottom',label:'文字底对齐',Icon:AlignEndHorizontal},
] as const

function CanvasTypographyControls({layer,disabled,onChange}:{layer:CanvasObject;disabled:boolean;onChange:(changes:Partial<CanvasObject>)=>void}){
 const updateMetric=(key:'textFontSize'|'textLineHeight'|'textLetterSpacing',value:number|undefined)=>{
  const next=value===undefined?undefined:key==='textFontSize'?normalizeCanvasTextSize(value):
   normalizeCanvasTextMetric(value,key==='textLineHeight'?'lineHeight':'letterSpacing')
  if(layer[key]!==next)onChange({[key]:next})
 }
 const autoHeight=layer.textSizing==='auto-height'
 return <fieldset className="canvas-side-section canvas-text-controls" disabled={disabled}>
  <legend>字体排印</legend>
  <Select label="字体" disabled={disabled} options={canvasTextFonts.map(({value,label})=>({value,label}))}
   value={layer.textFont??'default'} onValueChange={value=>{
    const font=canvasTextFonts.find(font=>font.value===value)
    if(font)onChange({textFont:font.value})
   }}/>
  <div className="canvas-text-control-row">
   <div className="canvas-text-metric"><span>字重</span>
    <Select label="字重" disabled={disabled} value={layer.textFontWeight??'normal'}
     options={canvasTextWeights.map(value=>({value,label:value==='normal'?'400':value==='bold'?'700':value}))}
     onValueChange={value=>{
      const weight=canvasTextWeights.find(weight=>weight===value)
      if(weight)onChange({textFontWeight:weight})
     }}/>
   </div>
   <TextMetricField label="字号" value={layer.textFontSize??canvasTextDefaultSize} onCommit={value=>updateMetric('textFontSize',value)}/>
  </div>
  <div className="canvas-text-control-row">
   <TextMetricField label="行高" value={layer.textLineHeight} placeholder="自动" onCommit={value=>updateMetric('textLineHeight',value)}/>
   <TextMetricField label="字距" value={layer.textLetterSpacing??0} onCommit={value=>updateMetric('textLetterSpacing',value)}/>
  </div>
  <div className="canvas-text-metric">
   <span>对齐</span>
   <div className="canvas-text-control-row">
    <div className="canvas-text-align" role="group" aria-label="文字水平对齐">
     {textHorizontalActions.map(({value,label,Icon})=><Button key={value} type="button" variant="ghost" size="icon-sm"
      aria-label={label} title={label} aria-pressed={(layer.textAlign??'left')===value}
      onClick={()=>onChange({textAlign:value})}><Icon aria-hidden="true"/></Button>)}
    </div>
    <div className="canvas-text-align" role="group" aria-label={autoHeight?'文字垂直对齐，固定尺寸文本框可用':'文字垂直对齐'} title={autoHeight?'固定尺寸文本框可调整垂直对齐':undefined}>
     {textVerticalActions.map(({value,label,Icon})=><Button key={value} type="button" variant="ghost" size="icon-sm"
      aria-label={label} title={autoHeight?'固定尺寸文本框可调整垂直对齐':label} disabled={autoHeight}
      aria-pressed={(autoHeight?'top':layer.textVerticalAlign??'top')===value}
      onClick={()=>onChange({textVerticalAlign:value})}><Icon aria-hidden="true"/></Button>)}
    </div>
   </div>
  </div>
  <label className="canvas-field">文本内容<textarea value={layer.text??''}
   onChange={event=>onChange({text:event.target.value})}/></label>
 </fieldset>
}
function CanvasRotationField({value,onCommit}:{value:number;onCommit:(value:number)=>void}){
 const [draft,setDraft]=useState<string|null>(null)
 const cancelled=useRef(false)
 const display=String(Number(value.toFixed(8)))
 return <input aria-label="旋转" type="text" inputMode="decimal" value={draft??display}
  onFocus={event=>{cancelled.current=false;event.currentTarget.select()}}
  onChange={event=>setDraft(event.target.value)}
  onBlur={()=>{
   const input=draft?.trim().replace(/°$/, '').trim()
   if(!cancelled.current&&input&&/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(input)){
    const degrees=Number(input)
    if(Number.isFinite(degrees))onCommit(normalizeRotation(degrees))
   }
   setDraft(null)
  }}
  onKeyDown={event=>{
   if(event.nativeEvent.isComposing)return
   if(event.key==='Enter'||event.key==='Escape'){
    event.preventDefault()
    event.stopPropagation()
    cancelled.current=event.key==='Escape'
    event.currentTarget.blur()
   }
  }}/>
}
function CanvasAlignmentControls({enabled,onArrange}:{enabled:boolean;onArrange:(action:Arrangement)=>void}){
 return alignmentGroups.map(group=><div key={group.label} className="canvas-alignment-group" role="group" aria-label={group.label}>
  {group.actions.map(({action,label,Icon})=><Button key={action} aria-label={label} title={label}
   disabled={!enabled} onClick={()=>onArrange(action)}><Icon size={15} aria-hidden="true"/></Button>)}
 </div>)
}
const imageFillOptions:{value:ImageFillMode;label:string}[]=[
 {value:'fill',label:'填充'},{value:'fit',label:'适应'},{value:'crop',label:'裁切'},{value:'tile',label:'平铺'},
]
const ImageFill=memo(function ImageFill({layer,visible=true}:{layer:CanvasObject;visible?:boolean}){
 const mode=layer.imageFillMode??'fill'
 const crop=mode==='crop'?layer.imageCrop:undefined
 const placement=crop&&layer.width>0&&layer.height>0?imagePlacement(layer.width,layer.height,crop.aspect,crop):undefined
 return <div className="canvas-image-fill" style={{
  visibility:visible?undefined:'hidden',opacity:(layer.shapeFillOpacity??100)/100,
  ...(mode==='tile'?{backgroundImage:`url(${JSON.stringify(layer.image)})`,backgroundPosition:`${layer.imageTileX??0}px ${layer.imageTileY??0}px`}:{}),
 }}>
  <img src={layer.image} draggable={false} alt="" style={{
   objectFit:mode==='fit'?'contain':mode==='fill'?'fill':'cover',visibility:mode==='tile'?'hidden':undefined,
   ...(placement?{left:`${placement.x/layer.width*100}%`,top:`${placement.y/layer.height*100}%`,
    width:`${placement.width/layer.width*100}%`,height:`${placement.height/layer.height*100}%`}:{}),
  }}/>
 </div>
},(previous,next)=>previous.visible===next.visible&&previous.layer===next.layer)
function CanvasMaterialFallback({status,onRetry}:{status:'missing'|'invalid'|'loading';onRetry:()=>void}){
 if(status==='loading')return <div className="canvas-material-fallback is-loading" role="status">正在读取图片…</div>
 return <div className="canvas-material-fallback" role="alert"><span>{status==='invalid'?'图片校验失败':'图片未读取'}</span><button type="button" onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();onRetry()}}>重新获取</button></div>
}
function ImageCropEditor({layer,aspect,zoom,onConfirm,onCancel}:{
 layer:CanvasObject;aspect:number;zoom:number;onConfirm:(crop:ImageCrop)=>void;onCancel:()=>void
}){
 const frame=useRef<HTMLDivElement>(null)
 const move=useRef<{x:number;y:number;image:ReturnType<typeof imagePlacement>}|null>(null)
 const [crop,setCrop]=useState(()=>(layer.imageFillMode==='crop'?layer.imageCrop:undefined)??cropFromPlacement(layer,imagePlacement(layer.width,layer.height,aspect),aspect))
 const placement=imagePlacement(layer.width,layer.height,aspect,crop)
 const visible=cropFromPlacement(layer,placement,aspect)
 const left=`${visible.x*100}%`,right=`${(visible.x+visible.width)*100}%`
 const top=`${visible.y*100}%`,bottom=`${(visible.y+visible.height)*100}%`
 const minimum=imagePlacement(layer.width,layer.height,aspect)
 const factor=placement.width/minimum.width
 const maxFactor=Math.max(8,imagePlacement(layer.width,layer.height,aspect,layer.imageFillMode==='crop'?layer.imageCrop:undefined).width/minimum.width)
 const zoomImage=(change:(current:number)=>number)=>setCrop(current=>{
  const image=imagePlacement(layer.width,layer.height,aspect,current)
  const currentFactor=image.width/minimum.width
  const next=Math.min(maxFactor,Math.max(1,change(currentFactor)))
  const ratio=next/currentFactor
  return cropFromPlacement(layer,{
   x:layer.width/2+(image.x-layer.width/2)*ratio,
   y:layer.height/2+(image.y-layer.height/2)*ratio,
   width:image.width*ratio,height:image.height*ratio,
  },aspect)
 })
 useEffect(()=>{frame.current?.focus({preventScroll:true})},[])
 return <div className="canvas-crop-editor" ref={frame} tabIndex={-1} role="group" aria-label="裁切图片"
  onKeyDown={event=>{
   if(event.key==='Escape'||(event.key==='Enter'&&!(event.target instanceof HTMLButtonElement))){
    event.preventDefault();event.stopPropagation()
    if(event.key==='Escape')onCancel()
    else onConfirm(crop)
   }
  }}
  onWheel={event=>{
   if(!event.deltaY)return
   const unit=event.deltaMode===1?16:event.deltaMode===2?80:1
   const step=Math.min(.25,Math.max(-.25,-event.deltaY*unit/330))
   zoomImage(value=>value*Math.exp(step))
  }}
  onPointerDown={event=>event.stopPropagation()}
  onPointerMove={event=>event.stopPropagation()}
  onPointerUp={event=>event.stopPropagation()}
  onPointerCancel={event=>event.stopPropagation()}>
  <img className="canvas-crop-ghost" src={layer.image} alt="" aria-hidden="true" draggable={false} style={{
   left:`${placement.x/layer.width*100}%`,top:`${placement.y/layer.height*100}%`,
   width:`${placement.width/layer.width*100}%`,height:`${placement.height/layer.height*100}%`,
   opacity:.32*(layer.shapeFillOpacity??100)/100,
   clipPath:`polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left} ${top}, ${left} ${bottom}, ${right} ${bottom}, ${right} ${top}, ${left} ${top})`,
  }}/>
  <ImageFill layer={{...layer,imageFillMode:'crop',imageCrop:crop}}/>
  <div className="canvas-crop-target" onPointerDown={event=>{
   if(event.button!==0)return
   event.stopPropagation()
   frame.current?.focus({preventScroll:true})
   move.current={x:event.clientX,y:event.clientY,image:placement}
   event.currentTarget.setPointerCapture(event.pointerId)
  }} onPointerMove={event=>{
   if(!move.current)return
   const {x,y,image}=move.current
   const dx=(event.clientX-x)/zoom,dy=(event.clientY-y)/zoom
   const angle=(layer.rotation??0)*Math.PI/180
   setCrop(cropFromPlacement(layer,{
    ...image,x:image.x+(dx*Math.cos(angle)+dy*Math.sin(angle))*(layer.flippedX?-1:1),
    y:image.y+(dy*Math.cos(angle)-dx*Math.sin(angle))*(layer.flippedY?-1:1),
   },aspect,event.ctrlKey?0:6/zoom))
  }} onLostPointerCapture={()=>{move.current=null}}/>
  <div className="canvas-crop-controls" style={{'--canvas-crop-mirror':`scale(${layer.flippedX?-1:1}, ${layer.flippedY?-1:1})`} as CSSProperties}>
   <input type="range" aria-label="图片缩放" min={1} max={maxFactor} step={.01}
    value={factor} onChange={event=>{const value=Number(event.target.value);zoomImage(()=>value)}}/>
   <Button type="button" size="xs" variant="ghost" onClick={onCancel}>取消</Button>
   <Button type="button" size="xs" onClick={()=>onConfirm(crop)}>确定</Button>
  </div>
 </div>
}
function ImageFillPicker({layer,disabled,onChange,onReplace}:{layer:CanvasObject;disabled:boolean;
 onChange:(mode:ImageFillMode)=>void;onReplace?:(anchor:HTMLButtonElement)=>void}){
 return <Popover.Root>
  <Popover.Trigger asChild><button type="button" className="canvas-paint-color" aria-label="图片填充方式">
   {layer.image&&<img src={layer.image} alt=""/>}<span>图片</span>
  </button></Popover.Trigger>
  <Popover.Portal><Popover.Content className="canvas-image-fill-popover" aria-label="图片填充" side="left" align="start" sideOffset={8} collisionPadding={12}>
   <div className="canvas-fill-popover-header"><strong>图片填充</strong><Popover.Close asChild>
    <button type="button" className="canvas-paint-icon" aria-label="关闭图片填充"><X size={15}/></button>
   </Popover.Close></div>
   <Select label="填充方式" options={imageFillOptions} value={layer.imageFillMode??'fill'} disabled={disabled} onValueChange={value=>{
    const option=imageFillOptions.find(item=>item.value===value)
    if(option)onChange(option.value)
   }}/>
   {layer.image&&<div className="canvas-fill-preview" style={{aspectRatio:Math.max(1,layer.width)/Math.max(1,layer.height),width:`min(100%, ${180*Math.max(1,layer.width)/Math.max(1,layer.height)}px)`}}>
    <ImageFill layer={layer}/>
   </div>}
   {onReplace&&<Button size="xs" variant="outline" onClick={event=>onReplace(event.currentTarget)}>替换图片</Button>}
  </Popover.Content></Popover.Portal>
 </Popover.Root>
}
function LayerColorPicker({label,color,onColor}:{label:string;color:string;onColor:(value:string)=>void}){
 const [open,setOpen]=useState(false)
 const [draft,setDraft]=useState(color)
 const valid=/^#[0-9a-f]{6}$/i.test(draft)
 const confirm=()=>{
  if(!valid)return
  if(draft.toLowerCase()!==color.toLowerCase())onColor(draft.toLowerCase())
  setOpen(false)
 }
 return <Popover.Root open={open} onOpenChange={next=>{if(next)setDraft(color);setOpen(next)}}>
  <Popover.Trigger asChild>
   <button type="button" className="canvas-paint-color" aria-label={`${label}颜色`}>
    <span className="canvas-paint-swatch" style={{background:color}}/><span>{color.slice(1).toUpperCase()}</span>
   </button>
  </Popover.Trigger>
  <Popover.Portal><Popover.Content className="canvas-image-fill-popover canvas-color-popover"
   aria-label={`编辑${label}颜色`} side="left" align="start" sideOffset={8} collisionPadding={12}>
   <form onSubmit={event=>{event.preventDefault();confirm()}}>
    <div className="canvas-color-fields">
     <input type="color" aria-label="选择颜色" value={valid?draft:color} onChange={event=>setDraft(event.target.value)}/>
     <input aria-label="十六进制颜色" value={draft} maxLength={7} onChange={event=>setDraft(event.target.value)} spellCheck={false}/>
    </div>
    <div className="canvas-color-actions">
     <Popover.Close asChild><Button size="xs" type="button" variant="ghost">取消</Button></Popover.Close>
     <Button size="xs" type="submit" disabled={!valid}>确定</Button>
    </div>
   </form>
  </Popover.Content></Popover.Portal>
 </Popover.Root>
}
function LayerPaintRow({label,color,fillPicker,opacity,hidden,onColor,onOpacity,onToggle,onRemove}:{
 label:string;color:string;fillPicker?:ReactNode;opacity:number;hidden?:boolean
 onColor:(color:string)=>void;onOpacity:(value:number)=>void;onToggle:()=>void;onRemove:()=>void
}){
 return <div className="canvas-paint-row">
  <div className="canvas-paint-value">
   {fillPicker??<LayerColorPicker label={label} color={color} onColor={onColor}/>}
   <label className="canvas-paint-opacity">
    <CanvasNumberField label={`${label}不透明度`} value={opacity} onValueChange={value=>onOpacity(Math.max(0,Math.min(100,value)))}/>
    <span>%</span>
   </label>
  </div>
  <button type="button" className="canvas-paint-icon" aria-label={hidden?`显示${label}`:`隐藏${label}`} onClick={onToggle}>{hidden?<EyeOff size={15}/>:<Eye size={15}/>}</button>
  <button type="button" className="canvas-paint-icon" aria-label={`移除${label}`} onClick={onRemove}><Minus size={15}/></button>
 </div>
}
const hasLayerStroke=(object:CanvasObject,text:boolean)=>!(object.strokeRemoved??!(text||object.shape||object.shapeStroke))
const layerStrokeColor=(object:CanvasObject,text:boolean)=>object.shapeStroke??(text?'#8797a5':object.shape==='pen'?'#d3e0e5':object.shape?'#abb6bd':'#000000')
const layerStrokeOpacity=(object:CanvasObject,text:boolean)=>object.strokeOpacity??(text?23:100)
const defaultTextFill=(layer:CanvasObject)=>layer.textBackground&&!layer.fillHidden&&!layer.fillRemoved
 ?textColorForBackground(layer.textBackground,layer.shapeFillOpacity):'#f0f1f2'

function CanvasRulers({camera,zoom}:{camera:{x:number;y:number};zoom:number}){
 const ref=useRef<HTMLDivElement>(null),[size,setSize]=useState({width:0,height:0})
 useEffect(()=>{const node=ref.current;if(!node)return;const observer=new ResizeObserver(entries=>{const rect=entries[0]?.contentRect;if(rect)setSize({width:rect.width,height:rect.height})});observer.observe(node);return()=>observer.disconnect()},[])
 const scale=zoom/100,step=100,startX=Math.floor(((-camera.x/scale)-50)/step)*step,startY=Math.floor(((-camera.y/scale)-68)/step)*step
 const xs=Array.from({length:Math.ceil(size.width/(step*scale))+3},(_,i)=>startX+i*step),ys=Array.from({length:Math.ceil(size.height/(step*scale))+3},(_,i)=>startY+i*step)
 return <div ref={ref} className="canvas-rulers" aria-label="画布标尺"><div className="canvas-ruler-corner"/><div className="canvas-ruler-top">{xs.map(value=><span key={value} style={{left:camera.x+(value+50)*scale-18}}>{value}</span>)}</div><div className="canvas-ruler-left">{ys.map(value=><span key={value} style={{top:camera.y+(value+68)*scale-16}}>{value}</span>)}</div></div>
}

export type CanvasAgentSelection={id:string;name:string;kind:'image'|'text';canvasId:string;materialId?:string;previewUrl?:string}
export type CanvasAssetSkillSource={projectId:string;canvasId:string;objectId:string;objectName:string;materialId:string;assetId?:string;versionId?:string}
export type DirectorCanvasActions={
 addText:(text:string)=>boolean
 addArtifact:(reference:ArtifactMessageReference,title:string)=>boolean
 locate:(id:string)=>boolean
 readText:(id:string)=>string|undefined
 selectedProductionTask:(prompt:string)=>import('@/production/domain').PlanTaskReference|undefined
 locatePlan:(id:string)=>boolean
}

type CanvasWorkspaceProps=Props&{
 canvas:ReturnType<typeof useCanvasController>&{isSavePending?:()=>boolean;retrySave?:()=>void;discardChanges?:()=>Promise<boolean>}
 server?:{directorCanvasActions?:Ref<DirectorCanvasActions>;workflowNodes?:ProjectWorkflowNodes;workflowLocationRef?:Ref<(ids:string[])=>void>;onSelectCanvasNode?:(objectId:string)=>void;onAgentObjectSelect?:(object:CanvasAgentSelection|null)=>void;onAssetSkillSelection?:(source:CanvasAssetSkillSource|null,hint?:string)=>void;onRegenerateCharacterDirection?:(input:{canvasId:string;groupId:string;sourceAssetId?:string;sourceAssetVersionId?:string;sourceCanvasObjectId?:string;outputAssetId:string;baseVersionId:string;direction:string;notes:string})=>Promise<void>;onAdoptCharacterDirection?:(input:{canvasId:string;groupId:string;outputAssetId:string;direction:string;versionId:string})=>Promise<void>;onDropWorkflow?:(id:string,position:{x:number;y:number})=>void;directDraft?:boolean;draftStatus?:ReactNode;draftFeedback?:ReactNode;onRemoveBackground:(objectId:string,expectedRevision:number)=>Promise<ConnectionCanvas>;onTextToImage?:(objectId:string,expectedRevision:number)=>Promise<ConnectionCanvas>;onGenerateImage:(prompt:string,referenceObjectId?:string)=>Promise<void>;onRefreshGenerationSources?:()=>Promise<void>;pendingGeneration?:string;onRecoverGeneration?:()=>Promise<string>;onGenerateOutput?:(output:CanvasOutputRequest,type:'image'|'text',prompt:string)=>Promise<string|void>;onGeneratedCanvasSaved:(data:ConnectionCanvas)=>Promise<void>;onImageAction:(image:{id:string;name:string;width:number;height:number},action:CanvasImageAction,prompt?:string,includeReference?:boolean)=>Promise<void>;onApplyWorkflow?:(object:CanvasObject,analysis:WorkflowApplyAnalysis,anchors?:WorkflowVisualAnchorSelection)=>Promise<string|void>;visualAnchors?:ProjectVisualAnchorsController;onAddToOutput?:(ids:string[],opener:HTMLElement|null)=>void;imageModelControl:ReactNode;director:ReactNode;directorHistory?:ReactNode;aiToolItems?:ReactNode;openDirector:boolean;directorKey?:string;canEdit:boolean;execution:ReactNode;error?:string;projection?:import('@/services/workflow/canvas-execution').RunDetail|null;onDirectorToggle?:(open:boolean)=>void}
}
/** The canvas behind its own error boundary, so a canvas or play crash returns to the canvas instead of blanking the workspace. */
export function CanvasWorkspaceView(props:CanvasWorkspaceProps){
 return <CanvasErrorBoundary>{slot=><CanvasWorkspaceContent {...props} {...slot}/>}</CanvasErrorBoundary>
}
function CanvasWorkspaceContent({project,onNavigate,canvas,server,onPlayModeChange,notice}:CanvasWorkspaceProps&{onPlayModeChange?:(playing:boolean)=>void;notice?:string}){
 const [textImageId,setTextImageId]=useState<string|null>(null)
 const [importingImages,setImportingImages]=useState(false)
 const imageImportRequest=useRef<object|null>(null)
 const canEdit=(server?.canEdit??true)&&!textImageId&&!importingImages&&canvas.saveState!=='Error'&&canvas.saveState!=='Conflict'&&!(canvas.saveState==='Saving'&&canvas.error)
 useEffect(()=>{
  setImportingImages(false)
  return()=>{imageImportRequest.current=null}
 },[project.id,canvas.document?.id])
 useEffect(()=>{
  if(!server?.directDraft)return
  const warn=(event:BeforeUnloadEvent)=>{
   if(!document.querySelector<HTMLTextAreaElement>('.canvas-text-draft')?.value.trim())return
   event.preventDefault()
   event.returnValue=''
  }
  window.addEventListener('beforeunload',warn)
  return ()=>window.removeEventListener('beforeunload',warn)
 },[server?.directDraft])

 const projectMetadata=[project.genre,project.style].filter(Boolean).join(' · ')
 const [objects,setObjects]=useState<CanvasObject[]>([])
 const [characterPreviewGroupId,setCharacterPreviewGroupId]=useState<string|null>(null)
 const [aiToolsMenuOpen,setAiToolsMenuOpen]=useState(false)
 const [actionsMenuOpen,setActionsMenuOpen]=useState(false)
 const [storageError,setStorageError]=useState('')
 const [selected,setSelected]=useState<string[]>([])
 const lastProjectId=useRef(project.id),lastDocumentId=useRef<string|null>(null)
 const isSavePending=canvas.isSavePending
 const waitingForSave=['Pending','Saving','Creating','Error','Conflict'].includes(canvas.saveState)
 useEffect(()=>{
  setStorageError(canvas.error)
  if(waitingForSave||isSavePending?.())return
  if(canvas.status==='loading'){setPast([]);setFuture([])}
  if(canvas.status!=='ready')return
  const projectChanged=lastProjectId.current!==project.id
  const documentChanged=!!lastDocumentId.current&&lastDocumentId.current!==canvas.document?.id
  if(projectChanged||documentChanged){setPast([]);setFuture([]);setAgentTaskResult(null)}
  lastProjectId.current=project.id
  lastDocumentId.current=canvas.document?.id??null
  const saved=resolveSnapshotIds(canvas.objects,canvas.objectIdMap)
  const gesture=drag.current
  let visible=saved
  if(!projectChanged&&!documentChanged&&gesture&&gesture.mode!=='pan'){
   const aliases=canvas.objectIdMap
   const projectGesture=(after:CanvasObject[])=>historyObjects(saved,{before:gesture.before,after},false,aliases)
   if(gesture.changed)visible=projectGesture(objectsRef.current)
   if(gesture.resizeBefore)gesture.resizeBefore=projectGesture(gesture.resizeBefore)
   gesture.before=saved
   gesture.ids=gesture.ids.map(id=>aliases[id]??id)
   if(gesture.clickObjectId)gesture.clickObjectId=aliases[gesture.clickObjectId]??gesture.clickObjectId
  }
  setObjects(visible);objectsRef.current=visible
  const ids=new Set(saved.map(object=>object.id))
  setSelected(current=>projectChanged?[]:current.map(id=>canvas.objectIdMap[id]??id).filter(id=>ids.has(id)))
  setFocusedGameId(current=>projectChanged?null:current?canvas.objectIdMap[current]??current:null)
 },[project.id,canvas.document?.id,canvas.error,canvas.objects,canvas.objectIdMap,canvas.status,waitingForSave,isSavePending])
 const [tool,setTool]=useState<'select'|'hand'|'pen'|'rectangle'|'ellipse'|'frame'|'text'>('select')
 const [spaceHandActive,setSpaceHandActive]=useState(false)
 const handMode=tool==='hand'||spaceHandActive
 const drawingTool=tool!=='select'&&tool!=='hand'&&!spaceHandActive
 const [isPanning,setIsPanning]=useState(false)
 const [shapeDraft,setShapeDraft]=useState<CanvasObject|null>(null)
 const shapeDraftRef=useRef<CanvasObject|null>(null)
 const shapeDrawing=useRef<{shape:'rectangle'|'ellipse'|'frame'|'text';x:number;y:number}|null>(null)
 const [textDraft,setTextDraft]=useState<{object:CanvasObject;projectId:string;documentId:string|undefined}|null>(null)
 const cancelTextDraft=useRef(false)
 const [editingTextId,setEditingTextId]=useState<string|null>(null)
 const cancelTextEdit=useRef(false)
 const selectedIconGradientId=useId()
 const [rulersOn,setRulersOn]=useState(true)
 const selectedBoardTask=useRef<{planId:string;taskId:string}|null>(null)
 const [batchStatusHost,setBatchStatusHost]=useState<HTMLDivElement|null>(null)
 const [boardPlans,setBoardPlans]=useState<CanvasPlan[]>([])
 const [zoom,setZoom]=useState(100)
 const [zoomDraft,setZoomDraft]=useState('100')
 const zoomRef=useRef(zoom);zoomRef.current=zoom
 const [camera,setCamera]=useState(()=>({x:window.innerWidth>1000?215:35,y:30}))
 const cameraRef=useRef(camera);cameraRef.current=camera
 /** Declared before the play callbacks: they read it while rendering, and a ref declared later is still in its TDZ then. */
 const boardRef=useRef<HTMLDivElement>(null)
 const workspaceStateKey=canvas.readyProjectId===project.id&&canvas.document?.id?canvasWorkspaceStateKey(project.id,canvas.document.id):null
 const [hydratedWorkspaceStateKey,setHydratedWorkspaceStateKey]=useState<string|null>(null)
 const pointerRef=useRef<{x:number;y:number}|null>(null)
 const pendingViewportRef=useRef<CanvasViewport|null>(null)
 const viewportFrameRef=useRef<number|null>(null)
 const viewportSlideRef=useRef<number|null>(null)
 const hadSavedWorkspaceStateRef=useRef<{key:string;hadSaved:boolean}|null>(null)
 const userAdjustedViewportRef=useRef(false)
 const revealedGenerationRuns=useRef<{projectId:string;canvasId:string;pending:Set<string>;saved:Set<string>;hasSnapshot:boolean}|null>(null)
 const [panel,setPanel]=useState<CanvasPanel>(()=>server?.openDirector?'agent':'info')
 const [flowList,setFlowList]=useState<HTMLDivElement|null>(null)
 const [workflowUpgradePanel,setWorkflowUpgradePanel]=useState<HTMLDivElement|null>(null)
 const [bindingDefinitionId,setBindingDefinitionId]=useState('')
 const [bindingNodeId,setBindingNodeId]=useState('')
 const [bindingBusy,setBindingBusy]=useState(false)
 const [view,setView]=useState<CanvasView>('canvas')
 const [canvasMode,setCanvasMode]=useState<'orchestration'|'playable'>('orchestration')
 const [playableHeroId,setPlayableHeroId]=useState<string|null>(null)
 const [playableRender,setPlayableRender]=useState<{x:number;y:number;facing:SequenceFacing;action:'idle'|'move'|'action';frameIndex:number}|null>(null)
 const [playableAutoStatus,setPlayableAutoStatus]=useState<'idle'|'generating'|'ready'|'fallback'>('idle')
 const [playableFrameUrls,setPlayableFrameUrls]=useState<Record<string,string>>({})
 const [sequenceModalState,setSequenceModalState]=useState<{objectId:string;opener:HTMLElement|null}|null>(null)
 const playableCharRef=useRef<PlayableCharacterState|null>(null)
 const playableSpawnRef=useRef<{heroId:string;x:number;y:number;width:number;height:number;camera:{x:number;y:number}}|null>(null)
 const playableKeysRef=useRef<Set<string>>(new Set())
 const [playEpoch,setPlayEpoch]=useState(0)
 useEffect(()=>{onPlayModeChange?.(canvasMode==='playable')},[canvasMode,onPlayModeChange])
 const playableHero=useMemo(()=>playableHeroId?objects.find(o=>o.id===playableHeroId)??null:null,[objects,playableHeroId])
 const projectPlayContext=useMemo(()=>{
  const textNotes=objects.filter(o=>o.text?.trim()).map(o=>`${o.name} ${o.text}`).join(' ')
  return [project.name,project.genre,project.style,textNotes].filter(Boolean).join(' ')
 },[objects,project.genre,project.name,project.style])
 const sequenceServer=Boolean(server&&!server.directDraft)
 const pixelArt=isPixelArtStyle(project.style,project.genre,project.description)
 const {jobs:sequenceJobMap,byId:sequenceJobsById,jobsFor:sequenceJobsFor,start:startSequenceJobRequest,resume:resumeSequenceJobRequest,cancel:cancelSequenceJobRequest,refreshAsset:refreshSequenceJobs}=useSequenceFrameJobs(project.id,sequenceServer)
 const {project:projectViewpoint,profiles:sequenceProfiles,infer:inferSequenceProfile,choose:chooseSequencePerspective}=useSequenceViewpoint(project.id,sequenceServer)
 const projectPerspective=projectViewpoint?.perspective
 /** One answer for both entry points: project perspective (model or user, remembered per project), then local hints. */
 const resolveObjectPlayConfig=useCallback((object:CanvasObject)=>{
  const imgEl=boardRef.current?.querySelector<HTMLImageElement>(`[data-canvas-object-id="${CSS.escape(object.id)}"] .canvas-image-fill img`)
  const visual=analyzeCharacterImageElement(imgEl)
  const profile=sequenceProfiles[object.id]
  const inferred=inferCharacterPlayConfig({
   projectContext:projectPlayContext,
   layerName:object.name,
   layerCaption:object.caption,
   layerSource:object.source,
   width:object.width,
   height:object.height,
   flippedX:object.flippedX,
   persistedPerspective:projectPerspective??object.playPerspective,
   persistedFacing:object.playFacing,
   visualFacingHint:profile?.facing??visual.visualFacingHint,
   visualPerspectiveHint:visual.visualPerspectiveHint,
  })
  return {...inferred,mirrored:profile?.symmetric??true}
 },[projectPerspective,projectPlayContext,sequenceProfiles])
 const ensureSequenceProfile=useCallback((object:CanvasObject)=>inferSequenceProfile({assetId:object.id,referenceMaterialId:object.material?.id,context:projectPlayContext}),[inferSequenceProfile,projectPlayContext])
 const playableConfig=useMemo(()=>playableHero?resolveObjectPlayConfig(playableHero):null,[playableHero,resolveObjectPlayConfig])
 const sequenceModalObjectId=sequenceModalState?.objectId
 useEffect(()=>{
  // Opening the sequence dialog looks at the character once (perspective, symmetry) so the plan line shows real numbers.
  const target=sequenceModalObjectId&&sequenceServer?objectsRef.current.find(o=>o.id===sequenceModalObjectId):undefined
  if(!target)return
  void ensureSequenceProfile(target)
  void refreshSequenceJobs(target.id).catch(()=>undefined)
 },[ensureSequenceProfile,refreshSequenceJobs,sequenceModalObjectId,sequenceServer])
 const [playableJobId,setPlayableJobId]=useState<string|null>(null)
 const startSequenceJob=useCallback(async(object:CanvasObject,view:{perspective:SequencePerspective;facing:SequenceFacing},only?:{direction:SequenceDirection;action:SequenceSheetAction})=>{
  // Mirroring is decided on the server from the character profile, so look at the character first (cached after once).
  await ensureSequenceProfile(object)
  const existing=sequenceJobsFor(object.id).find(job=>job.perspective===view.perspective)
  // Redrawing one action reuses the current job when it has the same layout; otherwise the canvas frames seed a new one.
  if(only&&existing&&existing.id===object.sequenceFrames?.jobId&&!isSequenceJobActive(existing))return resumeSequenceJobRequest(existing.id,only)
  return startSequenceJobRequest({assetId:object.id,anchorId:object.material?.id??object.id,perspective:view.perspective,facing:view.facing,appearanceHint:object.name,referenceMaterialId:object.material?.id,
   ...(only?{only,seed:sequenceSeedFromFrames(object.sequenceFrames)}:{})})
 },[ensureSequenceProfile,resumeSequenceJobRequest,sequenceJobsFor,startSequenceJobRequest])
 const settledSequenceJobs=useRef(new Map<string,string>())
 useEffect(()=>{
  // Server results flow into the canvas object, also after a reload or when the job finished while the page was closed.
  // Only the job of the character's current perspective is applied, so frames of the other perspective never overwrite it.
  let changed=false
  const next=objectsRef.current.map(object=>{
   const perspective=projectPerspective??object.playPerspective
   const job=perspective?sequenceJobsFor(object.id).find(item=>item.perspective===perspective):sequenceJobMap[object.id]
   if(!canEdit||!job||!shouldApplySequenceJob(object.sequenceFrames,job))return object
   changed=true
   const spriteSheet=object.sequenceFrames?.jobId===job.id&&object.sequenceFrames.spriteSheetAssetId?{spriteSheetAssetId:object.sequenceFrames.spriteSheetAssetId}:{}
   return {...object,sequenceFrames:{...job.result!,...spriteSheet}}
  })
  if(changed){objectsRef.current=next;setObjects(next);canvas.persist(next)}
  for(const job of Object.values(sequenceJobsById)){
   const previous=settledSequenceJobs.current.get(job.id)
   settledSequenceJobs.current.set(job.id,job.state)
   if(!previous||previous===job.state||isSequenceJobActive(job)||job.state==='cancelled')continue
   const name=objectsRef.current.find(object=>object.id===job.assetId)?.name??'角色'
   setMessage(job.state==='succeeded'?`${name} 的序列帧已生成`:`${name} 的序列帧未全部完成：${job.error??'请继续生成'}`)
  }
 },[canEdit,canvas,projectPerspective,sequenceJobMap,sequenceJobsById,sequenceJobsFor])
 const playableJob=playableJobId?sequenceJobsById[playableJobId]:undefined
 /** Frames the playing hero uses: the canvas copy when it matches the perspective, otherwise the server result (e.g. not saved for lack of edit rights). */
 const playableFrames=useMemo(()=>{
  if(!playableHero||!playableConfig)return undefined
  const perspective=playableConfig.perspective
  if(playableHero.sequenceFrames?.perspective===perspective&&(isSequenceFramesComplete(playableHero.sequenceFrames,perspective)||!playableJob))return playableHero.sequenceFrames
  const job=playableJob?.perspective===perspective&&playableJob.result?playableJob:sequenceJobsFor(playableHero.id).find(item=>item.perspective===perspective&&item.result)
  return job?.result??(playableHero.sequenceFrames?.perspective===perspective?playableHero.sequenceFrames:undefined)
 },[playableConfig,playableHero,playableJob,sequenceJobsFor])
 useEffect(()=>{
  if(playableAutoStatus!=='generating'||!playableHero||!playableConfig)return
  if(isSequenceFramesComplete(playableFrames,playableConfig.perspective)){setPlayableAutoStatus('ready');return}
  if(playableJob&&isSequenceJobSettled(playableJob)&&playableJob.state!=='cancelled'){setPlayableAutoStatus('fallback');if(playableJob.state==='failed')setMessage(`序列帧生成未完成：${playableJob.error??'请重试'}`)}
 },[playableAutoStatus,playableConfig,playableFrames,playableHero,playableJob])
 /**
  * Makes sure the hero has frames for the perspective: reuse finished frames (canvas or server), keep watching a running
  * job, continue a stopped or failed one (only missing sheets are drawn), or start a new job.
  */
 const playableRequest=useRef(0)
 const ensurePlayableFrames=useCallback(async(hero:CanvasObject,forced?:SequencePerspective)=>{
  const request=++playableRequest.current
  const current=()=>request===playableRequest.current
  const known=forced??projectPerspective
  if(known&&isSequenceFramesComplete(hero.sequenceFrames,known)){setPlayableAutoStatus('ready');return}
  if(!sequenceServer){setPlayableAutoStatus(isSequenceFramesComplete(hero.sequenceFrames,resolveObjectPlayConfig(hero).perspective)?'ready':'fallback');return}
  setPlayableJobId(null)
  setPlayableAutoStatus('generating')
  try{
   const answer=await ensureSequenceProfile(hero)
   const local=resolveObjectPlayConfig(hero)
   const perspective=forced??projectPerspective??answer?.perspective??local.perspective
   const facing=hero.playFacing??(answer?.facing?(hero.flippedX?(answer.facing==='left'?'right':'left'):answer.facing):local.facing)
   if(!current())return
   if(isSequenceFramesComplete(hero.sequenceFrames,perspective)){setPlayableAutoStatus('ready');return}
   const jobs=await refreshSequenceJobs(hero.id).catch(()=>sequenceJobsFor(hero.id))
   if(!current())return
   const pick=pickSequenceJob(jobs,perspective)
   if(pick?.kind==='reuse'){
    // Finished on the server but never written to the canvas (e.g. no edit rights then): use it instead of drawing again.
    if(canEdit){const latest=objectsRef.current.map(o=>o.id===hero.id?{...o,sequenceFrames:pick.job.result!}:o);objectsRef.current=latest;setObjects(latest);canvas.persist(latest)}
    setPlayableJobId(pick.job.id);setPlayableAutoStatus('ready');return
   }
   if(pick?.kind==='watch'){setPlayableJobId(pick.job.id);return}
   if(!canEdit){setPlayableAutoStatus('fallback');return}
   if(!hero.playFacing){const latest=objectsRef.current.map(o=>o.id===hero.id?{...o,playFacing:facing}:o);objectsRef.current=latest;setObjects(latest);canvas.persist(latest)}
   const job=pick?.kind==='resume'?await resumeSequenceJobRequest(pick.job.id):await startSequenceJob(hero,{perspective,facing})
   if(current())setPlayableJobId(job.id)
  }catch(error){
   if(!current())return
   setPlayableAutoStatus('fallback');setMessage(error instanceof Error?`序列帧生成失败：${error.message}`:'序列帧生成失败，请重试')
  }
 },[canEdit,canvas,ensureSequenceProfile,projectPerspective,refreshSequenceJobs,resolveObjectPlayConfig,resumeSequenceJobRequest,sequenceJobsFor,sequenceServer,startSequenceJob])
 const startInPlacePlay=useCallback((hero:CanvasObject)=>{
  const inferred=resolveObjectPlayConfig(hero)
  setSequenceModalState(null)
  setCropEditor(null)
  setImageAction(null)
  setSelected([hero.id])
  playableSpawnRef.current={heroId:hero.id,x:hero.x,y:hero.y,width:hero.width,height:hero.height,camera:{...cameraRef.current}}
  playableCharRef.current={x:hero.x,y:hero.y,width:hero.width,height:hero.height,vx:0,vy:0,grounded:false,facing:inferred.facing,action:'idle',actionTimer:0}
  setPlayableRender({x:hero.x,y:hero.y,facing:inferred.facing,action:'idle',frameIndex:0})
  setPlayableHeroId(hero.id)
  onPlayModeChange?.(true)
  setCanvasMode('playable')
  setPlayEpoch(value=>value+1)
  boardRef.current?.focus({preventScroll:true})
  void ensurePlayableFrames(hero)
 },[ensurePlayableFrames,onPlayModeChange,resolveObjectPlayConfig])
 const exitInPlacePlay=useCallback(()=>{
  const spawn=playableSpawnRef.current
  if(spawn){
   setCameraPosition(spawn.camera.x,spawn.camera.y)
   const currentHero=objectsRef.current.find(o=>o.id===spawn.heroId)
   if(currentHero&&(currentHero.x!==spawn.x||currentHero.y!==spawn.y||currentHero.width!==spawn.width||currentHero.height!==spawn.height)){
    const restored=objectsRef.current.map(o=>o.id===spawn.heroId?{...o,x:spawn.x,y:spawn.y,width:spawn.width,height:spawn.height}:o)
    objectsRef.current=restored;setObjects(restored)
   }
  }
  const hadAutoReady=playableAutoStatus==='ready'
  playableRequest.current++
  playableCharRef.current=null
  playableSpawnRef.current=null
  playableKeysRef.current.clear()
  setPlayableRender(null)
  setPlayableHeroId(null)
  setCanvasMode('orchestration')
  if(hadAutoReady)setMessage('序列帧已就绪，可点击右侧「序列帧 / 精灵图」图标查看与导出')
 },[playableAutoStatus])
 /** Stops the server job (the sheet being drawn still finishes and is kept) and leaves play; next play only draws what is missing. */
 const cancelPlayableGeneration=useCallback(async()=>{
  const job=playableJob
  exitInPlacePlay()
  if(!job||!isSequenceJobActive(job))return
  try{await cancelSequenceJobRequest(job.id);setMessage('已停止生成，已画好的序列帧会保留')}
  catch(error){setMessage(error instanceof Error?`停止失败：${error.message}`:'停止失败，请重试')}
 },[cancelSequenceJobRequest,exitInPlacePlay,playableJob])
 const restartInPlacePlay=useCallback(()=>{
  const spawn=playableSpawnRef.current
  if(spawn&&playableHero){
   const inferred=resolveObjectPlayConfig(playableHero)
   playableCharRef.current={x:spawn.x,y:spawn.y,width:spawn.width,height:spawn.height,vx:0,vy:0,grounded:false,facing:inferred.facing,action:'idle',actionTimer:0}
   setPlayableRender({x:spawn.x,y:spawn.y,facing:inferred.facing,action:'idle',frameIndex:0})
   setCameraPosition(spawn.camera.x,spawn.camera.y)
  }
  setPlayEpoch(value=>value+1)
 },[playableHero,resolveObjectPlayConfig])
 useEffect(()=>{
  const open=()=>{
   const target=objectsRef.current.find(o=>selected.includes(o.id)&&isImageLayer(o))??objectsRef.current.find(o=>isImageLayer(o))
   if(target)startInPlacePlay(target)
   else setCanvasMode('playable')
  }
  window.addEventListener('forge-open-playable-world',open)
  return()=>window.removeEventListener('forge-open-playable-world',open)
 },[selected,startInPlacePlay])
 useEffect(()=>{
  if(canvasMode!=='playable'||!playableFrames)return
  const allRefs=Object.values(playableFrames.actions).flatMap(a=>a.frameIds)
  const missing=allRefs.filter(ref=>ref&&!playableFrameUrls[ref])
  if(!missing.length)return
  let cancelled=false
  void Promise.all(missing.map(async ref=>{
   if(!ref.startsWith('material:'))return [ref,ref] as const
   try{return [ref,await getMaterialDisplayUrl({projectId:project.id,materialId:ref.slice('material:'.length),mediaType:'image/png'})] as const}
   catch{return [ref,''] as const}
  })).then(entries=>{
   if(cancelled)return
   setPlayableFrameUrls(prev=>{const next={...prev};for(const [r,u] of entries)if(u)next[r]=u;return next})
  })
  return()=>{cancelled=true}
 },[canvasMode,playableFrameUrls,playableFrames,project.id])
 useEffect(()=>{
  if(canvasMode!=='playable'||!playableHeroId||!playableConfig)return
  const down=(e:KeyboardEvent)=>{
   const target=e.target instanceof Element?e.target:null
   if(target?.closest('input,textarea,select,[contenteditable=true]'))return
   if(e.key==='Escape'){e.preventDefault();exitInPlacePlay();return}
   const key=e.key.toLowerCase()
   if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' ','j','enter'].includes(key)){
    e.preventDefault()
    playableKeysRef.current.add(key)
   }
  }
  const up=(e:KeyboardEvent)=>{playableKeysRef.current.delete(e.key.toLowerCase())}
  const blur=()=>{playableKeysRef.current.clear()}
  window.addEventListener('keydown',down)
  window.addEventListener('keyup',up)
  window.addEventListener('blur',blur)
  let raf=0,last=performance.now(),animClock=0
  const tick=(now:number)=>{
   const dt=Math.min(0.05,Math.max(0.001,(now-last)/1000))
   last=now
   animClock+=dt
   const current=playableCharRef.current
   const spawn=playableSpawnRef.current
   if(current&&spawn){
    const keys=playableKeysRef.current
    const input:PlayableInput={
     left:keys.has('a')||keys.has('arrowleft'),
     right:keys.has('d')||keys.has('arrowright'),
     up:keys.has('w')||keys.has('arrowup'),
     down:keys.has('s')||keys.has('arrowdown'),
     jump:keys.has(' ')||keys.has('w')||keys.has('arrowup'),
     action:keys.has('j')||keys.has('enter')||(playableConfig.perspective==='topdown'&&keys.has(' ')),
    }
    const colliders=extractWorldColliders(objectsRef.current,playableHeroId)
    const stepped=stepPlayableCharacter(current,input,colliders,{
     perspective:playableConfig.perspective,
     dt,
     fallbackGroundY:spawn.y+spawn.height,
    })
    playableCharRef.current=stepped
    const board=boardRef.current
    if(board){
     const followed=computePlayableCameraFollow({
      heroX:stepped.x,heroY:stepped.y,heroWidth:stepped.width,heroHeight:stepped.height,
      cameraX:cameraRef.current.x,cameraY:cameraRef.current.y,zoom:zoomRef.current,
      viewportWidth:board.clientWidth,viewportHeight:board.clientHeight,dt,
     })
     if(followed)setCameraPosition(followed.x,followed.y)
    }
    const fps=stepped.action==='action'?12:stepped.action==='move'?10:5
    setPlayableRender({x:stepped.x,y:stepped.y,facing:stepped.facing,action:stepped.action,frameIndex:Math.floor(animClock*fps)})
   }
   raf=requestAnimationFrame(tick)
  }
  raf=requestAnimationFrame(tick)
  return()=>{
   cancelAnimationFrame(raf)
   window.removeEventListener('keydown',down)
   window.removeEventListener('keyup',up)
   window.removeEventListener('blur',blur)
  }
 },[canvasMode,exitInPlacePlay,playableConfig,playableHeroId])
 const playableObjects=objects.filter(object=>object.gameHtml)
 const rulersVisible=view==='canvas'&&rulersOn
 const [leftPanelWidth,setLeftPanelWidth]=useState(280)
 const [rightPanelWidth,setRightPanelWidth]=useState(280)
 const [layersOpen,setLayersOpen]=useState(()=>window.innerWidth>1000)
 const [resourcesOpen,setResourcesOpen]=useState(false)
 const showResources=()=>{setResourcesOpen(true);setView('canvas');setResourceError('');if(window.innerWidth<=800)setInspectorOpen(false)}
 const showLayers=()=>{setResourcesOpen(false);setLayersOpen(true);if(window.innerWidth<=800)setInspectorOpen(false)}
 const [resourceQuery,setResourceQuery]=useState('')
 const [resourceSelection,setResourceSelection]=useState<string[]>([])
 const [resourceError,setResourceError]=useState('')
 const [addingResources,setAddingResources]=useState(false)
 const resourceDrag=useRef<string[]>([])
 const resourceRequest=useRef<AbortController|null>(null)
 const [replaceImageOpen,setReplaceImageOpen]=useState(false)
 const [imageReplaceObjectId,setImageReplaceObjectId]=useState<string|null>(null)
 const [removedResources,setRemovedResources]=useState<Record<string,{ids:string[];revision:number}>>({})
 const removal=removedResources[project.id]
 const canLoadServerResources=Boolean(server&&(!server.directDraft||canvas.document?.revision))
 const serverResources=useCanvasResources(project.id,canLoadServerResources,removal?.revision??0)
 const pendingRemoval=serverResources?.revision===(removal?.revision??0)?undefined:removal?.ids
 const resourceItems:CanvasResource[]=(server?serverResources?.items??[]:canvas.materials).filter(item=>!pendingRemoval?.includes(item.assetId))
 const [resourceDelete,setResourceDelete]=useState<{projectId:string;items:CanvasResource[];fromImage?:boolean}|null>(null)
 const [deletingResources,setDeletingResources]=useState(false)
 const [resourceDeleteError,setResourceDeleteError]=useState('')
 const deleteRequest=useRef(false)
 const resourceDisabled=!canEdit||view!=='canvas'||canvas.saveState!=='Saved'||addingResources
 useEffect(()=>()=>resourceRequest.current?.abort(),[project.id,canvas.document?.id])
 const [inspectorOpen,setInspectorOpen]=useState(()=>!!server?.openDirector||window.innerWidth>1000)
 const [narrowCanvas,setNarrowCanvas]=useState(()=>window.matchMedia('(max-width: 800px)').matches)
 useEffect(()=>{
  const narrow=window.matchMedia('(max-width: 800px)')
  const syncWidth=()=>setNarrowCanvas(narrow.matches)
  narrow.addEventListener('change',syncWidth)
  return()=>narrow.removeEventListener('change',syncWidth)
 },[])
 useEffect(()=>{
  if(!inspectorOpen||!narrowCanvas)return
  setLayersOpen(false)
  setResourcesOpen(false)
 },[inspectorOpen,narrowCanvas])
 useEffect(()=>{if(server?.openDirector){setPanel('agent');setInspectorOpen(true);if(window.innerWidth<=800)setLayersOpen(false)}},[server?.openDirector,server?.directorKey])
 const openPanel=(next:'properties'|'generate'|'compare'|'agent'|'workflow')=>{setPanel(next);setInspectorOpen(true);server?.onDirectorToggle?.(next==='agent');if(window.innerWidth<=800)setLayersOpen(false)}
 const toggleLayers=()=>{if(resourcesOpen){setResourcesOpen(false);setLayersOpen(true);return}if(!layersOpen&&window.innerWidth<=800)setInspectorOpen(false);setLayersOpen(!layersOpen)}
 const openSelectionPanel=()=>{if((panel!=='workflow'&&panel!=='agent')||!inspectorOpen)openPanel('properties')}
 const lastAgentSelection=useRef('')
 const selectSingleObject=(id:string)=>{
  lastAgentSelection.current=''
  setSelected([id])
  server?.onSelectCanvasNode?.(id)
 }
 const toggleInspector=()=>{if(server){if(inspectorOpen&&panel==='properties'){setInspectorOpen(false)}else openPanel('properties');return}if(!inspectorOpen&&window.innerWidth<=800)setLayersOpen(false);setInspectorOpen(!inspectorOpen)}
 const [composerOpen,setComposerOpen]=useState(false)
 const [imageSubmitting,setImageSubmitting]=useState(false)
 const [prompt,setPrompt]=useState('')
 const [reference,setReference]=useState<string[]>([])
 const [generationType,setGenerationType]=useState('角色概念')
 const [frame,setFrame]=useState('1024 × 1024')
 const [progress,setProgress]=useState<number|null>(null)
 const [message,setMessage]=useState(notice??'')
 const [agentPrompt,setAgentPrompt]=useState('将选中的画布对象整齐排列。')
 const [agentPreview,setAgentPreview]=useState(false)
 const [saveOpen,setSaveOpen]=useState(false)
 const [applyWorkflowOpen,setApplyWorkflowOpen]=useState(false)
 const [applyingWorkflow,setApplyingWorkflow]=useState(false)
 const [applyWorkflowError,setApplyWorkflowError]=useState('')
 const [imageChoice,setImageChoice]=useState('')
 const [imageUploading,setImageUploading]=useState(false)
 const [imageUploadError,setImageUploadError]=useState('')
 const imageFileRef=useRef<HTMLInputElement>(null)
 const [fileImportError,setFileImportError]=useState('')
 const [fileDragActive,setFileDragActive]=useState(false)
 const [saveTarget,setSaveTarget]=useState('new')
 const [saveName,setSaveName]=useState('')
 const [saveType,setSaveType]=useState('角色')
 const [saveCategory,setSaveCategory]=useState('graphics')
 const [saved,setSaved]=useState(false)
 const [assetMarks,setAssetMarks]=useState<Record<string,CanvasResource>>({})
 const [imageAction,setImageAction]=useState<{id:string;offset:number;left:boolean}|null>(null)
 const [removingBackground,setRemovingBackground]=useState(false)
 const imageActionRequest=useRef(false)
 const [assetSaving,setAssetSaving]=useState(false)
 const [agentSubmitting,setAgentSubmitting]=useState(false)
 const [gamePrompt,setGamePrompt]=useState(()=>sessionStorage.getItem('forge.canvas.prototype-prompt')||'')
 const [focusedGameId,setFocusedGameId]=useState<string|null>(null)
 const [gameGenerating,setGameGenerating]=useState(false)
 const localMessagesRef=useRef<HTMLDivElement>(null)
 const [gameConversation,setGameConversation]=useState<{role:'user'|'assistant';text:string;state?:'pending'|'error'}[]>([])
 useEffect(()=>{const list=localMessagesRef.current;if(list)list.scrollTop=list.scrollHeight},[gameConversation])
 const prototypeStarted=useRef(false)
 const [agentTaskResult,setAgentTaskResult]=useState<{taskId:string;runId:string;status:string;assetId:string|null;sourceObjectId:string}|null>(null)
 const [past,setPast]=useState<CanvasHistory[]>([])
 const [future,setFuture]=useState<CanvasHistory[]>([])
 const modalOpener=useRef<HTMLElement|null>(null)
 const closeCanvasDialog=(event:Event)=>restoreDialogFocus(event,modalOpener.current,boardRef.current)
 const workspaceRef=useRef<HTMLDivElement>(null)
 useLayoutEffect(()=>{
  if(editingTextId)boardRef.current?.querySelector<HTMLElement>('.canvas-text-edit[contenteditable="plaintext-only"]')?.focus({preventScroll:true})
 },[editingTextId])
 const hoverDotsRef=useRef<DotMatrixHandle>(null)
 useEffect(()=>{setZoomDraft(String(Number(zoom.toFixed(2))))},[zoom])
 const setCameraPosition=(x:number,y:number)=>{const next={x,y};cameraRef.current=next;setCamera(next)}
 const writeViewport=({x,y,zoom}:CanvasViewport)=>{
  zoomRef.current=zoom
  setZoom(zoom)
  setCameraPosition(x,y)
 }
 useEffect(()=>{
  userAdjustedViewportRef.current=false
 },[project.id,canvas.document?.id])
 useEffect(()=>{
  if(!workspaceStateKey){setHydratedWorkspaceStateKey(null);return}
  if(canvas.status!=='ready'||hydratedWorkspaceStateKey===workspaceStateKey)return
  const saved=readCanvasWorkspaceState(workspaceStateKey)
  hadSavedWorkspaceStateRef.current={key:workspaceStateKey,hadSaved:Boolean(saved)}
  if(saved){
   writeViewport(saved.viewport)
   const validSelection=saved.selected.filter(id=>canvas.objects.some(object=>object.id===id))
   setSelected(validSelection)
   setPanel(server?.openDirector?'agent':saved.panel)
   setView(saved.view)
   setInspectorOpen(server?.openDirector?true:saved.inspectorOpen)
   setLayersOpen(saved.layersOpen)
  }
  setHydratedWorkspaceStateKey(workspaceStateKey)
 },[canvas.objects,canvas.status,hydratedWorkspaceStateKey,server?.openDirector,workspaceStateKey])
 useEffect(()=>{
  if(!workspaceStateKey||hydratedWorkspaceStateKey!==workspaceStateKey)return
  const timer=window.setTimeout(()=>writeCanvasWorkspaceState(workspaceStateKey,
   {viewport:{zoom,x:camera.x,y:camera.y},selected,panel,view,inspectorOpen,layersOpen}),180)
  return()=>window.clearTimeout(timer)
 },[camera.x,camera.y,hydratedWorkspaceStateKey,inspectorOpen,layersOpen,panel,selected,view,workspaceStateKey,zoom])
 const cancelViewportSlide=()=>{
  if(viewportSlideRef.current!==null)cancelAnimationFrame(viewportSlideRef.current)
  viewportSlideRef.current=null
 }
 const flushPendingViewport=()=>{
  cancelViewportSlide()
  if(viewportFrameRef.current!==null)cancelAnimationFrame(viewportFrameRef.current)
  viewportFrameRef.current=null
  const pending=pendingViewportRef.current
  pendingViewportRef.current=null
  if(pending)writeViewport(pending)
 }
 const queueViewport=(next:CanvasViewport)=>{pendingViewportRef.current=next;if(viewportFrameRef.current!==null)return;viewportFrameRef.current=requestAnimationFrame(()=>{viewportFrameRef.current=null;flushPendingViewport()})}
 useEffect(()=>()=>{
  if(viewportFrameRef.current!==null)cancelAnimationFrame(viewportFrameRef.current)
  cancelViewportSlide()
  viewportFrameRef.current=null
  pendingViewportRef.current=null
 },[])
 useEffect(()=>{hoverDotsRef.current?.setView(zoom/100,camera.x,camera.y)},[zoom,camera.x,camera.y,view])
 useEffect(()=>{const board=boardRef.current;if(board){board.scrollLeft=0;board.scrollTop=0}},[view])
 const objectsRef=useRef(objects)
 const drag=useRef<{mode:'move'|'resize'|'pan';startX:number;startY:number;before:CanvasObject[];resizeBefore?:CanvasObject[];ids:string[];panX:number;panY:number;changed:boolean;clickObjectId?:string;resizeDirection?:ResizeDirection;imageAspect?:number}|null>(null)
 const marquee=useRef<{pointerId:number;x:number;y:number;previous:string[];additive:boolean}|null>(null)
 const [marqueeRect,setMarqueeRect]=useState<{left:number;top:number;width:number;height:number}|null>(null)
 const penPoints=useRef<{x:number;y:number}[]>([])
 const hiddenIds=new Set(layerFamily(objects,objects.filter(object=>object.hidden).map(object=>object.id)).map(object=>object.id))
 const lockedIds=new Set(layerFamily(objects,objects.filter(object=>object.locked).map(object=>object.id)).map(object=>object.id))
 const visibleObjects=objects.filter(object=>!hiddenIds.has(object.id)&&object.container!=='group')
 const projectedRun=server?.projection
 const workflowImages=useWorkflowImagePreviews(project.id,projectedRun)
 const [pinnedDefinitions,setPinnedDefinitions]=useState<WorkflowDefinitionV2[]>([])
 const projectWorkflowNodes=server?.workflowNodes
 const managedOutputs=projectWorkflowNodes?.outputs
 const {workflowCards,formalOutputObjectIds,formalInputObjectIds,workflowInputIssues}=useMemo(()=>{
  const key=(id:string,revision:number)=>JSON.stringify([id,revision])
  const definitions=new Map<string,WorkflowDefinitionV2>()
  for(const definition of [...canvas.workflowDefinitions,...pinnedDefinitions]){
   if(definition.projectId===project.id&&'schemaVersion' in definition&&definition.schemaVersion===2)
    definitions.set(key(definition.id,definition.revision),definition)
  }
  type Commands={id:string;revision:number;nodeId:string}
  const cards=new Map<string,{name?:string}&(
   {role:'input';mode:'text'|'image';values:ReturnType<typeof workflowInputValues>;edit?:Commands;connectionIssue?:string}|
   {role:'managed-output';output:CanvasOutput;node:WorkflowDefinitionV2['nodes'][number];hasImage:boolean;inputRevision:number;instructions:{id:string;label:string;text?:string;issue?:string;objectId?:string}[];generationIssue?:WorkflowInputIssue;executionBlocked?:string}|
   {role:'enroll-output';edit:Commands;kind:CanvasOutputType}|
   {role:'output';source?:{nodeId:string;portId:string};kind?:ReturnType<typeof workflowOutputKind>})>()
  const workflowInputIssues=new Map<string,string>()
  const inputSources=canvas.objects.map(object=>({id:object.id,text:object.container?undefined:object.text,references:object.references,
   imageAvailable:!object.container&&!!object.material?.id&&['image/png','image/jpeg'].includes(object.material.mediaType??'')&&!['missing','invalid'].includes(object.materialStatus??'')}))
  const formalInputObjectIds=new Set<string>()
  const formalOutputObjectIds=new Set<string>((managedOutputs??[]).map(item=>item.objectId))
  const outputsByObject=new Map((managedOutputs??[]).map(item=>[item.objectId,item]))
  const objectName=new Map(canvas.objects.map(item=>[item.id,item.name]))
  const externallyBound=new Set(canvas.objects.flatMap(item=>item.references?.flatMap(ref=>ref.workflowInput?
   [JSON.stringify([ref.workflowInput.definitionId,ref.workflowInput.nodeId])]:[])??[]))
  for(const binding of canvas.workflowBindings){
   if(binding.status!=='valid'||!binding.objectId)continue
   const definition=definitions.get(key(binding.workflowDefinitionId,binding.definitionRevision))
   const node=definition?.nodes.find(node=>node.id===binding.nodeId)
   if(!definition||!node)continue
   const command={id:definition.id,revision:definition.revision,nodeId:node.id}
   const formal=managedOutputs!==undefined&&!definition.nodes.some(item=>item.type==='output.canvas@1')
   const mismatch=(edge:WorkflowDefinitionV2['edges'][number])=>{
    const source=definition.nodes.find(item=>item.id===edge.from.nodeId)?.outputs.find(port=>port.id===edge.from.portId)
    const target=definition.nodes.find(item=>item.id===edge.to.nodeId)?.inputs.find(port=>port.id===edge.to.portId)
    return edge.relationType==='data'&&(!source||!target||source.dataType!==target.dataType)
   }
   const output=outputsByObject.get(binding.objectId)
   if(output){
    const readiness=workflowOutputReadiness({definition,nodeId:node.id,drafts:projectWorkflowNodes?.textDrafts,outputs:managedOutputs,
     sources:inputSources,tasks:projectWorkflowNodes?.inputTaskStates})
    const locateIssue=(issue:WorkflowInputIssue)=>({...issue,objectId:issue.objectId??canvas.workflowBindings.find(item=>
     item.workflowDefinitionId===definition.id&&item.nodeId===issue.nodeId)?.objectId??undefined})
    for(const issue of readiness.issues)if(issue.nodeId)workflowInputIssues.set(workflowDraftKey(definition.id,issue.nodeId),issue.message)
    const instructions=definition.edges.flatMap(edge=>{
     if(edge.relationType!=='data'||edge.to.nodeId!==node.id||edge.to.portId!=='prompt'||mismatch(edge))return []
     const source=definition.nodes.find(item=>item.id===edge.from.nodeId)
     if(!source||inputSourceMode(source)!=='text')return []
     const sourceBinding=canvas.workflowBindings.find(item=>item.workflowDefinitionId===definition.id&&item.nodeId===source.id)
     const label=workflowNodeTitle('input',sourceBinding?.objectId?objectName.get(sourceBinding.objectId):undefined,source.name)
     const text=(projectWorkflowNodes?.textDrafts[workflowDraftKey(definition.id,source.id)]?.text??workflowInputValues(source).text)?.trim()
     const issue=readiness.issues.find(issue=>issue.nodeId===source.id)
     return [{id:edge.id,label,text,issue:issue?.message,objectId:sourceBinding?.objectId??undefined}]
    })
    cards.set(binding.objectId,{role:'managed-output',name:node.name,output,node,hasImage:definition.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId==='image'),inputRevision:definition.revision,instructions,generationIssue:readiness.issues[0]&&locateIssue(readiness.issues[0]),
     executionBlocked:output.definitionRevision!==definition.revision?'正在同步 Workflow 输入…':
      definition.edges.some(mismatch)?'连线类型不兼容':undefined})
    continue
   }
   const mode=inputSourceMode(node)
   if(mode){
    const edit=formal&&!externallyBound.has(JSON.stringify([definition.id,node.id]))?command:undefined
    if(edit&&(workflowNodeRole(node)==='input'||managedOutputs?.some(item=>item.definitionId===definition.id)))formalInputObjectIds.add(binding.objectId)
    cards.set(binding.objectId,{role:'input',name:node.name,mode,values:workflowInputValues(node),edit,
     connectionIssue:definition.edges.some(edge=>edge.from.nodeId===node.id&&mismatch(edge))?'连线类型不兼容':undefined})
    continue
   }
   if(formal&&workflowNodeRole(node)==='output'&&!node.registryVersion.endsWith('-canvas-output-v1')&&
    (node.type==='ai.text.generate@1'||node.type==='ai.image.generate@1')){
    cards.set(binding.objectId,{role:'enroll-output',name:node.name,edit:command,kind:node.type==='ai.text.generate@1'?'text':'image'})
    continue
   }
   if(node.type==='output.canvas@1'){
    const edge=definition.edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id)
    const source=definition.nodes.find(node=>node.id===edge?.from.nodeId)
    const port=source?.outputs.find(port=>port.id===edge?.from.portId)
    cards.set(binding.objectId,{role:'output',name:node.name,kind:workflowOutputKind(port?.dataType),
     source:source&&port?{nodeId:source.id,portId:port.id}:undefined})
   }
  }
  return {workflowCards:cards,formalOutputObjectIds,formalInputObjectIds,workflowInputIssues}
 },[canvas.workflowBindings,canvas.workflowDefinitions,canvas.objects,pinnedDefinitions,project.id,managedOutputs,projectWorkflowNodes?.textDrafts,projectWorkflowNodes?.inputTaskStates])
 const workflowCardFor=(object:CanvasObject)=>object.domainKind==='text'&&!object.container&&!object.shape&&!object.gameHtml&&
  !object.image&&!object.material&&!readCanvasOutputDraft(object.domainContent)?workflowCards.get(object.id):undefined
 const layerTitle=(object:CanvasObject)=>{
  const card=workflowCardFor(object)
  return card?workflowNodeTitle(card.role==='input'?'input':'output',object.name,card.name):object.name
 }
 const autoHeightText=(object:CanvasObject)=>(editingTextId===object.id||!workflowCardFor(object))&&(object.textSizing==='auto-height'||(
  object.textSizing===undefined&&!object.container&&!object.shape&&!object.image&&!object.material&&
  (object.domainKind==='text'||object.text!==undefined)&&
  canvas.workflowBindings.some(binding=>binding.objectId===object.id&&binding.status==='valid')
 ))
 const [textHeights,setTextHeights]=useState<Record<string,number>>({})
 useLayoutEffect(()=>{
  if(view!=='canvas')return
  const editors=boardRef.current?.querySelectorAll<HTMLElement>('.canvas-text-auto > .canvas-text-edit')
  if(!editors)return
  const update=()=>{
   const heights:Record<string,number>={}
   for(const editor of editors){
    const id=editor.parentElement?.dataset.canvasObjectId
    if(id)heights[id]=Math.max(30,editor.offsetHeight)
   }
   setTextHeights(current=>Object.keys(current).length===Object.keys(heights).length&&
    Object.entries(heights).every(([id,height])=>current[id]===height)?current:heights)
  }
  update()
  const observer=new ResizeObserver(update)
  editors.forEach(editor=>observer.observe(editor,{box:'border-box'}))
  return()=>observer.disconnect()
 },[objects,view,editingTextId,canvas.workflowBindings,workflowImages,workflowCards])
 const [outputBoxes,setOutputBoxes]=useState<Record<string,{x:number;y:number;width:number;height:number}>>({})
 useLayoutEffect(()=>{
  if(view!=='canvas')return
  const cards=boardRef.current?.querySelectorAll<HTMLElement>('.canvas-object > .canvas-output-draft')
  if(!cards)return
  const update=()=>{
   const next:typeof outputBoxes={}
   for(const card of cards){
    const layer=card.parentElement
    const id=layer?.dataset.canvasObjectId
    if(layer&&id)next[id]={x:card.offsetLeft+layer.clientLeft,y:card.offsetTop+layer.clientTop,width:card.offsetWidth,height:card.offsetHeight}
   }
   setOutputBoxes(current=>Object.keys(current).length===Object.keys(next).length&&Object.entries(next).every(([id,box])=>{
    const previous=current[id]
    return previous&&previous.x===box.x&&previous.y===box.y&&previous.width===box.width&&previous.height===box.height
   })?current:next)
  }
  update()
  const observer=new ResizeObserver(update)
  cards.forEach(card=>observer.observe(card,{box:'border-box'}))
  return()=>observer.disconnect()
 },[objects,view,zoom])
 const openWorkflowOutputPicker=useRef<OpenCanvasOutputPicker>(null)
 const [workflowCardHeights,setWorkflowCardHeights]=useState<Record<string,number>>({})
 useLayoutEffect(()=>{
  if(view!=='canvas')return
  const cards=boardRef.current?.querySelectorAll<HTMLElement>(
   '.canvas-object > .canvas-managed-output, .canvas-object > .canvas-workflow-input-card[data-input-editable]')
  if(!cards)return
  const update=()=>{
   const heights:Record<string,number>={}
   for(const card of cards){
    const id=card.parentElement?.dataset.canvasObjectId
    if(id)heights[id]=card.offsetHeight
   }
   setWorkflowCardHeights(current=>Object.keys(current).length===Object.keys(heights).length&&
    Object.entries(heights).every(([id,height])=>current[id]===height)?current:heights)
  }
  update()
  const observer=new ResizeObserver(update)
  cards.forEach(card=>observer.observe(card,{box:'border-box'}))
  return()=>observer.disconnect()
 },[objects,view,workflowCards,editingTextId])
 const currentRunDefinition=canvas.workflowDefinitions.find(definition=>definition.id===projectedRun?.execution.workflowId)
 const sameRunGraph=(()=>{
  if(!projectedRun?.definition?.edges||!currentRunDefinition||!('schemaVersion' in currentRunDefinition)||
   currentRunDefinition.schemaVersion!==2)return false
  const edgeKeys=(edges:typeof currentRunDefinition.edges)=>edges.map(edge=>JSON.stringify([
   edge.relationType,edge.from.nodeId,edge.from.portId,edge.to.nodeId,edge.to.portId,
  ])).sort()
  return JSON.stringify(currentRunDefinition.nodes)===JSON.stringify(projectedRun.definition.nodes)&&
   JSON.stringify(edgeKeys(currentRunDefinition.edges))===JSON.stringify(edgeKeys(projectedRun.definition.edges))
 })()
 const executionNode=(id:string)=>{
  const binding=canvas.workflowBindings.find(item=>item.objectId===id)
  if(!binding||!projectedRun||projectedRun.execution.workflowId!==binding.workflowDefinitionId)return
  const sameRevision=projectedRun.execution.definitionRevision===binding.definitionRevision
  const equivalentRevision=sameRunGraph&&currentRunDefinition?.revision===binding.definitionRevision
  return sameRevision||equivalentRevision?projectedRun.nodes.find(node=>node.nodeId===binding.nodeId):undefined
 }
 const workflowResultFor=(object:CanvasObject)=>{
  if(object.domainKind==='image'&&object.image||object.fillHidden||object.fillRemoved||object.container||object.gameHtml||object.shape||
   editingTextId===object.id||readCanvasOutputDraft(object.domainContent))return undefined
  const node=executionNode(object.id)
  return node?.status==='succeeded'?workflowImages?.[node.id]:undefined
 }
 const displayObject=(object:CanvasObject):CanvasObject=>{
  const image=workflowResultFor(object)
  const card=editingTextId!==object.id?workflowCardFor(object):undefined
  if(card?.role==='managed-output'||card?.role==='input'&&card.edit){
   const height=workflowCardHeights[object.id]??(card.role==='managed-output'?96:216)
   return {...object,width:Math.max(256,object.width),height}
  }
  if(card)return {...object,height:Math.max(88,object.height,image?object.width/image.aspect:0)}
  if(image)return {...object,height:Math.max(1,object.width/image.aspect)}
  if((object.text?.length??0)>600&&!isCanvasGenerationNode(object.domainContent)&&editingTextId!==object.id)return {...object,height:Math.min(object.height,160)}
  if(autoHeightText(object)&&textHeights[object.id]!==undefined)return {...object,height:textHeights[object.id]}
  const box=outputBoxes[object.id]
  if(!box||!readCanvasOutputDraft(object.domainContent))return object
  // The card rotates around the saved layer center, even when its display box grows.
  const angle=(object.rotation??0)*Math.PI/180
  const dx=box.x+(box.width-object.width)/2,dy=box.y+(box.height-object.height)/2
  return {...object,width:box.width,height:box.height,
   x:object.x+(object.width-box.width)/2+dx*Math.cos(angle)-dy*Math.sin(angle),
   y:object.y+(object.height-box.height)/2+dx*Math.sin(angle)+dy*Math.cos(angle)}
 }
 const isImageLayer=(object:CanvasObject)=>!object.container&&!object.shape&&!object.gameHtml&&!object.textMode&&
  Boolean(object.image||object.legacyImage||object.domainKind==='image'||object.material?.mediaType?.startsWith('image/'))
 const isTextLayer=(object:CanvasObject)=>!object.container&&!object.shape&&!object.gameHtml&&
  !readCanvasOutputDraft(object.domainContent)&&
  (object.textMode==='canvas'||(!isImageLayer(object)&&(object.domainKind==='text'||object.group==='note'||object.text!==undefined)))
 const selectedObjects=objects.filter(object=>selected.includes(object.id)&&!hiddenIds.has(object.id))
 const editableSelectionCount = rootLayers(objects,selectedObjects.map(object=>object.id)).filter(object=>!lockedIds.has(object.id)).length
 const selectedObject=selectedObjects.find(object=>object.id===selected[0])??selectedObjects[0]
 const characterPreviewGroups=useMemo(()=>objects.flatMap(group=>{
  const groupContent=contentRecord(group.domainContent),rawPayload=contentRecord(groupContent.characterPreview)
  if(group.container!=='group'||!['0.4','0.5'].includes(String(rawPayload.schema_version)))return []
  const frames=objects.flatMap(child=>{
   const childContent=contentRecord(child.domainContent),direction=childContent.characterDirection
   if(child.parentId!==group.id||typeof direction!=='string'||!child.image)return []
   const bounds=contentRecord(childContent.characterNormalizedBounds),normalizedBounds=[bounds.x,bounds.y,bounds.width,bounds.height].every(value=>typeof value==='number'&&Number.isFinite(value))?
    {x:Number(bounds.x),y:Number(bounds.y),width:Number(bounds.width),height:Number(bounds.height)}:undefined
   return [{id:child.id,direction,label:characterDirectionLabels[direction]??child.name,yawDeg:typeof childContent.characterYawDeg==='number'?childContent.characterYawDeg:characterDirectionYaw[direction]??0,
    image:child.image,keypoints:contentRecord(childContent.characterKeypoints) as CharacterPreviewFrame['keypoints'],
    reviewStatus:childContent.characterReviewStatus==='passed'?'passed' as const:'needs_review' as const,normalizedBounds,
    modelChecks:contentRecord(childContent.characterModelChecks)}]
  }).sort((a,b)=>(characterDirectionYaw[a.direction]??0)-(characterDirectionYaw[b.direction]??0))
  if(frames.length!==8||new Set(frames.map(frame=>frame.direction)).size!==8)return []
  return [{id:group.id,payload:rawPayload as unknown as CharacterPreviewPayload,frames}]
 }),[objects])
 const selectedCharacterGroup=useMemo(()=>{
  if(!selectedObject)return undefined
  const id=selectedObject.container==='group'?selectedObject.id:selectedObject.parentId
  return id?characterPreviewGroups.find(group=>group.id===id):undefined
 },[characterPreviewGroups,selectedObject])
 const activeCharacterPreview=characterPreviewGroups.find(group=>group.id===characterPreviewGroupId)
 const selectedCanvasId=canvas.document?.id
 const single=selectedObjects.length===1?selectedObject:undefined
 const savedId=single&&!single.id.startsWith('draft:')?single.id:undefined
 const selectionName=single?layerTitle(single):''
 const selectedMaterial=single&&isImageLayer(single)&&!single.material?.mock&&['image/png','image/jpeg','image/webp'].includes(single.material?.mediaType??'')?single.material?.id:undefined
 const selectedText=Boolean(single&&isTextLayer(single))
 const previewUrl=single?.image
 const selectedAsset=single?.references?.find(ref=>ref.assetId&&ref.versionId)
 const {assetId,versionId}=selectedAsset??{}
 const skillHint=single&&(!savedId||canvas.saveState!=='Saved')?'画布保存完成后可用':single?'请选择 PNG、JPEG 或 WebP 图片':'先选中画布中的图片'
 useEffect(()=>{
  server?.onAssetSkillSelection?.(selectedCanvasId&&savedId&&selectedMaterial&&canvas.saveState==='Saved'?
   {projectId:project.id,canvasId:selectedCanvasId,objectId:savedId,objectName:selectionName,materialId:selectedMaterial,assetId,versionId}:null,skillHint)
 },[server?.onAssetSkillSelection,selectedCanvasId,savedId,selectedMaterial,canvas.saveState,project.id,selectionName,assetId,versionId,skillHint])
 useEffect(()=>{
  if(panel!=='agent'||!inspectorOpen||!selectedCanvasId||!savedId||(!selectedMaterial&&!selectedText)){
   server?.onAgentObjectSelect?.(null)
   lastAgentSelection.current=''
   return
  }
  const identity=JSON.stringify([selectedCanvasId,savedId,selectedMaterial])
  if(identity===lastAgentSelection.current)return
  lastAgentSelection.current=identity
  server?.onAgentObjectSelect?.({id:savedId,name:selectionName,canvasId:selectedCanvasId,...(selectedMaterial?{kind:'image',materialId:selectedMaterial,previewUrl}:{kind:'text'})})
 },[selected,panel,inspectorOpen,selectedCanvasId,savedId,selectedMaterial,selectedText,selectionName,previewUrl,server?.onAgentObjectSelect])
 const selectedWorkflowCard=selectedObject?workflowCardFor(selectedObject):undefined
 const selectedWorkflowType=selectedWorkflowCard&&(selectedWorkflowCard.role==='input'?selectedWorkflowCard.mode:
  selectedWorkflowCard.role==='managed-output'?selectedWorkflowCard.output.generationType:
  selectedWorkflowCard.role==='enroll-output'?selectedWorkflowCard.kind:selectedWorkflowCard.kind?.toLowerCase())
 const selectedWorkflowLabel=selectedWorkflowCard&&(selectedWorkflowType==='text'?'Workflow · 文本':
  selectedWorkflowType==='image'?'Workflow · 图片':'Workflow 节点')
 const selectedWorkflowImage=selectedObject?workflowResultFor(selectedObject):undefined
 const selectedFamily=selectedObject?layerFamily(objects,[selectedObject.id]):[]
 const transformDisabled=!canEdit||selectedFamily.some(object=>lockedIds.has(object.id))
 const flipDisabled=selectedFamily.some(object=>readCanvasOutputDraft(object.domainContent))
 const selectedRotation=normalizeRotation(selectedObject?.rotation??0)
 const [cropEditor,setCropEditor]=useState<{id:string;aspect:number}|null>(null)
 const liveCropEditor=selectedObjects.length===1&&selectedObject?.id===cropEditor?.id&&
  !selectedObject.fillHidden&&!selectedObject.fillRemoved&&view==='canvas'&&tool==='select'&&canEdit&&!lockedIds.has(selectedObject.id)?cropEditor:null
 useEffect(()=>{if(cropEditor&&!liveCropEditor)setCropEditor(null)},[cropEditor,liveCropEditor])
 const boundsFor=(item:CanvasObject)=>item.container==='group'
  ?selectionBounds(layerFamily(objects,[item.id]).filter(child=>child.container!=='group'&&!hiddenIds.has(child.id)).map(visualBounds))??visualBounds(item)
  :visualBounds(item)
 const displayedBoundsFor=(item:CanvasObject)=>item.container==='group'
  ?selectionBounds(layerFamily(objects,[item.id]).filter(child=>child.container!=='group'&&!hiddenIds.has(child.id)).map(child=>visualBounds(displayObject(child))))??boundsFor(item)
  :visualBounds(displayObject(item))
 const selectedBounds=selectionBounds(selectedObjects.map(displayedBoundsFor))
 const [collapsedLayers,setCollapsedLayers]=useState<string[]>([])
 const collapsedLayerIds=new Set(collapsedLayers.map(id=>canvas.objectIdMap[id]??id))
 const visibleLayerRows=layerRows(objects,collapsedLayerIds)
 const multiSelection=selectedObjects.length>1
 const canShowOutputAction=multiSelection||Boolean(selectedObject?.result&&selectedObject.domainSource?.kind==='task')
 const outputSelectionDisabled=canvas.saveState!=='Saved'||selectedObjects.some(object=>object.container||object.id.startsWith('draft:')||
  !(typeof object.text==='string'||object.material?.mediaType?.startsWith('image/')||object.references?.some(ref=>ref.assetId&&ref.versionId)))
 const [resizeFlip,setResizeFlip]=useState({x:1,y:1})
 const workflowConnectMode=inspectorOpen&&panel==='workflow'
 const [guides,setGuides]=useState<{x?:number;y?:number;spacing?:SpacingGuide[]}>({})
 const clipboard=useRef<CanvasObject[]>([])
 const [canPaste,setCanPaste]=useState(false)
 const [sidebarTarget,setSidebarTarget]=useState<string>()
 const [sidebarMessage,setSidebarMessage]=useState('')
 const sidebarLayer=objects.find(object=>object.id===sidebarTarget)
 const [menuOnObject,setMenuOnObject]=useState(false)
 const layerDrag=useRef<{id:string;family:Set<string>}|null>(null)
 const [layerDrop,setLayerDrop]=useState<{id:string;position:'before'|'inside'}|null>(null)
 const selectedBinding=selectedObject?canvas.workflowBindings.find(item=>item.objectId===selectedObject.id):undefined
 const selectedDefinition=canvas.workflowDefinitions.find(item=>item.id===bindingDefinitionId)
 const definitionNodes=selectedDefinition?.nodes??[]
 const changeWorkflowBinding=async()=>{
  if(bindingBusy||!selectedObject||!canEdit||canvas.saveState!=='Saved')return
  const input=selectedDefinition&&definitionNodes.some(node=>node.id===bindingNodeId)
   ?{objectId:selectedObject.id,workflowDefinitionId:selectedDefinition.id,definitionRevision:selectedDefinition.revision,nodeId:bindingNodeId}
   :null
  if(!selectedBinding&&!input)return
  setBindingBusy(true)
  try{
   const result=input&&!selectedBinding
    ?await canvas.bindWorkflowNode(input)
    :await canvas.unbindWorkflowNode(selectedObject.id)
   setMessage(result.ok?(selectedBinding?'Workflow 节点已解除绑定':'Workflow 节点已绑定'):result.message)
  }catch(reason){
   setMessage(reason instanceof Error?reason.message:'Workflow 绑定操作失败。')
  }finally{setBindingBusy(false)}
 }
 useEffect(()=>{if(selectedBinding){setBindingDefinitionId(selectedBinding.workflowDefinitionId);setBindingNodeId(selectedBinding.nodeId)}else{setBindingDefinitionId('');setBindingNodeId('')}},[selectedBinding?.workflowDefinitionId,selectedBinding?.nodeId,selectedObject?.id])
 const resultObjects=objects.filter(o=>o.result)
 const referenced=objects.filter(o=>reference.includes(o.id))
 useEffect(()=>{if(!message)return;const timer=window.setTimeout(()=>setMessage(''),3500);return()=>window.clearTimeout(timer)},[message])
 const planNodeSelected=boardPlans.some(plan=>selected.includes(plan.id)||plan.draft.board.groups.some(group=>selected.includes(plan.id+':'+group.id)))
 const canDeleteSelection=canEdit&&(planNodeSelected||selectedObjects.some(object=>!lockedIds.has(object.id)))
 const familyIds=(ids:string[])=>layerFamily(objectsRef.current,ids).map(item=>item.id)
 const [renamingLayer,setRenamingLayer]=useState<{id:string;surface:'canvas'|'sidebar'}|null>(null)
 const startLayerRename=(id:string,surface:'canvas'|'sidebar')=>{
  if(!canEdit||lockedIds.has(id))return
  setSelected([id])
  setRenamingLayer({id,surface})
 }
 const renderLayerName=(object:CanvasObject,editing:boolean,fill=false)=><InlineName value={layerTitle(object)} fill={fill} selected={selected.includes(object.id)} edit={editing?{
  label:'图层名称',
  onCommit:draft=>{
   const name=draft.trim()
   if(name&&name!==layerTitle(object)&&canEdit&&!lockedIds.has(object.id))patch(object.id,{name})
   setRenamingLayer(null)
  },
  onCancel:()=>setRenamingLayer(null),
 }:undefined}/>
 const pickLayer=(id:string,inside:boolean)=>{
  if(inside)return id
  const byId=new Map(objectsRef.current.map(item=>[item.id,item]))
  let result=id
  const seen=new Set([id])
  for(let parent=byId.get(id)?.parentId;parent&&!seen.has(parent);parent=byId.get(parent)?.parentId){
   if(byId.get(parent)?.container==='group')result=parent
   seen.add(parent)
  }
  return result
 }
 const createContainer=(kind:'group'|'frame',items:CanvasObject[],bounds:{x:number;y:number;width:number;height:number})=>{
  const id=`draft:${crypto.randomUUID()}`
  const excluded=new Set(layerFamily(objectsRef.current,items.map(item=>item.id)).map(item=>item.id))
  const enclosing=[...objectsRef.current].reverse().find(item=>item.container==='frame'&&!excluded.has(item.id)&&!hiddenIds.has(item.id)&&!lockedIds.has(item.id)&&
   bounds.x>=item.x&&bounds.y>=item.y&&bounds.x+bounds.width<=item.x+item.width&&bounds.y+bounds.height<=item.y+item.height)
  const parentId=items.length&&items.every(item=>item.parentId===items[0].parentId)?items[0].parentId:enclosing?.id
  const ids=new Set(items.map(item=>item.id))
  const container:CanvasObject={...bounds,id,parentId,container:kind,name:kind==='group'?'编组':'画框',caption:'',group:items[0]?.group??'concept',opacity:100,shape:undefined}
  commit([container,...objectsRef.current.map(item=>ids.has(item.id)?{...item,parentId:id}:item)])
  setSelected([id]);openPanel('properties')
 }
 const groupSelection=()=>{
  const items=rootLayers(objectsRef.current,selected).filter(item=>!lockedIds.has(item.id)&&!hiddenIds.has(item.id))
  const bounds=selectionBounds(items.map(boundsFor))
  if(items.length>1&&bounds)createContainer('group',items,bounds)
 }
 const releaseContainer=()=>{
  const containers=new Map(rootLayers(objectsRef.current,selected).filter(item=>item.container&&!lockedIds.has(item.id)).map(item=>[item.id,item]))
  if(!containers.size)return
  const children=objectsRef.current.filter(item=>item.parentId&&containers.has(item.parentId))
  commit(objectsRef.current.filter(item=>!containers.has(item.id)).map(item=>item.parentId&&containers.has(item.parentId)?{...item,parentId:containers.get(item.parentId)?.parentId??null}:item))
  setSelected(children.map(item=>item.id))
 }
 // Store the height at 100% zoom so changing the viewport never changes the document.
 const fitTextHeights=(next:CanvasObject[],before:CanvasObject[])=>{
  const previous=new Map(before.map(object=>[object.id,object]))
  return next.map(object=>{
   if(workflowCardFor(object)||!autoHeightText(object)||workflowResultFor(object))return object
   const old=previous.get(object.id)
   if(old&&old.textSizing===object.textSizing&&old.width===object.width&&old.text===object.text&&
    old.textFontSize===object.textFontSize&&old.textFontWeight===object.textFontWeight&&
    old.textFont===object.textFont&&old.textLineHeight===object.textLineHeight&&old.textLetterSpacing===object.textLetterSpacing){
    return object.height===old.height?object:{...object,height:old.height}
   }
   const host=workspaceRef.current
   if(!host)return object
   const measure=document.createElement('div')
   measure.className='canvas-text-edit canvas-text-measure'
   measure.style.width=`${object.width}px`
   Object.assign(measure.style,textTypography(object))
   measure.textContent=object.text??''
   host.append(measure)
   const height=(object.text?.length??0)>600?Math.min(160,Math.max(30,measure.offsetHeight)):Math.max(30,measure.offsetHeight)
   measure.remove()
   return {...object,height}
  })
 }
 const commit=(next:CanvasObject[],before=objectsRef.current)=>{if(!canEdit||planEditBusy.current)return;next=fitTextHeights(next,before);setPast(p=>[...p.slice(-39),{before,after:next}]);setFuture([]);objectsRef.current=next;setObjects(next);canvas.persist(next)}
 const canStepHistory=(entry:CanvasHistory|undefined):entry is CanvasHistory=>
  historyStepAllowed(entry,canEdit,planEditBusy.current,canvas.saveState,isSavePending)
 const undo=()=>{
  const entry=past.at(-1)
  if(!canStepHistory(entry))return
  if('connection' in entry){boardRef.current?.dispatchEvent(new CustomEvent('forge-connection-history',{detail:'undo'}));return}
  const current=objectsRef.current
  const previous=historyObjects(current,entry,true,canvas.objectIdMap)
  if(entry.planInverse){
   void persistPlanEdit(previous,{inverse:entry.planInverse}).then(planInverse=>{
    setPast(stack=>stack.slice(0,-1));setFuture(stack=>[...stack,{...entry,planInverse}])
   }).catch(error=>setMessage(error.message));return
  }
  setFuture(f=>[...f,entry]);setPast(p=>p.slice(0,-1))
  objectsRef.current=previous;setObjects(previous);canvas.persist(previous,'history');setSelected([]);if(panel!=='agent')setPanel('info')
 }
 const redo=()=>{
  const entry=future.at(-1)
  if(!canStepHistory(entry))return
  if('connection' in entry){boardRef.current?.dispatchEvent(new CustomEvent('forge-connection-history',{detail:'redo'}));return}
  const current=objectsRef.current
  const next=historyObjects(current,entry,false,canvas.objectIdMap)
  if(entry.planInverse){
   void persistPlanEdit(next,{inverse:entry.planInverse}).then(planInverse=>{
    setFuture(stack=>stack.slice(0,-1));setPast(stack=>[...stack,{...entry,planInverse}])
   }).catch(error=>setMessage(error.message));return
  }
  setPast(p=>[...p,entry]);setFuture(f=>f.slice(0,-1))
  objectsRef.current=next;setObjects(next);canvas.persist(next,'history');setSelected([])
 }
 const [outputSubmitting,setOutputSubmitting]=useState<string|null>(null)
 const [sourceReview,setSourceReview]=useState<{id:string;loaded:boolean}|null>(null)
 const [sourceDetailId,setSourceDetailId]=useState<string|null>(null)
 const sourceDetailAnchor=useRef<HTMLElement|null>(null)
 const openSourceDetails=(id:string,anchor?:HTMLElement)=>{
  sourceDetailAnchor.current=anchor??boardRef.current?.querySelector<HTMLElement>(`[data-canvas-object-id="${CSS.escape(id)}"] > .canvas-output-draft`)
   ??boardRef.current?.querySelector<HTMLElement>(`[data-canvas-object-id="${CSS.escape(id)}"]`)??null
  setSourceDetailId(id)
 }
 const [nodeRuns,setNodeRuns]=useState<CanvasNodeRun[]>([])
 const patch=(id:string,changes:Partial<CanvasObject>)=>commit(objectsRef.current.map(o=>o.id===id&&(!lockedIds.has(o.id)||Object.keys(changes).every(key=>key==='locked'||key==='hidden'))?{...o,...changes}:o))
 /** Any perspective change (inspector, sequence dialog, play bar) is remembered for the whole project; frames already drawn for it come back. */
 const changeSequencePerspective=(object:CanvasObject,perspective:SequencePerspective)=>{
  void chooseSequencePerspective(perspective)
  const stored=isSequenceFramesComplete(object.sequenceFrames,perspective)?null:pickSequenceJob(sequenceJobsFor(object.id),perspective)
  patch(object.id,{playPerspective:perspective,...(stored?.kind==='reuse'?{sequenceFrames:stored.job.result!}:{})})
 }
 /** Switching while frames are drawn stops that job (finished sheets are kept) and continues with the new perspective. */
 const switchPlayablePerspective=async(perspective:SequencePerspective)=>{
  if(!playableHero||!playableConfig||playableConfig.perspective===perspective)return
  const job=playableJob
  changeSequencePerspective(playableHero,perspective)
  if(job&&isSequenceJobActive(job)&&job.perspective!==perspective)await cancelSequenceJobRequest(job.id).catch(()=>undefined)
  await ensurePlayableFrames({...playableHero,playPerspective:perspective},perspective)
 }
 const startPanAt=(clientX:number,clientY:number)=>{flushPendingViewport();drag.current={mode:'pan',startX:clientX,startY:clientY,before:clone(objectsRef.current),ids:[],panX:cameraRef.current.x,panY:cameraRef.current.y,changed:false};setIsPanning(true)}
 const movePanTo=(clientX:number,clientY:number)=>{const current=drag.current;if(!current||current.mode!=='pan')return;const dx=clientX-current.startX,dy=clientY-current.startY;if(Math.abs(dx)+Math.abs(dy)<1)return;current.changed=true;userAdjustedViewportRef.current=true;setCameraPosition(current.panX+dx,current.panY+dy)}
 const startObjectDragAt=(id:string,clientX:number,clientY:number)=>{if(canvasMode==='playable'||!canEdit||objectsRef.current.find(object=>object.id===id)?.locked)return;flushPendingViewport();const ids=(selected.includes(id)?selected:[id]).filter(key=>objectsRef.current.some(object=>object.id===key&&!object.locked&&!object.hidden));setSelected(ids);drag.current={mode:'move',startX:clientX,startY:clientY,before:clone(objectsRef.current),ids,panX:cameraRef.current.x,panY:cameraRef.current.y,changed:false}}
 const moveObjectTo=(clientX:number,clientY:number)=>{const current=drag.current;if(!current||current.mode!=='move')return;const dx=clientX-current.startX,dy=clientY-current.startY;if(Math.abs(dx)+Math.abs(dy)<2)return;current.changed=true;const scale=zoomRef.current/100,next=current.before.map(object=>!current.ids.includes(object.id)?object:{...object,x:Math.round(object.x+dx/scale),y:Math.round(object.y+dy/scale)});objectsRef.current=next;setObjects(next)}
 const startDrag=(e:ReactPointerEvent,mode:'move'|'resize'|'pan',id?:string,resizeDirection=resizeCorners[3])=>{
  if(planEditBusy.current)return
  if(canvasMode==='playable'&&mode!=='pan')return
  if(mode==='pan'?e.button!==0&&e.button!==1:e.button!==0)return
  if(mode==='pan'&&e.button===1)e.preventDefault()
  flushPendingViewport()
  e.stopPropagation();const roots=(id?(selected.includes(id)?selected:[id]):selected).filter(key=>!lockedIds.has(key)&&!hiddenIds.has(key));const ids=mode==='move'?familyIds(roots):roots
  if(mode!=='pan'&&id&&lockedIds.has(id))return
  if(!canEdit&&mode!=='pan'){if(id){selectSingleObject(id);openSelectionPanel()}return}
  if(id&&e.shiftKey&&mode!=='resize'){
   e.preventDefault()
   boardRef.current?.focus({preventScroll:true})
   setSelected(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id]);openSelectionPanel();return
  }
  if(id){if(!selected.includes(id))setSelected([id]);openSelectionPanel();setInspectorOpen(true)}
  if(mode!=='pan'&&!ids.length)return
  if(mode!=='pan')boardRef.current?.focus({preventScroll:true})
  const image=mode==='resize'&&id?e.currentTarget.closest('.canvas-object')?.querySelector<HTMLImageElement>('.canvas-image-fill img'):null
  const imageAspect=image?.naturalWidth&&image.naturalHeight?image.naturalWidth/image.naturalHeight:undefined
  const before=clone(objectsRef.current)
  const resizeBefore=mode==='resize'?before.map(object=>ids.includes(object.id)&&workflowCardFor(object)?displayObject(object):object):undefined
  drag.current={mode,startX:e.clientX,startY:e.clientY,before,resizeBefore,ids,panX:cameraRef.current.x,panY:cameraRef.current.y,changed:false,clickObjectId:mode==='move'?id:undefined,resizeDirection,imageAspect}
  setIsPanning(mode==='pan')
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
 }
 const layerLabelDragged=useRef(false)
 const pressLayerLabel=(event:ReactPointerEvent<HTMLButtonElement>,object:CanvasObject)=>{
  if(event.button!==0)return
  layerLabelDragged.current=false
  if(handMode){event.preventDefault();startDrag(event,'pan');return}
  if(tool!=='select')return
  if(lockedIds.has(object.id)){
   if(event.shiftKey){event.preventDefault();boardRef.current?.focus({preventScroll:true})}
   setSelected(current=>event.shiftKey?(current.includes(object.id)?current.filter(id=>id!==object.id):[...current,object.id]):[object.id])
   return
  }
  startDrag(event,'move',object.id)
 }
 const moveDrag=(e:ReactPointerEvent)=>{if(penPoints.current.length){const rect=boardRef.current?.getBoundingClientRect();if(!rect)return;const scale=zoomRef.current/100;penPoints.current.push({x:(e.clientX-rect.left-cameraRef.current.x)/scale-50,y:(e.clientY-rect.top-cameraRef.current.y)/scale-68});return}if(shapeDrawing.current&&shapeDraftRef.current){
  const rect=boardRef.current?.getBoundingClientRect()
  if(!rect)return
  const {shape,x,y}=shapeDrawing.current
  const scale=zoomRef.current/100
  let dx=(e.clientX-rect.left-cameraRef.current.x)/scale-50-x
  let dy=(e.clientY-rect.top-cameraRef.current.y)/scale-68-y
  if(e.shiftKey&&shape!=='text'){
   const side=Math.max(Math.abs(dx),Math.abs(dy))
   dx=Math.sign(dx||1)*side
   dy=Math.sign(dy||1)*side
  }
  const draft={...shapeDraftRef.current,x:x+Math.min(0,dx),y:y+Math.min(0,dy),width:Math.abs(dx),height:Math.abs(dy)}
  shapeDraftRef.current=draft
  setShapeDraft(draft)
  return
 }const d=drag.current;if(!d)return;const dx=e.clientX-d.startX,dy=e.clientY-d.startY;if(!d.changed&&Math.abs(dx)+Math.abs(dy)<2)return;d.changed=true
  if(d.mode==='pan'){movePanTo(e.clientX,e.clientY);return}
  const scale=zoomRef.current/100
  const resizeBase=d.resizeBefore??d.before
  const moving=resizeBase.filter(object=>d.ids.includes(object.id))
  // A generation card keeps its 100% display size below 100% canvas zoom.
  const resizingOutput=d.mode==='resize'&&moving.length===1&&readCanvasOutputDraft(moving[0].domainContent)
  const dragScale=resizingOutput?Math.max(1,scale):scale
  let x=dx/dragScale,y=dy/dragScale
  const bounds=selectionBounds(d.mode==='move'?moving.map(object=>visualBounds(displayObject(object))):moving)
  if(!bounds)return
  const direction=d.resizeDirection??resizeCorners[3]
  const rotation=d.mode==='resize'&&moving.length===1?(moving[0].rotation??0)*Math.PI/180:0
  const cos=Math.cos(rotation),sin=Math.sin(rotation)
  const image=d.mode==='resize'&&moving.length===1&&isImageLayer(moving[0])&&!workflowCardFor(moving[0])&&!readCanvasOutputDraft(moving[0].domainContent)?moving[0]:undefined
  const corner=direction.x!==0&&direction.y!==0
  const proportional=!!image&&(!!image.imageRatioLocked||(corner&&e.shiftKey))
  const edgeCrop=!!image&&!corner&&!proportional
  let snapGuides:typeof guides={}
  if(!e.ctrlKey&&!e.altKey&&(d.mode==='move'||(!rotation&&!(resizingOutput&&scale<1)))){
   const targets=d.before.filter(object=>!d.ids.includes(object.id)&&!hiddenIds.has(object.id)&&object.container!=='group')
    .map(object=>visualBounds(displayObject(object)))
   const horizontalTargets=targets.flatMap(o=>[o.x,o.x+o.width/2,o.x+o.width])
   const verticalTargets=targets.flatMap(o=>[o.y,o.y+o.height/2,o.y+o.height])
   const nudgeX=proportional&&corner&&Math.abs(x)/Math.max(1,bounds.width)<Math.abs(y)/Math.max(1,bounds.height)
   const edgesX=d.mode==='move'?[bounds.x+x,bounds.x+x+bounds.width/2,bounds.x+x+bounds.width]
    :direction.x&&!(proportional&&corner&&nudgeX)?[bounds.x+x+(direction.x>0?bounds.width:0)]:[]
   const edgesY=d.mode==='move'?[bounds.y+y,bounds.y+y+bounds.height/2,bounds.y+y+bounds.height]
    :direction.y&&!(proportional&&corner&&!nudgeX)?[bounds.y+y+(direction.y>0?bounds.height:0)]:[]
   const horizontal=snapAxis(edgesX,horizontalTargets,5/scale)
   const vertical=snapAxis(edgesY,verticalTargets,5/scale)
   x+=horizontal.offset;y+=vertical.offset
   if(proportional&&corner){
    if(horizontal.guide!==undefined)y=0
    if(vertical.guide!==undefined)x=0
   }
   snapGuides={x:horizontal.guide,y:vertical.guide}
   if(d.mode==='move'){
    const roots=rootLayers(d.before,d.ids)
    const parentId=roots[0]?.parentId??null
    const spacingTargets=roots.every(item=>(item.parentId??null)===parentId)
     ?d.before.filter(item=>!d.ids.includes(item.id)&&!hiddenIds.has(item.id)&&(item.parentId??null)===parentId)
      .map(item=>item.container==='group'?displayedBoundsFor(item):visualBounds(displayObject(item)))
     :[]
    const spacingX=snapSpacing({...bounds,x:bounds.x+x-horizontal.offset,y:bounds.y+y},spacingTargets,'x',5/scale)
    const spacingY=snapSpacing({...bounds,x:bounds.x+x,y:bounds.y+y-vertical.offset},spacingTargets,'y',5/scale)
    const spacing:SpacingGuide[]=[]
    if(spacingX&&(horizontal.guide===undefined||Math.abs(spacingX.offset)<=Math.abs(horizontal.offset))){
     x+=spacingX.offset-horizontal.offset
     snapGuides.x=undefined
     spacing.push(spacingX.guide)
    }
    if(spacingY&&(vertical.guide===undefined||Math.abs(spacingY.offset)<=Math.abs(vertical.offset))){
     y+=spacingY.offset-vertical.offset
     snapGuides.y=undefined
     spacing.push(spacingY.guide)
    }
    snapGuides.spacing=spacing
   }
  }
  const localX=x*cos+y*sin,localY=y*cos-x*sin
  if(image){
   const tile=image.imageFillMode==='tile'
   const resizingCrop=edgeCrop&&image.imageFillMode==='crop'
   const aspect=d.imageAspect??image.imageCrop?.aspect
   if(resizingCrop&&(!aspect||!image.width||!image.height)){setGuides({});return}
   const croppedFrame=resizingCrop&&aspect
    ?cropImageEdge(image,direction,localX,localY,aspect,image.imageCrop,e.ctrlKey||e.altKey?0:6/scale)
    :undefined
   const frame=croppedFrame??resizeImageFrame(image,direction,localX,localY,proportional)
   const centerX=frame.x+(frame.width-image.width)/2,centerY=frame.y+(frame.height-image.height)/2
   const updated={...image,
    x:image.x+frame.x+centerX*cos-centerY*sin-centerX,
    y:image.y+frame.y+centerX*sin+centerY*cos-centerY,
    width:frame.width,height:frame.height,
    ...(croppedFrame?{imageFillMode:'crop' as const,imageCrop:croppedFrame.imageCrop}:{}),
    ...(edgeCrop&&tile?{imageTileX:(image.imageTileX??0)-frame.x,imageTileY:(image.imageTileY??0)-frame.y}:{}),
   }
   const edgeX=updated.x+(direction.x>0?updated.width:0),edgeY=updated.y+(direction.y>0?updated.height:0)
   setGuides({
    x:snapGuides.x!==undefined&&Math.abs(snapGuides.x-edgeX)<.01?snapGuides.x:undefined,
    y:snapGuides.y!==undefined&&Math.abs(snapGuides.y-edgeY)<.01?snapGuides.y:undefined,
   })
   const next=d.before.map(object=>object.id===image.id?updated:object)
   objectsRef.current=next;setObjects(next)
   return
  }
  setGuides(snapGuides)
  const minimum=moving.length===1&&workflowCardFor(moving[0])?displayObject({...moving[0],width:0,height:0}):undefined
  const signedWidth=Math.max(minimum?.width??-Infinity,Math.round(bounds.width+localX*direction.x))
  const signedHeight=Math.max(minimum?.height??-Infinity,Math.round(bounds.height+localY*direction.y))
  const originX=bounds.x+(direction.x<0?bounds.width-signedWidth:0)
  const originY=bounds.y+(direction.y<0?bounds.height-signedHeight:0)
  const sx=bounds.width?signedWidth/bounds.width:0
  const sy=bounds.height?signedHeight/bounds.height:0
  if(d.mode==='resize')setResizeFlip({x:signedWidth<0?-1:1,y:signedHeight<0?-1:1})
  const next=resizeBase.map(o=>{
   if(!d.ids.includes(o.id))return o
   if(d.mode==='move')return {...o,
    x:snapGuides.spacing?.some(guide=>guide.axis==='x')?o.x+x:Math.round(o.x+x),
    y:snapGuides.spacing?.some(guide=>guide.axis==='y')?o.y+y:Math.round(o.y+y)}
   const left=Math.round(bounds.width?originX+(o.x-bounds.x)*sx:originX)
   const right=Math.round(bounds.width?originX+(o.x+o.width-bounds.x)*sx:originX+signedWidth)
   const top=Math.round(bounds.height?originY+(o.y-bounds.y)*sy:originY)
   const bottom=Math.round(bounds.height?originY+(o.y+o.height-bounds.y)*sy:originY+signedHeight)
   const width=Math.abs(right-left),height=Math.abs(bottom-top)
   const pathWidth=o.width||Math.max(1,...(o.pathPoints??[]).map(point=>point.x))
   const pathHeight=o.height||Math.max(1,...(o.pathPoints??[]).map(point=>point.y))
   const centerX=(left+right-o.width)/2-o.x,centerY=(top+bottom-o.height)/2-o.y
   return {...o,x:Math.min(left,right)+centerX*cos-centerY*sin-centerX,
    y:Math.min(top,bottom)+centerX*sin+centerY*cos-centerY,width,height,
    pathPoints:o.pathPoints?.map(point=>({x:width?point.x*width/pathWidth:point.x,y:height?point.y*height/pathHeight:point.y}))}
  })
  objectsRef.current=next;setObjects(next)
 }
 const cancelLayerDrag=()=>{
  const current=drag.current
  if(!current||current.mode==='pan')return false
  drag.current=null
  if(current.changed){objectsRef.current=current.before;setObjects(current.before)}
  setResizeFlip({x:1,y:1})
  setGuides({})
  return true
 }
 const endDrag=()=>{if(drag.current?.mode==='resize')setResizeFlip({x:1,y:1});setIsPanning(false);setGuides({});if(penPoints.current.length){const points=penPoints.current;penPoints.current=[];if(points.length<2)return;const xs=points.map(point=>point.x),ys=points.map(point=>point.y),minX=Math.min(...xs),minY=Math.min(...ys),width=Math.max(2,Math.max(...xs)-minX),height=Math.max(2,Math.max(...ys)-minY),id=`draft:${crypto.randomUUID()}`;commit([...objectsRef.current,{id,name:'钢笔路径',caption:'',group:'concept',x:Math.round(minX),y:Math.round(minY),width,height,shape:'pen',pathPoints:points.map(point=>({x:point.x-minX,y:point.y-minY})),shapeStroke:'#abb6bd',shapeStrokeWidth:2,opacity:100}]);setSelected([id]);openPanel('properties');return}if(shapeDrawing.current){const draft=shapeDraftRef.current;shapeDrawing.current=null;shapeDraftRef.current=null;setShapeDraft(null);if(draft&&draft.width>=4&&draft.height>=4){if(tool==='frame'){
   const items=rootLayers(objectsRef.current,objectsRef.current.filter(item=>{
    const box=boundsFor(item)
    return !lockedIds.has(item.id)&&!hiddenIds.has(item.id)&&box.x>=draft.x&&box.y>=draft.y&&box.x+box.width<=draft.x+draft.width&&box.y+box.height<=draft.y+draft.height
   }).map(item=>item.id))
   createContainer('frame',items,draft)
  }else{
   const id=`draft:${crypto.randomUUID()}`
   const object=draft.textMode==='canvas'?{...draft,id,height:Math.max(30,draft.height)}:{...draft,id}
   const parent=[...objectsRef.current].reverse().find(item=>item.container==='frame'&&!lockedIds.has(item.id)&&!hiddenIds.has(item.id)&&object.x>=item.x&&object.y>=item.y&&object.x+object.width<=item.x+item.width&&object.y+object.height<=item.y+item.height)
   if (draft.textMode==='canvas') {
    cancelTextDraft.current=false
    setTextDraft({object:{...object,parentId:parent?.id},projectId:project.id,documentId:canvas.document?.id})
   } else {
    commit([...objectsRef.current,{...object,parentId:parent?.id}]);setSelected([id]);openPanel('properties')
   }
  }}setTool('select');return}
  const finished=drag.current
  if(!finished)return
  drag.current=null
  if(finished.changed&&finished.mode==='move'&&finished.clickObjectId&&selected.some(id=>boardPlans.some(plan=>plan.id===id||id.startsWith(plan.id+':')))){
   const anchor=finished.before.find(object=>object.id===finished.clickObjectId)
   const moved=objectsRef.current.find(object=>object.id===finished.clickObjectId)
   if(anchor&&moved){
    objectsRef.current=finished.before
    void movePlanSelection(anchor.id,moved.x-anchor.x,moved.y-anchor.y).catch(error=>{setObjects(objectsRef.current);setMessage(error.message)})
    return
   }
  }
  if(finished.changed&&finished.mode!=='pan')commit(objectsRef.current,finished.before)
  else if(finished.clickObjectId&&server?.onSelectCanvasNode)selectSingleObject(finished.clickObjectId)
 }
 const renderResizeHandles=(object?:CanvasObject,box?:{x:number;y:number;width:number;height:number})=>{
  const automaticHeight=!!(object&&(autoHeightText(object)||workflowResultFor(object)))
  return (workflowConnectMode?resizeCorners:[...resizeCorners,...resizeEdges]).filter(direction=>!automaticHeight||direction.x).map(direction=>{
   const effectiveDirection=automaticHeight?{...direction,y:0}:direction
   const x=direction.x*resizeFlip.x,y=direction.y*resizeFlip.y
   const horizontal=(x*(object?.flippedX?-1:1)+1)/2,vertical=(y*(object?.flippedY?-1:1)+1)/2
   const angle=Math.atan2(effectiveDirection.y*resizeFlip.y,x)+(object?.rotation??0)*Math.PI/180
   const cursor=resizeCursors[(Math.round(angle/(Math.PI/4))%4+4)%4]
   return <span key={direction.label} className="canvas-resize" role="button"
    aria-label={`从${direction.label}调整${object?.name??'选区'}大小`}
    style={{left:box?box.x-1+box.width*horizontal:`${horizontal*100}%`,top:box?box.y-1+box.height*vertical:`${vertical*100}%`,cursor}}
    onPointerDown={event=>startDrag(event,'resize',object?.id,effectiveDirection)}
    onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={()=>{if(!cancelLayerDrag())endDrag()}}/>
  })
 }
 const [hoveredLayerId,setHoveredLayerId]=useState<string|null>(null)
 const hoveredLayer=tool==='select'&&view==='canvas'&&!marqueeRect&&!isPanning&&!renamingLayer
  ?objects.find(object=>object.id===hoveredLayerId&&!hiddenIds.has(object.id)):undefined
 const hoveredGroupBounds=hoveredLayer?.container==='group'?displayedBoundsFor(hoveredLayer):null
 const updateCanvasHover=(event:ReactPointerEvent<HTMLDivElement>)=>{
  const hit=(event.target as Element).closest<HTMLElement>('[data-canvas-object-id],[data-canvas-label-id],[data-connection-anchor-id]')
  const mouse=event.pointerType==='mouse'&&view==='canvas'&&!drag.current
  setHoveredLayerId(mouse&&tool==='select'?hit?.dataset.canvasLabelId??hit?.dataset.canvasObjectId??hit?.dataset.connectionAnchorId??null:null)
  if(mouse&&!hit){
   const bounds=event.currentTarget.getBoundingClientRect()
   hoverDotsRef.current?.setCenter(event.clientX-bounds.left,event.clientY-bounds.top)
  }else hoverDotsRef.current?.clear()
 }
 const clearCanvasHover=()=>{setHoveredLayerId(null);hoverDotsRef.current?.clear()}
 const worldCenter=()=>{const board=boardRef.current;const scale=zoomRef.current/100;return {x:((board?.clientWidth||0)/2-cameraRef.current.x)/scale-50,y:((board?.clientHeight||0)/2-cameraRef.current.y)/scale-68}}
 const addResources=async(ids:string[],point?:{x:number;y:number})=>{
  if(resourceDisabled||resourceRequest.current||!ids.length)return
  const wanted=ids.flatMap(id=>{const item=resourceItems.find(resource=>resource.assetId===id);return item?[item]:[]})
  if(wanted.length!==ids.length)return
  const controller=new AbortController()
  resourceRequest.current=controller
  setAddingResources(true);setResourceError('')
  const center=point??worldCenter()
  try{
   const items=server?await Promise.all(wanted.map(item=>resolveCanvasResource(project.id,item,controller.signal))):wanted
   if(controller.signal.aborted)return
   const width=180,height=150,spacing=200,columns=Math.min(3,items.length)
   const startX=center.x-(point?0:((columns-1)*spacing+width)/2)
   const startY=center.y-(point?0:((Math.ceil(items.length/columns)-1)*170+height)/2)
   const added:CanvasObject[]=items.map((item,index)=>({
    id:`draft:${crypto.randomUUID()}`,name:item.assetName,caption:'项目资产参考',group:'reference',
    x:Math.round(startX+index%columns*spacing),y:Math.round(startY+Math.floor(index/columns)*170),
    width,height,opacity:100,image:item.image,material:item.ref,materialStatus:item.image?'ready':undefined,
    references:[{assetId:item.assetId,versionId:item.versionId}],
   }))
   commit([...objectsRef.current,...added])
   setSelected(added.map(item=>item.id))
   setResourceSelection(selection=>selection.filter(id=>!ids.includes(id)))
  }catch(reason){
   if(!controller.signal.aborted)setResourceError(reason instanceof Error?reason.message:'添加资源失败，请重试。')
  }finally{
   if(resourceRequest.current===controller){resourceRequest.current=null;if(!controller.signal.aborted)setAddingResources(false)}
  }
 }
 const requestResourceDelete=(id?:string)=>{
  if(resourceDisabled||deleteRequest.current)return
  const ids=id&&!resourceSelection.includes(id)?[id]:resourceSelection
  const items=resourceItems.filter(item=>ids.includes(item.assetId))
  if(!items.length)return
  setResourceDeleteError('')
  setResourceDelete({projectId:project.id,items})
 }
 const confirmResourceDelete=async()=>{
  if(!resourceDelete||resourceDelete.projectId!==project.id||resourceDisabled||deleteRequest.current)return
  deleteRequest.current=true
  setDeletingResources(true);setResourceDeleteError('')
  const remaining=[...resourceDelete.items],removed:string[]=[]
  try{
   for(const item of resourceDelete.items){
    await canvas.trashResource(item.assetId)
    removed.push(item.assetId);remaining.shift()
   }
   setResourceDelete(null)
  }catch(error){
   setResourceDelete({...resourceDelete,items:remaining})
   setResourceDeleteError(error instanceof Error?error.message:'删除资源失败，请重试。')
  }finally{
   if(removed.length){
    setAssetMarks(current=>Object.fromEntries(Object.entries(current).filter(([id])=>!removed.includes(id))))
    if(server)setRemovedResources(current=>({...current,[project.id]:{ids:removed,revision:(current[project.id]?.revision??0)+1}}))
    setResourceSelection(current=>current.filter(id=>!removed.includes(id)))
    resourceDrag.current=resourceDrag.current.filter(id=>!removed.includes(id))
   }
   deleteRequest.current=false
   setDeletingResources(false)
  }
 }
 const dragResource=(event:React.DragEvent,id:string)=>{
  resourceDrag.current=resourceSelection.includes(id)?resourceSelection:[id]
  event.dataTransfer.setData('application/x-forge-canvas-resource','project-resource')
  event.dataTransfer.effectAllowed='copy'
 }
 const dropResource=(event:React.DragEvent<HTMLDivElement>)=>{
  if(!resourceDrag.current.length||!event.dataTransfer.types.includes('application/x-forge-canvas-resource'))return
  event.preventDefault()
  const ids=resourceDrag.current;resourceDrag.current=[]
  flushPendingViewport()
  const rect=event.currentTarget.getBoundingClientRect(),scale=zoomRef.current/100
  void addResources(ids,{x:(event.clientX-rect.left-cameraRef.current.x)/scale,y:(event.clientY-rect.top-cameraRef.current.y)/scale})
 }
 const importImageTypes=server?'image/png,image/jpeg,image/webp':'image/png,image/jpeg,image/webp,image/gif,image/svg+xml'
 const canImportImages=canEdit&&view==='canvas'&&!imageUploading&&!canvas.recoveryWarning&&
  !['recovering','failed'].includes(canvas.recovery.phase)&&
  (canvas.saveState==='Saved'||Boolean(server?.directDraft&&canvas.saveState==='Unsaved'))
 const importFiles=async(files:File[],point?:{x:number;y:number})=>{
  if(!files.length||imageImportRequest.current)return
  if(!canImportImages||isSavePending?.()){
   setFileImportError('当前无法导入图片，请等待画布就绪后重试。')
   return
  }
  const request={}
  imageImportRequest.current=request
  setImportingImages(true)
  setFileImportError('')
  const before=clone(objectsRef.current)
  const center=worldCenter()
  const columns=Math.min(files.length,3)
  const start=point??{
   x:center.x-(columns*280-20)/2,
   y:center.y-(Math.ceil(files.length/columns)*210-20)/2,
  }
  const imported:CanvasObject[]=[],failures:string[]=[]
  try{
   for(const file of files){
    if(imageImportRequest.current!==request)return
    if(!importImageTypes.split(',').includes(file.type)){
     failures.push(`${file.name || '文件'}：不支持此文件类型。`)
     continue
    }
    const index=imported.length
    const position={x:Math.round(start.x+index%columns*280),y:Math.round(start.y+Math.floor(index/columns)*210)}
    try{
     const result=await canvas.importImage({bytes:file,fileName:file.name,position})
     if(result.ok)imported.push(result.object)
     else{
      failures.push(`${file.name}：${result.message}`)
      if(result.recoveryId)break
     }
    }catch(error){
     failures.push(`${file.name}：${error instanceof Error?error.message:'导入失败。'}`)
    }
   }
   if(imageImportRequest.current!==request)return
   if(imported.length){
    setPast(p=>[...p.slice(-39),{before,after:[...before,...imported]}])
    setFuture([])
    setSelected(imported.map(object=>object.id))
    openPanel('properties')
    setMessage(`已导入 ${imported.length} 张图片`)
   }
   if(failures.length)setFileImportError(failures.length===1?failures[0]:`${failures.length} 个文件导入失败。 ${failures[0]}`)
  }finally{
   if(imageImportRequest.current===request){imageImportRequest.current=null;setImportingImages(false)}
  }
 }
 const selectableLayers=objects.filter(object=>!hiddenIds.has(object.id)&&!lockedIds.has(object.id))
 const selectAll=()=>setSelected(rootLayers(objects,selectableLayers.map(object=>object.id)).map(object=>object.id))
 const canReplace=canEdit&&canvas.saveState==='Saved'&&!isSavePending?.()&&!multiSelection&&!!selectedObject&&isImageLayer(selectedObject)&&!lockedIds.has(selectedObject.id)
 const replaceOptions=resourceItems.filter(item=>server||item.ref?.mediaType?.startsWith('image/'))
 const openReplace=(opener?:HTMLElement)=>{
  if(!canReplace||!selectedObject)return
  modalOpener.current=opener??(document.activeElement instanceof HTMLElement?document.activeElement:null)
  setImageChoice('');setImageReplaceObjectId(selectedObject.id);setImageUploadError('');setReplaceImageOpen(true)
 }
 const replaceFromResource=async()=>{
  const source=replaceOptions.find(item=>item.assetId===imageChoice)
  if(!source||!imageReplaceObjectId||!canReplace||imageUploading)return
  const id=imageReplaceObjectId
  setImageUploading(true);setImageUploadError('')
  try{
   const item=server?await resolveCanvasResource(project.id,source,AbortSignal.timeout(15000)):source
   if(!item.ref?.mediaType?.startsWith('image/')){setImageUploadError('请选择有可用图片版本的项目资产。');return}
   const current=objectsRef.current.find(object=>object.id===id)
   if(!current)return
   const connections=(current.references??[]).flatMap(ref=>ref.objectId?[{objectId:ref.objectId,workflowInput:ref.workflowInput}]:[])
   patch(id,{image:item.image,material:item.ref,materialStatus:item.image?'ready':'loading',
    references:[...connections,{assetId:item.assetId,versionId:item.versionId}]})
   setReplaceImageOpen(false);setImageReplaceObjectId(null)
  }catch(error){setImageUploadError(error instanceof Error?error.message:'替换图片失败。')}
  finally{setImageUploading(false)}
 }
 const uploadReplacement=async(event:React.ChangeEvent<HTMLInputElement>)=>{
  const file=event.currentTarget.files?.[0]
  event.currentTarget.value=''
  if(!file||!imageReplaceObjectId||imageImportRequest.current)return
  const before=clone(objectsRef.current)
  setImageUploading(true)
  setImageUploadError('')
  try{
   const result=await canvas.importImage({bytes:file,fileName:file.name,objectId:imageReplaceObjectId})
   if(!result.ok){setImageUploadError(result.message);return}
   setPast(p=>[...p.slice(-39),{before,after:before.map(object=>object.id===result.objectId?result.object:object)}])
   setFuture([])
   setSelected([result.objectId])
   openPanel('properties')
   setReplaceImageOpen(false)
   setImageReplaceObjectId(null)
   setMessage('已替换图片，旧素材已保留')
  }catch(error){setImageUploadError(error instanceof Error?error.message:'替换图片失败。')}
  finally{setImageUploading(false)}
 }
 const addNote=()=>{const id=`draft:${crypto.randomUUID()}`;const center=worldCenter();commit([...objectsRef.current,{id,name:'便笺',caption:'',group:'note',x:Math.round(center.x-130),y:Math.round(center.y-38),width:260,height:76,text:'输入创作方向',opacity:100}]);setSelected([id]);openPanel('properties')}
 const finishTextDraft=(value:string)=>{
  setTextDraft(null)
  if(cancelTextDraft.current||!textDraft||!canEdit||!value.trim()||textDraft.projectId!==project.id||textDraft.documentId!==canvas.document?.id)return
  commit([...objectsRef.current,{...textDraft.object,text:value}])
  setSelected([textDraft.object.id])
  openPanel('properties')
 }
 const generateGame=async(intent=gamePrompt)=>{
  const request=intent.trim();if(!request||gameGenerating||canvas.saveState!=='Saved')return
  setGamePrompt(request);setGameGenerating(true);setGameConversation(messages=>[...messages,{role:'user',text:request},{role:'assistant',text:'正在生成游戏原型…',state:'pending'}]);openPanel('agent')
  try{
   const existing=objects.find(object=>object.gameHtml)
   const context=[project.name,project.description,project.style,...Object.entries(project.specs||{}).map(([key,value])=>`${key}: ${value}`)].filter(Boolean).join('\n').slice(0,4000)
   const prompt=existing?.gameHtml
    ?`请基于当前游戏原型进行增量修改。只返回完整、可独立运行的 HTML 游戏，不要 Markdown 代码围栏。\n\n玩家修改要求：${request}\n\n当前 HTML：\n${existing.gameHtml.slice(0,60000)}`
    :`根据用户需求制作一个可直接游玩的单文件 HTML 游戏原型。只返回完整 HTML，不要 Markdown 代码围栏。必须包含内联 CSS 与 JavaScript、清楚的操作说明、可重玩机制；适配 720×460 预览区域。不要外部脚本、网络请求、远程资源或依赖。\n\n用户需求：${request}\n\n输出 HTML。`
   const result=await canvas.generateGame({projectId:project.id,prompt,context})
   if(!result.ok)throw new Error(result.error.message)
   const {html,title}=result.value
   if(existing){
    patch(existing.id,{name:title,caption:request,gameHtml:html,result:true})
    setSelected([existing.id]);setFocusedGameId(existing.id)
    fitSelection(visualBounds(existing),'layer')
   }else{
    const id=canvas.add({name:title,caption:request,group:'concept',x:0,y:0,width:720,height:460,opacity:100,result:true,gameHtml:html,source:'TokenBox 游戏原型'})
    setSelected([id]);setFocusedGameId(id)
    fitSelection({x:0,y:0,width:720,height:460},'layer')
   }
   setGameConversation(messages=>messages.map((message,index)=>index===messages.length-1?{role:'assistant',text:result.value.summary||`${title}已生成，可以继续描述修改。`}:message));setGamePrompt('')
   setMessage(existing?'游戏原型已更新，可撤销回到上一版。':'游戏原型已生成，正在保存到画布。')
  }catch(error){const message=error instanceof Error?error.message:'游戏原型生成失败，请重试。';setGameConversation(messages=>messages.map((item,index)=>index===messages.length-1?{role:'assistant',text:message,state:'error'}:item))}
  finally{setGameGenerating(false)}
 }
 useEffect(()=>{
  if(server||canvas.status!=='ready'||canvas.readyProjectId!==project.id||prototypeStarted.current)return
  const initialPrompt=sessionStorage.getItem('forge.canvas.prototype-prompt')
  if(!initialPrompt?.trim()||canvas.saveState!=='Saved')return
  prototypeStarted.current=true;sessionStorage.removeItem('forge.canvas.prototype-prompt');void generateGame(initialPrompt)
 },[canvas.status,canvas.readyProjectId,canvas.saveState,generateGame,project.id,server])
 const startMarquee=(event:ReactPointerEvent<HTMLDivElement>)=>{
  if(!event.isPrimary||event.button!==0||marquee.current)return
  const board=boardRef.current
  if(!board)return
  const bounds=board.getBoundingClientRect()
  flushPendingViewport()
  board.focus({preventScroll:true})
  event.preventDefault()
  marquee.current={pointerId:event.pointerId,x:event.clientX-bounds.left,y:event.clientY-bounds.top,previous:selected,additive:event.shiftKey}
  board.setPointerCapture(event.pointerId)
 }
 const updateMarquee=(event:ReactPointerEvent<HTMLDivElement>,phase:'drag'|'release'='drag')=>{
  const start=marquee.current
  if(!start||start.pointerId!==event.pointerId)return
  const bounds=event.currentTarget.getBoundingClientRect()
  const x=event.clientX-bounds.left,y=event.clientY-bounds.top
  if(Math.hypot(x-start.x,y-start.y)<4){
   setMarqueeRect(null)
   setSelected(phase==='release'&&!start.additive?[]:start.previous)
   return
  }
  const left=Math.min(x,start.x),top=Math.min(y,start.y),right=Math.max(x,start.x),bottom=Math.max(y,start.y)
  if(phase==='drag')setMarqueeRect({left,top,width:right-left,height:bottom-top})
  const scale=zoomRef.current/100,viewport=cameraRef.current
  const hits=objectsRef.current.filter(object=>{
   if(hiddenIds.has(object.id)||lockedIds.has(object.id)||object.container==='group')return false
   const box=visualBounds(displayObject(object)),objectLeft=viewport.x+(box.x+50)*scale,objectTop=viewport.y+(box.y+68)*scale
   return objectLeft<=right&&objectLeft+box.width*scale>=left&&objectTop<=bottom&&objectTop+box.height*scale>=top
  }).map(object=>pickLayer(object.id,false))
  for(const node of boardRef.current?.querySelectorAll<HTMLElement>('[data-plan-node]')??[]){
   const box=node.getBoundingClientRect()
   if(box.left-bounds.left<=right&&box.right-bounds.left>=left&&box.top-bounds.top<=bottom&&box.bottom-bounds.top>=top)hits.push(node.dataset.planNode!)
  }
  setSelected(start.additive?[...new Set([...start.previous,...hits]) ]:[...new Set(hits)])
 }
 const finishMarquee=(reason:'release'|'interrupted'|'escape',event?:ReactPointerEvent<HTMLDivElement>)=>{
  const start=marquee.current
  if(!start||(event&&start.pointerId!==event.pointerId))return
  if(reason==='escape')setSelected(start.previous)
  else if(reason==='release'&&event)updateMarquee(event,reason)
  marquee.current=null
  setMarqueeRect(null)
  const board=boardRef.current
  if(board?.hasPointerCapture(start.pointerId))board.releasePointerCapture(start.pointerId)
 }
 const startBlankGesture=(event:ReactPointerEvent<HTMLDivElement>)=>{
  if(event.target!==event.currentTarget||view!=='canvas')return
  if(handMode)startDrag(event,'pan')
  else if(tool==='select')startMarquee(event)
 }
 const startShape=(e:ReactPointerEvent<HTMLDivElement>)=>{
  if(e.button!==0||(tool!=='rectangle'&&tool!=='ellipse'&&tool!=='frame'&&tool!=='text'))return
  const rect=boardRef.current?.getBoundingClientRect()
  if(!rect)return
  e.preventDefault()
  e.stopPropagation()
  boardRef.current?.focus({preventScroll:true})
  const scale=zoomRef.current/100
  const x=(e.clientX-rect.left-cameraRef.current.x)/scale-50
  const y=(e.clientY-rect.top-cameraRef.current.y)/scale-68
  shapeDrawing.current={shape:tool,x,y}
  const bounds={id:'draft:shape-preview',caption:'',x,y,width:0,height:0,opacity:100}
  const draft:CanvasObject=tool==='text'
   ?{...bounds,name:'文本',group:'text',textMode:'canvas',textSizing:'auto-height',text:''}
   :{...bounds,name:tool==='frame'?'画框':tool==='rectangle'?'矩形':'椭圆',group:'concept',shape:tool==='frame'?'rectangle':tool,shapeFill:'#a6bbc0',shapeFillOpacity:10,shapeStroke:'#abb6bd',shapeStrokeWidth:1,cornerRadius:0}
  shapeDraftRef.current=draft
  setShapeDraft(draft)
  e.currentTarget.setPointerCapture(e.pointerId)
 }
 const cancelTextDrawing=()=>{
  if(shapeDrawing.current?.shape!=='text')return false
  shapeDrawing.current=null
  shapeDraftRef.current=null
  setShapeDraft(null)
  return true
 }
 const startPen=(e:ReactPointerEvent<HTMLDivElement>)=>{
  const board=boardRef.current
  if(e.button!==0||tool!=='pen'||!board)return
  e.preventDefault()
  e.stopPropagation()
  board.focus({preventScroll:true})
  const rect=board.getBoundingClientRect(),scale=zoomRef.current/100
  penPoints.current=[{x:(e.clientX-rect.left-cameraRef.current.x)/scale-50,y:(e.clientY-rect.top-cameraRef.current.y)/scale-68}]
  e.currentTarget.setPointerCapture(e.pointerId)
 }
 const planEditBusy=useRef(false)
 const [planRefresh,setPlanRefresh]=useState(0)
 const [confirmPlanDelete,setConfirmPlanDelete]=useState<{description:string;run:()=>void}|null>(null)
 async function persistPlanEdit(next:CanvasObject[],edit:unknown){
  const doc=canvas.document
  if(!doc||planEditBusy.current||canvas.isSavePending?.()||canvas.saveState!=='Saved')throw Error('请等待当前画布编辑保存。')
  planEditBusy.current=true
  try{
   const before=new Map(objectsRef.current.map(object=>[object.id,object]))
   const ids=next.map(object=>object.id)
   const path=`/api/v1/projects/${project.id}/canvases/${doc.id}` as const
   const result=await apiClient.patch<ConnectionCanvas&{planInverse:string}>(path,{planEdit:edit,expectedRevision:doc.revision,objectIds:ids,
    deleteIds:[...before.keys()].filter(id=>!ids.includes(id)),
    upsert:next.filter(object=>before.get(object.id)!==object).map(object=>({...canvasObjectInput(object),id:object.id,projectId:project.id,documentId:doc.id,revision:1}))})
   await server?.onGeneratedCanvasSaved(result)
   setPlanRefresh(version=>version+1)
   setSelected([])
   return result.planInverse
  }finally{planEditBusy.current=false}
 }
 function movePlanSelection(id:string,dx:number,dy:number){
  const ids=selected.includes(id)?selected:[id]
  const plans=boardPlans.flatMap(plan=>{
   const board=plan.draft.board
   const whole=ids.includes(plan.id)
   const moves=board.groups.filter(group=>whole||ids.includes(plan.id+':'+group.id))
    .map(group=>({groupId:group.id,x:group.x+dx,y:group.y+dy}))
   return whole||moves.length?[{id:plan.id,version:plan.draft_version,moves:[...moves,...(whole?[{x:board.x+dx,y:board.y+dy}]:[])]}]:[]
  })
  const before=objectsRef.current
  const moving=new Set(familyIds(ids.filter(id=>!lockedIds.has(id))))
  const after=before.map(object=>moving.has(object.id)?{...object,x:object.x+dx,y:object.y+dy}:object)
  return persistPlanEdit(after,{plans}).then(planInverse=>{
   setPast(stack=>[...stack.slice(-39),{before,after,planInverse}])
   setFuture([])
   setSelected(ids)
  })
 }
 const deleteSelected=(explicit?:{planId:string;groupId?:string;taskId?:string})=>{
 if(!canEdit||planEditBusy.current)return
 const plans=boardPlans.flatMap(plan=>{
  if(explicit&&explicit.planId!==plan.id)return []
  const remove=explicit?!explicit.groupId&&!explicit.taskId:selected.includes(plan.id)
  const groups=plan.draft.board.groups.filter(group=>explicit?group.id===explicit.groupId&&!explicit.taskId:selected.includes(plan.id+':'+group.id)).map(group=>group.id)
  const tasks=explicit?.taskId?[explicit.taskId]:[]
  return remove||groups.length||tasks.length?[{id:plan.id,version:plan.draft_version,remove,groups,tasks,
   groupCount:remove?plan.draft.board.groups.length:groups.length,
   taskCount:plan.draft.tasks.filter(task=>remove||groups.includes(task.groupId??"")||tasks.includes(task.id)).length}]:[]
 })
 if(!plans.length&&!selected.length)return;const removed=new Set(familyIds(explicit?[]:selected.filter(id=>!lockedIds.has(id))));if(!removed.size&&!plans.length)return
 const runningNodeRemoved=nodeRuns.some(run=>removed.has(run.targetId)&&['queued','running','paused'].includes(run.state))
 const before=objectsRef.current
 const after=before.filter(o=>!removed.has(o.id)).map(object=>{
  if(!object.references?.some(reference=>reference.objectId&&removed.has(reference.objectId)))return object
  return {...object,references:object.references.flatMap(reference=>{
   if(!reference.objectId||!removed.has(reference.objectId))return [reference]
   return reference.assetId||reference.versionId?[{assetId:reference.assetId,versionId:reference.versionId}]:[]
  })}
 })
 const entry={before,after}
 if(plans.length){
  setConfirmPlanDelete({description:`将移除 ${removed.size} 个普通对象、${plans.filter(plan=>plan.remove).length} 份规划、${plans.reduce((sum,p)=>sum+p.groupCount,0)} 个阶段和 ${plans.reduce((sum,p)=>sum+p.taskCount,0)} 项任务。`,
   run:()=>{setConfirmPlanDelete(null);if(objectsRef.current!==before){setMessage('画布已更新，请重新选择要删除的对象。');return}
   void persistPlanEdit(after,{plans}).then(planInverse=>{
    setPast(p=>[...p.slice(-39),{...entry,planInverse}]);setFuture([]);setMessage('已删除所选对象。')
   }).catch(error=>setMessage(error.message))}})
  return
 }
 setPast(p=>[...p.slice(-39),entry])
 setFuture([]);objectsRef.current=after;setObjects(after);canvas.persist(after)
 setSelected([]);setReference(r=>r.filter(id=>!selected.includes(id)));if(panel!=='agent')setPanel('info');if(runningNodeRemoved){setNodeRuns(current=>current.filter(run=>!removed.has(run.targetId)));setMessage('已删除 Output，正在运行的结果不会写回画布。')}}
 const pasteLayers=(items:CanvasObject[],suffix='')=>{
  const ids=new Map(items.map(item=>[item.id,`draft:${crypto.randomUUID()}`]))
  const copies=items.map(item=>({...item,id:ids.get(item.id)!,parentId:item.parentId?(ids.get(item.parentId)??(objectsRef.current.some(o=>o.id===item.parentId)?item.parentId:null)):null,
   name:item.name+suffix,x:item.x+24,y:item.y+24,locked:false}))
  commit([...objectsRef.current,...copies])
  setSelected(rootLayers(copies,copies.map(item=>item.id)).map(item=>item.id))
 }
 const copySelection=()=>{
  clipboard.current=clone(layerFamily(objectsRef.current,selected))
  setCanPaste(clipboard.current.length>0)
 }
 const duplicate=()=>{const ids=selected.filter(id=>!lockedIds.has(id));if(ids.length)pasteLayers(layerFamily(objectsRef.current,ids),' 副本')}
 const arrange=(action:Arrangement)=>{
  const roots=rootLayers(objectsRef.current,selected).filter(object=>!lockedIds.has(object.id)&&!hiddenIds.has(object.id))
  const arranged=arrangeSelection(roots.map(object=>({...boundsFor(object),id:object.id})),action)
  const offsets=new Map<string,{x:number;y:number}>()
  arranged.forEach((target,index)=>{
   const before=boundsFor(roots[index])
   for(const id of familyIds([target.id]))offsets.set(id,{x:target.x-before.x,y:target.y-before.y})
  })
  commit(objectsRef.current.map(object=>{const offset=offsets.get(object.id);return offset?{...object,x:object.x+offset.x,y:object.y+offset.y}:object}))
 }
 const transformSelection=(transform:{rotation:number}|{turn:number}|{flip:'x'|'y'})=>{
  if(!canEdit||!selectedObject)return
  const current=objectsRef.current.find(object=>object.id===selectedObject.id)
  if(!current)return
  const family=layerFamily(objectsRef.current,[current.id])
  if(family.some(object=>lockedIds.has(object.id)))return
  if('flip' in transform&&family.some(object=>readCanvasOutputDraft(object.domainContent)))return
  const previous=current.rotation??0
  const rotation='rotation' in transform?transform.rotation:
   'turn' in transform?normalizeRotation(previous+transform.turn):undefined
  if(previous===rotation)return
  const bounds=current.container==='group'?displayedBoundsFor(current):displayObject(current)
  const pivot={x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2}
  const operation='flip' in transform?transform:{turn:((rotation??previous)-previous)%360}
  const changes=new Map(family.map(object=>{
   const shown=displayObject(object)
   const next=transformLayer(shown,pivot,operation)
   return [object.id,{...next,x:object.x+(next.x-shown.x),y:object.y+(next.y-shown.y),
    ...(object.id===current.id&&rotation!==undefined?{rotation}:{})}]
  }))
  commit(objectsRef.current.map(object=>changes.has(object.id)?{...object,...changes.get(object.id)}:object))
 }
 const measureSafeViewportRect=(board:HTMLElement)=>{
  const viewport=board.getBoundingClientRect()
  const toBox=(element:Element|null|undefined)=>{
   if(!element)return null
   const rect=element.getBoundingClientRect()
   if(rect.width<=0||rect.height<=0)return null
   return {left:rect.left-viewport.left,top:rect.top-viewport.top,right:rect.right-viewport.left,bottom:rect.bottom-viewport.top,width:rect.width,height:rect.height}
  }
  const boxes=(root:ParentNode|null|undefined,selector:string)=>
   Array.from(root?.querySelectorAll(selector)??[]).map(toBox).filter((box):box is NonNullable<typeof box>=>Boolean(box))
  const workspace=workspaceRef.current
  const zoomBoxes=boxes(workspace,'.canvas-zoom')
  return computeSafeViewportRect({width:board.clientWidth,height:board.clientHeight},{
   top:[...boxes(workspace,'.canvas-ruler-top, .canvas-topbar'),...zoomBoxes.filter(box=>box.bottom<=board.clientHeight/2)],
   topLeft:toBox(workspace?.querySelector('.canvas-project-context')),
   bottom:[...boxes(workspace,'.canvas-ai-dock'),...boxes(document,'.pp-selection-bar'),...zoomBoxes.filter(box=>box.top>board.clientHeight/2)],
   left:[...boxes(workspace,'.canvas-left-panel'),...boxes(board.parentElement,'.canvas-ruler-left')],
   right:boxes(workspace,'.canvas-side:not(.closed)'),
  })
 }
 const fitSelection=(bounds:typeof selectedBounds,mode:FramingMode='fit')=>{
  const board=boardRef.current
  if(!board||!bounds)return
  flushPendingViewport()
  const safeRect=measureSafeViewportRect(board)
  const from={...cameraRef.current,zoom:zoomRef.current}
  const to=computeFramedViewport({bounds,safeRect,currentZoom:from.zoom,mode})
  const moveViewport=(position:CanvasViewport)=>{
   if(mode==='layer')setCameraPosition(position.x,position.y)
   else writeViewport(position)
  }
  if(mode==='fit'||window.matchMedia('(prefers-reduced-motion: reduce)').matches){
   moveViewport(to)
   return
  }
  const start=performance.now()
  const slide=(now:number)=>{
   const progress=Math.min(1,(now-start)/260)
   const eased=1-(1-progress)**3
   moveViewport({zoom:from.zoom+(to.zoom-from.zoom)*eased,x:from.x+(to.x-from.x)*eased,y:from.y+(to.y-from.y)*eased})
   viewportSlideRef.current=progress<1?requestAnimationFrame(slide):null
  }
  viewportSlideRef.current=requestAnimationFrame(slide)
 }
 const framePlan=(plan:CanvasPlan,onlyIfObscured=false)=>{
  const board=boardRef.current
  if(!board)return
  const hasNarrowPanel=window.innerWidth<=800&&(inspectorOpen||layersOpen)
  if(onlyIfObscured&&!hasNarrowPanel){
   const bounds=board.getBoundingClientRect(), safe=measureSafeViewportRect(board)
   const node=board.querySelector(`[data-production-plan="${CSS.escape(plan.id)}"]`)
   const headers=[node?.querySelector('.pp-overview'),node?.querySelector('.pp-stage header')]
   if(headers.every(el=>{
    const rect=el?.getBoundingClientRect()
    return rect&&rect.left>=bounds.left+safe.left-1&&rect.right<=bounds.left+safe.right+1&&rect.top>=bounds.top+safe.top-1&&rect.bottom<=bounds.top+safe.bottom+1
   }))return
  }
  const fit=()=>fitSelection(productionPlanFrameBounds(plan),'plan')
  if(hasNarrowPanel){
   setInspectorOpen(false);setLayersOpen(false);server?.onDirectorToggle?.(false)
   requestAnimationFrame(fit)
  }else fit()
 }
 const knownBoardIds=useRef<{canvas:string;ids:Set<string>}|null>(null)
 const receiveBoardsRef=useRef<(plans:CanvasPlan[])=>void>(()=>{})
 receiveBoardsRef.current=plans=>{
   const canvasId=canvas.document?.id
   if(!canvasId)return
   const previous=knownBoardIds.current
   const added=previous?.canvas===canvasId?plans.filter(p=>!previous.ids.has(p.id)):[]
   knownBoardIds.current={canvas:canvasId,ids:new Set(plans.map(p=>p.id))}
   setBoardPlans(plans)
   const linked=plans.find(p=>location.hash==='#plan-'+encodeURIComponent(p.id))
   if(linked){
     history.replaceState(history.state,'',location.pathname+location.search)
     framePlan(linked)
     return
   }
   const latest=added.at(-1)
   if(latest){
     framePlan(latest)
     return
   }
   const hadSaved=hadSavedWorkspaceStateRef.current?.key===workspaceStateKey
     ?hadSavedWorkspaceStateRef.current.hadSaved
     :Boolean(workspaceStateKey&&readCanvasWorkspaceState(workspaceStateKey))
   if(previous?.canvas!==canvasId&&plans.length>0&&canvas.status==='ready'&&canvas.objects.length===0&&objectsRef.current.length===0&&!hadSaved&&!userAdjustedViewportRef.current){
     framePlan(plans[0]!)
   }
 }
 const receiveBoards=useCallback((plans:CanvasPlan[])=>receiveBoardsRef.current(plans),[])
 const generationRunsFor=(canvasId:string)=>{
  if(revealedGenerationRuns.current?.projectId!==project.id||revealedGenerationRuns.current.canvasId!==canvasId)
   revealedGenerationRuns.current={projectId:project.id,canvasId,pending:new Set(),saved:new Set(),hasSnapshot:false}
  return revealedGenerationRuns.current
 }
 const focusPendingGeneration=(runs:CanvasGenerationRun[])=>{
  if(!canvas.document)return
  const {pending,saved}=generationRunsFor(canvas.document.id)
  const fresh=runs.filter(run=>!pending.has(run.runId)&&!saved.has(run.runId))
  const run=fresh.at(-1)
  if(!run)return
  const targetId=run.generation.targetObjectId
  const target=targetId&&objects.find(object=>object.id===targetId&&!hiddenIds.has(object.id))
  const bounds=targetId?(target?displayedBoundsFor(target):null):selectionBounds(run.generation.slots)
  if(!bounds)return
  fresh.forEach(item=>pending.add(item.runId))
  fitSelection(bounds,'layer')
 }
 const revealNewResults=useEffectEvent(()=>{
  if(!canvas.document)return
  const state=generationRunsFor(canvas.document.id)
  const fresh=new Map<string,CanvasObject[]>()
  for(const object of objects){
   const source=object.domainSource
   const runId=source?.kind==='task'?source.taskRunId:source?.kind==='workflow'?source.workflowExecutionId:undefined
   if(!runId||state.saved.has(runId))continue
   const batch=fresh.get(runId)??[]
   batch.push(object)
   fresh.set(runId,batch)
  }
  for(const runId of fresh.keys())state.saved.add(runId)
  // Seed the first loaded snapshot so opening a canvas does not jump to a past result.
  const hadSnapshot=state.hasSnapshot
  state.hasSnapshot=true
  if(!hadSnapshot||view!=='canvas')return
  const batch=[...fresh.values()].at(-1)
  if(batch)fitSelection(selectionBounds(batch.filter(object=>!hiddenIds.has(object.id)).map(displayedBoundsFor)),'layer')
 })
 useEffect(()=>{
  if(canvas.status==='ready'&&canvas.readyProjectId===project.id&&objects===canvas.objects)revealNewResults()
 },[project.id,canvas.document?.id,canvas.objects,canvas.status,canvas.readyProjectId,objects])
 const zoomSelection=()=>fitSelection(selectedBounds)
 const selectFlow=(ids:string[],mode:'workflow'|'layer'='workflow')=>{
  const targets=objects.filter(object=>ids.includes(object.id)&&!hiddenIds.has(object.id))
  const bounds=selectionBounds(targets.map(displayedBoundsFor))
  if(!bounds)return
  setView('canvas')
  setSelected(targets.map(object=>object.id))
  fitSelection(bounds,mode)
 }
 useImperativeHandle(server?.directorCanvasActions,()=>({
  addText(text){
   if(!canEdit||!canvas.document||!text.trim()||!['Saved','Unsaved'].includes(canvas.saveState))return false
   const board=boardRef.current
   if(!board)return false
   const scale=zoomRef.current/100
   const id=`draft:${crypto.randomUUID()}`
   const object:CanvasObject={id,name:'Agent 回复',caption:'',group:'text',text,textMode:'canvas',textSizing:'auto-height',
    x:(board.clientWidth/2-cameraRef.current.x)/scale-210,y:(board.clientHeight/2-cameraRef.current.y)/scale-68,width:320,height:90,opacity:100}
   commit([...objectsRef.current,object])
   setSelected([id])
   return true
  },
  addArtifact(reference,title){
   if(!canEdit||!canvas.document)return false
   if(objectsRef.current.some(item=>{
    const current=readArtifactMessageReference(item.domainContent)
    return current?.conversationId===reference.conversationId&&current.messageId===reference.messageId
   }))return true
   if(!['Saved','Unsaved'].includes(canvas.saveState))return false
   const board=boardRef.current
   if(!board)return false
   const scale=zoomRef.current/100
   const id=`draft:${crypto.randomUUID()}`
   const object:CanvasObject={id,name:title,caption:'',group:'text',textMode:'canvas',textSizing:'fixed',
    domainContent:{artifactReference:reference},x:(board.clientWidth/2-cameraRef.current.x)/scale-210,
    y:(board.clientHeight/2-cameraRef.current.y)/scale-68,width:320,height:150,opacity:100}
   commit([...objectsRef.current,object])
   setSelected([id])
   return true
  },
  locate(id){
   const object=objectsRef.current.find(item=>item.id===id)
   if(!object||hiddenIds.has(id))return false
   setSelected([id])
   fitSelection(displayedBoundsFor(object),'layer')
   return true
  },
  readText:id=>objectsRef.current.find(item=>item.id===id)?.text,
  selectedProductionTask:prompt=>{
    const selected=selectedBoardTask.current
    const plan=boardPlans.find(p=>p.id===selected?.planId&&p.draft.board.canvasId===canvas.document?.id)
    const task=plan?.draft.tasks.find(t=>t.id===selected?.taskId)
    const requested=prompt.trim().match(/^(?:请)?(?:根据[^，。？！?]{1,100}?)?生成([^，。？！?]{2,80})[。！!]?$/u)?.[1]
    if(selected&&plan&&task&&(/^(?:请)?(?:执行|完成|制作)当前选中的(?:制作)?任务[。！!]?$/u.test(prompt.trim())||!!requested&&[task.title,task.expectedOutput].includes(requested)))
      return {...selected,revision:plan.head_revision??0}
  },
  locatePlan:id=>{
    const plan=boardPlans.find(p=>p.id===id)
    if(!plan)return false
    framePlan(plan)
    return true
  },
 }))
 useImperativeHandle(server?.workflowLocationRef,()=>selectFlow)
 const layerDropPosition=(event:DragEvent<HTMLDivElement>,target:CanvasObject)=>{
  const drag=layerDrag.current
  if(!canEdit||!drag||drag.family.has(target.id)||lockedIds.has(target.id)||lockedIds.has(drag.id))return
  const rect=event.currentTarget.getBoundingClientRect()
  const fraction=(event.clientY-rect.top)/rect.height
  return target.container&&fraction>=.25&&fraction<=.75?'inside':'before'
 }
 const finishLayerDrag=()=>{
  layerDrag.current=null
  setLayerDrop(null)
 }
 const reorderLayer=(id:string,targetId:string,inside:boolean)=>{
  const all=objectsRef.current
  const moving=all.find(object=>object.id===id),target=all.find(object=>object.id===targetId)
  if(!moving||!target||lockedIds.has(id)||lockedIds.has(targetId)||familyIds([id]).includes(targetId))return
  const next=all.filter(object=>object.id!==id)
  const index=next.findIndex(object=>object.id===targetId)
  const firstChild=inside?next.findIndex(object=>object.parentId===targetId):-1
  const insertion=inside?(firstChild<0?index+1:Math.min(index+1,firstChild)):index
  next.splice(insertion,0,{...moving,parentId:inside?target.id:target.parentId??null})
  commit(next)
 }
 const reorderSelected=(toTop:boolean)=>{const ids=new Set(selectedObjects.filter(object=>!object.locked).map(object=>object.id)),chosen=objectsRef.current.filter(object=>ids.has(object.id)),rest=objectsRef.current.filter(object=>!ids.has(object.id));commit(toTop?[...rest,...chosen]:[...chosen,...rest])}
 const generate=async()=>{if(!prompt.trim()){setMessage('请先输入创作指令');return}const sourceObject=objectsRef.current.find(o=>reference.includes(o.id))||selectedObject;if(!sourceObject||sourceObject.id.startsWith('draft:')){setMessage('请选择已保存的画布对象');return}if(progress!==null)return;setView('canvas');openPanel('generate');setProgress(0);const result=await canvas.submitAgentTask({objectId:sourceObject.id,intent:prompt,createResult:true});setProgress(null);if(result.ok){setAgentTaskResult(result);if(result.status==='succeeded'&&result.assetId){const placed=await canvas.placeAgentOutput({taskId:result.taskId,runId:result.runId,assetId:result.assetId,name:`${generationType} · Mock 结果`,x:sourceObject.x+sourceObject.width+36,y:sourceObject.y});if(placed.ok){setSelected([placed.objectId]);setMessage('Mock 结果已添加到画布')}else setMessage(`任务已完成；${placed.message}`)}else setMessage(`Mock 任务已创建 · ${result.runId}`)}else setMessage(result.message)}
 const submitCanvasImage=async()=>{
  if(!server){await generate();return}
  if(!prompt.trim()||imageSubmitting||!canEdit||canvas.saveState!=='Saved')return
  const source=objectsRef.current.find(object=>reference.includes(object.id)&&!object.id.startsWith('draft:'))
  if(reference.length&&!source){setMessage('引用的图层已不存在，请重新选择。');return}
  const context=source?.text?.trim()
  const type=source?.material?.mediaType
  const referenceObjectId=type&&['image/png','image/jpeg','image/webp'].includes(type)?source?.id:undefined
  if(source&&!referenceObjectId&&!context){setMessage('请选择有效的图片或文本图层。');return}
  setImageSubmitting(true)
  try{
   const intent=`请生成一张${generationType}图片，并把生成结果放到当前画布。\n\n${prompt.trim()}`
   await server.onGenerateImage(context?`${intent}\n\n参考文本：\n${context.slice(0,2000)}`:intent,referenceObjectId)
   setPrompt('')
   setReference([])
   setComposerOpen(false)
   setView('canvas')
   openPanel('agent')
  }catch(error){setMessage(error instanceof Error?error.message:'无法提交生成任务，请重试。')}
  finally{setImageSubmitting(false)}
 }
 const assetCandidates=selectedObjects.filter(object=>object.material?.mediaType?.startsWith('image/')&&!object.id.startsWith('draft:'))
 const [batchAssets,setBatchAssets]=useState<CanvasObject[]>([])
 const saveBatchAssets=async()=>{
  if(assetSaving||!batchAssets.length)return
  setAssetSaving(true)
  const failed:CanvasObject[]=[]
  try{
   for(const object of batchAssets){
    const result=await canvas.saveAsset({objectId:object.id,name:object.name,type:saveType,target:'new',category:saveCategory}).catch(()=>({ok:false as const}))
    if(!result.ok)failed.push(object)
    else markAsset(object,result)
   }
   setBatchAssets(failed)
   const savedCount=batchAssets.length-failed.length
   setMessage(failed.length?`已添加 ${savedCount} 张，${failed.length} 张未添加，可重试。`:`已添加 ${savedCount} 张图片到资产库。`)
  }finally{setAssetSaving(false)}
 }
 const markAsset=(object:CanvasObject,result:{assetId:string;versionId:string})=>{
  const materialId=object.material?.id
  if(materialId)setAssetMarks(current=>({...current,[result.assetId]:{...result,assetName:object.name,materialId}}))
 }
 const assetsByMaterial=new Map<string,Map<string,CanvasResource>>()
 for(const item of [...Object.values(assetMarks),...resourceItems]){
  const materialId=item.materialId??item.ref?.id
  if(!materialId)continue
  const assets=assetsByMaterial.get(materialId)??new Map()
  assets.set(item.assetId,item)
  assetsByMaterial.set(materialId,assets)
 }
 const isAssetMarked=(object:CanvasObject)=>!!object.material&&assetsByMaterial.has(object.material.id)
 const textShortcut=!multiSelection&&selectedObject&&isTextLayer(selectedObject)?selectedObject:null
 const imageShortcut=!multiSelection&&selectedObject&&isImageLayer(selectedObject)?selectedObject:null
 const anchorTargetForObject=(object:CanvasObject):VisualAnchorTarget=>{
  const assetRef=object.references?.find(item=>item.assetId&&item.versionId)
  return {
   name:object.name,
   imageUrl:object.image??null,
   ...(object.material?.id?{materialId:object.material.id}:{}),
   ...(assetRef?.assetId?{assetId:assetRef.assetId,versionId:assetRef.versionId}:{}),
  }
 }
 const canUseImageAgent=!!server&&!server.directDraft&&canEdit&&canvas.saveState==='Saved'&&assetCandidates.length===1&&!lockedIds.has(imageShortcut?.id??'')&&['image/png','image/jpeg','image/webp'].includes(imageShortcut?.material?.mediaType??'')
 const removeImageBackground=async()=>{
  if(!server||!imageShortcut||!canUseImageAgent||imageActionRequest.current)return
  imageActionRequest.current=true;setRemovingBackground(true);setImageAction(null)
  const before=objectsRef.current
  try{
   if(!canvas.document)return
   const result=await server.onRemoveBackground(imageShortcut.id,canvas.document.revision)
   const changed=result.objects.find(object=>object.id===imageShortcut.id)
   if(changed&&objectsRef.current===before){
    const after=before.map(object=>object.id===changed.id?canvasObjectView(changed):object)
    setPast(p=>[...p.slice(-39),{before,after}]);setFuture([])
   }
   await server.onGeneratedCanvasSaved(result)
   setMessage('已移除背景。')
  }catch(error){setMessage(error instanceof Error?error.message:'移除背景失败。')}
  finally{imageActionRequest.current=false;setRemovingBackground(false)}
 }
 const openSave=(opener:HTMLElement)=>{
  if(!selectedObject||(!selectedObject.material&&!selectedObject.text?.trim())){setMessage('请选择带内容的文本或带素材的图片。');return}
  const text=isTextLayer(selectedObject)
  modalOpener.current=opener
  setSaveTarget('new');setSaveName(selectedObject.name);setSaveType(text?'文本':'角色')
  setSaveCategory(text?'text':classifyProjectAsset({name:selectedObject.name,mediaType:selectedObject.material?.mediaType??''}))
  setSaved(false);setSaveOpen(true)
 }
 const save=async()=>{
  if(!selectedObject||!saveName.trim()||assetSaving)return
  setAssetSaving(true)
  try{
   const result=await canvas.saveAsset({objectId:selectedObject.id,name:saveName.trim(),type:saveType,target:saveTarget,category:saveTarget==='new'?saveCategory:undefined})
   if(!result.ok){setMessage(result.message);return}
   markAsset({...selectedObject,name:saveName.trim()},result);setSaveOpen(false);setSaved(true);setMessage(`正式资产已保存 · ${result.assetId}`)
  }catch(error){setMessage(error instanceof Error?error.message:'保存资产失败。')}
  finally{setAssetSaving(false)}
 }
 const canConvertText=Boolean(server?.onTextToImage&&canvas.document&&canvas.saveState==='Saved'&&canEdit&&
  textShortcut?.text?.trim()&&!lockedIds.has(textShortcut.id)&&!isCanvasGenerationNode(textShortcut.domainContent)&&
  !canvas.workflowBindings.some(binding=>binding.objectId===textShortcut.id))
 const generateFromText=async(object:CanvasObject)=>{
  if(!server){
   if(!object.text?.trim())return
   setPrompt(object.text)
   setReference([])
   setComposerOpen(true)
   requestAnimationFrame(()=>workspaceRef.current?.querySelector<HTMLTextAreaElement>('[aria-label="画布创作指令"]')?.focus())
   return
  }
  if(!server?.onTextToImage||!canvas.document||!canConvertText||canvas.isSavePending?.()||imageActionRequest.current)return
  imageActionRequest.current=true
  setTextImageId(object.id)
  fitSelection(displayedBoundsFor(object),'layer')
  setImageAction(null)
  setMessage('正在根据文本生成图片…')
  const before=clone(objectsRef.current)
  try{
   const result=await server.onTextToImage(object.id,canvas.document.revision)
   await server.onGeneratedCanvasSaved(result)
   const image=result.objects.find(item=>item.id===object.id)
   if(image)fitSelection(visualBounds({...image.position,...image.size,rotation:object.rotation}),'layer')
   if(image)setPast(p=>[...p.slice(-39),{before,after:before.map(item=>item.id===object.id?canvasObjectView(image):item)}])
   setFuture([])
   setMessage('已替换为图片，可撤销。')
  }catch(error){setMessage(error instanceof Error?error.message:'生成失败，请重试。')}
  finally{imageActionRequest.current=false;setTextImageId(null)}
 }
 const applyAgent=()=>{const ids=selected.length?selected:objectsRef.current.filter(o=>o.group==='concept').map(o=>o.id);const chosen=objectsRef.current.filter(o=>ids.includes(o.id));const next=objectsRef.current.map(o=>{const index=chosen.findIndex(x=>x.id===o.id);return index<0?o:{...o,x:330+(index%2)*300,y:68+Math.floor(index/2)*260}});commit(next);setAgentPreview(false);setMessage('已应用排列，可撤销')}
 const agentIds=selected.length?selected:objects.filter(o=>o.group==='concept').map(o=>o.id)
 const agentTargets=objects.filter(o=>agentIds.includes(o.id))
 const zoomLevels=[1,2,5,10,20,25,50,75,100,125,150,200,400,800,1600,3200,6400,12800,25600]
 const changeZoom=(value:number,point?:{x:number;y:number})=>{userAdjustedViewportRef.current=true;flushPendingViewport();const next=Math.min(25600,Math.max(1,Math.round(value*10000)/10000));const currentZoom=zoomRef.current;if(!Number.isFinite(next)||next===currentZoom)return;const board=boardRef.current;if(board&&view==='canvas'){const rect=board.getBoundingClientRect();const target=point||pointerRef.current;const x=target?Math.min(rect.right,Math.max(rect.left,target.x))-rect.left:rect.width/2;const y=target?Math.min(rect.bottom,Math.max(rect.top,target.y))-rect.top:rect.height/2;const current=cameraRef.current;const factor=next/currentZoom;setCameraPosition(x-(x-current.x)*factor,y-(y-current.y)*factor)}zoomRef.current=next;setZoom(next)}
 const zoomBy=(direction:number)=>{const current=pendingViewportRef.current?.zoom??zoomRef.current;const next=direction>0?zoomLevels.find(level=>level>current):[...zoomLevels].reverse().find(level=>level<current);if(next!==undefined)changeZoom(next)}
 const resetCanvasView=()=>{userAdjustedViewportRef.current=true;flushPendingViewport();writeViewport({zoom:100,x:window.innerWidth>1000&&layersOpen?215:35,y:30});boardRef.current?.scrollTo({left:0,top:0})}
 useEffect(()=>{
  const workspace=workspaceRef.current
  if(!workspace)return
  const onWheel=(e:WheelEvent)=>{
   const board=boardRef.current
   if(!board||!e.composedPath().includes(board))return
   if(marquee.current){e.preventDefault();return}
   if(!e.ctrlKey&&!e.metaKey&&e.target instanceof Element){
    const field=e.target.closest<HTMLElement>('.canvas-managed-output-preview .output-card-excerpt, .canvas-workflow-input-form textarea')
    if(field&&field.scrollHeight>field.clientHeight)return
   }
   if(e.target instanceof Element&&e.target.closest('.canvas-crop-editor')){e.preventDefault();return}
   if(view==='compare'){
    const track=board.querySelector('.iteration-track')
    if(!track||e.ctrlKey||e.metaKey||Math.abs(e.deltaX)>=Math.abs(e.deltaY))return
    const unit=e.deltaMode===WheelEvent.DOM_DELTA_LINE?40:e.deltaMode===WheelEvent.DOM_DELTA_PAGE?track.clientWidth:1
    const delta=e.deltaY*unit
    if(delta<0?track.scrollLeft<=0:track.scrollLeft>=track.scrollWidth-track.clientWidth-1)return
    e.preventDefault()
    track.scrollLeft+=delta
    return
   }
   cancelViewportSlide()
   userAdjustedViewportRef.current=true
   const rect=board.getBoundingClientRect()
   const unit=e.deltaMode===WheelEvent.DOM_DELTA_LINE?40:e.deltaMode===WheelEvent.DOM_DELTA_PAGE?800:1
   const dx=e.deltaX*unit,dy=e.deltaY*unit
   const isPinchZoom=e.ctrlKey||e.metaKey
   const current=pendingViewportRef.current||{zoom:zoomRef.current,x:cameraRef.current.x,y:cameraRef.current.y}

   if(isPinchZoom){
    e.preventDefault()
    const x=e.clientX-rect.left
    const y=e.clientY-rect.top
    const factor=Math.min(1.25,Math.max(0.75,Math.exp(-dy/100)))
    const nextZoom=Math.max(1,Math.min(25600,current.zoom*factor))
    const ratio=nextZoom/current.zoom
    queueViewport({zoom:nextZoom,x:x-(x-current.x)*ratio,y:y-(y-current.y)*ratio})
    return
   }

   e.preventDefault()
   const isTrackpad=e.deltaMode===WheelEvent.DOM_DELTA_PIXEL&&(Math.abs(dx)>0||Math.abs(dy)<80)
   if(isTrackpad){
    queueViewport({zoom:current.zoom,x:current.x-dx,y:current.y-dy})
    return
   }
   const x=e.clientX-rect.left
   const y=e.clientY-rect.top
   const factor=Math.min(1.25,Math.max(0.75,Math.exp(-dy/100)))
   const nextZoom=Math.max(1,Math.min(25600,current.zoom*factor))
   const ratio=nextZoom/current.zoom
   queueViewport({zoom:nextZoom,x:x-(x-current.x)*ratio,y:y-(y-current.y)*ratio})
  }
  workspace.addEventListener('wheel',onWheel,{capture:true,passive:false})
  const onFrameWheel=(event:MessageEvent<{type?:unknown;phase?:unknown;objectId?:unknown;deltaX?:unknown;deltaY?:unknown;deltaMode?:unknown;x?:unknown;y?:unknown;ctrlKey?:unknown;metaKey?:unknown}>)=>{
   if(!workspaceRef.current)return
   const frame=Array.from(workspaceRef.current.querySelectorAll<HTMLIFrameElement>('.canvas-game-prototype')).find(item=>item.contentWindow===event.source)
   if(!frame)return
   const rect=frame.getBoundingClientRect()
   const x=typeof event.data.x==='number'?rect.left+event.data.x:rect.left+rect.width/2
   const y=typeof event.data.y==='number'?rect.top+event.data.y:rect.top+rect.height/2
   if(event.data?.type==='forge-canvas-context-menu'){
    const object=frame.closest<HTMLElement>('[data-canvas-object-id]')
    if(view==='canvas'&&object?.dataset.canvasObjectId===event.data.objectId){
     object?.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:x,clientY:y}))
    }
    return
   }
   if(event.data?.type==='forge-canvas-object-drag'){
    const objectId=frame.closest<HTMLElement>('.canvas-object')?.dataset.canvasObjectId
    if(!objectId||event.data.objectId!==objectId)return
    if(event.data.phase==='start')startObjectDragAt(objectId,x,y)
    else if(event.data.phase==='move')moveObjectTo(x,y)
    else if(event.data.phase==='end'||event.data.phase==='cancel')endDrag()
    return
   }
   if(event.data?.type==='forge-canvas-select'){
    const objectId=frame.closest<HTMLElement>('.canvas-object')?.dataset.canvasObjectId
    if(!objectId)return
    setSelected([objectId]);openSelectionPanel();setInspectorOpen(true)
    return
   }
   if(event.data?.type==='forge-canvas-pan'){
    if(event.data.phase==='start')startPanAt(x,y)
    else if(event.data.phase==='move')movePanTo(x,y)
    else if(event.data.phase==='end')endDrag()
    return
   }
   if(event.data?.type!=='forge-canvas-wheel')return
   onWheel({clientX:x,clientY:y,deltaX:typeof event.data.deltaX==='number'?event.data.deltaX:0,deltaY:typeof event.data.deltaY==='number'?event.data.deltaY:0,deltaMode:typeof event.data.deltaMode==='number'?event.data.deltaMode:WheelEvent.DOM_DELTA_PIXEL,ctrlKey:event.data.ctrlKey===true,metaKey:event.data.metaKey===true,preventDefault:()=>{}} as WheelEvent)
  }
  window.addEventListener('message',onFrameWheel)
  const onWindowBlur=()=>{setSpaceHandActive(false);if(drag.current?.mode!=='pan')return;drag.current=null;setIsPanning(false);workspace.querySelectorAll<HTMLIFrameElement>('.canvas-game-prototype').forEach(frame=>frame.contentWindow?.postMessage({type:'forge-canvas-pan-cancel'},'*'))}
  window.addEventListener('blur',onWindowBlur)
  return()=>{workspace.removeEventListener('wheel',onWheel,true);window.removeEventListener('message',onFrameWheel);window.removeEventListener('blur',onWindowBlur)}
 },[view,canvas.status,panel,selected])
 useEffect(()=>{
  const releaseSpace=(event:KeyboardEvent)=>{if(event.code==='Space'||event.key===' ')setSpaceHandActive(false)}
  window.addEventListener('keyup',releaseSpace)
  return()=>window.removeEventListener('keyup',releaseSpace)
 },[])
 const beginTextEditing=(id:string)=>{
  if(readArtifactMessageReference(objectsRef.current.find(object=>object.id===id)?.domainContent))return
  cancelTextEdit.current=false
  setSelected([id])
  setEditingTextId(id)
 }
 const handleKey=(e:React.KeyboardEvent)=>{
  const selection=window.getSelection()
  const anchor=selection?.anchorNode
  const selectedReply=(anchor instanceof Element?anchor:anchor?.parentElement)?.closest('.director-reply')
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='c'&&selectedReply&&!selection?.isCollapsed)return
  if(e.defaultPrevented||(e.target instanceof HTMLElement&&e.target.isContentEditable)||e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLSelectElement||(e.target instanceof Element&&e.target.closest('[role=menu],[role=dialog],[role=alertdialog],.canvas-server-director,.canvas-artifact-preview')))return;if(view==='canvas'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&(e.code==='Space'||e.key===' ')){e.preventDefault();if(!e.repeat&&!drag.current&&!shapeDrawing.current&&!penPoints.current.length&&!marquee.current)setSpaceHandActive(true);return}if(e.key==='Escape'&&cancelLayerDrag()){e.preventDefault();return}if(e.key==='Escape'&&marquee.current){e.preventDefault();finishMarquee('escape');return}if(e.key==='Escape'&&tool==='text'){e.preventDefault();cancelTextDrawing();setTool('select');return}if(e.key==='Escape'){setSelected([]);return}
  if(view==='canvas'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.nativeEvent.isComposing){
   const shortcut=e.key.toLowerCase()
   const next=toolShortcuts[shortcut as keyof typeof toolShortcuts]
   if(next&&(canEdit||next==='select'||next==='hand')){
    e.preventDefault();if(!drag.current&&!shapeDrawing.current&&!penPoints.current.length&&!marquee.current)setTool(next)
    return
   }
  }
  if(view!=='canvas'||replaceImageOpen||e.nativeEvent.isComposing)return
  if(e.key==='Enter'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&tool==='select'&&e.target===boardRef.current&&
    canEdit&&selectedObjects.length===1&&isTextLayer(selectedObject)&&!lockedIds.has(selectedObject.id)){
   e.preventDefault()
   beginTextEditing(selectedObject.id)
   return
  }
  if((e.metaKey||e.ctrlKey)&&e.altKey&&!e.shiftKey&&e.code==='KeyR'){if(canReplace){e.preventDefault();openReplace()}return}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='g'&&canEdit&&view==='canvas'){e.preventDefault();if(e.shiftKey)releaseContainer();else groupSelection();return}
  if(e.code==='Digit2'&&e.shiftKey&&selectedBounds){e.preventDefault();zoomSelection();return}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a'&&view==='canvas'){e.preventDefault();selectAll();return}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='c'&&selectedObjects.length){e.preventDefault();copySelection();return}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='v'&&clipboard.current.length&&canEdit){
   e.preventDefault()
   pasteLayers(clipboard.current);return
  }
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();if(e.shiftKey||e.key.toLowerCase()==='y')redo();else undo()}
  else if((e.key==='Delete'||e.key==='Backspace')&&canEdit&&selected.length){
   const control=e.target instanceof Element?e.target.closest('button,[role=button],a[href],summary'):null
   if(control&&!focusedSelectionId(control))return
   e.preventDefault()
   deleteSelected()
  }else if(!(e.target instanceof HTMLButtonElement)&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&selected.length){e.preventDefault();const dx=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0,dy=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0;const moved=new Set(familyIds(selected.filter(id=>!lockedIds.has(id))));commit(objectsRef.current.map(o=>moved.has(o.id)?{...o,x:o.x+dx*(e.shiftKey?10:1),y:o.y+dy*(e.shiftKey?10:1)}:o))}}
 if((canvas.status==='loading'&&!canvas.objects.length)||canvas.status==='ready'&&canvas.readyProjectId!==project.id)return <main className="canvas-workspace" role="status">正在读取画布…</main>
 if(canvas.status==='error')return <main className="canvas-workspace" role="alert"><p>{canvas.error}</p><Button className="ui-button" onClick={()=>void canvas.load()}>重试</Button></main>
  return <div ref={workspaceRef} data-save-state={canvas.saveState} data-direct-draft={server?.directDraft||undefined} className={`canvas-workspace${rulersVisible?' has-rulers':''}`} style={{'--canvas-left-panel-width':`${leftPanelWidth}px`,'--canvas-right-panel-width':`${rightPanelWidth}px`,'--canvas-selected-icon-stroke':'url("#'+selectedIconGradientId+'")'} as CSSProperties} onKeyDown={handleKey} onFocus={event=>{
   const id=focusedSelectionId(event.target)
   if(id)setSelected(current=>current.includes(id)?current:[id])
  }} onPointerMoveCapture={e=>{if(e.pointerType==='mouse')pointerRef.current={x:e.clientX,y:e.clientY}}}>
  <svg className="canvas-icon-defs" width="0" height="0" aria-hidden="true" focusable="false">
   <defs>
    <linearGradient id={selectedIconGradientId} gradientUnits="userSpaceOnUse" x2="24" y2="11">
     <stop offset="0%" stopColor="var(--canvas-accent-orange)"/>
     <stop offset="35%" stopColor="var(--canvas-accent-peach)"/>
     <stop offset="65.385%" stopColor="var(--canvas-accent-ice)"/>
     <stop offset="100%" stopColor="var(--canvas-accent-cyan)"/>
    </linearGradient>
   </defs>
  </svg>
  <div className="canvas-toast-stack">
  {server?.error&&<div className="canvas-toast" role="alert">{server.error}</div>}
  {importingImages&&<div className="canvas-toast" role="status">正在导入图片…</div>}
  {fileImportError&&<div className="canvas-toast canvas-import-error" role="alert">{fileImportError}<button type="button" className="canvas-icon" aria-label="关闭导入提示" onClick={()=>setFileImportError('')}><X size={15}/></button></div>}
  {storageError&&!server?.directDraft&&<div className="toast" role="alert"><span>{storageError}</span><div className="button-row">
    {canvas.retrySave&&<Button className="ui-button" disabled={canvas.saveState==='Saving'} onClick={canvas.retrySave}>重试保存</Button>}
    <Button className="ui-button" disabled={canvas.saveState==='Saving'} onClick={async()=>{
     if(canvas.discardChanges){if(!await canvas.discardChanges())return}
     else await canvas.load()
     setPast([]);setFuture([])
    }}>{canvas.discardChanges?'放弃修改并重新读取':'重新读取画布'}</Button>
    {!canvas.discardChanges&&<small>重新读取将丢弃未保存的画布更改。</small>}
   </div></div>}{canvas.recovery.projectId===project.id&&canvas.recovery.phase==='recovering'&&<div className="canvas-toast" role="status">正在恢复项目操作 · 已处理 {canvas.recovery.recovered}</div>}{canvas.recovery.projectId===project.id&&canvas.recovery.phase==='completed'&&canvas.recovery.recovered>0&&<div className="canvas-toast" role="status">恢复完成 · {canvas.recovery.recovered} 项</div>}{canvas.recovery.projectId===project.id&&canvas.recovery.phase==='failed'&&<div className="canvas-toast" role="alert"><strong>恢复失败，需要处理</strong>{canvas.recovery.failures.map((failure,index)=><div key={failure.operationId||index}><p>{failure.operationId||'恢复队列'}：{failure.message}</p>{failure.canRetainAgentAsset&&<Button className="ui-button" onClick={()=>void canvas.recovery.retainAgentAsset(failure.operationId)}>保留资产并结束关联</Button>}</div>)}<p>数据已保留，请检查素材与画布冲突后重试。</p><Button className="ui-button" onClick={canvas.recovery.retry}>重试恢复</Button></div>}
  {message&&<div className="canvas-toast" role="status">{message}</div>}
  </div>
  <div className={`canvas-layout ${canvasMode==='playable'&&!playableHeroId?'is-playable-world':''} ${canvasMode==='playable'&&playableHeroId?'is-in-place-play':''} ${inspectorOpen?'':'inspector-closed'} ${layersOpen?'':'layers-closed'}`}><div className="canvas-main"><ContextMenu.Root modal={false}><ContextMenu.Trigger asChild disabled={view!=='canvas'||canvasMode==='playable'}><div className={`canvas-stage-scroll ${view==='compare'?'is-compare':''} ${isPanning?'is-panning':handMode?'is-hand-mode':drawingTool?'is-drawing-mode':''}${fileDragActive&&canImportImages?' is-file-drop-target':''}`} ref={boardRef} tabIndex={-1} onContextMenu={event=>{
   if(view!=='canvas')return
   const target=event.target as HTMLElement
   const planId=target.closest<HTMLElement>('[data-plan-node]')?.dataset.planNode
   const id=planId??target.closest<HTMLElement>('[data-canvas-object-id]')?.dataset.canvasObjectId??target.closest<HTMLElement>('[data-canvas-label-id]')?.dataset.canvasLabelId
   const onSelection=!!target.closest('.canvas-selection-toolbar,.canvas-multi-selection')
   setMenuOnObject(Boolean(id)||onSelection)
   if(id&&!selected.includes(id)){
    const picked=planId??pickLayer(id,event.altKey)
    if(!selected.includes(picked))setSelected([picked])
   }
  }} onPointerDownCapture={e=>{
   if(view!=='canvas'||marquee.current)return
   if(e.button===0&&document.activeElement instanceof HTMLTextAreaElement&&
      document.activeElement.matches('.canvas-text-draft')&&!document.activeElement.contains(e.target as Node)){
    document.activeElement.blur()
    boardRef.current?.focus({preventScroll:true})
    e.preventDefault()
    e.stopPropagation()
    return
   }
   if(e.button===1){startDrag(e,'pan');return}
   if(!canEdit||!drawingTool||e.button!==0||!e.isPrimary||(e.target as HTMLElement).closest('.canvas-selection-toolbar,.canvas-image-prompt,.canvas-layer-label,.connection-anchor,[data-canvas-generation],[data-workflow-input-controls],.canvas-managed-output :is(button,input,textarea,select,summary)'))return
   if(tool==='pen')startPen(e)
   else startShape(e)
  }} onPointerDown={startBlankGesture} onPointerMove={e=>{if(marquee.current){updateMarquee(e);clearCanvasHover()}else{moveDrag(e);updateCanvasHover(e)}}} onPointerLeave={clearCanvasHover} onPointerUp={e=>{
   if(marquee.current){finishMarquee('release',e);return}
   if(shapeDrawing.current?.shape==='text')moveDrag(e)
   endDrag()
  }} onPointerCancel={e=>{
   if(marquee.current){finishMarquee('interrupted',e);return}
   if(!cancelTextDrawing()&&!cancelLayerDrag())endDrag()
  }} onLostPointerCapture={e=>{
   if(e.target!==e.currentTarget)return
   finishMarquee('interrupted',e)
   cancelTextDrawing()
  }} onDragOver={event=>{
   if(event.dataTransfer.types.includes('Files')){
    event.preventDefault()
    event.dataTransfer.dropEffect=canImportImages?'copy':'none'
    setFileDragActive(canImportImages)
    return
   }
   if(view==='canvas'&&canEdit&&server?.onDropWorkflow&&event.dataTransfer.types.includes('application/x-forge-workflow')){
    event.preventDefault();event.dataTransfer.dropEffect='copy';return
   }
   if(!resourceDisabled&&resourceDrag.current.length&&event.dataTransfer.types.includes('application/x-forge-canvas-resource')){event.preventDefault();event.dataTransfer.dropEffect='copy'}
  }} onDragLeave={event=>{
   if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setFileDragActive(false)
  }} onDrop={event=>{
   if(event.dataTransfer.types.includes('Files')){
    event.preventDefault()
    setFileDragActive(false)
    flushPendingViewport()
    const rect=event.currentTarget.getBoundingClientRect(),scale=zoomRef.current/100
    void importFiles(Array.from(event.dataTransfer.files),{
     x:(event.clientX-rect.left-cameraRef.current.x)/scale-50,
     y:(event.clientY-rect.top-cameraRef.current.y)/scale-68,
    })
    return
   }
   const workflowId=event.dataTransfer.getData('application/x-forge-workflow')
   if(view==='canvas'&&workflowId&&canEdit&&server?.onDropWorkflow){
    event.preventDefault()
    flushPendingViewport()
    const rect=event.currentTarget.getBoundingClientRect(),scale=zoomRef.current/100
    server.onDropWorkflow(workflowId,{x:(event.clientX-rect.left-cameraRef.current.x)/scale,y:(event.clientY-rect.top-cameraRef.current.y)/scale})
    return
   }
   dropResource(event)
  }}>
   {view==='canvas'?<div className="canvas-world-space" onPointerDown={startBlankGesture} style={{width:'100%',height:'100%','--canvas-zoom-scale':zoom/100} as CSSProperties}><div className="canvas-world" style={{transform:`translate(${camera.x}px, ${camera.y}px) scale(${zoom/100})`}} onPointerDown={startBlankGesture}>
    {server&&canvas.document&&canvas.document.revision>0&&canEdit&&<ProductionBoard onReturnToPlan={plan=>framePlan(plan,true)} statusHost={batchStatusHost} onMoveNodes={movePlanSelection} selectedNodes={selected} refreshVersion={planRefresh} onRemoveNode={(planId,groupId,taskId)=>deleteSelected({planId,groupId,taskId})}
     onSelectNode={(id,shift,keep)=>{boardRef.current?.focus({preventScroll:true});setSelected(current=>shift?current.includes(id)?current.filter(item=>item!==id):[...current,id]:keep&&current.includes(id)?current:[id])}} onSelectTask={(planId,taskId)=>{selectedBoardTask.current={planId,taskId}}} onLocate={id=>{
      const object=objects.find(o=>o.id===id)
      if(object){setSelected([id]);fitSelection(displayedBoundsFor(object),'layer')}
      else setMessage('当前画布未显示这个成果。')
    }} onPlans={receiveBoards} key={project.id+canvas.document.id} projectId={project.id} canvasId={canvas.document.id} zoom={zoom/100} canEdit={canEdit}/>}
    {server&&canvas.document&&canvas.document.revision>0&&<CanvasGenerationOverlay key={`${project.id}/${canvas.document.id}`} projectId={project.id} canvasId={canvas.document.id} revision={canvas.document.revision} canEdit={canEdit}
     onNodeRuns={setNodeRuns} onFocusGeneration={focusPendingGeneration} canConfirm={canvas.saveState==='Saved'} onSaved={server.onGeneratedCanvasSaved} onError={setMessage}/>}
    {canvas.connectionPort&&<WorkflowConnections key={canvas.connectionPort.scope} outputPickerRef={openWorkflowOutputPicker} port={canvas.connectionPort} objects={visibleObjects.map(displayObject)} allObjects={objects} onDefinitions={setPinnedDefinitions}
     formalOutputObjectIds={formalOutputObjectIds} formalInputObjectIds={formalInputObjectIds} showFormalAnchors={tool==='select'&&!liveCropEditor}
     workflowVisible={inspectorOpen&&panel==='workflow'} upgradePanel={inspectorOpen&&narrowCanvas?workflowUpgradePanel:null} flowList={flowList} onSelectFlow={selectFlow} lockedIds={lockedIds} selected={selected}
     hoveredId={hoveredLayer?.id} zoom={zoom/100} showAnchors={tool==='select'&&workflowConnectMode&&!liveCropEditor} onCreateOutput={projectWorkflowNodes?async(...args)=>{const id=await projectWorkflowNodes.addConnectedOutput(...args);selectSingleObject(id);openPanel('properties')}:server?.onGenerateOutput?async(output,type,prompt)=>{
      const source=objectsRef.current.find(item=>item.id===output.sourceId)
      if(!source||lockedIds.has(source.id)||canvas.saveState!=='Saved')throw new Error('请等待画布保存后再添加 Output。')
      const id=crypto.randomUUID()
      const draft:CanvasObject={id,name:'Output',caption:'',group:'concept',domainKind:type==='text'?'text':'result',
        x:output.x,y:output.y,width:280,height:150,opacity:100,domainContent:{outputDraft:{type,prompt}}}
      commit([...objectsRef.current.map(item=>item.id===source.id?{...item,references:[...(item.references??[]),{objectId:id}]}:item),draft])
      setSelected([id])
     }:undefined} onConnectWorkflowInput={server?(source,target,workflowInput,replaceTarget)=>{
      const object=objectsRef.current.find(item=>item.id===source)
      if(!canEdit||canvas.saveState!=='Saved'||!object||lockedIds.has(source))return
      const references=(object.references??[]).filter(ref=>!(ref.workflowInput&&ref.objectId===replaceTarget))
      patch(source,{references:[...references,{objectId:target,workflowInput}]})
     }:undefined} onReferenceChange={(source,target,remove,replacement)=>{
      const object=objectsRef.current.find(item=>item.id===source)
      if(!canEdit||canvas.saveState!=='Saved'||!object||lockedIds.has(source))return
      const references=object.references??[]
      patch(source,{references:remove?references.flatMap(reference=>{
       if(reference.objectId!==target)return [reference]
       if(replacement)return [{...reference,objectId:replacement}]
       return reference.assetId||reference.versionId?[{assetId:reference.assetId,versionId:reference.versionId}]:[]
      }):[...references,{objectId:target}]})
     }} revision={canvas.document?.revision??0} enabled={canvas.saveState==='Saved'} board={boardRef} onSaved={canvas.refreshConnections} onRequestHistory={direction=>direction==='undo'?undo():redo()} onHistory={direction=>{if(direction==='reset'){setPast([]);setFuture([])}else if(direction==='undo'){setPast(p=>p.slice(0,-1));setFuture(f=>[...f,{connection:true}])}else if(direction==='redo'){setFuture(f=>f.slice(0,-1));setPast(p=>[...p,{connection:true}])}else{setPast(p=>[...p.slice(-39),{connection:true}]);setFuture([])}}}/>}
    {visibleObjects.slice().sort((a,b)=>Number(b.container==='frame')-Number(a.container==='frame')).map(o=>{const node=executionNode(o.id),outputDraft=readCanvasOutputDraft(o.domainContent)
     const transparentImage=!!o.material&&!!o.domainContent&&typeof o.domainContent==='object'&&!Array.isArray(o.domainContent)&&
      o.domainContent.transparentImageMaterialId===o.material.id
     const outputBox=outputDraft?outputBoxes[o.id]:undefined
     const textLayer=isTextLayer(o)
     const artifactReference=readArtifactMessageReference(o.domainContent)
     const imageLayer=!outputDraft&&isImageLayer(o)
     const workflowImage=workflowResultFor(o)
     const nodeStatus=node&&projectedRun?displayedWorkflowNodeStatus(projectedRun,node):undefined
     const card=workflowCardFor(o)
     const title=layerTitle(o)
     const ownsEditor=card?.role==='managed-output'||card?.role==='enroll-output'||card?.role==='input'&&Boolean(card.edit)
     const canEditText=!artifactReference&&!ownsEditor&&!workflowImage&&textLayer&&canEdit&&!lockedIds.has(o.id)
     const editText=canEditText&&editingTextId===o.id&&tool==='select'
     const presentation=!editText?card:undefined
     const badgeStatus=presentation?.role==='managed-output'&&nodeStatus==='running'?undefined:nodeStatus
     const viewObject=displayObject(o)
     const beginTextEdit=()=>{
      if(!canEditText||tool!=='select')return false
      beginTextEditing(o.id)
      return true
     }
     const fillVisible=!o.fillHidden&&!o.fillRemoved
     const background=textLayer&&fillVisible?o.textBackground:undefined
     const textSurface=textLayer&&(fillVisible&&background!==null)
      ?`color-mix(in srgb, ${background??'var(--canvas-surface)'} ${o.shapeFillOpacity??100}%, transparent)`
      :undefined
     const textInk=o.textFillColor??defaultTextFill(o)
     const inkOpacity=o.textFillRemoved||o.textFillHidden?0:o.textFillOpacity??100
     let workflowCard:ReactNode
     if(presentation?.role==='input'){
      const value=o.text==='文本输入'?presentation.values.text:o.text??presentation.values.text
      const edit=presentation.edit
      const change=edit&&projectWorkflowNodes?(value:Parameters<ProjectWorkflowNodes['changeInput']>[3])=>projectWorkflowNodes.changeInput(edit.id,edit.revision,edit.nodeId,value):undefined
      workflowCard=<CanvasWorkflowInputCard projectId={project.id} kind={presentation.mode==='text'?'Text':'Image'} name={title}
       selected={selected.includes(o.id)} asset={presentation.values.image} text={presentation.values.text}
       availableTypes={projectWorkflowNodes?.inputTypes}
       disabled={!canEdit||lockedIds.has(o.id)||canvas.saveState!=='Saved'||projectWorkflowNodes?.saving} showPort={!edit}
       connectionIssue={presentation.connectionIssue||(edit?workflowInputIssues.get(workflowDraftKey(edit.id,edit.nodeId)):undefined)}
       saveError={edit&&projectWorkflowNodes?.inputErrors[workflowDraftKey(edit.id,edit.nodeId)]}
       draftText={edit&&projectWorkflowNodes?.textDrafts[workflowDraftKey(edit.id,edit.nodeId)]?.text}
       onTextDraftChange={edit&&projectWorkflowNodes?text=>projectWorkflowNodes.setTextDraft(edit.id,edit.nodeId,presentation.values.text??'',text):undefined}
       onPendingChange={edit&&projectWorkflowNodes?(task,retainFailure)=>projectWorkflowNodes.trackInputTask(edit.id,edit.nodeId,task,retainFailure):undefined}
       onModeChange={change?(type,pendingText)=>change({type,pendingText}):undefined}
       onTextSave={change?text=>change({text}):undefined} onImageSave={change?image=>change({image}):undefined}>
       {value&&inkOpacity>0?<span style={{opacity:inkOpacity/100}}>{value}</span>:<span>等待文本</span>}
      </CanvasWorkflowInputCard>
     }else if(presentation?.role==='managed-output'&&projectWorkflowNodes&&canvas.document){
      workflowCard=<CanvasManagedOutput key={presentation.output.id} projectId={project.id} canvasId={canvas.document.id}
       actorId={projectWorkflowNodes.actorId} name={title} output={presentation.output} selected={selected.includes(o.id)}
       availableTypes={projectWorkflowNodes.outputTypes}
       instructions={presentation.instructions} inputRevision={presentation.inputRevision}
       generationIssue={presentation.generationIssue} onLocateInput={id=>{selectFlow([id],'layer');openPanel('properties');requestAnimationFrame(()=>{
        const object=boardRef.current?.querySelector<HTMLElement>(`[data-canvas-object-id="${CSS.escape(id)}"]`)
        const input=object?.querySelector<HTMLElement>('textarea,input:not([type=file]):not([hidden])')??
         object?.querySelector<HTMLElement>('.canvas-workflow-input-controls button:not(:disabled)')
        ;(input??object)?.focus({preventScroll:true})
       })}}
       executionBlocked={projectWorkflowNodes.saving?'正在同步 Workflow 输入…':presentation.executionBlocked}
       disabled={!canEdit||lockedIds.has(o.id)||canvas.saveState!=='Saved'}
       attestCanvas={()=>projectWorkflowNodes.prepare(presentation.output)} onChanged={projectWorkflowNodes.refresh}
       onBranch={projectWorkflowNodes.onBranch} onOpenAsset={projectWorkflowNodes.onOpenAsset}
       onSetStyleAnchor={server?.visualAnchors?.canEdit?target=>{void server.visualAnchors?.requestSetStyleAnchor(target).then(anchor=>{if(anchor)setMessage(`已设为项目主画风：${anchor.name}`)})}:undefined}
       onSetCharacterAnchor={server?.visualAnchors?.canEdit?target=>server.visualAnchors?.requestCreateCharacterAnchor(target):undefined}/>
     }else if(presentation?.role==='enroll-output'&&projectWorkflowNodes){
      const {edit,kind}=presentation
      workflowCard=<WorkflowOutputNode heading={title} hideHeading kind={kind==='text'?'Text':'Image'} showPort={false} selected={selected.includes(o.id)}>
       <Button type="button" size="sm" variant="outline" disabled={!canEdit||lockedIds.has(o.id)||canvas.saveState!=='Saved'}
        onPointerDown={event=>event.stopPropagation()} onClick={()=>void projectWorkflowNodes.register(edit.id,edit.revision,edit.nodeId,kind)
         .catch(error=>setMessage(error instanceof Error?error.message:'无法启用 Output。'))}>启用 Output</Button>
      </WorkflowOutputNode>
     }else if(presentation?.role==='output'){
      const source=presentation.source
      const sourceRun=source&&node&&projectedRun?.nodes.find(item=>item.nodeId===source.nodeId)
      const value=source&&sourceRun?.status==='succeeded'&&sourceRun.outputs&&typeof sourceRun.outputs==='object'&&!Array.isArray(sourceRun.outputs)
       ?(sourceRun.outputs as Record<string,unknown>)[source.portId]:undefined
      const text=presentation.kind==='Text'&&typeof value==='string'?value:undefined
      const image=presentation.kind==='Image'&&sourceRun?.status==='succeeded'&&nodeStatus==='succeeded'
       ?workflowImage??workflowImages?.[sourceRun.id]:undefined
      const resultReady=nodeStatus==='succeeded'&&(!!image||text!==undefined)
      const status=workflowOutputStatus(!!source,nodeStatus,sourceRun?.status,resultReady)
      workflowCard=<WorkflowOutputNode heading={title} hideHeading kind={presentation.kind} showPort={false} selected={selected.includes(o.id)}
       status={<span className={`workflow-output-status${status.state==='failed'?' is-failed':''}`}>{status.label}</span>}>
       {resultReady&&image&&fillVisible&&<div className="canvas-workflow-card-media"><img src={image.src} alt={title+'的生成结果'} draggable={false}/></div>}
       {resultReady&&text!==undefined&&<div className="canvas-workflow-card-text">{text||'空文本'}</div>}
      </WorkflowOutputNode>
     }
     const strokeWidth=o.shapeStrokeWidth??(o.shape==='pen'?2:1)
     const showStroke=!outputDraft&&!o.container&&!o.gameHtml&&(textLayer||o.shape||isImageLayer(o))&&hasLayerStroke(o,textLayer)&&!o.strokeHidden&&strokeWidth>0
     const strokeColor=`color-mix(in srgb, ${layerStrokeColor(o,textLayer)} ${layerStrokeOpacity(o,textLayer)}%, transparent)`
     const strokeInset=o.strokePosition==='outside'?-strokeWidth:o.strokePosition==='center'?-strokeWidth/2:0
     const run=nodeRuns.find(item=>item.targetId===o.id)
     const applied=run?.applied?.runId===o.domainSource?.taskRunId?run?.applied:undefined
     const settings=outputDraft??applied
     const retry=run?.state==='failed'||run?.state==='cancelled'
     const active=run?.state==='queued'||run?.state==='running'||run?.state==='paused'||(run?.state==='completed'&&run.runId!==o.domainSource?.taskRunId)
     const connected=settings?objects.filter(item=>item.references?.some(ref=>ref.objectId===o.id)):[]
     const selectedReferenceId=settings?.type==='image'?readCanvasReferenceSelection(o.domainContent):undefined
     const inputRows=settings?resolveCanvasGenerationSources(connected,settings.type,item=>({
      text:item.text,material:item.material,outputDraft:readCanvasOutputDraft(item.domainContent),
     }),selectedReferenceId):[]
     const missingReference=Boolean(selectedReferenceId&&!inputRows.some(row=>row.reference))
     const waiting=inputRows.some(row=>row.waiting)
     const usable=inputRows.filter(row=>row.text||row.reference).map(row=>row.source)
     const minimumSources=usable.some(item=>isCanvasGenerationNode(item.domainContent)||
      nodeRuns.some(upstream=>upstream.targetId===item.id&&upstream.applied))?1:2
     const retryFixed=retry&&(run?.referenceSourceId??undefined)===selectedReferenceId
     const ready=!missingReference&&!waiting&&usable.length>=minimumSources
     const sourcesUpdated=run?.sourcesUpdated===true
     const recovering=server?.pendingGeneration===o.id
     const needsReview=sourceReview?.id===o.id
     async function reviewSources(){
      setSourceReview({id:o.id,loaded:false})
      try{
       await (server?.onRefreshGenerationSources??canvas.refreshConnections)()
       setSourceReview({id:o.id,loaded:true})
       openSourceDetails(o.id)
      }catch{setMessage('读取最新画布失败，请重试。')}
     }
     async function generate(useFixedInput:boolean){
      if(!recovering&&(!settings||!server?.onGenerateOutput||needsReview||(!useFixedInput&&!ready)))return
      setOutputSubmitting(o.id)
      try{
       const next=recovering?await server?.onRecoverGeneration?.():await server?.onGenerateOutput?.({
        sourceId:usable[0]?.id??o.id,targetId:o.id,x:o.x,y:o.y,
        retryRunId:useFixedInput?run?.runId:undefined,
        replaceRunId:applied?.runId,expectedCanvasRevision:canvas.document?.revision,
       },settings!.type,settings!.prompt)
       if(next){
        setNodeRuns(current=>[...current.filter(item=>item.targetId!==o.id),{targetId:o.id,runId:next,state:'queued',applied,sourcesUpdated}])
        if(recovering)setMessage('已恢复生成任务。')
       }
      }catch(error){
       if(error instanceof ApiClientError&&error.code==='CANVAS_REVISION_CONFLICT'){
        setMessage('画布已更新，请重新核对来源。')
        await reviewSources()
       }else if(error instanceof ApiClientError&&(error.status===0||error.retryable)){
        setMessage('提交结果待确认，请在节点上点「恢复生成任务」。')
       }else setMessage(error instanceof Error?error.message:'启动生成失败，请重试。')
      }finally{setOutputSubmitting(null)}
     }
     const loading=outputSubmitting===o.id||run?.state==='queued'||run?.state==='running'||
      (run?.state==='completed'&&active)
     const imageGenerating=loading&&settings?.type==='image'
     const statusMessage=recovering?'提交结果待确认':needsReview?'画布已更新，请重新核对来源':
      outputSubmitting===o.id?'正在提交生成…':run?.state==='queued'?'正在排队…':
      run?.state==='paused'?'生成已暂停':active&&run?.state==='completed'?'正在载入结果…':
      active?(applied?'正在重新生成…':'正在生成…'):
      run?.state==='outcome_unknown'?'生成结果未确认，请查看任务':
      run?.state==='failed'?(applied?(settings?.type==='image'?'重新生成失败，已保留原图':'重新生成失败，已保留原结果'):'生成失败，可重试'):
      run?.state==='cancelled'?'生成已取消':
      missingReference?'所选参考图已不可用，请重新选择':sourcesUpdated?'来源已更新':''
     const statusDetail=applied&&!active&&!ready&&!missingReference
      ?waiting?'等待来源结果':`再连接 ${minimumSources-usable.length} 个可用来源`:undefined
     const openImageCrop=(element:HTMLElement)=>{
      if(tool!=='select'||!canEdit||lockedIds.has(o.id)||!imageLayer||!fillVisible||o.width<=0||o.height<=0)return false
      const image=element.querySelector<HTMLImageElement>('.canvas-image-fill > img')
      if(!image?.naturalWidth||!image.naturalHeight)return false
      setSelected([o.id])
      setCropEditor({id:o.id,aspect:image.naturalWidth/image.naturalHeight})
      return true
     }
     const isPlayingHero=canvasMode==='playable'&&o.id===playableHeroId&&!!playableRender
     const renderX=isPlayingHero?playableRender.x:o.x
     const renderY=isPlayingHero?playableRender.y:o.y
     const heroBaseFacing=playableConfig?.facing??'right'
     // Directional frames already face the right way (left is a mirrored copy), so only single-direction art is flipped.
     const heroFrames=isPlayingHero?playableFrames:undefined
     const heroFlipByPlay=isPlayingHero&&(heroFrames?.directions?.length??0)<2?(playableRender.facing!==heroBaseFacing):false
     const effectiveFlipX=isPlayingHero?(Boolean(o.flippedX)!==heroFlipByPlay):Boolean(o.flippedX)
   const heroDirection=selectSequenceDirection({directions:heroFrames?.directions, perspective:playableConfig?.perspective, facing:playableRender?.facing, vx:playableCharRef.current?.vx, vy:playableCharRef.current?.vy})
   const heroActionFrames=isPlayingHero&&playableRender?(heroFrames?.actions?.[`${heroDirection}:${playableRender.action}`]?.frameIds ?? heroFrames?.actions?.[playableRender.action]?.frameIds):undefined
     const heroActiveFrameRef=isPlayingHero&&playableRender&&heroActionFrames?.length?heroActionFrames[playableRender.frameIndex%heroActionFrames.length]:undefined
     const heroActiveFrameUrl=heroActiveFrameRef?playableFrameUrls[heroActiveFrameRef]:undefined
     return <div key={o.id} className={`canvas-object ${o.width===0?'is-zero-width':''} ${o.height===0?'is-zero-height':''} ${o.container==='frame'?'canvas-frame':''} ${o.gameHtml?'canvas-game-object':''} ${outputDraft&&o.group==='note'?'canvas-note':''} ${textLayer?'canvas-object-text':''} ${textLayer&&autoHeightText(o)&&!workflowImage?'canvas-text-auto':''} ${imageLayer&&o.image?'canvas-object-image':''} ${o.shape?`canvas-object-${o.shape}`:''} ${selected.includes(o.id)?'selected':''} ${isAssetMarked(o)?'canvas-saved-asset':''} ${agentPreview&&agentIds.includes(o.id)?'agent-selected':''} ${isPlayingHero?`is-playing-hero is-playing-${playableRender.action}`:''} ${o.collisionMode==='background'?'is-collision-background':''}`} data-canvas-object-id={o.id}
      data-workflow-layer={presentation?.role}
      data-text-valign={textLayer&&!autoHeightText(o)&&!workflowCard?o.textVerticalAlign:undefined} style={{left:renderX+50,top:renderY+68,width:workflowCard?viewObject.width:o.width,height:workflowCard||workflowImage||autoHeightText(o)?viewObject.height:o.height,opacity:o.opacity/100,transform:o.rotation||effectiveFlipX||o.flippedY?`rotate(${o.rotation??0}deg) scale(${effectiveFlipX?-1:1}, ${o.flippedY?-1:1})`:undefined,...(textLayer?{backgroundColor:ownsEditor?'transparent':textSurface??'transparent'}:transparentImage?{backgroundColor:'transparent'}:{})}} role={ownsEditor?'group':'button'} tabIndex={0} aria-label={`${title}，${o.gameHtml?'可玩游戏预览':o.result?'画布结果':'画布对象'}`} aria-pressed={ownsEditor?undefined:selected.includes(o.id)} onKeyDown={e=>{
      if(e.target!==e.currentTarget||(e.key!=='Enter'&&e.key!==' '))return
      e.preventDefault()
      if(e.key==='Enter'&&selected.includes(o.id)&&tool==='select'){
       if(beginTextEdit())return
       if(openImageCrop(e.currentTarget))return
      }
      selectSingleObject(o.id);openSelectionPanel();setInspectorOpen(true)
     }} onClick={e=>{if(e.detail===0&&e.target===e.currentTarget){selectSingleObject(o.id);openSelectionPanel()}}} onFocusCapture={event=>{
      if(o.gameHtml&&event.target!==event.currentTarget)setSelected(current=>current.includes(o.id)?current:[o.id])
     }} onDoubleClick={event=>{
      if(event.target instanceof Element&&event.target.closest('.canvas-resize,.canvas-crop-editor,button'))return
      if(beginTextEdit()||openImageCrop(event.currentTarget))event.stopPropagation()
     }} onPointerDown={e=>{
      const target=e.target as HTMLElement
      if(ownsEditor&&(!e.currentTarget.contains(target)||target.closest('button,input,textarea,select,a,summary,[role=combobox]')))return
      if(handMode){e.preventDefault();startDrag(e,'pan')}
      else if(tool==='select'){
       const id=pickLayer(o.id,e.altKey)
       if(id!==o.id)e.preventDefault()
       startDrag(e,'move',id)
      }
     }} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={()=>{if(!cancelLayerDrag())endDrag()}}>
     {workflowCard??(workflowImage?<img className="canvas-workflow-image" src={workflowImage.src} alt={title+'的生成结果'} draggable={false}/>:outputDraft?<div className={`canvas-output-draft${imageGenerating?' is-image-generating':''}`} style={{'--canvas-output-layout-width':`${o.width}px`} as CSSProperties}>
      <strong>Output · {outputDraft.type==='image'?'图片':'文本'}</strong>
      {loading?<div className="canvas-generation-skeleton" aria-hidden="true">{!imageGenerating&&<><i/><i/></>}</div>:<>
       <small>{missingReference?'所选参考图已不可用，请重新选择':waiting?'等待来源结果':
        usable.length<minimumSources?`再连接 ${minimumSources-usable.length} 个可用来源`:`已连接 ${usable.length} 个可用来源`}</small>
       {!run&&!waiting&&connected.length>usable.length&&<small>{outputDraft.type==='image'?'可使用非空文本和一张可用参考图':'文本生成需要非空文本来源'}</small>}
       {outputDraft.prompt&&<p>{outputDraft.prompt}</p>}
      </>}
      <div className="canvas-generation-actions">
      <Button size="sm" className="ui-button primary" onPointerDown={event=>event.stopPropagation()} disabled={!canEdit||canvas.saveState!=='Saved'||Boolean(outputSubmitting)||(!recovering&&!needsReview&&(active||
        run?.state==='outcome_unknown'||missingReference||(!retryFixed&&!ready)))} onClick={()=>void (needsReview?reviewSources():generate(retryFixed))}>{outputSubmitting===o.id?'正在启动…':recovering?'恢复生成任务':needsReview?'核对最新来源':retryFixed?'重试生成':'确认生成'}</Button></div>
     </div>:o.container==='frame'?null:o.gameHtml?<><GamePrototypeFrame html={o.gameHtml} title={o.name} objectId={o.id}/>{gameGenerating&&<div className="canvas-game-generating-overlay"><GameGenerationAnimation/></div>}</>:o.shape==='pen'?<svg className="canvas-pen-path" viewBox={`0 0 ${o.width||1} ${o.height||1}`} aria-hidden="true"><polyline style={{stroke:showStroke?strokeColor:'none',strokeWidth}} points={(o.pathPoints||[]).map(point=>`${point.x},${point.y}`).join(' ')}/></svg>:o.shape?<div className="canvas-shape" aria-hidden="true" style={{backgroundColor:fillVisible?`color-mix(in srgb, ${o.shapeFill||'#a6bbc0'} ${o.shapeFillOpacity??10}%, transparent)`:'transparent',borderWidth:0,borderRadius:o.shape==='ellipse'?'50%':o.cornerRadius??0}}/>:textLayer&&!editText&&canvas.document&&(artifactReference||(!settings&&!card&&(o.text?.length??0)>600))?
      <CanvasArtifactPreview projectId={project.id} canvasId={canvas.document.id} objectId={o.id} title={title}
       text={o.text} reference={artifactReference} onQuote={server&&canEdit?()=>{setSelected([o.id]);openPanel('agent')}:undefined}/>
     :textLayer?<div key={editText?'editing':'display'} className="canvas-text-edit" style={{color:`color-mix(in srgb, ${textInk} ${inkOpacity}%, transparent)`,caretColor:textInk,...textTypography(o)}}
      contentEditable={editText?'plaintext-only':undefined} suppressContentEditableWarning
      role={editText?'textbox':undefined} aria-label={editText?'画布文本':undefined} aria-multiline={editText||undefined}
      onPointerDown={editText?event=>event.stopPropagation():undefined}
      onBlur={editText?event=>{
       const text=event.currentTarget.innerText
       if(!cancelTextEdit.current&&text!==(o.text??''))patch(o.id,{text})
       setEditingTextId(null)
      }:undefined}
      onKeyDown={editText?event=>{
       if(event.nativeEvent.isComposing)return
       if(event.key==='Escape'||(event.key==='Enter'&&(event.ctrlKey||event.metaKey))){
        event.preventDefault()
        event.stopPropagation()
        cancelTextEdit.current=event.key==='Escape'
        event.currentTarget.closest<HTMLElement>('.canvas-object')?.focus({preventScroll:true})
       }
      }:undefined}
     >{o.text}</div>:heroActiveFrameUrl?<img className={`canvas-playable-sprite-frame${pixelArt?' is-pixel-art':''}`} src={heroActiveFrameUrl} alt={title} draggable={false}/>:o.image?(liveCropEditor?.id===o.id?
      <ImageCropEditor key={o.material?.id??o.image} layer={o} aspect={liveCropEditor.aspect} zoom={zoom/100}
       onConfirm={imageCrop=>{if(o.imageFillMode!=='crop'||imageCrop!==o.imageCrop)patch(o.id,{imageFillMode:'crop',imageCrop});setCropEditor(null);boardRef.current?.focus({preventScroll:true})}}
       onCancel={()=>{setCropEditor(null);boardRef.current?.focus({preventScroll:true})}}/>
      :<ImageFill layer={o} visible={fillVisible}/>):isImageLayer(o)&&o.material&&o.materialStatus&&o.materialStatus!=='ready'?<CanvasMaterialFallback status={o.materialStatus} onRetry={()=>void canvas.load()}/>:<div className="canvas-blank"><ImagePlus size={25}/></div>)}{(imageGenerating&&!outputDraft||textImageId===o.id)&&<div className="canvas-generation-surface" aria-hidden="true"/>}{showStroke&&!workflowCard&&o.shape!=='pen'&&<div aria-hidden="true" className="canvas-layer-stroke" style={{
      inset:strokeInset,borderColor:strokeColor,borderWidth:strokeWidth,
      borderRadius:o.shape==='ellipse'?'50%':o.shape==='rectangle'?Math.max(0,(o.cornerRadius??0)-strokeInset):textLayer?4:0,
     }}/>}{statusMessage&&<CanvasGenerationStatus key={statusMessage} message={statusMessage} loading={loading} detail={statusDetail}>
       {applied&&(recovering||needsReview||(!active&&run?.state!=='outcome_unknown'))&&canEdit&&<Button size="xs" variant="outline"
        disabled={!!outputSubmitting||(!recovering&&!needsReview&&!ready)||canvas.saveState!=='Saved'||lockedIds.has(o.id)}
        onClick={()=>void (needsReview?reviewSources():generate(false))}>{recovering?'恢复生成任务':needsReview?'核对最新来源':'用最新输入重新生成'}</Button>}
      </CanvasGenerationStatus>}{settings&&sourceDetailId===o.id&&<Popover.Root open onOpenChange={open=>{if(!open)setSourceDetailId(null)}}>
       <Popover.Anchor virtualRef={sourceDetailAnchor}/>
       <Popover.Portal>
        <Popover.Content className="canvas-output-form canvas-source-detail" aria-label="来源明细"
         side="right" align="start" sideOffset={8} collisionPadding={12} updatePositionStrategy="always" hideWhenDetached
         onInteractOutside={event=>{
          if(event.target instanceof Node&&sourceDetailAnchor.current?.contains(event.target))event.preventDefault()
         }}
         onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
         <header className="canvas-source-detail-header">
          <h2>来源明细</h2>
          <Popover.Close asChild><Button size="sm" variant="ghost" aria-label="关闭来源明细"><X size={16}/></Button></Popover.Close>
         </header>
         {needsReview&&<p role="status">画布已更新，请重新核对来源。</p>}
         {missingReference&&<p role="status">所选参考图已不可用，请重新选择。</p>}
         {inputRows.length?<ul>{inputRows.map(row=><li key={row.source.id}>
          {row.source.image&&<img src={row.source.image} alt=""/>}
          <div><strong>{row.source.name}</strong><small>{row.waiting?'等待来源结果':
           row.reference?[row.text?'将使用文本':'',selectedReferenceId?'已设为参考图':'采用为参考图'].filter(Boolean).join(' · '):
           row.unusedImage?(row.text?'将使用文本 · 图片未采用':'未采用 · 仅使用一张参考图'):
           row.text?'将使用文本':'不支持'}</small></div>
          {settings.type==='image'&&!row.waiting&&(row.reference||row.unusedImage)&&canEdit&&
           <Button size="sm" variant="outline" aria-label={`将 ${row.source.name} 设为参考图`}
            disabled={active||lockedIds.has(o.id)||canvas.saveState!=='Saved'||selectedReferenceId===row.source.id}
            onClick={()=>{
             const current=objectsRef.current.find(item=>item.id===o.id)?.domainContent
             const content=current&&typeof current==='object'&&!Array.isArray(current)?current:{}
             patch(o.id,{domainContent:{...content,referenceSourceId:row.source.id}})
            }}>设为参考图</Button>}
         </li>)}</ul>:<p>尚未连接来源</p>}
         {needsReview&&sourceReview.loaded&&<Button size="sm" onClick={()=>{setSourceReview(null);setSourceDetailId(null)}}>已核对来源</Button>}
        </Popover.Content>
       </Popover.Portal>
      </Popover.Root>}{canvasMode!=='playable'&&canEdit&&tool==='select'&&selected.length===1&&selected[0]===o.id&&!lockedIds.has(o.id)&&liveCropEditor?.id!==o.id&&renderResizeHandles(o,outputBox)}{node&&badgeStatus&&!workflowImage&&presentation?.role!=='output'&&<span className={`canvas-node-run run-${badgeStatus}`} aria-label={`节点执行状态 ${node.nodeId}`}>{runStatusLabels[badgeStatus]??badgeStatus}</span>}</div>})}
    {gameGenerating&&!objects.some(object=>object.gameHtml)&&<div className="canvas-game-loading canvas-game-object" role="status"><GameGenerationAnimation/></div>}{shapeDraft&&<div className={`canvas-object canvas-shape-preview ${shapeDraft.textMode==='canvas'?'canvas-text-preview':`canvas-object-${shapeDraft.shape}`}`} style={{left:shapeDraft.x+50,top:shapeDraft.y+68,width:shapeDraft.width,height:shapeDraft.height}}>{!shapeDraft.textMode&&<div className="canvas-shape" style={{backgroundColor:`color-mix(in srgb, ${shapeDraft.shapeFill} ${shapeDraft.shapeFillOpacity}%, transparent)`,borderColor:shapeDraft.shapeStroke,borderWidth:shapeDraft.shapeStrokeWidth,borderRadius:shapeDraft.shape==='ellipse'?'50%':shapeDraft.cornerRadius}}/>}</div>}{agentPreview&&<><div className="agent-preview-chip"><Sparkles size={13}/> Agent 建议 · 排列 {agentIds.length} 个对象</div>{agentTargets.map((o,i)=><div key={o.id} className="agent-target" style={{left:380+(i%2)*300,top:136+Math.floor(i/2)*260,width:o.width,height:o.height}}><span>{o.name}</span></div>)}</>}
    {textDraft&&textDraft.projectId===project.id&&textDraft.documentId===canvas.document?.id&&canEdit&&<textarea
     className="canvas-text-draft canvas-text-edit" aria-label="输入新图层文本" autoFocus
     style={{left:textDraft.object.x+50,top:textDraft.object.y+68,width:textDraft.object.width,height:textDraft.object.height}}
     onPointerDown={event=>event.stopPropagation()}
     onBlur={event=>finishTextDraft(event.currentTarget.value)}
     onKeyDown={event=>{
      if(event.nativeEvent.isComposing)return
      if(event.key==='Escape'||(event.key==='Enter'&&(event.metaKey||event.ctrlKey))){
       event.preventDefault()
       cancelTextDraft.current=event.key==='Escape'
       event.currentTarget.blur()
       boardRef.current?.focus({preventScroll:true})
      }
     }}/>}
   </div>
    {visibleObjects.filter(object=>object.container!=='group').map(object=>{
     const bounds=visualBounds(displayObject(object))
     const editing=renamingLayer?.id===object.id&&renamingLayer.surface==='canvas'
     return <div key={object.id} data-canvas-label-id={object.id}
      className={`canvas-layer-label${selected.includes(object.id)?' is-selected':''}${hoveredLayer?.id===object.id?' is-hovered':''}${isAssetMarked(object)?' is-asset':''}`}
      style={{left:camera.x+(bounds.x+50)*zoom/100,top:camera.y+(bounds.y+68)*zoom/100}}>
      {editing?renderLayerName(object,true):<button type="button" data-canvas-selection-id={object.id} aria-pressed={selected.includes(object.id)}
       onPointerDown={event=>pressLayerLabel(event,object)}
       onPointerUp={()=>{layerLabelDragged.current=!!drag.current?.changed}}
       onClick={event=>{if(event.detail===0)selectSingleObject(object.id)}}
       onDoubleClick={()=>{if(tool==='select'&&!layerLabelDragged.current)startLayerRename(object.id,'canvas')}}
       onKeyDown={event=>{if(event.key==='F2'){event.preventDefault();startLayerRename(object.id,'canvas')}}}>{renderLayerName(object,false)}</button>}
     </div>
    })}
    {canvasMode!=='playable'&&[...selectedObjects.filter(object=>object.container!=='group'),...(hoveredLayer&&hoveredLayer.container!=='group'&&!selected.includes(hoveredLayer.id)?[hoveredLayer]:[])].map(displayObject).map(object=><div key={object.id}
     className={`canvas-selection-outline${isAssetMarked(object)?' is-asset':''}${hoveredLayer?.id===object.id?' is-hovered':''}${selected.includes(object.id)?' is-selected':''}`}
     data-workflow-input={formalInputObjectIds.has(object.id)||undefined}
     data-workflow-output={['managed-output','enroll-output','output'].includes(workflowCardFor(object)?.role??'')||undefined} aria-hidden="true" style={{
      left:camera.x+(object.x+50)*zoom/100,top:camera.y+(object.y+68)*zoom/100,
      width:object.width*zoom/100,height:object.height*zoom/100,
      transform:object.rotation?`rotate(${object.rotation}deg)`:undefined,
     }}/>)}
    {hoveredGroupBounds&&hoveredLayer&&!selected.includes(hoveredLayer.id)&&<div className="canvas-selection-outline is-hovered" aria-hidden="true" style={{
     left:camera.x+(hoveredGroupBounds.x+50)*zoom/100,top:camera.y+(hoveredGroupBounds.y+68)*zoom/100,
     width:hoveredGroupBounds.width*zoom/100,height:hoveredGroupBounds.height*zoom/100,
    }}/>}
    {guides.spacing?.flatMap(({axis,cross,gap,segments})=>segments.map(([start,end],index)=>{
     const horizontal=axis==='x',scale=zoom/100
     return <div key={`${axis}-${index}`} className={`canvas-spacing-guide ${horizontal?'horizontal':'vertical'}`}
      style={{left:camera.x+((horizontal?start:cross)+50)*scale,top:camera.y+((horizontal?cross:start)+68)*scale,
       [horizontal?'width':'height']:(end-start)*scale}} aria-hidden="true">
      <span>{Number(gap.toFixed(2))}</span>
     </div>
    }))}
    {guides.x!==undefined&&<div className="canvas-snap-guide vertical" style={{left:camera.x+(guides.x+50)*zoom/100}}/>}
    {guides.y!==undefined&&<div className="canvas-snap-guide horizontal" style={{top:camera.y+(guides.y+68)*zoom/100}}/>}
    {(multiSelection||selectedObject?.container==='group')&&selectedBounds&&!marqueeRect&&<div className="canvas-multi-selection" style={{left:camera.x+(selectedBounds.x+50)*zoom/100,top:camera.y+(selectedBounds.y+68)*zoom/100,width:selectedBounds.width*zoom/100,height:selectedBounds.height*zoom/100}}>
     {canEdit&&tool==='select'&&multiSelection&&selectedObjects.every(object=>!object.container&&!lockedIds.has(object.id))&&renderResizeHandles()}
    </div>}
    {marqueeRect&&<div className="canvas-marquee" style={marqueeRect} aria-hidden="true"/>}
    {canvasMode!=='playable'&&selectedObject&&selectedBounds&&!marqueeRect&&!liveCropEditor&&<div className="canvas-selection-toolbar" style={{left:camera.x+(selectedBounds.x+50+selectedBounds.width)*zoom/100+8,top:camera.y+(selectedBounds.y+68)*zoom/100}} role="toolbar" aria-orientation="vertical" aria-label={`${selectedObject.name}快捷操作`}>
     {!multiSelection&&imageShortcut&&imageShortcut.collisionMode!=='background'&&<button type="button" onClick={()=>startInPlacePlay(imageShortcut)} title="画布试玩" aria-label="画布试玩"><Play size={15}/></button>}
     <DropdownMenu.Root modal={false} open={aiToolsMenuOpen} onOpenChange={setAiToolsMenuOpen}><DropdownMenu.Trigger asChild><button type="button" title="AI 工具" aria-label={selectedCharacterGroup?'打开八方向角色预览':'AI 工具'} onPointerEnter={event=>{if(event.pointerType==='mouse')setAiToolsMenuOpen(true)}} onPointerDown={event=>{if(event.pointerType==='mouse'&&aiToolsMenuOpen)event.preventDefault()}} onFocus={()=>setAiToolsMenuOpen(true)} onClick={()=>{if(selectedCharacterGroup)setCharacterPreviewGroupId(selectedCharacterGroup.id)}}><Sparkles size={15}/></button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu canvas-selection-menu" side="right" sideOffset={8} collisionPadding={10}>
      {textShortcut&&(!server||server.onTextToImage)&&<DropdownMenu.Item disabled={server?!canConvertText:!canEdit||imageSubmitting||!textShortcut.text?.trim()} onSelect={()=>void generateFromText(textShortcut)}>{textImageId===textShortcut.id?<GenerationSpinner size={15}/>:<Sparkles size={15}/>}文本转图片</DropdownMenu.Item>}
      {imageShortcut&&<>
       <DropdownMenu.Item onSelect={event=>setSequenceModalState({objectId:imageShortcut.id,opener:event.currentTarget as HTMLElement})}><Film size={15}/>序列帧 / 精灵图</DropdownMenu.Item>
       <DropdownMenu.Item disabled={!canUseImageAgent||removingBackground} onSelect={()=>setImageAction({id:imageShortcut.id,offset:0,left:false})}><Sparkles size={15}/>使用提示编辑</DropdownMenu.Item>
       <DropdownMenu.Item disabled={!canUseImageAgent||removingBackground} onSelect={()=>void removeImageBackground()}>{removingBackground?<GenerationSpinner size={15}/>:<Eraser size={15}/>}移除背景</DropdownMenu.Item>
      </>}
      {selectedCharacterGroup&&<DropdownMenu.Item onSelect={()=>setCharacterPreviewGroupId(selectedCharacterGroup.id)}><Scan size={15}/>角色八方向预览</DropdownMenu.Item>}
      {server?.aiToolItems}
     </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
     <DropdownMenu.Root modal={false} open={actionsMenuOpen} onOpenChange={setActionsMenuOpen}><DropdownMenu.Trigger asChild><button type="button" title="操作" aria-label="操作" onPointerEnter={event=>{if(event.pointerType==='mouse')setActionsMenuOpen(true)}} onPointerDown={event=>{if(event.pointerType==='mouse'&&actionsMenuOpen)event.preventDefault()}} onFocus={()=>setActionsMenuOpen(true)}><Ellipsis size={15}/></button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu canvas-selection-menu" side="right" sideOffset={8} collisionPadding={10}>
      {multiSelection&&<DropdownMenu.Item disabled={!canEdit} onSelect={groupSelection}><Group size={15}/>编组</DropdownMenu.Item>}
      <DropdownMenu.Item disabled={resourceDisabled||assetSaving||(!textShortcut&&!imageShortcut)} onSelect={event=>openSave(event.currentTarget as HTMLElement)}><Save size={15}/>添加为资产</DropdownMenu.Item>
      {canShowOutputAction&&server?.onAddToOutput&&<DropdownMenu.Item disabled={outputSelectionDisabled} onSelect={event=>server.onAddToOutput?.(selectedObjects.map(object=>object.id),event.currentTarget as HTMLElement)}><PackagePlus size={15}/>添加到 Output Card</DropdownMenu.Item>}
      {!multiSelection&&(textShortcut||imageShortcut)&&server?.onApplyWorkflow&&<DropdownMenu.Item disabled={canvas.saveState!=='Saved'||applyingWorkflow||!canEdit||lockedIds.has(selectedObject.id)} onSelect={event=>{modalOpener.current=event.currentTarget as HTMLElement;setApplyWorkflowError('');setApplyWorkflowOpen(true)}}><Workflow size={15}/>套用 Workflow</DropdownMenu.Item>}
      {imageShortcut&&server?.visualAnchors?.canEdit&&<><DropdownMenu.Item disabled={server.visualAnchors.busy} onSelect={()=>{void server.visualAnchors?.requestSetStyleAnchor(anchorTargetForObject(imageShortcut)).then(anchor=>{if(anchor)setMessage(`已设为项目主画风：${anchor.name}`)})}}><Palette size={15}/>设为项目画风</DropdownMenu.Item><DropdownMenu.Item disabled={server.visualAnchors.busy} onSelect={()=>server.visualAnchors?.requestCreateCharacterAnchor(anchorTargetForObject(imageShortcut))}><UserPlus size={15}/>设为角色锚点</DropdownMenu.Item></>}
      <DropdownMenu.Item disabled={!canEdit} onSelect={duplicate}><Copy size={15}/>复制对象</DropdownMenu.Item>
     </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
     <button type="button" disabled={!canEdit} onClick={()=>deleteSelected()} title="删除对象" aria-label="删除对象"><Trash2 size={15}/></button>
     {server&&imageShortcut&&imageAction?.id===imageShortcut.id&&<div className={`canvas-image-prompt-anchor${imageAction.left?' is-left':''}`} style={{top:imageAction.offset}}>
      <CanvasImagePrompt key={imageAction.id} name={imageShortcut.name} modelControl={server.imageModelControl}
       onClose={()=>setImageAction(null)} onSend={(prompt,includeReference)=>server.onImageAction(imageShortcut,'prompt',prompt,includeReference)}/>
     </div>}
    </div>}
   </div>:<div className="iteration-view"><Button className="iteration-back" variant="outline" size="sm" onClick={()=>{setView('canvas');setPanel('info')}}><ArrowLeft size={14}/>返回画布</Button><div className="iteration-track" tabIndex={0} role="region" aria-label="画布版本">{[objects.find(o=>o.group==='reference'),...resultObjects,objects.find(o=>o.id==='ref-spear')].filter((o):o is CanvasObject=>!!o).map((o,i)=><button className={`iteration-card ${selected.includes(o.id)?'selected':''}`} key={`${o.id}-${i}`} onClick={()=>{setSelected([o.id]);openPanel('compare')}}>{o.image?<img src={o.image} alt=""/>:<div className="iteration-empty"/>}<strong>{o.name}</strong><small>{o.caption||'画布参考'}</small></button>)}</div><div className="iteration-line"><span>版本关系</span>{resultObjects.map((o,i)=><button key={o.id} className={selected.includes(o.id)?'selected':''} onClick={()=>setSelected([o.id])}>V{String(i+1).padStart(2,'0')} {o.name}</button>)}<button onClick={()=>{setReference(selected);setView('canvas');openPanel('generate');setMessage('填写指令后生成演示结果')}}><Plus size={14}/> 新版本</button></div></div>}
  </div></ContextMenu.Trigger>
  <ContextMenu.Portal>
   <ContextMenu.Content className="canvas-context-menu" aria-label="画布操作" collisionPadding={10} onCloseAutoFocus={event=>{
    event.preventDefault()
    boardRef.current?.focus({preventScroll:true})
   }}>
    {planNodeSelected?<ContextMenu.Item onSelect={()=>deleteSelected()}>删除</ContextMenu.Item>:menuOnObject&&selectedObject?<>
     <ContextMenu.Item onSelect={()=>openPanel('properties')}>属性</ContextMenu.Item>
     <ContextMenu.Item onSelect={zoomSelection}>缩放到选区</ContextMenu.Item>
     <ContextMenu.Separator/>
     <ContextMenu.Item onSelect={copySelection}>复制</ContextMenu.Item>
     <ContextMenu.Item disabled={!canEdit||!canPaste} onSelect={()=>pasteLayers(clipboard.current)}>粘贴</ContextMenu.Item>
     <ContextMenu.Item disabled={!canEdit||selectedObjects.every(object=>lockedIds.has(object.id))} onSelect={duplicate}>创建副本</ContextMenu.Item>
     {multiSelection&&<ContextMenu.Item disabled={!canEdit} onSelect={groupSelection}>编组</ContextMenu.Item>}
     {!multiSelection&&imageShortcut&&server?.visualAnchors?.canEdit&&<>
      <ContextMenu.Item disabled={server.visualAnchors.busy} onSelect={()=>{void server.visualAnchors?.requestSetStyleAnchor(anchorTargetForObject(imageShortcut)).then(anchor=>{if(anchor)setMessage(`已设为项目主画风：${anchor.name}`)})}}>设为项目画风</ContextMenu.Item>
      <ContextMenu.Item disabled={server.visualAnchors.busy} onSelect={()=>server.visualAnchors?.requestCreateCharacterAnchor(anchorTargetForObject(imageShortcut))}>设为角色锚点</ContextMenu.Item>
     </>}
     {canShowOutputAction&&canEdit&&server?.onAddToOutput&&<ContextMenu.Item
      disabled={outputSelectionDisabled}
      onSelect={()=>server.onAddToOutput?.(selectedObjects.map(object=>object.id),boardRef.current)}>添加到 Output Card</ContextMenu.Item>}
     {multiSelection&&<>
      <ContextMenu.Item disabled={!canEdit||selectedObjects.every(object=>lockedIds.has(object.id))} onSelect={()=>reorderSelected(true)}>置于顶层</ContextMenu.Item>
      <ContextMenu.Item disabled={!canEdit||selectedObjects.every(object=>lockedIds.has(object.id))} onSelect={()=>reorderSelected(false)}>置于底层</ContextMenu.Item>
     </>}
     {selectedObjects.some(object=>object.container)&&<ContextMenu.Item disabled={!canEdit} onSelect={releaseContainer}>解组或移除画框</ContextMenu.Item>}
     <ContextMenu.Separator/>
     <ContextMenu.Item disabled={!canEdit||selectedObjects.every(object=>lockedIds.has(object.id))} onSelect={()=>deleteSelected()}>删除</ContextMenu.Item>
    </>:<>
     <ContextMenu.Item disabled={!canEdit||!canPaste} onSelect={()=>pasteLayers(clipboard.current)}>粘贴</ContextMenu.Item>
     <ContextMenu.Item disabled={!canEdit} onSelect={addNote}>新建便笺</ContextMenu.Item>
     <ContextMenu.Item disabled={!canEdit} onSelect={()=>setTool('frame')}>画框工具</ContextMenu.Item>
     <ContextMenu.Separator/>
     <ContextMenu.Item disabled={!canStepHistory(past.at(-1))} onSelect={undo}>撤销</ContextMenu.Item>
     <ContextMenu.Item disabled={!canStepHistory(future.at(-1))} onSelect={redo}>重做</ContextMenu.Item>
     <ContextMenu.Item onSelect={resetCanvasView}>重置视图</ContextMenu.Item>
    </>}
   </ContextMenu.Content>
  </ContextMenu.Portal>
  </ContextMenu.Root>{canvasMode==='playable'&&playableHeroId&&playableHero&&playableConfig&&<div className="canvas-in-place-playbar" role="region" aria-label="画布试玩控制条">
   <div className="canvas-playbar-meta">
    <strong>{playableHero.name}</strong>
    <span className="canvas-playbar-state">{playableRender?.action==='action'?'动作':playableRender?.action==='move'?'移动':'待机'}</span>
    {playableAutoStatus==='generating'&&<span className="canvas-playbar-badge" role="status" aria-live="polite"><GenerationSpinner size={12}/> {(()=>{
     const label=SEQUENCE_PERSPECTIVE_LABELS[playableConfig.perspective]
     const progress=playableJob&&playableJob.perspective===playableConfig.perspective?computeSequenceJobProgress(playableJob):null
     return progress?`${label} · 正在生成 ${progress.total} 张图 · ${progress.completed}/${progress.total}`:`${label} · 正在准备序列帧…`
    })()}</span>}
    {playableAutoStatus==='ready'&&<span className="canvas-playbar-badge is-ready">序列帧已就绪</span>}
    <div className="canvas-playbar-toggle" role="group" aria-label="移动视角">
     <button type="button" aria-pressed={playableConfig.perspective==='side'} className={playableConfig.perspective==='side'?'active':''} disabled={!canEdit} onClick={()=>void switchPlayablePerspective('side')}>横版</button>
     <button type="button" aria-pressed={playableConfig.perspective==='topdown'} className={playableConfig.perspective==='topdown'?'active':''} disabled={!canEdit} onClick={()=>void switchPlayablePerspective('topdown')}>俯视角</button>
    </div>
    {playableAutoStatus==='generating'&&playableJob&&isSequenceJobActive(playableJob)&&<button type="button" className="canvas-playbar-btn" onClick={()=>void cancelPlayableGeneration()} title="停止生成并退出试玩，已画好的会保留">取消</button>}
   </div>
   <div className="canvas-playbar-controls">
    <button type="button" className="canvas-playbar-btn" onClick={()=>{
     const nextFacing:SequenceFacing=playableConfig.facing==='left'?'right':'left'
     patch(playableHero.id,{playFacing:nextFacing})
     if(playableCharRef.current)playableCharRef.current={...playableCharRef.current,facing:nextFacing}
    }} title="翻转角色默认朝向"><FlipHorizontal2 size={14}/>朝向：{playableConfig.facing==='left'?'左':'右'}</button>
    <button type="button" className="canvas-playbar-btn" onClick={restartInPlacePlay}>重开</button>
    <button type="button" className="canvas-playbar-btn is-exit" onClick={exitInPlacePlay}>退出试玩</button>
   </div>
   <span className="canvas-playbar-hint">WASD / 方向键移动 · {playableConfig.perspective==='side'?'空格跳跃 · J动作':'空格/J动作'} · Esc 退出</span>
  </div>}{canvasMode==='playable'&&!playableHeroId&&<section className="canvas-playable-world" aria-label="试玩世界"><header><strong>试玩世界</strong><div className="canvas-playable-world-actions"><button type="button" onClick={()=>setPlayEpoch(value=>value+1)}>重开</button><button type="button" onClick={exitInPlacePlay}>返回编排视图</button></div></header><div className="canvas-playable-stage" key={playEpoch}>{playableObjects.filter(object=>object.gameHtml).map(object=><GamePrototypeFrame key={object.id} html={object.gameHtml||''} title={object.name}/>) }{!playableObjects.some(object=>object.gameHtml)&&<PlayableCanvasWorld onRestart={()=>setPlayEpoch(value=>value+1)}/>}</div></section>}{focusedGameId&&objects.find(object=>object.id===focusedGameId)?.gameHtml&&<section className="canvas-game-focus" role="dialog" aria-modal="false" aria-labelledby="canvas-game-focus-title"><header><div><strong id="canvas-game-focus-title">{objects.find(object=>object.id===focusedGameId)?.name||'游戏预览'}</strong><span>可玩预览</span></div><button className="canvas-icon" onClick={()=>setFocusedGameId(null)} aria-label="关闭游戏预览" title="关闭游戏预览"><X size={17}/></button></header><div className="canvas-game-focus-frame"><GamePrototypeFrame html={objects.find(object=>object.id===focusedGameId)?.gameHtml||''} title={objects.find(object=>object.id===focusedGameId)?.name||'游戏原型'}/>{gameGenerating&&<div className="canvas-game-generating-overlay"><GameGenerationAnimation/></div>}</div></section>}<div className="canvas-topbar" role="toolbar" aria-label="工作区操作">
   <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild><button><File size={15}/>文件<ChevronDown size={12}/></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu" align="start" sideOffset={8} collisionPadding={10}>
     <DropdownMenu.Item disabled={!canImportImages} onSelect={()=>imageFileRef.current?.click()}><ArrowDown size={15}/>导入</DropdownMenu.Item>
     {!server?.directDraft&&<DropdownMenu.Item onSelect={()=>onNavigate('export')}><ArrowUp size={15}/>导出</DropdownMenu.Item>}
    </DropdownMenu.Content></DropdownMenu.Portal>
   </DropdownMenu.Root>
   <input ref={imageFileRef} type="file" aria-label="导入图片文件" accept={importImageTypes} multiple hidden onChange={event=>{
    const files=Array.from(event.currentTarget.files??[])
    event.currentTarget.value=''
    flushPendingViewport()
    void importFiles(files)
   }}/>
   <div className="canvas-topbar-group canvas-edit-tools" role="group" aria-label="编辑">
    {[
     {label:'撤销',icon:Undo2,keys:shortcutModifier+'Z',ariaKeys:'Meta+Z Control+Z',disabled:!canStepHistory(past.at(-1)),run:undo},
     {label:'重做',icon:Redo2,keys:shortcutModifier+'Shift+Z',ariaKeys:'Meta+Shift+Z Control+Shift+Z Control+Y',disabled:!canStepHistory(future.at(-1)),run:redo},
     {label:'复制',icon:Copy,keys:shortcutModifier+'C',ariaKeys:'Meta+C Control+C',disabled:!selectedObjects.length,run:copySelection},
     {label:'粘贴',icon:ClipboardPaste,keys:shortcutModifier+'V',ariaKeys:'Meta+V Control+V',disabled:!canEdit||!canPaste,run:()=>pasteLayers(clipboard.current)},
     {label:'删除',icon:Trash2,keys:'Delete / Backspace',ariaKeys:'Delete Backspace',disabled:!canDeleteSelection,run:()=>deleteSelected()},
     {label:'替换图片',icon:ImageUp,keys:shortcutModifier+'Alt+R',ariaKeys:'Meta+Alt+R Control+Alt+R',disabled:!canReplace,run:(event:MouseEvent<HTMLButtonElement>)=>openReplace(event.currentTarget)},
     {label:'全选',icon:Scan,keys:shortcutModifier+'A',ariaKeys:'Meta+A Control+A',disabled:!selectableLayers.length,run:selectAll},
    ].map(({label,icon:Icon,keys,ariaKeys,disabled,run})=><button key={label} type="button" onClick={run}
     aria-label={label} aria-keyshortcuts={ariaKeys} title={`${label} (${keys})`} disabled={view!=='canvas'||disabled}><Icon size={15}/></button>)}
   </div>
   <div className="canvas-topbar-group" role="group" aria-label="面板"><button onClick={toggleLayers} className={layersOpen&&!resourcesOpen?'active':''} aria-expanded={layersOpen&&!resourcesOpen} aria-controls="canvas-layers" title={layersOpen&&!resourcesOpen?'收起图层':'展开图层'}><Layers3 size={15}/>图层</button><button onClick={()=>resourcesOpen?setResourcesOpen(false):showResources()} className={resourcesOpen?'active':''} aria-expanded={resourcesOpen} aria-controls="canvas-resources"><ImagePlus size={15}/>资源</button><button onClick={toggleInspector} className={inspectorOpen?'active':''} title={inspectorOpen?'收起属性':'展开属性'}><Move size={15}/>属性</button>{server?.visualAnchors&&<VisualAnchorsPopover controller={server.visualAnchors}/>}</div>
   {!server?.directDraft&&<div className="canvas-topbar-menu-wrap">
    <DropdownMenu.Root modal={false}>
     <DropdownMenu.Trigger asChild>
      <button type="button" className={`canvas-topbar-ai-tools${inspectorOpen&&panel==='agent'?' active':''}`}>
       <Sparkles size={15} aria-hidden="true"/>AI Tools<ChevronDown size={13} aria-hidden="true"/>
      </button>
     </DropdownMenu.Trigger>
     <DropdownMenu.Portal>
      <DropdownMenu.Content className="canvas-file-menu canvas-topbar-menu" align="end" sideOffset={8} collisionPadding={10} aria-label="AI Tools">
       <DropdownMenu.Item aria-controls="canvas-inspector" onSelect={()=>{
        if(server&&inspectorOpen&&panel==='agent'){setInspectorOpen(false);server.onDirectorToggle?.(false)}
        else openPanel('agent')
        setAgentPreview(false)
       }}><Sparkles size={15} aria-hidden="true"/>AI Chat</DropdownMenu.Item>
       {server?.aiToolItems&&<>
        <DropdownMenu.Separator className="canvas-tool-menu-separator"/>
        {server.aiToolItems}
       </>}
      </DropdownMenu.Content>
     </DropdownMenu.Portal>
    </DropdownMenu.Root>
   </div>}
   {!server?.directDraft&&<div className="canvas-topbar-menu-wrap">
    <DropdownMenu.Root modal={false}>
     <DropdownMenu.Trigger asChild>
      <button type="button" className="canvas-topbar-jump"><ExternalLink size={15}/>跳转<ChevronDown size={13}/></button>
     </DropdownMenu.Trigger>
     <DropdownMenu.Portal>
      <DropdownMenu.Content className="canvas-file-menu canvas-topbar-menu" align="end" sideOffset={8} collisionPadding={10} aria-label="页面跳转">
       <DropdownMenu.Item onSelect={()=>onNavigate('dashboard')}><LayoutDashboard size={15}/>工作台首页</DropdownMenu.Item>
       <DropdownMenu.Item onSelect={()=>onNavigate('projects')}><Layers3 size={15}/>项目概览</DropdownMenu.Item>
       <DropdownMenu.Item onSelect={()=>onNavigate('context')}><Move size={15}/>项目上下文</DropdownMenu.Item>
       <DropdownMenu.Item onSelect={()=>onNavigate('workflow')}><Workflow size={15}/>Workflow</DropdownMenu.Item>
       <DropdownMenu.Item onSelect={()=>onNavigate('review')}><Check size={15}/>审核</DropdownMenu.Item>
      </DropdownMenu.Content>
     </DropdownMenu.Portal>
    </DropdownMenu.Root>
   </div>}
   {!server&&<div className="canvas-topbar-menu-wrap">
    <DropdownMenu.Root modal={false}>
     <DropdownMenu.Trigger asChild>
      <button type="button" className="canvas-topbar-account" title="FORGE AI · 个人工作空间"><span aria-hidden="true">F</span><b>FORGE AI</b><ChevronDown size={13}/></button>
     </DropdownMenu.Trigger>
     <DropdownMenu.Portal>
      <DropdownMenu.Content className="canvas-file-menu canvas-topbar-menu" align="end" sideOffset={8} collisionPadding={10} aria-label="账号信息">
       <DropdownMenu.Label className="canvas-account-summary"><i aria-hidden="true">F</i><span><strong>FORGE AI</strong><small>个人工作空间</small></span></DropdownMenu.Label>
       <DropdownMenu.Item onSelect={()=>onNavigate('dashboard')}><UserRound size={15}/>工作空间</DropdownMenu.Item>
      </DropdownMenu.Content>
     </DropdownMenu.Portal>
    </DropdownMenu.Root>
   </div>}
  </div>{rulersVisible&&<CanvasRulers camera={camera} zoom={zoom}/>}<DotMatrix ref={hoverDotsRef}/><div className="canvas-left-dock">
   <div className="canvas-project-context">
    <Button variant="ghost" className="canvas-return-project" onClick={()=>onNavigate(project.id?'context':'dashboard')}><ArrowLeft size={16}/><span>{project.id&&!server?.directDraft?'返回项目':'返回工作台'}</span></Button>
    <div className="canvas-project-identity">
     <strong className="canvas-project-label" title={[project.name||'自由画布',projectMetadata].filter(Boolean).join(' · ')}>{project.name||'自由画布'}</strong>
     {server?.draftStatus}
    </div>
   </div>
   {server?.draftFeedback}
   {(layersOpen||resourcesOpen)&&<ContextMenu.Root modal={false}><ContextMenu.Trigger asChild>
   <div className="canvas-left-panel" onContextMenu={event=>{
    const target=event.target as HTMLElement
    const id=target.closest<HTMLElement>('[data-layer-id]')?.dataset.layerId
    setSidebarTarget(resourcesOpen?target.closest<HTMLElement>('[data-canvas-resource-id]')?.dataset.canvasResourceId:id)
    if(id&&!selected.includes(id))setSelected([id])
   }}>
    <nav className="canvas-left-rail" aria-label="画布左栏">
     <button type="button" aria-label="切换到图层" aria-pressed={!resourcesOpen} onClick={showLayers}><span className="canvas-rail-icon">{resourcesOpen?<Layers3 size={16}/>:<img src={layersSelectedIcon} alt=""/>}</span>图层</button>
     <button type="button" aria-label="切换到资源" aria-pressed={resourcesOpen} onClick={showResources}><span className="canvas-rail-icon"><ImagePlus size={16}/></span>资源</button>
    </nav>
   {resourcesOpen?<CanvasResourceLibrary projectId={server?project.id:undefined} items={resourceItems} selected={resourceSelection} query={resourceQuery}
    onQuery={setResourceQuery} onToggle={id=>setResourceSelection(values=>values.includes(id)?values.filter(value=>value!==id):[...values,id])}
    onAdd={()=>void addResources(resourceSelection)} onClose={()=>setResourcesOpen(false)} onDragStart={dragResource} onDragEnd={()=>{resourceDrag.current=[]}}
    hasMore={Boolean(server&&serverResources?.nextCursor)} loadingMore={serverResources?.loadingMore} onLoadMore={serverResources?.loadMore}
    loading={canLoadServerResources&&!serverResources} error={resourceError||serverResources?.error||''} disabled={resourceDisabled} onDelete={canEdit?requestResourceDelete:undefined}/>
   :layersOpen&&<aside id="canvas-layers" className="canvas-layers" aria-label="图层">
    <header className="canvas-layers-header">
     <h2 className="canvas-layers-title">图层</h2>
     <button className="canvas-icon canvas-panel-close" onClick={()=>setLayersOpen(false)} aria-label="收起图层面板" title="收起图层面板"><X size={15}/></button>
    </header>
    <div className="canvas-layers-list">
     {boardPlans.filter(p=>p.draft.board.canvasId===canvas.document?.id).map(p=><Disclosure key={p.id} className="pp-layer-plan" title={p.title}>
       {p.draft.board.groups.map(g=><Button variant="ghost" size="sm" type="button" key={g.id} onClick={()=>fitSelection({x:g.x,y:g.y,...(p.draft.board.layout==='rows'?stageGeometry(p.draft.tasks.filter(t=>t.groupId===g.id).length):{width:308,height:280}),...(g.collapsed?{height:80}:{})},'layer')}>{g.title}</Button>)}</Disclosure>)}
     <div className="canvas-layer-tree">{visibleLayerRows.map(({object,depth,hasChildren})=>{
      const editing=renamingLayer?.id===object.id&&renamingLayer.surface==='sidebar'
      const itemClass=`canvas-layer-item ${selected.includes(object.id)?'active':''}${isAssetMarked(object)?' is-asset':''}`
      const workflowCard=workflowCardFor(object)
      const workflowInput=workflowCard?.role==='input'||formalInputObjectIds.has(object.id)
      const workflowOutput=workflowCard?.role==='managed-output'||workflowCard?.role==='enroll-output'||workflowCard?.role==='output'||formalOutputObjectIds.has(object.id)
      const workflowTypeClass=workflowInput?' is-workflow-input':workflowOutput?' is-workflow-output':''
      const itemContent=<>
       <span className={`canvas-layer-type-icon${workflowTypeClass}`} title={`${workflowInput?'Workflow Input':workflowOutput?'Workflow Output':'图层'} · 双击定位`} aria-hidden="true" onDoubleClick={event=>{
        event.stopPropagation()
        if(!editing)selectFlow([object.id],'layer')
       }}>
        {workflowInput?<LogIn size={14}/>:workflowOutput?<LogOut size={14}/>:object.container?<Layers3 size={14}/>:object.shape?<Square size={14}/>:(object.image||workflowResultFor(object))?<ImagePlus size={14}/>:<Type size={14}/>}
       </span>
       {renderLayerName(object,editing,true)}
      </>
      return <div className="canvas-layer-row" data-layer-id={object.id} style={{'--layer-depth':depth} as CSSProperties} key={object.id}
        data-layer-drop={layerDrop?.id===object.id?layerDrop.position:undefined} draggable={canEdit&&!lockedIds.has(object.id)&&renamingLayer?.id!==object.id}
        onDragStart={event=>{
         layerDrag.current={id:object.id,family:new Set(familyIds([object.id]))}
         event.dataTransfer.setData('application/x-forge-layer',object.id)
         event.dataTransfer.effectAllowed='move'
        }}
        onDragEnd={finishLayerDrag}
        onDragOver={event=>{
         const position=layerDropPosition(event,object)
         if(!position)return
         event.preventDefault()
         if(layerDrop?.id!==object.id||layerDrop.position!==position)setLayerDrop({id:object.id,position})
        }}
        onDragLeave={event=>{
         if(!event.currentTarget.contains(event.relatedTarget as Node|null))
          setLayerDrop(current=>current?.id===object.id?null:current)
        }}
        onDrop={event=>{
         const position=layerDropPosition(event,object)
         if(position&&layerDrag.current){
          event.preventDefault()
          reorderLayer(layerDrag.current.id,object.id,position==='inside')
         }
         finishLayerDrag()
        }}>
        {hasChildren?<button type="button" className="canvas-icon canvas-layer-disclosure" draggable={false}
         aria-label={`${collapsedLayerIds.has(object.id)?'展开':'收起'} ${object.name}`} aria-expanded={!collapsedLayerIds.has(object.id)}
         onClick={()=>setCollapsedLayers(current=>collapsedLayerIds.has(object.id)?current.filter(id=>(canvas.objectIdMap[id]??id)!==object.id):[...current,object.id])}>
         <ChevronRight size={13}/>
        </button>:null}
        {editing?<div className={itemClass}>{itemContent}</div>:<button
         className={itemClass} data-canvas-selection-id={object.id}
         onMouseDown={event=>{if(event.shiftKey){event.preventDefault();boardRef.current?.focus({preventScroll:true})}}}
         onPointerEnter={event=>{if(event.pointerType==='mouse')setHoveredLayerId(object.id)}}
         onPointerLeave={()=>setHoveredLayerId(current=>current===object.id?null:current)}
         onDragStart={()=>setHoveredLayerId(null)}
         onDoubleClick={()=>startLayerRename(object.id,'sidebar')}
         onKeyDown={event=>{if(event.key==='F2'){event.preventDefault();startLayerRename(object.id,'sidebar')}}} aria-pressed={selected.includes(object.id)} onClick={event=>{
         if(event.shiftKey)setSelected(current=>current.includes(object.id)?current.filter(id=>id!==object.id):[...current,object.id])
         else selectSingleObject(object.id)
         openSelectionPanel()
        }}>
         {itemContent}
        </button>}
        <div className="canvas-layer-actions">
         <button className="canvas-icon" disabled={!canEdit} aria-label={`${object.locked?'解锁':'锁定'} ${layerTitle(object)}`} onClick={()=>patch(object.id,{locked:!object.locked})}>{object.locked?<Lock size={12}/>:<Unlock size={12}/>}</button>
         <button className="canvas-icon" disabled={!canEdit} aria-label={`${object.hidden?'显示':'隐藏'} ${layerTitle(object)}`} onClick={()=>patch(object.id,{hidden:!object.hidden})}>{object.hidden?<EyeOff size={12}/>:<Eye size={12}/>}</button>
        </div>
       </div>
     })}</div>
    </div>
   </aside>}
    <CanvasPanelResizeHandle side="left" width={leftPanelWidth} onResize={setLeftPanelWidth}/>
   </div></ContextMenu.Trigger>
   <ContextMenu.Portal><ContextMenu.Content className="canvas-context-menu" aria-label={resourcesOpen?'资源操作':'图层操作'} collisionPadding={10}>
    {resourcesOpen?<>
     {sidebarTarget&&<ContextMenu.Item disabled={resourceDisabled} onSelect={()=>void addResources([sidebarTarget])}>添加此资源到画布</ContextMenu.Item>}
     <ContextMenu.Item disabled={resourceDisabled||!resourceSelection.length} onSelect={()=>void addResources(resourceSelection)}>添加已选资源</ContextMenu.Item>
     {canEdit&&(sidebarTarget||resourceSelection.length>0)&&<ContextMenu.Item className="canvas-resource-danger" disabled={resourceDisabled} onSelect={()=>requestResourceDelete(sidebarTarget)}><Trash2 size={14}/>删除资源</ContextMenu.Item>}
     <ContextMenu.Item onSelect={showLayers}>切换到图层</ContextMenu.Item>
     <ContextMenu.Item onSelect={()=>setResourcesOpen(false)}>关闭资源库</ContextMenu.Item>
    </>:<>
     {sidebarLayer&&<>
      <ContextMenu.Item onSelect={()=>openPanel('properties')}>属性</ContextMenu.Item>
      <ContextMenu.Item disabled={!canEdit} onSelect={()=>patch(sidebarLayer.id,{hidden:!sidebarLayer.hidden})}>{sidebarLayer.hidden?'显示图层':'隐藏图层'}</ContextMenu.Item>
      <ContextMenu.Item disabled={!canEdit} onSelect={()=>patch(sidebarLayer.id,{locked:!sidebarLayer.locked})}>{sidebarLayer.locked?'解锁图层':'锁定图层'}</ContextMenu.Item>
      <ContextMenu.Item disabled={!canEdit||!selected.some(id=>!lockedIds.has(id))} onSelect={duplicate}>创建副本</ContextMenu.Item>
      <ContextMenu.Item disabled={!canEdit||!selected.some(id=>!lockedIds.has(id))} onSelect={()=>deleteSelected()}>删除</ContextMenu.Item>
      <ContextMenu.Separator/>
     </>}
     <ContextMenu.Item onSelect={showResources}>切换到资源</ContextMenu.Item>
     <ContextMenu.Item onSelect={()=>setLayersOpen(false)}>关闭图层栏</ContextMenu.Item>
    </>}
   </ContextMenu.Content></ContextMenu.Portal>
   </ContextMenu.Root>}
  </div><div className="canvas-ai-dock"><div className="canvas-tools" aria-label="画布工具">
   <div className="canvas-tool-group" role="group" aria-label="选择与视图">
    <button aria-pressed={tool==='select'} onClick={()=>setTool('select')} title="选择 (V)" aria-keyshortcuts="V" aria-label="选择">{tool==='select'?<img src={pointerSelectedIcon} alt=""/>:<MousePointer2 size={17}/>}</button>
    <button onClick={()=>setRulersOn(v=>!v)} title="标尺" aria-label="切换标尺" aria-pressed={rulersOn}>{rulersOn?<img src={rulerSelectedIcon} alt=""/>:<Ruler size={17}/>}</button>
    <button aria-pressed={handMode} onClick={()=>setTool(tool==='hand'?'select':'hand')} title="平移 (H / 按住 Space)" aria-keyshortcuts="H Space" aria-label="平移"><Hand size={17}/></button>
   </div>
   <div className="canvas-tool-group" role="group" aria-label="插入对象">
    <button disabled={!canEdit} aria-pressed={tool==='frame'} onClick={()=>setTool(tool==='frame'?'select':'frame')} title="画框工具 (F)" aria-keyshortcuts="F" aria-label="画框工具"><Expand size={17}/></button>
    <button disabled={!canEdit} aria-pressed={tool==='rectangle'} onClick={()=>setTool(tool==='rectangle'?'select':'rectangle')} title="矩形工具 (R)" aria-keyshortcuts="R" aria-label="矩形工具"><Square size={17}/></button>
    <button disabled={!canEdit} aria-pressed={tool==='ellipse'} onClick={()=>setTool(tool==='ellipse'?'select':'ellipse')} title="椭圆工具 (O)" aria-keyshortcuts="O" aria-label="椭圆工具"><Circle size={17}/></button>
    <button disabled={!canEdit} aria-pressed={tool==='pen'} onClick={()=>setTool(tool==='pen'?'select':'pen')} title="钢笔路径 (P)" aria-keyshortcuts="P" aria-label="钢笔路径"><Pencil size={17}/></button>
    <button disabled={!canEdit} aria-pressed={tool==='text'} onClick={()=>setTool(tool==='text'?'select':'text')} title="文本 (T)" aria-keyshortcuts="T" aria-label="添加画布文本"><Type size={17}/></button>
    <button disabled={!canEdit} onClick={addNote} title="新建便笺" aria-label="新建便笺"><Plus size={17}/></button>
   </div>
   {!server?.directDraft&&<div className="canvas-tool-group" role="group" aria-label="版本与创作">
    <button aria-pressed={view==='compare'} onClick={()=>{openPanel('compare');setView(view==='compare'?'canvas':'compare')}} title="版本探索" aria-label="版本探索"><Layers3 size={17}/></button>
    <button type="button" className="canvas-generate-trigger" title="AI 生成" aria-label="AI 生成" aria-expanded={composerOpen} aria-controls={composerOpen?'canvas-ai-composer':undefined}
     onClick={()=>setComposerOpen(open=>!open)}>
     <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5 9.5 7 14 8.5 9.5 10 8 14.5 6.5 10 2 8.5 6.5 7Z"/>
      <path d="M15 10.5 16 13.5 19 14.5 16 15.5 15 18.5 14 15.5 11 14.5 14 13.5Z"/>
     </svg>
    </button>
   </div>}
  </div>
  {composerOpen&&<form id="canvas-ai-composer" className="canvas-composer" aria-label="AI 生成面板"
   onSubmit={event=>{event.preventDefault();void submitCanvasImage()}}
   onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.stopPropagation();setComposerOpen(false);workspaceRef.current?.querySelector<HTMLButtonElement>('[aria-label="AI 生成"]')?.focus()}}}>
   <div className="canvas-prompt"><Sparkles size={17} aria-hidden="true"/><textarea autoFocus aria-label="画布创作指令" disabled={imageSubmitting}
    placeholder="描述你想创作的内容，或引用画布中的素材…" value={prompt} onChange={event=>setPrompt(event.target.value)} rows={2}/></div>
   <div className="canvas-composer-footer">
    <div><button type="button" className="canvas-chip" disabled={!canEdit||imageSubmitting}
     onClick={()=>{if(!selected.length){setMessage('请先选择一个图片或文本图层');return}if(server&&selected.length!==1){setMessage('一次可引用一个图层');return}setReference(selected)}}>
     <Plus size={13}/>引用画布
    </button>
    <Select label="生成类型" value={generationType} disabled={imageSubmitting} onValueChange={setGenerationType} options={['角色概念','场景概念','道具概念'].map(value=>({value,label:value}))}/></div>
    <div>{!server&&<span className="canvas-demo">演示生成</span>}<Button type="submit" className="ui-button primary"
     disabled={!canEdit||!prompt.trim()||imageSubmitting||progress!==null||(!!server&&canvas.saveState!=='Saved')}>
     {imageSubmitting||progress!==null?<><GenerationSpinner size={14}/>生成中</>:'生成'}
    </Button></div>
   </div>
   {referenced.length>0&&<div className="canvas-composer-references">{referenced.map(object=><button key={object.id} type="button" className="canvas-chip"
    aria-label={`移除引用 ${object.name}`} disabled={imageSubmitting} onClick={()=>setReference(ids=>ids.filter(id=>id!==object.id))}>
    <span>{object.name}</span><X size={12}/>
   </button>)}</div>}
  </form>}
  </div>
  <div className="canvas-zoom"><button onClick={()=>zoomBy(-1)} disabled={zoom<=1} aria-label="缩小"><Minus size={15}/></button><label className="canvas-zoom-value"><input aria-label="画布缩放百分比" inputMode="numeric" value={zoomDraft} onChange={e=>setZoomDraft(e.target.value)} onBlur={e=>{const value=Number(e.target.value.trim());if(e.target.value.trim()&&Number.isFinite(value)){const next=Math.min(25600,Math.max(1,Math.round(value*10000)/10000));setZoomDraft(String(next));changeZoom(next)}else setZoomDraft(String(zoom))}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=String(zoom);setZoomDraft(String(zoom));e.currentTarget.blur()}}}/><span aria-hidden="true">%</span></label><button onClick={()=>zoomBy(1)} disabled={zoom>=25600} aria-label="放大"><Plus size={15}/></button><i/><button onClick={resetCanvasView} aria-label="重置缩放"><Expand size={15}/></button></div></div>
  <ContextMenu.Root modal={false}><ContextMenu.Trigger asChild>
  <aside id="canvas-inspector" onContextMenu={event=>{
   const target=event.target as HTMLElement
   const message=target.closest('.server-director-messages article,.canvas-game-message')
   setSidebarMessage(message?.querySelector('p')?.textContent??'')
  }} className={`canvas-side ${inspectorOpen?'':'closed'}`} data-panel={panel} aria-label="画布信息与属性">
   <button className="canvas-icon canvas-panel-close" onClick={()=>{setInspectorOpen(false);server?.onDirectorToggle?.(false)}} aria-label="关闭右侧面板" title="关闭右侧面板"><X size={15}/></button>
   <nav className="canvas-inspector-tabs" role="group" aria-label="右侧面板">
    <button aria-pressed={panel==='properties'} onClick={()=>openPanel('properties')}><span>属性</span></button>
    {(!server?.directDraft||server.director)&&<div className="canvas-agent-tab">
      <button aria-pressed={panel==='agent'} onClick={()=>openPanel('agent')}><span>Agent 对话</span></button>
      {server?.directorHistory}
    </div>}
    <button aria-pressed={panel==='workflow'} onClick={()=>{
     openPanel('workflow')
     if(selected.length===1)server?.onSelectCanvasNode?.(selected[0])
    }}><span>Workflow</span></button>
   </nav><div className="canvas-side-body">
   {inspectorOpen&&narrowCanvas&&canvas.connectionPort&&view==='canvas'&&<div className="canvas-workflow-upgrades" ref={setWorkflowUpgradePanel}/>}
   {panel==='info'&&<div className="canvas-side-section"><h3>画布内容</h3>{boardPlans.some(p=>p.draft.board.canvasId===canvas.document?.id)&&<div className="canvas-info-row"><span><Layers3 size={16}/> 制作规划</span><span>{boardPlans.filter(p=>p.draft.board.canvasId===canvas.document?.id).length}</span></div>}<div className="canvas-info-row"><span><ImagePlus size={16}/> 图像</span><span>{objects.filter(o=>o.image).length}</span></div><div className="canvas-info-row"><span><Type size={16}/> 文本</span><span>{objects.filter(o=>o.text).length}</span></div><div className="canvas-info-row"><span><Layers3 size={16}/> 分组</span><span>{new Set(objects.map(o=>o.group).filter(x=>x!=='note')).size}</span></div></div>}
   {panel==='workflow'&&!server&&view==='canvas'&&canvas.connectionPort&&<div className="canvas-side-section" ref={setFlowList}/>}
   {panel==='workflow'&&selectedObject&&!multiSelection&&<div className="canvas-side-section canvas-workflow-binding"><h3>Workflow 节点</h3>{canvas.workflowBindingError&&<><p role="alert">{canvas.workflowBindingError}</p><Button className="ui-button canvas-wide" onClick={()=>void canvas.retryWorkflowBindings()}>重新读取节点</Button></>}{selectedBinding?<><p className="canvas-binding-status" title={selectedBinding.nodeId}>{selectedBinding.status==='valid'?'已绑定':selectedBinding.status==='node_removed'?'固定版本中节点缺失':'固定版本不可用'} · {selectedBinding.definitionName||'Workflow'} · v{selectedBinding.definitionRevision}</p>{selectedBinding.updateAvailable&&<p className="canvas-binding-status" role="status">新版本 v{selectedBinding.latestDefinitionRevision} 可用，当前绑定保持 v{selectedBinding.definitionRevision}</p>}<Button className="ui-button canvas-wide" disabled={bindingBusy||!canEdit||canvas.saveState!=='Saved'} onClick={()=>void changeWorkflowBinding()}>解除绑定</Button></>:<><label className="canvas-field">Definition<Select label="选择 Workflow Definition" value={bindingDefinitionId} onValueChange={value=>{setBindingDefinitionId(value);setBindingNodeId('')}} placeholder="选择 Definition" options={[...canvas.workflowDefinitions.map(definition=>({value:definition.id,label:`${definition.name} · v${definition.revision}`}))]}/></label>{bindingDefinitionId&&<label className="canvas-field">节点<Select label="选择 Workflow Node" value={bindingNodeId} onValueChange={setBindingNodeId} placeholder="选择节点" options={[...definitionNodes.map(node=>({value:node.id,label:`${node.id} · ${node.type}`}))]}/></label>}<Button className="ui-button primary canvas-wide" disabled={bindingBusy||!canEdit||!selectedDefinition||!definitionNodes.some(node=>node.id===bindingNodeId)||canvas.saveState!=='Saved'} onClick={()=>void changeWorkflowBinding()}>绑定节点</Button></>}</div>}
   <div className="canvas-side-section canvas-execution-section" hidden={panel!=='workflow'}>
    <Suspense fallback={<p role="status" className="server-note">正在加载 Workflow…</p>}>
     {server?.execution}
    </Suspense>
   </div>

   {panel==='properties'&&multiSelection&&<div className="canvas-side-section">
    <h3>位置</h3>
    <div className="canvas-position-caption">对齐</div>
    <div className="canvas-arrangement-controls canvas-property-alignment">
     <CanvasAlignmentControls enabled={canEdit&&editableSelectionCount>=2} onArrange={arrange}/>
     <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
       <Button aria-label="整理方式" title="整理方式"><AlignVerticalSpaceBetween size={16} aria-hidden="true"/></Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
       <DropdownMenu.Content className="canvas-file-menu" align="end" sideOffset={5} collisionPadding={12}>
        {distributionActions.map(({ action, label, Icon }) =>
         <DropdownMenu.Item key={action} disabled={!canEdit || editableSelectionCount < 3} onSelect={() => arrange(action)}>
          <Icon size={16} aria-hidden="true"/>{label}
         </DropdownMenu.Item>)}
       </DropdownMenu.Content>
      </DropdownMenu.Portal>
     </DropdownMenu.Root>
    </div>
   </div>}
   {panel==='properties'&&canEdit&&assetCandidates.length>0&&<div className="canvas-side-section">
    <Button className="ui-button canvas-wide" disabled={canvas.saveState!=='Saved'||assetSaving} onClick={event=>{
     if(!multiSelection){openSave(event.currentTarget);return}
     modalOpener.current=event.currentTarget
     setSaveType('角色');setSaveCategory('graphics');setBatchAssets(assetCandidates)
    }}>添加进资产{multiSelection&&` · ${assetCandidates.length}`}</Button>
   </div>}
   {panel==='properties'&&!multiSelection&&<>{selectedObject?<><div className="canvas-side-section object-summary">{(selectedWorkflowImage||selectedObject.image)&&<img src={selectedWorkflowImage?.src??selectedObject.image} alt=""/>}<div><strong>{selected.length>1?`已选择 ${selected.length} 个对象`:layerTitle(selectedObject)}</strong><p>{selectedWorkflowLabel??(selectedWorkflowImage?'图像 · Workflow 结果':selectedObject.materialStatus==='missing'?'素材缺失':selectedObject.materialStatus==='invalid'?'素材校验失败':selectedObject.shape?'图形':isTextLayer(selectedObject)?'画布文本':selectedObject.gameHtml?'可玩游戏原型 · 画布对象':selectedObject.result?'图像 · 画布结果':'图像 · 参考素材')}</p></div></div><div className="canvas-side-section">
    <h3>位置</h3>
    <div className="canvas-position-caption">对齐</div>
    <div className="canvas-arrangement-controls canvas-property-alignment">
     <CanvasAlignmentControls enabled={false} onArrange={arrange}/>
    </div>
    <fieldset className="canvas-position" disabled={!canEdit||lockedIds.has(selectedObject.id)}>
     {(['x','y'] as const).map(field=><label key={field} className="canvas-inline-field">
      <span>{field.toUpperCase()}</span><CanvasNumberField label={`位置 ${field.toUpperCase()}`}
       value={selectedObject[field]} onValueChange={value=>patch(selectedObject.id,{[field]:Math.round(value)})}/>
     </label>)}
    </fieldset>
    <div className="canvas-position-caption">旋转</div>
    <fieldset className="canvas-position" disabled={transformDisabled}>
      <label className="canvas-inline-field">
       <RotateCw size={14} aria-hidden="true"/>
       <CanvasRotationField key={selectedObject.id} value={-selectedRotation}
        onCommit={degrees=>transformSelection({rotation:-degrees})}/>
       <span aria-hidden="true">°</span>
      </label>
      <div className="canvas-arrangement-controls">
       <div className="canvas-alignment-group" role="group" aria-label="旋转与翻转">
        <Button title="顺时针旋转 90°" aria-label="顺时针旋转 90°"
         onClick={()=>transformSelection({turn:90})}><RotateCwSquare size={15} aria-hidden="true"/></Button>
        <Button title="左右翻转" aria-label="左右翻转" disabled={flipDisabled}
         onClick={()=>transformSelection({flip:'x'})}><FlipHorizontal2 size={15} aria-hidden="true"/></Button>
        <Button title="上下翻转" aria-label="上下翻转" disabled={flipDisabled}
         onClick={()=>transformSelection({flip:'y'})}><FlipVertical2 size={15} aria-hidden="true"/></Button>
       </div>
      </div>
    </fieldset>
    </div><div className="canvas-side-section">
    <h3>布局</h3>
    <div className="canvas-position-caption">大小</div>
    <fieldset disabled={!canEdit||lockedIds.has(selectedObject.id)} className={`canvas-position${isImageLayer(selectedObject)?' canvas-position-with-ratio':''}`}>
     {(['width','height'] as const).map(field=><label key={field} className="canvas-inline-field">
      <span>{field==='width'?'宽':'高'}</span><CanvasNumberField label={field==='width'?'宽度':'高度'}
       value={field==='height'?displayObject(selectedObject).height:selectedObject.width} precision={2} readOnly={field==='height'&&(!!selectedWorkflowImage||autoHeightText(selectedObject))} onValueChange={value=>{
        const normalized=Math.round(value*100)/100
        if(selectedObject.imageRatioLocked&&selectedObject.width>0&&selectedObject.height>0){
         const scale=Math.max(normalized/selectedObject[field],1/selectedObject.width,1/selectedObject.height)
         patch(selectedObject.id,{width:selectedObject.width*scale,height:selectedObject.height*scale})
        }else patch(selectedObject.id,{[field]:Math.max(isImageLayer(selectedObject)?1:field==='width'?90:isTextLayer(selectedObject)?30:70,normalized)})
       }}/>
     </label>)}
     {isImageLayer(selectedObject)&&<button type="button" className="canvas-paint-icon canvas-ratio-lock" aria-label="锁定宽高比例"
      title={selectedObject.imageRatioLocked?'解锁宽高比例':'锁定宽高比例'} aria-pressed={!!selectedObject.imageRatioLocked}
      onClick={()=>patch(selectedObject.id,{imageRatioLocked:!selectedObject.imageRatioLocked})}>
      {selectedObject.imageRatioLocked?<Lock size={14}/>:<Unlock size={14}/>}
     </button>}
    </fieldset>
    {!selectedWorkflowImage&&isTextLayer(selectedObject)&&<div className="canvas-text-sizing">
     <Select label="文本框尺寸" value={autoHeightText(selectedObject)?'auto-height':'fixed'}
      disabled={!canEdit||lockedIds.has(selectedObject.id)}
      options={[{value:'auto-height',label:'自动高度'},{value:'fixed',label:'固定尺寸'}]}
      onValueChange={value=>patch(selectedObject.id,value==='auto-height'?{textSizing:'auto-height'}:
       {textSizing:'fixed',height:displayObject(selectedObject).height})}/>
    </div>}</div>
    {!selectedWorkflowImage&&isTextLayer(selectedObject)&&<CanvasTypographyControls key={selectedObject.id} layer={selectedObject}
     disabled={!canEdit||lockedIds.has(selectedObject.id)} onChange={changes=>patch(selectedObject.id,changes)}/>}
    <fieldset className="canvas-side-section canvas-appearance" disabled={!canEdit||lockedIds.has(selectedObject.id)}>
     <h3>外观</h3>
     <label className="canvas-opacity">不透明度 <input aria-label="不透明度" type="range" min="10" max="100"
      value={selectedObject.opacity} onChange={event=>patch(selectedObject.id,{opacity:Number(event.target.value)})}/><span>{selectedObject.opacity}%</span></label>
     {!selectedObject.container&&!readCanvasOutputDraft(selectedObject.domainContent)&&selectedObject.shape==='rectangle'&&
      <label className="canvas-inline-field"><span>圆角</span><CanvasNumberField label="圆角半径" value={selectedObject.cornerRadius??0}
       onValueChange={cornerRadius=>patch(selectedObject.id,{cornerRadius:Math.max(0,Math.min(100,cornerRadius))})}/><span>px</span></label>}
    </fieldset>
    {!selectedWorkflowImage&&!selectedObject.container&&!readCanvasOutputDraft(selectedObject.domainContent)&&(selectedObject.shape||isTextLayer(selectedObject)||isImageLayer(selectedObject))&&(()=>{
    const layer=selectedObject
    const text=isTextLayer(layer), image=isImageLayer(layer)
    const fill=layer.shape!=='pen'&&!(text?layer.textFillRemoved:layer.fillRemoved)
    const backgroundFill=text&&!layer.fillRemoved&&layer.textBackground!==null
    const stroke=hasLayerStroke(layer,text)
    const update=(changes:Partial<CanvasObject>)=>patch(layer.id,changes)
    const disabled=!canEdit||lockedIds.has(layer.id)
    return <>
     {layer.shape!=='pen'&&<fieldset className="canvas-side-section canvas-paint-section" disabled={disabled}>
      <div className="canvas-paint-heading"><h3>填充</h3>{!fill&&
       <button type="button" className="canvas-paint-icon" aria-label="添加填充" onClick={()=>update(text?{textFillRemoved:false,textFillHidden:false}:{fillRemoved:false,fillHidden:false})}><Plus size={16}/></button>}
      </div>
      {fill&&<LayerPaintRow label="填充" color={text?layer.textFillColor??defaultTextFill(layer):layer.shapeFill??'#a6bbc0'}
       fillPicker={image?<ImageFillPicker layer={layer} disabled={disabled} onReplace={canReplace?openReplace:undefined}
        onChange={imageFillMode=>update({imageFillMode})}/>:undefined} opacity={text?layer.textFillOpacity??100:layer.shapeFillOpacity??(image?100:10)}
       hidden={text?layer.textFillHidden:layer.fillHidden} onColor={color=>update(text?{textFillColor:color}:{shapeFill:color})}
       onOpacity={opacity=>update(text?{textFillOpacity:opacity}:{shapeFillOpacity:opacity})}
       onToggle={()=>update(text?{textFillHidden:!layer.textFillHidden}:{fillHidden:!layer.fillHidden})}
       onRemove={()=>update(text?{textFillRemoved:true}:{fillRemoved:true})}/>}
     </fieldset>}
     {text&&<fieldset className="canvas-side-section canvas-paint-section" disabled={disabled}>
      <div className="canvas-paint-heading"><h3>背景</h3>{backgroundFill&&(layer.textBackground||layer.shapeFillOpacity!==undefined&&layer.shapeFillOpacity!==100)&&
       <button type="button" className="canvas-paint-icon" aria-label="恢复默认背景" title="恢复默认背景"
        onClick={()=>update({textBackground:undefined,shapeFillOpacity:100,fillHidden:false})}><Undo2 size={15}/></button>}
       {!backgroundFill&&<button type="button" className="canvas-paint-icon" aria-label="添加背景"
        onClick={()=>update({fillRemoved:false,fillHidden:false,textBackground:layer.textBackground??undefined})}><Plus size={16}/></button>}
      </div>
      {backgroundFill&&<LayerPaintRow label="背景" color={layer.textBackground??'#090a09'}
       opacity={layer.shapeFillOpacity??100} hidden={layer.fillHidden}
       onColor={textBackground=>update({textBackground})} onOpacity={shapeFillOpacity=>update({shapeFillOpacity})}
       onToggle={()=>update({fillHidden:!layer.fillHidden})} onRemove={()=>update({fillRemoved:true})}/>}
     </fieldset>}
     <fieldset className="canvas-side-section canvas-paint-section" disabled={disabled}>
      <div className="canvas-paint-heading"><h3>描边</h3>{!stroke&&
       <button type="button" className="canvas-paint-icon" aria-label="添加描边" onClick={()=>update({strokeRemoved:false,strokeHidden:false})}><Plus size={16}/></button>}
      </div>
      {stroke&&<>
       <LayerPaintRow label="描边" color={layerStrokeColor(layer,text)} opacity={layerStrokeOpacity(layer,text)}
        hidden={layer.strokeHidden} onColor={shapeStroke=>update({shapeStroke})} onOpacity={strokeOpacity=>update({strokeOpacity})}
        onToggle={()=>update({strokeHidden:!layer.strokeHidden})} onRemove={()=>update({strokeRemoved:true})}/>
       <div className="canvas-stroke-options">
        {layer.shape!=='pen'&&<label>位置<Select label="描边位置" value={layer.strokePosition??'inside'} disabled={disabled}
         options={[{value:'inside',label:'内部'},{value:'center',label:'居中'},{value:'outside',label:'外部'}]}
         onValueChange={value=>{if(value==='inside'||value==='center'||value==='outside')update({strokePosition:value})}}/></label>}
        <label>宽度<CanvasNumberField label="描边宽度" value={layer.shapeStrokeWidth??(layer.shape==='pen'?2:1)} precision={1}
         onValueChange={value=>update({shapeStrokeWidth:Math.max(0,Math.min(20,value))})}/></label>
       </div>
      </>}
     </fieldset>
    </>
   })()}<div className="canvas-side-section"><h3>排列</h3><div className="canvas-arrange"><button onClick={duplicate} title="复制" aria-label="复制对象"><Copy size={16}/></button><button onClick={()=>{const item=objectsRef.current.find(o=>o.id===selectedObject.id);if(item)commit([...objectsRef.current.filter(o=>o.id!==item.id),item])}} title="置于顶层" aria-label="置于顶层"><ArrowUp size={16}/></button><button onClick={()=>{const item=objectsRef.current.find(o=>o.id===selectedObject.id);if(item)commit([item,...objectsRef.current.filter(o=>o.id!==item.id)])}} title="置于底层" aria-label="置于底层"><ArrowDown size={16}/></button><button onClick={()=>deleteSelected()} title="删除" aria-label="删除对象"><Trash2 size={16}/></button></div>{isImageLayer(selectedObject)&&<Button className="ui-button canvas-wide" disabled={!canReplace} onClick={event=>openReplace(event.currentTarget)}><ImagePlus size={14}/>替换图片</Button>}</div><div className="canvas-side-section"><h3>图层</h3><p>{selectedWorkflowImage?'Workflow 结果':groups[selectedObject.group]} / {layerTitle(selectedObject)}</p>{!selectedWorkflowImage&&isTextLayer(selectedObject)&&<>
 <div className="canvas-note-properties">
  <label className="canvas-field">用途<Select label="便签用途" options={canvasTextPurposes.map(purpose=>({...purpose}))} value={selectedObject.textPurpose??'none'} disabled={!canEdit||lockedIds.has(selectedObject.id)} onValueChange={value=>{
   const purpose=canvasTextPurposes.find(option=>option.value===value)
   if(purpose)patch(selectedObject.id,{textPurpose:purpose.value})
  }}/></label>
  {selectedObject.textPurpose&&selectedObject.textPurpose!=='none'&&<Button size="sm" variant="outline" disabled={!selectedObject.text?.trim()} onClick={async()=>{
   const purpose=canvasTextPurposes.find(option=>option.value===selectedObject.textPurpose)
   try{
    await navigator.clipboard.writeText(`[${purpose?.label}] ${selectedObject.name}\n${selectedObject.text}`)
    setMessage('已复制，可粘贴到 Workflow 的创作指令')
   }catch{setMessage('无法复制 Workflow 上下文')}
  }}>复制为 Workflow 上下文</Button>}
 </div>
 </>}</div>{!selectedWorkflowImage&&!selectedObject.container&&!readCanvasOutputDraft(selectedObject.domainContent)&&(()=>{
   const inferred=isImageLayer(selectedObject)?resolveObjectPlayConfig(selectedObject):null
   return <div className="canvas-side-section canvas-play-properties">
    <h3>碰撞与试玩</h3>
    <label className="canvas-field">图层碰撞
     <Select label="图层碰撞" value={selectedObject.collisionMode??'solid'} disabled={!canEdit||lockedIds.has(selectedObject.id)}
      options={[{value:'solid',label:'碰撞阻挡（默认）'},{value:'background',label:'纯背景（不碰撞）'}]}
      onValueChange={value=>{if(value==='solid'||value==='background')patch(selectedObject.id,{collisionMode:value})}}/>
    </label>
    {inferred&&<>
     <label className="canvas-field">试玩视角
      <Select label="试玩视角" value={inferred.perspective} disabled={!canEdit||lockedIds.has(selectedObject.id)}
       options={[{value:'side',label:`横版侧视${inferred.perspectiveSource==='manual'?'':'（自动识别）'}`},{value:'topdown',label:`俯视角 45°${inferred.perspectiveSource==='manual'?'':'（自动识别）'}`}]}
       onValueChange={value=>{if(value==='side'||value==='topdown')changeSequencePerspective(selectedObject,value)}}/>
     </label>
     <div className="canvas-play-facing-row">
      <span>默认朝向：{(selectedObject.playFacing??inferred.facing)==='left'?'朝左':'朝右'}</span>
      <Button size="sm" variant="outline" disabled={!canEdit||lockedIds.has(selectedObject.id)}
       onClick={()=>patch(selectedObject.id,{playFacing:(selectedObject.playFacing??inferred.facing)==='left'?'right':'left'})}>
       <FlipHorizontal2 size={13}/> 朝向翻转
      </Button>
     </div>
     <div className="canvas-play-inspector-actions">
      <Button size="sm" className="ui-button primary" onClick={()=>startInPlacePlay(selectedObject)}><Play size={13}/> 画布试玩</Button>
      <Button size="sm" variant="outline" disabled={canvasMode==='playable'} onClick={event=>setSequenceModalState({objectId:selectedObject.id,opener:event.currentTarget as HTMLElement})}><Film size={13}/> 序列帧</Button>
     </div>
    </>}
   </div>
  })()}{selectedObject.material&&<div className="canvas-side-section"><Button className="ui-button primary canvas-wide" onClick={event=>openSave(event.currentTarget as HTMLElement)}><Save size={15}/>保存为资产</Button><button className="canvas-secondary-link" onClick={()=>{setView('compare');setPanel('compare');if(window.innerWidth<=800){setInspectorOpen(false);setLayersOpen(false)}else openPanel('compare')}}>查看版本探索 <ArrowRight size={14}/></button></div>}</>:<p className="canvas-side-empty">选择画布对象以查看属性</p>}</>}
   {panel==='generate'&&<><div className="canvas-side-section"><h3>创作指令</h3><p className="canvas-instruction">{prompt||'输入创作指令以运行演示任务。'}</p><h3>参考素材</h3>{referenced.length?referenced.map(o=><p key={o.id}>{o.name} · 来自画布</p>):<p>未引用画布对象</p>}</div><div className="canvas-side-section canvas-form"><h3>生成设置</h3><label>生成类型<Select label="画布生成类型" value={generationType} onValueChange={setGenerationType} options={['角色概念','场景概念','道具概念'].map(value=>({value,label:value}))}/></label><label>模型<Select label="画布模型" defaultValue="演示模型" options={[{value:'演示模型',label:'演示模型'}]}/></label><label>画幅<Select label="画幅" value={frame} onValueChange={setFrame} options={['1024 × 1024','1024 × 768','768 × 1024'].map(value=>({value,label:value}))}/></label></div><div className="canvas-side-section"><h3>任务状态</h3><p>{progress!==null?<span className="generation-status-inline"><GenerationSpinner size={14}/>{`生成中 · ${progress}%`}</span>:'就绪'}</p>{progress!==null&&<div className="canvas-progress"><span style={{width:`${progress}%`}}/></div>}<p>任务由 Mock Agent 执行，输出关联到正式资产。</p>{progress===null&&selectedObject?.result&&<Button className="ui-button primary canvas-wide" onClick={event=>openSave(event.currentTarget as HTMLElement)}>保存为资产</Button>}</div></>}
   {panel==='compare'&&<><div className="canvas-side-section"><div className="canvas-compare-images">{resultObjects.slice(0,2).map((o,i)=><button key={o.id} onClick={()=>setSelected([o.id])}><small>V0{i+1} {o.name}</small>{o.image&&<img src={o.image} alt=""/>}</button>)}</div><h3>当前选择</h3><p>{selectedObject?.name||'请选择画布结果'}</p>{selectedObject?.result&&<><p>来源：{selectedObject.source||'画布结果'}</p><Button className="ui-button primary canvas-wide" onClick={event=>openSave(event.currentTarget as HTMLElement)}>保存为资产</Button></>}</div></>}
   {panel==='agent'&&server&&<div className="canvas-server-director">{server.director}</div>}
   {panel==='agent'&&!server&&<div className="canvas-game-chat">
    <div className="canvas-game-messages" ref={localMessagesRef} role="log" aria-label="Game Director 对话" tabIndex={0}>
     {gameConversation.length?gameConversation.map((message,index)=><div key={index} className={`canvas-game-message ${message.role} ${message.state||''}`}>
      <span>{message.role==='user'?'你':'Game Director'}</span><p>{message.state==='pending'?<span className="generation-status-inline"><GenerationSpinner size={14}/>{message.text}</span>:message.text}</p>
     </div>):<p className="canvas-agent-empty">{selectedObject?.gameHtml?'想怎么修改这个游戏？':'想做一个什么样的游戏？'}</p>}
    </div>
    <details className="canvas-agent-local-tools"><summary>画布对象任务</summary><div className="canvas-side-section"><h3>交给 Game Director</h3><p>{selectedObject?`当前对象：${selectedObject.name}`:'先选择一个画布对象'}</p><Button className="ui-button primary canvas-wide" disabled={!selectedObject||!agentPrompt.trim()||agentSubmitting||canvas.saveState!=='Saved'||selectedObject.id.startsWith('draft:')} onClick={async()=>{if(!selectedObject||agentSubmitting)return;setAgentSubmitting(true);try{const result=await canvas.submitAgentTask({objectId:selectedObject.id,intent:agentPrompt});if(result.ok){setAgentTaskResult(result);const label=result.status==='succeeded'?'已完成':result.status==='failed'?'失败':result.status==='running'?'执行中':'已创建';setMessage(`正式任务${label} · ${result.runId}`)}else setMessage(result.message)}catch{setMessage('任务提交异常，原画布内容已保留。')}finally{setAgentSubmitting(false)}}}>{agentSubmitting?'执行中…':'创建关联任务'}</Button>{canvas.agentTasks.filter(item=>item.task.source.canvasObjectId===selectedObject?.id).map(item=><p key={item.task.id}>正式任务 {item.task.id} · {item.run?.status||'已创建'} · 来源对象 {item.task.source.canvasObjectId}</p>)}{agentTaskResult&&agentTaskResult.sourceObjectId===selectedObject?.id&&<p role="status">正式任务 {agentTaskResult.taskId} · {agentTaskResult.status==='succeeded'?'已完成':agentTaskResult.status} · 来源对象 {agentTaskResult.sourceObjectId}{agentTaskResult.assetId?` · 资产 ${agentTaskResult.assetId}`:''}</p>}<p>结果是所选对象的本地副本，可撤销画布操作。</p></div><div className="canvas-side-section"><label className="canvas-field">你的指令<textarea value={agentPrompt} onChange={e=>{setAgentPrompt(e.target.value);setAgentPreview(false)}} rows={4}/></label><h3>引用的画布上下文</h3><p>{selected.length?`已选择 ${selected.length} 个对象`:`角色概念 · ${agentIds.length} 项`}</p></div><div className="canvas-side-section"><h3>执行步骤</h3><p><Check size={14}/> 读取画布对象</p><p><Check size={14}/> 分析对象与空间关系</p><p><span className="agent-step">3</span> 预览排列建议</p></div><div className="canvas-side-section"><h3>操作预览</h3><p>{agentPreview?`将排列 ${agentIds.length} 个画布对象。`:'演示操作将排列选中对象；先预览，再决定是否应用。'}</p>{agentPreview?<div className="button-row"><Button className="ui-button" onClick={()=>setAgentPreview(false)}>取消</Button><Button className="ui-button primary" onClick={applyAgent}>确认应用</Button></div>:<Button className="ui-button primary canvas-wide" disabled={!agentPrompt.trim()||!agentIds.length} onClick={()=>setAgentPreview(true)}>预览排列建议</Button>}<p>演示仅支持排列对象；应用后可撤销</p></div></details>
    <AgentComposer label="描述或修改游戏" value={gamePrompt} onChange={setGamePrompt} onSend={()=>void generateGame()}
      disabled={!gamePrompt.trim()||gameGenerating||canvas.saveState!=='Saved'} generating={gameGenerating} sendLabel={gameGenerating?'生成中…':'发送'}/>
   </div>}
   {saved&&<div className="canvas-saved-callout"><Check size={15}/> 已保存为正式资产</div>}
  </div><CanvasPanelResizeHandle side="right" width={rightPanelWidth} onResize={setRightPanelWidth}/></aside></ContextMenu.Trigger>
  <ContextMenu.Portal><ContextMenu.Content className="canvas-context-menu" aria-label="右侧栏操作" collisionPadding={10}>
   {panel==='properties'&&selectedBounds&&<ContextMenu.Item onSelect={zoomSelection}>缩放到选区</ContextMenu.Item>}
   {panel==='agent'&&sidebarMessage&&<ContextMenu.Item onSelect={()=>void navigator.clipboard.writeText(sidebarMessage).catch(()=>setMessage('复制消息失败'))}>复制消息</ContextMenu.Item>}
   {panel!=='properties'&&<ContextMenu.Item onSelect={()=>openPanel('properties')}>打开属性</ContextMenu.Item>}
   {!server?.directDraft&&panel!=='agent'&&<ContextMenu.Item onSelect={()=>openPanel('agent')}>打开 Agent 对话</ContextMenu.Item>}
   <ContextMenu.Item onSelect={()=>{setInspectorOpen(false);server?.onDirectorToggle?.(false)}}>关闭右侧栏</ContextMenu.Item>
  </ContextMenu.Content></ContextMenu.Portal>
  </ContextMenu.Root></div>
  <div className="pp-status-host" ref={setBatchStatusHost}/>
  <AlertModalDialog open={!!confirmPlanDelete} onOpenChange={open=>{if(!open)setConfirmPlanDelete(null)}} size="sm" contentClassName="modal canvas-resource-delete-dialog" onCloseAutoFocus={event=>{event.preventDefault();boardRef.current?.focus()}}>
    <ModalHeader title="删除所选对象？" description={confirmPlanDelete?.description}/>
    <ModalFooter>
      <AlertDialog.Cancel asChild><Button variant="outline">取消</Button></AlertDialog.Cancel>
      <AlertDialog.Action asChild><Button variant="destructive" onClick={()=>confirmPlanDelete?.run()}>删除</Button></AlertDialog.Action>
    </ModalFooter>
  </AlertModalDialog>
  <AlertModalDialog open={resourceDelete?.projectId===project.id} onOpenChange={open=>{if(!open&&!deleteRequest.current)setResourceDelete(null)}} size="sm" busy={deletingResources} contentClassName="modal canvas-resource-delete-dialog" onCloseAutoFocus={event=>{event.preventDefault();(resourceDelete?.fromImage?boardRef.current:document.querySelector<HTMLInputElement>('#canvas-resources input')??boardRef.current)?.focus()}} onEscapeKeyDown={event=>{if(deleteRequest.current)event.preventDefault()}}>
    <ModalHeader title={resourceDelete?.fromImage?'移除资产？':'删除资源？'} description={<>{resourceDelete?.items.length===1?`「${resourceDelete.items[0]?.assetName}」`:`${resourceDelete?.items.length??0} 个资源`}将移入项目垃圾箱。画布中已使用的内容会保留。</>}/>
    <ModalFooter error={resourceDeleteError} className="modal-actions">
      <AlertDialog.Cancel asChild><Button variant="outline" className="ui-button" disabled={deletingResources}>取消</Button></AlertDialog.Cancel>
      <AlertDialog.Action asChild><Button variant="destructive" className="canvas-resource-delete-confirm" disabled={deletingResources} onClick={event=>{event.preventDefault();void confirmResourceDelete()}}><Trash2 size={15}/>{deletingResources?'正在处理…':resourceDelete?.fromImage?'移除资产':'删除资源'}</Button></AlertDialog.Action>
    </ModalFooter>
  </AlertModalDialog>
  <ModalDialog open={replaceImageOpen} onOpenChange={open=>{if(!open&&!imageUploading)setReplaceImageOpen(false)}} size="md" busy={imageUploading} contentClassName="modal canvas-radix-dialog" onCloseAutoFocus={closeCanvasDialog}>
    <ModalHeader title="替换图片" className="modal-head" closeLabel="关闭"/>
    <ModalBody className="form-stack">
      {(!server||server.directDraft)&&<label>上传本地图片<input aria-label="上传本地图片" type="file" accept={importImageTypes} disabled={!canImportImages} onChange={uploadReplacement}/></label>}
      {replaceOptions.length>0&&<>
        <label>项目图片<Select label="选择替换图片" value={imageChoice} onValueChange={setImageChoice} options={replaceOptions.map(item=>({value:item.assetId,label:item.assetName}))}/></label>
        <Button className="ui-button primary" disabled={!imageChoice||imageUploading||!canReplace} onClick={()=>void replaceFromResource()}>替换</Button>
      </>}
      {server&&serverResources?.nextCursor&&<Button variant="outline" disabled={serverResources.loadingMore} onClick={serverResources.loadMore}>加载更多资源</Button>}
      {server&&serverResources?.error&&<p role="alert">{serverResources.error}</p>}
      {server&&!replaceOptions.length&&!serverResources?.nextCursor&&!serverResources?.error&&<p role="status">{!serverResources?'正在读取项目资产…':'项目中暂无可替换的图片。'}</p>}
      {imageUploading&&<p role="status">正在保存图片并关联画布…</p>}
      {imageUploadError&&<p role="alert">{imageUploadError}</p>}
      {canvas.recoveryWarning&&<div role="alert"><p>{canvas.recoveryWarning}</p><Button className="ui-button" onClick={()=>{setReplaceImageOpen(false);canvas.recovery.retry()}}>恢复导入</Button></div>}
    </ModalBody>
  </ModalDialog>
  <ModalDialog open={batchAssets.length>0} onOpenChange={open=>{if(!open&&!assetSaving)setBatchAssets([])}} size="md" busy={assetSaving} contentClassName="modal canvas-radix-dialog" onCloseAutoFocus={closeCanvasDialog}>
    <ModalHeader title={<>添加 {batchAssets.length} 张图片进资产</>} className="modal-head"/>
    <ModalBody className="form-stack">
      <ul className="canvas-batch-assets-list">{batchAssets.map(object=><li key={object.id}>{object.name}</li>)}</ul>
      <label>资产分类<Select label="批量资产分类" value={saveCategory} disabled={assetSaving} onValueChange={setSaveCategory} options={assetCategoryOptions}/></label>
      <label>资产类型<Select label="批量资产类型" value={saveType} disabled={assetSaving} onValueChange={setSaveType} options={['角色','场景','道具','材质'].map(value=>({value,label:value}))}/></label>
    </ModalBody>
    <ModalFooter className="modal-actions">
      <Button className="ui-button" disabled={assetSaving} onClick={()=>setBatchAssets([])}>取消</Button>
      <Button className="ui-button primary" disabled={assetSaving} onClick={()=>void saveBatchAssets()}>{assetSaving?'正在添加…':'确认添加'}</Button>
    </ModalFooter>
  </ModalDialog>
  {selectedObject&&<ModalDialog open={saveOpen} onOpenChange={open=>{if(!open&&!assetSaving)setSaveOpen(false)}} size="md" busy={assetSaving} contentClassName="modal canvas-radix-dialog canvas-save-modal" onCloseAutoFocus={closeCanvasDialog}>
    <ModalHeader title="保存为资产" description="将画布图层保存到项目资产库" className="modal-head" closeLabel="关闭"/>
    <ModalBody className="canvas-save-content">
      <div className="canvas-save-preview">{selectedObject.image&&<img src={selectedObject.image} alt=""/>}<strong>{selectedObject.name}</strong>{isTextLayer(selectedObject)&&<p className="canvas-save-text-preview">{selectedObject.text}</p>}</div><div className="form-stack">{!isTextLayer(selectedObject)&&<label>保存方式<Select label="保存方式" value={saveTarget} onValueChange={value=>{setSaveTarget(value);const existing=canvas.materials.find(a=>a.assetId===value);if(existing){setSaveName(existing.assetName)}else setSaveName(selectedObject.name)}} options={[{value:'new',label:'创建新资产'},...canvas.materials.map(a=>({value:a.assetId,label:`添加版本 · ${a.assetName}`}))]}/></label>}<label>资产名称<input value={saveName} onChange={e=>setSaveName(e.target.value)} readOnly={saveTarget!=='new'}/></label>{saveTarget==='new'&&<label>资产分类<Select label="保存资产分类" value={saveCategory} disabled={assetSaving} onValueChange={setSaveCategory} options={assetCategoryOptions}/></label>}{!isTextLayer(selectedObject)&&<label>资产类型<Select label="保存资产类型" value={saveType} onValueChange={setSaveType} disabled={saveTarget!=='new'} options={['角色','场景','道具','材质'].map(value=>({value,label:value}))}/></label>}<label>所属项目<input value={project.name} readOnly/></label><p className="muted">{saveTarget==='new'?'新资产 · V01':'新版本'} · 来源：{selectedObject.name}</p></div>
    </ModalBody>
    <ModalFooter className="modal-actions">
      <Button className="ui-button" disabled={assetSaving} onClick={()=>setSaveOpen(false)}>取消</Button><Button className="ui-button primary" disabled={!saveName.trim()||assetSaving} onClick={()=>void save()}>保存资产</Button>
    </ModalFooter>
  </ModalDialog>}
  {selectedObject&&<CanvasApplyWorkflowModal
   open={applyWorkflowOpen}
   onOpenChange={open=>{if(!applyingWorkflow){setApplyWorkflowOpen(open);if(!open)setApplyWorkflowError('')}}}
   selectedObject={selectedObject}
   definitions={canvas.workflowDefinitions}
   styleAnchor={server?.visualAnchors?.styleAnchor??null}
   characterAnchors={server?.visualAnchors?.characterAnchors??[]}
   busy={applyingWorkflow}
   error={applyWorkflowError}
   onGoToTemplates={()=>onNavigate('workflow')}
   onCloseAutoFocus={closeCanvasDialog}
   onApply={async(analysis,anchors)=>{
    if(!server?.onApplyWorkflow||applyingWorkflow)return
    setApplyingWorkflow(true)
    setApplyWorkflowError('')
    try{
     const outputObjectId=await server.onApplyWorkflow(selectedObject,analysis,anchors)
     setApplyWorkflowOpen(false)
     if(outputObjectId)selectFlow([outputObjectId],'layer')
     setMessage('已启动 Workflow，完成后结果将直接落回当前画布 Output 卡片。')
    }catch(cause){
     setApplyWorkflowError(cause instanceof Error?cause.message:'套用 Workflow 失败，请重试。')
    }finally{
     setApplyingWorkflow(false)
    }
   }}/>}
  {activeCharacterPreview&&<Suspense fallback={<div className="character-preview-loading" role="status">正在加载八方向预览…</div>}><CharacterMultiviewPreview key={activeCharacterPreview.id} frames={activeCharacterPreview.frames} payload={activeCharacterPreview.payload} projectId={project.id}
   onRegenerateDirection={server?.onRegenerateCharacterDirection?async(direction,notes)=>{
    const payload=activeCharacterPreview.payload
    if(!selectedCanvasId||(!payload.source_canvas_object_id&&(!payload.source_asset_id||!payload.source_asset_version_id))||!payload.output_asset_id||!payload.output_version_id)throw Error('当前方向图集缺少源版本或输出版本引用，无法创建修复候选。')
    await server.onRegenerateCharacterDirection!({canvasId:selectedCanvasId,groupId:activeCharacterPreview.id,sourceAssetId:payload.source_asset_id??undefined,sourceAssetVersionId:payload.source_asset_version_id??undefined,sourceCanvasObjectId:payload.source_canvas_object_id,
     outputAssetId:payload.output_asset_id,baseVersionId:payload.output_version_id,direction,notes})
   }:undefined}
   onAdoptDirection={server?.onAdoptCharacterDirection?async(direction,versionId)=>{
    if(!selectedCanvasId||!activeCharacterPreview.payload.output_asset_id)throw Error('当前画布角色资产引用已失效。')
    await server.onAdoptCharacterDirection!({canvasId:selectedCanvasId,groupId:activeCharacterPreview.id,outputAssetId:activeCharacterPreview.payload.output_asset_id,direction,versionId})
   }:undefined}
   onClose={()=>setCharacterPreviewGroupId(null)}/></Suspense>}
  {(()=>{
   const modalTarget=sequenceModalState&&canvasMode==='orchestration'?objects.find(o=>o.id===sequenceModalState.objectId):null
   if(!modalTarget)return null
   const inferred=resolveObjectPlayConfig(modalTarget)
   const modalJob=sequenceServer?sequenceJobsFor(modalTarget.id).find(job=>job.perspective===inferred.perspective):undefined
   return <SequenceFrameModal
    open
    onOpenChange={open=>{if(!open)setSequenceModalState(null)}}
    opener={sequenceModalState?.opener}
    projectId={project.id}
    objectId={modalTarget.id}
    objectName={modalTarget.name}
    anchorId={modalTarget.material?.id??modalTarget.id}
    referenceMaterialId={modalTarget.material?.id}
    fallbackImageUrl={modalTarget.image}
    perspective={inferred.perspective}
    mirrored={inferred.mirrored}
    pixelArt={pixelArt}
    facing={inferred.facing}
    sequenceFrames={modalTarget.sequenceFrames?.perspective===inferred.perspective?modalTarget.sequenceFrames:undefined}
    canEdit={canEdit&&!lockedIds.has(modalTarget.id)}
    onChangePerspective={perspective=>changeSequencePerspective(modalTarget,perspective)}
    onChangeFacing={playFacing=>patch(modalTarget.id,{playFacing})}
    onSaveSequenceFrames={sequenceFrames=>patch(modalTarget.id,{sequenceFrames})}
    onNotify={msg=>setMessage(msg)}
    job={modalJob}
    onGenerate={sequenceServer?only=>startSequenceJob(modalTarget,{perspective:inferred.perspective,facing:inferred.facing},only):undefined}
    onResume={modalJob?()=>resumeSequenceJobRequest(modalJob.id):undefined}
   />
  })()}
 </div>
}
