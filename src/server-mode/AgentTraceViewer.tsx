import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { apiClient, ApiClientError } from '@/api/client'
import type { GlobalTracePage, GlobalTraceRow, TraceDetail, TraceNode, TracePage, TraceRow, TraceUsage } from '@/agent/trace-contract'
import './agent-trace.css'

const phases = {input:'输入',plan:'规划',authorization:'授权 / 确认',decision:'模型决策',tool:'工具调用',step:'步骤状态',result:'结果',reply:'最终回复',job:'队列事件'}
const names: Record<string,string> = {director_message:'Director 消息',task_intent:'任务意图',plan_confirmation:'已确认 Plan revision',reply_committed:'回复已提交'}
const states: Record<string,string> = {draft:'草稿',awaiting_confirmation:'待确认',confirmed:'已确认',queued:'已入队',pending:'待处理',running:'运行中',paused:'已暂停',succeeded:'成功',completed:'已完成',failed:'失败',cancelled:'已取消',outcome_unknown:'上游结果未知'}
const markers = ['理解错误','计划错误','结果不符合预期']
const time = (value?: string | null) => value ? new Date(value).toLocaleString('zh-CN') : '未记录'
const state = (value?: string | null) => value ? states[value] ?? value : '未记录'
const usageText = ({knownTotal,recorded,modelCalls}:TraceUsage) => knownTotal===null
  ? `用量未记录（${recorded}/${modelCalls} 次模型调用）`
  : `${knownTotal.toLocaleString('zh-CN')} Token（${recorded}/${modelCalls} 次模型调用有记录）`

export function traceLocation(projectId:string, target?:{kind:'runs'|'tasks';id:string}) {
  const url = new URL(location.href)
  for (const key of ['canvas','workflow','draft','assetProject','asset','assetVersion','traceRun','traceTask']) url.searchParams.delete(key)
  url.searchParams.set('view','trace')
  url.searchParams.set('project',projectId)
  if(target)url.searchParams.set(target.kind==='runs'?'traceRun':'traceTask',target.id)
  return url.pathname+url.search
}

export function TraceEntry({projectId}:{projectId:string}) {
  const [enabled,setEnabled] = useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    void apiClient.get<{enabled:boolean}>(`/api/v1/projects/${encodeURIComponent(projectId)}/agent-traces/access`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setEnabled(value.enabled)}).catch(()=>{})
    return ()=>controller.abort()
  },[projectId])
  return enabled ? <Button variant="outline" className="ui-button" asChild><a href={traceLocation(projectId)}>执行追踪</a></Button> : null
}

function CopyId({label,value}:{label:string;value:string}) {
  const [result,setResult]=useState('')
  return <div className="trace-id"><span>{label} <code>{value}</code></span>
    <Button type="button" variant="outline" className="ui-button" onClick={()=>void navigator.clipboard.writeText(value).then(()=>setResult('已复制'),()=>setResult('复制失败，可选中 ID'))}>复制 {label}</Button>
    <span role="status">{result}</span>
  </div>
}

function RowFacts({row}:{row:TraceRow}) {
  return <dl className="trace-facts">
    <div><dt>执行类型</dt><dd>{row.kind==='director'?'Director':'正式 Task'}</dd></div>
    <div><dt>Run</dt><dd>{row.runId?state(row.runStatus):'暂无 Run'}</dd></div>
    <div><dt>Job</dt><dd>{state(row.jobStatus)}</dd></div>
    <div><dt>Plan</dt><dd>{state(row.planStatus)}</dd></div>
    <div><dt>创建时间</dt><dd>{time(row.createdAt)}</dd></div>
    {isGlobalRow(row)&&<div><dt>执行开始</dt><dd>{time(row.startedAt)}</dd></div>}
    <div><dt>执行耗时</dt><dd>{row.durationMs===null?'未记录':`${(row.durationMs/1000).toLocaleString('zh-CN')} 秒`}</dd></div>
    <div><dt>模型</dt><dd>{row.models.join('、')||(row.runtimeMode==='mock'?'Mock · 模拟':'未记录')}</dd></div>
    <div><dt>工具调用</dt><dd>{row.toolCalls}</dd></div>
    <div><dt>用量</dt><dd>{usageText(row.usage)}</dd></div>
    <div><dt>费用</dt><dd>未接入账单</dd></div>
  </dl>
}

