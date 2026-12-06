import {formatWorkflowFileSize} from '@/presentation/workflow-file-size'
import {useUndoToast} from '@/components/ui/undo-toast'
import {createUploadController,type UploadOptions,type UploadPhase} from './upload-controller'
import {createResourcePagination} from './resource-pagination'
import {directorCanvasImages,uploadDirectorReference} from './director-reference-images'
import {assetSkills, isCharacterDirection, skillLabels, type AssetSkill} from '@/agent/direct-asset-skill'
import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '@/components/ui/modal'
import { ArtifactReader } from '@/components/artifact/ArtifactReader'
import type { CanvasAgentSelection, CanvasAssetSkillSource, DirectorCanvasActions } from '@/components/canvas/CanvasWorkspace'
import type { ReviewPlanDetail, ReviewValidation } from '@/agent/plan-review-contract'
import {EmptyState} from '@/components/ui/empty-state'
import { imagePromotionFailure } from './image-promotion-feedback'
import {emptyDirectCanvas} from './direct-canvas-model'
import {planWorkflowRemoval,readWorkflowBinding} from "@/infrastructure/repository/workflow-binding"

import { restoreDialogFocus } from '@/components/ui/dialog-focus'
import { DangerConfirmation, type DangerAction } from '@/components/ui/danger-confirmation'
import { canvasObjectInput, canvasObjectView, type CanvasObjectView } from '@/presentation/canvas-mapper'
import { workflowOutputKind } from './workflow-output-kind'
import { declaredWorkflowOutputs, workflowOutputStatus } from '@/presentation/workflow-outputs'
import { getMaterialDisplayUrl, invalidateMaterialPreview, setMaterialPreviewAccessScope } from '@/app/service-access/material-preview'
import { invalidateCanvasResourceCache } from '@/app/service-access/canvas-resources'
import { AgentOptionButton } from '@/components/canvas/AgentOptionButton'
import { AgentComposer, type AgentTaskOptions, type ReferencedObject } from '@/components/canvas/AgentComposer'
import { Dialog, DropdownMenu } from 'radix-ui'
import { MaterialThumbnail } from './MaterialThumbnail'
import { displayedWorkflowNodeStatus,runStatusLabels,type RunDetail } from '@/services/workflow/canvas-execution'
import { workflowStepErrors } from './workflow-errors'
import { DirectorHistory, DirectorSessionBar, DirectorThread, submitDirector, submissionText, readDirectorSubmission, resumeDirectorTarget, clearDirectorTarget, clearDirectorSubmission, type DirectorTarget } from './Director'
import { CreationHome, GlobalAssetLibrary, NewProjectDialog, ProjectCover, ProjectPicker, useLibraryAssets, useRecentAssets, type LibraryAsset, type WorkspaceEntry, type WorkspaceProject } from './CreationHome'
import { readTextPromotionIntent, submitTextPromotion, textPromotionStorageKey, writeTextPromotionIntent, type PromotedAsset } from './promotion-intent'
import type { TextExportRecord } from './TextExportPanel'
import { requestCanvasTextImage, useServerCanvasController } from './useServerCanvasController'
import { useProjectWorkflowNodes } from './useProjectWorkflowNodes'
import { createCanvasOutput, executeCanvasOutput, listCanvasOutputs, type CanvasOutputType } from '@/services/workflow/canvas-output'
import { applyCanvasInputToWorkflowNodes, buildCanvasInputReferences, resolveCanvasObjectImageAsset, type WorkflowApplyAnalysis, type WorkflowVisualAnchorSelection } from '@/components/canvas/canvas-workflow-apply'
import { VisualAnchorActionModals, VisualAnchorsPopover, useProjectVisualAnchors, type ProjectVisualAnchorsController } from '@/components/canvas/VisualAnchorUI'
import type { ConnectionCanvas } from '@/services/workflow/canvas-connections'
import type { CanvasDocument } from '@/infrastructure/repository/domain'
import { lazy, useCallback, useEffect, useMemo, useRef, useState, Suspense, type ComponentProps, type ReactNode, type RefObject } from 'react'
import { ArrowDownToLine, Copy, Minus, Play, ArrowLeft, Box, Boxes, Cloud, Download, Ellipsis, Eye, File, FolderKanban, LayoutGrid, Layers3, Link2, List, LogOut, Palette, Plus, PenLine, Menu, Unlink, UserPlus, X, Sparkles, Trash2, Upload, Workflow } from 'lucide-react'
import { apiClient, ApiClientError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { WorkspaceLoading } from '@/components/ui/workspace-loading'
import { InlineName } from '@/components/ui/inline-name'
import { Select } from '@/components/ui/select'
import { classifyProjectAsset, projectAssetCategories, type ProjectAssetCategory } from '@/presentation/project-asset-categories'
import './server-mode.css'
import './project-modules.css'
import './storage.css'
import './task-plan-review.css'

function loadOnce<T>(load:()=>Promise<T>){
  let pending:Promise<T>|undefined
  return ()=>pending??=load()
}

const Community=lazy(()=>import('@/community/Community'))
const MembershipWorkspace=lazy(()=>import('@/membership/MembershipWorkspace'))
const TaskPlanReview=lazy(()=>import('./TaskPlanReview').then(module=>({default:module.TaskPlanReview})))
const AgentTraceViewer=lazy(()=>import('./AgentTraceViewer').then(module=>({default:module.AgentTraceViewer})))
const TraceEntry=lazy(()=>import('./AgentTraceViewer').then(module=>({default:module.TraceEntry})))
const loadDirectCanvas=loadOnce(()=>import('./DirectCanvas'))
const DirectCanvas=lazy(()=>loadDirectCanvas().then(module=>({default:module.DirectCanvas})))
const CanvasWorkflowAuthoring=lazy(()=>import('./CanvasWorkflowAuthoring').then(module=>({default:module.CanvasWorkflowAuthoring})))
const loadCanvasWorkflowEditor=loadOnce(()=>import('./CanvasWorkflowEditorButton'))
const CanvasWorkflowEditorButton=lazy(()=>loadCanvasWorkflowEditor().then(module=>({default:module.CanvasWorkflowEditorButton})))
const CanvasOutputCardDialog=lazy(()=>import('./CanvasOutputCardDialog').then(module=>({default:module.CanvasOutputCardDialog})))
const OutputPreview=lazy(()=>import('./WorkflowOutputCards').then(module=>({default:module.OutputPreview})))
const WorkflowOutputCards=lazy(()=>import('./WorkflowOutputCards').then(module=>({default:module.WorkflowOutputCards})))
const WorkflowOutputNode=lazy(()=>import('./WorkflowOutputNode').then(module=>({default:module.WorkflowOutputNode})))
const ProjectGameOverview=lazy(()=>import('./ProjectGameOverview').then(module=>({default:module.ProjectGameOverview})))
const loadWorkflowManagement=loadOnce(()=>import('./WorkflowManagement'))
const WorkflowManagement=lazy(()=>loadWorkflowManagement().then(module=>({default:module.WorkflowManagement})))
const CloudExportWorkspace=lazy(()=>import('./CloudExportWorkspace').then(module=>({default:module.CloudExportWorkspace})))
const TextExportPanel=lazy(()=>import('./TextExportPanel').then(module=>({default:module.TextExportPanel})))
const loadCanvasWorkspace=loadOnce(()=>import('@/components/canvas/CanvasWorkspace'))
const loadCanvasExecution=loadOnce(()=>import('@/components/canvas/CanvasExecutionPanel'))
const CanvasWorkspaceView=lazy(()=>loadCanvasWorkspace().then(module=>({default:module.CanvasWorkspaceView})))
const CanvasExecutionPanel=lazy(()=>loadCanvasExecution().then(module=>({default:module.CanvasExecutionPanel})))

function ModuleLoading({label}:{label:string}){
  return <div className="server-empty" role="status" aria-live="polite">{label}</div>
}

// The selected route has committed inside its Suspense boundary.
function StartupRouteReady({onReady}:{onReady:()=>void}){
  useEffect(onReady,[onReady])
  return null
}

type User = { id: string; email: string; displayName: string }
type Project = WorkspaceProject
type AssetTarget={projectId:string;id:string;versionId?:string}

function promotedAssetLocation():AssetTarget|null{
  const params=new URLSearchParams(location.search)
  const projectId=params.get('assetProject'),id=params.get('asset'),versionId=params.get('assetVersion')
  return projectId&&id&&versionId?{projectId,id,versionId}:null
}

function setPromotedAssetLocation(target:AssetTarget|null){
  const url=new URL(location.href)
  const params=url.searchParams
  if(target?.versionId){
    params.set('assetProject',target.projectId)
    params.set('asset',target.id)
    params.set('assetVersion',target.versionId)
  }else{
    if(!params.has('assetProject')&&!params.has('asset')&&!params.has('assetVersion'))return
    for(const key of ['assetProject','asset','assetVersion'])params.delete(key)
  }
  history.replaceState(history.state,'',url)
}

type AssetRecord={id:string;name:string;type?:string;revision:number;currentVersionId?:string;description?:string;tags?:string[];deletedAt?:string|null}
type AssetVersionRecord={id:string;versionNumber:number;material?:{id:string;mediaType?:string;mock?:boolean}}
type ServerMaterial={projectId:string;materialId:string;uri:string;originalFileName:string;mediaType:string;sizeBytes:number;sha256:string;storageState:string;createdAt:string;content?:string}
type UploadSession={id:string;original_file_name:string;declared_media_type:string;declared_size_bytes:string;status:string;expires_at:string}
type Tab = 'trace'|'agent'|'projects'|'community'|'home'|'library'|'overview'|'canvas'|'assets'|'workflows'|'output'|'reviews'|'exports'|'members'
const workspaceViews: readonly Tab[]=['home','projects','library','community','overview','canvas','assets','workflows','output','exports','members','reviews','agent','trace']
type WorkspaceLocation={tab:Tab;projectId:string;canvasId?:string;workflowId?:string;draftId?:string}
function readWorkspaceLocation():WorkspaceLocation|null{
  const params=new URLSearchParams(location.search)
  const tab=workspaceViews.find(view=>view===params.get('view'))
  return tab?{tab,projectId:params.get('project')??'',canvasId:params.get('canvas')??undefined,
    workflowId:params.get('workflow')??undefined,draftId:params.get('draft')??undefined}:null
}
function writeWorkspaceLocation(route:WorkspaceLocation,replace=false){
  const url=new URL(location.href)
  if(url.hash.startsWith('#material-'))url.hash=''
  for(const key of ['view','project','canvas','workflow','draft','assetProject','asset','assetVersion','traceRun','traceTask'])url.searchParams.delete(key)
  url.searchParams.set('view',route.tab)
  if(route.projectId)url.searchParams.set('project',route.projectId)
  if(route.canvasId)url.searchParams.set('canvas',route.canvasId)
  if(route.workflowId)url.searchParams.set('workflow',route.workflowId)
  if(route.draftId)url.searchParams.set('draft',route.draftId)
  if(url.href!==location.href)history[replace?'replaceState':'pushState'](history.state,'',url)
}
const tabs: {id:Tab;label:string;icon:typeof Boxes}[] = [
  {id:'overview',label:'项目管理',icon:FolderKanban},{id:'canvas',label:'画布',icon:Boxes},{id:'assets',label:'资产',icon:Boxes},
  {id:'workflows',label:'Workflow',icon:Workflow},{id:'output',label:'Output',icon:Box},{id:'exports',label:'导出',icon:Cloud},
]
const formatRunElapsed = (run:Record<string,unknown>) => {
  const start=Date.parse(String(run.startedAt??''))
  if(!Number.isFinite(start))return null
  const end=Date.parse(String(run.completedAt??'')),seconds=Math.floor(Math.max(0,(Number.isFinite(end)?end:Date.now())-start)/1000)
  if(seconds===0)return '不足 1 秒'
  if(seconds<60)return `${seconds} 秒`
  const minutes=Math.floor(seconds/60),remainder=seconds%60
  if(minutes<60)return `${minutes} 分 ${remainder} 秒`
  const hours=Math.floor(minutes/60),remainingMinutes=minutes%60
  if(hours<24)return `${hours} 小时 ${remainingMinutes} 分`
  return `${Math.floor(hours/24)} 天 ${hours%24} 小时`
}

type PromotionState =
  | {status:'submitting'}
  | {status:'succeeded';assetId:string}
  | {status:'failed';message:string}
  | {status:'confirming';checking:boolean}
const promotionFailureMessages:Record<string,string>={
  OUTPUT_UNAVAILABLE:'源媒体不可用或完整性验证失败。',
  MEDIA_PROMOTION_UNAVAILABLE:'媒体存储或配额尚未就绪。',
  MEDIA_QUOTA_EXCEEDED:'项目或工作流媒体配额已用尽。',
  NOT_FOUND:'输出不可用，或当前账号没有保存权限。',
  IDEMPOTENCY_CONFLICT:'此输出已用其他参数保存，请刷新页面查看。',
}

type OutputRow = {outputId:string;portId?:string;itemIndex?:number;dataType:string;mediaType?:string;simulation:boolean;promotedAssetId?:string|null}

type OutputPage = {items:{nodeRunId:string;attempt?:number;slots?:OutputRow[]}[];nextCursor:string|null}
const selectableOutput=(row:OutputRow)=>row.dataType==='text@1'||
  row.dataType==='material.image@1'&&(row.mediaType==='image/png'||row.mediaType==='image/jpeg')

function workflowOutputsPath(path:string,executionId:string,cursor:string|null){
  const query=cursor? `?cursor=${encodeURIComponent(cursor)}` : ''
  return `${path}/workflows/executions/${encodeURIComponent(executionId)}/outputs${query}` as `/api/v1/${string}`
}

function outputPromotionPath(path:string,executionId:string,outputId:string){
  return `${path}/workflows/executions/${encodeURIComponent(executionId)}/outputs/${encodeURIComponent(outputId)}/promote` as `/api/v1/${string}`
}

// Opt in only when launching the C02-04B integration browser against the SSH tunnel.
const integrationTimeout=import.meta.env.DEV&&import.meta.env.VITE_C02_04B_INTEGRATION==='true'?{timeoutMs:60_000}:undefined

type WorkflowOutputRef={executionId:string;outputId:string}

function WorkflowOutputRows({projectId,executionId,run,path,userId,onPromote,onCardAdded}:{
  run:RunDetail
  projectId:string;onCardAdded?:(id:string)=>void
  executionId:string;path:string;userId:string
  onPromote:(executionId:string,outputId:string,name:string)=>Promise<void>
}){
  const [cardSelection,setCardSelection]=useState<{items:WorkflowOutputRef[];opener:HTMLButtonElement}|null>(null)
  const [selected,setSelected]=useState(new Set<string>())
  const [rows,setRows]=useState<(OutputRow&{nodeRunId:string;attempt?:number})[]>([])
  const [page,setPage]=useState({cursor:null as string|null,loading:true,error:''})
  const request=useRef<AbortController|null>(null)
  const seenCursors=useRef(new Set<string>())
  const loadPage=useCallback(async(cursor:string|null)=>{
    if(request.current)return
    const controller=new AbortController()
    request.current=controller
    setPage({cursor,loading:true,error:''})
    try{
      const value=await apiClient.get<OutputPage>(workflowOutputsPath(path,executionId,cursor),controller.signal,integrationTimeout)
      if(controller.signal.aborted)return
      if(value.nextCursor&&(value.nextCursor===cursor||seenCursors.current.has(value.nextCursor)))throw new Error('Repeated output cursor')
      if(cursor)seenCursors.current.add(cursor)
      const additions=value.items.flatMap(item=>(item.slots??[]).map(slot=>({...slot,nodeRunId:item.nodeRunId,attempt:item.attempt})))
      setRows(previous=>[...new Map([...previous,...additions].map(row=>[row.outputId,row])).values()])
      setPage({cursor:value.nextCursor,loading:false,error:''})
    }catch{
      if(!controller.signal.aborted)setPage({cursor,loading:false,error:'读取输出失败。'})
    }finally{
      if(request.current===controller)request.current=null
    }
  },[executionId,path])
  useEffect(()=>{
    void loadPage(null)
    return ()=>{request.current?.abort();request.current=null}
  },[loadPage])
  useEffect(()=>{
    if(page.cursor&&!page.loading&&!page.error)void loadPage(page.cursor)
  },[page,loadPage])
  const definitions=run.definition?.nodes??[]
  const edges=run.definition?.edges??[]
  const pending=[...run.nodes].sort((a,b)=>definitions.findIndex(n=>n.id===a.nodeId)-definitions.findIndex(n=>n.id===b.nodeId))
  const steps:typeof pending=[]
  while(pending.length){
    const index=pending.findIndex(node=>!edges.some(edge=>edge.to.nodeId===node.nodeId&&pending.some(other=>other.nodeId===edge.from.nodeId)))
    steps.push(...pending.splice(Math.max(0,index),1))
  }
  function preview(row:typeof rows[number],label?:string){
    return <ul className="output-card-items workflow-run-image-preview" key={row.outputId}><OutputPreview index={rows.indexOf(row)} item={{...row,executionId}}
      path={`${workflowOutputsPath(path,executionId,null)}/${encodeURIComponent(row.outputId)}/content`} label={label}/></ul>
  }
  const [saving,setSaving]=useState(false)
  const [feedback,setFeedback]=useState('')
  const selectable=rows.filter(selectableOutput)
  const chosen=selectable.filter(row=>selected.has(row.outputId))
  const declared=declaredWorkflowOutputs(run.definition)
  async function saveSelection(){
    if(saving)return
    setSaving(true)
    const failed:string[]=[]
    for(const row of chosen){
      try{
        if(row.promotedAssetId)continue
        const step=steps.findIndex(node=>node.id===row.nodeRunId)+1
        const name=(run.definition?.name??'工作流').slice(0,100)+' · 步骤 '+step+' · '+(row.dataType==='text@1'?'文本':'图片')+' '+(rows.indexOf(row)+1)
        if(row.dataType!=='text@1'){await onPromote(executionId,row.outputId,name);continue}
        const route=outputPromotionPath(path,executionId,row.outputId)
        const key=textPromotionStorageKey(userId,route)
        const intent=readTextPromotionIntent(sessionStorage,key)??{name,key:crypto.randomUUID()}
        if(intent.assetId)continue
        writeTextPromotionIntent(sessionStorage,key,intent)
        const asset=await submitTextPromotion(route,row.outputId,intent,integrationTimeout)
        writeTextPromotionIntent(sessionStorage,key,{...intent,...asset})
      }catch{failed.push(row.outputId)}
    }
    setSelected(new Set(failed))
    setFeedback(failed.length?'已保存 '+(chosen.length-failed.length)+' 项，剩余 '+failed.length+' 项可重试。':'所选 '+chosen.length+' 项已存入项目资产库。')
    setSaving(false)
  }
  return <>
  {run.definition?.workflowOutputs!==undefined&&<section className="workflow-run-declared-outputs" aria-label="Workflow 输出">
    <h3>Workflow 输出</h3>
    {declared.length>0?<ul className="workflow-output-nodes">{declared.map(({selection,node,port},index)=>{
      const sourceRun=steps.find(step=>step.nodeId===node.id)
      const results=sourceRun?.status==='succeeded'?rows.filter(row=>row.nodeRunId===sourceRun.id&&
        row.portId===port.id&&row.dataType===port.dataType&&row.attempt===sourceRun.attempts)
        .sort((a,b)=>(a.itemIndex??0)-(b.itemIndex??0)):[]
      const status=workflowOutputStatus(true,sourceRun&&displayedWorkflowNodeStatus(run,sourceRun),undefined,results.length>0)
      return <li key={JSON.stringify([selection.nodeId,selection.portId])}>
        <WorkflowOutputNode name={selection.name} kind={workflowOutputKind(port.dataType)} showPort={false}
          index={declared.length>1?index:undefined} status={<span className={'run-status run-'+status.state}>{status.label}</span>}>
          <span className="workflow-output-source">来自 {node.name||node.type} · {port.name}</span>
          {results.map((row,itemIndex)=>preview(row,results.length>1?`${selection.name} · ${itemIndex+1}`:selection.name))}
        </WorkflowOutputNode>
      </li>
    })}</ul>:<p className="d02-meta">未设置 Workflow 输出</p>}
  </section>}
  <section className="workflow-step-list" aria-label="运行步骤">
    <header><h3>运行步骤</h3>{onCardAdded&&<>
      <Button variant="outline" size="sm" disabled={!chosen.length||saving} onClick={()=>void saveSelection()}>{saving?'正在保存…':'存入资产库'}</Button>
      <Button variant="outline" size="sm" disabled={!chosen.length||chosen.length>100||saving} onClick={event=>setCardSelection({items:chosen.map(({outputId})=>({executionId,outputId})),opener:event.currentTarget})}>加入 Output 卡片</Button>
    </>}</header>
    {onCardAdded&&<p className="d02-meta">勾选步骤后，存入资产库可在后续创作中复用；加入 Output 卡片可把所选结果整理到一起，供查看和导出。</p>}
    {chosen.length>100&&<p>每张 Output 卡片一次最多添加 100 项。</p>}
    {feedback&&<p role="status">{feedback}</p>}
    <div className="step-table-scroll"><table className="step-results-table"><thead><tr>
      <th scope="col"><input aria-label="全选步骤" type="checkbox" disabled={!onCardAdded||saving||!selectable.length||page.loading||!!page.cursor||!!page.error} checked={!!selectable.length&&chosen.length===selectable.length}
        ref={input=>{if(input)input.indeterminate=chosen.length>0&&chosen.length<selectable.length}}
        onChange={event=>setSelected(event.target.checked?new Set(selectable.map(row=>row.outputId)):new Set())}/></th>
      <th scope="col">步骤</th><th scope="col">输入内容</th><th scope="col">输出内容</th></tr></thead><tbody>{steps.map((node,index)=>{
      const definition=definitions.find(def=>def.id===node.nodeId)
      const type=definition?.type??''
      const own=rows.filter(row=>row.nodeRunId===node.id)
      const ownSelectable=own.filter(selectableOutput)
      const inputs=rows.filter(row=>edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.nodeId&&steps.find(step=>step.id===row.nodeRunId)?.nodeId===edge.from.nodeId&&(!edge.from.portId||edge.from.portId===row.portId)))
      const source=type.startsWith('asset.')
      const title=source?(type.includes('text')?'读取文本':'读取素材'):type==='ai.image.describe@1'||type.startsWith('ai.text')?'生成文本':type.startsWith('ai.image')?'生成图片':type.startsWith('output.canvas')?'放到画布':'处理内容'
      const status=displayedWorkflowNodeStatus(run,node)
      const isOutput=type==='output.canvas@1'
      const incoming=isOutput?edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===node.nodeId):undefined
      const outputSource=definitions.find(def=>def.id===incoming?.from.nodeId)
      const outputPort=outputSource?.outputs?.find(port=>port.id===incoming?.from.portId)
      const upstream=steps.find(step=>step.nodeId===outputSource?.id)
      const result=status==='succeeded'&&upstream?.status==='succeeded'&&outputPort
        ?inputs.filter(row=>row.nodeRunId===upstream.id&&row.portId===outputPort.id):[]
      const outputStatus=workflowOutputStatus(!!outputPort,status,upstream?.status,result.length>0)
      return <tr key={node.id}><td><input type="checkbox" aria-label={'选择第 '+(index+1)+' 步'} disabled={!onCardAdded||saving||!ownSelectable.length} checked={!!ownSelectable.length&&ownSelectable.every(row=>selected.has(row.outputId))}
        onChange={event=>{const checked=event.target.checked;setSelected(current=>{
          const next=new Set(current)
          for(const row of ownSelectable){if(checked)next.add(row.outputId);else next.delete(row.outputId)}
          return next
        })}}/></td><th scope="row"><small>第 {index+1} 步</small><strong>{title}</strong><span className={'run-status run-'+status}>{runStatusLabels[status]??status}</span></th>
        <td>{isOutput?outputSource?.name||outputPort?.name||'—':inputs.length?inputs.map(row=>preview(row)):source?'从素材读取':'—'}</td>
        <td>{isOutput?<WorkflowOutputNode name={definition?.name} kind={workflowOutputKind(outputPort?.dataType)} showPort={false}
          status={<span className={'run-status run-'+outputStatus.state}>{outputStatus.label}</span>}>
          {result.map(row=>preview(row))}
          {node.error&&<span className="d02-meta">{workflowStepErrors[node.error]??'步骤执行失败'}</span>}
        </WorkflowOutputNode>:own.length?own.map(row=>preview(row)):node.error?workflowStepErrors[node.error]??'步骤执行失败':'—'}</td></tr>
    })}</tbody></table></div>
    {page.loading&&<p className="server-note" role="status">正在加载输出…</p>}
    {page.error&&<div><p className="server-note" role="alert">{page.error}</p><Button className="ui-button" onClick={()=>void loadPage(page.cursor)}>重试读取</Button></div>}
  </section>
  {cardSelection&&onCardAdded&&<Suspense fallback={null}><CanvasOutputCardDialog projectId={projectId}
    source={{items:cardSelection.items}} opener={cardSelection.opener} onClose={()=>setCardSelection(null)} onAdded={onCardAdded}/></Suspense>}
  </>
}

