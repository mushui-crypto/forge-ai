import {EmptyState} from '@/components/ui/empty-state'
import type {PromotedAsset} from '@/server-mode/promotion-intent'
import type {PersistedWorkflowDefinition,WorkflowDefinitionV2,WorkflowPort} from '@/infrastructure/repository/domain'
import {workflowOutputKind} from '@/server-mode/WorkflowOutputNode'
import {declaredWorkflowOutputs,workflowOutputStatus} from '@/presentation/workflow-outputs'
import {workflowNodeRole,workflowNodeTitle} from '@/presentation/workflow-node-titles'
import {ApiClientError,apiClient} from '@/api/client'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Play, RefreshCw, Square } from 'lucide-react'
import {DangerConfirmation,type DangerAction} from '../ui/danger-confirmation'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import { serverExecutionPort } from '../../app/service-access/execution-port'
import { CanvasExecutionController, displayedWorkflowNodeStatus, runStatusLabels, type RunCommand, type RunDetail, type ExecutionGroup } from '../../services/workflow/canvas-execution'
import {CanvasWorkflowOutputs,type CanvasDeclaredOutput,type CanvasOutputSink} from './CanvasWorkflowOutputs'
import './canvas-execution.css'

type LibraryRun={id:string;canvasRevision:number;opener:HTMLElement}
type WorkflowLibraryControls={start:(run:LibraryRun)=>void;canStart:boolean}
type ProjectionItem={sinkNodeId:string;outputId:string|null;objectId:string|null;
  status:'pending'|'projected'|'history'|'conflict'|'failed'|'unavailable';projectionReceipt:string|null}
const nodeErrorLabels:Record<string,string>={
  dispatch_limit:'项目派发额度已用完',dependency_failed:'上游节点未完成',
  outcome_unknown:'派发结果未知，等待人工核查',blocked_by_recovery:'等待运行恢复',
  model_calls_disabled:'图片或文本模型调用已关闭',model_concurrency_limit:'模型服务繁忙，请稍后再发起',
  provider_rejected:'模型服务拒绝了请求',prompt_too_long:'合并后的提示词太长。请缩短相连的文本，或让上游节点输出更简短的内容。',input_validation:'节点输入无效或来源不可用',
  output_validation:'节点返回的结果无效',executor_unavailable:'节点执行能力不可用',
  authorization:'项目权限已失效',graph_contract:'节点配置或执行版本不匹配',
  transient:'执行服务暂时不可用',retryable:'执行服务暂时不可用',
  definitive:'节点执行失败',cancelled:'节点已取消',
}
const canvasNodeTitles:Record<string,string>={
  'asset.text@1':'Text Input','asset.image@1':'Image Input','ai.image.generate@1':'AI Generate',
  'ai.text.generate@1':'生成文本','ai.image.describe@1':'生成文本','output.canvas@1':'Canvas Output',
}
function frozenNodeName(run:RunDetail,nodeId:string,wholeGraph:boolean,layerName?:string){
  const nodes=run.definition?.nodes??[]
  const node=nodes.find(item=>item.id===nodeId)
  if(!node)return layerName||'Workflow 节点'
  const role=workflowNodeRole(node)
  if(role)return workflowNodeTitle(role,layerName,node.name)
  const name=layerName||node.name?.trim()
  if(name)return name
  const title=!wholeGraph&&node.type==='ai.image.generate@1'
    ?node.nodeSchemaVersion===1?'文生图':node.nodeSchemaVersion&&node.nodeSchemaVersion>=2?'图生图':'图片生成'
    :canvasNodeTitles[node.type]??node.type
  const peers=nodes.filter(item=>item.type===node.type)
  return peers.length>1?`${title} ${peers.indexOf(node)+1}`:title
}
const projectionLabels={pending:'等待写回',projected:'已写回',history:'仅保留运行历史',conflict:'目标冲突',failed:'写回失败',unavailable:'未生成可写回结果'}