function TraceTimeline({detail}:{detail:TraceDetail}) {
  const [marks,setMarks]=useState<Record<string,string>>({})
  const firstIssue=detail.nodes.find(node=>node.status==='failed'||node.status==='outcome_unknown')
  function renderNode(node:TraceNode, nested=false) {
    const children=nested?[]:detail.nodes.filter(item=>item.parentId===node.id)
    return <details className="server-record trace-node" key={node.id} id={`trace-node-${node.id}`}>
      <summary><strong>{phases[node.phase]}{node.name&&` · ${names[node.name]??node.name}`}</strong>
        <span>{node.status?state(node.status):time(node.at)}{marks[node.id]&&` · ${marks[node.id]}`}</span>
      </summary>
      <div className="trace-node-body">
        <CopyId label="Node ID" value={node.id}/>
        <p>时间 {time(node.at)}{node.completedAt&&` · 完成 ${time(node.completedAt)}`}</p>
        {node.phase==='job'&&['cancel','cancelled'].includes(node.name??'')&&<p>取消记录反映本地队列状态，费用仍未对账。</p>}
        {node.status==='pending'&&['decision','tool','reply'].includes(node.phase)&&<p>派发证据不足</p>}
        {node.association&&<p>关联未确认</p>}
        {node.errorCode&&<p>错误码 <code>{node.errorCode}</code></p>}
        {node.revision!==undefined&&<p>Plan revision {node.revision}</p>}
        {!!node.planTools?.length&&<ol>{node.planTools.map((tool,index)=><li key={index}>{tool??'工具名未记录'}</li>)}</ol>}
        {node.resultType&&<p>结果类型 <code>{node.resultType}</code></p>}
        {node.jobId&&<p>Job ID <code>{node.jobId}</code></p>}
        {node.stepId&&<p>Step ID <code>{node.stepId}</code></p>}
        {node.parameters&&<p>参数字段（{node.parameters.length}）{node.parameters.join('、')}</p>}
        {node.usage&&<p>模型 {node.model??'未记录'} · {usageText(node.usage)}</p>}
        {node.imageCount!==undefined&&<p>请求候选数 {node.imageCount} · 未提交候选的逐图状态未记录</p>}
        {node.resources?.map((resource,index)=>{
          const label=resource.slot===undefined?{canvas_object:'画布产物',asset_version:'资产版本',material:'素材'}[resource.kind]:`图像候选 ${resource.slot+1}`
          return <p key={index}>{resource.href?<a href={resource.href}>{label}</a>:`${label} · 缺失或不可访问`}</p>
        })}
        {['input','plan','decision','tool','result','reply'].includes(node.phase)&&<label>语义标记
          <select value={marks[node.id]??''} onChange={event=>setMarks({...marks,[node.id]:event.target.value})}>
            <option value="">无标记</option>{markers.map(marker=><option key={marker}>{marker}</option>)}
          </select>
        </label>}
        {children.map(child=>renderNode(child,true))}
      </div>
    </details>
  }
  return <>
    <div className="server-section-head"><h3>执行时间线</h3>
      {firstIssue&&<Button variant="outline" className="ui-button" onClick={()=>{
        if(firstIssue.parentId){const parent=document.getElementById(`trace-node-${firstIssue.parentId}`);if(parent instanceof HTMLDetailsElement)parent.open=true}
        const target=document.getElementById(`trace-node-${firstIssue.id}`)
        if(target instanceof HTMLDetailsElement){target.open=true;target.querySelector('summary')?.focus();target.scrollIntoView({block:'nearest'})}
      }}>定位失败或未知节点</Button>}
    </div>
    <p>语义标记仅用于本次诊断，刷新后不保留。</p>
    {detail.truncated&&<p role="status">记录达到展示上限，部分节点未显示。</p>}
    {!detail.nodes.some(node=>node.phase==='authorization')&&<p>没有授权或确认证据。</p>}
    {!detail.nodes.some(node=>node.phase==='reply')&&<p>没有最终回复证据。</p>}
    <div className="server-records">{detail.nodes.filter(node=>!node.parentId).map(node=>renderNode(node))}</div>
  </>
}

