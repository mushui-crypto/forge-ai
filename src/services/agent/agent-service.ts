import {contractError,fail,type AsyncResult} from '../../infrastructure/result/result.ts'
import type {ArtifactSource,ExecutionContextSnapshot,Task,TaskRun} from '../../infrastructure/repository/domain.ts'
import type {Json} from '../../infrastructure/repository/contract.ts'
import type {ActualMetadata,MaterialRef} from '../../infrastructure/material/material-storage.ts'
import type {ServiceDependencies,MockAdapter} from '../shared.ts'
import {defaultMockAdapter,hashPayload,projectScope,runProject,serviceError,unwrap} from '../shared.ts'
import type {TaskService} from '../task/task-service.ts'
import type {AssetService} from '../asset/asset-service.ts'
import type {CanvasService} from '../canvas/canvas-service.ts'

type WorkflowPort={
 start(c:{projectId:string;actorId:string;idempotencyKey:string;runId:string;definitionId:string;revision:number}):AsyncResult<import('../../infrastructure/result/result.ts').Commit<import('../../infrastructure/repository/domain.ts').WorkflowExecution>>
 advanceNode(c:{projectId:string;actorId:string;idempotencyKey:string;executionId:string;nodeRunId:string;expectedStatus:import('../../infrastructure/repository/domain.ts').WorkflowNodeRun['status'];status:import('../../infrastructure/repository/domain.ts').WorkflowNodeRun['status'];outputRefs:string[];error:string|null}):AsyncResult<import('../../infrastructure/result/result.ts').Commit<import('../../infrastructure/repository/domain.ts').WorkflowExecution>>
 getExecution(q:{projectId:string;executionId:string}):AsyncResult<import('../../infrastructure/repository/domain.ts').WorkflowExecution>
}
const valid=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0
export function createAgentService(deps:ServiceDependencies,taskService:TaskService,assetService:AssetService,workflow?:WorkflowPort,adapter:MockAdapter=defaultMockAdapter,canvas?:CanvasService){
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
 const plan=async(c:{projectId:string;actorId:string;idempotencyKey:string;taskId:string;context?:ExecutionContextSnapshot;workflowSelection?:{definitionId:string;revision:number}|null}):AsyncResult<import('../../infrastructure/repository/domain.ts').AgentPlan>=>{
  const record=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!record.ok)return record
  if(record.value.plan.status==='awaiting_confirmation'&&JSON.stringify(record.value.plan.workflowSelection?.id??null)===JSON.stringify(c.workflowSelection?.definitionId??null))return {ok:true,value:record.value.plan}
  const context=c.context??record.value.task.creationContextSnapshot
  if(context.projectId!==c.projectId||context.project.id!==c.projectId)return Promise.resolve(fail(contractError('PROJECT_MISMATCH','Agent 上下文项目不匹配。',false)))
  const proposal=adapter.createPlan({intent:record.value.task.intent,context,allowWorkflow:!!c.workflowSelection}),steps=proposal.steps.map(item=>({id:item.id,title:item.title}))
  return taskService.updatePlan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:c.idempotencyKey,expectedRevision:record.value.plan.revision,taskId:c.taskId,steps,workflowSelection:c.workflowSelection??null})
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
 const submitIntent=async(c:{projectId:string;actorId:string;idempotencyKey:string;intent:string;initiator:Task['initiator'];source:ArtifactSource;assetVersionIds:string[];workflowSelection?:{definitionId:string;revision:number}|null}):AsyncResult<{task:Task;plan:import('../../infrastructure/repository/domain.ts').AgentPlan}>=>{
  const created=await createTask(c);if(!created.ok)return created
  return plan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:plan`,taskId:created.value.task.id,workflowSelection:c.workflowSelection})
    .then(result=>result.ok?{ok:true,value:{task:created.value.task,plan:result.value}}:result)
 }
 const executePlan=async(c:{projectId:string;actorId:string;idempotencyKey:string;taskId:string;budget:Json;targetAssetId?:string|null;workflow?:boolean;createCanvasResult?:boolean}):AsyncResult<{task:Task;run:TaskRun;assetId:string|null;material:MaterialRef}>=>{
  const taskResult=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!taskResult.ok)return taskResult
  let plan=taskResult.value.plan
  if(plan.status==='draft'||plan.status==='awaiting_confirmation'){
   const confirmed=await taskService.confirmPlan({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:confirm`,expectedRevision:plan.revision,taskId:c.taskId});if(!confirmed.ok)return confirmed;plan=confirmed.value
  }
  const context=await captureContext({projectId:c.projectId,assetVersionIds:taskResult.value.task.creationContextSnapshot.assets.map(x=>x.version.id)});if(!context.ok)return context
  if(taskResult.value.task.creationContextSnapshot.canvasSource)context.value.canvasSource=taskResult.value.task.creationContextSnapshot.canvasSource
  const runResult=await taskService.startRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:run`,taskId:c.taskId,confirmedPlanRevision:plan.revision,context:context.value,budget:c.budget});if(!runResult.ok)return runResult
  const task=taskResult.value.task,workflowSelection=plan.workflowSelection,shouldWorkflow=c.workflow??!!workflowSelection
  if(shouldWorkflow){
   if(!workflow||!workflowSelection)return fail(contractError('DEPENDENCY_INVALID','计划未选择可用的 Workflow Definition。',false))
   const started=await workflow.start({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:workflow`,runId:runResult.value.id,definitionId:workflowSelection.id,revision:workflowSelection.revision});if(!started.ok)return started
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
  for(const step of run.steps){
   if(step.status==='succeeded')continue
   if(shouldWorkflow&&workflow){const flowId=run.workflowExecutionIds[0];const flow=await workflow.getExecution({projectId:c.projectId,executionId:flowId});if(!flow.ok)return flow;const node=flow.value.nodeRuns.find(item=>item.status==='pending');if(node){let changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${node.id}:begin`,executionId:flowId,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});if(!changed.ok)return changed;changed=await workflow.advanceNode({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:node:${node.id}:complete`,executionId:flowId,nodeRunId:node.id,expectedStatus:'running',status:'succeeded',outputRefs:assetVersionId?[assetVersionId]:[],error:null});if(!changed.ok)return changed}}
   if(step.status==='pending'){const started=await taskService.recordStep({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:step:${step.id}:begin`,runId:run.id,stepId:step.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null,log:`开始：${step.title}`});if(!started.ok)return started;run=started.value}
   const liveStep=run.steps.find(item=>item.id===step.id);if(!liveStep)continue
   const completed=await taskService.recordStep({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:step:${step.id}:complete`,runId:run.id,stepId:step.id,expectedStatus:liveStep.status,status:'succeeded',outputRefs:assetVersionId?[{kind:'asset_version',id:assetVersionId}]:[],error:null,log:`完成：${step.title}`});if(!completed.ok)return completed;run=completed.value
  }
  const finished=await taskService.finishRun({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:finish`,runId:run.id,outcome:'succeeded',error:null});if(!finished.ok)return finished
  if(outputOperationId&&canvas){const linked=await canvas.recoverAgentOutput({projectId:c.projectId,operationId:outputOperationId});if(!linked.ok)return linked}
  const finalTask=await taskService.get({projectId:c.projectId,taskId:c.taskId});if(!finalTask.ok)return finalTask
  return {ok:true,value:{task:finalTask.value.task,run:finished.value,assetId,material:saved.value.ref}}
 }
 return {captureContext,createTask,plan,startConfirmed,submitIntent,executePlan,resumeTask:(c:Parameters<TaskService['controlRun']>[0])=>taskService.controlRun({...c,action:'resume'}),retryTask:taskService.retry,cancelTask:(c:Parameters<TaskService['controlRun']>[0])=>taskService.controlRun({...c,action:'cancel'})}
}
export type AgentService=ReturnType<typeof createAgentService>
