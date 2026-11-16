import type {PromotedAsset} from '@/server-mode/promotion-intent'
import {ApiClientError,apiClient} from '@/api/client'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Play, RefreshCw, Square } from 'lucide-react'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import { serverExecutionPort } from '../../app/service-access/execution-port'
import { CanvasExecutionController, type RunCommand, type RunDetail } from '../../services/workflow/canvas-execution'
import {CanvasWorkflowOutputs} from './CanvasWorkflowOutputs'
import './canvas-execution.css'

type ProjectionItem={sinkNodeId:string;outputId:string|null;objectId:string|null;
  status:'pending'|'projected'|'history'|'conflict'|'failed'|'unavailable';projectionReceipt:string|null}
const nodeErrorLabels:Record<string,string>={
  dispatch_limit:'项目派发额度已用完',dependency_failed:'上游节点未完成',
  outcome_unknown:'派发结果未知，等待人工核查',blocked_by_recovery:'等待运行恢复',
  model_calls_disabled:'图片或文本模型调用已关闭',model_concurrency_limit:'模型服务繁忙，请稍后再发起',
  provider_rejected:'模型服务拒绝了请求',input_validation:'节点输入无效或来源不可用',
  output_validation:'节点返回的结果无效',executor_unavailable:'节点执行能力不可用',
  authorization:'项目权限已失效',graph_contract:'节点配置或执行版本不匹配',
  transient:'执行服务暂时不可用',retryable:'执行服务暂时不可用',
  definitive:'节点执行失败',cancelled:'节点已取消',
}
const nodeStatusLabels:Record<string,string>={pending:'等待',running:'运行中',succeeded:'成功',failed:'失败',
  cancelled:'已取消',awaiting_review:'等待审核',outcome_unknown:'结果未知',paused:'已暂停',needs_revision:'待修订'}
const canvasNodeTitles:Record<string,string>={
  'asset.text@1':'Text Input','asset.image@1':'Image Input','ai.image.generate@1':'AI Generate',
  'ai.text.generate@1':'AI Generate','output.canvas@1':'Canvas Output',
}
function frozenNodeName(run:RunDetail,nodeId:string){
  const nodes=run.definition?.nodes??[]
  const node=nodes.find(item=>item.id===nodeId)
  if(!node)return 'Workflow 节点'
  const title=canvasNodeTitles[node.type]??node.type
  const peers=nodes.filter(item=>item.type===node.type)
  return peers.length>1?`${title} ${peers.indexOf(node)+1}`:title
}
const projectionLabels={pending:'等待写回',projected:'已写回',history:'仅保留运行历史',conflict:'目标冲突',failed:'写回失败',unavailable:'未生成可写回结果'}

