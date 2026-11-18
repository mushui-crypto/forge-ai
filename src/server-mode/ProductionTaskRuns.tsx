import {EmptyState} from '@/components/ui/empty-state'
import {useEffect,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {ProductionFixtureDialog,runError,type FixtureOptions,type ProductionApiPath} from './ProductionFixtureDialog'

type Run={executionId:string;taskRunId:string;definitionRevision:number;status:string;jobState:string;unresolved:boolean;createdAt:string;actorId?:string;batchId?:string|null;outputCount?:number}
type History={runs:Run[];nextBefore:string|null;fixtureEnabled:boolean;canReadOutput:boolean}
type Details={revision:number;canCancel:boolean;cancelRequested:boolean;workerActive:boolean;committedOutputCount:number;nodes:{id:string;error:string|null}[]}
type OutputSlot={outputId:string;portId:string;itemIndex:number;dataType:string}
type Outputs={items:{slots:OutputSlot[]}[];nextCursor:string|null}
const states:Record<string,string>={queued:'排队中',running:'执行中',completed:'成功',failed:'失败',cancelled:'已取消',waiting_approval:'待确认'}
const failures:Record<string,string>={definitive:'节点执行失败',retryable:'节点遇到可恢复错误',outcome_unknown:'执行结局未知',dependency_failed:'上游节点失败',input_validation:'输入校验失败',authorization:'执行权限失效',executor_unavailable:'执行器不可用',output_validation:'输出校验失败'}
const active=(run:Run)=>!run.unresolved&&['queued','running','waiting_approval'].includes(run.jobState)

export function ProductionTaskRuns({path,taskTitle,projectId,current}:{path:ProductionApiPath;taskTitle:string;projectId:string;current:boolean}){
  const [open,setOpen]=useState(false)
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>运行记录</summary>
    {open&&<RunHistory path={path} taskTitle={taskTitle} projectId={projectId} current={current}/>}
  </details>
}

function RunHistory({path,taskTitle,projectId,current}:{path:ProductionApiPath;taskTitle:string;projectId:string;current:boolean}){
  const [history,setHistory]=useState<History|null>(null)
  const [options,setOptions]=useState<FixtureOptions|null>(null)
  const [opener,setOpener]=useState<HTMLElement|null>(null)
  const [expanded,setExpanded]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [optionsError,setOptionsError]=useState('')
  const [accepted,setAccepted]=useState(false)
  const [reload,setReload]=useState(0)
  const watching=history?.runs.some(active)??false

  useEffect(()=>{
    const abort=new AbortController()
    const refresh=()=>void apiClient.get<History>(path,abort.signal).then(result=>{
      setHistory(current=>current&&current.runs.length>result.runs.length?{...result,
        runs:[...result.runs,...current.runs.filter(run=>!result.runs.some(next=>next.executionId===run.executionId))],nextBefore:current.nextBefore}:result)
    }).catch(error=>{if(!abort.signal.aborted){setHistory(null);setError(runError(error))}})
    refresh()
    const timer=watching?window.setInterval(refresh,1800):undefined
    return()=>{abort.abort();window.clearInterval(timer)}
  },[path,reload,watching])

  const canCheck=history?.fixtureEnabled===true&&current&&!watching&&!history.runs.some(run=>run.unresolved)
  useEffect(()=>{
    if(!canCheck)return
    setOptionsError('')
    const abort=new AbortController()
    void apiClient.get<FixtureOptions>(`${path}/options`,abort.signal).then(setOptions)
      .catch(error=>{if(!abort.signal.aborted){setOptions(null);setOptionsError(runError(error))}})
    return()=>abort.abort()
  },[path,canCheck,reload])

  async function more(cursor:string){
    setBusy(true);setError('')
    try{
      const page=await apiClient.get<History>(`${path}?before=${encodeURIComponent(cursor)}`)
      setHistory(current=>current&&({...page,runs:[...current.runs,...page.runs.filter(run=>!current.runs.some(existing=>existing.executionId===run.executionId))]}))
    }catch(error){setError(runError(error))}
    finally{setBusy(false)}
  }
  const refresh=()=>{setError('');setReload(value=>value+1)}
  return <div aria-label={`${taskTitle}运行记录`} aria-busy={busy}>
    <div className="production-action-row">
      {canCheck&&options?.compatible&&<Button type="button" className="ui-button primary" onClick={event=>setOpener(event.currentTarget)}>{history?.runs.length?'重新执行 Fixture':'配置 Fixture 执行'}</Button>}
      <Button type="button" className="ui-button" disabled={busy} onClick={refresh}>刷新运行记录</Button>
    </div>
    {opener&&options&&<ProductionFixtureDialog path={path} taskTitle={taskTitle} options={options} opener={opener}
      onClose={()=>setOpener(null)} onStarted={executionId=>{setOpener(null);setOptions(null);setExpanded(executionId);setAccepted(true);refresh()}}/>}
    {accepted&&<p role="status">执行请求已接受。运行状态见下方记录。</p>}
    {history&&current&&!history.fixtureEnabled&&<p>单任务执行仅在隔离 Fixture 环境开放。</p>}
    {canCheck&&optionsError&&<p role="status">{optionsError}</p>}
    {error&&<p className="server-error" role="alert">{error}</p>}
    {!history&&!error&&<p role="status">正在读取运行记录…</p>}
    {history?.runs.length===0&&<EmptyState compact title="暂无运行记录"/>}
    {!!history?.runs.length&&<ul>
      {history.runs.map(run=><li key={run.executionId}>
        <strong>{run.unresolved?'待核对':states[run.jobState]??run.status}</strong> · Workflow v{run.definitionRevision} · <time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString('zh-CN')}</time>
        <p>{run.batchId?'批次运行':'单任务运行'}{typeof run.outputCount==='number'&&` · ${run.outputCount} 个 Output`}</p>
        <p>Workflow Run <code>{run.executionId}</code>{run.actorId&&<> · 发起人 <code>{run.actorId}</code></>}</p>
        <Button type="button" className="ui-button" aria-expanded={expanded===run.executionId} onClick={()=>setExpanded(expanded===run.executionId?'':run.executionId)}>查看运行</Button>
        {expanded===run.executionId&&<RunDetail run={run} refresh={refresh} canReadOutput={history.canReadOutput}
          path={`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(run.executionId)}`}/>}
      </li>)}
    </ul>}
    {history?.nextBefore&&<Button type="button" className="ui-button" disabled={busy} onClick={()=>void more(history.nextBefore!)}>加载更多运行</Button>}
  </div>
}

