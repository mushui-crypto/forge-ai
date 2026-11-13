import {useCallback,useEffect,useRef,useState} from 'react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {AppAccess} from '@/app/bootstrap/runtime'
import type {ProjectView} from '@/app/providers/ProjectProvider'
import type {WorkflowDefinition,WorkflowDefinitionV2,WorkflowExecution,WorkflowNodeRun,TaskRun,ReviewRecord} from '@/infrastructure/repository/domain'
import type {Definition} from './model'
import {fromDefinition} from './formal-workflow-model'

const actorId='local-user',budget={amount:0,currency:'CNY',simulated:true}
type Phase='loading'|'ready'|'error'
const newKey=(prefix:string)=>`${prefix}:${crypto.randomUUID()}`
const sessionKey=(projectId:string)=>`forge.workflow.start:${projectId}`

export function useFormalWorkflow(project:ProjectView){
 const runtime=useServiceAccess(),[access,setAccess]=useState<AppAccess|null>(null),[phase,setPhase]=useState<Phase>('loading'),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[recovery,setRecovery]=useState('')
 const [versionedDefinitions,setVersionedDefinitions]=useState<WorkflowDefinitionV2[]>([])
 const [definitions,setDefinitions]=useState<WorkflowDefinition[]>([]),[executions,setExecutions]=useState<WorkflowExecution[]>([]),[taskRuns,setTaskRuns]=useState<TaskRun[]>([]),[reviews,setReviews]=useState<ReviewRecord[]>([]),inFlight=useRef(false),recoveryAttempts=useRef(new Set<string>())

 const refresh=useCallback(async()=>{
  setPhase('loading');setError('')
  const connected=access?{ok:true as const,value:access}:await runtime.connectExisting()
  if(!connected.ok){setPhase('error');setError(connected.error.message);return}
  setAccess(connected.value)
  try{
   let cursor:string|undefined,recovered=0,failed=0
   do{const page=await connected.value.recovery.pending({scope:{kind:'project',projectId:project.id},cursor});if(!page.ok){failed++;setRecovery(`恢复队列无法读取：${page.error.message}`);break}for(const operation of page.value.items){if(recoveryAttempts.current.has(operation.id)){failed++;continue}recoveryAttempts.current.add(operation.id);const result=await connected.value.recovery.recover({scope:{kind:'project',projectId:project.id},operationId:operation.id,actorId,idempotencyKey:`workflow-page-recovery:${operation.id}`});if(result.ok)recovered++;else failed++}cursor=page.value.nextCursor??undefined}while(cursor)
   setRecovery(failed?`${failed} 项操作仍待恢复；可重试。`:recovered?`已恢复 ${recovered} 项项目操作。`:'')
   const versioned:WorkflowDefinitionV2[]=[],defs:WorkflowDefinition[]=[],flows:WorkflowExecution[]=[],reviewRows:ReviewRecord[]=[]
   let next:string|undefined
   do{const page=await connected.value.workflow.listDefinitions({projectId:project.id,cursor:next});if(!page.ok)throw Error(page.error.message);versioned.push(...page.value.items.filter((item):item is WorkflowDefinitionV2=>'schemaVersion' in item&&item.schemaVersion===2));defs.push(...page.value.items.filter((item):item is WorkflowDefinition=>!('schemaVersion' in item&&item.schemaVersion===2)));next=page.value.nextCursor??undefined}while(next)
   next=undefined;do{const page=await connected.value.workflow.listExecutions({projectId:project.id,cursor:next});if(!page.ok)throw Error(page.error.message);flows.push(...page.value.items);next=page.value.nextCursor??undefined}while(next)
   next=undefined;do{const page=await connected.value.review.list({projectId:project.id,cursor:next});if(!page.ok)throw Error(page.error.message);reviewRows.push(...page.value.items);next=page.value.nextCursor??undefined}while(next)
   const runs:TaskRun[]=[];for(const flow of flows){const run=await connected.value.task.getRun({projectId:project.id,runId:flow.taskRunId});if(!run.ok)throw Error(`Workflow ${flow.id} 的 TaskRun 无法读取：${run.error.message}`);runs.push(run.value)}
   defs.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));flows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));setDefinitions(defs);setVersionedDefinitions(versioned);setExecutions(flows);setTaskRuns(runs);setReviews(reviewRows);setPhase('ready')
  }catch(cause){setPhase('error');setError(cause instanceof Error?cause.message:'无法读取正式 Workflow 数据。')}
 },[access,project.id,runtime])
 useEffect(()=>{void refresh()},[refresh])

 const createDefinition=useCallback(async(definition:Definition)=>{
  if(!access||inFlight.current)return null
  inFlight.current=true;setBusy(true);setError('')
  try{const value=fromDefinition(definition),created=await access.workflow.createDefinition({projectId:project.id,actorId,idempotencyKey:newKey('workflow-definition-create'),name:value.name,nodes:value.nodes,edges:value.edges});if(!created.ok){setError(created.error.message);return null}await refresh();setNotice('Definition 已保存到当前项目。');return created.value}
  catch{setError('创建状态未确认。重新读取后可安全重试。');return null}finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,refresh])
 const saveDefinition=useCallback(async(definition:Definition)=>{
  if(!access||inFlight.current)return null
  const current=definitions.find(item=>item.id===definition.id);if(!current){setError('Definition 已不存在，请重新读取。');return null}
  inFlight.current=true;setBusy(true);setError('')
  try{const value=fromDefinition(definition),saved=await access.workflow.saveDefinition({projectId:project.id,actorId,idempotencyKey:newKey('workflow-definition-save'),expectedRevision:current.revision,definition:{...current,name:value.name,nodes:value.nodes,edges:value.edges}});if(!saved.ok){setError(saved.error.message);return null}await refresh();setNotice(`已保存 Definition v${saved.value.revision}。`);return saved.value}
  catch{setError('保存结果未确认；保留当前编辑，可重新读取后重试。');return null}finally{inFlight.current=false;setBusy(false)}
 },[access,definitions,project.id,refresh])
 const copyDefinition=useCallback(async(sourceProjectId:string,definitionId:string,revision:number)=>{
  if(!access||inFlight.current)return null
  inFlight.current=true;setBusy(true);setError('')
  try{const source=await access.workflow.getDefinition({projectId:sourceProjectId,definitionId,revision});if(!source.ok){setError(source.error.message);return null}if('schemaVersion' in source.value&&source.value.schemaVersion===2){setError('此旧版编辑器不能复制 v2 Definition，原数据已保留。');return null}const copyKey=newKey('workflow-definition-copy'),created=await access.workflow.createDefinition({projectId:project.id,actorId,idempotencyKey:copyKey,name:`${source.value.name} 副本`,nodes:source.value.nodes,edges:(source.value as WorkflowDefinition).edges});if(!created.ok){setError(created.error.message);return null}await refresh();setNotice('已复制到当前项目；副本使用独立 Definition 与节点 ID。');return created.value}
  catch{setError('复制状态未确认，请重新读取后检查目标项目。');return null}finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,refresh])
 const startExecution=useCallback(async(definition:WorkflowDefinition,intent:string)=>{
  if(!access||inFlight.current)return null
  inFlight.current=true;setBusy(true);setError('')
  const key=sessionStorage.getItem(sessionKey(project.id))||newKey('workflow-execution-start');sessionStorage.setItem(sessionKey(project.id),key)
  try{
   const submitted=await access.agent.submitIntent({projectId:project.id,actorId,idempotencyKey:`${key}:task`,intent,initiator:'workflow',source:{kind:'workflow'},assetVersionIds:[],workflowSelection:{definitionId:definition.id,revision:definition.revision}});if(!submitted.ok){setError(submitted.error.message);return null}
   const plan=await access.task.updatePlan({projectId:project.id,actorId,idempotencyKey:`${key}:plan`,expectedRevision:submitted.value.plan.revision,taskId:submitted.value.task.id,steps:[{id:`${key}:workflow-step`,title:`执行 Workflow：${definition.name}`}],workflowSelection:{definitionId:definition.id,revision:definition.revision}});if(!plan.ok){setError(plan.error.message);return null}
   const confirmed=await access.task.confirmPlan({projectId:project.id,actorId,idempotencyKey:`${key}:confirm`,expectedRevision:plan.value.revision,taskId:submitted.value.task.id});if(!confirmed.ok){setError(confirmed.error.message);return null}
   const startedRun=await access.agent.startConfirmed({projectId:project.id,actorId,idempotencyKey:`${key}:task-run`,taskId:submitted.value.task.id,confirmedPlanRevision:confirmed.value.revision,assetVersionIds:[],budget});if(!startedRun.ok){setError(startedRun.error.message);return null}
   const started=await access.workflow.start({projectId:project.id,actorId,idempotencyKey:`${key}:workflow`,runId:startedRun.value.id,definitionId:definition.id,revision:definition.revision});if(!started.ok){setError(`${started.error.message}${started.error.recoveryId?` · 恢复 ID ${started.error.recoveryId}`:''}`);return null}
   if(started.value.state!=='committed'){setError('Workflow 启动仍待恢复，保留原操作标识。');return null}
   const executed=await access.agent.executePlan({projectId:project.id,actorId,idempotencyKey:`agent-execute:${submitted.value.task.id}:run:${startedRun.value.runNumber}`,taskId:submitted.value.task.id,budget,targetAssetId:null,workflow:true,createCanvasResult:false});if(!executed.ok){setError(`${executed.error.message}${executed.error.recoveryId?` · 恢复 ID ${executed.error.recoveryId}`:''}`);return null}
   sessionStorage.removeItem(sessionKey(project.id));await refresh();setNotice(executed.value.run.status==='awaiting_approval'?'Agent 已在 Workflow 审核节点暂停；ReviewRecord 与 TaskRun 已关联。':'Workflow 已调用 Agent 并完成正式 TaskRun。');return started.value.value
  }catch{setError('启动状态未确认；命令可安全重试，恢复记录会保留。');return null}finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,refresh])

 const advanceNode=useCallback(async(execution:WorkflowExecution,node:WorkflowNodeRun,status:WorkflowNodeRun['status'],errorMessage:string|null=null)=>{
  if(!access||inFlight.current)return false
  if(status==='running'){
   const parents=execution.definitionSnapshot.edges.filter(edge=>edge.to===node.nodeId).map(edge=>execution.nodeRuns.find(item=>item.nodeId===edge.from));
   if(parents.some(parent=>!parent||parent.status!=='succeeded')){setError('该节点的前置依赖尚未完成。');return false}
  }
  inFlight.current=true;setBusy(true);setError('')
  try{const result=await access.workflow.advanceNode({projectId:project.id,actorId,idempotencyKey:newKey('workflow-node'),executionId:execution.id,nodeRunId:node.id,expectedStatus:node.status,status,outputRefs:[],error:errorMessage});if(!result.ok){setError(`${result.error.message}${result.error.recoveryId?` · 恢复 ID ${result.error.recoveryId}`:''}`);return false}
   if(status==='awaiting_review'){const opened=await access.review.open({projectId:project.id,actorId,idempotencyKey:`workflow-review:${execution.id}:${node.id}`,runId:execution.taskRunId,workflowExecutionId:execution.id,nodeRunId:node.id,targetAssetId:null,targetVersionId:null});if(!opened.ok){setError(`${opened.error.message}${opened.error.recoveryId?` · 恢复 ID ${opened.error.recoveryId}`:''}`);return false}}
   await refresh();return true
  }catch{setError('节点状态待恢复；保留当前操作，可刷新后重试。');return false}finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,refresh])
 const controlExecution=useCallback(async(execution:WorkflowExecution,action:'pause'|'resume'|'cancel'|'regenerate')=>{
  if(!access||inFlight.current)return false
  inFlight.current=true;setBusy(true);setError('')
  try{const result=await access.workflow.control({projectId:project.id,actorId,idempotencyKey:newKey(`workflow-${action}`),executionId:execution.id,expectedStatus:execution.status,action});if(!result.ok){setError(`${result.error.message}${result.error.recoveryId?` · 恢复 ID ${result.error.recoveryId}`:''}`);return false}await refresh();return true}
  finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,refresh])
 const retryExecution=useCallback(async(execution:WorkflowExecution)=>{
  if(!access||inFlight.current)return false
  inFlight.current=true;setBusy(true);setError('')
  const retryStorageKey=`forge.workflow.retry:${project.id}:${execution.id}`,key=sessionStorage.getItem(retryStorageKey)||newKey('workflow-task-retry');sessionStorage.setItem(retryStorageKey,key)
  try{const previous=await access.task.getRun({projectId:project.id,runId:execution.taskRunId});if(!previous.ok){setError(previous.error.message);return false}const context=JSON.parse(JSON.stringify(previous.value.contextSnapshot)),budgetSnapshot=JSON.parse(JSON.stringify(previous.value.budgetSnapshot));const retry=await access.task.retry({projectId:project.id,actorId,idempotencyKey:`${key}:task`,runId:previous.value.id,context,budget:budgetSnapshot});if(!retry.ok){setError(retry.error.message);return false}const next=await access.workflow.start({projectId:project.id,actorId,idempotencyKey:`${key}:workflow`,runId:retry.value.id,definitionId:execution.workflowDefinitionId,revision:execution.workflowRevision});if(!next.ok){setError(`${next.error.message}${next.error.recoveryId?` · 恢复 ID ${next.error.recoveryId}`:''}`);return false}if(next.value.state!=='committed'){setError('Workflow 重试仍待恢复，保留原操作标识。');return false}sessionStorage.removeItem(retryStorageKey);await refresh();setNotice('失败历史已保留；重试使用新的 TaskRun 与 WorkflowExecution。');return true}
  finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,refresh])
 const decideReview=useCallback(async(execution:WorkflowExecution,node:WorkflowNodeRun,decision:'approve'|'request_changes'|'reject',comment:string)=>{
  if(!access||inFlight.current)return false
  const review=reviews.find(item=>item.workflowExecutionId===execution.id&&item.nodeRunId===node.id&&item.status==='open');if(!review){setError('未找到该节点的待审核 ReviewRecord。');return false}
  inFlight.current=true;setBusy(true);setError('')
  try{const result=await access.review.decide({projectId:project.id,actorId,idempotencyKey:`workflow-review-decision:${review.id}`,reviewId:review.id,decision,comment,output:null});if(!result.ok){setError(`${result.error.message}${result.error.recoveryId?` · 恢复 ID ${result.error.recoveryId}`:''}`);return false}await refresh();setNotice(decision==='approve'?'审核通过，Workflow 已恢复。':decision==='request_changes'?'已记录修改要求，历史审核保留。':'审核已拒绝，执行已终止。');return true}
  finally{inFlight.current=false;setBusy(false)}
 },[access,project.id,reviews,refresh])
 const loadCopyDefinitions=useCallback(async(sourceProjectId:string)=>{
  if(!access)return []
  const items:WorkflowDefinition[]=[];let cursor:string|undefined
  do{const page=await access.workflow.listDefinitions({projectId:sourceProjectId,cursor});if(!page.ok){setError(page.error.message);return []}items.push(...page.value.items.filter((item):item is WorkflowDefinition=>!('schemaVersion' in item&&item.schemaVersion===2)));cursor=page.value.nextCursor??undefined}while(cursor)
  return items
 },[access])

 return{versionedDefinitions,phase,error,notice,busy,recovery,definitions,executions,taskRuns,reviews,refresh,createDefinition,saveDefinition,copyDefinition,startExecution,advanceNode,controlExecution,retryExecution,decideReview,loadCopyDefinitions,setNotice}
}
