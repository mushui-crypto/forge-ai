import {EmptyState} from '@/components/ui/empty-state'
import {useEffect, useRef, useState} from 'react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {AppAccess} from '@/app/bootstrap/runtime'
import type {ApprovalAction, ReviewRecord, Task, TaskRun} from '@/infrastructure/repository/domain'
import type {Result} from '@/infrastructure/result/result'
import {Panel, PanelHeader, PanelContent} from '@/components/ui/panel'
import {Button} from '@/components/ui/button'
import './review.css'

const statuses = {open:'待审核', committing:'提交中', approved:'已通过', changes_requested:'要求修改', rejected:'已驳回', cancelled:'已取消'} satisfies Record<ReviewRecord['status'],string>
const decisions = {approve:'审核通过', reject:'驳回', request_changes:'要求修改'}
const date = (value:string) => new Date(value).toLocaleString()
function valueOf<T>(result:Result<T>):T {
  if (!result.ok) throw Error([result.error.code,result.error.message,result.error.recoveryId].filter(Boolean).join(' · '))
  return result.value
}
async function recover(access:AppAccess, projectId:string) {
  const scope = {kind:'project' as const, projectId}
  const errors:string[] = []
  let cursor:string|undefined
  do {
    const page = valueOf(await access.recovery.pending({scope,cursor}))
    for (const op of page.items) {
      if (op.service !== 'ReviewService' || !['open','decide'].includes(op.operationName)) continue
      const result = await access.recovery.recover({scope,operationId:op.id,actorId:'local-user',idempotencyKey:'review-recover:'+op.id})
      if (!result.ok) errors.push(op.id+' · '+result.error.message)
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return errors.join('\n')
}

export default function ReviewWorkspace({projectId}:{projectId:string}) {
  const runtime = useServiceAccess()
  const [access,setAccess] = useState<AppAccess|null>(null)
  const [rows,setRows] = useState<ReviewRecord[]>([])
  const [filter,setFilter] = useState('open'), [selected,select] = useState('')
  const [revision,refresh] = useState(0), [loading,setLoading] = useState(true)
  const [error,setError] = useState(''), [notice,setNotice] = useState('')
  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    async function load() {
      const services = valueOf(await runtime.connectExisting())
      const diagnostics = await recover(services, projectId)
      const items:ReviewRecord[] = []
      let cursor:string|undefined
      do {
        const page = valueOf(await services.review.list({projectId,cursor}))
        items.push(...page.items); cursor = page.nextCursor ?? undefined
      } while (cursor)
      if (live) {
        setAccess(services); setRows(items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))); setError(diagnostics)
      }
    }
    void load().catch(e=>{if(live){setError(String(e));setRows([])}}).finally(()=>{if(live)setLoading(false)})
    return ()=>{live=false}
  },[projectId,revision,runtime])
  const visible = rows.filter(row=>filter==='all'||row.status===filter)
  const row = visible.find(item=>item.id===selected) ?? visible[0]
  return <main className="review-workspace"><h1>Asset Review</h1>
    <div className="toolbar"><label>审核状态 <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">全部</option>{Object.entries(statuses).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <Button disabled={loading} onClick={()=>refresh(n=>n+1)}>刷新</Button></div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {loading?<p role="status">正在读取审核记录…</p>:<div className="review-layout"><Panel><PanelHeader><h2>审核队列 · {visible.length}</h2></PanelHeader>
    <PanelContent>{visible.map(r=><button key={r.id} className={'queue-item '+(r.id===row?.id?'selected':'')} aria-pressed={r.id===row?.id} onClick={()=>select(r.id)}><strong>{r.workflowExecutionId?'工作流审核':'任务审核'} · {statuses[r.status]}</strong><small>{date(r.createdAt)} · {r.id.slice(-8)}</small></button>)}
    {!visible.length&&<EmptyState title="没有符合条件的审核记录"/>}</PanelContent></Panel>
    {row&&access&&<ReviewDetail key={row.id} access={access} row={row} onCommit={(message,status)=>{setNotice(message);setFilter(status);select(row.id);refresh(n=>n+1)}}/>}</div>}
  </main>
}

