import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Play, RefreshCw, Square } from 'lucide-react'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import { serverExecutionPort } from '../../app/service-access/execution-port'
import { CanvasExecutionController, type RunCommand, type RunDetail } from '../../services/workflow/canvas-execution'
import './canvas-execution.css'

export function CanvasExecutionPanel({projectId,canvasId,actorId,authEpoch,revision,canvasSaved=true,onProjection}:{projectId:string;canvasId:string;actorId:string;authEpoch:number;revision:number;canvasSaved?:boolean;onProjection:(detail:RunDetail|null)=>void}) {
  const controller=useMemo(()=>new CanvasExecutionController(serverExecutionPort(projectId,canvasId,actorId,authEpoch),localStorage),[projectId,canvasId,actorId,authEpoch])
  const state=useSyncExternalStore(controller.subscribe,controller.snapshot)
  const [scope,setScope]=useState<RunCommand['scope']['kind']>('all'),[target,setTarget]=useState(''),[expanded,setExpanded]=useState<string|null>(null)
  useEffect(()=>{void controller.open();return()=>controller.close()},[controller])
  useEffect(()=>{controller.invalidate();void controller.refresh()},[controller,revision,canvasSaved])
  useEffect(()=>{onProjection(state.detail);return()=>onProjection(null)},[state.detail,onProjection])
  const group=state.groups.find(g=>g.id===state.definitionId)
  const nodeId=group?.nodes.includes(target)?target:group?.nodes[0]??''
  const command:RunCommand={definitionId:state.definitionId,definitionRevision:group?.revision??0,scope:{kind:scope,nodeIds:scope==='all'?[]:nodeId?[nodeId]:[]},inputs:[],modelOverrides:[],expectedCanvasRevision:revision}
  const detail=state.detail,done=detail?.nodes.filter(n=>['succeeded','failed','cancelled'].includes(n.status)).length??0
  const reset=()=>{controller.invalidate();void controller.refresh()}
  return <details className="canvas-execution" onToggle={event=>{if(event.currentTarget.open)void controller.refresh()}}>
    <summary>Workflow 执行{detail&&<span className={`run-status run-${detail.execution.status}`}>{detail.execution.status}</span>}</summary>
    <div className="canvas-execution-body">
      <div className="execution-heading"><strong>{state.mode==='simulation'?'Simulation / Fake Execution':'Server Workflow Runtime'}</strong><Button className="ui-button" aria-label="刷新运行状态" disabled={state.busy} onClick={()=>void controller.refresh()}><RefreshCw size={14}/>刷新</Button></div>
      {state.mode==='simulation'&&<p>测试执行，仅 JSON 输出；不生成可交付资产。</p>}
      {state.loading?<p role="status">正在读取 Workflow 与运行记录…</p>:!group?<p>此画布尚未绑定 Workflow 节点。先完成绑定后再运行。</p>:<>
        <div className="execution-fields">
          <label>Workflow<Select label="执行 Workflow" value={group.id} disabled={state.busy||!!state.pending} onValueChange={id=>{controller.selectDefinition(id);setTarget('');setExpanded(null)}} options={state.groups.map(g=>({value:g.id,label:`${g.name} · v${g.revision}`}))}/></label>
          <label>执行范围<Select label="执行范围" value={scope} disabled={state.busy||!!state.pending} onValueChange={value=>{setScope(value as typeof scope);reset()}} options={[{value:'all',label:'全部节点'},{value:'single',label:'仅所选节点'},{value:'dependencies',label:'所选节点及依赖'}]}/></label>
          {scope!=='all'&&<label>节点<Select label="执行目标节点" value={nodeId} disabled={state.busy||!!state.pending} onValueChange={id=>{setTarget(id);reset()}} options={group.nodes.map(id=>({value:id,label:id}))}/></label>}
        </div>
        <p>固定 Definition Revision <strong>v{group.revision}</strong>{group.updateAvailable?' · 有新版本，当前绑定保持有效。':''}</p>
        {!group.valid&&<p role="alert">绑定异常：请先处理固定版本、缺失节点或整组版本冲突。</p>}
        {!state.canExecute&&<p>当前无法执行：请检查账号权限或浏览器存储状态。</p>}
        {!canvasSaved&&<p role="status">等待画布保存后再检查执行条件。</p>}
        <div className="execution-actions"><Button className="ui-button" disabled={!canvasSaved||state.busy||!state.canExecute||!group.valid||!!state.pending} onClick={()=>void controller.check(command)}>检查执行条件</Button><Button className="ui-button primary" disabled={!canvasSaved||state.busy||!state.canExecute||!group.valid||!state.check||!!state.pending} onClick={()=>void controller.start(command)}><Play size={14}/>确认启动</Button></div>
        {state.check&&<p role="status">检查通过 · v{state.check.definitionRevision} · 将执行 {state.check.selectedNodeIds.length} 个节点：{state.check.selectedNodeIds.join('、')}</p>}
      </>}
      {state.pending&&<div className="execution-recovery"><p>启动结果尚未确认。使用原命令键查询或恢复，不创建第二个任务。</p><Button className="ui-button" disabled={state.busy||!state.canExecute} onClick={()=>void controller.recover()}>恢复启动命令</Button></div>}
      {state.error&&<p className="execution-error" role="alert">{state.error}</p>}
      {detail&&<section className="execution-current" aria-label="当前 Workflow Run">
        <div className="execution-heading"><strong className={`run-status run-${detail.execution.status}`}>{detail.execution.status}</strong><span>v{detail.execution.definitionRevision}</span></div>
        <p className="execution-run-id">Run {detail.execution.id}</p>
        {group&&detail.execution.definitionRevision!==group.revision&&<p>历史运行版本与当前绑定不同，不在画布节点上覆盖当前状态。</p>}
        <progress value={done} max={Math.max(1,detail.nodes.length)} aria-label="Workflow 执行进度"/><span aria-live="polite">{done} / {detail.nodes.length} 个节点已结束</span>
        {detail.cancelRequested&&<p role="status">已请求取消，等待 Worker 确认停止。</p>}
        {detail.recoveryState==='outcome_unknown'&&<p role="alert">执行结果未知，需人工核查；禁止自动重放。</p>}
        {detail.execution.status==='pending'&&!detail.workerActive&&<p>等待 Worker 接管。长时间未推进时请检查服务状态。</p>}
        <div className="execution-actions"><Button className="ui-button" disabled={state.busy||!detail.canCancel||detail.cancelRequested} onClick={()=>void controller.cancel()}><Square size={14}/>取消运行</Button><Button className="ui-button" disabled title="安全重试 lineage 尚未实现；不会复活旧 Run">Run Retry · 不可用</Button><Button className="ui-button" disabled title="Node Retry 不具备安全执行收据保障">Node Retry · 不可用</Button></div>
        <ul className="execution-nodes">{detail.nodes.map(node=><li key={node.id}><Button className="ui-button" aria-expanded={expanded===node.id} onClick={()=>setExpanded(expanded===node.id?null:node.id)}><span>{node.nodeId}</span><span className={`run-status run-${node.status}`}>{node.status}</span></Button>{expanded===node.id&&<div><p>Attempt {node.attempts}{node.error?` · ${node.error}`:''}</p>{node.outputs!=null&&<pre aria-label="节点 JSON 测试输出">{JSON.stringify(node.outputs,null,2)}</pre>}</div>}</li>)}</ul>
      </section>}
      <section aria-label="Workflow 运行历史"><h4>运行历史</h4>{!state.history.length?<p>暂无运行记录。</p>:<ul className="execution-history">{state.history.map(run=><li key={run.id}><Button className="ui-button" aria-pressed={state.executionId===run.id} disabled={state.busy} onClick={()=>{controller.selectRun(run.id);setExpanded(null)}}><span>v{run.definitionRevision} · {new Date(run.createdAt).toLocaleString()}</span><span className={`run-status run-${run.status}`}>{run.status}</span></Button></li>)}</ul>}{state.nextCursor&&<Button className="ui-button" disabled={state.busy} onClick={()=>void controller.more()}>更多运行记录</Button>}</section>
    </div>
  </details>
}

export function LocalExecutionGate({bound}:{bound:boolean}) {
  return <details className="canvas-execution local-execution-gate"><summary>Workflow 执行</summary><div className="canvas-execution-body"><p>{bound?'Local Mode 不支持 Definition v2 执行。绑定与编辑仍可使用；运行需要 Server Workflow Runtime。':'先绑定 Workflow 节点；Local Mode 不支持 Definition v2 执行。'}</p><Button className="ui-button" disabled>启动运行 · Local 不支持</Button></div></details>
}
