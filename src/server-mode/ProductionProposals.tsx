import {EmptyState} from '@/components/ui/empty-state'
import {ProposalReview} from './ProposalReview'
import {useEffect,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {productionPhases,type ProductionTask} from '@/production/domain'

type Path = `/api/v1/${string}`
type Summary = {id:string;operation:'create'|'adjust';status:'pending'|'applied'|'rejected';summary:string;
  baseRevision:number;briefRevision:number;createdAt:string;createdBy:string;changeCount:number}
type Change = {action:'add'|'update'|'remove';taskId:string;before:ProductionTask|null;after:ProductionTask|null;reason:string;
  dependencyChanges:{added:string[];removed:string[]};workflowChange:{before:ProductionTask['workflowRef'];after:ProductionTask['workflowRef']}}
type Detail = Summary & {changes:Change[];warnings:string[];assumptions:string[];rationale:string;affectedTaskIds:string[];requestId:string}
const labels={pending:'待审核',applied:'已采纳',rejected:'已拒绝',add:'新增',update:'修改',remove:'移除'}
const workflow=(ref:ProductionTask['workflowRef'])=>ref?`${ref.definitionId} · v${ref.revision}`:'无'
const failure=(error:unknown)=>error instanceof Error?error.message:'读取失败，请重试。'

function TaskSide({label,task}:{label:string;task:ProductionTask|null}){
  return <div>
    <strong>{label}</strong>
    {task?<><p>{task.title}</p><p>{productionPhases[task.phase]} · {task.kind==='manual'?'人工':'Workflow'} · {task.required?'必做':'选做'}</p>
      {task.instructions&&<p>{task.instructions}</p>}</>:<p>无任务</p>}
  </div>
}

export function ProductionProposals({path,draftVersion,dirty,onReload,jump}:{path:Path;draftVersion:number;dirty:boolean;onReload:()=>void;jump:{id:string}|null}){
  const [open,setOpen]=useState(false)
  const [cursors,setCursors]=useState<(string|null)[]>([null])
  const [selected,setSelected]=useState('')
  const [retry,setRetry]=useState(0)
  const [page,setPage]=useState<{items:Summary[];nextAfter:string|null}|null>(null)
  const [detail,setDetail]=useState<Detail|null>(null)
  const [error,setError]=useState('')
  const cursor=cursors.at(-1)
  const panel=useRef<HTMLDetailsElement>(null)
  useEffect(()=>{
    if(!jump||!panel.current)return
    panel.current.open=true
    setOpen(true)
    setError('')
    setDetail(null)
    setSelected(jump.id)
    setRetry(value=>value+1)
    panel.current.querySelector('summary')?.focus()
    panel.current.scrollIntoView({block:'start'})
  },[jump])
  useEffect(()=>{
    if(!open)return
    const abort=new AbortController()
    const url:Path=cursor?`${path}?after=${encodeURIComponent(cursor)}`:path
    apiClient.get<{items:Summary[];nextAfter:string|null}>(url,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setPage(value)})
      .catch(error=>{if(!abort.signal.aborted)setError(failure(error))})
    return ()=>abort.abort()
  },[open,path,cursor,retry])
  useEffect(()=>{
    if(!open||!selected)return
    const abort=new AbortController()
    apiClient.get<Detail>(`${path}/${encodeURIComponent(selected)}`,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setDetail(value)})
      .catch(error=>{if(!abort.signal.aborted)setError(failure(error))})
    return ()=>abort.abort()
  },[open,path,selected,retry])
  const select=(id:string)=>{setError('');setDetail(null);setSelected(id)}
  const navigate=(next:(string|null)[])=>{select('');setPage(null);setCursors(next)}
  return <details ref={panel} className="production-proposals" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>AI 建议记录</summary>
    {open&&<>
      {error&&<p role="alert">{error} <Button type="button" variant="outline" onClick={()=>{setError('');setRetry(value=>value+1)}}>重试</Button></p>}
      {!page&&!error&&<p role="status">加载建议记录…</p>}
      {page?.items.length===0&&<EmptyState compact title="暂无建议记录"/>}
      {!!page?.items.length&&<ul className="production-proposal-list">
        {page.items.map(item=><li key={item.id}><Button type="button" variant="outline" aria-pressed={selected===item.id}
          onClick={()=>{if(selected!==item.id)select(item.id)}}>{item.summary}</Button>
          <small>{item.operation==='create'?'生成':'调整'} · {labels[item.status]} · 计划 v{item.baseRevision} · 需求 v{item.briefRevision} · {item.changeCount} 项 · {new Date(item.createdAt).toLocaleString()}</small></li>)}
      </ul>}
      {(cursors.length>1||page?.nextAfter)&&<div className="production-action-row">
        <Button type="button" variant="outline" disabled={cursors.length<=1} onClick={()=>navigate(cursors.slice(0,-1))}>上一页</Button>
        <Button type="button" variant="outline" disabled={!page?.nextAfter} onClick={()=>navigate([...cursors,page!.nextAfter])}>下一页</Button>
      </div>}
      {selected&&!detail&&!error&&<p role="status">加载差异…</p>}
      {detail&&<section aria-label="建议差异">
        <h4>{detail.summary}</h4>
        <p>{detail.rationale}</p>
        <p>来源：计划 v{detail.baseRevision} · 需求 v{detail.briefRevision} · {labels[detail.status]}</p>
        {detail.changes.map(change=><section key={change.taskId} className="production-proposal-change">
          <h5>{labels[change.action]} · {change.after?.title??change.before?.title}</h5>
          <p>{change.reason}</p>
          <div className="production-proposal-columns">
            <TaskSide label={`基准 v${detail.baseRevision}`} task={change.before}/>
            <TaskSide label="建议" task={change.after}/>
          </div>
          {!!change.dependencyChanges.added.length&&<p>新增依赖：{change.dependencyChanges.added.join('、')}</p>}
          {!!change.dependencyChanges.removed.length&&<p>移除依赖：{change.dependencyChanges.removed.join('、')}</p>}
          {workflow(change.workflowChange.before)!==workflow(change.workflowChange.after)&&
            <p>Workflow：{workflow(change.workflowChange.before)} → {workflow(change.workflowChange.after)}</p>}
        </section>)}
        {!!detail.affectedTaskIds.length&&<p>受影响的下游任务：{detail.affectedTaskIds.join('、')}</p>}
        {([{title:'风险',items:detail.warnings},{title:'假设',items:detail.assumptions}]).map(({title,items})=>items.length>0&&
          <div key={title}><h5>{title}</h5><ul>{items.map((item,index)=><li key={index}>{item}</li>)}</ul></div>)}
        <ProposalReview key={detail.id} path={`${path}/${encodeURIComponent(detail.id)}`} draftVersion={draftVersion}
          dirty={dirty} onReload={onReload} onDecision={status=>{
            setDetail(current=>current&&({...current,status}))
            setPage(current=>current&&({...current,items:current.items.map(item=>item.id===detail.id?{...item,status}:item)}))
          }} counts={{
            add:detail.changes.filter(item=>item.action==='add').length,
            update:detail.changes.filter(item=>item.action==='update').length,
            remove:detail.changes.filter(item=>item.action==='remove').length,
            dependencies:detail.changes.reduce((count,item)=>count+item.dependencyChanges.added.length+item.dependencyChanges.removed.length,0),
            workflow:detail.changes.filter(item=>workflow(item.workflowChange.before)!==workflow(item.workflowChange.after)).length,
          }}/>
        <details><summary>来源信息</summary><p>创建人：{detail.createdBy}</p><p>请求 ID：{detail.requestId}</p></details>
      </section>}
    </>}
  </details>
}
