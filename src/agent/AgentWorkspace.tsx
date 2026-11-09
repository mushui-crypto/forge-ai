import {useEffect,useMemo,useState} from 'react'
import {Button} from '@/components/ui/button'
import {Select} from '@/components/ui/select'
import {StatusBadge} from '@/components/ui/status-badge'
import {useAiTaskManager} from '@/ai/useAiTaskManager'
import type {AgentPlan,ExecutionContextSnapshot,Task,TaskRun} from '@/infrastructure/repository/domain'
import type {AgentInvocation} from '@/infrastructure/repository/agent-runtime-repository'
import {useFormalAgentTasks} from './useFormalAgentTasks'
import './agent.css'

export type AgentTaskRecord={task:Task;plan:AgentPlan;runs:TaskRun[];runtimeMode?:'mock'|'tokenbox';invocations?:AgentInvocation[]}
type Status='planning'|'ready'|'queued'|'running'|'paused'|'awaiting_approval'|'cancelled'|'failed'|'succeeded'
type Props={
 project:{id:string;name:string;description:string;style:string;specs?:Record<string,string>}
 initialPrompt?:string
 records:AgentTaskRecord[];selectedId:string;busy:boolean;error:string;recovery:string
 onSelect:(id:string)=>void;onCreate:(intent:string,mode:'mock'|'tokenbox')=>Promise<string|null>;onExecute:(id:string,retry?:boolean)=>Promise<boolean>
 onCancel:(id:string)=>Promise<boolean>;onControl:(runId:string,action:'pause'|'resume')=>Promise<boolean>
 onRefresh:()=>Promise<void>;onWorkflow:()=>void;onCanvas:()=>void;compact?:boolean
}
const labels:Record<Status,string>={planning:'规划中',ready:'等待确认',queued:'排队中',running:'执行中',paused:'已暂停',awaiting_approval:'等待审核',cancelled:'已取消',failed:'失败',succeeded:'已完成'}
function statusOf(record:AgentTaskRecord):Status{
 const run=record.runs.at(-1)
 if(run){const status:Record<TaskRun['status'],Status>={pending:'queued',planning:'planning',awaiting_approval:'awaiting_approval',running:'running',paused:'paused',succeeded:'succeeded',failed:'failed',cancelled:'cancelled'};return status[run.status]}
 return record.plan.status==='awaiting_confirmation'?'ready':record.plan.status==='cancelled'?'cancelled':'planning'
}
function TaskStatus({status}:{status:Status}){const mapped=status==='ready'?'awaiting_approval':status==='queued'?'pending':status;return <StatusBadge status={mapped} label={labels[status]} className={`agent-status agent-status-${status}`}/>}
export function FormalTaskList({projectId,selectedId,onSelect}:{projectId:string;selectedId:string;onSelect:(id:string)=>void}){const state=useFormalAgentTasks(projectId);return state.state==='loading'?<div className="agent-task-list" role="status">正在读取项目任务…</div>:state.state==='error'?<div className="notice" role="alert"><p>{state.error}</p><Button className="ui-button" onClick={()=>void state.refresh()}>重新读取</Button></div>:<TaskList records={state.records.slice(0,4)} selectedId={selectedId} onSelect={onSelect}/>}
export function FormalTaskContextPanel({projectId,selectedId}:{projectId:string;selectedId:string}){const state=useFormalAgentTasks(projectId);if(state.state==='loading')return <p className="empty" role="status">正在读取任务上下文…</p>;if(state.state==='error')return <div className="notice" role="alert"><p>{state.error}</p><Button className="ui-button" onClick={()=>void state.refresh()}>重新读取</Button></div>;const record=state.records.find(item=>item.task.id===selectedId)||state.records[0];if(!record)return <p className="empty">创建任务后查看其不可变项目上下文快照。</p>;const snapshot=record.task.creationContextSnapshot;return <div className="panel-body"><strong>{record.task.intent}</strong><p>{snapshot.project.name} · {snapshot.context.visualStyle||'未设置风格'}</p><p className="muted">{snapshot.context.description||'无背景描述'}</p><small>快照 ID：{snapshot.id} · 捕获时间：{snapshot.capturedAt}</small>{snapshot.canvasSource&&<p>Canvas 来源快照：{snapshot.canvasSource.object.id} · 捕获于 {snapshot.canvasSource.capturedAt}</p>}</div>}
function TaskList({records,selectedId,onSelect}:{records:AgentTaskRecord[];selectedId:string;onSelect:(id:string)=>void}){return <div className="agent-task-list">{records.length?records.map(record=><button key={record.task.id} className={selectedId===record.task.id?'selected':''} aria-current={selectedId===record.task.id?'true':undefined} onClick={()=>onSelect(record.task.id)}><span>{record.task.intent}</span><TaskStatus status={statusOf(record)}/></button>):<p className="muted">当前项目还没有任务。提交创作需求后，任务和计划会显示在这里。</p>}</div>}
function GamePreview({intent}:{intent:string}){
 const max=Math.max(1,Math.min(12,Number(intent.match(/(?:血量|生命|hp)\s*(?:为|改为|到|:|：)?\s*(\d+)/i)?.[1]||5)))
 const [hp,setHp]=useState(max),[position,setPosition]=useState(0)
 useEffect(()=>{setHp(max);setPosition(0)},[max,intent])
 return <div className="game-preview"><div className="game-scene" tabIndex={0} role="group" aria-label="本地预置游戏，使用左右方向键移动，空格攻击" onKeyDown={event=>{if(event.key==='ArrowLeft'){event.preventDefault();setPosition(value=>Math.max(-3,value-1))}if(event.key==='ArrowRight'){event.preventDefault();setPosition(value=>Math.min(3,value+1))}if(event.key===' '){event.preventDefault();setHp(value=>Math.max(0,value-1))}}}><div className="game-hud"><span>MOCK RUNTIME · 本地预置游戏</span><span>守卫生命 {hp} / {max}</span></div><div className="game-stage"><span className="game-player" style={{transform:`translateX(${position*24}px)`}} aria-label="玩家">◆</span><span className="game-enemy" aria-label="守卫">{hp?'⬡':'✓'}</span></div><div className="game-floor"/></div><div className="game-controls"><span>{hp?'方向键移动 · 空格攻击':'守卫已击败'}</span><Button className="ui-button" onClick={()=>setPosition(value=>Math.max(-3,value-1))} aria-label="向左移动">←</Button><Button className="ui-button" onClick={()=>setPosition(value=>Math.min(3,value+1))} aria-label="向右移动">→</Button><Button className="ui-button primary" onClick={()=>setHp(value=>Math.max(0,value-1))} disabled={!hp}>攻击</Button><Button className="ui-button" onClick={()=>{setHp(max);setPosition(0)}}>重玩</Button></div><p className="muted">此预览由本地 Mock Runtime 提供，不代表真实模型生成。</p></div>
}
const objectName=(snapshot:ExecutionContextSnapshot['canvasSource'])=>{
 if(!snapshot)return''
 const content=snapshot.object.content
 if(content&&typeof content==='object'&&!Array.isArray(content)&&'text'in content&&typeof content.text==='string')return content.text.slice(0,80)
 return `${snapshot.object.kind} · ${snapshot.object.id}`
}
const invocationStatus:Record<AgentInvocation['status'],string>={pending:'进行中',succeeded:'成功',failed:'失败',outcome_unknown:'结果待核实'}
const summarize=(value:unknown)=>{if(value===undefined)return'';try{return JSON.stringify(value).slice(0,700)}catch{return'无法显示调用数据'}}
export function AgentWorkspace({project,records,selectedId,busy,error,recovery,onSelect,onCreate,onExecute,onCancel,onControl,onRefresh,onWorkflow,onCanvas,compact=false,initialPrompt}:Props){
 const [prompt,setPrompt]=useState(initialPrompt??''),[submitting,setSubmitting]=useState(false),[runtimeMode,setRuntimeMode]=useState<'mock'|'tokenbox'>('mock')
 const taskRecord=records.find(item=>item.task.id===selectedId)||records[0]
 const task=taskRecord?.task,plan=taskRecord?.plan,run=taskRecord?.runs.at(-1),status=taskRecord?statusOf(taskRecord):undefined
 const uncertainInvocation=!!run&&taskRecord?.invocations?.some(item=>item.taskRunId===run.id&&(item.status==='pending'||item.status==='outcome_unknown'))
 const activeMode=taskRecord?.runtimeMode??runtimeMode
 const isCanvasTask=task?.source.kind==='canvas';const ai=useAiTaskManager(project,task?.id)
 const selectableAssets=useMemo(()=>task?.creationContextSnapshot.assets.map(item=>item.version.id)||[],[task?.id])
 const create=async(mode:typeof runtimeMode=runtimeMode)=>{if(!prompt.trim()||submitting||busy)return;setSubmitting(true);const id=await onCreate(prompt,mode);setSubmitting(false);if(id){onSelect(id);setPrompt('')}}
 const runModel=async(structured:boolean)=>{if(!prompt.trim()||!ai.availability?.providers.llm.configured||ai.busy)return;const id=await onCreate(prompt,'tokenbox');if(!id)return;onSelect(id);if(structured)void ai.generateStructured(prompt,id);else void ai.stream(prompt,id)}
 return <div className="agent-workspace">
  <section className="panel agent-conversation"><div className="panel-head"><h2>Game Director</h2><span className="badge">{activeMode==='mock'?'Mock Runtime':'TokenBox LLM'}</span></div><div className="panel-body form-stack">
   <label htmlFor="agent-intent">创作需求</label><textarea id="agent-intent" rows={4} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="描述你想创作或修改的游戏…"/>
   <label>运行模式</label><Select label="运行模式" value={runtimeMode} onValueChange={value=>setRuntimeMode(value as typeof runtimeMode)} disabled={submitting||busy} options={[{value:'mock',label:'Mock（本地，不调用模型）'},{value:'tokenbox',label:'TokenBox（真实模型规划）'}]}/>
   <Button className="ui-button primary" disabled={!prompt.trim()||submitting||busy} onClick={()=>void create()}>{submitting?'提交中…':runtimeMode==='mock'?'生成 Mock 计划':'生成 TokenBox 计划'}</Button>
   <details><summary>实验性模型工具</summary><p className="muted">模型工具与本阶段 Mock TaskRun 生命周期分开运行。</p><div className="button-row"><Button className="ui-button" disabled={!prompt.trim()||!ai.availability?.providers.llm.configured||ai.busy||submitting||busy} onClick={()=>void runModel(false)}>{ai.busy?'模型生成中…':'TokenBox LLM 流式生成'}</Button><Button className="ui-button" disabled={!prompt.trim()||!ai.availability?.providers.llm.configured||ai.busy||submitting||busy} onClick={()=>void runModel(true)}>TokenBox LLM 结构化摘要</Button></div></details>
   {ai.task.text&&<pre className="ai-result" aria-live="polite">{ai.task.text}</pre>}{ai.task.error&&<p className="ai-error" role="alert">{ai.task.error}</p>}
   <p className="muted">项目上下文：{project.name} · {project.style||'未设置风格'}</p>
   <h3>任务历史</h3>{error&&<div className="notice" role="alert"><p>{error}</p><Button className="ui-button" onClick={()=>void onRefresh()}>重新读取任务</Button></div>}
   {recovery&&<p className="notice" role="status">{recovery}</p>}
   <TaskList records={records} selectedId={task?.id||''} onSelect={onSelect}/>
  </div></section>
  <section className="panel agent-output"><div className="panel-head"><h2>{isCanvasTask?'画布结果':'游戏预览'}</h2>{run&&<span className="muted">Run {run.runNumber}</span>}</div><div className="panel-body">
   {taskRecord&&status==='succeeded'?(isCanvasTask?<div className="agent-empty"><strong>任务结果已关联到画布来源</strong><p>来源对象：{objectName(run?.contextSnapshot.canvasSource||task.creationContextSnapshot.canvasSource)}</p><p className="muted">来源快照 ID：{run?.contextSnapshot.canvasSource?.object.id||task.creationContextSnapshot.canvasSource?.object.id||'—'}</p><Button className="ui-button" onClick={onCanvas}>返回画布</Button></div>:<GamePreview intent={task.intent}/>):<div className="agent-empty"><strong>{taskRecord?status==='failed'?'任务执行失败':status==='cancelled'?'任务已取消':'等待 Mock 执行完成':'创建任务以查看计划'}</strong><p>{run?.error||'任务结果与正式 TaskRun 状态同步。'}</p>{run?.artifactRefs.map(ref=><small key={`${ref.kind}:${ref.id}`}>{ref.kind==='asset_version'?'资产版本':'输出对象'} · {ref.id}</small>)}</div>}
  </div></section>
  <section className="panel agent-execution"><div className="panel-head"><h2>任务计划与执行</h2>{status&&<TaskStatus status={status}/>}</div><div className="panel-body form-stack" aria-live="polite">
   {taskRecord&&task&&plan?<>
    <div><strong>{task.intent}</strong><p className="muted">{task.initiator==='canvas'?'来自画布':task.initiator==='workflow'?'来自 Workflow':'用户创建'} · {project.name}</p></div>
    <details open={!run}><summary>执行上下文</summary><p>{task.creationContextSnapshot.context.description||'无项目描述'}</p><p>风格：{task.creationContextSnapshot.context.visualStyle||'未设置'}</p><p>关联资产版本：{selectableAssets.length?selectableAssets.join('、'):'无'}</p>{task.creationContextSnapshot.canvasSource&&<p>Canvas 来源：{objectName(task.creationContextSnapshot.canvasSource)} · {task.creationContextSnapshot.canvasSource.object.id}</p>}</details>
    <ol className="agent-steps">{(run?.steps||plan.steps.map(step=>({id:step.id,title:step.title,status:'pending' as const,error:null,inputRefs:[],outputRefs:[]}))).map((step,index)=><li key={step.id}><span>{index+1}</span><div><strong>{step.title}</strong><small>{step.status==='succeeded'?'已完成':step.status==='running'?'执行中':step.status==='failed'?'失败':step.status==='cancelled'?'已取消':'等待执行'}</small>{step.error&&<p className="agent-error">{step.error}</p>}</div></li>)}</ol>
    {status==='planning'&&<p className="muted">正在准备正式任务计划…</p>}
    {status==='ready'&&<><div className="agent-approval"><strong>确认执行计划</strong><p>计划由 {activeMode==='mock'?'本地 Mock Adapter':'TokenBox LLM'} 生成；{activeMode==='mock'?'执行产物由 Mock Runtime 生成。':'确认后将按已校验步骤调用项目工具。'}</p></div><div className="button-row"><Button className="ui-button" disabled={busy} onClick={()=>void onCancel(task.id)}>取消计划</Button><Button className="ui-button primary" disabled={busy} onClick={()=>void onExecute(task.id)}>{busy?'正在执行…':'确认并执行'}</Button></div></>}
    {status==='running'&&run&&<>{uncertainInvocation&&<p className="notice" role="status">存在结果未确认的模型或工具调用。为避免重复执行与重复计费，已禁用继续；核实供应商与项目结果后，可取消该 Run 并重新创建任务。</p>}<div className="button-row">{!uncertainInvocation&&<Button className="ui-button primary" disabled={busy} onClick={()=>void onExecute(task.id)}>继续执行</Button>}<Button className="ui-button" disabled={busy} onClick={()=>void onControl(run.id,'pause')}>暂停</Button><Button className="ui-button" disabled={busy} onClick={()=>void onCancel(task.id)}>取消运行</Button></div></>}
    {status==='paused'&&run&&<div className="button-row"><Button className="ui-button primary" disabled={busy} onClick={()=>void onControl(run.id,'resume')}>恢复执行</Button><Button className="ui-button" disabled={busy} onClick={()=>void onCancel(task.id)}>取消运行</Button></div>}
    {status==='failed'&&<div className="notice"><p>{run?.error||'运行失败；原有资产和画布数据已保留。'}</p><Button className="ui-button primary" disabled={busy} onClick={()=>void onExecute(task.id,true)}>创建新 Run 并重试</Button></div>}
    {run&&<details><summary>运行历史 · {taskRecord.runs.length}</summary>{taskRecord.runs.map(item=><div key={item.id}><strong>Run {item.runNumber} · {item.status}</strong><small> · {item.id}</small>{item.error&&<p className="agent-error">{item.error}</p>}</div>)}</details>}
    {run&&<details><summary>执行日志 · {run.logs.length}</summary>{run.logs.map(log=><p key={log.id}>{log.at} · {log.message}</p>)}</details>}
    {!!taskRecord.invocations?.length&&<details className="agent-invocations"><summary>模型与工具调用 · {taskRecord.invocations.length}</summary><ol>{taskRecord.invocations.map(item=><li key={item.id}><div><strong>{item.kind==='model'?'模型':'工具'} · {item.name}</strong><StatusBadge status={item.status==='succeeded'?'Completed':item.status==='failed'?'Failed':item.status==='outcome_unknown'?'Waiting-for-Review':'Running'} label={invocationStatus[item.status]}/></div><small>Invocation {item.id} · TaskRun {item.taskRunId||'计划阶段'}</small>{item.model&&<small>{item.provider||'Provider'} / {item.model}{item.requestId?` · Request ${item.requestId}`:''}</small>}{item.usage!==undefined&&item.usage!==null&&<small>Token：{JSON.stringify(item.usage)}</small>}<pre>{item.error||summarize(item.output)||summarize(item.input)}</pre></li>)}</ol></details>}
    {!compact&&<Button className="ui-button" onClick={onWorkflow}>查看高级 Workflow</Button>}
   </>:<p className="muted">正式计划、执行状态和历史运行将在这里显示。</p>}
  </div></section>
 </div>
}