function ReviewDetail({access,row,onCommit}:{access:AppAccess;row:ReviewRecord;onCommit:(message:string,status:string)=>void}) {
  const projectId=row.projectId
  const [detail,setDetail]=useState<{record:ReviewRecord;actions:ApprovalAction[];task:Task;run:TaskRun;deleted:boolean}|null>(null)
  const [error,setError]=useState(''), [comment,setComment]=useState(''), [busy,setBusy]=useState(false)
  const submitting=useRef(false)
  useEffect(()=>{
    let live=true
    async function load(){
      const {review,actions}=valueOf(await access.review.details({projectId,reviewId:row.id}))
      const run=valueOf(await access.task.getRun({projectId,runId:review.taskRunId}))
      const task=valueOf(await access.task.get({projectId,taskId:run.taskId})).task
      let deleted=false
      if(review.targetAssetId){
        const asset=await access.asset.details({projectId,assetId:review.targetAssetId})
        if(!asset.ok&&asset.error.code==='NOT_FOUND')deleted=true
        else valueOf(asset)
      }
      if(live)setDetail({record:review,actions,task,run,deleted})
    }
    void load().catch(e=>{if(live)setError(String(e))})
    return ()=>{live=false}
  },[access,row.id,projectId])
  const target=detail?.run.contextSnapshot.assets.find(item=>item.asset.id===row.targetAssetId&&item.version.id===row.targetVersionId)
  async function decide(decision:keyof typeof decisions){
    if(!detail||submitting.current)return
    submitting.current=true;setBusy(true);setError('')
    try{
      if(decision==='approve'&&row.targetAssetId&&!target)throw Error('执行快照中缺少目标版本，请刷新后重试。')
      const output=decision==='approve'&&target?{material:target.version.material,actual:target.version.actualMetadata,changeNote:comment.trim()||'审核通过'}:null
      const result=valueOf(await access.review.decide({projectId,actorId:'local-user',idempotencyKey:'review-page:'+row.id,reviewId:row.id,decision,comment:comment.trim(),output}))
      if(result.state!=='committed')throw Error('审核仍待恢复，请刷新。')
      onCommit(decisions[decision]+'已记录',result.value.review.status)
    }catch(e){setError(String(e))}finally{submitting.current=false;setBusy(false)}
  }
  return <Panel><PanelHeader><h2>审核详情</h2></PanelHeader><PanelContent>
    {error&&<p role="alert">{error}</p>}{!detail&&!error&&<p role="status">正在读取详情…</p>}
    {detail&&<><h3>{target?.asset.name??(row.workflowExecutionId?'工作流审核':'任务审核')}</h3>
    <dl>{Object.entries({'状态':statuses[detail.record.status],'提交时间':date(row.createdAt),'项目':detail.run.contextSnapshot.project.name,'任务目标':detail.task.intent,'Task ID':detail.task.id,'TaskRun':row.taskRunId,'来源 CanvasDocument':detail.run.contextSnapshot.canvasSource?.object.documentId,'来源 CanvasObject':detail.run.contextSnapshot.canvasSource?.object.id,'工作流执行':row.workflowExecutionId,'节点执行':row.nodeRunId,'目标资产':row.targetAssetId&&row.targetAssetId+(detail.deleted?'（已永久删除）':''),'审核版本':row.targetVersionId}).filter(([,value])=>value).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    {detail.record.status==='open'&&<div className="form-stack"><label>审核意见<textarea rows={3} disabled={busy} value={comment} onChange={e=>setComment(e.target.value)}/></label>
    {target&&<p>通过后将使用 V1.{target.version.versionNumber-1} 的素材追加审核版本。</p>}
    <div className="button-row">{(Object.keys(decisions) as (keyof typeof decisions)[]).map(key=><Button key={key} disabled={busy} onClick={()=>void decide(key)}>{decisions[key]}</Button>)}</div>{busy&&<p role="status">正在提交审核决定…</p>}</div>}
    {detail.actions.map(a=><article key={a.id}><h3>{decisions[a.decision]}</h3><p>{a.comment||'未填写意见'}</p><small>{a.actorId} · {date(a.createdAt)}</small>{a.outputVersionId&&<p>输出版本 {a.outputVersionId}</p>}</article>)}</>}
  </PanelContent></Panel>
}