export function RunDetail({path,run,refresh,canReadOutput,readOnly=false}:{path:ProductionApiPath;run:Run;refresh:()=>void;canReadOutput:boolean;readOnly?:boolean}){
  const [detail,setDetail]=useState<Details|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [outputs,setOutputs]=useState<Outputs|null>(null)
  const [preview,setPreview]=useState<{id:string;text:string}|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    const read=()=>void apiClient.get<Details>(path,abort.signal).then(setDetail).catch(error=>{
      if(!abort.signal.aborted){setDetail(null);setOutputs(null);setPreview(null);setError(runError(error))}
    })
    read()
    const timer=active(run)?window.setInterval(read,1800):undefined
    return()=>{abort.abort();window.clearInterval(timer)}
  },[path,run.jobState,run.unresolved])

  async function act(work:()=>Promise<void>){
    setBusy(true);setError('')
    try{await work()}catch(error){setError(runError(error))}
    finally{setBusy(false)}
  }
  return <div className="production-run-detail" aria-busy={busy}>
    {error&&<p className="server-error" role="alert">{error}</p>}
    {run.unresolved&&<p role="status">执行结果待核对。系统会保留原运行，等待人工核对。</p>}
    {run.jobState==='running'&&detail?.workerActive===false&&<p role="status">等待 Worker 恢复原运行。</p>}
    {detail?.cancelRequested&&active(run)&&<p role="status">已请求取消，等待执行器确认。</p>}
    {detail&&<ul>{detail.nodes.filter(node=>node.error).map(node=><li key={node.id}>{failures[node.error!]??node.error}</li>)}</ul>}
    {!readOnly&&detail?.canCancel&&!detail.cancelRequested&&!run.unresolved&&<Button type="button" className="ui-button" disabled={busy} onClick={()=>void act(async()=>{
      await apiClient.post(`${path}/cancel`,{expectedRevision:detail.revision})
      setDetail(await apiClient.get<Details>(path));refresh()
    })}>取消运行</Button>}
    {canReadOutput&&!!detail?.committedOutputCount&&<Button type="button" className="ui-button" disabled={busy} onClick={()=>void act(async()=>{
      setOutputs(await apiClient.get<Outputs>(`${path}/outputs`))
    })}>查看已有 Output</Button>}
    {outputs&&<ul>{outputs.items.flatMap(item=>item.slots).map(slot=><li key={slot.outputId}>
      <Button type="button" className="ui-button" disabled={busy} onClick={()=>void act(async()=>{
        const value=await apiClient.get<{value:unknown}>(`${path}/outputs/${encodeURIComponent(slot.outputId)}/content`)
        setPreview({id:slot.outputId,text:typeof value.value==='string'?value.value:JSON.stringify(value.value,null,2)??'输出内容不可用。'})
      })}>{slot.portId} · {slot.itemIndex+1}</Button>
      {preview?.id===slot.outputId&&<pre>{preview.text}</pre>}
    </li>)}</ul>}
    {outputs?.nextCursor&&<Button type="button" className="ui-button" disabled={busy} onClick={()=>void act(async()=>{
      const next=await apiClient.get<Outputs>(`${path}/outputs?cursor=${encodeURIComponent(outputs.nextCursor!)}`)
      setOutputs({...next,items:[...outputs.items,...next.items]})
    })}>加载更多 Output</Button>}
  </div>
}
