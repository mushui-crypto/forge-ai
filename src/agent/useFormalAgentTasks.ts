import {useCallback,useEffect,useRef,useState} from 'react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {AppAccess} from '@/app/bootstrap/runtime'
import type {AgentPlan,Task,TaskRun} from '@/infrastructure/repository/domain'
import type {AgentInvocation} from '@/infrastructure/repository/agent-runtime-repository'

type TaskRecord={task:Task;plan:AgentPlan;runs:TaskRun[];runtimeMode?:'mock'|'tokenbox';invocations?:AgentInvocation[]}
type State='loading'|'ready'|'error'
const actorId='local-user'
const key=()=>`agent-ui:${crypto.randomUUID()}`
const budget={amount:0,currency:'CNY',simulated:true} as const

export function useFormalAgentTasks(projectId:string){
 const runtime=useServiceAccess(),[access,setAccess]=useState<AppAccess|null>(null),[records,setRecords]=useState<TaskRecord[]>([]),[state,setState]=useState<State>('loading'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[recovery,setRecovery]=useState('')
 const inFlight=useRef(false),controlsInFlight=useRef(false),submissionKeys=useRef(new Map<string,string>()),resumedRuns=useRef(new Set<string>())

 const refresh=useCallback(async()=>{
  setState('loading');setError('');setRecords([])
  const connected=access?{ok:true as const,value:access}:await runtime.connectExisting()
  if(!connected.ok){setState('error');setError(connected.error.message);return}
  setAccess(connected.value)
  try{
   let recoveryCursor:string|undefined,recovered=0,remaining=0
   do{
    const pending=await connected.value.recovery.pending({scope:{kind:'project',projectId},cursor:recoveryCursor})
    if(!pending.ok){remaining++;setRecovery(`未完成操作无法读取：${pending.error.message}`);break}
    for(const operation of pending.value.items){const result=await connected.value.recovery.recover({scope:{kind:'project',projectId},operationId:operation.id,actorId,idempotencyKey:`agent-page-recovery:${operation.id}`});if(result.ok)recovered++;else remaining++}
    recoveryCursor=pending.value.nextCursor??undefined
   }while(recoveryCursor)
   if(remaining===0)setRecovery(recovered?`已恢复 ${recovered} 项未完成操作。`:'')
   else setRecovery(`${remaining} 项操作仍待处理，可重试恢复。` )
   const loaded:TaskRecord[]=[];let cursor:string|undefined
   do{
    const page=await connected.value.task.list({projectId,cursor})
    if(!page.ok){setState('error');setError(page.error.message);return}
    for(const item of page.value.items){let detail=await connected.value.task.get({projectId,taskId:item.id});if(!detail.ok){setState('error');setError(detail.error.message);return}const taskInvocations=await connected.value.agent.getTaskInvocations({projectId,taskId:item.id});if(!taskInvocations.ok){setState('error');setError(taskInvocations.error.message);return}if(taskInvocations.value.some(invocation=>invocation.kind==='model'&&invocation.status==='pending')){await connected.value.agent.markPendingUnknown({projectId,taskId:item.id});if(detail.value.plan.status==='draft'||detail.value.plan.status==='awaiting_confirmation'){await connected.value.task.cancelPlan({projectId,taskId:item.id,actorId,idempotencyKey:`refresh-unknown-plan:${item.id}`,expectedRevision:detail.value.plan.revision});detail=await connected.value.task.get({projectId,taskId:item.id})}setRecovery('检测到刷新前未完成的模型请求，已标记结果未知；未自动重放，请创建新任务。')}if(!detail.ok){setState('error');setError(detail.error.message);return}const generatedRevision=detail.value.plan.status==='confirmed'?Math.max(1,detail.value.plan.revision-1):detail.value.plan.revision;const extension=await connected.value.agent.getPlanDetail({projectId,taskId:item.id,planRevision:generatedRevision});loaded.push({...detail.value,invocations:taskInvocations.value,...(extension.ok&&extension.value?{runtimeMode:extension.value.runtimeMode}:{})})}
    cursor=page.value.nextCursor??undefined
   }while(cursor)
   loaded.sort((a,b)=>b.task.createdAt.localeCompare(a.task.createdAt))
   const interrupted=loaded.find(record=>record.runs.at(-1)?.status==='running'),interruptedRun=interrupted?.runs.at(-1)
   let safeToResume=true
   if(interrupted?.runtimeMode==='tokenbox'&&interruptedRun){safeToResume=false;setRecovery('检测到未完成的 TokenBox Run；刷新后仅展示恢复状态，不自动重放模型调用。确认调用状态后可手动继续。')}
   if(interrupted&&interruptedRun){const detail=await connected.value.agent.getRunDetail({projectId,taskRunId:interruptedRun.id});if(detail.ok&&detail.value?.runtimeMode==='tokenbox'){const invocations=await connected.value.agent.getInvocations({projectId,taskRunId:interruptedRun.id});if(invocations.ok&&invocations.value.some(invocation=>invocation.status==='pending'||invocation.status==='outcome_unknown')){await connected.value.agent.markPendingUnknown({projectId,taskRunId:interruptedRun.id});safeToResume=false;setRecovery('TokenBox Run 有未确认的工具调用，已保留状态；刷新后不自动重放。检查结果后可手动继续。')}}}
   if(interrupted&&interruptedRun&&safeToResume&&!resumedRuns.current.has(interruptedRun.id)){
    resumedRuns.current.add(interruptedRun.id);setRecovery(interrupted.runtimeMode==='tokenbox'?'检测到未完成的 TokenBox Tool Run，正在按幂等键恢复…':'检测到未完成的 TaskRun，正在继续 Mock 执行…')
    const executionKey=`agent-execute:${interrupted.task.id}:run:${interruptedRun.runNumber}`
    const resumed=await connected.value.agent.executePlan({projectId,actorId,idempotencyKey:executionKey,taskId:interrupted.task.id,budget,targetAssetId:null,workflow:false,createCanvasResult:false})
    if(resumed.ok){const refreshed=await connected.value.task.get({projectId,taskId:interrupted.task.id});if(refreshed.ok){const index=loaded.findIndex(item=>item.task.id===interrupted.task.id);if(index>=0)loaded[index]={...refreshed.value,runtimeMode:interrupted.runtimeMode}}setRecovery(interrupted.runtimeMode==='tokenbox'?'已恢复 TokenBox Tool TaskRun。':'已恢复中断的 Mock TaskRun。')}
    else setRecovery(`自动恢复未完成：${resumed.error.message}；可在运行记录中重试。`)
   }
   setRecords(loaded);setState(loaded.length?'ready':'ready')
  }catch{setState('error');setError('无法读取当前项目的正式任务记录。')}
 },[access,projectId,runtime])

 useEffect(()=>{void refresh()},[refresh])
 const submit=useCallback(async(input:{intent:string;workflowSelection?:{definitionId:string;revision:number}|null;runtimeMode?:'mock'|'tokenbox'})=>{
  if(!access||inFlight.current||!input.intent.trim())return null
  const intent=input.intent.trim(),fingerprint=`${projectId}:${intent}`,idempotencyKey=submissionKeys.current.get(fingerprint)??key()
  submissionKeys.current.set(fingerprint,idempotencyKey);inFlight.current=true;setBusy(true);setError('')
  try{
   const result=await access.agent.submitIntent({projectId,actorId,idempotencyKey,intent,initiator:'user',source:{kind:'manual'},assetVersionIds:[],workflowSelection:input.workflowSelection??null,runtimeMode:input.runtimeMode??'mock'})
   if(!result.ok){submissionKeys.current.delete(fingerprint);setError(result.error.message);return null}
   window.setTimeout(()=>{if(submissionKeys.current.get(fingerprint)===idempotencyKey)submissionKeys.current.delete(fingerprint)},1000);await refresh();return result.value.task.id
  }catch{setError('任务提交状态未知；保留当前请求标识，重新提交可安全重试。');return null}
  finally{inFlight.current=false;setBusy(false)}
 },[access,projectId,refresh])

 const execute=useCallback(async(taskId:string,retry=false)=>{
  if(!access||inFlight.current)return false
  inFlight.current=true;setBusy(true);setError('')
  try{
   const current=await access.task.get({projectId,taskId});if(!current.ok){setError(current.error.message);return false}
   const latest=current.value.runs.at(-1),runNumber=!retry&&latest?.status==='running'?latest.runNumber:current.value.runs.length+1,executionKey=`agent-execute:${taskId}:run:${runNumber}`
   let plan=current.value.plan
   if(plan.status!=='confirmed'){
    const confirmed=await access.task.confirmPlan({projectId,actorId,idempotencyKey:`${executionKey}:confirm`,expectedRevision:plan.revision,taskId})
    if(!confirmed.ok){setError(confirmed.error.message);return false}
    plan=confirmed.value
   }
   const result=await access.agent.executePlan({projectId,actorId,idempotencyKey:executionKey,taskId,budget,targetAssetId:null,workflow:false,createCanvasResult:false})
   if(!result.ok){setError(result.error.message);await refresh();return false}
   await refresh();return true
  }catch{setError('执行结果尚未确认。重新读取或重试将复用正式操作记录。');return false}
  finally{inFlight.current=false;setBusy(false)}
 },[access,projectId,refresh])

 const cancel=useCallback(async(taskId:string)=>{
  if(!access||controlsInFlight.current)return false
  const current=await access.task.get({projectId,taskId});if(!current.ok){setError(current.error.message);return false}
  const latest=current.value.runs.at(-1);controlsInFlight.current=true;setError('')
  try{
   const result=latest
    ?await access.agent.cancelTask({projectId,actorId,idempotencyKey:key(),runId:latest.id,expectedStatus:latest.status,action:'cancel'})
    :await access.task.cancelPlan({projectId,actorId,idempotencyKey:key(),expectedRevision:current.value.plan.revision,taskId})
   if(!result.ok){setError(result.error.message);return false}
   await refresh();return true
  }finally{controlsInFlight.current=false}
 },[access,projectId,refresh])

 const control=useCallback(async(runId:string,action:'pause'|'resume')=>{
  if(!access||controlsInFlight.current)return false
  const found=records.flatMap(record=>record.runs).find(run=>run.id===runId);if(!found)return false
  controlsInFlight.current=true;setError('')
  try{const result=await access.task.controlRun({projectId,actorId,idempotencyKey:key(),runId,expectedStatus:found.status,action});if(!result.ok){setError(result.error.message);return false}await refresh();return true}
  finally{controlsInFlight.current=false}
 },[access,projectId,records,refresh])

 return{records,state,error,busy,recovery,refresh,submit,execute,cancel,control}
}
