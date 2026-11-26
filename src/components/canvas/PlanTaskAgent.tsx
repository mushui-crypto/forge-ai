import {useRef,useState} from 'react'
import {apiClient,ApiClientError} from '@/api/client'
import {Button} from '@/components/ui/button'
import {Disclosure} from '@/components/ui/disclosure'
import {DirectorReply} from '@/components/artifact/DirectorReply'
import {MaterialThumbnail} from '@/server-mode/MaterialThumbnail'
import {missingTaskCapability,type CanvasPlan,type ProductionTask,type TaskAttempt,type TaskOutput} from '@/production/domain'
import {traceLocation} from '@/server-mode/AgentTraceViewer'

export function PlanTaskAgent({projectId,plan,task,onPublish,onLocate,onRefresh}:{projectId:string;plan:CanvasPlan;task:ProductionTask;onPublish:()=>void;onLocate:(id:string)=>void;onRefresh:()=>void}){
  const base=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const canvasId=plan.draft.board.canvasId,state=plan.results?.[task.id]
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reading,setReading]=useState('')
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
    if(!window.confirm(`交给 Agent 制作「${task.title}」？将按规划 v${plan.head_revision} 执行，可能产生模型费用。`))return
    await action(async()=>{
      const keyName=['pp04-submit',projectId,plan.id,plan.head_revision,task.id,current?.runId].join(':')
      const key=sessionStorage.getItem(keyName)??crypto.randomUUID()
      sessionStorage.setItem(keyName,key)
      try{
        await apiClient.post(`${base}/conversations`,{canvasId,prompt:'执行当前选中的制作任务。',productionTask:{planId:plan.id,taskId:task.id,revision:plan.head_revision}},key)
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
  return <section aria-label="Agent 制作">
    {!state?.matchesHead?<Button onClick={onPublish}>核对并发布任务</Button>
      :missing||state.blocked?<p>{state.blocked??'缺少执行能力：'+missing}</p>
      :!task.workflowRef&&<Button disabled={busy||pending} onClick={()=>void submit()}>{pending?'等待执行结果':current?'重新制作候选':'交给 Agent 制作'}</Button>}
    {error&&<p role="alert">{error}</p>}
    {history.map(a=><Disclosure key={a.runId} title={`规划 v${a.revision} · ${a.outputs.length} 项成果`}>
      <a href={traceLocation(projectId,{kind:'runs',id:a.runId})}>查看执行记录与用量</a>
      {a.error&&<p>{a.error}</p>}
      {a.state==='completed'&&!a.outputs.length&&<p>本次执行没有可确认的成果。</p>}
      {a.outputs.map(o=><div className="pp-agent-output" key={o.id}><strong>{o.name??o.kind}</strong>{o.materialId&&<MaterialThumbnail projectId={projectId} materialId={o.materialId}/>}
        {o.preview&&<p>{o.preview}</p>}
        {['artifact','text','image'].includes(o.kind)&&<Button onClick={()=>void read(a,o)}>{o.kind==='artifact'?'阅读正文':'定位画布节点'}</Button>}
        {a.state==='completed'&&state?.matchesHead&&a.revision===plan.head_revision&&<Button disabled={busy} onClick={()=>void action(()=>apiClient.post(`${base}/production-plans/canvas/${encodeURIComponent(canvasId)}`,{action:'patch',planId:plan.id,expectedDraftVersion:plan.draft_version,approveOutput:{taskId:task.id,runId:a.runId,outputId:o.id}}))}>确认并设为主要成果</Button>}
      </div>)}
    </Disclosure>)}
    {reading&&<><Button onClick={()=>setReading('')}>关闭正文</Button><DirectorReply text={reading}/></>}
  </section>
}
