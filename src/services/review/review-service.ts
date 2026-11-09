import {contractError,fail,type AsyncResult,type Commit} from '../../infrastructure/result/result.ts'
import type {ApprovalAction,AssetVersion,ReviewOpenOperation,ReviewOperation,ReviewRecord} from '../../infrastructure/repository/domain.ts'
import type {ProjectCommandOperation} from '../../infrastructure/repository/contract.ts'
import type {ActualMetadata,MaterialRef} from '../../infrastructure/material/material-storage.ts'
import type {ServiceDependencies,ServiceRuntime} from '../shared.ts'
import {allocateId,completeRoot,findExistingRoot,hashPayload,injectFault,nowIso,operationPayload,prepareRoot,projectScope,receiptFor,runProject,serviceError,unwrap} from '../shared.ts'
import type {AssetService} from '../asset/asset-service.ts'
import type {TaskService} from '../task/task-service.ts'
import type {WorkflowService} from '../workflow/workflow-service.ts'

type WorkflowPort=Pick<WorkflowService,'getExecution'|'prepareReviewTransition'|'resolveReview'>
type Decision='approve'|'request_changes'|'reject'
type Output={material:MaterialRef;actual:ActualMetadata;changeNote:string}
type ReviewCommit=Commit<{review:ReviewRecord;action:ApprovalAction;outputVersion:AssetVersion|null}>
const valid=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0
function committed<T>(op:ProjectCommandOperation):T|null{if(op.state==='completed')return op.resultSnapshot as unknown as T;if(op.state==='aborted')throw serviceError('INVALID_TRANSITION','审核操作已终止。',false,{recoveryId:op.id});return null}
const receipt=(op:ProjectCommandOperation,value:unknown,at:string)=>receiptFor(op,value,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>
async function markRoot(runtime:ServiceRuntime,op:ProjectCommandOperation){const current=unwrap(await runtime.repos.journal.get({scope:op.commandScope,operationId:op.id}));if(current.state==='prepared')unwrap(await runtime.repos.journal.advance({scope:current.commandScope,operationId:current.id,expectedState:'prepared',next:{...current,state:'domain_committed',domainReceiptOperationId:current.id}}))}
async function saveReviewStep(runtime:ServiceRuntime,root:ProjectCommandOperation,step:string,records:(ReviewRecord|ApprovalAction|ReviewOpenOperation|ReviewOperation)[],result:unknown):Promise<void>{
 const current=unwrap(await runtime.repos.review.get({projectId:root.targetProjectId,id:records.find((x):x is ReviewRecord=>'status'in x&&'taskRunId'in x)?.id??root.targets.find(t=>t.repository==='review')!.aggregateId})),revision=unwrap(await runtime.repos.review.getRevision({projectId:root.targetProjectId,aggregateId:current.review.id})),input={rootOperationId:root.id,step,result},child=(await prepareRoot(runtime,{scope:projectScope(root.targetProjectId),targetProjectId:root.targetProjectId,service:'ReviewService',operationName:`${root.operationName}.${step}`,actorId:root.actorId,idempotencyKey:`${root.id}:${step}`,semanticInput:input,storedInput:{kind:'review.step',...input},targets:[{repository:'review',aggregateId:current.review.id}]})).operation
 const saved=await runtime.repos.review.commit({projectId:root.targetProjectId,aggregateId:current.review.id,expectedRevision:revision,receipt:receipt(child,result,nowIso(runtime.deps)),records});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:root.id});const childCurrent=unwrap(await runtime.repos.journal.get({scope:child.commandScope,operationId:child.id}));if(childCurrent.state==='prepared')unwrap(await runtime.repos.journal.advance({scope:childCurrent.commandScope,operationId:childCurrent.id,expectedState:'prepared',next:{...childCurrent,state:'domain_committed',domainReceiptOperationId:childCurrent.id}}));await completeRoot(runtime,child,{revision:saved.value})
}

