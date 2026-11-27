import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '@/components/ui/modal'
import {useEffect,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'

type Path=`/api/v1/${string}`
type Action='apply'|'reject'
type Review={
  enabled:boolean;status:'pending'|'stale'|'applied'|'rejected';conflict:{code:string;message:string}|null
  draftVersion:number;decisionActor:string|null;decisionTime:string|null
}
type Decision={status:'applied'|'rejected';draftVersion:number|null;decisionActor:string;decisionTime:string}
const labels={pending:'待审核',stale:'基准已变化',applied:'已采纳',rejected:'已拒绝'}
const actionLabels={apply:'采纳建议',reject:'拒绝建议'}

export function ProposalReview({path,draftVersion,dirty,onReload,onDecision,counts}:{
  path:Path;draftVersion:number;dirty:boolean;onReload:()=>void;onDecision:(status:Decision['status'])=>void
  counts:{add:number;update:number;remove:number;dependencies:number;workflow:number}
}){
  const [review,setReview]=useState<Review|null>(null)
  const [error,setError]=useState('')
  const [reload,setReload]=useState(0)
  const [action,setAction]=useState<Action>('apply')
  const [busy,setBusy]=useState(false)
  const [open,setOpen]=useState(false)
  const opener=useRef<HTMLElement|null>(null)
  const cancel=useRef<HTMLButtonElement>(null)
  const keys=useRef(new Map<string,string>())
  useEffect(()=>{
    const abort=new AbortController()
    apiClient.get<Review>(`${path}/review`,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setReview(value)})
      .catch(reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:'无法读取审核状态。')})
    return ()=>abort.abort()
  },[path,reload,draftVersion])
  function confirm(next:Action){
    setAction(next)
    opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setOpen(true)
  }
  async function decide(){
    if(busy)return
    setBusy(true)
    setError('')
    const keyId=action==='apply'?`apply:${draftVersion}`:'reject'
    const key=keys.current.get(keyId)??crypto.randomUUID()
    keys.current.set(keyId,key)
    try{
      const decision=await apiClient.post<Decision>(`${path}/${action}`,action==='apply'?{expectedDraftVersion:draftVersion}:{},key)
      setReview(current=>current&&({...current,status:decision.status,decisionActor:decision.decisionActor,decisionTime:decision.decisionTime,
        draftVersion:decision.draftVersion??current.draftVersion,conflict:null}))
      onDecision(decision.status)
    }catch(reason){
      setError(reason instanceof Error?reason.message:'审核未完成。请查看最新状态。')
    }finally{
      setOpen(false)
      setBusy(false)
    }
  }
  const versionChanged=review!==null&&review.draftVersion!==draftVersion
  const pending=review?.enabled&&(review.status==='pending'||review.status==='stale')
  return <section className="production-proposal-review" aria-label="人工审核">
    {!review&&!error&&<p role="status">读取审核状态…</p>}
    {error&&<p role="alert">{error} <Button type="button" variant="outline" onClick={()=>{setError('');setReload(value=>value+1)}}>查看最新审核状态</Button></p>}
    {review&&<p role="status">{labels[review.status]}{review.decisionTime&&` · ${new Date(review.decisionTime).toLocaleString()}`}{review.decisionActor&&` · ${review.decisionActor}`}</p>}
    {review?.conflict&&<p>{review.conflict.message}</p>}
    {pending&&dirty&&<p>请先处理当前页面未保存的编辑。</p>}
    {pending&&versionChanged&&<p>草稿版本已更新，请重新读取计划。</p>}
    <div className="production-action-row">
      {pending&&<>
        <Button type="button" className="ui-button primary" disabled={busy||dirty||versionChanged||review.status==='stale'} onClick={()=>confirm('apply')}>采纳建议</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>confirm('reject')}>拒绝建议</Button>
      </>}
      {(review?.status==='applied'||pending&&(versionChanged||review.status==='stale'))&&
        <Button type="button" variant="outline" onClick={onReload}>重新读取草稿</Button>}
    </div>
    <ModalDialog open={open} onOpenChange={setOpen} busy={busy} opener={opener.current} onOpenAutoFocus={event=>{event.preventDefault();cancel.current?.focus()}} size="sm" contentClassName="production-proposal-dialog">
      <ModalHeader title={actionLabels[action]}/>
      <ModalBody>
        {action==='apply'?<>
          <p>新增 {counts.add} 项，修改 {counts.update} 项，移除 {counts.remove} 项。</p>
          <p>变更 {counts.dependencies} 条依赖及 {counts.workflow} 项 Workflow 引用。</p>
          <p>采纳只更新草稿，不会发布版本或执行任务。</p>
        </>:<p>拒绝后仍可查看原始建议，草稿保持原样。</p>}
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="outline" ref={cancel} disabled={busy} onClick={()=>setOpen(false)}>取消</Button>
        <Button type="button" className="ui-button primary" disabled={busy} onClick={()=>void decide()}>{busy?'正在提交…':'确认'+actionLabels[action]}</Button>
      </ModalFooter>
    </ModalDialog>
  </section>
}