type CanvasOutputDefinition={
  nodes:readonly {id:string;type:string;name?:string;outputs?:readonly WorkflowPort[]}[]
  edges?:WorkflowDefinitionV2['edges']
}
function canvasOutputSinks(definition:CanvasOutputDefinition|undefined,run:RunDetail|null,items:ProjectionItem[]):CanvasOutputSink[]{
  if(!definition)return []
  const sinks=definition.nodes.filter(node=>node.type==='output.canvas@1')
  return sinks.map(node=>{
    const edge=definition.edges?.find(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id)
    const source=definition.nodes.find(candidate=>candidate.id===edge?.from.nodeId)
    const port=source?.outputs?.find(port=>port.id===edge?.from.portId)
    const projection=items.find(item=>item.sinkNodeId===node.id)
    const sinkRun=run?.nodes.find(item=>item.nodeId===node.id)
    const sourceRun=run?.nodes.find(item=>item.nodeId===source?.id)
    const runtimeStatus=workflowOutputStatus(!!port,run&&sinkRun?displayedWorkflowNodeStatus(run,sinkRun):undefined,
      sourceRun?.status,!!projection?.outputId)
    return {
      id:node.id,name:node.name?.trim(),
      source:source&&(source.name||canvasNodeTitles[source.type]||source.type),
      expectedKind:workflowOutputKind(port?.dataType),
      outputId:projection?.outputId??null,runtimeStatus,
      projectionStatus:projection&&projectionLabels[projection.status],
    }
  })
}

