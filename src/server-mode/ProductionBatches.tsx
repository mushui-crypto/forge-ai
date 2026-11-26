import {useEffect,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import type {ProductionTask} from '@/production/domain'
import {traceLocation} from './AgentTraceViewer'
import {RunDetail} from './ProductionTaskRuns'
import {runError,type ProductionApiPath} from './ProductionFixtureDialog'

type Item={taskRunId?:string;taskId:string;title:string;state:string;executionId:string|null;runState:string|null;rejection:string|null;workflowRef:ProductionTask['workflowRef']}
type Batch={production?:boolean;budget?:Budget;id:string;state:string;commandState:string;createdAt:string;expiresAt:string;concurrency:number;current:boolean;authorized:boolean;canControl:boolean;items:Item[]}
type Budget={modelCalls:number;images:number;outputTokens:number}
type History={productionEnabled:boolean;enabled:boolean;projectCapacity:number;batches:Batch[]}
type Confirmation={id:string;expiresAt:string;estimatedRuns:number;availableSlots?:number;cost:number|null;tasks:{taskId:string;title:string;dependsOn:string[]}[]}
const batchLabels:Record<string,string>={ready:'待确认',running:'调度中',paused:'已暂停',cancelling:'取消中',cancelled:'已取消',completed:'已完成',failed:'失败',recovery_required:'待核对'}
const itemLabels:Record<string,string>={waiting_review:'待确认成果',waiting:'等待前置或人工确认',ready:'就绪',dispatched:'已入队',running:'运行中',succeeded:'成功',failed:'失败',cancelled:'已取消',blocked:'前置阻断',unknown:'结果未知'}

export function ProductionBatches({path,projectId,tasks,current,initialSelection=[],compact=false}:{compact?:boolean;initialSelection?:string[];path:ProductionApiPath;projectId:string;tasks:ProductionTask[];current:boolean}){
  const [history,setHistory]=useState<History|null>(null)
  const [selected,setSelected]=useState<string[]>(initialSelection)
  const [budget,setBudget]=useState<Budget>({modelCalls:4,images:1,outputTokens:32768})
  const [concurrency,setConcurrency]=useState(1)
  const [confirmation,setConfirmation]=useState<Confirmation|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [reload,setReload]=useState(0)
  const [expanded,setExpanded]=useState<string|null>(null)
  const refresh=()=>setReload(value=>value+1)
  useEffect(()=>{
    const abort=new AbortController()
    const read=()=>void apiClient.get<History>(path,abort.signal).then(data=>{if(!abort.signal.aborted)setHistory(data)})
      .catch(cause=>{if(!abort.signal.aborted)setError(runError(cause))})
    read()
    const timer=window.setInterval(read,1800)
    return()=>{abort.abort();window.clearInterval(timer)}
  },[path,reload])
  const closure=new Set(selected)
  const queue=[...selected]
  while(queue.length){
    const parent=queue.pop()
    for(const id of tasks.find(task=>task.id===parent)?.dependsOn??[]){
      if(!closure.has(id)){closure.add(id);queue.push(id)}
    }
  }
  const omitted=tasks.filter(task=>closure.has(task.id)&&!selected.includes(task.id))
  async function act(work:()=>Promise<void>){
    setBusy(true);setError('')
    try{await work();refresh()}catch(cause){setError(runError(cause))}
    finally{setBusy(false)}
  }
  const control=(id:string,action:string)=>apiClient.post(`${path}/${encodeURIComponent(id)}/control`,{action})

  return <section className="production-section" aria-label="制作批次">
    {!compact&&<h3>制作批次</h3>}
    {error&&<p role="alert" className="server-error">{error}</p>}
    {!history&&!error&&<p role="status">正在读取批次…</p>}
    {history&&!history.enabled&&<p>当前环境尚未启用批次执行。</p>}
    {history?.enabled&&current&&!confirmation&&<fieldset className="production-fields" disabled={busy}>
      <legend>选择任务</legend>
      <div>
        <Button className="ui-button" onClick={()=>setSelected(tasks.map(task=>task.id))}>选择全部任务</Button>
        {tasks.map(task=><label key={task.id} className="production-check"><input type="checkbox" checked={selected.includes(task.id)}
          onChange={event=>setSelected(event.target.checked?[...selected,task.id]:selected.filter(id=>id!==task.id))}/>{task.title}</label>)}
      </div>
      <div>
        <label>批次并发<select value={concurrency} onChange={event=>setConcurrency(Number(event.target.value))}>
          {Array.from({length:history.projectCapacity},(_,index)=><option key={index+1} value={index+1}>{index+1}</option>)}
        </select></label>
        {history.productionEnabled&&<div className="pp-batch-limits">{([['modelCalls','模型调用上限'],['images','图片上限'],['outputTokens','输出 Token 上限']] as const).map(([key,label])=><label key={key}>{label}<input type="number" min={0} max={2147483647} step={1} value={budget[key]} onChange={e=>setBudget({...budget,[key]:Number(e.target.value)})}/></label>)}</div>}
        {!!omitted.length&&<><p>未选的前置 · {omitted.map(task=>task.title).join('、')}。已在此版本完成的前置可省略。</p>
          <Button className="ui-button" onClick={()=>setSelected([...closure])}>补选前置任务</Button></>}
        <Button className="ui-button primary" disabled={!selected.length} onClick={()=>void act(async()=>{
          setConfirmation(await apiClient.post<Confirmation>(`${path}/prepare`,{taskIds:selected,concurrency,...(history.productionEnabled?{budget}:{})}))
        })}>预检批次</Button>
      </div>
    </fieldset>}
    {confirmation&&<section aria-label="确认批次">
      <p>预检通过 · {confirmation.estimatedRuns} {confirmation.cost===null?'个任务':'个 Workflow Run'} · 预计费用 {confirmation.cost??'未知'}</p>
      <p>{confirmation.tasks.map(task=>task.title).join('、')}</p>
      {confirmation.availableSlots===0&&<p role="status">项目执行容量已满，确认后等待空位。</p>}
      <Button className="ui-button primary" disabled={busy} onClick={()=>void act(async()=>{await control(confirmation.id,'start');setConfirmation(null)})}>确认启动批次</Button>
      <Button className="ui-button" disabled={busy} onClick={()=>setConfirmation(null)}>返回选择</Button>
    </section>}
    {history?.batches.map(batch=>{
      const terminal=['completed','failed','cancelled','cancelling'].includes(batch.state)
      return <article key={batch.id} className="production-section" aria-label="批次记录">
        <header><strong>批次 · {batchLabels[batch.state]??batch.state}</strong> <time dateTime={batch.createdAt}>{new Date(batch.createdAt).toLocaleString('zh-CN')}</time></header>
        {batch.commandState==='active'&&!batch.authorized&&<p role="status">授权已失效。暂停后可恢复并重新授权。</p>}
        <p>{batch.items.filter(item=>item.state==='succeeded').length} / {batch.items.length} 完成 · 并发 {batch.concurrency}</p>
        {batch.budget&&<p>授权上限 · {batch.budget.modelCalls} 次模型调用 · {batch.budget.images} 张图片 · {batch.budget.outputTokens} 输出 Token</p>}
        {batch.canControl&&!terminal&&!(confirmation?.id===batch.id)&&<div className="production-action-row">
          {batch.current&&batch.commandState==='ready'&&new Date(batch.expiresAt)>new Date()&&<Button className="ui-button" disabled={busy}
            onClick={()=>setConfirmation({id:batch.id,expiresAt:batch.expiresAt,cost:batch.production?null:0,estimatedRuns:batch.production?batch.items.length:batch.items.filter(item=>item.workflowRef).length,
              tasks:batch.items.map(item=>({taskId:item.taskId,title:item.title,dependsOn:[]}))})}>查看待确认批次</Button>}
          {batch.commandState==='active'&&<Button className="ui-button" disabled={busy}
            onClick={()=>void act(async()=>{await control(batch.id,'pause')})}>暂停批次</Button>}
          {batch.current&&batch.commandState==='paused'&&<Button className="ui-button" disabled={busy}
            onClick={()=>void act(async()=>{await control(batch.id,'resume')})}>恢复批次</Button>}
          {batch.commandState!=='cancelled'&&<Button className="ui-button" disabled={busy}
            onClick={()=>void act(async()=>{await control(batch.id,'cancel')})}>取消批次</Button>}
          <small>暂停或取消后，已创建的 Workflow Run 会继续。</small>
        </div>}
        <ul>{batch.items.map(item=><li key={item.taskId}>
          <strong>{item.title}</strong> · {itemLabels[item.state]??item.state}{item.rejection&&<p role="status">预检条件已变化 · {item.rejection}</p>}
          {item.taskRunId&&<a href={traceLocation(projectId,{kind:'runs',id:item.taskRunId})}>查看执行记录与用量</a>}
          {item.executionId&&<><span> · Run {itemLabels[item.state]??item.runState}</span>
            <Button className="ui-button" aria-expanded={expanded===item.executionId} onClick={()=>setExpanded(expanded===item.executionId?null:item.executionId)}>查看批次 Run</Button>
            {expanded===item.executionId&&<RunDetail path={`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(item.executionId)}`}
              run={{executionId:item.executionId,taskRunId:'',definitionRevision:item.workflowRef?.revision??0,status:item.state,
                jobState:item.runState??'',unresolved:item.state==='unknown',createdAt:batch.createdAt}}
              refresh={refresh} canReadOutput/>}
          </>}
        </li>)}</ul>
      </article>
    })}
  </section>
}
