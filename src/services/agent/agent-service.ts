import {contractError,fail,type AsyncResult} from '../../infrastructure/result/result.ts'
import type {ArtifactSource,ExecutionContextSnapshot,Task,TaskRun} from '../../infrastructure/repository/domain.ts'
import type {Json} from '../../infrastructure/repository/contract.ts'
import type {ActualMetadata,MaterialRef} from '../../infrastructure/material/material-storage.ts'
import type {ServiceDependencies,MockAdapter} from '../shared.ts'
import {allocateId,completeRoot,defaultMockAdapter,ensureRootCommitted,findExistingRoot,hashPayload,injectFault,nowIso,prepareRoot,projectScope,receiptFor,runProject,serviceError,unwrap} from '../shared.ts'
import type {TaskService} from '../task/task-service.ts'
import type {AssetService} from '../asset/asset-service.ts'
import type {CanvasService} from '../canvas/canvas-service.ts'
import {tokenboxAdapter,type ProviderAdapter} from '../../ai/tokenbox-adapter.ts'
import {createToolRegistry} from './tool-registry.ts'
import {validateToolInput} from '../../shared/agent-tool-input.ts'
import type {ProjectService} from '../project/project-service.ts'

type WorkflowPort={
 start(c:{projectId:string;actorId:string;idempotencyKey:string;runId:string;definitionId:string;revision:number}):AsyncResult<import('../../infrastructure/result/result.ts').Commit<import('../../infrastructure/repository/domain.ts').WorkflowExecution>>
 advanceNode(c:{projectId:string;actorId:string;idempotencyKey:string;executionId:string;nodeRunId:string;expectedStatus:import('../../infrastructure/repository/domain.ts').WorkflowNodeRun['status'];status:import('../../infrastructure/repository/domain.ts').WorkflowNodeRun['status'];outputRefs:string[];error:string|null}):AsyncResult<import('../../infrastructure/result/result.ts').Commit<import('../../infrastructure/repository/domain.ts').WorkflowExecution>>
 getExecution(q:{projectId:string;executionId:string}):AsyncResult<import('../../infrastructure/repository/domain.ts').WorkflowExecution>
}
type ReviewPort={open(c:{projectId:string;actorId:string;idempotencyKey:string;runId:string;workflowExecutionId:string|null;nodeRunId:string|null;targetAssetId:string|null;targetVersionId:string|null}):AsyncResult<import('../../infrastructure/repository/domain.ts').ReviewRecord>}
const valid=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0
const isReviewNode=(type:unknown)=>typeof type==='string'&&/(review|approval|审核)/i.test(type)
export function createAgentService(deps:ServiceDependencies,taskService:TaskService,assetService:AssetService,workflow?:WorkflowPort,adapter:MockAdapter=defaultMockAdapter,canvas?:CanvasService,provider:ProviderAdapter=tokenboxAdapter,project?:ProjectService,review?:ReviewPort){
 type AgentRuntimeRow=import('../../infrastructure/repository/agent-runtime-repository.ts').AgentInvocation|import('../../infrastructure/repository/agent-runtime-repository.ts').AgentPlanDetail|import('../../infrastructure/repository/agent-runtime-repository.ts').AgentRunDetail
 const persistAgentRecord=<T extends AgentRuntimeRow>(recordType:'invocation'|'plan_detail'|'run_detail',row:T)=>runProject(deps,row.projectId,async runtime=>{
  const recordId='id'in row?row.id:row.taskRunId,operationName=`save_${recordType}`,payloadHash=await hashPayload(row),idempotencyKey=`${recordType}:${recordId}:${payloadHash}`,args={scope:projectScope(row.projectId),targetProjectId:row.projectId,service:'AgentRuntimeService',operationName,actorId:'AgentRuntime',idempotencyKey,semanticInput:{recordType,recordId,payloadHash}}
  const prior=await findExistingRoot(runtime,args),root=prior?.operation??(await prepareRoot(runtime,{...args,storedInput:{kind:'agent_runtime.save',recordType,record:row},targets:[{repository:'task',aggregateId:row.taskId}]})).operation
  if(root.state==='aborted')throw serviceError('INVALID_TRANSITION','Agent 扩展记录操作已终止。',false,{recoveryId:root.id})
  if(root.state==='completed')return row
  const receipt=receiptFor(root,{recordType,recordId,payloadHash},nowIso(deps))
  const projectReceipt=receipt as import('../../infrastructure/repository/contract.ts').ProjectCommandReceipt
  if(recordType==='invocation')unwrap(await runtime.repos.agentRuntime.saveInvocation(row as unknown as import('../../infrastructure/repository/agent-runtime-repository.ts').AgentInvocation,projectReceipt))
  else if(recordType==='plan_detail')unwrap(await runtime.repos.agentRuntime.savePlanDetail(row as unknown as import('../../infrastructure/repository/agent-runtime-repository.ts').AgentPlanDetail,projectReceipt))
  else unwrap(await runtime.repos.agentRuntime.saveRunDetail(row as unknown as import('../../infrastructure/repository/agent-runtime-repository.ts').AgentRunDetail,projectReceipt))
  await injectFault(runtime,'agent-runtime.after-receipt',root.id)
  await ensureRootCommitted(runtime,root);return completeRoot(runtime,root,row)
 })
 const persistInvocation=(row:import('../../infrastructure/repository/agent-runtime-repository.ts').AgentInvocation)=>persistAgentRecord('invocation',row)
 const persistPlanDetail=(row:import('../../infrastructure/repository/agent-runtime-repository.ts').AgentPlanDetail)=>persistAgentRecord('plan_detail',row)
 const persistRunDetail=(row:import('../../infrastructure/repository/agent-runtime-repository.ts').AgentRunDetail)=>persistAgentRecord('run_detail',row)
 const captureContext=(q:{projectId:string;assetVersionIds:string[]}):AsyncResult<ExecutionContextSnapshot>=>runProject(deps,q.projectId,async runtime=>{
  if(!Array.isArray(q.assetVersionIds)||q.assetVersionIds.some(id=>!valid(id)))throw serviceError('VALIDATION_ERROR','资产版本选择无效。')
  const project=unwrap(await runtime.repos.project.get({projectId:q.projectId})),assets:ExecutionContextSnapshot['assets'][number][]=[]
  for(const versionId of q.assetVersionIds){
   const page=unwrap(await runtime.repos.asset!.list({projectId:q.projectId}));let found:ExecutionContextSnapshot['assets'][number]|undefined
   for(const listed of page.items){const record=unwrap(await runtime.repos.asset!.get({projectId:q.projectId,assetId:listed.id})),version=record.versions.find(item=>item.id===versionId);if(version){found={asset:record.asset,specification:record.specification,version};break}}
   if(!found)throw serviceError('PROJECT_MISMATCH','所选资产版本不存在于当前项目。')
   if(assets.some(item=>item.version.id===versionId))throw serviceError('VALIDATION_ERROR','不能重复选择同一资产版本。')
   assets.push(found)
  }
  const id=unwrap(await runtime.ids.candidate({namespace:'snapshot'})),payloadHash=await hashPayload({projectId:q.projectId,assetVersionIds:q.assetVersionIds,projectRevision:project.project.revision}),allocated=unwrap(await runtime.ids.allocate({scope:projectScope(q.projectId),namespace:'snapshot',candidate:id,actorId:'AgentService',idempotencyKey:`AgentService:capture:${payloadHash}`,payloadHash}))
  return{id:allocated.id,projectId:q.projectId,project:project.project,context:project.context,gameSpecification:project.gameSpec,assets,capturedAt:project.project.updatedAt}
 })
 const createTask=async(c:{projectId:string;actorId:string;idempotencyKey:string;intent:string;initiator:Task['initiator'];source:ArtifactSource;assetVersionIds:string[]}):AsyncResult<{task:Task;plan:import('../../infrastructure/repository/domain.ts').AgentPlan}>=>{
  const context=await captureContext({projectId:c.projectId,assetVersionIds:c.assetVersionIds});if(!context.ok)return context
  return taskService.create({...c,context:context.value})
 }
 const plan=async(c:{projectId:string;actorId:string;idempotencyKey:string;taskId:string;context?:ExecutionContextSnapshot;workflowSelection?:{definitionId:string;revision:number}|null;runtimeMode?:'mock'|'tokenbox'}):AsyncResult<import('../../infrastructure/repository/domain.ts').AgentPlan>=>{
  const record=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!record.ok)return record
  if(record.value.plan.status==='awaiting_confirmation'&&JSON.stringify(record.value.plan.workflowSelection?.id??null)===JSON.stringify(c.workflowSelection?.definitionId??null))return {ok:true,value:record.value.plan}
  const context=c.context??record.value.task.creationContextSnapshot
  if(context.projectId!==c.projectId||context.project.id!==c.projectId)return Promise.resolve(fail(contractError('PROJECT_MISMATCH','Agent 上下文项目不匹配。',false)))
  let proposal:ReturnType<MockAdapter['createPlan']>
  let detailedGoal=record.value.task.intent,detailedSteps:import('../../infrastructure/repository/agent-runtime-repository.ts').ValidatedPlanStep[]=[]
  let modelInvocation:import('../../infrastructure/repository/agent-runtime-repository.ts').AgentInvocation|null=null
  try {
   if(c.runtimeMode==='tokenbox'){
    const status=await provider.status()
    if(!status.providers.llm.configured)throw new Error('TokenBox LLM 尚未配置；未切换到 Mock。')
    const allocated=await runProject(deps,c.projectId,async runtime=>allocateId(runtime,projectScope(c.projectId),'agent_invocation','AgentRuntime',`${c.idempotencyKey}:invocation`,await hashPayload({taskId:c.taskId,plan:true})));if(!allocated.ok)return allocated
    const pendingRow={id:allocated.value,projectId:c.projectId,taskId:c.taskId,taskRunId:null,kind:'model' as const,name:'plan.structured',status:'pending' as const,startedAt:nowIso(deps),completedAt:null,input:{intent:record.value.task.intent}},pending=await persistInvocation(pendingRow)
    if(!pending.ok)return pending
    modelInvocation=pending.value
    const schema={type:'object',additionalProperties:false,properties:{goal:{type:'string'},steps:{type:'array',items:{type:'object',additionalProperties:false,properties:{title:{type:'string'},tool:{type:'string',enum:['project_context.get','canvas.list','asset.list','canvas_object.create_text','asset_specification.create']},input:{type:'string'},dependsOn:{type:'array',items:{type:'integer'}},expectedOutput:{type:'string'},completionCriteria:{type:'string'}},required:['title','tool','input','dependsOn','expectedOutput','completionCriteria']} }},required:['goal','steps']}
    const canvasDocuments=canvas?await canvas.list({projectId:c.projectId}):null
    if(canvasDocuments&&!canvasDocuments.ok)throw new Error(canvasDocuments.error.message)
    const result=await provider.structured({projectId:c.projectId,taskId:c.taskId,prompt:`为用户意图制定 2 到 6 步可执行计划。只使用列出的工具；所有工具输入都以 JSON 字符串表示，查询工具输入为 {}。创建文本工具输入字段为 documentId,text,x,y,width,height。创建资产规格工具输入字段为 name,usage,visualStyle,engine,constraints。每一步的依赖用前序步骤从零开始的序号。项目: ${context.project.name}。用户意图: ${record.value.task.intent}`,context:JSON.stringify({project:context.project,projectContext:context.context,canvasDocuments:canvasDocuments?.ok?canvasDocuments.value.items.map(item=>({id:item.id,revision:item.revision})):[],assets:context.assets.map(x=>({id:x.asset.id,name:x.asset.name,specification:x.specification}))}).slice(0,4000),schema})
    const value=result.result as {goal?:unknown;steps?:unknown}
    if(typeof value?.goal!=='string'||!Array.isArray(value.steps)||value.steps.length<2||value.steps.length>6)throw new Error('计划结构未通过校验。')
    detailedGoal=value.goal
    const validated=value.steps.map((item,index)=>{if(!item||typeof item!=='object')throw new Error('计划步骤结构无效。');const step=item as Record<string,unknown>;if(typeof step.title!=='string'||step.title.length>120||!['project_context.get','canvas.list','asset.list','canvas_object.create_text','asset_specification.create'].includes(String(step.tool))||typeof step.input!=='string'||step.input.length>2000||!Array.isArray(step.dependsOn)||step.dependsOn.some(dep=>!Number.isInteger(dep)||Number(dep)<0||Number(dep)>=index)||typeof step.expectedOutput!=='string'||step.expectedOutput.length>200||typeof step.completionCriteria!=='string'||step.completionCriteria.length>200)throw new Error('计划步骤字段无效。');let input:unknown;try{input=JSON.parse(step.input)}catch{throw new Error('Tool 输入不是有效 JSON。')}if(!validateToolInput(step.tool as import('../../infrastructure/repository/agent-runtime-repository.ts').PlannedTool,input))throw new Error('Tool 输入未通过 Registry Schema。');return {id:`llm-step-${index+1}`,title:step.title,tool:step.tool as import('../../infrastructure/repository/agent-runtime-repository.ts').PlannedTool,input,dependsOn:step.dependsOn as number[],expectedOutput:step.expectedOutput,completionCriteria:step.completionCriteria}})
    detailedSteps=validated
    modelInvocation={...pending.value,status:'succeeded',completedAt:nowIso(deps),requestId:result.requestId,provider:'tokenbox',model:result.usage.modelId,usage:result.usage,input:{intent:record.value.task.intent},output:{goal:value.goal,steps:validated}}
    proposal={steps:validated,workflowRequired:!!c.workflowSelection}
   }else proposal=adapter.createPlan({intent:record.value.task.intent,context,allowWorkflow:!!c.workflowSelection})
  } catch (cause) {
   const message=cause instanceof Error?cause.message:'模型规划失败',uncertain=/timeout|timed out|abort/i.test(message)
   if(modelInvocation){const failed={...modelInvocation,status:uncertain?'outcome_unknown' as const:'failed' as const,completedAt:nowIso(deps),error:message};await persistInvocation(failed)}
   if(record.value.plan.status!=='cancelled')await taskService.cancelPlan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:planning-failed`,expectedRevision:record.value.plan.revision,taskId:c.taskId})
   return fail(contractError('DEPENDENCY_INVALID',cause instanceof Error?cause.message:'Agent 规划失败。',false))
  }
  if(modelInvocation){const persisted=await persistInvocation(modelInvocation);if(!persisted.ok)return persisted}
 const steps=proposal.steps.map(item=>({id:item.id,title:item.title}))
  const updated=await taskService.updatePlan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:c.idempotencyKey,expectedRevision:record.value.plan.revision,taskId:c.taskId,steps,workflowSelection:c.workflowSelection??null});if(!updated.ok)return updated
  if(!detailedSteps.length)detailedSteps=steps.map(item=>({id:item.id,title:item.title,tool:'project_context.get',input:{},dependsOn:[],expectedOutput:'项目上下文',completionCriteria:'成功读取项目上下文'}))
  detailedSteps=detailedSteps.map((step,index)=>({...step,id:updated.value.steps[index]?.id??step.id}))
  const detailId=await runProject(deps,c.projectId,async runtime=>allocateId(runtime,projectScope(c.projectId),'agent_plan_detail','AgentRuntime',`${c.taskId}:plan:${updated.value.revision}`,await hashPayload({taskId:c.taskId,revision:updated.value.revision,goal:detailedGoal,steps:detailedSteps})));if(!detailId.ok)return detailId
  const saved=await persistPlanDetail({id:detailId.value,planKey:`${c.taskId}:${updated.value.revision}`,projectId:c.projectId,taskId:c.taskId,planRevision:updated.value.revision,schemaVersion:1,runtimeMode:c.runtimeMode??'mock',goal:detailedGoal,steps:detailedSteps,createdAt:nowIso(deps)})
  if(!saved.ok){await taskService.cancelPlan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:extension-persistence-failed`,expectedRevision:updated.value.revision,taskId:c.taskId});return saved}
  return saved.ok?updated:saved
 }
 const startConfirmed=(c:{projectId:string;actorId:string;idempotencyKey:string;taskId:string;confirmedPlanRevision:number;assetVersionIds:string[];budget:Json}):AsyncResult<TaskRun>=>{
  const [context,task]=[captureContext({projectId:c.projectId,assetVersionIds:c.assetVersionIds}),taskService.get({projectId:c.projectId,taskId:c.taskId})]
  return Promise.all([context,task]).then(([snapshot,record])=>{
   if(!snapshot.ok)return snapshot
   if(!record.ok)return record
   const canvasSource=record.value.task.creationContextSnapshot.canvasSource
   return taskService.startRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:c.idempotencyKey,taskId:c.taskId,confirmedPlanRevision:c.confirmedPlanRevision,context:canvasSource?{...snapshot.value,canvasSource}:snapshot.value,budget:c.budget})
  })
 }
 const submitIntent=async(c:{projectId:string;actorId:string;idempotencyKey:string;intent:string;initiator:Task['initiator'];source:ArtifactSource;assetVersionIds:string[];workflowSelection?:{definitionId:string;revision:number}|null;runtimeMode?:'mock'|'tokenbox'}):AsyncResult<{task:Task;plan:import('../../infrastructure/repository/domain.ts').AgentPlan}>=>{
  const created=await createTask(c);if(!created.ok)return created
  return plan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:plan`,taskId:created.value.task.id,workflowSelection:c.workflowSelection,runtimeMode:c.runtimeMode})
    .then(result=>result.ok?{ok:true,value:{task:created.value.task,plan:result.value}}:result)
 }
 const executePlan=async(c:{projectId:string;actorId:string;idempotencyKey:string;taskId:string;budget:Json;targetAssetId?:string|null;workflow?:boolean;createCanvasResult?:boolean}):AsyncResult<{task:Task;run:TaskRun;assetId:string|null;material:MaterialRef|null}>=>{
  const taskResult=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!taskResult.ok)return taskResult
  let plan=taskResult.value.plan
  const latestRun=taskResult.value.runs.at(-1)
  const interruptedDetail=latestRun?await runProject(deps,c.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.getRunDetail({projectId:c.projectId,taskRunId:latestRun.id}))):null
  if(interruptedDetail&&!interruptedDetail.ok)return interruptedDetail
  const planRevision=plan.status==='confirmed'?Math.max(1,plan.revision-1):plan.revision
  const detailResult=interruptedDetail?.value?.planDetail?{ok:true as const,value:interruptedDetail.value.planDetail}:await runProject(deps,c.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.getPlanDetail({projectId:c.projectId,taskId:c.taskId,planRevision})));if(!detailResult.ok)return detailResult
  const planDetail=detailResult.value
  // New plans always persist an explicit runtime mode. Permit missing details only
  // for an already-existing run created before the additive v5 stores existed.
  if(!planDetail&&!latestRun)return fail(contractError('DEPENDENCY_INVALID','Agent 计划详情缺失，已阻止启动执行。',false))
  const runtimeMode=planDetail?.runtimeMode??'mock'
  if(plan.status==='draft'||plan.status==='awaiting_confirmation'){
   const confirmed=await taskService.confirmPlan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:confirm`,expectedRevision:plan.revision,taskId:c.taskId});if(!confirmed.ok)return confirmed;plan=confirmed.value
  }
  const context=await captureContext({projectId:c.projectId,assetVersionIds:taskResult.value.task.creationContextSnapshot.assets.map(x=>x.version.id)});if(!context.ok)return context
  if(taskResult.value.task.creationContextSnapshot.canvasSource)context.value.canvasSource=taskResult.value.task.creationContextSnapshot.canvasSource
  const reusable=latestRun?.status==='running'&&latestRun.planSnapshot.revision===plan.revision?latestRun:null
  const runResult=reusable?{ok:true as const,value:reusable}:await taskService.startRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:run`,taskId:c.taskId,confirmedPlanRevision:plan.revision,context:context.value,budget:c.budget});if(!runResult.ok)return runResult
  if(planDetail){const stored=await persistRunDetail({taskRunId:runResult.value.id,projectId:c.projectId,taskId:c.taskId,runtimeMode,schemaVersion:1,planDetail,createdAt:nowIso(deps)});if(!stored.ok){if(runtimeMode==='tokenbox')await taskService.finishRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:run-extension-failed`,runId:runResult.value.id,outcome:'failed',error:'Agent Run 扩展记录无法持久化。'});return stored}}
  const task=taskResult.value.task,workflowSelection=plan.workflowSelection,shouldWorkflow=c.workflow??!!workflowSelection
  if(shouldWorkflow){
   if(!workflow||!workflowSelection)return fail(contractError('DEPENDENCY_INVALID','计划未选择可用的 Workflow Definition。',false))
   if(!runResult.value.workflowExecutionIds.length){const started=await workflow.start({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:workflow`,runId:runResult.value.id,definitionId:workflowSelection.id,revision:workflowSelection.revision});if(!started.ok)return started}
   const linkedRun=await taskService.getRun({projectId:c.projectId,runId:runResult.value.id});if(!linkedRun.ok)return linkedRun
   if(linkedRun.value.workflowExecutionIds[0]){const flow=await workflow.getExecution({projectId:c.projectId,executionId:linkedRun.value.workflowExecutionIds[0]});if(!flow.ok)return flow;if(flow.value.status==='awaiting_review'||flow.value.status==='paused')return fail(contractError('APPROVAL_REQUIRED','Workflow 当前暂停；请先在 Workflow/Review 完成审核或恢复。',false));if(flow.value.status==='needs_revision')return fail(contractError('APPROVAL_REQUIRED','Workflow 需要修改；请先在 Workflow 中重新生成节点。',false));if(flow.value.status==='failed'||flow.value.status==='cancelled')return fail(contractError('INVALID_TRANSITION','Workflow 已终止，不能继续 Agent 执行。',false))}
  }
  if(runtimeMode==='tokenbox'&&planDetail){
   if(!project||!canvas)return fail(contractError('DEPENDENCY_INVALID','Project/Canvas Tool 未注册。',false))
   const registry=createToolRegistry({project,canvas,asset:assetService}),current=await taskService.getRun({projectId:c.projectId,runId:runResult.value.id});if(!current.ok)return current
   let run=current.value;const completedSteps=new Set<number>(),outputs:Array<{stepIndex:number;tool:string;result:unknown}>=[]
   const priorCalls=await getInvocations({projectId:c.projectId,taskRunId:run.id});if(!priorCalls.ok)return priorCalls
   for(let index=0;index<planDetail.steps.length;index++)if(run.steps[index]?.status==='succeeded'){completedSteps.add(index);const saved=priorCalls.value.find(item=>item.kind==='tool'&&item.name===planDetail.steps[index].tool&&(item.input as {stepIndex?:number})?.stepIndex===index&&item.status==='succeeded');if(!saved)return fail(contractError('CORRUPT_DATA','已完成的 TaskStep 缺少成功 Tool Invocation。',false));outputs.push({stepIndex:index,tool:saved.name,result:saved.output})}
   let nextIndex=completedSteps.size===0?planDetail.steps.findIndex((step,index)=>!completedSteps.has(index)&&step.dependsOn.length===0):-1
   for(let ordinal=completedSteps.size;ordinal<planDetail.steps.length;ordinal++){
    const before=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!before.ok)return before;run=before.value;if(run.status!=='running')return fail(contractError('INVALID_TRANSITION','TaskRun 已暂停、等待审核或取消，Agent 已停止推进。',false))
    const ready=planDetail.steps.map((step,index)=>({step,index})).filter(({step,index})=>!completedSteps.has(index)&&step.dependsOn.every(dependency=>completedSteps.has(dependency)))
    if(!ready.length)return fail(contractError('DEPENDENCY_INVALID','Agent 计划没有满足依赖关系的下一步。',false))
    let selectedInput:unknown=null
    if(completedSteps.size>0){
     const decisionKey=`${run.id}:next:${[...completedSteps].sort((a,b)=>a-b).join(',')}`,input={decisionKey,completedSteps:[...completedSteps],results:outputs,candidates:ready.map(({step,index})=>({index,title:step.title,tool:step.tool,input:step.input,expectedOutput:step.expectedOutput,completionCriteria:step.completionCriteria}))}
     const old=priorCalls.value.find(item=>item.kind==='model'&&item.name==='agent.next_step'&&(item.input as {decisionKey?:string})?.decisionKey===decisionKey)
     if(old?.status==='succeeded'){const output=old.output as {nextStepIndex?:number;input?:unknown},chosen=output?.nextStepIndex;if(!ready.some(item=>item.index===chosen))return fail(contractError('CORRUPT_DATA','已保存的 Agent 下一步决策不再满足依赖。',false));nextIndex=chosen!;try{selectedInput=typeof output.input==='string'?JSON.parse(output.input):output.input}catch{return fail(contractError('CORRUPT_DATA','已保存的 Tool 参数不是有效 JSON。',false))}}
     else if(old&&old.status!=='failed')return fail(contractError('RECOVERY_REQUIRED','Agent 下一步模型调用状态未确认；为避免重复计费，未自动重试。',false,{recoveryId:old.id}))
     else{
      // A known validation failure may be retried only by an explicit user resume.
      // Keep each paid provider attempt distinct; unknown outcomes remain fail-closed above.
      const attempt=priorCalls.value.filter(item=>item.kind==='model'&&item.name==='agent.next_step'&&(item.input as {decisionKey?:string})?.decisionKey===decisionKey).length
      const attemptKey=`${decisionKey}:attempt:${attempt+1}`
      const allocated=await runProject(deps,c.projectId,async runtime=>allocateId(runtime,projectScope(c.projectId),'agent_invocation','AgentRuntime',attemptKey,await hashPayload({...input,attempt:attempt+1})));if(!allocated.ok)return allocated
      const pending=await persistInvocation({id:allocated.value,projectId:c.projectId,taskId:c.taskId,taskRunId:run.id,kind:'model',name:'agent.next_step',status:'pending',startedAt:nowIso(deps),completedAt:null,provider:'tokenbox',model:'gpt-6.1-sol',input:{...input,attempt:attempt+1}});if(!pending.ok)return pending
      try{
       const nullable=(type:string)=>({anyOf:[{type},{type:'null'}]}),fields={documentId:nullable('string'),text:nullable('string'),x:nullable('number'),y:nullable('number'),width:nullable('number'),height:nullable('number'),name:nullable('string'),usage:nullable('string'),visualStyle:nullable('string'),engine:nullable('string'),constraints:{anyOf:[{type:'array',items:{type:'string'}},{type:'null'}]}}
       const keys=Object.keys(fields),schema={type:'object',additionalProperties:false,properties:{nextStepIndex:{type:'integer',enum:ready.map(item=>item.index)},input:{type:'object',additionalProperties:false,properties:fields,required:keys},reason:{type:'string',maxLength:240}},required:['nextStepIndex','input','reason']}
       const response=await provider.structured({projectId:c.projectId,taskId:c.taskId,prompt:'读取已完成工具的真实结果，选择一个依赖已满足的候选步骤。input 必须是对象；使用目标工具需要的字段，其余字段全部设为 null。只允许候选中的工具；不得虚构项目、文档或资产 ID，引用 ID 必须来自已完成结果或候选输入。查询工具的 input 字段全部设为 null。',context:JSON.stringify({goal:planDetail.goal,intent:task.intent,...input}).slice(0,6000),schema})
       const value=response.result as {nextStepIndex?:unknown;input?:unknown;reason?:unknown};if(typeof value?.nextStepIndex!=='number'||!value.input||typeof value.input!=='object'||Array.isArray(value.input)||typeof value.reason!=='string'||!ready.some(item=>item.index===value.nextStepIndex))throw new Error('模型下一步不在依赖就绪候选中。');const selectedTool=planDetail.steps[value.nextStepIndex].tool,allowedFields=selectedTool==='canvas_object.create_text'?['documentId','text','x','y','width','height']:selectedTool==='asset_specification.create'?['name','usage','visualStyle','engine','constraints']:[],parameters:Record<string,unknown>={};for(const [key,fieldValue]of Object.entries(value.input as Record<string,unknown>)){if(allowedFields.includes(key)){if(fieldValue!==null)parameters[key]=fieldValue}else if(fieldValue!==null)throw new Error('模型下一步包含目标 Tool 不支持的参数。')}if(!validateToolInput(selectedTool,parameters))throw new Error('模型下一步 Tool 参数未通过 Registry Schema。')
       const saved=await persistInvocation({...pending.value,status:'succeeded',completedAt:nowIso(deps),requestId:response.requestId,model:response.usage.modelId,usage:response.usage,output:{...value,input:parameters}});if(!saved.ok)return saved;nextIndex=value.nextStepIndex
       selectedInput=parameters
      }catch(cause){const message=cause instanceof Error?cause.message:'Agent 下一步决策失败',uncertain=/timeout|timed out|abort/i.test(message);await persistInvocation({...pending.value,status:uncertain?'outcome_unknown':'failed',completedAt:nowIso(deps),error:message});return fail(contractError('DEPENDENCY_INVALID',message,false,{recoveryId:pending.value.id}))}
     }
    }
    if(nextIndex<0)nextIndex=ready[0].index
    const planned=planDetail.steps[nextIndex],parameters=selectedInput??planned?.input,step=run.steps[nextIndex];if(!planned||!step)return fail(contractError('DEPENDENCY_INVALID','Agent 计划步骤与 TaskRun 不匹配。',false));if(!validateToolInput(planned.tool,parameters))return fail(contractError('VALIDATION_ERROR','Tool 参数未通过 Registry Schema。',false))
    const existing=priorCalls.value.find(item=>item.kind==='tool'&&item.name===planned.tool&&(item.input as {stepIndex?:number})?.stepIndex===nextIndex)
    let toolResult:unknown
    if(existing?.status==='succeeded')toolResult=existing.output
    else if(existing)return fail(contractError('RECOVERY_REQUIRED','Tool 调用状态未确认；检查正式数据后再继续。',false,{recoveryId:existing.id}))
    else{
     if(step.status==='pending'){const started=await taskService.recordStep({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:step:${nextIndex}:begin`,runId:run.id,stepId:step.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null,log:`开始 Tool：${planned.tool}`});if(!started.ok)return started;run=started.value}
     const toolInput={stepIndex:nextIndex,parameters},allocated=await runProject(deps,c.projectId,async runtime=>allocateId(runtime,projectScope(c.projectId),'agent_invocation','AgentRuntime',`${run.id}:tool:${nextIndex}`,await hashPayload({runId:run.id,tool:planned.tool,input:toolInput})));if(!allocated.ok)return allocated
     const pending=await persistInvocation({id:allocated.value,projectId:c.projectId,taskId:c.taskId,taskRunId:run.id,kind:'tool',name:planned.tool,status:'pending',startedAt:nowIso(deps),completedAt:null,input:toolInput});if(!pending.ok)return pending
     const called=await registry.execute(planned.tool,parameters,{projectId:c.projectId,taskId:c.taskId,taskRunId:run.id,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:tool:${run.id}:${nextIndex}`})
     if(!called.ok){await persistInvocation({...pending.value,status:'failed',completedAt:nowIso(deps),error:called.error.message});const failed=await taskService.finishRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:finish-failed`,runId:run.id,outcome:'failed',error:called.error.message});if(!failed.ok)return failed;return called}
     toolResult=called.value;const savedInvocation=await persistInvocation({...pending.value,status:'succeeded',completedAt:nowIso(deps),output:toolResult});if(!savedInvocation.ok)return savedInvocation
    }
    const output=toolResult&&typeof toolResult==='object'?toolResult as Record<string,unknown>:null,outputRefs:TaskRun['artifactRefs']=[]
    if(output?.kind==='canvas_object'&&typeof output.id==='string')outputRefs.push({kind:'canvas_object',id:output.id})
    if(output?.kind==='asset_specification'&&typeof output.versionId==='string')outputRefs.push({kind:'asset_version',id:output.versionId})
    const latest=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!latest.ok)return latest
    if(latest.value.steps[nextIndex]?.status!=='succeeded'){const completed=await taskService.recordStep({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:step:${nextIndex}:complete`,runId:run.id,stepId:step.id,expectedStatus:latest.value.steps[nextIndex].status,status:'succeeded',outputRefs,error:null,log:`Tool 完成：${planned.tool}`});if(!completed.ok)return completed;run=completed.value}else run=latest.value
    completedSteps.add(nextIndex);outputs.push({stepIndex:nextIndex,tool:planned.tool,result:toolResult});nextIndex=-1
   }
   if(shouldWorkflow&&workflow){const flowId=run.workflowExecutionIds[0];let flow=await workflow.getExecution({projectId:c.projectId,executionId:flowId});if(!flow.ok)return flow;while(flow.value.status==='running'){const node=flow.value.nodeRuns.find(item=>item.status==='pending');if(!node)break;const type=flow.value.definitionSnapshot.nodes.find(item=>item.id===node.nodeId)?.type;if(isReviewNode(type)){if(!review)return fail(contractError('DEPENDENCY_INVALID','Workflow Review 节点缺少已注册的审核服务。',false));let changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:review-node:${node.id}:begin`,executionId:flowId,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});if(!changed.ok)return changed;changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:review-node:${node.id}:await`,executionId:flowId,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});if(!changed.ok)return changed;const opened=await review.open({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`agent-review:${run.id}:${node.id}`,runId:run.id,workflowExecutionId:flowId,nodeRunId:node.id,targetAssetId:null,targetVersionId:null});if(!opened.ok)return opened;const waitingRun=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!waitingRun.ok)return waitingRun;const waitingTask=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!waitingTask.ok)return waitingTask;return{ok:true,value:{task:waitingTask.value.task,run:waitingRun.value,assetId:null,material:null}}}let advanced=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${node.id}:begin`,executionId:flowId,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});if(!advanced.ok)return advanced;advanced=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${node.id}:complete`,executionId:flowId,nodeRunId:node.id,expectedStatus:'running',status:'succeeded',outputRefs:[],error:null});if(!advanced.ok)return advanced;flow=await workflow.getExecution({projectId:c.projectId,executionId:flowId});if(!flow.ok)return flow}}
   const latestRunResult=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!latestRunResult.ok)return latestRunResult
   const finished=latestRunResult.value.status==='succeeded'?{ok:true as const,value:latestRunResult.value}:await taskService.finishRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:finish`,runId:run.id,outcome:'succeeded',error:null});if(!finished.ok)return finished
   const finalTask=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!finalTask.ok)return finalTask
   return {ok:true,value:{task:finalTask.value.task,run:finished.value,assetId:null,material:null}}
  }
  let mock:Awaited<ReturnType<MockAdapter['execute']>>
  try{mock=await adapter.execute({intent:task.intent,stepTitles:plan.steps.map(x=>x.title),context:context.value,workflow:shouldWorkflow})}
  catch{const failed=await taskService.finishRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:finish-failed`,runId:runResult.value.id,outcome:'failed',error:'Agent Mock 执行失败。'});if(!failed.ok)return failed;return fail(contractError('DEPENDENCY_INVALID','Agent Mock 执行失败，原画布内容已保留。',false))}
  const mediaType=mock.mediaType||mock.bytes.type||'application/octet-stream',saved=await assetService.saveMaterial({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:material`,bytes:mock.bytes,fileName:null,mediaType,mock:true});if(!saved.ok)return saved
  const actual:ActualMetadata=saved.value.metadata.actual,source:ArtifactSource={...task.source,taskId:task.id,taskRunId:runResult.value.id}
  let outputOperationId:string|null=null
  if(canvas&&task.source.kind==='canvas'&&task.source.canvasDocumentId&&task.source.canvasObjectId){
   const prepared=await canvas.prepareAgentOutput({projectId:c.projectId,documentId:task.source.canvasDocumentId,objectId:task.source.canvasObjectId,taskId:task.id,runId:runResult.value.id,assetOperationName:c.targetAssetId?'append_version':'create',assetIdempotencyKey:`${c.idempotencyKey}:${c.targetAssetId?'asset-version':'asset'}`,createResult:c.createCanvasResult===true,actorId:c.actorId,idempotencyKey:`agent-output:${runResult.value.id}`})
   if(!prepared.ok)return prepared
   outputOperationId=prepared.value.operationId
  }
  let assetId:string,assetVersionId:string
  if(c.targetAssetId){
   const asset=await assetService.get({projectId:c.projectId,assetId:c.targetAssetId});if(!asset.ok)return asset
   const appended=await assetService.appendVersion({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:asset-version`,expectedRevision:asset.value.asset.revision,assetId:c.targetAssetId,parentVersionId:asset.value.asset.currentVersionId,material:saved.value.ref,actual,source,changeNote:'Agent Mock 输出'});if(!appended.ok)return appended;assetId=appended.value.asset.id;assetVersionId=appended.value.version.id
  }else{
   const created=await assetService.create({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:asset`,name:task.intent.slice(0,72)||'Agent 输出',type:'generated',spec:{usage:'Agent 生成产物',visualStyle:context.value.project.name,target:{width:null,height:null,format:null,engine:context.value.gameSpecification?.engine??null},constraints:[],referenceAssetIds:[]},material:saved.value.ref,actual,source,independent:source.kind==='canvas'?false:true,existingAssetId:null});if(!created.ok)return created;assetId=created.value.asset.id;assetVersionId=created.value.version.id
  }
  const current=await taskService.getRun({projectId:c.projectId,runId:runResult.value.id});if(!current.ok)return current
  let run=current.value
  const pauseForReview=async(node:import('../../infrastructure/repository/domain.ts').WorkflowNodeRun)=>{
   if(!workflow||!review)return fail(contractError('DEPENDENCY_INVALID','Workflow Review 节点缺少已注册的审核服务。',false))
   const flowId=node.executionId
   let changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:review-node:${node.id}:begin`,executionId:flowId,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});if(!changed.ok)return changed
   changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:review-node:${node.id}:await`,executionId:flowId,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});if(!changed.ok)return changed
   const opened=await review.open({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`agent-review:${run.id}:${node.id}`,runId:run.id,workflowExecutionId:flowId,nodeRunId:node.id,targetAssetId:null,targetVersionId:null});if(!opened.ok)return opened
   const waitingRun=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!waitingRun.ok)return waitingRun
   const waitingTask=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!waitingTask.ok)return waitingTask
   return{ok:true as const,value:{task:waitingTask.value.task,run:waitingRun.value,assetId,material:saved.value.ref}}
  }
  for(let stepIndex=0;stepIndex<run.steps.length;stepIndex++){
   const latestStepRun=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!latestStepRun.ok)return latestStepRun;run=latestStepRun.value
   const step=run.steps[stepIndex];if(!step)continue
   if(step.status==='succeeded')continue
   let workflowNode:import('../../infrastructure/repository/domain.ts').WorkflowNodeRun|null=null
   if(shouldWorkflow&&workflow){const flowId=run.workflowExecutionIds[0],flow=await workflow.getExecution({projectId:c.projectId,executionId:flowId});if(!flow.ok)return flow;workflowNode=flow.value.nodeRuns.find(item=>item.status==='pending')??null;if(workflowNode){const nodeType=flow.value.definitionSnapshot.nodes.find(item=>item.id===workflowNode!.nodeId)?.type;if(isReviewNode(nodeType))return pauseForReview(workflowNode);const changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${workflowNode.id}:begin`,executionId:flowId,nodeRunId:workflowNode.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});if(!changed.ok)return changed;workflowNode={...workflowNode,status:'running'}}}
   if(step.status==='pending'){const started=await taskService.recordStep({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:step:${step.id}:begin`,runId:run.id,stepId:step.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null,log:`开始：${step.title}`});if(!started.ok)return started;run=started.value}
   const liveStep=run.steps.find(item=>item.id===step.id);if(!liveStep)continue
   if(liveStep.status!=='succeeded'){const completed=await taskService.recordStep({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:step:${step.id}:complete`,runId:run.id,stepId:step.id,expectedStatus:liveStep.status,status:'succeeded',outputRefs:assetVersionId?[{kind:'asset_version',id:assetVersionId}]:[],error:null,log:`完成：${step.title}`});if(!completed.ok)return completed;run=completed.value}
   if(workflowNode&&workflow){const completed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${workflowNode.id}:complete`,executionId:workflowNode.executionId,nodeRunId:workflowNode.id,expectedStatus:'running',status:'succeeded',outputRefs:assetVersionId?[assetVersionId]:[],error:null});if(!completed.ok)return completed;const synced=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!synced.ok)return synced;run=synced.value}
  }
  if(shouldWorkflow&&workflow){const flowId=run.workflowExecutionIds[0];let flow=await workflow.getExecution({projectId:c.projectId,executionId:flowId});if(!flow.ok)return flow;while(flow.value.status==='running'){const node=flow.value.nodeRuns.find(item=>item.status==='pending');if(!node)break;const type=flow.value.definitionSnapshot.nodes.find(item=>item.id===node.nodeId)?.type;if(isReviewNode(type))return pauseForReview(node);let advanced=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${node.id}:begin`,executionId:flowId,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});if(!advanced.ok)return advanced;advanced=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${node.id}:complete`,executionId:flowId,nodeRunId:node.id,expectedStatus:'running',status:'succeeded',outputRefs:assetVersionId?[assetVersionId]:[],error:null});if(!advanced.ok)return advanced;flow=await workflow.getExecution({projectId:c.projectId,executionId:flowId});if(!flow.ok)return flow}}
  const currentRun=await taskService.getRun({projectId:c.projectId,runId:run.id});if(!currentRun.ok)return currentRun
  const finished=currentRun.value.status==='succeeded'?{ok:true as const,value:currentRun.value}:await taskService.finishRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:finish`,runId:run.id,outcome:'succeeded',error:null});if(!finished.ok)return finished
  if(outputOperationId&&canvas){const linked=await canvas.recoverAgentOutput({projectId:c.projectId,operationId:outputOperationId});if(!linked.ok)return linked}
  const finalTask=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!finalTask.ok)return finalTask
  return {ok:true,value:{task:finalTask.value.task,run:finished.value,assetId,material:saved.value.ref}}
 }
 const getRunDetail=(q:{projectId:string;taskRunId:string})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.getRunDetail(q)))
 const getPlanDetail=(q:{projectId:string;taskId:string;planRevision:number})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.getPlanDetail(q)))
 const getInvocations=(q:{projectId:string;taskRunId:string})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.getInvocations(q)))
 const getTaskInvocations=(q:{projectId:string;taskId:string})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.getTaskInvocations(q)))
 const recoverRecord=(q:{recordType:'invocation'|'plan_detail'|'run_detail';record:unknown})=>{if(!q.record||typeof q.record!=='object')return Promise.resolve(fail(contractError('CORRUPT_DATA','Agent 扩展记录恢复输入无效。',false)));const row=q.record as {projectId?:unknown;taskId?:unknown};if(typeof row.projectId!=='string'||typeof row.taskId!=='string')return Promise.resolve(fail(contractError('CORRUPT_DATA','Agent 扩展记录恢复缺少项目或任务关联。',false)));return q.recordType==='invocation'?persistInvocation(q.record as import('../../infrastructure/repository/agent-runtime-repository.ts').AgentInvocation):q.recordType==='plan_detail'?persistPlanDetail(q.record as import('../../infrastructure/repository/agent-runtime-repository.ts').AgentPlanDetail):persistRunDetail(q.record as import('../../infrastructure/repository/agent-runtime-repository.ts').AgentRunDetail)}
 const markPendingUnknown=(q:{projectId:string;taskRunId?:string;taskId?:string})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.agentRuntime.markPendingUnknown(q)))
 return {captureContext,createTask,plan,startConfirmed,submitIntent,executePlan,getPlanDetail,getRunDetail,getInvocations,getTaskInvocations,recoverRecord,markPendingUnknown,resumeTask:(c:Parameters<TaskService['controlRun']>[0])=>taskService.controlRun({...c,action:'resume'}),retryTask:taskService.retry,cancelTask:(c:Parameters<TaskService['controlRun']>[0])=>taskService.controlRun({...c,action:'cancel'})}
}
export type AgentService=ReturnType<typeof createAgentService>