export function CanvasExecutionPanel({projectId,canvasId,actorId,authEpoch,revision,canvasSaved=true,onProjection,wholeGraphIds=[],preferredDefinitionId,onCanvasProjected,resolveCanvasNode,locateCanvasNode,onOpenAsset}:{projectId:string;canvasId:string;actorId:string;authEpoch:number;revision:number;canvasSaved?:boolean;onProjection:(detail:RunDetail|null)=>void;wholeGraphIds?:string[];preferredDefinitionId?:string;onCanvasProjected?:()=>Promise<void>;resolveCanvasNode?:(run:RunDetail,nodeId:string)=>{name:string;visible:boolean}|undefined;locateCanvasNode?:(run:RunDetail,nodeId:string)=>void;onOpenAsset?:(target:PromotedAsset)=>void}) {
  const controller=useMemo(()=>new CanvasExecutionController(serverExecutionPort(projectId,canvasId,actorId,authEpoch),localStorage),[projectId,canvasId,actorId,authEpoch])
  const state=useSyncExternalStore(controller.subscribe,controller.snapshot)
  const [scope,setScope]=useState<RunCommand['scope']['kind']>('all'),[target,setTarget]=useState(''),[expanded,setExpanded]=useState<string|null>(null)
  useEffect(()=>{void controller.open();return()=>controller.close()},[controller])
  useEffect(()=>{controller.invalidate();void controller.refresh()},[controller,revision,canvasSaved])
  useEffect(()=>{onProjection(state.detail);return()=>onProjection(null)},[state.detail,onProjection])
  const disclosure=useRef<HTMLDetailsElement>(null)
  const selectedCreated=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(!preferredDefinitionId||selectedCreated.current===preferredDefinitionId||state.busy||state.pending||
      !state.groups.some(group=>group.id===preferredDefinitionId))return
    selectedCreated.current=preferredDefinitionId
    setScope('all')
    setTarget('')
    setExpanded(null)
    if(state.definitionId!==preferredDefinitionId)controller.selectDefinition(preferredDefinitionId)
    if(disclosure.current){
      disclosure.current.open=true
      disclosure.current.querySelector('summary')?.focus()
    }
  },[controller,preferredDefinitionId,state.busy,state.definitionId,state.groups,state.pending])
  const group=state.groups.find(g=>g.id===state.definitionId)
  const wholeGraph=wholeGraphIds.includes(group?.id??'')
  const [projectionStatus,setProjectionStatus]=useState<{id:string;message:string}|null>(null)
  const [projecting,setProjecting]=useState<string|null>(null)
  const [projections,setProjections]=useState<{runId:string;items:ProjectionItem[]}|null>(null)
  const [preview,setPreview]=useState<{runId:string;outputId:string;url:string}|null>(null)
  const [previewLoading,setPreviewLoading]=useState<string|null>(null)
  const runId=state.detail?.execution.id
  const runStatus=state.detail?.execution.status
  const runSettled=runStatus!==undefined&&['succeeded','failed','cancelled','paused'].includes(runStatus)
  const projectionPath=runId?`/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/workflow-executions/${encodeURIComponent(runId)}/projection` as const:null
  useEffect(()=>{
    if(!wholeGraph||!runSettled||!runId||!projectionPath||!canvasSaved)return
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
          setProjectionStatus({id:runId,message:'已保留在运行历史。'})
          return
        }
      }catch{if(abort.signal.aborted)return}
      if(attempt<4)retry=setTimeout(()=>void poll(attempt+1),500)
      else setProjectionStatus({id:runId,message:'尚未写回。结果已保留，可重试写回。'})
    }
    void poll(0)
    return ()=>{abort.abort();clearTimeout(retry)}
  },[wholeGraph,runSettled,runStatus,runId,projectionPath,onCanvasProjected,canvasSaved])
  const retryProjection=async(sinkNodeId:string)=>{
    if(!runId||!projectionPath||projecting)return
    setProjecting(sinkNodeId)
    try{
      const result=await apiClient.post<{objectId:string|null}>(projectionPath,{sinkNodeId})
      const refreshed=await apiClient.get<{items:ProjectionItem[]}>(projectionPath)
      setProjections({runId,items:refreshed.items})
      await onCanvasProjected?.()
      setProjectionStatus({id:runId,message:result.objectId?'已写回画布。':'已保留在运行历史。'})
    }catch(error){
      const message=error instanceof ApiClientError&&error.status===409
        ?'写回目标或画布已变化，生成结果仍保留在运行历史。'
        :'写回失败，生成结果仍保留在运行历史。'
      setProjectionStatus({id:runId,message})
    }
    finally{setProjecting(null)}
  }
  const items=projections?.runId===runId?projections?.items??[]:[]
  const outputs=[...new Set(items.flatMap(item=>item.outputId?[item.outputId]:[]))]
  const loadPreview=async(outputId:string)=>{
    if(!runId||previewLoading)return
    setPreviewLoading(outputId)
    try{
      const route=`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(runId)}/outputs/${encodeURIComponent(outputId)}/content?preview=true` as const
      const result=await apiClient.get<{content:string;mediaType:string}>(route)
      if(result.mediaType!=='image/webp'||!result.content)throw Error('无法预览生成结果。')
      setPreview({runId,outputId,url:`data:image/webp;base64,${result.content}`})
    }catch(error){setProjectionStatus({id:runId,message:error instanceof Error?error.message:'无法预览生成结果。'})}
    finally{setPreviewLoading(null)}
  }
  const nodeId=group?.nodes.includes(target)?target:group?.nodes[0]??''
  const command:RunCommand={definitionId:state.definitionId,definitionRevision:group?.revision??0,scope:{kind:wholeGraph?'all':scope,nodeIds:wholeGraph||scope==='all'?[]:nodeId?[nodeId]:[]},inputs:[],modelOverrides:[],expectedCanvasRevision:revision}
  const detail=state.detail,done=detail?.nodes.filter(n=>['succeeded','failed','cancelled'].includes(n.status)).length??0
  const textGeneratorIds=new Set(detail?.definition?.nodes.filter(node=>node.type==='ai.text.generate@1').map(node=>node.id))
  const textNodeRuns=detail?.nodes.filter(node=>textGeneratorIds.has(node.nodeId)&&node.status==='succeeded').map(node=>node.id).sort().join(',')
  const imageGeneratorIds=new Set(detail?.definition?.nodes.filter(node=>node.type==='ai.image.generate@1').map(node=>node.id))
  const imageNodeRuns=detail?.nodes.filter(node=>imageGeneratorIds.has(node.nodeId)&&node.status==='succeeded').map(node=>node.id).sort().join(',')
  const issueRun=runStatus==='failed'||runStatus==='cancelled'||runStatus==='paused'
  const imageGenerationActive=imageGeneratorIds.size>0&&detail?.execution.workflowId===group?.id&&!runSettled
  const reset=()=>{controller.invalidate();void controller.refresh()}
  return <details ref={disclosure} className="canvas-execution" onToggle={event=>{if(event.currentTarget.open)void controller.refresh()}}>
    <summary>Workflow 执行{detail&&<span className={`run-status run-${detail.execution.status}`}>{detail.execution.status}</span>}</summary>
    <div className="canvas-execution-body">
      <div className="execution-heading"><strong>{state.mode==='simulation'?'Simulation / Fake Execution':'Server Workflow Runtime'}</strong><Button className="ui-button" aria-label="刷新运行状态" disabled={state.busy} onClick={()=>void controller.refresh()}><RefreshCw size={14}/>刷新</Button></div>
      {state.mode==='simulation'&&<p>{wholeGraph?'图片与调用均来自测试 fixture。':'测试执行使用模拟模型。'}</p>}
      {state.loading?<p role="status">正在读取 Workflow 与运行记录…</p>:!group?<p>此画布尚未绑定 Workflow 节点。先完成绑定后再运行。</p>:<>
        <div className="execution-fields">
          <label>Workflow<Select label="执行 Workflow" value={group.id} disabled={state.busy||!!state.pending} onValueChange={id=>{controller.selectDefinition(id);setTarget('');setExpanded(null)}} options={state.groups.map(g=>({value:g.id,label:`${g.name} · v${g.revision}`}))}/></label>
          {!wholeGraph&&<label>执行范围<Select label="执行范围" value={scope} disabled={state.busy||!!state.pending} onValueChange={value=>{setScope(value as typeof scope);reset()}} options={[{value:'all',label:'全部节点'},{value:'single',label:'仅所选节点'},{value:'dependencies',label:'所选节点及依赖'}]}/></label>}
          {!wholeGraph&&scope!=='all'&&<label>节点<Select label="执行目标节点" value={nodeId} disabled={state.busy||!!state.pending} onValueChange={id=>{setTarget(id);reset()}} options={group.nodes.map(id=>({value:id,label:id}))}/></label>}
        </div>
        <p>固定 Definition Revision <strong>v{group.revision}</strong>{group.updateAvailable?' · 有新版本，当前绑定保持有效。':''}</p>
        {!group.valid&&<p role="alert">绑定异常：请先处理固定版本、缺失节点或整组版本冲突。</p>}
        {!state.canExecute&&<p>当前无法执行：请检查账号权限或浏览器存储状态。</p>}
        {!canvasSaved&&<p role="status">等待画布保存后再检查执行条件。</p>}
        <div className="execution-actions"><Button className="ui-button" disabled={!canvasSaved||state.busy||!state.canExecute||!group.valid||!!state.pending||imageGenerationActive} onClick={()=>void controller.check(command)}>检查执行条件</Button><Button className="ui-button primary" disabled={!canvasSaved||state.busy||!state.canExecute||!group.valid||!state.check||!!state.pending||imageGenerationActive} onClick={()=>{
          if(imageGeneratorIds.size&&detail?.recoveryState==='outcome_unknown'&&!window.confirm('原运行结果待核查。确定发起一次新的图片生成？'))return
          void controller.start(command)
        }}><Play size={14}/>{imageGeneratorIds.size&&issueRun?'确认启动新生成':'确认启动'}</Button></div>
        {state.check&&<p role="status">检查通过 · v{state.check.definitionRevision} · {state.check.selectedNodeIds.length} 个节点</p>}
        {state.check?.dispatch&&<div role="status">
          <p>{state.check.dispatch.generatorCount} 个生成节点，最多派发 {state.check.dispatch.maximum} 次</p>
          <ul>{state.check.dispatch.media.filter(item=>item.maximum>0).map(item=><li key={item.kind}>
            {item.kind==='image'?'图像':'文本'}最多 {item.maximum} 次 · {item.available===null?'没有已报告的项目上限':`项目剩余 ${item.available} / ${item.limit} 次`}
          </li>)}</ul>
          {state.check.dispatch.mayPartiallyComplete&&<p>当前额度可能只能完成部分节点。Worker 会在每次派发前重新检查。</p>}
        </div>}
      </>}
      {state.pending&&<div className="execution-recovery"><p>启动结果尚未确认。使用原命令键查询或恢复，不创建第二个任务。</p><Button className="ui-button" disabled={state.busy||!state.canExecute} onClick={()=>void controller.recover()}>恢复启动命令</Button></div>}
      {state.error&&<p className="execution-error" role="alert">{state.error}</p>}
      {detail&&<section className="execution-current" aria-label="当前 Workflow Run">
        <div className="execution-heading"><strong className={`run-status run-${detail.execution.status}`}>{detail.execution.status}</strong><span>v{detail.execution.definitionRevision}</span></div>
        <p className="execution-run-id">Run {detail.execution.id}</p>
        {group&&detail.execution.definitionRevision!==group.revision&&<p>历史运行版本与当前绑定不同，不在画布节点上覆盖当前状态。</p>}
        <progress value={done} max={Math.max(1,detail.nodes.length)} aria-label="Workflow 执行进度"/><span aria-live="polite">{done} / {detail.nodes.length} 个节点已结束</span>
        {detail.cancelRequested&&!runSettled&&<p role="status">已请求取消，等待 Worker 确认停止。</p>}
        {detail.recoveryState==='outcome_unknown'&&<p role="alert">执行结果未知，需人工核查；禁止自动重放。</p>}
        {detail.execution.status==='pending'&&!detail.workerActive&&<p>等待 Worker 接管。长时间未推进时请检查服务状态。</p>}
        <div className="execution-actions"><Button className="ui-button" disabled={state.busy||!detail.canCancel||detail.cancelRequested} onClick={()=>void controller.cancel()}><Square size={14}/>取消运行</Button></div>
        {issueRun&&<div className="execution-run-outcome" aria-label="运行结果与重试">
          <p>{(detail.committedOutputCount??0)>0?'已成功节点的已提交结果保留在运行历史。':
            detail.committedOutputCount===0?'本次运行没有已提交结果。':'可在运行历史查看已提交结果。'}</p>
          {imageGeneratorIds.size&&!wholeGraph&&runStatus==='failed'
            ?<p>可重新检查执行条件，再确认启动新的生成。</p>
            :<p>当前不支持重试此 Run 或单个节点。</p>}
        </div>}
        {runSettled&&textNodeRuns&&<CanvasWorkflowOutputs key={JSON.stringify([actorId,authEpoch,projectId,runId,textNodeRuns])}
          projectId={projectId} actorId={actorId} runId={detail.execution.id} nodeRunIds={textNodeRuns}
          workflowName={detail.definition?.name??group?.name??'文本结果'} finishedAt={detail.execution.completedAt??detail.execution.createdAt}
          canPromote={state.canExecute&&runStatus==='succeeded'} onOpenAsset={onOpenAsset}/>}
        {!wholeGraph&&runSettled&&imageNodeRuns&&<CanvasWorkflowOutputs image key={JSON.stringify([actorId,authEpoch,projectId,runId,imageNodeRuns])}
          projectId={projectId} actorId={actorId} runId={detail.execution.id} nodeRunIds={imageNodeRuns}
          workflowName={detail.definition?.name??group?.name??'图片结果'} finishedAt={detail.execution.completedAt??detail.execution.createdAt}
          canPromote={state.canExecute&&runStatus==='succeeded'}/>}
        {wholeGraph&&runSettled&&<section aria-label="Canvas Output 状态">
          {runStatus!=='succeeded'&&outputs.length>0&&<p>部分完成 · 已保留 {outputs.length} 份生成结果</p>}
          {outputs.map((outputId,index)=><div key={outputId}>
            <Button type="button" disabled={Boolean(previewLoading)} onClick={()=>void loadPreview(outputId)}>
              {outputs.length===1?'查看共享生成结果':`查看生成结果 ${index+1}`}
            </Button>
            {preview&&preview.runId===runId&&preview.outputId===outputId&&<img className="execution-output-preview" src={preview.url}
              alt={outputs.length===1?'共享生成结果':`生成结果 ${index+1}`}/>}
          </div>)}
          <ul className="execution-history">{items.map((item,index)=><li key={item.sinkNodeId}>
            <span>Canvas Output{items.length>1?` ${index+1}`:''}</span>
            <span role="status">{projectionLabels[item.status]}{item.outputId&&outputs.length>1?` · 结果 ${outputs.indexOf(item.outputId)+1}`:''}</span>
            {(item.status==='pending'||item.status==='conflict'||item.status==='failed')&&
              <Button type="button" aria-label={items.length===1?'重新写回':`重新写回 Output ${index+1}`}
                disabled={Boolean(projecting)||!state.canExecute||!canvasSaved} onClick={()=>void retryProjection(item.sinkNodeId)}>重新写回</Button>}
          </li>)}</ul>
          {projectionStatus?.id===runId&&<p role="status">{projectionStatus?.message}</p>}
        </section>}
        <ul className="execution-nodes">{detail.nodes.map(node=>{
          const boundNode=resolveCanvasNode?.(detail,node.nodeId)
          const name=boundNode?.name??frozenNodeName(detail,node.nodeId)
          const reason=node.error?nodeErrorLabels[node.error]??'执行详情不可用':
            node.status==='failed'?'节点执行失败':node.status==='cancelled'&&runStatus==='cancelled'?'节点已取消':null
          const showDetails=expanded===node.id
          return <li key={node.id} className="execution-node">
            <Button className="ui-button" aria-expanded={showDetails} onClick={()=>setExpanded(showDetails?null:node.id)}>
              <span>{name}</span><span className={`run-status run-${node.status}`}>{nodeStatusLabels[node.status]??node.status}</span>
            </Button>
            {reason&&<div className="execution-node-issue">
              <p>{reason}</p><code aria-label="节点 ID">{node.nodeId}</code>
              {locateCanvasNode&&(boundNode?.visible
                ?<Button type="button" size="xs" variant="outline" onClick={()=>locateCanvasNode(detail,node.nodeId)}>定位到画布</Button>
                :<p>当前画布没有可定位的同版本节点。</p>)}
            </div>}
            {showDetails&&<div>
              {!reason&&<p>节点 ID <code>{node.nodeId}</code></p>}
              <p>Attempt {node.attempts}</p>
              {node.outputs!=null&&<pre aria-label="节点 JSON 测试输出">{JSON.stringify(node.outputs,null,2)}</pre>}
            </div>}
          </li>
        })}</ul>
      </section>}
      <section aria-label="Workflow 运行历史"><h4>运行历史</h4>{!state.history.length?<p>暂无运行记录。</p>:<ul className="execution-history">{state.history.map(run=><li key={run.id}><Button className="ui-button" aria-pressed={state.executionId===run.id} disabled={state.busy} onClick={()=>{controller.selectRun(run.id);setExpanded(null)}}><span>v{run.definitionRevision} · {new Date(run.createdAt).toLocaleString()}</span><span className={`run-status run-${run.status}`}>{run.status}</span></Button></li>)}</ul>}{state.nextCursor&&<Button className="ui-button" disabled={state.busy} onClick={()=>void controller.more()}>更多运行记录</Button>}</section>
    </div>
  </details>
}

export function LocalExecutionGate({bound}:{bound:boolean}) {
  return <details className="canvas-execution local-execution-gate"><summary>Workflow 执行</summary><div className="canvas-execution-body"><p>{bound?'Local Mode 不支持 Definition v2 执行。绑定与编辑仍可使用；运行需要 Server Workflow Runtime。':'先绑定 Workflow 节点；Local Mode 不支持 Definition v2 执行。'}</p><Button className="ui-button" disabled>启动运行 · Local 不支持</Button></div></details>
}
