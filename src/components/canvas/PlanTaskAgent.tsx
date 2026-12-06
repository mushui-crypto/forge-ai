import {useRef,useState} from 'react'
import {apiClient,ApiClientError} from '@/api/client'
import {Button} from '@/components/ui/button'
import {DangerConfirmation,type DangerAction} from '@/components/ui/danger-confirmation'
import {Disclosure} from '@/components/ui/disclosure'
import {DirectorReply,MarkdownPreview} from '@/components/artifact/DirectorReply'
import {notifyCanvasGenerationsChanged} from '@/infrastructure/repository/canvas-generation'
import {MaterialThumbnail} from '@/server-mode/MaterialThumbnail'
import {missingTaskCapability,type CanvasPlan,type ProductionTask,type TaskAttempt,type TaskOutput} from '@/production/domain'
import {traceLocation} from '@/server-mode/AgentTraceViewer'

export function PlanTaskAgent({projectId,plan,task,onPublish,onLocate,onRefresh,batchEnabled}:{batchEnabled?:boolean;projectId:string;plan:CanvasPlan;task:ProductionTask;onPublish:()=>void;onLocate:(id:string)=>void;onRefresh:()=>void}){
  const base=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const canvasId=plan.draft.board.canvasId,state=plan.results?.[task.id]
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reading,setReading]=useState('')
  const [confirmation,setConfirmation]=useState<DangerAction|null>(null)
  const lock=useRef(false)
  const missing=missingTaskCapability(task)
  const history=state?.attempts??[]
  const current=history.find(a=>a.revision===plan.head_revision)
  const pending=history.some(a=>!['failed','completed','cancelled'].includes(a.state))
  async function action(write:()=>Promise<unknown>){
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{await write();onRefresh()}catch(e){setError(e instanceof Error?e.message:'请求失败，请重试。')}
    finally{lock.current=false;setBusy(false)}
  }
  async function submit(){
    await action(async()=>{
      const keyName=['pp04-submit',projectId,plan.id,plan.head_revision,task.id,current?.runId].join(':')
      const key=sessionStorage.getItem(keyName)??crypto.randomUUID()
      sessionStorage.setItem(keyName,key)
      try{
        await apiClient.post(`${base}/conversations`,{canvasId,prompt:'执行当前选中的制作任务。',productionTask:{planId:plan.id,taskId:task.id,revision:plan.head_revision}},key)
        notifyCanvasGenerationsChanged(projectId,canvasId)
      }catch(e){if(e instanceof ApiClientError&&[401,403,404,409,422].includes(e.status))sessionStorage.removeItem(keyName);throw e}
      // Retain the acknowledgement key until the board observes this run.
    })
  }
  async function read(attempt:TaskAttempt,output:TaskOutput){
    await action(async()=>{
      if(output.kind==='artifact'){
        const detail=await apiClient.get<{content:string}>(`${base}/production-plans/${encodeURIComponent(plan.id)}/revisions/${attempt.revision}/tasks/${encodeURIComponent(task.id)}/runs/${encodeURIComponent(attempt.runId)}/outputs/${encodeURIComponent(output.id)}/content`)
        if(!detail.content)throw Error('此成果已不可读取。')
        setReading(detail.content)
      }else onLocate(output.id)
    })
  }
  async function review(output:TaskOutput,decision:'approve'|'reject'){
    await action(async()=>{
      const keyName=['pp08-review',projectId,plan.id,plan.head_revision,task.id,output.id,decision,state?.reviewRevision??0].join(':')
      const key=sessionStorage.getItem(keyName)??crypto.randomUUID()
      sessionStorage.setItem(keyName,key)
      try{await apiClient.post(`${base}/production-plans/${encodeURIComponent(plan.id)}/revisions/${plan.head_revision}/tasks/${encodeURIComponent(task.id)}/results/review`,
        decision==='approve'?{expectedRevision:state?.reviewRevision??0,decision,choices:[{outputId:output.id,role:'primary'}],reason:'确认并设为主要成果'}:
          {expectedRevision:state?.reviewRevision??0,decision,outputId:output.id,reason:'拒绝此候选'},key)}
      catch(e){if(e instanceof ApiClientError&&[401,403,404,409,422].includes(e.status))sessionStorage.removeItem(keyName);throw e}
    })
  }
  return <section className="pp-agent-task" aria-label="Agent 制作">
    {state?.pendingReviewCount&&<p className="pp-agent-review-notice">{state.pendingReviewCount} 项新成果待审查。当前已确认成果继续有效。</p>}
    <div className="pp-agent-controls">
      {!state?.matchesHead?<Button onClick={onPublish}>核对并发布任务</Button>
        :missing||state.blocked?<p>{state.blocked??'缺少执行能力：'+missing}</p>
        :!batchEnabled&&!task.workflowRef&&<Button disabled={busy||pending} onClick={event=>setConfirmation({opener:event.currentTarget,title:`制作「${task.title}」？`,description:`Agent 将按规划 v${plan.head_revision} 执行，可能产生模型费用。`,confirmLabel:'开始制作',confirmVariant:'default',run:submit})}>{pending?'等待执行结果':current?'重新制作候选':'交给 Agent 制作'}</Button>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {history.map(a=><Disclosure key={a.runId} title={`规划 v${a.revision} · ${a.outputs.length} 项成果`}>
      <div className="pp-agent-run-meta">
        <a href={traceLocation(projectId,{kind:'runs',id:a.runId})}>查看执行记录与用量</a>
        {a.error&&<details><summary>执行失败详情</summary><p>{a.error}</p></details>}
      </div>
      {a.state==='completed'&&!a.outputs.length&&<p>本次执行没有可确认的成果。</p>}
      {a.outputs.map(o=><div className="pp-agent-output" key={o.id}><div className="pp-agent-output-heading"><strong>{o.name??o.kind}</strong>
        {state?.primary?.outputId===o.id&&<span>当前确认成果</span>}</div>{o.materialId&&<MaterialThumbnail projectId={projectId} materialId={o.materialId}/>}
        {o.preview&&<p><MarkdownPreview text={o.preview}/></p>}
        <div className="pp-agent-output-actions">
          {['artifact','text','image'].includes(o.kind)&&<Button onClick={()=>void read(a,o)}>{o.kind==='artifact'?'阅读正文':'定位画布节点'}</Button>}
          {a.state==='completed'&&state?.matchesHead&&a.revision===plan.head_revision&&state.primary?.outputId!==o.id&&<>
            <Button disabled={busy} onClick={()=>void review(o,'approve')}>确认并设为主要成果</Button>
            <Button variant="ghost" disabled={busy} onClick={event=>setConfirmation({opener:event.currentTarget,title:'拒绝这个候选成果？',description:`「${o.name??o.kind}」将记为已拒绝，此前确认的成果继续有效。`,confirmLabel:'拒绝候选',run:()=>review(o,'reject')})}>拒绝候选</Button>
          </>}
        </div>
      </div>)}
    </Disclosure>)}
    {confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}/>}
    {reading&&<div className="pp-agent-reading"><Button onClick={()=>setReading('')}>关闭正文</Button><DirectorReply text={reading}/></div>}
  </section>
}