const isGlobalRow = (row: TraceRow): row is GlobalTraceRow => 'projectId' in row
const globalPath = '/api/v1/auth/site-admin/agent-traces'
const globalView = '/admin?view=agent-trace'

function globalTraceLocation(projectId: string, kind: 'runs'|'tasks', id: string) {
  return globalView + '&' + new URLSearchParams({traceProject:projectId,[kind==='runs'?'traceRun':'traceTask']:id})
}

export function AgentTraceViewer({projectId,onBack}:{projectId?:string;onBack:()=>void}) {
  const global=projectId===undefined
  const params=new URLSearchParams(location.search)
  const run=params.get('traceRun'), task=params.get('traceTask')
  const detailId=run??task
  const detailProject=global?params.get('traceProject')??'':projectId
  const [filters,setFilters]=useState('')
  const [cursor,setCursor]=useState<string[]>([])
  const [retry,setRetry]=useState(0)
  const [record,setRecord]=useState<{key:string;data?:TracePage|GlobalTracePage|TraceDetail;error?:string}>()
  const [visible,setVisible]=useState(!document.hidden)
  const scope=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{scope.current?.focus()},[detailId])
  const query=new URLSearchParams(filters)
  if(cursor.length)query.set('cursor',cursor.at(-1)!)
  const root=global?globalPath:`/api/v1/projects/${encodeURIComponent(projectId)}/agent-traces`
  const detailScope=global?`/${encodeURIComponent(detailProject)}`:''
  const path=(detailId?`${root}${detailScope}/${run?'runs':'tasks'}/${encodeURIComponent(detailId)}`:`${root}?${query}`) as `/api/v1/${string}`
  const key=`${path}:${retry}`
  useEffect(()=>{
    const update=()=>{setRecord(undefined);setVisible(!document.hidden)}
    document.addEventListener('visibilitychange',update)
    return ()=>document.removeEventListener('visibilitychange',update)
  },[])
  useEffect(()=>{
    if(!visible)return
    const controller=new AbortController()
    const load=()=>void apiClient.get<TracePage|GlobalTracePage|TraceDetail>(path,controller.signal).then(data=>{
      if(!controller.signal.aborted)setRecord({key,data})
    }).catch(error=>{
      if(!controller.signal.aborted)setRecord({key,error:error instanceof ApiClientError&&[401,403,404].includes(error.status)?'执行追踪不可访问。':'读取执行追踪失败。'})
    })
    load()
    return ()=>controller.abort()
  },[key,path,visible])
  useEffect(()=>{
    if(!visible||record?.key!==key||!record.data)return
    const controller=new AbortController()
    const timer=window.setInterval(()=>{
      const access=global?`${globalPath}/access`:`/api/v1/projects/${encodeURIComponent(projectId)}/agent-traces/access` as const
      void apiClient.get(access,controller.signal).catch(error=>{
        if(!controller.signal.aborted&&error instanceof ApiClientError&&[401,403,404].includes(error.status))setRecord({key,error:'执行追踪不可访问。'})
      })
    },15000)
    return ()=>{clearInterval(timer);controller.abort()}
  },[global,key,projectId,record,visible])
  const current=visible&&record?.key===key?record:undefined
  const page=current?.data&&'rows' in current.data?current.data:null
  const detail=current?.data&&'execution' in current.data?current.data:null
  return <section className="agent-trace" aria-labelledby="trace-title">
    <div className="server-section-head"><h2 id="trace-title" ref={scope} tabIndex={-1}>{global?'全局执行记录':'执行追踪'}</h2>
      {detailId?<Button variant="outline" className="ui-button" asChild><a href={global?globalView:traceLocation(projectId)}>返回执行列表</a></Button>
        :<Button variant="outline" className="ui-button" onClick={onBack}>{global?'返回站点管理':'返回项目管理'}</Button>}
    </div>
    {!detailId&&<form className="trace-filters" onSubmit={event=>{
      event.preventDefault()
      const data=new FormData(event.currentTarget), next=new URLSearchParams()
      for(const [field,value] of data)if(typeof value==='string'&&value.trim())next.set(field,value.trim())
      setCursor([]);setFilters(next.toString());setRetry(value=>value+1)
    }}>
      {global&&<label>项目 ID<input name="project" maxLength={96}/></label>}
      <label>Task / Run ID<input name="id" maxLength={96}/></label>
      <label>状态<select name="status"><option value="">全部</option>{Object.entries(states).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
      <label>起始日期（UTC）<input name="from" type="date"/></label>
      <label>截止日期（UTC，不含）<input name="until" type="date"/></label>
      <Button className="ui-button" type="submit">筛选</Button>
    </form>}
    {!current&&<p role="status">正在加载执行追踪…</p>}
    {current?.error&&<div role="alert" className="server-error">{current.error} <Button variant="outline" className="ui-button" onClick={()=>setRetry(value=>value+1)}>重试</Button></div>}
    {page&&<>
      {page.rows.length===0&&<p className="server-empty" role="status">没有符合条件的执行记录。</p>}
      <ul className="trace-list">{page.rows.map(row=><li className="server-record" key={row.runId??row.taskId}>
        <h3><a href={isGlobalRow(row)
          ?globalTraceLocation(row.projectId,row.runId?'runs':'tasks',row.runId??row.taskId)
          :traceLocation(projectId!,{kind:row.runId?'runs':'tasks',id:row.runId??row.taskId})}>{row.title} <span className="trace-link-id">{(row.runId??row.taskId).slice(0,8)}</span></a></h3>
        {isGlobalRow(row)&&<div className="trace-list-ids"><span>用户 <code>{row.actorId??'未知'}</code></span><span>项目 <code>{row.projectId}</code></span></div>}
        <div className="trace-list-ids"><code>Task {row.taskId}</code>{row.runId&&<code>Run {row.runId}</code>}</div>
        <RowFacts row={row}/>
      </li>)}</ul>
      <div className="trace-pages">
        <Button variant="outline" className="ui-button" disabled={!cursor.length} onClick={()=>setCursor(cursor.slice(0,-1))}>上一页</Button>
        <span>第 {cursor.length+1} 页</span>
        <Button variant="outline" className="ui-button" disabled={!page.nextCursor} onClick={()=>{if(page.nextCursor)setCursor([...cursor,page.nextCursor])}}>下一页</Button>
      </div>
    </>}
    {detail&&<>
      <h3>{detail.execution.title}</h3>
      <CopyId label="项目 ID" value={detail.projectId}/>
      <CopyId label="Task ID" value={detail.execution.taskId}/>
      {detail.execution.runId&&<CopyId label="Run ID" value={detail.execution.runId}/>}
      {detail.conversationId&&<CopyId label="Conversation ID" value={detail.conversationId}/>}
      <RowFacts row={detail.execution}/>
      {detail.recovery?.reason&&<section aria-label="异常诊断">
        <h4>异常诊断</h4>
        <p>{detail.recovery.reason}</p>
        {detail.incident&&<p>状态变更 {detail.incident.reason} · 第 {detail.incident.attempt} 次领取 · {detail.incident.at}</p>}
        <p>费用 {detail.diagnostics?.some(item=>typeof item.evidence.totalTokens==='number')?'已记录 Token，用量不等于实扣费用':'未知'}</p>
        <p>可用操作 {detail.recovery.actions.map(action=>({resume:'继续',rerun:'重新执行',edit:'修改后执行'}[action]??action)).join('、')||'无'}</p>
        {detail.diagnostics?.length?detail.diagnostics.map(({id,evidence})=><dl key={id}>
          {Object.entries(evidence).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
        </dl>):<p>派发及响应证据未记录。</p>}
      </section>}
      {!!detail.workflowNodes?.length&&<section aria-label="关联 Workflow">
        <h4>关联 Workflow</h4>
        <ul>{detail.workflowNodes.map(node=><li key={node.executionId+':'+node.nodeId}>
          <code>{node.executionId} / {node.nodeId}</code> · {node.status} · 输出 {node.outputCount}
          {node.status==='failed'&&<> · 原因 {node.reason??'未记录或不可公开'}</>}
        </li>)}</ul>
      </section>}
      <TraceTimeline key={detail.execution.runId??detail.execution.taskId} detail={detail}/>
    </>}
  </section>
}
