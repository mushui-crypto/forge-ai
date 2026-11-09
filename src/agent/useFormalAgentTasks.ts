import {useCallback,useEffect,useRef,useState} from 'react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {AppAccess} from '@/app/bootstrap/runtime'
import type {AgentPlan,Task,TaskRun} from '@/infrastructure/repository/domain'

type TaskRecord={task:Task;plan:AgentPlan;runs:TaskRun[]}
type State='loading'|'ready'|'error'
const actorId='local-user'
const key=()=>`agent-ui:${crypto.randomUUID()}`
const budget={amount:0,currency:'CNY',simulated:true} as const

export function useFormalAgentTasks(projectId:string){
 const runtime=useServiceAccess(),[access,setAccess]=useState<AppAccess|null>(null),[records,setRecords]=useState<TaskRecord[]>([]),[state,setState]=useState<State>('loading'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[recovery,setRecovery]=useState('')
 const inFlight=useRef(false),submissionKeys=useRef(new Map<string,string>()),resumedRuns=useRef(new Set<string>())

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
    for(const item of page.value.items){const detail=await connected.value.task.get({projectId,taskId:item.id});if(!detail.ok){setState('error');setError(detail.error.message);return}loaded.push(detail.value)}
    cursor=page.value.nextCursor??undefined
   }while(cursor)
   loaded.sort((a,b)=>b.task.createdAt.localeCompare(a.task.createdAt))
   const interrupted=loaded.find(record=>record.runs.at(-1)?.status==='running'),interruptedRun=interrupted?.runs.at(-1)
   if(interrupted&&interruptedRun&&!resumedRuns.current.has(interruptedRun.id)){
    resumedRuns.current.add(interruptedRun.id);setRecovery('检测到未完成的 TaskRun，正在继续 Mock 执行…')
    const executionKey=`agent-execute:${interrupted.task.id}:run:${interruptedRun.runNumber}`
    const resumed=await connected.value.agent.executePlan({projectId,actorId,idempotencyKey:executionKey,taskId:interrupted.task.id,budget,targetAssetId:null,workflow:false,createCanvasResult:false})
    if(resumed.ok){const refreshed=await connected.value.task.get({projectId,taskId:interrupted.task.id});if(refreshed.ok){const index=loaded.findIndex(item=>item.task.id===interrupted.task.id);if(index>=0)loaded[index]=refreshed.value}setRecovery('已恢复中断的 Mock TaskRun。')}
    else setRecovery(`自动恢复未完成：${resumed.error.message}；可在运行记录中重试。`)
   }
   setRecords(loaded);setState(loaded.length?'ready':'ready')
  }catch{setState('error');setError('无法读取当前项目的正式任务记录。')}
 },[access,projectId,runtime])

 useEffect(()=>{void refresh()},[refresh])
 const submit=useCallback(async(input:{intent:string;workflowSelection?:{definitionId:string;revision:number}|null})=>{
  if(!access||inFlight.current||!input.intent.trim())return null
  const intent=input.intent.trim(),fingerprint=`${projectId}:${intent}`,idempotencyKey=submissionKeys.current.get(fingerprint)??key()
  submissionKeys.current.set(fingerprint,idempotencyKey);inFlight.current=true;setBusy(true);setError('')
  try{
   const result=await access.agent.submitIntent({projectId,actorId,idempotencyKey,intent,initiator:'user',source:{kind:'manual'},assetVersionIds:[],workflowSelection:input.workflowSelection??null})
   if(!result.ok){setError(result.error.message);return null}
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
  if(!access||inFlight.current)return false
  const current=await access.task.get({projectId,taskId});if(!current.ok){setError(current.error.message);return false}
  const latest=current.value.runs.at(-1);inFlight.current=true;setBusy(true);setError('')
  try{
   const result=latest
    ?await access.agent.cancelTask({projectId,actorId,idempotencyKey:key(),runId:latest.id,expectedStatus:latest.status,action:'cancel'})
    :await access.task.cancelPlan({projectId,actorId,idempotencyKey:key(),expectedRevision:current.value.plan.revision,taskId})
   if(!result.ok){setError(result.error.message);return false}
   await refresh();return true
  }finally{inFlight.current=false;setBusy(false)}
 },[access,projectId,refresh])

 const control=useCallback(async(runId:string,action:'pause'|'resume')=>{
  if(!access||inFlight.current)return false
  const found=records.flatMap(record=>record.runs).find(run=>run.id===runId);if(!found)return false
  inFlight.current=true;setBusy(true);setError('')
  try{const result=await access.task.controlRun({projectId,actorId,idempotencyKey:key(),runId,expectedStatus:found.status,action});if(!result.ok){setError(result.error.message);return false}await refresh();return true}
  finally{inFlight.current=false;setBusy(false)}
 },[access,projectId,records,refresh])

 return{records,state,error,busy,recovery,refresh,submit,execute,cancel,control}
}