export function CanvasExecutionPanel({projectId,canvasId,actorId,authEpoch,revision,canvasSaved=true,onProjection,wholeGraphIds=[],workflowDefinitions,prepareOutputRerun,preferredDefinitionId,onCanvasProjected,resolveCanvasNode,locateCanvasNode,onOpenAsset,showRunHistory=false,selectedWorkflowId,workflowLibrary,workflowActions}:{projectId:string;canvasId:string;actorId:string;authEpoch:number;revision:number;canvasSaved?:boolean;showRunHistory?:boolean;selectedWorkflowId?:string;workflowLibrary?:(controls:WorkflowLibraryControls)=>ReactNode;workflowActions?:(group:ExecutionGroup|undefined)=>ReactNode;onProjection:(detail:RunDetail|null)=>void;wholeGraphIds?:string[];workflowDefinitions?:readonly PersistedWorkflowDefinition[];prepareOutputRerun?:()=>Promise<number>;preferredDefinitionId?:string;onCanvasProjected?:()=>Promise<void>;resolveCanvasNode?:(run:RunDetail,nodeId:string)=>{name:string;visible:boolean}|undefined;locateCanvasNode?:(run:RunDetail,nodeId:string)=>void;onOpenAsset?:(target:PromotedAsset)=>void}) {
  const controller=useMemo(()=>new CanvasExecutionController(serverExecutionPort(projectId,canvasId,actorId,authEpoch),localStorage),[projectId,canvasId,actorId,authEpoch])
  const state=useSyncExternalStore(controller.subscribe,controller.snapshot)
  const [scope,setScope]=useState<RunCommand['scope']['kind']>('all'),[target,setTarget]=useState(''),[expanded,setExpanded]=useState<string|null>(null)
  const latestProps=useRef({revision,canvasSaved,preferredDefinitionId})
  latestProps.current={revision,canvasSaved,preferredDefinitionId}
  const initialized=useRef<{controller:CanvasExecutionController;revision:number;canvasSaved:boolean;preferredDefinitionId?:string}|null>(null)
  useEffect(()=>{
    initialized.current={controller,...latestProps.current}
    void controller.open()
    const onVisibility=()=>{
      if(document.hidden)controller.pausePolling()
      else controller.resume()
    }
    document.addEventListener('visibilitychange',onVisibility)
    return()=>{
      document.removeEventListener('visibilitychange',onVisibility)
      controller.close()
    }
  },[controller])
  useEffect(()=>{
    const current=initialized.current
    if(current?.controller===controller&&current.revision===revision&&current.canvasSaved===canvasSaved&&current.preferredDefinitionId===preferredDefinitionId)return
    initialized.current={controller,revision,canvasSaved,preferredDefinitionId}
    controller.invalidate()
    void controller.refresh()
  },[controller,revision,canvasSaved,preferredDefinitionId])
  useEffect(()=>{onProjection(state.detail);return()=>onProjection(null)},[state.detail,onProjection])
  const selectedCreated=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(!preferredDefinitionId||selectedCreated.current===preferredDefinitionId||state.busy||state.pending||
      !state.groups.some(group=>group.id===preferredDefinitionId))return
    selectedCreated.current=preferredDefinitionId
    setScope('all')
    setTarget('')
    setExpanded(null)
    if(state.definitionId!==preferredDefinitionId)controller.selectDefinition(preferredDefinitionId)
  },[controller,preferredDefinitionId,state.busy,state.definitionId,state.groups,state.pending])
  const [restart,setRestart]=useState<DangerAction|null>(null)
  const group=state.groups.find(g=>g.id===state.definitionId)
  const wholeGraph=wholeGraphIds.includes(group?.id??'')
  const [projectionStatus,setProjectionStatus]=useState<{id:string;message:string}|null>(null)
  const [projecting,setProjecting]=useState<string|null>(null)
  const [projections,setProjections]=useState<{runId:string;items:ProjectionItem[]}|null>(null)
  const runId=state.detail?.execution.id
  const runStatus=state.detail?.execution.status
  const runHasSinks=Boolean(state.detail?.definition?.nodes.some(node=>node.type==='output.canvas@1'))
  const runSettled=runStatus!==undefined&&['succeeded','failed','cancelled','paused'].includes(runStatus)
  const retainedResult=showRunHistory?'生成结果仍可在运行历史查看。':'生成结果仍可在项目的 Workflow 执行记录中查看。'
  const projectionPath=runId?`/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/workflow-executions/${encodeURIComponent(runId)}/projection` as const:null
  useEffect(()=>{
    if((!wholeGraph&&!runHasSinks)||!runSettled||!runId||!projectionPath||!canvasSaved)return
    const abort=new AbortController()
    let retry:ReturnType<typeof setTimeout>|undefined
    const poll=async(attempt:number)=>{
      try{
        const result=await apiClient.get<{status:string;items:ProjectionItem[]}>(projectionPath,abort.signal)
        if(abort.signal.aborted)return
        setProjections({runId,items:result.items})
        if(result.items.some(item=>item.status==='projected')&&attempt===0)await onCanvasProjected?.()
        if(result.items.length&&result.items.every(item=>item.status!=='pending')){
          if(attempt>0&&result.items.some(item=>item.status==='projected'))await onCanvasProjected?.()
          return
        }
        if(result.status==='projected'){
          setProjectionStatus({id:runId,message:'已写回画布。'})
          await onCanvasProjected?.()
          return
        }
        if(result.status==='history'){
          setProjectionStatus({id:runId,message:retainedResult})
          return
        }
      }catch{if(abort.signal.aborted)return}
      if(attempt<4)retry=setTimeout(()=>void poll(attempt+1),500)
      else setProjectionStatus({id:runId,message:'尚未写回。结果已保留，可重试写回。'})
    }
    void poll(0)
    return ()=>{abort.abort();clearTimeout(retry)}
  },[wholeGraph,runHasSinks,runSettled,runStatus,runId,projectionPath,onCanvasProjected,canvasSaved,retainedResult])
  const retryProjection=async(sinkNodeId:string)=>{
    if(!runId||!projectionPath||projecting)return
    setProjecting(sinkNodeId)
    try{
      const result=await apiClient.post<{objectId:string|null}>(projectionPath,{sinkNodeId})
      const refreshed=await apiClient.get<{items:ProjectionItem[]}>(projectionPath)
      setProjections({runId,items:refreshed.items})
      await onCanvasProjected?.()
      setProjectionStatus({id:runId,message:result.objectId?'已写回画布。':retainedResult})
    }catch(error){
      const message=error instanceof ApiClientError&&error.status===409
        ?`写回目标或画布已变化。${retainedResult}`
        :`写回失败。${retainedResult}`
      setProjectionStatus({id:runId,message})
    }
    finally{setProjecting(null)}
  }
  const items=projections?.runId===runId?projections?.items??[]:[]
  const outputs=[...new Set(items.flatMap(item=>item.outputId?[item.outputId]:[]))]
  const nodeId=group?.nodes.includes(target)?target:group?.nodes[0]??''
  const command:RunCommand={definitionId:state.definitionId,definitionRevision:group?.revision??0,scope:{kind:wholeGraph?'all':scope,nodeIds:wholeGraph||scope==='all'?[]:nodeId?[nodeId]:[]},inputs:[],modelOverrides:[],expectedCanvasRevision:revision}
  const detail=state.detail,done=detail?.nodes.filter(n=>['succeeded','failed','cancelled'].includes(n.status)).length??0
  const frozenDefinition:CanvasOutputDefinition|undefined=detail?.definition
  const frozenNames=new Map(frozenDefinition?.nodes.map(node=>[node.id,node.name?.trim()]))
  const outputSources=new Map(detail?.nodes.map(node=>[node.id,frozenNames.get(node.nodeId)||frozenNodeName(detail,node.nodeId,wholeGraph)]))
  const planned=workflowDefinitions?.find(item=>item.id===state.definitionId&&(!group||item.revision===group.revision))
  const plannedDefinition=planned&&'schemaVersion' in planned?planned:undefined
  const idleSinks=!detail&&wholeGraph?canvasOutputSinks(plannedDefinition,null,[]):[]
  const runSinks=canvasOutputSinks(frozenDefinition,detail,items)
  const outputDefinition=detail?detail.definition:plannedDefinition
  const declared=outputDefinition?.workflowOutputs===undefined?undefined:
    declaredWorkflowOutputs(outputDefinition).map<CanvasDeclaredOutput>(({selection,node,port})=>{
      const nodeRun=detail?.nodes.find(item=>item.nodeId===node.id)
      const title=node.name||(detail?frozenNodeName(detail,node.id,wholeGraph):canvasNodeTitles[node.type]??node.type)
      return {...selection,source:`${title} · ${port.name}`,dataType:port.dataType,nodeRunId:nodeRun?.id,attempt:nodeRun?.attempts,
        state:detail&&nodeRun?displayedWorkflowNodeStatus(detail,nodeRun):undefined}
    })
  const refreshedImages=useRef('')
  const textGeneratorIds=new Set(detail?.definition?.nodes.filter(node=>node.type==='ai.text.generate@1'||node.type==='ai.image.describe@1').map(node=>node.id))
  const textNodeRuns=detail?.nodes.filter(node=>textGeneratorIds.has(node.nodeId)&&node.status==='succeeded').map(node=>node.id).sort().join(',')
  const imageGeneratorIds=new Set(detail?.definition?.nodes.filter(node=>node.type==='ai.image.generate@1').map(node=>node.id))
  const imageNodeRuns=detail?.nodes.filter(node=>imageGeneratorIds.has(node.nodeId)&&node.status==='succeeded').map(node=>node.id).sort().join(',')
  const imageProgress=detail?.nodes.filter(node=>imageGeneratorIds.has(node.nodeId))??[]
  const imageDone=imageProgress.filter(node=>node.status==='succeeded').length
  const refreshKey=runId&&imageProgress.length&&!wholeGraph?runId+':'+(imageNodeRuns??''):''
  useEffect(()=>{
    if(!canvasSaved||!refreshKey||!onCanvasProjected||refreshedImages.current===refreshKey)return
    refreshedImages.current=refreshKey
    void onCanvasProjected().catch(()=>{if(refreshedImages.current===refreshKey)refreshedImages.current=''})
  },[canvasSaved,refreshKey,onCanvasProjected])
  const nodeOrder=new Map(detail?.definition?.nodes.map((node,index)=>[node.id,index]))
  const orderedNodes=detail?.nodes.slice().sort((a,b)=>(nodeOrder.get(a.nodeId)??Infinity)-(nodeOrder.get(b.nodeId)??Infinity))
  const issueRun=runStatus==='failed'||runStatus==='cancelled'||runStatus==='paused'
  const failedNode=orderedNodes?.find(node=>node.error&&!['dependency_failed','cancelled','blocked_by_recovery'].includes(node.error))
  const failureReason=failedNode?.error==='executor_unavailable'&&imageGeneratorIds.has(failedNode.nodeId)
    ?'当前运行环境无法处理图片输出。'
    :failedNode?.error?nodeErrorLabels[failedNode.error]??'请查看运行详情。':'请查看运行详情。'
  const imageGenerationActive=imageGeneratorIds.size>0&&detail?.execution.workflowId===group?.id&&!runSettled
  const [requestedRun,setRequestedRun]=useState<LibraryRun|null>(null)
  const executeActions=useRef<HTMLDivElement>(null)
  const processingRun=useRef<LibraryRun|null>(null)
  const [libraryRunError,setLibraryRunError]=useState<{id:string;message:string}|null>(null)
  const selectedError=libraryRunError?.id===selectedWorkflowId?libraryRunError?.message:undefined
  const showSelectedRun=!workflowLibrary||Boolean(selectedWorkflowId&&detail?.execution.workflowId===selectedWorkflowId)
  const showSelectionStatus=!workflowLibrary||Boolean(selectedWorkflowId&&state.definitionId===selectedWorkflowId)
  useEffect(()=>{
    if(!workflowLibrary||!selectedWorkflowId||state.busy||state.pending||requestedRun||restart)return
    controller.selectDefinition(selectedWorkflowId,true)
  },[controller,workflowLibrary,selectedWorkflowId,state.busy,state.pending,requestedRun,restart])

  useEffect(()=>{
    if(!requestedRun||requestedRun===processingRun.current||revision<requestedRun.canvasRevision)return
    processingRun.current=requestedRun
    const run=async()=>{
      try{
        if(revision!==requestedRun.canvasRevision)throw Error('画布已更新，请重新开始。')
        controller.selectDefinition(requestedRun.id,true)
        await controller.refresh()
        const current=controller.snapshot()
        const selected=current.groups.find(item=>item.id===requestedRun.id)
        if(!selected?.valid||!current.canExecute||current.pending)throw Error('当前 Workflow 无法开始。')
        const currentRun=current.detail
        if(currentRun?.execution.workflowId===selected.id&&['pending','running','awaiting_review'].includes(currentRun.execution.status))
          throw Error('此 Workflow 正在运行。')
        const command:RunCommand={definitionId:selected.id,definitionRevision:selected.revision,scope:{kind:'all',nodeIds:[]},
          inputs:[],modelOverrides:[],expectedCanvasRevision:revision}
        await controller.check(command)
        const checked=controller.snapshot()
        if(!checked.check){
          setLibraryRunError({id:requestedRun.id,message:checked.error||'运行条件已变化，请重新开始。'})
          return
        }
        if(currentRun?.recoveryState==='outcome_unknown'){
          setRestart({title:'启动新的生成？',description:'原运行结果仍待核查。',confirmLabel:'启动新生成',
            opener:requestedRun.opener,run:async()=>{await controller.start(command)}})
        }else await controller.start(command)
      }catch(error){
        setLibraryRunError({id:requestedRun.id,message:error instanceof Error?error.message:'无法开始 Workflow。'})
      }finally{setRequestedRun(null)}
    }
    void run()
  },[controller,requestedRun,revision])
  const reset=()=>{controller.invalidate();void controller.refresh()}
  function queueRun(run:LibraryRun){setLibraryRunError(null);setExpanded(null);setRequestedRun(run)}
  const rerunDisabled=!canvasSaved||state.busy||Boolean(state.pending||requestedRun||restart)
  const rerun=group?.valid&&detail?.execution.workflowId===group.id&&detail.execution.definitionRevision===group.revision&&
    state.canExecute&&runSettled&&(!workflowLibrary||prepareOutputRerun)
    ?(opener:HTMLElement)=>{
      if(rerunDisabled)return
      if(workflowLibrary&&prepareOutputRerun)void prepareOutputRerun().then(canvasRevision=>queueRun({id:group.id,canvasRevision,opener})).catch(error=>{
        setLibraryRunError({id:group.id,message:error instanceof Error?error.message:'无法开始 Workflow。'})
      })
      else{
        executeActions.current?.focus({preventScroll:true})
        executeActions.current?.scrollIntoView({block:'nearest'})
        void controller.check(command)
      }
    }:undefined
  return <section className="canvas-execution" aria-label="Workflow">
    {restart&&<DangerConfirmation action={restart} onClose={()=>setRestart(null)}/>}
    <div className="canvas-execution-body execution-unified-body">
      {workflowLibrary?.({
        canStart:state.canExecute&&!state.busy&&!state.pending&&!requestedRun,
        start:queueRun,
      })}
      {selectedError&&<p role="alert">{selectedError}</p>}
      {!workflowLibrary&&<>
      <div className="execution-heading"><Button className="ui-button" aria-label="刷新运行状态" disabled={state.busy} onClick={()=>void controller.refresh()}><RefreshCw size={14}/>刷新</Button></div>
      {!state.loading&&!group&&workflowActions?.(undefined)}
      {state.loading?<p role="status">正在读取 Workflow 与运行记录…</p>:!group?<EmptyState compact title="当前画布没有已保存并绑定的 Workflow"/>:<>
        <div className="execution-fields">
          <label>运行流程<Select label="执行 Workflow" value={group.id} disabled={state.busy||!!state.pending} onValueChange={id=>{controller.selectDefinition(id);setTarget('');setExpanded(null)}} options={state.groups.map(g=>({value:g.id,label:`${g.name} · v${g.revision}`}))}/></label>
          {workflowActions&&<div className="execution-actions">{workflowActions(group)}</div>}
          {!wholeGraph&&<label>执行范围<Select label="执行范围" value={scope} disabled={state.busy||!!state.pending} onValueChange={value=>{setScope(value as typeof scope);reset()}} options={[{value:'all',label:'全部节点'},{value:'single',label:'仅所选节点'},{value:'dependencies',label:'所选节点及依赖'}]}/></label>}
          {!wholeGraph&&scope!=='all'&&<label>节点<Select label="执行目标节点" value={nodeId} disabled={state.busy||!!state.pending} onValueChange={id=>{setTarget(id);reset()}} options={group.nodes.map(id=>({value:id,label:id}))}/></label>}
        </div>
        {group.updateAvailable&&<p role="status">有新版本 · 当前绑定 v{group.revision}</p>}
        {!group.valid&&<p role="alert">绑定异常：请先处理固定版本、缺失节点或整组版本冲突。</p>}
        {!state.canExecute&&<p>当前无法执行：请检查账号权限或浏览器存储状态。</p>}
        {!canvasSaved&&<p role="status">等待画布保存后再检查执行条件。</p>}
        <div className="execution-actions" ref={executeActions} role="group" aria-label="Workflow 执行操作" tabIndex={-1}><Button className="ui-button" disabled={!canvasSaved||state.busy||!state.canExecute||!group.valid||!!state.pending||imageGenerationActive} onClick={()=>void controller.check(command)}>检查执行条件</Button><Button className="ui-button primary" disabled={!canvasSaved||state.busy||!state.canExecute||!group.valid||!state.check||!!state.pending||imageGenerationActive} onClick={event=>{
          if(imageGeneratorIds.size&&detail?.recoveryState==='outcome_unknown'){
            setRestart({title:'启动新的图片生成？',description:'原运行结果仍待核查。',confirmLabel:'启动新生成',
              opener:event.currentTarget,run:async()=>{await controller.start(command)}})
            return
          }
          void controller.start(command)
        }}><Play size={14}/>{imageGeneratorIds.size&&issueRun?'确认启动新生成':'确认启动'}</Button></div>
        {state.check&&<p role="status">检查通过 · v{state.check.definitionRevision} · {state.check.selectedNodeIds.length} 个节点</p>}
        {state.check?.dispatch&&<div role="status">
          <p>{state.check.dispatch.generatorCount} 个生成节点，最多派发 {state.check.dispatch.maximum} 次</p>
          <ul>{state.check.dispatch.media.filter(item=>item.maximum>0).map(item=><li key={item.kind}>
            {item.kind==='image'?'图像':'文本'}最多 {item.maximum} 次 · {item.available===null?'没有已报告的项目上限':`项目剩余 ${item.available} / ${item.limit} 次`}
          </li>)}</ul>
          {state.check.dispatch.mayPartiallyComplete&&<p>当前额度可能只能完成部分节点。</p>}
        </div>}
      </>}
      </>}
      {state.pending&&(!workflowLibrary||state.pending.command.definitionId===selectedWorkflowId)&&<div className="execution-recovery"><p>启动结果尚未确认。</p><Button className="ui-button" disabled={state.busy||!state.canExecute} onClick={()=>void controller.recover()}>恢复启动命令</Button></div>}
      {showSelectionStatus&&state.error&&state.error!==selectedError&&<p className="execution-error" role="alert">{state.error}</p>}
      {workflowLibrary&&showSelectionStatus&&!detail&&!state.loading&&!state.pending&&!requestedRun&&!state.error&&!selectedError&&
        <p>暂无运行记录</p>}
      {showSelectionStatus&&idleSinks.length>0&&<CanvasWorkflowOutputs key={`${group?.id}:${group?.revision}`}
        projectId={projectId} actorId={actorId} workflowName={group?.name??'Workflow'} canPromote={false} sinks={idleSinks}/>}
      {showSelectionStatus&&!detail&&declared&&<CanvasWorkflowOutputs projectId={projectId} actorId={actorId}
        workflowName={plannedDefinition?.name??'Workflow'} canPromote={false} declared={declared}/>}
      {showSelectedRun&&detail&&<section className="execution-current" aria-label="当前 Workflow Run" data-run-id={runId}>
        <div className="execution-heading">
          <strong className={`run-status run-${detail.execution.status}`}>{runStatusLabels[detail.execution.status]??detail.execution.status}</strong>
          {detail.canCancel&&!detail.cancelRequested&&!runSettled&&<Button className="ui-button" disabled={state.busy} onClick={()=>void controller.cancel()}><Square size={14}/>取消运行</Button>}
        </div>
        {runStatus==='failed'&&<p className="execution-failure-reason">{failureReason}</p>}
        {!runSettled&&<>
          <progress value={imageProgress.length?imageDone:done} max={Math.max(1,imageProgress.length||detail.nodes.length)} aria-label={imageProgress.length?'图片生成进度':'Workflow 执行进度'}/><span aria-live="polite">
            {imageProgress.length?<>{imageDone} / {imageProgress.length} 张图片已生成</>:<>{done} / {detail.nodes.length} 个节点已结束</>}
          </span>
          {detail.cancelRequested&&<p role="status">正在取消运行…</p>}
          {detail.execution.status==='pending'&&!detail.workerActive&&<p>等待运行…</p>}
        </>}
        {detail.recoveryState==='outcome_unknown'&&<p role="alert">暂无法确认运行结果，需要核查。</p>}
        {issueRun&&(wholeGraph||!imageGeneratorIds.size)&&Boolean(detail.committedOutputCount)&&<p>已保留 {detail.committedOutputCount} 份结果</p>}
        {declared&&<CanvasWorkflowOutputs key={JSON.stringify([actorId,authEpoch,projectId,runId,'declared'])}
          projectId={projectId} actorId={actorId} runId={detail.execution.id} declared={declared}
          workflowName={detail.definition?.name??group?.name??'Workflow'} finishedAt={detail.execution.completedAt??detail.execution.createdAt}
          canPromote={state.canExecute&&runStatus==='succeeded'} onOpenAsset={onOpenAsset} onRerun={rerun} rerunDisabled={rerunDisabled}/>}
        {declared===undefined&&runSettled&&textNodeRuns&&<CanvasWorkflowOutputs key={JSON.stringify([actorId,authEpoch,projectId,runId,textNodeRuns])}
          projectId={projectId} actorId={actorId} runId={detail.execution.id} nodeRunIds={textNodeRuns}
          workflowName={detail.definition?.name??group?.name??'文本结果'} finishedAt={detail.execution.completedAt??detail.execution.createdAt}
          sourceNames={outputSources} canPromote={state.canExecute&&runStatus==='succeeded'} onOpenAsset={onOpenAsset} onRerun={rerun} rerunDisabled={rerunDisabled}/>}
        {declared===undefined&&!wholeGraph&&!runHasSinks&&runSettled&&imageNodeRuns&&<CanvasWorkflowOutputs image key={JSON.stringify([actorId,authEpoch,projectId,runId,imageNodeRuns])}
          projectId={projectId} actorId={actorId} runId={detail.execution.id} nodeRunIds={imageNodeRuns}
          workflowName={detail.definition?.name??group?.name??'图片结果'} finishedAt={detail.execution.completedAt??detail.execution.createdAt}
          sourceNames={outputSources} canPromote={state.canExecute&&runStatus==='succeeded'} onOpenAsset={onOpenAsset} onRerun={rerun} rerunDisabled={rerunDisabled}/>}
        {runSinks.length>0&&<CanvasWorkflowOutputs key={JSON.stringify([actorId,authEpoch,projectId,runId,outputs])}
          projectId={projectId} actorId={actorId} runId={detail.execution.id}
          workflowName={detail.definition?.name??group?.name??'图片结果'} finishedAt={detail.execution.completedAt??detail.execution.createdAt}
          canPromote={state.canExecute&&runStatus==='succeeded'} onOpenAsset={onOpenAsset} onRerun={rerun} rerunDisabled={rerunDisabled}
          sinks={runSinks.map((sink,index)=>{
            const status=items.find(item=>item.sinkNodeId===sink.id)?.status
            const canWriteBack=status==='pending'||status==='conflict'||status==='failed'
            return {...sink,actions:canWriteBack&&
              <Button type="button" aria-label={runSinks.length===1?'重新写回':`重新写回 Output ${index+1}`}
                disabled={Boolean(projecting)||!state.canExecute||!canvasSaved} onClick={()=>void retryProjection(sink.id)}>重新写回</Button>}
          })}
          feedback={<>
            {runStatus!=='succeeded'&&outputs.length>0&&<p>部分完成 · 已保留 {outputs.length} 份生成结果</p>}
            {projectionStatus?.id===runId&&<p role="status">{projectionStatus?.message}</p>}
          </>}/>}
        <section key={runId} className="execution-run-details" aria-label="运行详情">
          <h4>运行详情</h4>
          <div className="execution-run-detail-content">
            <p>流程版本 v{detail.execution.definitionRevision}{group&&detail.execution.definitionRevision!==group.revision?' · 与当前绑定不同':''}</p>
            <ul className="execution-nodes">{orderedNodes?.map(node=>{
              const boundNode=resolveCanvasNode?.(detail,node.nodeId)
              const name=frozenNodeName(detail,node.nodeId,wholeGraph,boundNode?.name)
              const status=displayedWorkflowNodeStatus(detail,node)
              const reason=node.error?nodeErrorLabels[node.error]??'执行详情不可用':
                node.status==='failed'?'节点执行失败':node.status==='cancelled'&&runStatus==='cancelled'?'节点已取消':null
              const showDetails=expanded===node.id
              return <li key={node.id} className="execution-node">
                <Button className="ui-button" aria-expanded={showDetails} onClick={()=>setExpanded(showDetails?null:node.id)}>
                  <span>{name}</span><span className={`run-status run-${status}`}>{runStatusLabels[status]??status}</span>
                </Button>
                {reason&&<div className="execution-node-issue">
                  <p>{reason}</p>
                  {locateCanvasNode&&(boundNode?.visible
                    ?<Button type="button" size="xs" variant="outline" onClick={()=>locateCanvasNode(detail,node.nodeId)}>定位到画布</Button>
                    :<p>当前画布没有可定位的同版本节点。</p>)}
                </div>}
                {showDetails&&<div className="execution-node-diagnostics">
                  <p>节点 ID <code>{node.nodeId}</code></p>
                  <p>尝试次数 {node.attempts}</p>
                  {node.outputs!=null&&<pre aria-label="节点 JSON 测试输出">{JSON.stringify(node.outputs,null,2)}</pre>}
                </div>}
              </li>
            })}</ul>
          </div>
        </section>
      </section>}
      {showRunHistory&&<section aria-label="Workflow 运行历史"><h4>运行历史</h4>{!state.history.length?<EmptyState compact title="暂无运行记录"/>:<ul className="execution-history">{state.history.map(run=><li key={run.id}><Button className="ui-button" aria-pressed={state.executionId===run.id} disabled={state.busy} onClick={()=>{controller.selectRun(run.id);setExpanded(null)}}><span>v{run.definitionRevision} · {new Date(run.createdAt).toLocaleString()}</span><span className={`run-status run-${run.status}`}>{runStatusLabels[run.status]??run.status}</span></Button></li>)}</ul>}{state.nextCursor&&<Button className="ui-button" disabled={state.busy} onClick={()=>void controller.more()}>更多运行记录</Button>}</section>}
    </div>
  </section>
}