export function createReviewService(deps:ServiceDependencies,assets:AssetService,tasks:TaskService,workflow?:WorkflowPort){
 const get=(q:{projectId:string;reviewId:string}):AsyncResult<{review:ReviewRecord;actions:ApprovalAction[]}> => runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.review.get({projectId:q.projectId,id:q.reviewId})))
 const list=(q:{projectId:string;cursor?:string})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.review.list(q)))
 const open=(c:{projectId:string;actorId:string;idempotencyKey:string;runId:string;workflowExecutionId:string|null;nodeRunId:string|null;targetAssetId:string|null;targetVersionId:string|null}):AsyncResult<ReviewRecord>=>{
  if(!valid(c.projectId)||!valid(c.actorId)||!valid(c.idempotencyKey)||!valid(c.runId)||!(c.workflowExecutionId===null||valid(c.workflowExecutionId))||!(c.nodeRunId===null||valid(c.nodeRunId))||!(c.targetAssetId===null||valid(c.targetAssetId))||!(c.targetVersionId===null||valid(c.targetVersionId))||(c.workflowExecutionId===null&&c.nodeRunId!==null)||(c.targetAssetId===null)!==(c.targetVersionId===null))return Promise.resolve(fail(contractError('VALIDATION_ERROR','审核关联参数无效。',false)))
  return runProject(deps,c.projectId,async runtime=>{
   const semantic={runId:c.runId,workflowExecutionId:c.workflowExecutionId,nodeRunId:c.nodeRunId,targetAssetId:c.targetAssetId,targetVersionId:c.targetVersionId},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'ReviewService',operationName:'open',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(runtime,args);if(prior){const openResult=await runtime.repos.review.getOperation({projectId:c.projectId,operationId:prior.operation.id});if(openResult.ok&&'workflowTransitionOperationId'in openResult.value&&!('decision'in openResult.value)){const savedReview=unwrap(await runtime.repos.review.get({projectId:c.projectId,id:openResult.value.reviewId}));return{review:savedReview.review,rootId:prior.operation.id,openOp:openResult.value} as unknown as ReviewRecord}const value=committed<ReviewRecord>(prior.operation);if(value)throw serviceError('RECOVERY_REQUIRED','审核创建结果缺少权威 ReviewOpenOperation。',false,{recoveryId:prior.operation.id})}
   const run=unwrap(await runtime.repos.task.getRun({projectId:c.projectId,runId:c.runId}));if(run.status!=='running'&&run.status!=='awaiting_approval')throw serviceError('INVALID_TRANSITION','只有活动 TaskRun 可以进入审核。')
   if(c.workflowExecutionId){const flow=unwrap(await runtime.repos.workflow.getExecution({projectId:c.projectId,id:c.workflowExecutionId}));if(flow.taskRunId!==run.id||flow.status!=='awaiting_review'||(c.nodeRunId&&!flow.nodeRuns.some(node=>node.id===c.nodeRunId&&node.status==='awaiting_review')))throw serviceError('INVALID_TRANSITION','Workflow 节点尚未进入审核状态。')}
   if(c.targetAssetId){const selected=run.contextSnapshot.assets.find(item=>item.asset.id===c.targetAssetId&&item.version.id===c.targetVersionId);if(!selected)throw serviceError('DEPENDENCY_INVALID','审核目标 Asset/Version 不在 TaskRun 执行快照中。')}
   const at=nowIso(deps),reviewId=await allocateId(runtime,projectScope(c.projectId),'review',c.actorId,`ReviewService:open:${c.idempotencyKey}:review`,await hashPayload(semantic)),review:ReviewRecord={id:reviewId,projectId:c.projectId,taskRunId:c.runId,workflowExecutionId:c.workflowExecutionId,nodeRunId:c.nodeRunId,targetAssetId:c.targetAssetId,targetVersionId:c.targetVersionId,status:'open',createdAt:at},opArgs={...args,storedInput:{kind:'review.open',semantic,review},targets:[{repository:'review' as const,aggregateId:reviewId}]},root=(prior?.operation??(await prepareRoot(runtime,opArgs)).operation),openOp:ReviewOpenOperation={id:root.id,projectId:c.projectId,reviewId,taskRunId:c.runId,workflowExecutionId:c.workflowExecutionId,nodeRunId:c.nodeRunId,workflowTransitionOperationId:null,targetAssetId:c.targetAssetId,targetVersionId:c.targetVersionId,idempotencyKey:c.idempotencyKey,payloadHash:root.payloadHash,state:'prepared',createdAt:at}
   const saved=await runtime.repos.review.commit({projectId:c.projectId,aggregateId:reviewId,expectedRevision:null,receipt:receipt(root,{review,operation:openOp},at),records:[review,openOp]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:root.id});await markRoot(runtime,root);await injectFault(runtime,'review.after-review-create',root.id);return {review,rootId:root.id,openOp} as unknown as ReviewRecord
  }).then(async result=>{
   if(!result.ok)return result
   const payload=result.value as unknown as {review:ReviewRecord;rootId:string;openOp:ReviewOpenOperation}
   const root=await runProject(deps,c.projectId,async runtime=>unwrap(await runtime.repos.journal.get({scope:projectScope(c.projectId),operationId:payload.rootId})));if(!root.ok)return root
   const op=await runProject(deps,c.projectId,async runtime=>unwrap(await runtime.repos.review.getOperation({projectId:c.projectId,operationId:payload.rootId})));if(!op.ok)return op
   let openOp=op.value as ReviewOpenOperation
   if(openOp.state==='prepared'){openOp={...openOp,state:'review_created'};const saved=await runProject(deps,c.projectId,async runtime=>{await saveReviewStep(runtime,root.value,'review_created',[openOp],openOp);return openOp});if(!saved.ok)return saved}
   const task=await tasks.requestApproval({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${payload.rootId}:task-review`,runId:payload.review.taskRunId});if(!task.ok)return fail({...task.error,recoveryId:payload.rootId})
   if(openOp.state==='review_created'){openOp={...openOp,state:'execution_synced'};const saved=await runProject(deps,c.projectId,async runtime=>{await saveReviewStep(runtime,root.value,'execution_synced',[openOp],openOp);return openOp});if(!saved.ok)return fail({...saved.error,recoveryId:payload.rootId})}
   if(openOp.state==='execution_synced'){openOp={...openOp,state:'completed'};const saved=await runProject(deps,c.projectId,async runtime=>{await saveReviewStep(runtime,root.value,'completed',[openOp],openOp);return openOp});if(!saved.ok)return fail({...saved.error,recoveryId:payload.rootId})}
   const complete=await runProject(deps,c.projectId,async runtime=>completeRoot(runtime,root.value,payload.review));return complete
  })
 }
 const decide=(c:{projectId:string;actorId:string;idempotencyKey:string;reviewId:string;decision:Decision;comment:string;output:Output|null}):AsyncResult<ReviewCommit>=>{
  if(!valid(c.projectId)||!valid(c.actorId)||!valid(c.idempotencyKey)||!valid(c.reviewId)||!['approve','request_changes','reject'].includes(c.decision)||typeof c.comment!=='string'||!(c.output===null||c.output&&c.output.material&&c.output.actual&&typeof c.output.changeNote==='string'))return Promise.resolve(fail(contractError('VALIDATION_ERROR','审核决定参数无效。',false)))
  const prepared=runProject(deps,c.projectId,async runtime=>{
   const semantic={reviewId:c.reviewId,decision:c.decision,comment:c.comment,output:c.output},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'ReviewService',operationName:'decide',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(runtime,args);if(prior){const result=committed<ReviewCommit>(prior.operation);if(result)return{completed:result,root:prior.operation};const storedOperation=await runtime.repos.review.getOperation({projectId:c.projectId,operationId:prior.operation.id});if(storedOperation.ok&&'decision'in storedOperation.value)return{resumeRoot:prior.operation}}
   const current=unwrap(await runtime.repos.review.get({projectId:c.projectId,id:c.reviewId}));if(current.review.status==='committing'&&!prior)throw serviceError('REVISION_CONFLICT','另一项审核决定正在提交。请刷新查看结果。');if(current.review.status!=='open'&&current.review.status!=='committing')throw serviceError('INVALID_TRANSITION','审核已结束或正在处理。')
   if(c.decision!=='approve'&&c.output)throw serviceError('VALIDATION_ERROR','退回或拒绝不能创建资产输出。')
   if(current.review.targetAssetId&&!c.output&&c.decision==='approve')throw serviceError('VALIDATION_ERROR','批准目标资产时必须提供素材输出。')
   if(!current.review.targetAssetId&&c.output)throw serviceError('VALIDATION_ERROR','未指定目标资产时不能提交资产输出。')
   const run=unwrap(await runtime.repos.task.getRun({projectId:c.projectId,runId:current.review.taskRunId})),snapshot=current.review.targetAssetId?run.contextSnapshot.assets.find(item=>item.asset.id===current.review.targetAssetId&&item.version.id===current.review.targetVersionId):undefined
   if(current.review.targetAssetId&&!snapshot)throw serviceError('DEPENDENCY_INVALID','审核目标没有执行时的 Asset/Specification/Version 快照。')
   let expectedAssetRevision:number|null=null
   if(current.review.targetAssetId){const asset=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:current.review.targetAssetId}));expectedAssetRevision=asset.asset.revision}
   const transitionId=current.review.workflowExecutionId?await allocateId(runtime,projectScope(c.projectId),'operation',c.actorId,`${c.idempotencyKey}:workflow-transition`,await hashPayload({semantic,projectId:c.projectId})):null
   const targets=[{repository:'review' as const,aggregateId:c.reviewId},...(current.review.targetAssetId?[{repository:'asset' as const,aggregateId:current.review.targetAssetId}]:[]),...(c.output?[{repository:'material' as const,aggregateId:c.output.material.id}]:[]),...(current.review.workflowExecutionId?[{repository:'workflow' as const,aggregateId:current.review.workflowExecutionId}]:[])]
   const root=prior?.operation??(await prepareRoot(runtime,{...args,storedInput:{kind:'review.decide',semantic,review:current.review},targets})).operation
   const outputVersionId=null,operation:ReviewOperation={id:root.id,projectId:c.projectId,reviewId:c.reviewId,taskRunId:current.review.taskRunId,idempotencyKey:c.idempotencyKey,payloadHash:root.payloadHash,decision:c.decision,actorId:c.actorId,comment:c.comment,targetAssetId:current.review.targetAssetId,targetVersionId:current.review.targetVersionId,expectedAssetRevision,specificationSnapshot:snapshot?.specification??null,workflowTransitionOperationId:transitionId,output:c.output,outputVersionId,state:'prepared',createdAt:nowIso(deps)},review:ReviewRecord={...current.review,status:'committing'}
   if(transitionId&&current.review.workflowExecutionId&&current.review.nodeRunId&&workflow){const preparedFlow=await workflow.prepareReviewTransition({projectId:c.projectId,actorId:c.actorId,reviewOperationId:root.id,transitionOperationId:transitionId,idempotencyKey:c.idempotencyKey,executionId:current.review.workflowExecutionId,nodeRunId:current.review.nodeRunId,decision:c.decision},runtime.context);if(!preparedFlow.ok)throw serviceError(preparedFlow.error.code,preparedFlow.error.message,preparedFlow.error.retryable,{recoveryId:root.id})}
   const saved=await runtime.repos.review.commit({projectId:c.projectId,aggregateId:c.reviewId,expectedRevision:unwrap(await runtime.repos.review.getRevision({projectId:c.projectId,aggregateId:c.reviewId})),receipt:receipt(root,{review,operation},operation.createdAt),records:[review,operation]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:root.id});await injectFault(runtime,'review.after-decision-domain-commit',root.id);await markRoot(runtime,root);await injectFault(runtime,'review.after-decision-prepare',root.id);return{root,operation,review,run}
  })
  return prepared.then(async result=>{
   if(!result.ok)return result
   if(result.value.completed)return{ok:true,value:result.value.completed}
   if(result.value.resumeRoot)return executeDecision(c,result.value.resumeRoot)
   const {root}=result.value
   try{return await executeDecision(c,root)}catch(error){return fail(contractError('RECOVERY_REQUIRED',error instanceof Error?error.message:'审核决定需要恢复。',false,{recoveryId:root.id}))}
  })
 }
 async function executeDecision(c:{projectId:string;actorId:string;idempotencyKey:string;reviewId:string;decision:Decision;comment:string;output:Output|null},root:ProjectCommandOperation):Promise<import('../../infrastructure/result/result.ts').Result<ReviewCommit>>{
  const loaded=await runProject(deps,c.projectId,async runtime=>({reviewData:unwrap(await runtime.repos.review.get({projectId:c.projectId,id:c.reviewId})),operation:unwrap(await runtime.repos.review.getOperation({projectId:c.projectId,operationId:root.id})) as ReviewOperation,run:unwrap(await runtime.repos.task.getRun({projectId:c.projectId,runId:operationPayload<{review:ReviewRecord}>(root).review.taskRunId}))}));if(!loaded.ok)return loaded
  let review=loaded.value.reviewData.review,operation=loaded.value.operation,outputVersion:AssetVersion|null=null
  if(operation.decision==='approve'&&operation.output){
   const created=await assets.commitReviewOutput({projectId:c.projectId,actorId:operation.actorId,idempotencyKey:operation.idempotencyKey,operationId:operation.id});if(!created.ok)return fail({...created.error,recoveryId:root.id});outputVersion=created.value.version
   if(operation.state==='prepared'){operation={...operation,state:'asset_committed',outputVersionId:outputVersion.id};const saved=await runProject(deps,c.projectId,async runtime=>{await saveReviewStep(runtime,root,'asset_committed',[operation],operation);return operation});if(!saved.ok)return fail({...saved.error,recoveryId:root.id})}
  }else if(operation.state==='prepared'){
   // A decision without an asset output is recorded atomically with its
   // immutable ApprovalAction below; the repository requires both together.
   operation={...operation,state:'decision_recorded'}
  }
  if(operation.state==='asset_committed'||operation.state==='decision_recorded'){
   const recent=await runProject(deps,c.projectId,async runtime=>unwrap(await runtime.repos.review.get({projectId:c.projectId,id:c.reviewId})));if(!recent.ok)return recent;review=recent.value.review
   const priorAction=recent.value.actions.find(value=>value.idempotencyKey===operation.idempotencyKey)
   if(!priorAction){
    operation={...operation,state:'decision_recorded'}
    const actionId=await runProject(deps,c.projectId,async runtime=>allocateId(runtime,projectScope(c.projectId),'approval',operation.actorId,`${root.id}:approval-action`,operation.payloadHash));if(!actionId.ok)return actionId
    const action:ApprovalAction={id:actionId.value,reviewId:review.id,projectId:c.projectId,taskRunId:review.taskRunId,idempotencyKey:operation.idempotencyKey,decision:operation.decision,actorId:operation.actorId,comment:operation.comment,createdAt:nowIso(deps),outputVersionId:operation.outputVersionId},updatedReview:ReviewRecord={...review,status:operation.decision==='approve'?'approved':operation.decision==='request_changes'?'changes_requested':'rejected'}
    const recorded=await runProject(deps,c.projectId,async runtime=>{await saveReviewStep(runtime,root,'decision_recorded',[updatedReview,action,operation],{review:updatedReview,action});return{review:updatedReview,action}});if(!recorded.ok)return fail({...recorded.error,recoveryId:root.id});review=recorded.value.review
   }
  }
  const currentReview=await runProject(deps,c.projectId,async runtime=>unwrap(await runtime.repos.review.get({projectId:c.projectId,id:c.reviewId})));if(!currentReview.ok)return currentReview
  const action=currentReview.value.actions.find(value=>value.idempotencyKey===operation.idempotencyKey);if(!action)return fail(contractError('RECOVERY_REQUIRED','审核动作尚未写入。',false,{recoveryId:root.id}))
  if(operation.workflowTransitionOperationId&&review.workflowExecutionId&&review.nodeRunId&&workflow){const sync=await workflow.resolveReview({projectId:c.projectId,actorId:operation.actorId,reviewOperationId:root.id,transitionOperationId:operation.workflowTransitionOperationId,idempotencyKey:operation.idempotencyKey,executionId:review.workflowExecutionId,nodeRunId:review.nodeRunId,decision:operation.decision});if(!sync.ok)return fail({...sync.error,recoveryId:root.id})}
  else{const sync=await tasks.resolveApproval({projectId:c.projectId,actorId:operation.actorId,idempotencyKey:`${root.id}:task-sync`,runId:review.taskRunId,decision:operation.decision});if(!sync.ok)return fail({...sync.error,recoveryId:root.id})}
  if(operation.state==='decision_recorded'){operation={...operation,state:'completed'};const saved=await runProject(deps,c.projectId,async runtime=>{await saveReviewStep(runtime,root,'completed',[operation],operation);return operation});if(!saved.ok)return fail({...saved.error,recoveryId:root.id})}
  const result:ReviewCommit={state:'committed',value:{review:currentReview.value.review,action,outputVersion}}
  const complete=await runProject(deps,c.projectId,async runtime=>completeRoot(runtime,root,result));return complete
 }
 const recover=(c:{projectId:string;actorId:string;idempotencyKey:string;operationId:string}):AsyncResult<ReviewCommit>=>runProject(deps,c.projectId,async runtime=>{
  const op=unwrap(await runtime.repos.journal.get({scope:projectScope(c.projectId),operationId:c.operationId}));if(op.service!=='ReviewService'||op.operationName!=='decide')throw serviceError('VALIDATION_ERROR','该操作不是审核决定。')
  return{op,semantic:operationPayload<{semantic:{reviewId:string;decision:Decision;comment:string;output:Output|null}}>(op).semantic}
 }).then(result=>result.ok?decide({...result.value.semantic,projectId:c.projectId,actorId:result.value.op.actorId,idempotencyKey:result.value.op.idempotencyKey}):result)
 return {open,decide,recover,get,list}
}
export type ReviewService=ReturnType<typeof createReviewService>