function savedProject(userId: string) {
  try { return sessionStorage.getItem(`forge-server-current-project:${userId}`) ?? '' }
  catch { return '' }
}

function rememberWorkflowPage(userId:string,open?:boolean){
  const key=`forge-server-workflow-open:${userId}`
  try {
    if(open===true)sessionStorage.setItem(key,'1')
    if(open===false)sessionStorage.removeItem(key)
    return sessionStorage.getItem(key)==='1'
  }catch{return false}
}

export default function ServerModeWorkspace() {
  const [sidebarOpen,setSidebarOpen]=useState(false),[signingOut,setSigningOut]=useState(false)
  const [activeOutputCard,setActiveOutputCard]=useState<{projectId:string;id:string}|null>(null)
  const [communityPublishDirty,setCommunityPublishDirty]=useState(false)
  const [danger,setDanger]=useState<DangerAction|null>(null)
  const materialDangerMenu=useRef<string|null>(null)
  const newProjectOpener=useRef<HTMLElement|null>(null)
  // undefined is an unchecked session, null is a confirmed sign-out.
  const [user,setUser]=useState<User|null>(),[projects,setProjects]=useState<Project[]>([]),[projectId,setProjectId]=useState(''),[tab,setTab]=useState<Tab>(()=>new URLSearchParams(location.search).has('invite')?'members':'home')
  const undoToast=useUndoToast(projectId)
  const [startup,setStartup]=useState<'session'|'route'|'ready'|'signed-out'|'error'>('session')
  const [data,setData]=useState<unknown>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[authMode,setAuthMode]=useState<'login'|'register'>('login')
  const [taskSelection,setTaskSelection]=useState(''),[taskDetails,setTaskDetails]=useState<Record<string,{task:Record<string,unknown>;plan:Record<string,unknown>|null;runs:Record<string,unknown>[];invocations:Record<string,unknown>[];planDetail?:ReviewPlanDetail|null;reviewValidation?:ReviewValidation}>>({})
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[displayName,setDisplayName]=useState(''),[newName,setNewName]=useState('')
  const [newProjectOpen,setNewProjectOpen]=useState(false)
  const [agentModels,setAgentModels]=useState<{projectId:string;text:string|null;image:string|null}|null>(null)
  const [modelChoice,setModelChoice]=useState<string>('auto')
  const [referencedObject,setReferencedObject]=useState<(ReferencedObject&{canvasId:string})|null>(null)
  const onAgentObjectSelect=useCallback((object:CanvasAgentSelection|null)=>setReferencedObject(previous=>object?{...object,source:'canvas'}:previous?.source==='canvas'?null:previous),[])
  const [homePrompt,setHomePrompt]=useState('')
  const [directorTarget,setDirectorTarget]=useState<DirectorTarget|null>(null)
  const directorCanvasActions=useRef<DirectorCanvasActions>(null)
  const [directorOpen,setDirectorOpen]=useState(false)
  const [directorRevision,setDirectorRevision]=useState(0)
  const [sending,setSending]=useState(false)
  const submittingDirector=useRef(false)
  const [directorCanvas,setDirectorCanvas]=useState<{projectId:string;canvasId:string}|null>(null)
  const [contextDraft,setContextDraft]=useState<{description:string;visualStyle:string;constraints:string}|null>(null)
  const [assetTarget,setAssetTarget]=useState<AssetTarget|null>(null)
  const [canvas,setCanvas]=useState<ConnectionCanvas|null>(null)
  const activeCanvasId=canvas?.document.id
  useEffect(()=>{setReferencedObject(null)},[activeCanvasId])
  const [materials,setMaterials]=useState<ServerMaterial[]>([]),[uploads,setUploads]=useState<UploadSession[]>([]),[uploadFile,setUploadFile]=useState<File|null>(null),[uploadId,setUploadId]=useState(''),[uploadProgress,setUploadProgress]=useState<number|null>(null),[preview,setPreview]=useState<{url:string;material:ServerMaterial}|null>(null)
  const [assetSecondaryError,setAssetSecondaryError]=useState('')
  const [assetNextCursor,setAssetNextCursor]=useState<string|null>(null),[materialNextCursor,setMaterialNextCursor]=useState<string|null>(null),[loadingAssetPage,setLoadingAssetPage]=useState(false),[loadingMaterialPage,setLoadingMaterialPage]=useState(false)
  const assetPagination=useRef(createResourcePagination())
  const materialPagination=useRef(createResourcePagination())
  const uploadController=useRef(createUploadController())
  const [uploadPhase,setUploadPhase]=useState<UploadPhase|null>(null)
  const [sidebarExport,setSidebarExport]=useState(false)
  const [materialView,setMaterialView]=useState<'list'|'grid'>('list')
  const [viewVersion,setViewVersion]=useState('')
  const [materialDraft,setMaterialDraft]=useState<{assetId:string;versionId:string;files:ServerMaterial[]}|null>(null)
  const [materialLinkInfo,setMaterialLinkInfo]=useState<ServerMaterial|null>(null)
  const [materialPicker,setMaterialPicker]=useState(false)
  const [assetSkillSource,setAssetSkillSource]=useState<CanvasAssetSkillSource|null>(null)
  const [assetSkillSending,setAssetSkillSending]=useState(false)
  const materialPickerTrigger=useRef<HTMLButtonElement>(null)
  const materialVersionBar=useRef<HTMLDivElement>(null)
  const materialFileInput=useRef<HTMLInputElement>(null)
  const autoSelectedAssetKey=useRef('')
  const [canvasSaveState,setCanvasSaveState]=useState('Saved')
  const [linkedPreviewState,setLinkedPreview]=useState<{material:ServerMaterial;actorScope:string;opener:HTMLElement;url?:string;text?:string;error?:string}|null>(null)
  const [editingProject,setEditingProject]=useState(false)
  const [editingAsset,setEditingAsset]=useState(false)
  const [assetCategory,setAssetCategory]=useState<ProjectAssetCategory>('all')
  const [assetData,setAssetData]=useState<{asset:AssetRecord;versions:AssetVersionRecord[]}|null>(null),[assetVersionMaterials,setAssetVersionMaterials]=useState<Record<string,ServerMaterial[]>>({}),[assetName,setAssetName]=useState(''),[assetDescription,setAssetDescription]=useState(''),[assetTags,setAssetTags]=useState('')
  const [workflowNames,setWorkflowNames]=useState<Record<string,string>>({})
  const promotionStateRef=useRef<Record<string,PromotionState>>({})
  function setPromotionState(id:string,state:PromotionState){
    promotionStateRef.current[id]=state
  }
  const workflowCanvasTarget=useRef<string|null>(null)
  const [routeWorkflowId,setRouteWorkflowId]=useState('')
  const [navigationRevision,setNavigationRevision]=useState(0)
  const requestEpoch=useRef(0),[authEpoch,setAuthEpoch]=useState(0)
  useEffect(()=>{setMaterialPreviewAccessScope(user?`${user.id}:${authEpoch}`:'signed-out')},[user?.id,authEpoch])
  const [drafts,setDrafts]=useState<Project[]>([])
  const [directCanvas,setDirectCanvas]=useState<ConnectionCanvas|null>(null)
  const activeDraftRef=useRef<string|null>(null)
  const draftAssetScope=tab==='assets'&&drafts.find(item=>item.id===projectId)
  const project=projects.find(item=>item.id===projectId)??(draftAssetScope||null)
  const path=useMemo(()=>projectId?`/api/v1/projects/${encodeURIComponent(projectId)}` as const:'', [projectId])
  const directorProjectScope=useMemo(()=>projects.filter(item=>item.id===projectId),[projects,projectId])
  const pendingDirector=user?readDirectorSubmission(user.id):null
  const pendingHome=pendingDirector&&!pendingDirector.conversationId&&!pendingDirector.output?.targetId?pendingDirector:null
  const canDirect=!project?.deletionState&&(project?.role==='owner'||project?.role==='editor')
  const visualAnchors=useProjectVisualAnchors(project?.id,{enabled:Boolean(user&&project&&!draftAssetScope&&!project?.deletionState),canEdit:canDirect})
  const globalView=['home','library','projects','community'].includes(tab)
  const projectTabs=tabs.filter(item=>draftAssetScope?item.id==='assets':item.id!=='output'||canDirect)
  const hasActiveProjectTab=projectTabs.some(item=>item.id===tab)
  const fullWidthProjectView=!globalView&&tab!=='canvas'
  const library=useLibraryAssets(Boolean(user)&&startup!=='session'&&tab==='library',authEpoch)
  const recentLibrary=useRecentAssets(Boolean(user)&&startup!=='session'&&tab==='home',authEpoch)
  const loadCommunityAssets=useCallback(async(sourceProject:string,cursor?:string)=>{
    const query=new URLSearchParams({limit:'50'})
    if(cursor)query.set('cursor',cursor)
    const page=await apiClient.get<{items:LibraryAsset[];nextCursor:string|null}>(`/api/v1/projects/${encodeURIComponent(sourceProject)}/assets?${query}` as `/api/v1/${string}`)
    return {assets:page.items,nextCursor:page.nextCursor}
  },[])
  const sessionCheck = useRef<AbortController | null>(null)
  const workspaceRequest = useRef<AbortController | null>(null)
  const checkingSession=startup==='session'
  const finishStartup=useCallback(()=>setStartup(current=>current==='route'?'ready':current),[])
  const resetSession = useCallback(() => {
    workspaceRequest.current?.abort()
    requestEpoch.current++
    setStartup('signed-out');setBusy(false)
    activeDraftRef.current = null
    setDirectCanvas(null);setDrafts([])
    setData(null);setCanvas(null);setAssetData(null);setTaskDetails({});setWorkflowNames({})
    setUser(null);setProjects([]);setProjectId('');setTab(new URLSearchParams(location.search).has('invite')?'members':'home')
    setHomePrompt('');setDirectorTarget(null);setDirectorOpen(false);setDirectorCanvas(null);setNewProjectOpen(false);setAssetTarget(null)
  },[])
  const finishWorkflowStartup=useCallback((expired:boolean)=>{
    if(expired)resetSession()
    else finishStartup()
  },[finishStartup,resetSession])
  const refresh=useCallback(async(restore=false)=>{
    sessionCheck.current?.abort()
    sessionCheck.current = null
    workspaceRequest.current?.abort()
    const controller=new AbortController()
    workspaceRequest.current=controller
    const signal=controller.signal
    const epoch=++requestEpoch.current
    if(restore)setStartup('session')
    setData(null);setCanvas(null);setAssetData(null);setTaskDetails({});setWorkflowNames({});setBusy(true);setError('')
    try {
      const route=readWorkspaceLocation()
      const linkedAsset=promotedAssetLocation()
      const invitation=new URLSearchParams(location.search).has('invite')
      const result=await apiClient.get<{user:User}>('/api/v1/auth/me',signal)
      if(signal.aborted||epoch!==requestEpoch.current)return
      setUser(result.user)
      const requestedDraft=!invitation&&route?.tab==='canvas'&&!linkedAsset?route.draftId:undefined
      const needsDrafts=!invitation&&!requestedDraft&&(!route||route.tab==='home'||route.tab==='projects'||!!linkedAsset)
      const projectList=apiClient.get<{projects:Project[]}>('/api/v1/projects',signal)
      const draftList=invitation?null:apiClient.get<{drafts:Project[]}>('/api/v1/canvas-drafts',signal)
      if(draftList&&!needsDrafts)void draftList
        .then(value=>{if(!signal.aborted)setDrafts(value.drafts)}).catch(()=>{})
      if(requestedDraft){
        // The draft detail endpoint verifies ownership. Listing the workspace is optional here.
        void projectList.then(value=>{if(!signal.aborted)setProjects(value.projects)}).catch(()=>{})
        void loadDirectCanvas().catch(()=>{})
        const restored=await apiClient.get<ConnectionCanvas>(`/api/v1/canvas-drafts/${encodeURIComponent(requestedDraft)}`,signal)
        if(signal.aborted||epoch!==requestEpoch.current)return
        activeDraftRef.current=restored.document.id
        setProjectId('')
        setTab('projects');setDirectCanvas(restored)
        return
      }
      const [available,personal]=await Promise.all([projectList,needsDrafts?draftList:null])
      if(signal.aborted||epoch!==requestEpoch.current)return
      setProjects(available.projects)
      if(personal)setDrafts(personal.drafts)
      if(linkedAsset&&!invitation){
        if([...available.projects,...(personal?.drafts??[])].some(item=>item.id===linkedAsset.projectId)){
          activeDraftRef.current=null
          setDirectCanvas(null)
          setProjectId(linkedAsset.projectId)
          setAssetCategory('all')
          setAssetTarget(linkedAsset)
          setTab('assets')
          return
        }
        setPromotedAssetLocation(null)
      }
      if(route&&!invitation){
        const requested=available.projects.find(item=>item.id===route.projectId)
        const global=['home','library','projects','community'].includes(route.tab)
        const allowed=Boolean(requested)&&!route.draftId&&(route.tab!=='output'||['owner','editor'].includes(requested!.role))
        activeDraftRef.current=null
        setDirectCanvas(null);setDirectorTarget(null);setDirectorCanvas(null);setDirectorOpen(false)
        setProjectId(requested?.id??available.projects[0]?.id??'')
        workflowCanvasTarget.current=allowed&&route.tab==='canvas'?route.canvasId??null:null
        setRouteWorkflowId(allowed&&route.tab==='workflows'?route.workflowId??'':'')
        const thread=resumeDirectorTarget(result.user.id)
        if(allowed&&route.tab==='canvas'&&thread?.projectId===route.projectId&&(!route.canvasId||thread.canvasId===route.canvasId)){
          setDirectorTarget(thread);setDirectorCanvas(thread);setDirectorOpen(true)
        }
        setNavigationRevision(value=>value+1)
        setTab(global||allowed?route.tab:'projects')
        if(!global&&!allowed)setError('此项目或页面不可访问。')
        return
      }
      workflowCanvasTarget.current=null
      setTab(invitation?'members':'home')
      if(!invitation&&rememberWorkflowPage(result.user.id)){
        const workflowProject=available.projects.find(item=>item.id===savedProject(result.user.id))
        if(workflowProject){
          setProjectId(workflowProject.id)
          setTab('workflows')
          return
        }
        rememberWorkflowPage(result.user.id,false)
        setTab('projects')
      }
      const draftId=readActiveDraft(result.user.id)
      if(draftId&&personal?.drafts.some(draft=>draft.id===draftId)&&!invitation){
        void loadDirectCanvas().catch(()=>{})
        const restored=await apiClient.get<ConnectionCanvas>(`/api/v1/canvas-drafts/${encodeURIComponent(draftId)}`,signal)
        if(epoch!==requestEpoch.current)return
        activeDraftRef.current=draftId
        setDirectCanvas(restored)
      }
      const storedSubmission=readDirectorSubmission(result.user.id)
      const pending=storedSubmission&&available.projects.some(item=>item.id===storedSubmission.projectId)?storedSubmission:null
      if(storedSubmission&&!pending)clearDirectorSubmission(result.user.id)
      const recovered=resumeDirectorTarget(result.user.id)
      if(pending&&!pending.conversationId&&!pending.output?.targetId)setHomePrompt(submissionText(pending))
      const canRecover=recovered&&available.projects.some(project=>project.id===recovered.projectId)
      if(recovered&&!canRecover)clearDirectorTarget(result.user.id)
      if(pending?.output?.targetId&&pending.canvasId&&!invitation){
        setDirectorCanvas({projectId:pending.projectId,canvasId:pending.canvasId})
        setTab('canvas')
      }else if(canRecover&&!invitation){
        setDirectorTarget(recovered);setDirectorOpen(true);setDirectorCanvas(recovered);setTab('canvas')
      }
      const saved=pending?.output?.targetId?pending.projectId:canRecover?recovered.projectId:pending&&!pending.conversationId?pending.projectId:savedProject(result.user.id)
      const selected=available.projects.find(item=>item.id===saved)??available.projects[0]
      setProjectId(selected?.id??'')
      if(saved&&saved!==selected?.id&&!invitation)setTab('projects')
      if(selected){
        try { sessionStorage.setItem(`forge-server-current-project:${result.user.id}`,selected.id) }
        catch { /* the account's most recently updated project is the fallback */ }
      }
    } catch(reason) {
      if(signal.aborted||epoch!==requestEpoch.current)return
      if(reason instanceof ApiClientError && reason.status===401){
        resetSession()
      }else{
        if(restore)setStartup('error')
        setError(reason instanceof Error ? reason.message : '读取项目失败。')
      }
    } finally {
      if(!signal.aborted&&epoch===requestEpoch.current){
        if(restore)setStartup(current=>current==='session'?'route':current)
        setAuthEpoch(value=>value+1);setBusy(false)
      }
    }
  },[resetSession])
  useEffect(()=>{
    void refresh(true)
    const restoreLocation=()=>{void refresh(true)}
    window.addEventListener('popstate',restoreLocation)
    return ()=>{window.removeEventListener('popstate',restoreLocation);workspaceRequest.current?.abort()}
  },[refresh])
  const userId = user?.id
  useEffect(() => {
    if (!userId||checkingSession) return
    const verifySession = () => {
      if (document.hidden || sessionCheck.current) return
      const controller = new AbortController()
      sessionCheck.current = controller
      const isCurrent = () => sessionCheck.current === controller && !controller.signal.aborted
      void apiClient.get<{user: User}>('/api/v1/auth/me', controller.signal).then(({user: verified}) => {
        if (!isCurrent()) return
        if (verified.id !== userId) {
          resetSession()
          void refresh(true)
          return
        }
        setUser(current => current?.id === verified.id &&
          (current.email !== verified.email || current.displayName !== verified.displayName) ? verified : current)
      }).catch(reason => {
        if (!isCurrent() || !(reason instanceof ApiClientError) || reason.status !== 401) return
        setAuthEpoch(value => value + 1)
        setBusy(false);setError('')
        resetSession()
      }).finally(() => {
        if (sessionCheck.current === controller) sessionCheck.current = null
      })
    }
    document.addEventListener('visibilitychange', verifySession)
    return () => {
      document.removeEventListener('visibilitychange', verifySession)
      sessionCheck.current?.abort()
      sessionCheck.current = null
    }
  }, [checkingSession, refresh, resetSession, userId])
  const [workflowOutputRefresh,setWorkflowOutputRefresh]=useState(0)
  const refreshWorkflowExecutions=useCallback(async()=>{
    if(!path||tab!=='workflows')return
    const epoch=++requestEpoch.current
    setBusy(true);setError('')
    try{
      const {executions}=await apiClient.get<{executions:Record<string,unknown>[]}>(`${path}/workflows/executions`,undefined,integrationTimeout)
      if(epoch!==requestEpoch.current)return
      setData((current:unknown)=>({...current as Record<string,unknown>|null,executions}))
      setWorkflowOutputRefresh(value=>value+1)
    }catch(reason){
      if(epoch===requestEpoch.current)setError(reason instanceof Error?reason.message:'读取 Workflow 执行失败。')
    }finally{
      if(epoch===requestEpoch.current)setBusy(false)
    }
  },[path,tab])
  const loadTab=useCallback(async()=>{
    if(checkingSession||project?.deletionState||!path||tab==='trace'||tab==='home'||tab==='members'||tab==='output'||tab==='library'||tab==='projects'||tab==='community'||tab==='workflows')return
    const epoch=++requestEpoch.current
    const acceptData=(value:unknown)=>{if(epoch===requestEpoch.current)setData(value)}
    setData(null);setTaskDetails({});setWorkflowNames({});setCanvas(null)
    if(tab==='assets'){setLoadingAssetPage(false);setLoadingMaterialPage(false);setAssetSecondaryError('');setMaterials([]);setUploads([]);setAssetNextCursor(null);setMaterialNextCursor(null)}
    setBusy(true);setError('')
    const routes:Record<Exclude<Tab,'trace'|'home'|'library'|'members'|'projects'|'community'|'output'|'workflows'>,string>={overview:'',agent:'/tasks',canvas:'/canvases',assets:'/assets',reviews:'/reviews',exports:'/exports'}
    try {
      const canvasTarget=tab==='canvas'?workflowCanvasTarget.current:null
      if(canvasTarget){
        const value=await apiClient.get<ConnectionCanvas>(`${path}/canvases/${encodeURIComponent(canvasTarget)}`)
        if(epoch===requestEpoch.current)setCanvas(value)
      }else if(tab==='assets'){
        const canReadUploads=!draftAssetScope&&['owner','editor'].includes(project?.role??'')
        const reportSecondaryFailure=(reason:unknown)=>{
          if(epoch===requestEpoch.current)setAssetSecondaryError(reason instanceof Error?reason.message:'读取素材或上传列表失败。')
        }
        if(!draftAssetScope)void apiClient.get<{items:ServerMaterial[];materials?:ServerMaterial[];nextCursor:string|null}>(`${path}/storage/materials`).then(files=>{
          if(epoch!==requestEpoch.current)return
          setMaterials(files.items??files.materials??[])
          setMaterialNextCursor(files.nextCursor??null)
        }).catch(reportSecondaryFailure)
        if(canReadUploads)void apiClient.get<{uploads:UploadSession[]}>(`${path}/storage/uploads`).then(pending=>{
          if(epoch===requestEpoch.current)setUploads(pending.uploads)
        }).catch(reportSecondaryFailure)
        const page=await apiClient.get<{items:AssetRecord[];assets?:AssetRecord[];nextCursor:string|null}>(`${path}/assets?limit=50`)
        if(epoch!==requestEpoch.current)return
        acceptData({assets:page.items??page.assets??[],nextCursor:page.nextCursor})
        setAssetNextCursor(page.nextCursor)
      }else acceptData(await apiClient.get(`${path}${routes[tab]}`))
    } catch(reason){
      if(epoch!==requestEpoch.current)return
      if(reason instanceof ApiClientError&&reason.status===401){resetSession();return}
      setData(null);setError(reason instanceof Error?reason.message:'请求失败。')
    }
    finally{if(epoch===requestEpoch.current)setBusy(false)}
  },[checkingSession,path,tab,project?.role,project?.deletionState,authEpoch,draftAssetScope,resetSession])

  // Start loading the selected route alongside its API reads. The home route
  // and users without access to the selected project never enter this branch.
  useEffect(()=>{
    if(!project?.id||project.id!==projectId)return
    if(tab==='canvas'){
      void Promise.all([loadCanvasWorkspace(),loadCanvasExecution(),...(canDirect?[loadCanvasWorkflowEditor()]:[])]).catch(()=>{})
    }
    if(tab==='workflows')void loadWorkflowManagement().catch(()=>{})
  },[tab,project?.id,projectId,canDirect])
  const loadMoreAssets=useCallback(async()=>{
    if(!path)return
    await assetPagination.current({
      cursor:assetNextCursor,epoch:requestEpoch.current,currentEpoch:()=>requestEpoch.current,
      read:cursor=>apiClient.get<{items:AssetRecord[];nextCursor:string|null}>(`${path}/assets?limit=50&cursor=${encodeURIComponent(cursor)}` as `/api/v1/${string}`),
      accept:page=>{
        setData((current:unknown)=>{const record=current as {assets?:AssetRecord[]}|null;return {...record,assets:[...(record?.assets??[]),...page.items]}})
        setAssetNextCursor(page.nextCursor)
      },
      loading:setLoadingAssetPage,
      failure:reason=>setError(reason instanceof Error?reason.message:'加载更多资产失败。'),
    })
  },[assetNextCursor,path])
  const loadMoreMaterials=useCallback(async()=>{
    if(!path)return
    await materialPagination.current({
      cursor:materialNextCursor,epoch:requestEpoch.current,currentEpoch:()=>requestEpoch.current,
      read:cursor=>apiClient.get<{items:ServerMaterial[];nextCursor:string|null}>(`${path}/storage/materials?limit=50&cursor=${encodeURIComponent(cursor)}` as `/api/v1/${string}`),
      accept:page=>{setMaterials(current=>[...current,...page.items]);setMaterialNextCursor(page.nextCursor)},
      loading:setLoadingMaterialPage,
      failure:reason=>setError(reason instanceof Error?reason.message:'加载更多素材失败。'),
    })
  },[materialNextCursor,path])
  useEffect(()=>{void loadTab()},[loadTab])
  const [projectDeletionNotice,setProjectDeletionNotice]=useState(false)
  const projectListHeading=useRef<HTMLHeadingElement>(null)
  const hasPendingDeletion=projects.some(item=>item.deletionState==='pending')
  const activeDeletion=project?.deletionState
  useEffect(()=>{
    if(!user||(!hasPendingDeletion&&tab!=='projects'))return
    let active=true
    let timer:ReturnType<typeof setTimeout>
    const abort=new AbortController()
    const interval=hasPendingDeletion?2500:10000
    const poll=async()=>{
      const epoch=requestEpoch.current
      try{
        const {projects:next}=await apiClient.get<{projects:Project[]}>('/api/v1/projects',abort.signal)
        if(!active||epoch!==requestEpoch.current)return
        setProjects(next)
        if(activeDeletion&&projectId&&!next.some(item=>item.id===projectId)){
          setProjectId('')
          if(!globalView||tab==='projects'){
            setProjectDeletionNotice(true)
            setTab('projects')
            writeWorkspaceLocation({tab:'projects',projectId:''},true)
          }
        }
      }catch{/* A transient list error keeps the last known deletion state. */}
      finally{if(active)timer=setTimeout(poll,interval)}
    }
    timer=setTimeout(poll,interval)
    return ()=>{active=false;clearTimeout(timer);abort.abort()}
  },[user,hasPendingDeletion,activeDeletion,projectId,tab,globalView])
  useEffect(()=>{
    if(projectDeletionNotice&&tab==='projects')projectListHeading.current?.focus({preventScroll:true})
  },[projectDeletionNotice,tab])

  const mutate=async(operation:()=>Promise<unknown>)=>{
    let epoch=requestEpoch.current
    setBusy(true);setError('')
    try{
      await operation()
      if(epoch!==requestEpoch.current)return
      if(tab==='overview')await refresh()
      else {
        const reload=loadTab()
        epoch=requestEpoch.current
        await reload
      }
    }catch(reason){if(epoch===requestEpoch.current)setError(reason instanceof Error?reason.message:'请求失败。')}
    finally{if(epoch===requestEpoch.current)setBusy(false)}
  }
  const localLogin=import.meta.env.VITE_FORGE_CLOUD_ONLY!=='true'&&authMode==='login'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  useEffect(()=>{
    if(!user||!path||!directorOpen)return
    const controller=new AbortController()
    void apiClient.get<{text:string|null;image:string|null}>(`${path}/agent-models`,controller.signal).then(models=>{
      if(!controller.signal.aborted)setAgentModels({...models,projectId})
    }).catch(()=>{if(!controller.signal.aborted)setAgentModels(null)})
    return ()=>controller.abort()
  },[user,path,projectId,directorOpen])
  const canvasAgentModels=agentModels?.projectId===projectId?agentModels:null
  const submitAuth=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setError('');try{const body=authMode==='register'?{email,password,displayName}:{email:localLogin&&email.trim().toLowerCase()==='admin'?'admin@forge.example':email,password};await apiClient.post(`/api/v1/auth/${authMode}` as `/api/v1/${string}`,body);if(authMode==='login'&&new URLSearchParams(location.search).get('next')==='admin'){location.assign('/admin');return}await refresh(true)}catch(reason){setError(reason instanceof Error?reason.message:'身份验证失败。')}finally{setBusy(false)}}
  function readActiveDraft(userId:string){
    try{return sessionStorage.getItem(`forge-server-active-draft:${userId}`)}
    catch{return null}
  }
  function selectDraft(next:ConnectionCanvas|null){
    activeDraftRef.current=next?.document.id??null
    setDirectCanvas(next)
    if(next)writeWorkspaceLocation({tab:'canvas',projectId:'',draftId:next.document.id})
    if(!user)return
    try{
      const key=`forge-server-active-draft:${user.id}`
      if(next)sessionStorage.setItem(key,next.document.id)
      else sessionStorage.removeItem(key)
    }catch{/* The service still lists saved drafts after login. */}
  }
  function startDraft(){
    setError('')
    selectDraft(emptyDirectCanvas(crypto.randomUUID()))
  }
  async function openDraft(id:string){
    const epoch=++requestEpoch.current
    setBusy(true);setError('')
    try{
      const draft=await apiClient.get<ConnectionCanvas>(`/api/v1/canvas-drafts/${encodeURIComponent(id)}`)
      if(epoch===requestEpoch.current)selectDraft(draft)
    }catch{if(epoch===requestEpoch.current)setError('无法打开草稿，请重试。')}
    finally{if(epoch===requestEpoch.current)setBusy(false)}
  }
  function leaveDraft(){
    selectDraft(null)
    showTab('projects')
    void refresh()
  }
  const createProject=async(name:string)=>{
    const {project}=await apiClient.post<{project:Omit<Project,'role'>}>('/api/v1/projects',{name})
    setProjects(current=>[{...project,role:'owner'},...current.filter(item=>item.id!==project.id)])
    selectProject(project.id)
    try{
      const epoch=requestEpoch.current
      const list=await apiClient.get<{projects:Project[]}>('/api/v1/projects')
      if(epoch===requestEpoch.current)setProjects(list.projects)
    }catch{
      // The committed project is already available in the local list.
    }
  }
  function selectProject(id:string,remember=true) {
    if(remember&&user&&id){
      try { sessionStorage.setItem(`forge-server-current-project:${user.id}`,id) }
      catch { /* selection remains available during this session */ }
    }
    requestEpoch.current++
    workflowCanvasTarget.current=null
    setAssetCategory('all');setProjectId(id);setData(null);setCanvas(null);setAssetData(null);setAssetVersionMaterials({});setMaterialDraft(null)
    setDirectorTarget(null);setDirectorCanvas(null);setDirectorOpen(false);setAssetTarget(null);setMaterials([]);setUploads([]);setPreview(null);setUploadFile(null);setUploadId('')
    setNewName('');setContextDraft(null);setBusy(false);setTaskSelection('');setTaskDetails({});setError('')
  }
  function showTab(next:Tab, fromSidebar=false, target: {projectId?:string;canvasId?:string;discardCommunityDraft?:boolean}={}) {
    if(tab==='community'&&next!=='community'&&communityPublishDirty&&!target.discardCommunityDraft){
      setDanger({title:'放弃本次模拟发布？',description:'已填写的发布信息将丢失。',confirmLabel:'放弃',
        opener:document.activeElement instanceof HTMLElement?document.activeElement:null,
        run:async()=>showTab(next,fromSidebar,{...target,discardCommunityDraft:true})})
      return
    }
    if(user)rememberWorkflowPage(user.id,next==='workflows')
    if(!readWorkspaceLocation()&&!promotedAssetLocation()&&!new URLSearchParams(location.search).has('invite')){
      writeWorkspaceLocation({tab,projectId,canvasId:tab==='canvas'?canvas?.document.id:undefined},true)
    }
    writeWorkspaceLocation({tab:next,projectId:target.projectId??projectId,canvasId:target.canvasId})
    workflowCanvasTarget.current=target.canvasId??null
    setRouteWorkflowId('')
    setEditingProject(false)
    setSidebarExport(next==='exports'&&fromSidebar)
    if(next==='assets')setAssetCategory('all')
    setSidebarOpen(false)
    requestEpoch.current++
    if(user&&next!=='canvas'){clearDirectorTarget(user.id);setDirectorTarget(null);setDirectorOpen(false);setDirectorCanvas(null)}
    setTab(next);setError('');setBusy(false);setData(null);setCanvas(null);setAssetData(null);setAssetTarget(null);setNewName('');setContextDraft(null)
  }
  function enterProject(id:string) {
    selectProject(id)
    showTab('canvas',false,{projectId:id})
  }
  function enterAsset(asset:LibraryAsset) {
    selectProject(asset.projectId)
    showTab('assets',false,{projectId:asset.projectId})
    setAssetTarget({projectId:asset.projectId,id:asset.id})
  }
  function openDirector(next:DirectorTarget){
    if(!projects.some(item=>item.id===next.projectId))return
    if(directorTarget?.conversationId!==next.conversationId){setReferencedObject(null);setHomePrompt('')}
    if(projectId!==next.projectId)selectProject(next.projectId)
    if(tab!=='canvas'||projectId!==next.projectId)showTab('canvas',false,next)
    if(user){
      try{sessionStorage.setItem(`forge-director-target:${user.id}`,JSON.stringify(next))}catch{/* still open in the current session */}
    }
    setDirectorTarget(next);setDirectorOpen(true);setDirectorCanvas(next)
  }
  async function sendDirectorPrompt(prompt:string,canvasId?:string,options:AgentTaskOptions={}){
    if(submittingDirector.current||!user||!canDirect||(!prompt.trim()&&pendingHome?.projectId!==projectId))return false
    submittingDirector.current=true;setSending(true);setError('')
    try{
      const retry=pendingHome&&pendingHome.projectId===projectId
      const next=await submitDirector(user.id,{...(retry?pendingHome:{...options,productionTask:canvasId?directorCanvasActions.current?.selectedProductionTask(prompt):undefined}),projectId,
        prompt:retry?pendingHome.prompt:prompt.trim(),canvasId:retry?pendingHome.canvasId:canvasId})
      setHomePrompt('');setReferencedObject(null);openDirector(next);setDirectorRevision(value=>value+1)
      return true
    }catch(reason){setError(reason instanceof Error?reason.message:'发送失败，请重试。');return false}
    finally{submittingDirector.current=false;setSending(false)}
  }
  const [assetSkillHint,setAssetSkillHint]=useState('先选中画布中的图片')
  const onAssetSkillSelection=useCallback((source:CanvasAssetSkillSource|null,hint='先选中画布中的图片')=>{setAssetSkillSource(source);setAssetSkillHint(hint)},[])
  const runCanvasAssetSkill=async(skill:AssetSkill)=>{
    if(!user||!canDirect||!canvas||assetSkillSending||!assetSkillSource||assetSkillSource.projectId!==projectId||assetSkillSource.canvasId!==canvas.document.id)return
    if(pendingHome){setError('有一条消息结果待确认，请先重试该消息后再运行资产处理。');return}
    setAssetSkillSending(true);setError('')
    try{
      const source=assetSkillSource
      let sourceParams:{source_canvas_object_id:string}|{source_asset_id:string;source_asset_version_id:string}={source_canvas_object_id:source.objectId}
      if(source.assetId&&source.versionId){
        try{
          const {asset,versions,versionMaterials}=await apiClient.get<{asset:AssetRecord;versions:AssetVersionRecord[];versionMaterials:Record<string,ServerMaterial[]>}>(`${path}/assets/${encodeURIComponent(source.assetId)}` as `/api/v1/${string}`)
          const material=versions.find(v=>v.id===source.versionId)?.material
          const verified=versionMaterials?.[source.versionId]?.some(m=>m.materialId===source.materialId&&['verified','referenced'].includes(m.storageState))
          if(verified&&!asset.deletedAt&&asset.currentVersionId===source.versionId&&material?.id===source.materialId&&!material.mock){
            sourceParams={source_asset_id:asset.id,source_asset_version_id:source.versionId}
          }
        }catch(error){if(!(error instanceof ApiClientError&&error.status===404))throw error}
      }
      if(submittingDirector.current)throw new Error('AI Chat 正在提交另一条消息，请稍后重试。')
      submittingDirector.current=true;setSending(true)
      try{
        const active=directorTarget?.projectId===projectId&&directorTarget.canvasId===canvas.document.id?directorTarget:undefined
        const next=await submitDirector(user.id,{projectId,canvasId:canvas.document.id,conversationId:active?.conversationId,
          directSkill:{skill,...sourceParams,canvas_id:canvas.document.id,sourceName:source.objectName}})
        setReferencedObject(null);openDirector(next);setDirectorRevision(value=>value+1)
      }finally{submittingDirector.current=false;setSending(false)}
    }catch(reason){setError(reason instanceof Error?reason.message:'AI 资产处理请求失败。')}
    finally{setAssetSkillSending(false)}
  }
  const regenerateCharacterDirection=async(input:{canvasId:string;groupId:string;sourceAssetId?:string;sourceAssetVersionId?:string;sourceCanvasObjectId?:string;outputAssetId:string;baseVersionId:string;direction:string;notes:string})=>{
    if(!user||!canDirect||!canvas||canvas.document.id!==input.canvasId||submittingDirector.current)throw new Error('当前 Canvas 暂不可提交方向修复。')
    if(pendingHome){throw new Error('有一条 AI Chat 消息待确认，请先处理后再重新生成方向。')}
    if(!isCharacterDirection(input.direction))throw new Error('未知的角色方向。')
    submittingDirector.current=true;setSending(true);setAssetSkillSending(true);setError('')
    try{
      const active=directorTarget?.projectId===projectId&&directorTarget.canvasId===input.canvasId?directorTarget:undefined
      const next=await submitDirector(user.id,{projectId,canvasId:input.canvasId,conversationId:active?.conversationId,
        directSkill:{skill:'character-multiview',canvas_id:input.canvasId,direction:input.direction,
          source_canvas_object_id:input.sourceCanvasObjectId,source_asset_id:input.sourceAssetId,source_asset_version_id:input.sourceAssetVersionId,
          base_asset_id:input.outputAssetId,base_version_id:input.baseVersionId,character_group_id:input.groupId,repair_notes:input.notes.trim()}})
      openDirector(next);setDirectorRevision(value=>value+1)
      const signal=AbortSignal.timeout(20*60*1000),route=`${path}/conversations/${encodeURIComponent(next.conversationId)}` as `/api/v1/${string}`
      for(;;){
        const detail=await apiClient.get<{runs:Array<{id:string;jobState:string;status:string}>}>(route,signal)
        const run=detail.runs.find(item=>item.id===next.runId)
        if(run&&['completed','failed','cancelled','paused','outcome_unknown'].includes(run.jobState)){
          if(run.jobState!=='completed')throw new Error(`方向修复任务${({failed:'失败',cancelled:'已取消',paused:'已暂停',outcome_unknown:'结果待核对'} as Record<string,string>)[run.jobState]??run.jobState}。请在 AI Chat 中查看执行记录。`)
          await openCanvas(input.canvasId);return
        }
        await new Promise(resolve=>setTimeout(resolve,1500))
      }
    }catch(reason){setError(reason instanceof Error?reason.message:'方向修复任务失败。');throw reason}
    finally{submittingDirector.current=false;setSending(false);setAssetSkillSending(false)}
  }
  const adoptCharacterDirection=async(input:{canvasId:string;groupId:string;outputAssetId:string;direction:string;versionId:string})=>{
    if(!user||!canDirect)throw new Error('当前用户没有采用方向候选的权限。')
    const {asset}=await apiClient.get<{asset:AssetRecord;versions:AssetVersionRecord[]}>(`${path}/assets/${encodeURIComponent(input.outputAssetId)}` as `/api/v1/${string}`)
    await apiClient.post(`${path}/assets/${encodeURIComponent(input.outputAssetId)}/versions/${encodeURIComponent(input.versionId)}/select` as `/api/v1/${string}`,
      {expectedRevision:asset.revision,canvasId:input.canvasId,groupId:input.groupId,direction:input.direction},`character-direction-select:${input.groupId}:${input.direction}:${input.versionId}`)
    await openCanvas(input.canvasId)
  }
  const requestProjectDeletion=async(id:string)=>{
    try{await apiClient.delete(`/api/v1/projects/${encodeURIComponent(id)}`)}
    catch(reason){
      if(reason instanceof ApiClientError&&reason.code==='PROJECT_DELETE_RESTRICTED')throw reason
      throw Error('无法提交删除请求。请刷新项目列表后重试。',{cause:reason})
    }
    if(id===projectId){requestEpoch.current++;setBusy(false);setError('');setEditingProject(false)}
    setProjects(current=>current.map(item=>item.id===id?{...item,deletionState:'pending'}:item))
  }

  const deleteProject=(opener:HTMLElement,target=project)=>{
    if(!target||target.role!=='owner')return
    setDanger({title:`永久删除「${target.name}」？`,
      description:'项目内的所有画布、Workflow、资产和专属云端文件都会被永久清除，无法恢复。其他项目共用的文件不受影响。',
      confirmLabel:'永久删除',busyLabel:'正在提交…',retryLabel:'重试',opener,
      run:()=>requestProjectDeletion(target.id)})
  }

  const retryProjectDeletion=()=>{
    if(!project||busy)return
    setBusy(true)
    void requestProjectDeletion(project.id).catch(reason=>{setError(reason.message);setBusy(false)})
  }

  const controlAgentRun=(taskId:string,runId:string,action:'pause'|'resume'|'cancel')=>void mutate(async()=>{await apiClient.post(`${path}/runs/${encodeURIComponent(runId)}/control` as `/api/v1/${string}`,{action});await loadAgentTask(taskId)})
  const loadAgentTask=useCallback(async(taskId:string)=>{const epoch=requestEpoch.current;try{const [detail,invocations]=await Promise.all([apiClient.get<{task:Record<string,unknown>;plan:Record<string,unknown>|null;runs:Record<string,unknown>[];planDetail?:ReviewPlanDetail|null;reviewValidation?:ReviewValidation}>(`${path}/tasks/${encodeURIComponent(taskId)}` as `/api/v1/${string}`),apiClient.get<{invocations:Record<string,unknown>[]}>(`${path}/tasks/${encodeURIComponent(taskId)}/invocations` as `/api/v1/${string}`)]);if(epoch===requestEpoch.current)setTaskDetails(current=>({...current,[taskId]:{...detail,invocations:invocations.invocations}}))}catch(reason){if(epoch===requestEpoch.current){
    setTaskDetails(current=>current[taskId]?{...current,[taskId]:{...current[taskId],reviewValidation:undefined}}:current)
    setError(reason instanceof Error?reason.message:'读取任务失败。')
  }}},[path])
  useEffect(()=>{if(tab!=='agent'||!taskSelection)return;const timer=setInterval(()=>void loadAgentTask(taskSelection),1500);return()=>clearInterval(timer)},[tab,taskSelection,loadAgentTask])
  const saveWorkflow=(row:Record<string,unknown>)=>{if(row.kind!=='detail'||!['owner','editor'].includes(project?.role??''))return;const name=workflowNames[String(row.id)]?.trim();if(!name)return;void mutate(()=>apiClient.patch(`${path}/workflows/definitions/${encodeURIComponent(String(row.id))}` as `/api/v1/${string}`,{expectedRevision:row.revision,name}))}

  const overview=data as {project?:Project;context?:{description:string;visualStyle:string;constraints:string[]}}|null
  const context=tab==='overview'?overview?.context:null
  const fields=contextDraft??{description:context?.description??'',visualStyle:context?.visualStyle??'',constraints:context?.constraints.join('\n')??''}
  const canManageProject=project?.role==='owner'||project?.role==='admin'
  const updateProject=()=>{
    if(!overview?.project||!context||!canManageProject)return
    const payload={
      expectedRevision:overview.project.revision,name:newName.trim()||overview.project.name,
      description:fields.description,visualStyle:fields.visualStyle,
      constraints:fields.constraints.split('\n').map(line=>line.trim()).filter(Boolean),
    }
    void mutate(async()=>{
      await apiClient.patch(`${path}` as `/api/v1/${string}`,payload)
      setNewName('');setContextDraft(null);setEditingProject(false)
    })
  }
  const openCanvas=useCallback(async(id:string)=>{const epoch=requestEpoch.current;setBusy(true);setError('');try{const value=await apiClient.get<ConnectionCanvas>(`${path}/canvases/${encodeURIComponent(id)}` as `/api/v1/${string}`);if(epoch===requestEpoch.current)setCanvas(current=>current?.document.id===value.document.id&&current.document.revision>value.document.revision?current:value)}catch(reason){if(epoch===requestEpoch.current){if(reason instanceof ApiClientError&&reason.status===401)resetSession();else setError(reason instanceof Error?reason.message:'读取画布失败。')}}finally{if(epoch===requestEpoch.current)setBusy(false)}},[path,resetSession])
  useEffect(()=>{
    if(checkingSession||tab!=='canvas'||directorCanvas?.projectId!==projectId||workflowCanvasTarget.current===directorCanvas.canvasId)return
    const canvasId=directorCanvas.canvasId
    const epoch=requestEpoch.current
    const controller=new AbortController()
    apiClient.get<ConnectionCanvas>(`${path}/canvases/${encodeURIComponent(canvasId)}` as `/api/v1/${string}`,controller.signal)
      .then(value=>{if(epoch===requestEpoch.current)setCanvas(current=>current?.document.id===value.document.id&&current.document.revision>value.document.revision?current:value)})
      .catch(reason=>{
        if(controller.signal.aborted||epoch!==requestEpoch.current)return
        if(reason instanceof ApiClientError&&reason.status===401)resetSession()
        else setError(reason instanceof Error?reason.message:'读取画布失败。')
      })
    return ()=>controller.abort()
  },[checkingSession,tab,directorCanvas?.projectId,directorCanvas?.canvasId,projectId,path,authEpoch,resetSession])
  const availableCanvases=tab==='canvas'?(data as {canvases?:CanvasDocument[]}|null)?.canvases:undefined
  const firstCanvasId=availableCanvases?.[0]?.id
  const provisionCanvas=useCallback(async()=>{
    const epoch=requestEpoch.current
    try{
      const created=await apiClient.post<CanvasDocument>(`${path}/canvases` as `/api/v1/${string}`,{},`canvas-entry:${projectId}`)
      if(epoch===requestEpoch.current)await openCanvas(created.id)
    }catch(reason){if(epoch===requestEpoch.current)setError(reason instanceof Error?reason.message:'创建画布失败。')}
  },[path,projectId,openCanvas])
  useEffect(()=>{
    if(checkingSession||directorCanvas||canvas||error||!availableCanvases)return
    if(workflowCanvasTarget.current)void openCanvas(workflowCanvasTarget.current)
    else if(firstCanvasId)void openCanvas(firstCanvasId)
    else if(canDirect)void provisionCanvas()
  },[checkingSession,availableCanvases,firstCanvasId,directorCanvas,canvas,error,openCanvas,canDirect,provisionCanvas])
  const waitForCanvas=tab==='canvas'&&!!project&&!activeDeletion&&canvas?.document.projectId!==project.id&&
    (!availableCanvases||!!firstCanvasId||canDirect||!!directorCanvas||!!workflowCanvasTarget.current)
  const waitForProjectData=!!project&&!activeDeletion&&['overview','assets','agent','reviews','exports'].includes(tab)&&
    (data===null||(tab==='assets'&&!!assetTarget&&!assetData))
  const libraryFailed=tab==='library'&&Boolean(library.error)
  const awaitingRouteData=waitForCanvas||waitForProjectData||(tab==='library'&&!library.loaded)
  const routeReadFailed=((waitForCanvas||waitForProjectData)&&Boolean(error))||libraryFailed
  useEffect(()=>{
    if(startup!=='route')return
    if(routeReadFailed){
      if(libraryFailed&&library.expired){resetSession();return}
      if(libraryFailed)setError(library.error)
      setStartup('error')
    }else if(directCanvas||(tab==='canvas'&&canvas))finishStartup()
  },[startup,routeReadFailed,libraryFailed,library.error,library.expired,directCanvas,tab,canvas,finishStartup,resetSession])
  const displayedCanvasId=canvas?.document.id
  useEffect(()=>{
    if(tab!=='canvas'||!projectId||!displayedCanvasId)return
    const route=readWorkspaceLocation()
    if(!route||route.tab==='canvas')writeWorkspaceLocation({tab:'canvas',projectId,canvasId:displayedCanvasId},true)
  },[tab,projectId,displayedCanvasId])
  const updateCanvas=useCallback(async(next?:ConnectionCanvas)=>{
    if(next)setCanvas(current=>current?.document.id===next.document.id&&current.document.revision<=next.document.revision?next:current)
    else if(displayedCanvasId)await openCanvas(displayedCanvasId)
  },[displayedCanvasId,openCanvas])
  const refreshDirectorCanvas=useCallback(()=>{
    if(directorCanvas?.projectId===projectId)void openCanvas(directorCanvas.canvasId)
  },[directorCanvas,projectId,openCanvas])
  const openAsset=useCallback(async(id:string,readOnly=false,versionId?:string)=>{const epoch=requestEpoch.current;setBusy(true);setError('');try{const value=await apiClient.get(`${path}/assets/${encodeURIComponent(id)}` as `/api/v1/${string}`) as {asset:AssetRecord;versions:AssetVersionRecord[];versionMaterials?:Record<string,ServerMaterial[]>};if(epoch!==requestEpoch.current)return;if(readOnly&&value.asset.deletedAt)throw new Error('资产已移入垃圾箱。');if(versionId&&!value.versions.some(item=>item.id===versionId))throw new Error('此固定版本不可用。');setEditingAsset(false);setViewVersion(versionId??'');setMaterialDraft(null);setAssetData(value);setAssetName(value.asset.name);setAssetDescription(value.asset.description??'');setAssetTags((value.asset.tags??[]).join(', '));setAssetVersionMaterials(value.versionMaterials??{})}catch(reason){if(epoch===requestEpoch.current){if(reason instanceof ApiClientError&&reason.status===401)resetSession();else setError(reason instanceof Error?reason.message:'读取资产失败。')}}finally{if(epoch===requestEpoch.current)setBusy(false)}},[path,resetSession])
  useEffect(()=>{if(tab==='assets'&&assetTarget?.projectId===projectId)void openAsset(assetTarget.id,true,assetTarget.versionId)},[tab,assetTarget,projectId,authEpoch,openAsset])
  const saveAsset=()=>{if(!assetData)return;void mutate(async()=>{await apiClient.patch(`${path}/assets/${encodeURIComponent(assetData.asset.id)}` as `/api/v1/${string}`,{expectedRevision:assetData.asset.revision,name:assetName,description:assetDescription,tags:assetTags.split(',').map(tag=>tag.trim()).filter(Boolean)});invalidateCanvasResourceCache(projectId);await openAsset(assetData.asset.id)})}
  const toggleAssetTrash=()=>{if(!assetData)return;void mutate(async()=>{const route=`${path}/assets/${encodeURIComponent(assetData.asset.id)}${assetData.asset.deletedAt?'/restore':''}` as `/api/v1/${string}`;if(assetData.asset.deletedAt)await apiClient.post(route,{expectedRevision:assetData.asset.revision});else {await apiClient.delete(route,{expectedRevision:assetData.asset.revision});const id=assetData.asset.id;const scope=projectId;const assetRoute=`${path}/assets/${encodeURIComponent(id)}` as `/api/v1/${string}`;undoToast.notify('已移入垃圾箱',async()=>{const fresh=await apiClient.get<{asset:AssetRecord}>(assetRoute);await apiClient.post(`${assetRoute}/restore`,{expectedRevision:fresh.asset.revision});invalidateCanvasResourceCache(scope);await openAsset(id)})}invalidateCanvasResourceCache(projectId);await openAsset(assetData.asset.id)})}
  const uploadRoute=(id:string)=>`/api/v1/projects/${encodeURIComponent(projectId)}/storage/uploads/${encodeURIComponent(id)}` as const
  const clearUpload=()=>{setUploadId('');setUploadFile(null);setUploadProgress(null)}
  const uploadOptions=():UploadOptions=>({
    file:uploadFile,id:uploadId,epoch:requestEpoch.current,currentEpoch:()=>requestEpoch.current,
    storage:`${path}/storage/uploads` as `/api/v1/${string}`,route:uploadRoute,
    post:(route,body)=>apiClient.post(route,body),remove:(route,body)=>apiClient.delete(route,body),
    clear:clearUpload,reload:loadTab,busy:setBusy,error:setError,progress:setUploadProgress,
    phase:setUploadPhase,remember:setUploadId,
  })
  const uploadMaterial=()=>uploadController.current.upload(uploadOptions())
  const cancelUpload=(id:string)=>uploadController.current.cancel(uploadOptions(),id)
  const cleanupUpload=(id:string)=>void mutate(()=>apiClient.post(`${path}/storage/uploads/${encodeURIComponent(id)}/cleanup` as `/api/v1/${string}`,{}))
  const openMaterial=(material:ServerMaterial)=>{void (async()=>{setError('');try{
    const url=await getMaterialDisplayUrl(material)
    setPreview({url,material})
  }catch(reason){
    if(reason instanceof DOMException&&reason.name==='AbortError')return
    setError(reason instanceof Error?reason.message:'无法预览此文件。')
  }})()}
  const downloadMaterial=(material:ServerMaterial)=>{void (async()=>{setError('');try{const result=await apiClient.get<{url:string}>(`${path}/storage/materials/${encodeURIComponent(material.materialId)}/download` as `/api/v1/${string}`);window.open(result.url,'_blank','noopener,noreferrer')}catch(reason){setError(reason instanceof Error?reason.message:'下载链接获取失败。')}})()}
  const deleteMaterial=(material:ServerMaterial)=>{
    materialDangerMenu.current=material.materialId
    const opener=document.getElementById(`server-material-menu-${material.materialId}`)
    setDanger({title:'删除素材？',description:`将删除「${material.originalFileName}」。此操作不可撤销。已关联到资产版本的文件不能删除。`,confirmLabel:'删除素材',opener,
      run:async()=>{
        await apiClient.delete(`${path}/storage/materials/${encodeURIComponent(material.materialId)}` as `/api/v1/${string}`,{})
        invalidateMaterialPreview(material.projectId,material.materialId)
        await loadTab()
      }})
  }
  const confirmPromotion=async(executionId:string,outputId:string)=>{
    const state=promotionStateRef.current[outputId]
    if(state?.status!=='confirming'||state.checking)return
    setPromotionState(outputId,{status:'confirming',checking:true})
    try{
      const {assetId}=await apiClient.get<{assetId:string|null}>(outputPromotionPath(path,executionId,outputId))
      if(assetId)invalidateCanvasResourceCache(projectId)
      setPromotionState(outputId,assetId?{status:'succeeded',assetId}:{status:'confirming',checking:false})
    }catch{setPromotionState(outputId,{status:'confirming',checking:false})}
  }
  const promoteOutput=async(executionId:string,outputId:string,name:string)=>{
    if(!name)return
    const route=outputPromotionPath(path,executionId,outputId)
    const current=promotionStateRef.current[outputId]
    if(current?.status==='succeeded')return
    if(current?.status==='confirming'){await confirmPromotion(executionId,outputId);if(promotionStateRef.current[outputId]?.status==='succeeded')return;throw Error('保存待确认')}
    if(current?.status==='submitting')throw Error('正在保存')
    setPromotionState(outputId,{status:'submitting'})
    try{
      const saved=await apiClient.post<{asset:{id:string}}>(route,{outputId,name},undefined,{timeoutMs:60_000})
      if(!saved?.asset?.id)throw new Error('Missing asset identity')
      invalidateCanvasResourceCache(projectId)
      setPromotionState(outputId,{status:'succeeded',assetId:saved.asset.id})
    }catch(reason){
      if(reason instanceof ApiClientError&&reason.status>0&&!['INVALID_RESPONSE','HTTP_ERROR','INTERNAL_ERROR','INTERNAL','UNAVAILABLE'].includes(reason.code)&&![502,504].includes(reason.status)){
        setPromotionState(outputId,{status:'failed',message:imagePromotionFailure(reason.code)??promotionFailureMessages[reason.code]??'图片保存失败，请检查资产后再重试。'})
      }else{
        setPromotionState(outputId,{status:'confirming',checking:false})
        await confirmPromotion(executionId,outputId)
      }
      if(promotionStateRef.current[outputId]?.status!=='succeeded')throw reason
    }
  }
  function openCanvasPromotionAsset(scopeId:string,target:PromotedAsset){
    const fromDraft=activeDraftRef.current===scopeId
    if(fromDraft&&directCanvas?.document.projectId===scopeId){
      const {updatedAt}=directCanvas.document
      setDrafts(current=>current.some(item=>item.id===scopeId)?current:[
        {id:scopeId,name:'未命名创作',revision:1,role:'owner',updatedAt},...current,
      ])
      selectDraft(null)
    }
    if(projectId!==scopeId)selectProject(scopeId,!fromDraft)
    showTab('assets',false,{projectId:scopeId})
    const linked={projectId:scopeId,id:target.assetId,versionId:target.versionId}
    setPromotedAssetLocation(linked)
    setAssetTarget(linked)
  }
  function openProjectAsset(id:string){
    showTab('assets')
    setAssetTarget({projectId,id})
  }
  function openOutputCard(id:string){
    setActiveOutputCard({projectId,id})
    showTab('output')
  }
  const renderWorkflowPromotions=(executionId:string,run:RunDetail)=><WorkflowOutputRows projectId={projectId} run={run} key={JSON.stringify([executionId,workflowOutputRefresh])} executionId={executionId}
    path={path} userId={user?.id??''}
    onPromote={promoteOutput}
    onCardAdded={canDirect?openOutputCard:undefined}/>
  const matchesAssetCategory=(asset:AssetRecord)=>assetCategory==='all'||classifyProjectAsset(asset)===assetCategory
  const projectAssets=(data as {assets?:AssetRecord[]}|null)?.assets
  const visibleAssets=tab==='assets'?projectAssets?.filter(matchesAssetCategory):undefined
  const filteredMaterials=assetCategory==='all'?materials:materials.filter(material=>classifyProjectAsset({
    name:material.originalFileName,mediaType:material.mediaType,
  })===assetCategory)
  const selectedAsset=tab==='assets'&&assetData&&matchesAssetCategory(assetData.asset)?assetData:null
  const firstVisibleAssetId=visibleAssets?.[0]?.id??''
  useEffect(()=>{
    if(tab!=='assets'||draftAssetScope||assetTarget||selectedAsset||busy||error||!firstVisibleAssetId)return
    const selectionKey=`${projectId}:${assetCategory}:${firstVisibleAssetId}`
    if(autoSelectedAssetKey.current===selectionKey)return
    autoSelectedAssetKey.current=selectionKey
    void openAsset(firstVisibleAssetId)
  },[tab,draftAssetScope,assetTarget,selectedAsset,busy,error,firstVisibleAssetId,projectId,assetCategory,openAsset])
  useEffect(()=>{if(tab!=='assets')autoSelectedAssetKey.current=''},[tab,projectId])
  const activeVersion=selectedAsset?.versions.find(version=>version.id===(viewVersion||selectedAsset.asset.currentVersionId))??selectedAsset?.versions.at(-1)
  const savedFiles=activeVersion?assetVersionMaterials[activeVersion.id]:undefined
  const activeDraft=materialDraft?.assetId===selectedAsset?.asset.id&&materialDraft?.versionId===activeVersion?.id?materialDraft:null
  const linkedFiles=activeDraft?.files??savedFiles??[]
  const linkedMaterialIds=new Set(linkedFiles.map(file=>file.materialId))
  const visibleMaterials=linkedMaterialIds.size>0?[
    ...filteredMaterials.filter(material=>linkedMaterialIds.has(material.materialId)),
    ...filteredMaterials.filter(material=>!linkedMaterialIds.has(material.materialId)),
  ]:filteredMaterials
  const assetCategoryEmpty=!busy&&visibleAssets?.length===0&&visibleMaterials.length===0
  const linksChanged=!!activeDraft&&(linkedFiles.length!==savedFiles?.length||linkedFiles.some(file=>!savedFiles?.some(saved=>saved.materialId===file.materialId)))
  const canEditLinks=!!selectedAsset&&!selectedAsset.asset.deletedAt&&['owner','editor'].includes(project?.role??'')
  const updateLinkedFiles=(files:ServerMaterial[])=>{
    if(selectedAsset&&activeVersion)setMaterialDraft({assetId:selectedAsset.asset.id,versionId:activeVersion.id,files})
  }
  const saveLinkedFiles=()=>{
    if(!path||!selectedAsset||!activeVersion||!linksChanged||!linkedFiles.length)return
    const asset=selectedAsset.asset
    void mutate(async()=>{
      await apiClient.post(`${path}/assets/${encodeURIComponent(asset.id)}/versions/material-set`,{
        expectedRevision:asset.revision,materialId:linkedFiles[0].materialId,materialIds:linkedFiles.map(file=>file.materialId),
        changeNote:`基于 v${activeVersion.versionNumber} 更新关联素材`,source:{kind:'manual'},
      })
      invalidateCanvasResourceCache(projectId)
      await openAsset(asset.id)
    })
  }
  const linkedPreview=linkedPreviewState?.actorScope===`${user?.id}:${authEpoch}`&&linkedPreviewState.material.projectId===projectId?linkedPreviewState:null
  const previewLinkedFile=async(material:ServerMaterial,opener:HTMLElement)=>{
    if(!path)return
    const pending={material,opener,actorScope:`${user?.id}:${authEpoch}`}
    if(['text/plain','text/markdown'].includes(material.mediaType)&&typeof material.content==='string'){
      setLinkedPreview({...pending,text:material.content})
      return
    }
    setLinkedPreview(pending)
    try{
      const url=await getMaterialDisplayUrl(material)
      let text:string|undefined
      if(['text/plain','text/markdown'].includes(material.mediaType)){
        const response=await fetch(url)
        if(!response.ok)throw Error('读取文本预览失败')
        text=await response.text()
      }
      setLinkedPreview(current=>current===pending?{...pending,url,text}:current)
    }catch(reason){
      setLinkedPreview(current=>current===pending?{...pending,error:reason instanceof Error?reason.message:'无法预览此文件'}:current)
    }
  }
  const materialVersions=new Map<string,number[]>()
  for(const version of selectedAsset?.versions??[]){
    for(const material of assetVersionMaterials[version.id]??[]){
      const versions=materialVersions.get(material.materialId)??[]
      versions.push(version.versionNumber)
      materialVersions.set(material.materialId,versions)
    }
  }
  const infoVersions=materialLinkInfo?materialVersions.get(materialLinkInfo.materialId)??[]:[]
  const infoIsLinked=!!materialLinkInfo&&linkedMaterialIds.has(materialLinkInfo.materialId)
  const infoHasDraft=!!(materialLinkInfo&&activeVersion&&activeDraft&&
    infoIsLinked!==!!savedFiles?.some(file=>file.materialId===materialLinkInfo.materialId))
  useEffect(()=>{
    if(tab!=='assets'||!location.hash.startsWith('#material-'))return
    const material=document.getElementById(location.hash.slice(1))
    if(!material)return
    material.focus({preventScroll:true})
    material.scrollIntoView({block:'center'})
  },[tab,materials])
  const visiblePreview=preview&&visibleMaterials.some(material=>material.materialId===preview.material.materialId)?preview:null

  const switchWithLinkConfirmation = (
    destination: '资产' | '版本',
    opener: HTMLElement | null,
    change: () => void | Promise<void>,
  ) => {
    if (!linksChanged) {
      void change()
      return
    }
    setDanger({
      title: '放弃未保存的关联调整？',
      description: `切换${destination}后，当前的关联调整将丢失。`,
      confirmLabel: '放弃并切换',
      opener,
      run: async () => { await change() },
    })
  }

  const renderData=()=>{
    if(tab==='exports')return null
    if(busy&&!(tab==='assets'&&visibleAssets))return <div className="server-empty" role="status">正在读取服务端数据…</div>
    if(tab==='assets')return visibleAssets?.length?<div className="server-records server-asset-list" aria-label="项目资产">
      {visibleAssets.map(asset=><button key={asset.id} type="button"
        className="server-asset-row" disabled={busy} aria-pressed={assetData?.asset.id===asset.id}
        onClick={event=>{
          if(assetData?.asset.id===asset.id)return
          switchWithLinkConfirmation('资产', event.currentTarget, () => openAsset(asset.id))
        }}>
        <strong title={asset.name}>{asset.name}</strong><span>版本 {asset.revision}</span>
      </button>)}
      {assetNextCursor&&<Button variant="outline" className="ui-button" disabled={loadingAssetPage} onClick={()=>void loadMoreAssets()}>{loadingAssetPage?'正在加载…':'加载更多资产'}</Button>}
    </div>:!error&&visibleMaterials.length>0?<EmptyState compact title="暂无关联资产"/>:null
    if(!data)return error?null:<EmptyState title={tab==='reviews'?'暂无审核记录':'暂无记录'}/>
    const collection=(data as Record<string,unknown>)[({canvas:'canvases',assets:'assets',tasks:'tasks',workflows:'definitions',reviews:'reviews',exports:'exports'} as Record<string,string>)[tab]]
    if(!Array.isArray(collection))return <pre className="server-json">{JSON.stringify(data,null,2)}</pre>
    if(!collection.length)return <EmptyState title={tab==='reviews'?'暂无审核记录':'暂无记录'}/>
    return <div className="server-records">{collection.map((item,index)=>{const row=item as Record<string,unknown>;const title=String(row.name??row.id??row.status??`记录 ${index+1}`);return <details className="server-record" key={String(row.id??index)}><summary><strong>{title}</strong><span>{String(row.status??row.role??`rev ${row.revision??'—'}`)}</span></summary>{tab==='canvas'?<div className="server-canvas-actions"><p>revision {String(row.revision??'—')} · {Array.isArray(row.objectIds)?row.objectIds.length:0} objects</p><Button className="ui-button" onClick={()=>{
      if(directorCanvas?.canvasId!==row.id){setDirectorCanvas(null);setDirectorTarget(null);clearDirectorTarget(user!.id)}
      void openCanvas(String(row.id))
    }}>打开画布</Button></div>:tab==='workflows'?row.kind!=='detail'?<p className="server-workflow-summary">只读摘要 · Revision {String(row.revision)}</p>:<div className="server-workflow-edit"><label>Definition 名称<input value={workflowNames[String(row.id)]??String(row.name??'')} onChange={event=>setWorkflowNames(current=>({...current,[String(row.id)]:event.target.value}))} disabled={!['owner','editor'].includes(project?.role??'')}/></label>{['owner','editor'].includes(project?.role??'')&&<Button className="ui-button" onClick={()=>saveWorkflow(row)}>保存名称</Button>}<pre>{JSON.stringify({revision:row.revision,nodes:row.nodes,edges:row.edges},null,2)}</pre></div>:<pre>{JSON.stringify(row,null,2)}</pre>}</details>})}</div>
  }
  const renderAgentTasks=()=>{
    const rows=((data as {tasks?:Record<string,unknown>[]} | null)?.tasks??[])
    return <div className="server-agent-tasks">
      {!rows.length?<EmptyState title="暂无任务"/>:rows.map((row,index)=>{const id=String(row.id),detail=taskDetails[id],plan=detail?.plan,revision=Number(plan?.revision??0),status=String(plan?.status??'draft'),latestRunId=String((detail?.task.latestRunId as string|undefined)??''),latestRun=detail?.runs.find(run=>run.id===latestRunId),runState=String(latestRun?.status??''),elapsed=latestRun?formatRunElapsed(latestRun):null,unresolved=detail?.invocations.some(invocation=>['pending','outcome_unknown'].includes(String(invocation.status)))??false;return <details className="server-record" key={id} open={taskSelection===id} onToggle={event=>{if((event.currentTarget as HTMLDetailsElement).open){setTaskSelection(id);if(!taskDetails[id])void loadAgentTask(id)}}}><summary><strong>{String(row.intent??`任务 ${index+1}`)}</strong><span>{unresolved?'outcome_unknown':runState||status}</span></summary><div className="server-agent-task-detail"><p>{id}</p>{unresolved&&<p role="status">模型或工具调用结果待核对，系统不会自动重放。</p>}{detail?.planDetail&&detail.planDetail.steps?.every(step=>step.input&&Array.isArray(step.dependsOn))&&<TaskPlanReview
        path={`${path}/tasks/${encodeURIComponent(id)}` as `/api/v1/${string}`} detail={detail.planDetail} revision={revision} pending={status==='awaiting_confirmation'} runStatus={runState} invocations={detail.invocations.filter(item=>item.taskRunId===latestRunId)}
        editable={status==='awaiting_confirmation'&&!unresolved&&!detail.runs.length&&['owner','editor'].includes(project?.role??'')}
        isCreator={detail.task.createdByUserId===user?.id} validation={detail.reviewValidation}
        onRefresh={()=>loadAgentTask(id)}/>}{detail?.plan?.status==='draft'&&!unresolved&&['owner','editor'].includes(project?.role??'')&&<Button className="ui-button" disabled={busy} onClick={()=>void mutate(async()=>{await apiClient.post(`${path}/tasks/${encodeURIComponent(id)}/plan` as `/api/v1/${string}`,{runtimeMode:'tokenbox'});await loadAgentTask(id)})}>生成计划</Button>}{detail?.plan?.status==='draft'&&!unresolved&&['owner','editor'].includes(project?.role??'')&&<Button className="ui-button" disabled={busy} onClick={()=>void mutate(async()=>{
          await apiClient.post(`${path}/tasks/${encodeURIComponent(id)}/plan` as `/api/v1/${string}`,{runtimeMode:'mock'})
          await loadAgentTask(id)
        })}>生成模拟计划</Button>}{latestRun&&<Button className="ui-button" onClick={()=>void loadAgentTask(id)}>刷新执行状态</Button>}{latestRun&&['owner','editor'].includes(project?.role??'')&&['pending','running'].includes(runState)&&<><Button className="ui-button" onClick={()=>controlAgentRun(id,latestRunId,'pause')}>暂停</Button><Button className="ui-button danger" onClick={()=>controlAgentRun(id,latestRunId,'cancel')}>取消</Button></>}{latestRun&&['owner','editor'].includes(project?.role??'')&&runState==='paused'&&!unresolved&&<Button className="ui-button" onClick={()=>controlAgentRun(id,latestRunId,'resume')}>继续</Button>}{elapsed&&<p className="server-agent-elapsed">执行耗时 · {elapsed}</p>}{latestRun&&Array.isArray(latestRun.steps)&&<ol>{(latestRun.steps as {id:string;title:string;status:string}[]).map(step=><li key={step.id}>{step.title} · {step.status}</li>)}</ol>}{detail?.invocations.length>0&&<details><summary>Invocation ({detail.invocations.length})</summary>{detail.invocations.map(invocation=>{const output=invocation.output as {kind?:string;assetId?:string}|undefined;return <div className="server-agent-invocation" key={String(invocation.id)}><p>{String(invocation.name)} · {String(invocation.status)}{invocation.provider?` · ${String(invocation.provider)}`:''}</p>{invocation.status==='succeeded'&&output?.kind==='asset_version'&&output.assetId&&<Button className="ui-button" onClick={()=>openProjectAsset(output.assetId!)}>查看生成资产</Button>}</div>})}</details>}</div></details>})}
    </div>
  }
  if(startup==='error')return <main className="workspace-route-not-found"><section role="alert">
    <h1>无法载入工作区</h1><p>{error}</p>
    <Button type="button" onClick={()=>void refresh(true)}>重试</Button>
    {user&&<a href="/?view=projects">返回项目列表</a>}
  </section></main>
  const restoringRoute=startup==='route'
  if(checkingSession||(restoringRoute&&(awaitingRouteData||routeReadFailed)))return <WorkspaceLoading/>
  if(!user)return <main className="server-auth-shell"><section className="server-auth-card"><a className="server-brand" href="/"><img src="/assets/forge-mark.svg?v=d578c96" alt=""/>FORGE AI</a><h1>{authMode==='login'?'登录工作区':'创建账号'}</h1><form onSubmit={submitAuth} className="server-form"><label>{localLogin?'账号或邮箱':'邮箱'}<input type={localLogin?'text':'email'} autoComplete={localLogin?'username':'email'} value={email} onChange={event=>setEmail(event.target.value)} required/></label>{authMode==='register'&&<label>显示名称<input autoComplete="name" value={displayName} onChange={event=>setDisplayName(event.target.value)} required/></label>}<label>密码<input type="password" autoComplete={authMode==='login'?'current-password':'new-password'} value={password} onChange={event=>setPassword(event.target.value)} minLength={authMode==='register'?6:1} required/></label>{error&&<p className="server-error" role="alert">{error}</p>}<Button disabled={busy} className="ui-button primary">{busy?'请稍候…':authMode==='login'?'登录':'注册'}</Button></form><button className="server-text-button" onClick={()=>{setError('');setAuthMode(authMode==='login'?'register':'login')}}>{authMode==='login'?'创建新账号':'已有账号？登录'}</button></section></main>
  if(directCanvas)return <Suspense fallback={<WorkspaceLoading/>}><DirectCanvas key={directCanvas.document.id} data={directCanvas} actorId={user.id} authEpoch={authEpoch}
    onBack={leaveDraft} onOpenAsset={target=>openCanvasPromotionAsset(directCanvas.document.projectId,target)} onSaved={async next=>{
      if(activeDraftRef.current!==next.document.id)return
      setDirectCanvas(current=>current&&current.document.id===next.document.id&&current.document.revision<=next.document.revision?next:current)
    }}/></Suspense>
  if(waitForCanvas&&!error)return <WorkspaceLoading/>
  if(tab==='canvas'&&canvas&&project&&!activeDeletion&&canvas.document.projectId===project.id){
    const retryCanvasChat=!sending&&pendingHome?.projectId===projectId
    const startNewConversation=()=>{
      if(sending||assetSkillSending||submittingDirector.current||readDirectorSubmission(user.id)){
        setError('请先完成当前消息的发送。')
        return
      }
      clearDirectorTarget(user.id)
      setDirectorTarget(null)
      setHomePrompt('');setReferencedObject(null);setError('')
    }
    const history=<DirectorHistory compact projects={directorProjectScope} activeId={directorTarget?.conversationId}
      onOpen={next=>{
        const pending=readDirectorSubmission(user.id)
        if(sending||assetSkillSending||submittingDirector.current||(pending&&pending.conversationId!==next.conversationId)){setError('请先完成当前消息的发送。');return}
        openDirector(next)
      }} canManage={canDirect&&!sending&&!assetSkillSending} canDelete={id=>readDirectorSubmission(user.id)?.conversationId!==id} onChanged={(id,deleted)=>{
        if(deleted&&id===directorTarget?.conversationId){
          clearDirectorTarget(user.id)
          setDirectorTarget(null);setHomePrompt('');setReferencedObject(null)
        }
        setDirectorRevision(value=>value+1)
      }} refreshKey={directorRevision+authEpoch}/>
    const currentReference=referencedObject?.canvasId===canvas.document.id?referencedObject:null
    const assetSkillSourceReady=assetSkillSource?.projectId===projectId&&assetSkillSource.canvasId===canvas.document.id
    const aiToolItems=<>
      {!assetSkillSourceReady&&canDirect&&<DropdownMenu.Label className="canvas-tool-menu-hint">{assetSkillHint}</DropdownMenu.Label>}
      {assetSkills.map(skill=><DropdownMenu.Item key={skill}
        disabled={!canDirect||!assetSkillSourceReady||assetSkillSending||sending} onSelect={()=>void runCanvasAssetSkill(skill)}>
        {skillLabels[skill]}
      </DropdownMenu.Item>)}
    </>
    const composerOptions={canvasImages:directorCanvasImages(canvas.objects),onUploadReferenceImage:(file:File)=>uploadDirectorReference(projectId,file),commandModels:canvasAgentModels,toolItems:aiToolItems,referencedObject:currentReference,projectId,onReference:(object:ReferencedObject)=>setReferencedObject({...object,canvasId:canvas.document.id}),onClearReference:()=>setReferencedObject(null)}
    const director=<div className="server-director-panel" aria-label="Game Director">
          {directorTarget?.projectId===projectId?<DirectorThread {...composerOptions} canvasActions={directorCanvasActions} canvasSaveState={canvasSaveState} compact onNew={canDirect?startNewConversation:undefined} key={directorTarget.conversationId} active={directorTarget} userId={user.id} canWrite={canDirect} canManageProject={canManageProject}
            onSubmitted={()=>{setReferencedObject(null);setDirectorRevision(value=>value+1)}} onCompleted={refreshDirectorCanvas} onOpenExport={()=>navigate('export')} onOpenCanvas={()=>window.dispatchEvent(new CustomEvent('forge-open-playable-world'))} onProjectContextSynced={()=>{void refresh()}}/>
            :<><DirectorSessionBar onNew={canDirect?startNewConversation:undefined} disabled={sending||Boolean(retryCanvasChat)}/>
            <div className="canvas-agent-new">
              {!canDirect&&<p>当前项目为只读。</p>}
              {canDirect?<AgentComposer key={`${projectId}:${canvas.document.id}`} {...composerOptions} pendingOptions={retryCanvasChat?pendingHome:null}
                label="新对话需求" value={retryCanvasChat?submissionText(pendingHome):homePrompt} onChange={setHomePrompt} readOnly={retryCanvasChat} generating={sending}
                onSend={options=>sendDirectorPrompt(retryCanvasChat?submissionText(pendingHome):homePrompt,canvas.document.id,options)} disabled={sending||(!retryCanvasChat&&!homePrompt.trim())}
                sendLabel={sending?'发送中…':retryCanvasChat?'重试发送':'发送'}/>:null}
            </div></>}
    </div>
    const imageModel=agentModels?.projectId===projectId?agentModels.image:null
    const imageModelControl=<AgentOptionButton label="图像模型" value={modelChoice===imageModel&&imageModel?imageModel:'auto'} onValueChange={setModelChoice}
      options={[{value:imageModel||'auto',label:imageModel||'自动'}]}/>
    const onImageAction:NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onImageAction']=async(image,_action,prompt,includeReference=true)=>{
      if(submittingDirector.current||!canDirect)throw new Error('当前无法发送，请稍后重试。')
      submittingDirector.current=true
      try{
        const message=prompt??''
        const canvasId=canvas.document.id
        const next=await submitDirector(user.id,{projectId,canvasId,
          conversationId:directorTarget?.projectId===projectId&&directorTarget.canvasId===canvasId?directorTarget.conversationId:undefined,
          prompt:message,generationType:'image',imageCount:1,modelId:modelChoice===imageModel?imageModel??undefined:undefined,
          referenceObjectId:includeReference?image.id:undefined})
        openDirector(next);setDirectorRevision(value=>value+1)
        setReferencedObject(null)
      }finally{submittingDirector.current=false}
    }
    const onGenerateImage=async(prompt:string,referenceObjectId?:string)=>{
      if(submittingDirector.current||!canDirect)throw new Error('当前无法发送，请稍后重试。')
      submittingDirector.current=true
      try{
        const next=await submitDirector(user.id,{projectId,canvasId:canvas.document.id,prompt,generationType:'image',imageCount:1,modelId:imageModel??undefined,referenceObjectId})
        openDirector(next)
      }finally{
        submittingDirector.current=false
        setDirectorRevision(value=>value+1)
      }
    }
    const pendingGeneration=pendingDirector?.projectId===projectId&&pendingDirector.canvasId===canvas.document.id
      ?pendingDirector.output?.targetId:undefined
    const recoverGeneration=async()=>{
      const pending=readDirectorSubmission(user.id)
      if(!pending?.output?.targetId||pending.projectId!==projectId||pending.canvasId!==canvas.document.id)
        throw new Error('没有待确认的生成任务。')
      if(submittingDirector.current)throw new Error('正在确认提交结果。')
      submittingDirector.current=true
      try{
        const next=await submitDirector(user.id,pending)
        openDirector(next)
        return next.runId
      }finally{
        submittingDirector.current=false
        setDirectorRevision(value=>value+1)
      }
    }
    const onGenerateOutput:NonNullable<NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onGenerateOutput']>=async(output,type,prompt)=>{
      if(submittingDirector.current||!canDirect)throw new Error('当前无法发送，请稍后重试。')
      const source=canvas.objects.find(object=>object.id===output.sourceId)
      if(!source&&!output.retryRunId)throw new Error('来源图层已不存在。')
      const view=source?canvasObjectView(source):undefined
      const context=view?.text?.trim().slice(0,2000)
      const input=output.targetId?(prompt||'根据已连接的来源生成结果。'):context?`${prompt.slice(0,9900)}\n\n来源图层内容：\n${context}`:prompt
      const referenceObjectId=!output.targetId&&type==='image'&&['image/png','image/jpeg','image/webp'].includes(view?.material?.mediaType??'')?source?.id:undefined
      submittingDirector.current=true
      try{
        const next=await submitDirector(user.id,{projectId,canvasId:canvas.document.id,prompt:input,generationType:type,output,referenceObjectId})
        openDirector(next)
        return next.runId
      }finally{submittingDirector.current=false;setDirectorRevision(value=>value+1)}
    }
    const navigate:ComponentProps<typeof CanvasWorkspaceView>['onNavigate']=page=>{
      const routes={dashboard:'home',projects:'projects',context:'overview',creative:'home',assets:'assets',workflow:'workflows',export:'exports',review:'reviews'} as const
      showTab(routes[page])
    }
    return <Suspense fallback={<WorkspaceLoading/>}><CloudCanvas directorCanvasActions={directorCanvasActions} onSaveStateChange={setCanvasSaveState} key={canvas.document.id} data={canvas} project={project} actorId={user.id} authEpoch={authEpoch} visualAnchors={visualAnchors}
      canEdit={canDirect} onAgentObjectSelect={onAgentObjectSelect} onAssetSkillSelection={onAssetSkillSelection} onSaved={updateCanvas} onOpenAsset={target=>openCanvasPromotionAsset(project.id,target)} onRefreshGenerationSources={async()=>{
        const fresh=await apiClient.get<ConnectionCanvas>(`/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvas.document.id)}`)
        await updateCanvas(fresh)
      }} onNavigate={navigate} onOutputAdded={openOutputCard} error={error} director={director} directorHistory={history} aiToolItems={aiToolItems}
      onRegenerateCharacterDirection={regenerateCharacterDirection} onAdoptCharacterDirection={adoptCharacterDirection}
      onTextToImage={(objectId,revision)=>requestCanvasTextImage(projectId,canvas.document.id,objectId,revision)}
      onImageAction={onImageAction} onRemoveBackground={(objectId,expectedRevision)=>apiClient.post<ConnectionCanvas>(
        `/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvas.document.id)}/objects/${encodeURIComponent(objectId)}/remove-background`,{expectedRevision},undefined,{timeoutMs:195_000})} onGenerateImage={onGenerateImage} onGenerateOutput={onGenerateOutput} pendingGeneration={pendingGeneration} onRecoverGeneration={recoverGeneration} imageModelControl={imageModelControl} openDirector={directorOpen} directorKey={directorTarget?.conversationId} onDirectorToggle={setDirectorOpen}/></Suspense>
  }
  async function signOut(){
    setSigningOut(true)
    try {
      await apiClient.post('/api/v1/auth/logout',{})
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error?reason.message:'退出失败，请重试。')
    } finally {setSigningOut(false)}
  }
  const workspaceEntries:WorkspaceEntry[]=[
    ...projects.map(project=>({...project,kind:'project' as const})),
    ...drafts.map(draft=>({...draft,kind:'draft' as const})),
  ].sort((a,b)=>Date.parse(b.lastActivityAt??b.updatedAt)-Date.parse(a.lastActivityAt??a.updatedAt))
  function openWorkspaceEntry(entry:WorkspaceEntry){
    if(entry.kind==='draft')void openDraft(entry.id)
    else if(entry.deletionState){selectProject(entry.id);showTab('overview',false,{projectId:entry.id})}
    else enterProject(entry.id)
  }
  return <>{restoringRoute&&<WorkspaceLoading/>}<div className="app-shell" style={restoringRoute?{display:'none'}:undefined}>
    <aside className={`sidebar ${sidebarOpen?'open':''}`} onKeyDown={event=>{if(event.key==='Escape')setSidebarOpen(false)}}>
      <div className="brand-row">
        <button className="brand" onClick={()=>showTab('home')} aria-label="FORGE AI Game Agent"><img src="/assets/forge-mark.svg?v=d578c96" alt=""/><img src="/assets/forge-wordmark.svg?v=d578c96" alt="FORGE AI"/></button>
        <button className="icon-btn mobile-only" onClick={()=>setSidebarOpen(false)} aria-label="关闭导航"><X size={18}/></button>
      </div>
      <nav className="nav-list home-nav server-global-nav" aria-label="全局导航">
        <div className="nav-group"><button className={`nav-item ${tab==='home'?'active':''}`} aria-current={tab==='home'?'page':undefined} onClick={()=>{if(tab==='home')setSidebarOpen(false);else showTab('home')}}><Sparkles size={17} aria-hidden="true"/><span>AI 导演</span></button></div>
        <div className="nav-group"><h2>创作</h2>
          <button className={`nav-item ${tab==='projects'||!globalView?'active':''}`} onClick={()=>showTab('projects')}><FolderKanban size={17}/><span>项目</span></button>
          <button className={`nav-item ${tab==='library'?'active':''}`} onClick={()=>showTab('library')}><Box size={17}/><span>资产库</span></button>
          <button className={`nav-item ${tab==='exports'?'active':''}`} onClick={()=>showTab('exports',true)}><ArrowDownToLine size={17}/><span>导出</span></button>
        </div>
        <div className="nav-group"><h2>灵感</h2>
          <button className={`nav-item ${tab==='community'?'active':''}`} onClick={()=>showTab('community')}><Layers3 size={17}/><span>创作者社区</span></button>
        </div>
      </nav>
      <div className="sidebar-bottom">
        <div className="user-avatar" aria-hidden="true">{Array.from(user.displayName||user.email)[0]?.toUpperCase()}</div>
        <div className="workspace-account" title={user.email}><strong>{user.displayName||user.email}</strong><small>{user.email}</small></div>
        <button className="icon-btn" type="button" disabled={signingOut} onClick={()=>void signOut()} aria-label="退出登录" title="退出登录"><LogOut size={16}/></button>
      </div>
    </aside>
    {sidebarOpen&&<button className="scrim" onClick={()=>setSidebarOpen(false)} aria-label="关闭导航"/>}
    <main className="main-area">
      <button className="icon-btn mobile-only mobile-nav-trigger" onClick={()=>setSidebarOpen(true)} aria-label="打开导航" aria-expanded={sidebarOpen}><Menu size={20}/></button>
      <div className={tab==='projects'?'page-content workspace-project-index':(fullWidthProjectView||tab==='library'||tab==='community')?'page-content workspace-full-width':'page-content'}>
      {error&&<div className="server-error" role="alert">{error}</div>}
      {tab==='assets'&&assetSecondaryError&&<p className="server-error" role="status">{assetSecondaryError}</p>}
      {restoringRoute&&(globalView&&tab!=='community'||activeDeletion||!globalView&&!project&&tab!=='members')&&
        <StartupRouteReady onReady={finishStartup}/>}
      {(tab==='home'||tab==='library')&&library.error&&<p className="server-error" role="status">{library.error}</p>}
      {tab==='home'&&pendingHome&&pendingHome.projectId!==projectId&&<p role="status" className="server-note">请切换回待确认消息所属的项目后重试。</p>}
      {tab==='home'&&<CreationHome projects={projects} entries={workspaceEntries} draftBusy={busy} projectId={projectId} assets={recentLibrary.assets} prompt={pendingHome?.projectId===projectId?submissionText(pendingHome):homePrompt}
        onTools={showTab} onPrompt={setHomePrompt} onSelect={id=>{if(id!==projectId)selectProject(id)}} onCreate={opener=>{newProjectOpener.current=opener;setNewProjectOpen(true)}} onEntry={openWorkspaceEntry} onDeleteProject={(id,opener)=>deleteProject(opener,projects.find(p=>p.id===id))} onAsset={enterAsset} sending={sending} sendDisabled={!canDirect||!!pendingHome&&pendingHome.projectId!==projectId} retrying={!sending&&pendingHome?.projectId===projectId} onSend={()=>void sendDirectorPrompt(homePrompt)}/>}
      <NewProjectDialog opener={newProjectOpener.current} open={newProjectOpen} onOpenChange={setNewProjectOpen} onCreate={createProject}/>
      {tab==='library'&&<GlobalAssetLibrary assets={library.assets} projects={projects} loaded={library.loaded} hasMore={Boolean(library.nextCursor)} loadingMore={library.loadingMore} onLoadMore={()=>void library.loadMore()} onAsset={enterAsset}/>}
      {tab==='projects'&&<section aria-labelledby="workspace-projects-title">
        <div className="workspace-page-heading">
          <h1 id="workspace-projects-title" ref={projectListHeading} tabIndex={-1}>项目</h1>
          <div className="button-row">
            <Button type="button" variant="outline" className="ui-button" disabled={busy} onClick={startDraft}><PenLine size={16} aria-hidden="true"/>即兴创作</Button>
            <Button type="button" className="ui-button primary" onClick={event=>{newProjectOpener.current=event.currentTarget;setNewProjectOpen(true)}}><Plus size={16} aria-hidden="true"/>新建项目</Button>
          </div>
        </div>
        {projectDeletionNotice&&<p role="status" className="server-note">项目已删除。</p>}
        <div className="workspace-project-grid">
          {!busy&&!error&&!workspaceEntries.length&&<EmptyState title="暂无项目或草稿"/>}
          {workspaceEntries.map(item=>{
            const draft=item.kind==='draft'
            const Icon=draft?PenLine:FolderKanban
            const updatedAt=item.lastActivityAt??item.updatedAt
            return <div key={item.kind+':'+item.id} className="workspace-project-card"><button className="workspace-project-tile" type="button"
              aria-label={draft?`草稿：${item.name}`:undefined} disabled={draft&&busy} onClick={()=>openWorkspaceEntry(item)}>
              <ProjectCover entry={item} className="workspace-project-preview"/>
              <div className="workspace-project-meta">
                <Icon size={16} aria-hidden="true"/>
                <div>
                  <strong>{item.name}</strong>
                  {item.deletionState?<small>{item.deletionState==='pending'?'删除中':'删除失败'}</small>:<time dateTime={updatedAt}>更新于 {new Date(updatedAt).toLocaleDateString('zh-CN')}</time>}
                </div>
              </div>
            </button>{draft&&<small>草稿</small>}{!draft&&projects.find(p=>p.id===item.id)?.role==='owner'&&<DropdownMenu.Root><DropdownMenu.Trigger asChild><Button variant="ghost" aria-label={`项目操作：${item.name}`}>⋯</Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu"><DropdownMenu.Separator/><DropdownMenu.Item className="danger-trigger" disabled={item.deletionState==='pending'} onSelect={()=>deleteProject(document.activeElement as HTMLElement,projects.find(p=>p.id===item.id))}>{item.deletionState==='failed'?'重试删除':'删除项目'}</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>}</div>
          })}
        </div>
      </section>}
      {tab==='community'&&<Suspense fallback={<p role="status">正在载入创作者社区…</p>}><Community projects={projects} onPublishDirtyChange={setCommunityPublishDirty} loadAssets={loadCommunityAssets}/>{restoringRoute&&<StartupRouteReady onReady={finishStartup}/>}</Suspense>}
      {!globalView&&(project||tab==='members')&&<section className={`workspace-project-page ${fullWidthProjectView?'workspace-wide-page':''}`}>
        <div className={draftAssetScope?'workspace-page-heading':'workspace-page-heading project-title-row'}>
          {!draftAssetScope&&<Button variant="ghost" size="icon" aria-label="返回项目列表" title="返回项目列表" onClick={()=>showTab('projects')}>
            <ArrowLeft aria-hidden="true"/>
          </Button>}
          <h1>{draftAssetScope?'草稿资产':project?.name??'成员'}</h1>
          {!draftAssetScope&&project&&<div style={{marginInlineStart:'auto'}}><VisualAnchorsPopover controller={visualAnchors} triggerClassName="ui-button"/></div>}
          {draftAssetScope&&<Button className="ui-button" onClick={()=>{showTab('projects');void openDraft(draftAssetScope.id)}}><ArrowLeft size={16}/>返回画布</Button>}
        </div>
        {activeDeletion?<div className="server-card">
          <p role="status">{activeDeletion==='pending'?'正在删除项目及云端文件。离开页面后会继续处理。':'部分删除操作未完成。'}</p>
          {activeDeletion==='failed'&&project?.role==='owner'&&<Button variant="outline" className="ui-button" disabled={busy} onClick={retryProjectDeletion}>重试删除</Button>}
        </div>:<>
        <div className="server-tabbar" role="tablist" aria-label="项目导航" onKeyDown={event=>{
          const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
          const index=buttons.indexOf(document.activeElement as HTMLButtonElement)
          if(index<0)return
          const next=event.key==='ArrowRight'?(index+1)%buttons.length:
            event.key==='ArrowLeft'?(index+buttons.length-1)%buttons.length:
            event.key==='Home'?0:event.key==='End'?buttons.length-1:-1
          if(next<0)return
          event.preventDefault()
          buttons[next].tabIndex=0
          buttons[index].tabIndex=next===index?0:-1
          buttons[next].focus()
        }}>{projectTabs.map((item,index)=><button role="tab" id={`project-tab-${item.id}`}
          aria-controls="project-tab-panel" aria-selected={tab===item.id}
          tabIndex={tab===item.id||(!hasActiveProjectTab&&index===0)?0:-1}
          className={tab===item.id?'active':''} key={item.id} onBlur={event=>{
            if(!event.currentTarget.parentElement?.contains(event.relatedTarget)) {
              for(const button of event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')??[]){
                button.tabIndex=button.id===`project-tab-${hasActiveProjectTab?tab:projectTabs[0]?.id}`?0:-1
              }
            }
          }} onClick={()=>{if(tab!==item.id||sidebarExport)showTab(item.id)}}>{item.label}</button>)}</div>
        <div id="project-tab-panel" role={hasActiveProjectTab?'tabpanel':undefined} aria-labelledby={hasActiveProjectTab?`project-tab-${tab}`:undefined}
          tabIndex={hasActiveProjectTab?0:undefined}>
        <Suspense fallback={<ModuleLoading label="正在载入此工作区…"/>}>
        {restoringRoute&&tab!=='workflows'&&<StartupRouteReady onReady={finishStartup}/>}
        {tab==='members'?<MembershipWorkspace key={projectId} embedded initialProjectId={projectId}/>:project&&(tab==='trace'?<AgentTraceViewer key={JSON.stringify([user.id,project.id,project.role,authEpoch])}
          projectId={project.id} onBack={()=>showTab('overview')}/>:tab==='agent'?<section className="server-director-view" aria-labelledby="server-task-records-title">
          <div className="server-section-head"><h2 id="server-task-records-title">任务记录</h2>
            <div className="server-actions">
              <TraceEntry key={JSON.stringify([user.id,project.id,project.role,authEpoch])} projectId={project.id}/>
                {project.role==='owner'&&<DropdownMenu.Root><DropdownMenu.Trigger asChild><Button variant="ghost" aria-label="项目操作">⋯</Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu"><DropdownMenu.Separator/><DropdownMenu.Item className="danger-trigger" onSelect={()=>deleteProject(document.activeElement as HTMLElement)}>删除项目</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>}
              <Button variant="outline" className="ui-button" onClick={()=>showTab('overview')}>返回项目管理</Button>
            </div>
          </div>
          {['owner','editor'].includes(project?.role??'')&&<form className="task-plan-review" onSubmit={event=>{
            event.preventDefault()
            const form=event.currentTarget, values=new FormData(form), intent=String(values.get('intent')??'').trim()
            if(!intent)return
            void mutate(async()=>{
              const created=await apiClient.post<{task:{id:string}}>(`${path}/tasks` as `/api/v1/${string}`,{intent})
              form.reset()
              await loadTab()
              setTaskSelection(created.task.id)
              await loadAgentTask(created.task.id)
            })
          }}>
            <label>正式任务需求<textarea name="intent" required maxLength={12000}/></label>
            <div><Button className="ui-button" type="submit" disabled={busy}>创建正式任务</Button></div>
          </form>}
          {renderAgentTasks()}
        </section>:tab==='overview'?<div className="server-project-management">
            <ProjectGameOverview key={`${project.id}:${authEpoch}`} projectId={project.id}
              context={context} updatedAt={overview?.project?.updatedAt??project.updatedAt}
              actions={<div className="server-actions">
                <TraceEntry key={JSON.stringify([user.id,project.id,project.role,authEpoch])} projectId={project.id}/>
                {project.role==='owner'&&<DropdownMenu.Root><DropdownMenu.Trigger asChild><Button variant="ghost" aria-label="项目操作">⋯</Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu"><DropdownMenu.Separator/><DropdownMenu.Item className="danger-trigger" onSelect={()=>deleteProject(document.activeElement as HTMLElement)}>删除项目</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>}
              </div>}
              onNavigate={(destination,id)=>{
                showTab(destination,false,destination==='canvas'?{canvasId:id}:undefined)
                if(destination==='assets'&&id)setAssetTarget({projectId:project.id,id})
              }}
              editAction={canManageProject&&<ModalDialog open={editingProject} onOpenChange={open=>{
                if(busy||danger)return
                setEditingProject(open)
                if(!open){setNewName('');setContextDraft(null)}
              }} trigger={<Button variant="outline" className="ui-button" disabled={busy||!context}>编辑</Button>} size="md" busy={busy} contentClassName="server-project-dialog server-project-editor"
                onEscapeKeyDown={event=>{if(danger)event.preventDefault()}}>
                <ModalHeader title="编辑项目信息"/>
                <form className="server-context-form" onSubmit={event=>{event.preventDefault();updateProject()}}>
                  <ModalBody className="server-context-form">
                    <label>项目名称<input value={newName||project.name} maxLength={120} onChange={event=>setNewName(event.target.value)} disabled={busy}/></label>
                    <label>项目描述<textarea value={fields.description} onChange={event=>setContextDraft({...fields,description:event.target.value})} disabled={busy}/></label>
                    <label>视觉风格<input value={fields.visualStyle} onChange={event=>setContextDraft({...fields,visualStyle:event.target.value})} disabled={busy}/></label>
                    <label>创作约束<textarea value={fields.constraints} onChange={event=>setContextDraft({...fields,constraints:event.target.value})} disabled={busy}/></label>
                    {error&&<p className="server-error" role="alert">{error}</p>}
                  </ModalBody>
                  <ModalFooter className="server-project-editor-actions">

                    <Dialog.Close asChild><Button type="button" variant="outline" className="ui-button" disabled={busy}>取消</Button></Dialog.Close>
                    <Button className="ui-button primary" disabled={busy||!context}>保存</Button>
                  </ModalFooter>
                </form>
                {danger&&<DangerConfirmation action={danger} onClose={()=>setDanger(null)} fallbackFocus={()=>document.querySelector<HTMLElement>('[aria-label="返回项目列表"]')}/>}
              </ModalDialog>}/>
        </div>:<>{tab==='canvas'&&<div className="server-section-head"><h2>{tabs.find(item=>item.id===tab)?.label}</h2>{tab==='canvas'&&<div><ProjectPicker projects={projects} projectId={projectId} onSelect={id=>{if(id!==projectId){clearDirectorTarget(user.id);selectProject(id);setDirectorOpen(directorOpen)}}}/></div>}</div>}
        <div className="server-project-content" data-module={tab}>
          {tab==='assets'&&<div className="server-asset-filters" role="group" aria-label="资产分类">
            {projectAssetCategories.map(([id,label])=><Button key={id} type="button" className="ui-button"
              aria-pressed={assetCategory===id} onClick={()=>setAssetCategory(id)}>{label}</Button>)}
          </div>}
          {tab==='workflows'?
            <WorkflowManagement key={`${projectId}:${authEpoch}:${navigationRevision}`} project={project} canEdit={canDirect}
              initialWorkflowId={routeWorkflowId} onInitialRead={restoringRoute?finishWorkflowStartup:undefined} onWorkflowSelect={id=>writeWorkspaceLocation({tab:'workflows',projectId,workflowId:id||undefined})}
              onCanvas={id=>showTab('canvas',false,{canvasId:id})} onRun={refreshWorkflowExecutions} renderRunOutputs={renderWorkflowPromotions}/>
            :tab!=='assets'&&tab!=='output'&&renderData()}
          {tab==='output'&&canDirect&&
            <WorkflowOutputCards projectPath={path} userId={user.id} initialCardId={activeOutputCard?.projectId===projectId?activeOutputCard.id:undefined}
              key={JSON.stringify([user.id,projectId,authEpoch])}/>}
          {tab==='assets'&&!assetCategoryEmpty&&<div className="server-asset-columns">
            <section aria-labelledby="project-assets-list-title">
              <header className="server-asset-column-heading"><h3 id="project-assets-list-title">资产列表</h3></header>
              <div className="server-asset-column-body">{renderData()}</div>
            </section>
            <section aria-label="关联素材">
              <header className="server-asset-column-heading server-linked-heading">
                <div className="server-linked-title">
                  <h3>关联素材</h3>
                  {activeVersion&&selectedAsset&&<div ref={materialVersionBar} className="server-linked-version-bar">
                    <Select label="素材版本" value={activeVersion.id} onValueChange={versionId=>{
                      switchWithLinkConfirmation('版本', materialVersionBar.current?.querySelector('button') ?? null, () => {
                        setMaterialDraft(null)
                        setViewVersion(versionId)
                      })
                    }} disabled={busy} options={selectedAsset.versions.map(version=>({value:version.id,label:`v${version.versionNumber}`}))}/>
                    {savedFiles&&<span role="status">{linkedFiles.length} 个文件</span>}
                  </div>}
                </div>
                {canEditLinks&&activeVersion&&<div className="server-linked-actions">
                  <Button ref={materialPickerTrigger} variant="outline" className="ui-button" disabled={busy||!savedFiles} onClick={()=>setMaterialPicker(true)}>新增关联</Button>
                  <Button className="ui-button primary" disabled={busy||!linksChanged||!linkedFiles.length} onClick={saveLinkedFiles}>保存</Button>
                </div>}
              </header>
              <div className="server-asset-column-body">
                {activeVersion&&selectedAsset?<>
                {linkedFiles.length?<ul className="server-linked-files">{linkedFiles.map(material=>
                  <li key={material.materialId}>
                    <button type="button" className="server-linked-preview" onClick={event=>void previewLinkedFile(material,event.currentTarget)}>
                      <File size={16} aria-hidden="true"/><span>{material.originalFileName}</span>
                    </button>
                    {canEditLinks&&<Button type="button" variant="ghost" className="ui-button server-linked-remove" disabled={busy}
                      aria-label={`移除关联 ${material.originalFileName}`} title="移除关联"
                      onClick={()=>updateLinkedFiles(linkedFiles.filter(file=>file.materialId!==material.materialId))}><Unlink size={16} aria-hidden="true"/></Button>}
                  </li>)}</ul>:<p className="server-note">{busy?'正在读取关联素材':linksChanged?'新版本至少需要一个素材文件。':'此版本暂无关联素材'}</p>}
                </>:<p className="server-note">选择资产后查看关联素材</p>}
              </div>
              <ModalDialog open={materialPicker} onOpenChange={setMaterialPicker} size="md" contentClassName="server-project-dialog"
                onCloseAutoFocus={event=>restoreDialogFocus(event,materialPickerTrigger.current,materialVersionBar.current?.querySelector('button'))}>
                <ModalHeader title="新增关联" className="server-card-head" closeLabel="关闭"/>
                <ModalBody className="server-linked-picker">
                  {materials.filter(file=>['verified','referenced'].includes(file.storageState)&&!linkedFiles.some(existing=>existing.materialId===file.materialId)).map(file=>
                    <Button key={file.materialId} variant="outline" className="ui-button" onClick={()=>updateLinkedFiles([...linkedFiles,file])}><Plus size={16}/>{file.originalFileName}</Button>)}
                </ModalBody>
                <ModalFooter>
                  <Dialog.Close asChild><Button variant="outline" className="ui-button">完成</Button></Dialog.Close>
                </ModalFooter>
              </ModalDialog>
              {linkedPreview&&['text/plain','text/markdown'].includes(linkedPreview.material.mediaType)?
                <ArtifactReader title={linkedPreview.material.originalFileName} opener={linkedPreview.opener} onClose={()=>setLinkedPreview(null)}
                  content={linkedPreview.text===undefined?undefined:{
                    reference:{kind:'material',projectId:linkedPreview.material.projectId,materialId:linkedPreview.material.materialId},
                    title:linkedPreview.material.originalFileName,text:linkedPreview.text,
                    version:materialVersions.get(linkedPreview.material.materialId)?.length===1?materialVersions.get(linkedPreview.material.materialId)?.[0]:undefined,
                  }}>
                  {linkedPreview.error?<p role="alert">{linkedPreview.error}</p>:<p role="status">正在读取正文…</p>}
                </ArtifactReader>:<ModalDialog open={!!linkedPreview} onOpenChange={open=>{if(!open)setLinkedPreview(null)}} size="lg" contentClassName="server-project-dialog server-material-preview">
                  <ModalHeader title={linkedPreview?.material.originalFileName} className="server-card-head" closeLabel="关闭"/>
                  <ModalBody>
                    {linkedPreview?.error?<p role="alert">{linkedPreview.error}</p>:linkedPreview?.text!==undefined?<pre>{linkedPreview.text}</pre>:linkedPreview?.url?
                      linkedPreview.material.mediaType.startsWith('image/')&&linkedPreview.material.mediaType!=='image/svg+xml'?<img src={linkedPreview.url} alt={linkedPreview.material.originalFileName}/>:
                        linkedPreview.material.mediaType.startsWith('audio/')?<audio controls src={linkedPreview.url}/>:
                          linkedPreview.material.mediaType.startsWith('video/')?<video controls src={linkedPreview.url}/>:
                            <Button variant="outline" className="ui-button" onClick={()=>downloadMaterial(linkedPreview.material)}>下载文件</Button>:<p role="status">正在加载预览…</p>}
                  </ModalBody>
                </ModalDialog>}
            </section>
            <section className="server-asset-detail" aria-label="资产信息">
              <header className="server-asset-column-heading">
                <h3>资产信息</h3>
                {selectedAsset&&!editingAsset&&!selectedAsset.asset.deletedAt&&['owner','editor'].includes(project?.role??'')&&
                  <Button variant="outline" className="ui-button" onClick={()=>setEditingAsset(true)} disabled={busy}>编辑</Button>}
              </header>
              <div className="server-asset-column-body">
              {selectedAsset?(editingAsset?<form onSubmit={event=>{event.preventDefault();saveAsset()}}>
                <label>名称<input value={assetName} onChange={event=>setAssetName(event.target.value)} required/></label>
                <label>标签<input value={assetTags} onChange={event=>setAssetTags(event.target.value)}/></label>
                <label>描述<textarea value={assetDescription} onChange={event=>setAssetDescription(event.target.value)}/></label>
                <div className="server-actions">
                  <Button className="ui-button primary" disabled={busy}>保存</Button>
                  <Button type="button" variant="outline" className="ui-button" disabled={busy} onClick={()=>{
                    setAssetName(selectedAsset.asset.name)
                    setAssetTags((selectedAsset.asset.tags??[]).join(', '))
                    setAssetDescription(selectedAsset.asset.description??'')
                    setEditingAsset(false)
                  }}>取消</Button>
                </div>
              </form>:<>
                <dl className="server-asset-metadata">
                  <div><dt>名称</dt><dd>{selectedAsset.asset.name}</dd></div>
                  <div><dt>修订</dt><dd>{selectedAsset.asset.revision}{selectedAsset.asset.deletedAt?' · 已删除':''}</dd></div>
                  <div><dt>标签</dt><dd>{selectedAsset.asset.tags?.join('、')||'—'}</dd></div>
                  <div><dt>描述</dt><dd>{selectedAsset.asset.description||'—'}</dd></div>
                </dl>
                {!selectedAsset.asset.deletedAt&&['owner','editor'].includes(project?.role??'')&&(()=>{
                  const imageFile=linkedFiles.find(file=>file.mediaType.startsWith('image/')&&file.mediaType!=='image/svg+xml')
                  const isImageAsset=Boolean(imageFile)||['image','角色','场景','道具','材质'].includes(selectedAsset.asset.type??'')
                  if(!isImageAsset)return null
                  const anchorTarget={
                    name:selectedAsset.asset.name,
                    assetId:selectedAsset.asset.id,
                    ...(activeVersion?{versionId:activeVersion.id}:{}),
                    ...(imageFile?{materialId:imageFile.materialId,imageUrl:`/api/v1/projects/${encodeURIComponent(project!.id)}/materials/${encodeURIComponent(imageFile.materialId)}/content`}:{}),
                  }
                  return <div className="server-actions" style={{marginBottom:'8px',flexWrap:'wrap'}}>
                    <Button type="button" variant="outline" className="ui-button" disabled={busy||visualAnchors.busy} onClick={()=>void visualAnchors.requestSetStyleAnchor(anchorTarget)}><Palette size={15} aria-hidden="true"/>设为项目画风</Button>
                    <Button type="button" variant="outline" className="ui-button" disabled={busy||visualAnchors.busy} onClick={()=>visualAnchors.requestCreateCharacterAnchor(anchorTarget)}><UserPlus size={15} aria-hidden="true"/>设为角色锚点</Button>
                  </div>
                })()}
                {['owner','editor'].includes(project?.role??'')&&<Button variant="outline" className="ui-button" disabled={busy} onClick={toggleAssetTrash}>{!selectedAsset.asset.deletedAt&&<Trash2 className="server-danger-icon" size={16} aria-hidden="true"/>}{selectedAsset.asset.deletedAt?'恢复':'移入垃圾箱'}</Button>}
              </>):<p className="server-note">选择资产后查看信息</p>}
              </div>
            </section>
          </div>}
          {tab==='assets'&&assetNextCursor&&!visibleAssets?.length&&<div className="workspace-page-actions"><Button variant="outline" className="ui-button" disabled={loadingAssetPage} onClick={()=>void loadMoreAssets()}>{loadingAssetPage?'正在加载…':'加载更多资产'}</Button></div>}
          {tab==='assets'&&!draftAssetScope&&materialNextCursor&&!visibleMaterials.length&&<div className="workspace-page-actions"><Button variant="outline" className="ui-button" disabled={loadingMaterialPage} onClick={()=>void loadMoreMaterials()}>{loadingMaterialPage?'正在加载…':'加载更多素材'}</Button></div>}
          {tab==='assets'&&draftAssetScope&&assetCategoryEmpty&&<EmptyState title="暂无草稿资产"/>}
          {tab==='assets'&&!draftAssetScope&&<section className="server-storage"><div className="server-storage-head"><h3>项目素材</h3><div className="server-material-toolbar"><div className="server-material-view" role="group" aria-label="素材视图">
            <Button type="button" variant="ghost" className="ui-button" aria-label="网格视图" title="网格视图" aria-pressed={materialView==='grid'} onClick={()=>setMaterialView('grid')}><LayoutGrid size={16}/></Button>
            <Button type="button" variant="ghost" className="ui-button" aria-label="列表视图" title="列表视图" aria-pressed={materialView==='list'} onClick={()=>setMaterialView('list')}><List size={16}/></Button>
          </div>{['owner','editor'].includes(project?.role??'')&&<><input ref={materialFileInput} type="file" hidden aria-label="选择上传素材文件" disabled={busy||uploadPhase!==null} accept=".png,.jpg,.jpeg,.webp,.svg,.psd,.glb,.gltf,.fbx,.obj,.mp3,.wav,.ogg,.mp4,.mov,.zip,.json,.txt" onChange={event=>{const file=event.target.files?.[0]??null;setUploadFile(file);setUploadId(file?uploads.find(item=>item.original_file_name===file.name&&Number(item.declared_size_bytes)===file.size)?.id??'':'');event.target.value=''}}/><Button type="button" variant="outline" className="ui-button server-file-picker" disabled={busy||uploadPhase!==null} onClick={()=>materialFileInput.current?.click()}><Upload size={15}/>上传素材</Button></>}</div></div>{uploadFile&&<div className="server-upload-row"><span>{uploadFile.name} · {(uploadFile.size/1024/1024).toFixed(2)} MB</span>{uploadProgress!==null&&<progress value={uploadProgress} max={100} aria-label="上传进度"/>}<Button className="ui-button primary" disabled={busy||uploadPhase!==null} onClick={()=>void uploadMaterial()}>{uploadId?'继续上传':'上传'}</Button><Button variant="outline" className="ui-button" disabled={uploadPhase?uploadPhase!=='sending':busy} onClick={()=>void cancelUpload(uploadId)}>{uploadPhase==='cancelling'?'正在取消…':'取消'}</Button></div>}{uploads.length>0&&<div className="server-pending-uploads" aria-live="polite"><strong>未完成上传</strong>{uploads.map(item=><div key={item.id}><span>{item.original_file_name} · {item.status}</span>{['completed','cancelled','expired'].includes(item.status)?<Button variant="outline" className="ui-button" disabled={busy} onClick={()=>cleanupUpload(item.id)}>清理临时对象</Button>:<><Button variant="outline" className="ui-button" disabled={busy} onClick={()=>{void uploadController.current.complete(uploadOptions(),item.id)}}>检查并完成</Button><Button variant="outline" className="ui-button" disabled={busy||uploadPhase!==null} onClick={()=>void cancelUpload(item.id)}>取消</Button></>}</div>)}</div>}{assetCategoryEmpty&&<EmptyState title={error?'暂无关联资产':'此分类暂无内容'}/>}{visibleMaterials.length>0&&<div className="server-material-list" data-view={materialView}>{visibleMaterials.map(material=>{
            const canPreviewImage=material.mediaType.startsWith('image/')&&material.mediaType!=='image/svg+xml'&&
              ['verified','referenced'].includes(material.storageState)
            const isLinked=linkedMaterialIds.has(material.materialId)
            const canLink=canEditLinks&&activeVersion&&savedFiles&&(isLinked||['verified','referenced'].includes(material.storageState))
            return <article className="server-material-row" id={`material-${material.materialId}`} tabIndex={-1} data-previewing={preview?.material.materialId===material.materialId} key={material.materialId}>
              {canPreviewImage?<MaterialThumbnail key={`${material.projectId}:${material.materialId}`} projectId={material.projectId} materialId={material.materialId}/>:
                <span className="server-material-thumbnail" aria-hidden="true"><File size={24}/></span>}
              {materialView==='grid'&&isLinked&&<span className="server-material-linked-tag">已关联</span>}
              <div className="server-material-meta">
                {materialView==='grid'?<>
                  <span>{material.mediaType.split('/').at(-1)?.toUpperCase()} · {formatWorkflowFileSize(material.sizeBytes)}</span>
                  <strong title={material.originalFileName}>{material.originalFileName}</strong>
                </>:<>
                  <div className="server-material-name">
                    <strong title={material.originalFileName}>{material.originalFileName}</strong>
                    {isLinked&&<span className="server-material-linked-tag">已关联</span>}
                  </div>
                  <span>{material.mediaType} · {formatWorkflowFileSize(material.sizeBytes)} · {new Date(material.createdAt).toLocaleDateString()}</span>
                </>}
              </div>{canLink&&<button type="button" className="server-material-link" disabled={busy}
              aria-label={`切换 ${material.originalFileName} 在 v${activeVersion.versionNumber} 的关联`} aria-pressed={isLinked}
              title={isLinked?`移除 v${activeVersion.versionNumber} 的关联`:`关联到 v${activeVersion.versionNumber}`}
              onClick={()=>updateLinkedFiles(isLinked?linkedFiles.filter(file=>file.materialId!==material.materialId):[...linkedFiles,material])}/>}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button type="button" variant="ghost" id={`server-material-menu-${material.materialId}`} className="ui-button server-material-more" aria-label={`${material.originalFileName} 的更多操作`}>
                  <Ellipsis size={16} aria-hidden="true"/>
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="select-content server-material-menu" align="end" sideOffset={8} collisionPadding={8}
                  onCloseAutoFocus={event=>{if(materialDangerMenu.current===material.materialId){event.preventDefault();materialDangerMenu.current=null}}}>
                  {selectedAsset&&(isLinked||materialVersions.has(material.materialId))&&
                    <DropdownMenu.Item className="select-item" onSelect={()=>setMaterialLinkInfo(material)}><Link2 size={16}/>查看关联信息</DropdownMenu.Item>}
                  <DropdownMenu.Item className="select-item" onSelect={()=>openMaterial(material)}><Eye size={16}/>预览</DropdownMenu.Item>
                  <DropdownMenu.Item className="select-item" onSelect={()=>downloadMaterial(material)}><Download size={16}/>下载</DropdownMenu.Item>
                  {canPreviewImage&&['owner','editor'].includes(project?.role??'')&&<>
                    <DropdownMenu.Item className="select-item" onSelect={()=>void visualAnchors.requestSetStyleAnchor({name:material.originalFileName.replace(/\.[^.]+$/,''),materialId:material.materialId,imageUrl:`/api/v1/projects/${encodeURIComponent(material.projectId)}/materials/${encodeURIComponent(material.materialId)}/content`})}><Palette size={16}/>设为项目画风</DropdownMenu.Item>
                    <DropdownMenu.Item className="select-item" onSelect={()=>visualAnchors.requestCreateCharacterAnchor({name:material.originalFileName.replace(/\.[^.]+$/,''),materialId:material.materialId,imageUrl:`/api/v1/projects/${encodeURIComponent(material.projectId)}/materials/${encodeURIComponent(material.materialId)}/content`})}><UserPlus size={16}/>设为角色锚点</DropdownMenu.Item>
                  </>}
                  {['owner','editor'].includes(project?.role??'')&&<DropdownMenu.Item className="select-item server-danger-icon" onSelect={()=>deleteMaterial(material)}>
                    <Trash2 size={16}/>删除
                  </DropdownMenu.Item>}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root></article>})}</div>}{materialNextCursor&&<div className="workspace-page-actions"><Button variant="outline" className="ui-button" disabled={loadingMaterialPage} onClick={()=>void loadMoreMaterials()}>{loadingMaterialPage?'正在加载…':'加载更多素材'}</Button></div>}{visiblePreview&&<div className="server-material-preview"><div className="server-card-head"><strong>{visiblePreview.material.originalFileName}</strong><Button variant="outline" className="ui-button" onClick={()=>setPreview(null)}>关闭</Button></div>{visiblePreview.material.mediaType.startsWith('image/')&&visiblePreview.material.mediaType!=='image/svg+xml'?<img src={visiblePreview.url} alt={visiblePreview.material.originalFileName}/>:visiblePreview.material.mediaType.startsWith('audio/')?<audio controls src={visiblePreview.url}/>:visiblePreview.material.mediaType.startsWith('video/')?<video controls src={visiblePreview.url}/>:<p>此文件类型通过短时链接下载。</p>}</div>}</section>}{tab==='assets'&&<ModalDialog open={!!materialLinkInfo} onOpenChange={open=>{if(!open)setMaterialLinkInfo(null)}} size="sm" contentClassName="server-project-dialog server-link-info">
              <ModalHeader title="关联信息" className="server-card-head" closeLabel="关闭"/>
              <ModalBody>
                {materialLinkInfo&&selectedAsset&&<>
                  <div className="server-link-info-file"><File size={20} aria-hidden="true"/><strong>{materialLinkInfo.originalFileName}</strong></div>
                  <dl className="server-link-info-details">
                    <div><dt>资产</dt><dd>{selectedAsset.asset.name}</dd></div>
                    <div><dt>已保存的关联版本</dt><dd>
                      {infoVersions.length?<ul aria-label="已保存的关联版本">{infoVersions.map(version=><li key={version}>v{version}</li>)}</ul>:'暂无已保存关联'}
                    </dd></div>
                  </dl>
                  {infoHasDraft&&activeVersion&&<p className="server-link-info-draft">
                    <strong>未保存的调整</strong>
                    <span>v{activeVersion.versionNumber} · {infoIsLinked?'新增关联':'移除关联'}</span>
                  </p>}
                </>}
              </ModalBody>
            </ModalDialog>}{tab==='exports'&&canDirect&&<CloudExportWorkspace key={projectId} projectId={projectId}/>}{tab==='exports'&&!canDirect&&<TextExportPanel key={`${user.id}:${projectId}:${authEpoch}`} path={path} canExport={['owner','editor'].includes(project?.role??'')} records={(data as {exports?:TextExportRecord[]}|null)?.exports??[]} onSaved={loadTab}/>}</div>
        </>)}</Suspense></div></>}</section>}</div></main>
    {undoToast.toast}
    {!editingProject&&danger&&<DangerConfirmation action={danger} onClose={()=>setDanger(null)} fallbackFocus={()=>document.querySelector<HTMLElement>('[aria-label="返回项目列表"]')??document.querySelector<HTMLElement>('.server-tabbar [aria-selected="true"]')??document.querySelector<HTMLElement>('.server-global-nav button')}/>}
    <VisualAnchorActionModals controller={visualAnchors}/>
  </div></>
}


type WorkflowPlacement = {
  key:string
  body:{definitionId:string;definitionRevision:number;expectedCanvasRevision:number;position?:{x:number;y:number};reuseLegacyDefinition:true}
  onPlaced?:(id:string,revision:number)=>void
}
function readWorkflowPlacement(storageKey:string):WorkflowPlacement|null{
  try{
    const pending=JSON.parse(sessionStorage.getItem(storageKey)??'null') as WorkflowPlacement|null
    return pending&&typeof pending.key==='string'&&typeof pending.body?.definitionId==='string'&&
      Number.isSafeInteger(pending.body.definitionRevision)&&Number.isSafeInteger(pending.body.expectedCanvasRevision)&&
      pending.body.reuseLegacyDefinition===true?{key:pending.key,body:pending.body}:null
  }catch{return null}
}

function CloudCanvas({data,project,actorId,authEpoch,canEdit,onSaved,onSaveStateChange,onNavigate,onOutputAdded,onOpenAsset,error,directorCanvasActions,visualAnchors,...director}:{
  data:ConnectionCanvas;project:Project;actorId:string;authEpoch:number;canEdit:boolean;visualAnchors?:ProjectVisualAnchorsController;
  directorCanvasActions:RefObject<DirectorCanvasActions|null>;onSaved:(data?:ConnectionCanvas)=>Promise<void>;onSaveStateChange?:(state:string)=>void;onOutputAdded:(id:string)=>void;onOpenAsset:(target:PromotedAsset)=>void;onNavigate:ComponentProps<typeof CanvasWorkspaceView>['onNavigate'];error:string;
  onAgentObjectSelect:(object:CanvasAgentSelection|null)=>void;onAssetSkillSelection:(source:CanvasAssetSkillSource|null,hint?:string)=>void;
  onRegenerateCharacterDirection:NonNullable<NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onRegenerateCharacterDirection']>;
  onAdoptCharacterDirection:NonNullable<NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onAdoptCharacterDirection']>;
  onTextToImage:NonNullable<NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onTextToImage']>;
  onRemoveBackground:NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onRemoveBackground'];onGenerateImage:(prompt:string,referenceObjectId?:string)=>Promise<void>;onRefreshGenerationSources:()=>Promise<void>;pendingGeneration?:string;onRecoverGeneration:()=>Promise<string>;director:ReactNode;directorHistory:ReactNode;aiToolItems:ReactNode;onGenerateOutput:NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onGenerateOutput'];onImageAction:NonNullable<ComponentProps<typeof CanvasWorkspaceView>['server']>['onImageAction'];imageModelControl:ReactNode;openDirector:boolean;directorKey?:string;onDirectorToggle:(open:boolean)=>void
}){
  const canvas=useServerCanvasController({data,actorId,canEdit,onSaved})
  useEffect(()=>{onSaveStateChange?.(canvas.saveState)},[canvas.saveState,onSaveStateChange])
  const wholeGraphIds=canvas.workflowDefinitions.filter(definition=>definition.nodes.some(node=>node.type==='output.canvas@1')&&
    data.objects.some(object=>readWorkflowBinding(object)?.workflowDefinitionId===definition.id)).map(definition=>definition.id)
  const refreshProjection=useCallback(()=>onSaved(),[onSaved])
  const [projection,setProjection]=useState<import('@/services/workflow/canvas-execution').RunDetail|null>(null)
  const [rename,setRename]=useState<{id:string;name:string;revision:number}|null>(null)
  const [selectedWorkflowId,setSelectedWorkflowId]=useState<string>()
  const selectedWorkflowRow=useRef<HTMLLIElement>(null)
  const workflowLocationRef=useRef<((ids:string[])=>void)|null>(null)
  const [placementError,setPlacementError]=useState('')
  const [placing,setPlacing]=useState(false)
  const [removeWorkflow,setRemoveWorkflow]=useState<DangerAction|null>(null)
  const [branchOutputId,setBranchOutputId]=useState<string>()
  const placementLock=useRef(false)
  const placementStorageKey=`forge.workflow.placement.v1:${JSON.stringify([actorId,project.id,data.document.id])}`
  const [pendingPlacement,setPendingPlacement]=useState(()=>readWorkflowPlacement(placementStorageKey))
  const bindingsById=new Map(data.objects.flatMap(object=>{
    const binding=readWorkflowBinding(object)
    return binding?[[binding.workflowDefinitionId,binding.definitionRevision] as const]:[]
  }))
  const placementReady=canEdit&&canvas.saveState==='Saved'&&!placing
  const canPlaceWorkflow=placementReady&&!pendingPlacement
  const canvasPath=`/api/v1/projects/${encodeURIComponent(project.id)}/canvases/${encodeURIComponent(data.document.id)}` as const
  const workflowPath=`/api/v1/projects/${encodeURIComponent(project.id)}/workflows/definitions` as const
  function selectWorkflowForNode(objectId:string){
    const object=data.objects.find(item=>item.id===objectId)
    const binding=object&&readWorkflowBinding(object)
    if(!binding)return
    setSelectedWorkflowId(binding.workflowDefinitionId)
    requestAnimationFrame(()=>{
      const row=selectedWorkflowRow.current
      if(row?.getClientRects().length)row.scrollIntoView({block:'nearest',inline:'nearest'})
    })
  }
  const {prepareWorkflowEdit,refreshAfterWorkflowSave}=canvas
  const nodes=useProjectWorkflowNodes({data,port:canvas.connectionPort,canEdit,authEpoch,prepare:prepareWorkflowEdit,refreshCanvas:refreshAfterWorkflowSave})
  // Canvas content and its pinned definitions are loaded separately. Do not expose
  // old instructions between the mutation response and the binding refresh.
  const workflowBindingsReady=data.objects.every(object=>{
    if(!nodes.outputs.some(output=>output.objectId===object.id))return true
    const binding=readWorkflowBinding(object)
    return !binding||canvas.workflowBindings.some(item=>item.objectId===object.id&&item.status==='valid'&&
      item.workflowDefinitionId===binding.workflowDefinitionId&&item.definitionRevision===binding.definitionRevision&&
      item.nodeId===binding.nodeId)
  })
  useEffect(()=>{
    if(!branchOutputId)return
    const output=nodes.outputs.find(item=>item.id===branchOutputId)
    if(!output||!canvas.objects.some(object=>object.id===output.objectId))return
    workflowLocationRef.current?.([output.objectId])
    setBranchOutputId(undefined)
  },[branchOutputId,nodes.outputs,canvas.objects])
  const activeDefinitions=canvas.workflowDefinitions.filter(item=>bindingsById.has(item.id)&&'schemaVersion' in item&&item.schemaVersion===2&&
    !item.nodes.some(node=>node.type==='output.canvas@1'))
  const targetDefinition=activeDefinitions.find(item=>item.id===selectedWorkflowId)??(activeDefinitions.length===1?activeDefinitions[0]:undefined)
  const canAddNode=placementReady&&nodes.available&&(activeDefinitions.length<2||Boolean(targetDefinition))
  function addWorkflowNode(role:'input'|'output',type:CanvasOutputType){
    void updateWorkflow(async()=>{
      setSelectedWorkflowId(await nodes.add(role,type,targetDefinition?.id))
    })
  }
  async function updateWorkflow(operation:()=>Promise<void>){
    if(!placementReady||placementLock.current)return
    placementLock.current=true
    setPlacing(true)
    setPlacementError('')
    try{await operation()}
    catch(cause){setPlacementError(cause instanceof Error?cause.message:'操作未完成，请重试。')}
    finally{placementLock.current=false;setPlacing(false)}
  }
  function editName(definition:{id:string;name:string;revision:number}){
    if(!placementReady||placementLock.current)return
    setPlacementError('')
    const {id,name,revision}=definition
    setSelectedWorkflowId(id)
    setRename({id,name,revision})
  }
  async function saveName(draft:string){
    if(!rename||!canEdit||placementLock.current)return
    const name=draft.trim()
    if(!name||name===rename.name){setRename(null);return}
    placementLock.current=true
    setPlacing(true)
    setPlacementError('')
    try{
      const expectedCanvasRevision=await prepareWorkflowEdit()
      const expectedRevision=rename.revision
      const id=encodeURIComponent(rename.id)
      const definition=canvas.workflowDefinitions.find(item=>item.id===rename.id)
      const bound=definition&&'schemaVersion' in definition&&definition.schemaVersion===2&&bindingsById.get(rename.id)===expectedRevision
      await apiClient.patch(bound?`${canvasPath}/workflows/${id}`:`${workflowPath}/${id}`,
        {name,expectedRevision,...(bound?{expectedCanvasRevision}:{})})
      setRename(null)
      await refreshAfterWorkflowSave()
    }catch(cause){
      setPlacementError(cause instanceof Error?cause.message:'无法保存名称。')
    }finally{placementLock.current=false;setPlacing(false)}
  }
  function rememberPlacement(attempt:WorkflowPlacement|null){
    setPendingPlacement(attempt)
    try{
      if(attempt)sessionStorage.setItem(placementStorageKey,JSON.stringify({key:attempt.key,body:attempt.body}))
      else sessionStorage.removeItem(placementStorageKey)
    }catch{
      // The current view can still replay the original request.
    }
  }
  async function submitPlacement(attempt:WorkflowPlacement){
    let result:ConnectionCanvas & {definitionId:string}
    try{
      result=await apiClient.post(`${canvasPath}/workflow-placement`,attempt.body,attempt.key)
      if(!result?.definitionId||result.document?.id!==data.document.id)return
    }catch(cause){
      if(cause instanceof ApiClientError&&(cause.status===0||cause.code==='INVALID_RESPONSE'||cause.retryable))return
      rememberPlacement(null)
      throw cause
    }
    rememberPlacement(null)
    await onSaved(result)
    attempt.onPlaced?.(result.definitionId,result.document.revision)
  }
  function placeWorkflow(id:string,position?:{x:number;y:number},onPlaced?:(id:string,revision:number)=>void){
    if(!canPlaceWorkflow)return
    const definition=canvas.workflowDefinitions.find(item=>item.id===id)
    if(!definition)return
    return updateWorkflow(async()=>{
      const expectedCanvasRevision=await prepareWorkflowEdit()
      const attempt:WorkflowPlacement={key:crypto.randomUUID(),body:{definitionId:id,definitionRevision:definition.revision,
        expectedCanvasRevision,position,reuseLegacyDefinition:true},onPlaced}
      rememberPlacement(attempt)
      await submitPlacement(attempt)
    })
  }
  function confirmRemove(id:string,name:string,opener:HTMLElement){
    setRemoveWorkflow({
      title:`将「${name}」移出画布？`,
      description:'将移除当前画布中绑定到此 Workflow 的图层及其连线。可从项目中再次添加此 Workflow。',
      confirmLabel:'移出画布',opener,
      run:async()=>{
        const expectedRevision=await prepareWorkflowEdit()
        const change=planWorkflowRemoval(data.objects,data.document.objectIds,id)
        if(change.deleteIds.length)await onSaved(await apiClient.patch<ConnectionCanvas>(canvasPath,{expectedRevision,...change}))
        setSelectedWorkflowId(current=>current===id?undefined:current)
      },
    })
  }
  async function applyWorkflowToObject(selectedObject:CanvasObjectView,analysis:WorkflowApplyAnalysis,anchors?:WorkflowVisualAnchorSelection):Promise<string|void>{
    if(!canEdit||placementLock.current)throw Error('当前无法运行 Workflow，请稍后重试。')
    let imageInput=analysis.inputKind==='image'?resolveCanvasObjectImageAsset(selectedObject):null
    if(analysis.inputKind==='image'&&!imageInput&&selectedObject.material?.id){
      const savedAsset=await apiClient.post<{asset:{id:string};version:{id:string}}>(
        `/api/v1/projects/${encodeURIComponent(project.id)}/assets`,
        {
          name:(selectedObject.name||'画布图片').slice(0,160),
          type:'image',
          materialId:selectedObject.material.id,
          source:{kind:'manual'},
          specification:{usage:'Workflow Input',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},
        },
      )
      imageInput={assetId:savedAsset.asset.id,versionId:savedAsset.version.id}
    }
    const textInput=analysis.inputKind==='text'?selectedObject.text?.trim():undefined

    const expectedCanvasRevision=await prepareWorkflowEdit()
    const placedCanvas=await apiClient.post<ConnectionCanvas & {definitionId:string}>(
      `${canvasPath}/workflow-placement`,
      {
        definitionId:analysis.definition.id,
        definitionRevision:analysis.definition.revision,
        expectedCanvasRevision,
        position:{x:selectedObject.x+selectedObject.width+48,y:selectedObject.y},
        reuseLegacyDefinition:true,
      },
    )
    const placedDefId=placedCanvas.definitionId
    let latestCanvas:ConnectionCanvas=placedCanvas
    let placedRevision=analysis.definition.revision

    if(analysis.isLegacyCanvasOutput){
      await apiClient.post(`${canvasPath}/workflow-executions`,{
        definitionId:placedDefId,
        definitionRevision:placedRevision,
        scope:{kind:'all',nodeIds:[]},
        inputs:[],
        modelOverrides:[],
        expectedCanvasRevision:latestCanvas.document.revision,
      })
      await onSaved(latestCanvas)
      setSelectedWorkflowId(placedDefId)
      return
    }

    const outputObject=analysis.outputNodeId
      ?latestCanvas.objects.find(obj=>{
          const b=readWorkflowBinding(obj)
          return b?.workflowDefinitionId===placedDefId&&b.nodeId===analysis.outputNodeId
        })
      :undefined

    const hasActiveAnchors=Boolean(anchors?.styleAnchor||(anchors?.characterAnchors?.length??0)>0)
    if((analysis.matchedInputNodeId&&(textInput||imageInput))||(hasActiveAnchors&&analysis.outputNodeId)){
      const def=await apiClient.get<typeof analysis.definition>(
        `${workflowPath}/${encodeURIComponent(placedDefId)}?revision=${placedRevision}`,
      )
      if('schemaVersion' in def&&def.schemaVersion===2){
        const updatedNodes=applyCanvasInputToWorkflowNodes(def.nodes,analysis,{
          ...(textInput?{text:textInput}:{}),
          ...(imageInput?{image:imageInput}:{}),
          ...(anchors?{anchors}:{}),
        })
        if(updatedNodes!==def.nodes){
          const updatedDef=await apiClient.patch<{revision:number}>(
            `${canvasPath}/workflows/${encodeURIComponent(placedDefId)}`,
            {
              schemaVersion:2,
              name:def.name,
              nodes:updatedNodes,
              edges:def.edges,
              ...(def.workflowOutputs&&{workflowOutputs:def.workflowOutputs}),
              expectedCanvasRevision:latestCanvas.document.revision,
              expectedRevision:def.revision,
            },
          )
          placedRevision=updatedDef.revision
          latestCanvas=await apiClient.get<ConnectionCanvas>(canvasPath)
        }
      }
    }

    if(outputObject&&(!analysis.matchedAssetInputNode||analysis.inputKind==='image')){
      const currentSource=latestCanvas.objects.find(obj=>obj.id===selectedObject.id)
      if(currentSource){
        const sourceView=canvasObjectView(currentSource)
        const nextRefs=buildCanvasInputReferences(sourceView,outputObject.id,placedDefId,analysis)
        if(nextRefs){
          latestCanvas=await apiClient.patch<ConnectionCanvas>(canvasPath,{
            expectedRevision:latestCanvas.document.revision,
            upsert:[{
              id:currentSource.id,
              projectId:project.id,
              documentId:data.document.id,
              ...canvasObjectInput({
                ...sourceView,
                references:nextRefs,
              }),
            }],
            deleteIds:[],
          })
        }
      }
    }

    if(analysis.outputNodeId){
      const existingOutputs=await listCanvasOutputs(project.id,data.document.id)
      let targetOutput=existingOutputs.find(
        item=>item.definitionId===placedDefId&&item.nodeId===analysis.outputNodeId,
      )
      if(!targetOutput){
        const created=await createCanvasOutput(project.id,data.document.id,{
          definitionId:placedDefId,
          definitionRevision:placedRevision,
          nodeId:analysis.outputNodeId,
          generationType:analysis.outputType,
          expectedCanvasRevision:latestCanvas.document.revision,
        })
        targetOutput={...created.output,executionState:null,sourcesUpdated:false}
        latestCanvas={...latestCanvas,document:{...latestCanvas.document,revision:created.canvasRevision}}
      }
      await executeCanvasOutput(project.id,data.document.id,targetOutput.id,{
        action:'generate',
        expectedCanvasRevision:latestCanvas.document.revision,
      })
    }

    await refreshAfterWorkflowSave()
    await nodes.reload()
    setSelectedWorkflowId(placedDefId)
    return outputObject?.id
  }
  const [outputSelection,setOutputSelection]=useState<{ids:string[];revision:number;opener:HTMLElement|null}|null>(null)
  return <><CanvasWorkspaceView project={{...project,genre:'',style:''}} onNavigate={onNavigate} canvas={canvas}
    server={{...director,directorCanvasActions,onGeneratedCanvasSaved:onSaved,canEdit,projection,error,workflowLocationRef,onSelectCanvasNode:selectWorkflowForNode,
      onRegenerateCharacterDirection:director.onRegenerateCharacterDirection,onAdoptCharacterDirection:director.onAdoptCharacterDirection,
      onApplyWorkflow:canEdit?applyWorkflowToObject:undefined,
      visualAnchors,
      workflowNodes:canEdit?{actorId,outputs:nodes.outputs,saving:nodes.saving||!workflowBindingsReady,
        prepare:nodes.prepareExecution,refresh:nodes.refresh,
        inputTypes:nodes.inputTypes,outputTypes:nodes.outputTypes,
        addConnectedOutput:nodes.addConnectedOutput,changeInput:nodes.changeInput,changeOutput:nodes.changeOutput,register:nodes.register,
        textDrafts:nodes.textDrafts,inputErrors:nodes.inputErrors,inputTaskStates:nodes.inputTaskStates,setTextDraft:nodes.setTextDraft,trackInputTask:nodes.trackInputTask,catalog:nodes.catalog,onBranch:setBranchOutputId,onOpenAsset}:undefined,
      onDropWorkflow:canPlaceWorkflow?(id,position)=>void placeWorkflow(id,position):undefined,
      onAddToOutput:(ids,opener)=>setOutputSelection({ids,revision:data.document.revision,opener}),
      execution:
      <CanvasExecutionPanel projectId={project.id} canvasId={data.document.id} actorId={actorId} authEpoch={authEpoch} revision={data.document.revision} canvasSaved={canvas.saveState==='Saved'} onProjection={setProjection} wholeGraphIds={wholeGraphIds} selectedWorkflowId={selectedWorkflowId} onCanvasProjected={refreshProjection}
        workflowDefinitions={canvas.workflowDefinitions} prepareOutputRerun={async()=>{
          if(!placementReady)throw Error('当前 Workflow 无法开始。')
          return prepareWorkflowEdit()
        }}
        workflowLibrary={({start,canStart})=><section className="canvas-workflow-library" aria-label="项目 Workflow">
          <header>
            <h3>Workflow</h3>
            {canEdit&&<CanvasWorkflowEditorButton iconOnly projectId={project.id} canvasId={data.document.id}
              ready={placementReady} prepare={prepareWorkflowEdit} onSaved={refreshAfterWorkflowSave}/>}
          </header>
          {canEdit&&<div className="canvas-workflow-node-actions">
            {(['input','output'] as const).map(role=>{
              const label=role==='input'?'添加 Input':'添加 Output'
              const types=role==='input'?nodes.inputTypes:nodes.outputTypes
              return <DropdownMenu.Root key={role}>
                <DropdownMenu.Trigger asChild><Button type="button" variant="outline" size="sm"
                  disabled={!canAddNode||!types.length}><Plus size={14} aria-hidden="true"/>{label}</Button></DropdownMenu.Trigger>
                <DropdownMenu.Portal><DropdownMenu.Content className="select-content" align="start" sideOffset={6} collisionPadding={8}
                  aria-label={label}>
                  {(['text','image'] as const).map(type=><DropdownMenu.Item className="select-item" key={type}
                    disabled={!types.includes(type)} onSelect={()=>addWorkflowNode(role,type)}>{type==='text'?'Text':'Image'}</DropdownMenu.Item>)}
                </DropdownMenu.Content></DropdownMenu.Portal>
              </DropdownMenu.Root>
            })}
          </div>}
          {canEdit&&placementReady&&activeDefinitions.length>1&&!targetDefinition&&<p>选择要添加节点的 Workflow。</p>}
          {nodes.error&&<p role="alert">{nodes.error} <Button type="button" variant="ghost" size="sm" onClick={()=>void nodes.reload()}>重试</Button></p>}
          {canvas.workflowBindingError?<p role="alert">{canvas.workflowBindingError} <Button type="button" variant="outline" size="sm" onClick={canvas.retryWorkflowBindings}>重试</Button></p>:
            canvas.workflowDefinitions.length>0?<ul>
              {canvas.workflowDefinitions.map(definition=>{
                const boundRevision=bindingsById.get(definition.id)
                const versioned='schemaVersion' in definition&&definition.schemaVersion===2
                const managed=nodes.outputs.some(item=>item.definitionId===definition.id)||
                  (boundRevision===undefined||boundRevision===definition.revision)&&versioned&&
                  definition.nodes.some(node=>node.registryVersion.endsWith('-canvas-output-v1'))
                const fixedOutput=definition.nodes.some(node=>node.type==='output.canvas@1')
                const portable=versioned&&!fixedOutput
                const localOutput=fixedOutput&&definition.nodes.filter(node=>node.type==='output.canvas@1').every(node=>{
                  const params=node.parameters
                  return params&&typeof params==='object'&&!Array.isArray(params)&&'canvasId' in params&&params.canvasId===data.document.id
                })
                const editingName=rename?.id===definition.id?rename:null
                const draggable=canPlaceWorkflow&&versioned&&(portable||localOutput&&boundRevision===undefined)
                const selected=selectedWorkflowId===definition.id
                const name=<InlineName value={editingName?.name??definition.name} fill selected={selected} edit={editingName?{
                  label:'Workflow 名称',maxLength:160,readOnly:placing,onCommit:saveName,onCancel:()=>setRename(null),
                }:undefined}/>
                return <li key={definition.id} ref={selected?selectedWorkflowRow:undefined}>
                  <div className="canvas-workflow-library-item" draggable={draggable&&!editingName} onDragStart={event=>{
                    if(editingName||!draggable){event.preventDefault();return}
                    event.dataTransfer.setData('application/x-forge-workflow',definition.id)
                    event.dataTransfer.effectAllowed='copy'
                  }}>
                    {editingName?name:<button type="button" className="canvas-workflow-name"
                      title={canEdit?'单击定位，双击重命名':'定位到画布'} aria-label={`选择 ${definition.name}`}
                      aria-keyshortcuts={canEdit?'F2':undefined}
                      aria-pressed={selected} onClick={()=>{
                        setSelectedWorkflowId(definition.id)
                        workflowLocationRef.current?.(data.objects.filter(object=>readWorkflowBinding(object)?.workflowDefinitionId===definition.id).map(object=>object.id))
                      }}
                      onDoubleClick={()=>editName(definition)} onKeyDown={event=>{
                        if(canEdit&&event.key==='F2'){event.preventDefault();editName(definition)}
                      }}>{name}</button>}
                  </div>
                  {canEdit&&<div className="canvas-workflow-library-actions" role="group" aria-label={`${definition.name} 操作`}>
                    {fixedOutput&&boundRevision!==undefined?<CanvasWorkflowAuthoring compact canvas={data} definitions={canvas.workflowDefinitions}
                      selectedId={definition.id} ready={placementReady} onSaved={async updated=>{await onSaved(updated);canvas.retryWorkflowBindings()}}/>:
                      <CanvasWorkflowEditorButton iconOnly projectId={project.id} canvasId={data.document.id} selection={definition}
                        label={`编辑 ${definition.name}`} bindToCanvas={portable&&boundRevision===definition.revision}
                        ready={placementReady&&versioned&&!fixedOutput} prepare={prepareWorkflowEdit} onSaved={refreshAfterWorkflowSave}/>}
                    <Button type="button" variant="ghost" size="icon-sm" title={fixedOutput?'放到画布':'复制'} aria-label={`${fixedOutput?'放到画布':'复制'} ${definition.name}`}
                      disabled={!placementReady||(fixedOutput?!canPlaceWorkflow||!localOutput||boundRevision!==undefined:definition.nodes.some(node=>
                        node.type==='asset.image@1'&&'inputs' in node&&Array.isArray(node.inputs)&&node.inputs.length>0))}
                      onClick={()=>fixedOutput?void placeWorkflow(definition.id):void updateWorkflow(async()=>{
                        const baseName=`${definition.name.slice(0,148)} · 副本`
                        const names=new Set(canvas.workflowDefinitions.map(item=>item.name))
                        let name=baseName
                        for(let number=2;names.has(name);number++)name=`${baseName} ${number}`
                        await apiClient.post(`${workflowPath}/${encodeURIComponent(definition.id)}/copy`,
                          {expectedRevision:definition.revision,name})
                        canvas.retryWorkflowBindings()
                      })}>{fixedOutput?<Layers3 size={16} aria-hidden="true"/>:<Copy size={16} aria-hidden="true"/>}</Button>
                    {(!managed||boundRevision===undefined)&&<Button type="button" variant="ghost" size="icon-sm"
                      title={managed?'放到画布':'开始'} aria-label={`${managed?'放到画布':'开始'} ${definition.name}`}
                      disabled={!placementReady||(!managed&&!canStart)||(boundRevision===undefined&&!draggable)}
                      onClick={event=>{
                        const opener=event.currentTarget
                        const begin=(id:string,canvasRevision:number)=>{
                          setSelectedWorkflowId(id)
                          if(!managed)start({id,canvasRevision,opener})
                        }
                        if(boundRevision===undefined)void placeWorkflow(definition.id,undefined,begin)
                        else if(!canvas.isSavePending())begin(definition.id,data.document.revision)
                      }}>{managed?<Layers3 size={16} aria-hidden="true"/>:<Play size={16} aria-hidden="true"/>}</Button>}
                    <Button type="button" variant="ghost" size="icon-sm" title="移出画布" aria-label={`将 ${definition.name} 移出画布`}
                      disabled={!placementReady||boundRevision===undefined}
                      onClick={event=>confirmRemove(definition.id,definition.name,event.currentTarget)}><Minus size={16} aria-hidden="true"/></Button>
                  </div>}
                </li>
              })}
            </ul>:<p>暂无已保存的 Workflow</p>}
          {placing&&<p role="status">{rename?'正在保存名称…':'正在处理…'}</p>}
          {pendingPlacement&&!placing&&<div role="alert">放置结果尚未确认。
            <Button type="button" variant="ghost" size="sm" disabled={!placementReady}
              onClick={()=>void updateWorkflow(()=>submitPlacement(pendingPlacement))}>重试放置</Button>
          </div>}
          {placementError&&<p role="alert">{placementError}</p>}
        </section>}
        resolveCanvasNode={(run,nodeId)=>{
          const binding=canvas.workflowBindings.find(item=>item.workflowDefinitionId===run.execution.workflowId&&
            item.definitionRevision===run.execution.definitionRevision&&item.nodeId===nodeId)
          const object=canvas.objects.find(item=>item.id===binding?.objectId)
          return object?{name:object.name,visible:!object.hidden}:undefined
        }} onOpenAsset={onOpenAsset}/>
    }}/>
    {removeWorkflow&&<DangerConfirmation action={removeWorkflow} onClose={()=>setRemoveWorkflow(null)} fallbackFocus={()=>document.querySelector<HTMLButtonElement>('button[aria-label="新建 Workflow"]')}/>}
    {outputSelection&&<Suspense fallback={null}><CanvasOutputCardDialog projectId={project.id} source={{canvasId:data.document.id,ids:outputSelection.ids,revision:outputSelection.revision}} opener={outputSelection.opener} fallbackFocus={()=>document.querySelector<HTMLElement>('.canvas-stage-scroll')} onClose={()=>setOutputSelection(null)} onAdded={onOutputAdded}/></Suspense>}
  </>
}
