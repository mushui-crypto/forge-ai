import type {ExportService} from '../export/export-service.ts'
import {contractError,fail,type AsyncResult,type Commit} from '../../infrastructure/result/result.ts'
import type {IdScope} from '../../infrastructure/identity/id-types.ts'
import type {CommandReceipt,Json,ProjectCommandOperation} from '../../infrastructure/repository/contract.ts'
import type {ServiceDependencies,ServiceRuntime} from '../shared.ts'
import {operationPayload,runGlobal,runProject,serviceError,unwrap} from '../shared.ts'
import type {ProjectService} from '../project/project-service.ts'
import type {CanvasService} from '../canvas/canvas-service.ts'
import type {AssetService} from '../asset/asset-service.ts'
import type {TaskService} from '../task/task-service.ts'
import type {WorkflowService} from '../workflow/workflow-service.ts'
import type {ReviewService} from '../review/review-service.ts'
import type {AgentService} from '../agent/agent-service.ts'
import {key,scopeKey} from '../../infrastructure/identity/persistent-id-generator.ts'

type Services={exports:ExportService;project:ProjectService;canvas:CanvasService;asset:AssetService;task:TaskService;workflow:WorkflowService;review:ReviewService;agent:AgentService}
const failed=(code:string,message:string,recoveryId?:string)=>fail(contractError(code as import('../../infrastructure/result/result.ts').ContractErrorCode,message,false,{recoveryId}))
const isJson=(value:unknown):value is Json=>value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'||Array.isArray(value)&&value.every(isJson)||!!value&&typeof value==='object'&&Object.values(value).every(isJson)

export function createOperationRecoveryService(deps:ServiceDependencies,services:Services){
 async function receiptForTarget(runtime:ServiceRuntime,operation:ProjectCommandOperation,target:ProjectCommandOperation['targets'][number]):Promise<CommandReceipt|null>{
  if(operation.service==='AgentRuntimeService')return runtime.db.transaction(['command_receipts'],'readonly',tx=>tx.get<CommandReceipt&{commandKey:string}>('command_receipts',key(scopeKey(operation.commandScope),operation.service,operation.operationName,operation.idempotencyKey))).then(result=>{if(!result.ok)throw serviceError(result.error.code,result.error.message,result.error.retryable,{recoveryId:operation.id});const receipt=result.value;if(!receipt)return null;if(receipt.projectId!==operation.targetProjectId||receipt.operationId!==operation.id||receipt.payloadHash!==operation.payloadHash||receipt.service!==operation.service||receipt.operationName!==operation.operationName)throw serviceError('RECOVERY_REQUIRED','Agent Runtime 收据与 Journal 不匹配。',false,{recoveryId:operation.id});return receipt})
  if(target.repository==='project_directory'){const receipt=unwrap(await runtime.repos.project.getDirectoryReceipt({operationId:operation.id}));return receipt}
  if(target.repository==='material')return null
  const repo=target.repository==='project'?runtime.repos.project:target.repository==='canvas'?runtime.repos.canvas!:target.repository==='asset'?runtime.repos.asset!:target.repository==='task'?runtime.repos.task:target.repository==='workflow'?runtime.repos.workflow:target.repository==='export'?runtime.repos.export:runtime.repos.review
  return unwrap(await repo.getCommandReceipt({projectId:operation.targetProjectId,aggregateId:target.aggregateId,operationId:operation.id} as never))
 }
 async function settlePreparedChild(operation:ProjectCommandOperation):Promise<Commit<Json>|null>{
  if(!operation.operationName.includes('.')&&operation.service!=='AgentRuntimeService')return null
  const scope=operation.commandScope
  const settle=async(runtime:ServiceRuntime)=>{
   const targets=operation.targets.filter(target=>target.repository!=='material');if(targets.length!==1)return null
   const receipt=await receiptForTarget(runtime,operation,targets[0]);if(!receipt)return null
   if(receipt.operationId!==operation.id||receipt.payloadHash!==operation.payloadHash||receipt.projectId!==operation.projectId)throw serviceError('RECOVERY_REQUIRED','子操作收据与 Journal 不匹配。',false,{recoveryId:operation.id})
   const current=unwrap(await runtime.repos.journal.get({scope,operationId:operation.id}))
   if(current.state==='prepared'){
    const committed=unwrap(await runtime.repos.journal.advance({scope,operationId:operation.id,expectedState:'prepared',next:{...current,state:'domain_committed',domainReceiptOperationId:operation.id}}))
    if(committed.state==='domain_committed')unwrap(await runtime.repos.journal.advance({scope,operationId:operation.id,expectedState:'domain_committed',next:{...committed,state:'completed',domainReceiptOperationId:operation.id,resultSnapshot:receipt.resultSnapshot}}))
   }else if(current.state==='domain_committed')unwrap(await runtime.repos.journal.advance({scope,operationId:operation.id,expectedState:'domain_committed',next:{...current,state:'completed',domainReceiptOperationId:operation.id,resultSnapshot:receipt.resultSnapshot}}))
   return{state:'committed' as const,value:receipt.resultSnapshot}
  }
  const result=scope.kind==='global'?await runGlobal(deps,runtime=>settle(runtime),operation.id):await runProject(deps,scope.projectId,runtime=>settle(runtime),operation.id)
  if(!result.ok)throw serviceError(result.error.code,result.error.message,result.error.retryable,{recoveryId:operation.id})
  return result.value
 }
 const get=(q:{scope:IdScope;operationId:string}):AsyncResult<ProjectCommandOperation>=>q.scope.kind==='global'
  ?runGlobal(deps,async runtime=>unwrap(await runtime.repos.journal.get(q)))
  :runProject(deps,q.scope.projectId,async runtime=>unwrap(await runtime.repos.journal.get(q)))
 const listPending=(q:{scope:IdScope;cursor?:string})=>q.scope.kind==='global'
  ?runGlobal(deps,async runtime=>unwrap(await runtime.repos.journal.listPending(q)))
  :runProject(deps,q.scope.projectId,async runtime=>unwrap(await runtime.repos.journal.listPending(q)))

 async function dispatch(op:ProjectCommandOperation):Promise<unknown>{
  const input=operationPayload<Record<string,unknown>>(op),semantic=(input.semantic??input) as Record<string,unknown>,base={actorId:op.actorId,idempotencyKey:op.idempotencyKey}
  if(op.state==='completed')return op.resultSnapshot
  if(op.service==='AgentRuntimeService'&&op.operationName.startsWith('save_')){const result=await services.agent.recoverRecord({recordType:input.recordType as 'invocation'|'plan_detail'|'run_detail',record:input.record});if(!result.ok)throw serviceError(result.error.code,result.error.message,result.error.retryable,{recoveryId:op.id});return result.value}
  if(op.service==='ExportService'&&['create','generate'].includes(op.operationName))return unwrap(await services.exports.recoverOperation({projectId:op.targetProjectId,...base,operationId:op.id}))
  if(op.service==='ProjectService'&&op.operationName==='create')return unwrap(await services.project.create({...base,name:String(input.name),context:input.context as never,gameSpec:(input.gameSpec??null) as never}))
  if(op.service==='ProjectService'&&op.operationName==='updateDetails')return unwrap(await services.project.updateDetails({...base,projectId:op.targetProjectId,expectedRevision:Number(semantic.expectedRevision),name:String(semantic.name),context:semantic.context as never}))
  if(op.service==='ProjectService'&&op.operationName==='updateContext')return unwrap(await services.project.updateContext({...base,projectId:op.targetProjectId,expectedRevision:Number(semantic.expectedRevision),context:semantic.context as never}))
  if(op.service==='ProjectService'&&op.operationName==='updateGameSpecification')return unwrap(await services.project.updateGameSpecification({...base,projectId:op.targetProjectId,expectedRevision:Number(semantic.expectedRevision),gameSpec:semantic.gameSpec as never}))
  if(op.service==='CanvasService'&&op.operationName==='create')return unwrap(await services.canvas.create({...base,projectId:op.targetProjectId}))
  if(op.service==='CanvasService'&&['apply','attachAsset'].includes(op.operationName)){
   return unwrap(await services.canvas.recoverOperation({projectId:op.targetProjectId,operationId:op.id}))
  }
  if(op.service==='CanvasService'&&op.operationName==='importMaterial'){
   return unwrap(await services.canvas.recoverMaterialImport({projectId:op.targetProjectId,operationId:op.id}))
  }
  if(op.service==='CanvasService'&&op.operationName==='linkAgentOutput')return unwrap(await services.canvas.recoverAgentOutput({projectId:op.targetProjectId,operationId:op.id}))
  if(op.service==='AssetService'&&op.operationName==='create')return unwrap(await services.asset.create({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.create>[0]))
  if(op.service==='AssetService'&&op.operationName==='permanent_delete')return unwrap(await services.asset.permanentDelete({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.permanentDelete>[0]))
  if(op.service==='AssetService'&&['update_metadata','trash','restore_asset'].includes(op.operationName))return unwrap(await services.asset.changeMetadata({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.changeMetadata>[0]))
  if(op.service==='AssetService'&&op.operationName==='update_specification')return unwrap(await services.asset.updateSpecification({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.updateSpecification>[0]))
  if(op.service==='AssetService'&&op.operationName==='append_version')return unwrap(await services.asset.appendVersion({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.appendVersion>[0]))
  if(op.service==='AssetService'&&op.operationName==='restore')return unwrap(await services.asset.restore({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.restore>[0]))
  if(op.service==='AssetService'&&op.operationName==='select_current')return unwrap(await services.asset.selectCurrent({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.asset.selectCurrent>[0]))
  if(op.service==='TaskService'&&op.operationName==='create'){
   const s=semantic as {intent:string;initiator:'user'|'canvas'|'editor'|'workflow';source:never;context:never}
   return unwrap(await services.task.create({...base,projectId:op.targetProjectId,...s}))
  }
  if(op.service==='TaskService'&&op.operationName==='updatePlan'){
   const s=semantic as {taskId:string;expectedRevision:number;steps:never;workflowSelection:{id:string;revision:number}|null}
   return unwrap(await services.task.updatePlan({...base,projectId:op.targetProjectId,...s,workflowSelection:s.workflowSelection?{definitionId:s.workflowSelection.id,revision:s.workflowSelection.revision}:null}))
  }
  if(op.service==='TaskService'&&op.operationName==='confirmPlan')return unwrap(await services.task.confirmPlan({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.confirmPlan>[0]))
  if(op.service==='TaskService'&&op.operationName==='cancelPlan')return unwrap(await services.task.cancelPlan({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.cancelPlan>[0]))
  if(op.service==='TaskService'&&op.operationName==='startRun')return unwrap(await services.task.startRun({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.startRun>[0]))
  if(op.service==='TaskService'&&op.operationName==='controlRun')return unwrap(await services.task.controlRun({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.controlRun>[0]))
  if(op.service==='TaskService'&&op.operationName==='recordStep')return unwrap(await services.task.recordStep({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.recordStep>[0]))
  if(op.service==='TaskService'&&op.operationName==='finishRun')return unwrap(await services.task.finishRun({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.finishRun>[0]))
  if(op.service==='TaskService'&&op.operationName==='linkWorkflowExecution')return unwrap(await services.task.linkWorkflowExecution({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.linkWorkflowExecution>[0]))
  if(op.service==='TaskService'&&op.operationName==='requestApproval')return unwrap(await services.task.requestApproval({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.requestApproval>[0]))
  if(op.service==='TaskService'&&op.operationName==='resolveApproval')return unwrap(await services.task.resolveApproval({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.task.resolveApproval>[0]))
  if(op.service==='WorkflowService'&&op.operationName==='createDefinition')return unwrap(await services.workflow.createDefinition({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.workflow.createDefinition>[0]))
  if(op.service==='WorkflowService'&&op.operationName==='saveDefinition')return unwrap(await services.workflow.saveDefinition({...base,projectId:op.targetProjectId,expectedRevision:Number(semantic.expectedRevision),definition:input.definition as Parameters<typeof services.workflow.saveDefinition>[0]['definition']}))
  if(op.service==='WorkflowService'&&op.operationName==='start'){
   const s=semantic as {runId:string;definitionId:string;revision:number};const result=unwrap(await services.workflow.start({...base,projectId:op.targetProjectId,...s}));if(result.state==='pending_recovery')throw serviceError('RECOVERY_REQUIRED','Workflow Start 仍待恢复。',false,{recoveryId:result.operationId});return result.value
  }
  if(op.service==='WorkflowService'&&op.operationName==='control'){
   const s=semantic as {executionId:string;expectedStatus:never;action:'pause'|'resume'|'cancel'|'regenerate'};const result=unwrap(await services.workflow.control({...base,projectId:op.targetProjectId,...s}));if(result.state==='pending_recovery')throw serviceError('RECOVERY_REQUIRED','Workflow Transition 仍待恢复。',false,{recoveryId:result.operationId});return result.value
  }
  if(op.service==='WorkflowService'&&op.operationName==='advanceNode')return unwrap(await services.workflow.advanceNode({...base,projectId:op.targetProjectId,...semantic} as Parameters<typeof services.workflow.advanceNode>[0]))
  if(op.service==='ReviewService'&&op.operationName==='open'){
   const s=semantic as {runId:string;workflowExecutionId:string|null;nodeRunId:string|null;targetAssetId:string|null;targetVersionId:string|null};return unwrap(await services.review.open({...base,projectId:op.targetProjectId,...s}))
  }
  if(op.service==='ReviewService'&&op.operationName==='decide'){
   const s=semantic as {reviewId:string;decision:'approve'|'request_changes'|'reject';comment:string;output:never};return unwrap(await services.review.decide({...base,projectId:op.targetProjectId,...s}))
  }
  throw serviceError('RECOVERY_REQUIRED',`当前没有 ${op.service}.${op.operationName} 的确定性恢复处理器。`,false,{recoveryId:op.id})
 }

 const recover=async(c:{scope:IdScope;operationId:string;actorId:string;idempotencyKey:string}):AsyncResult<Commit<Json>>=>{
  if(!c.actorId?.trim()||!c.idempotencyKey?.trim())return failed('VALIDATION_ERROR','恢复操作需要 actorId 和稳定幂等键。')
  const found=await get({scope:c.scope,operationId:c.operationId});if(!found.ok)return found
  if(found.value.state==='aborted')return{ok:true,value:{state:'committed',value:{operationId:found.value.id,state:'aborted'}}}
  try{if(found.value.state==='prepared'){const child=await settlePreparedChild(found.value);if(child)return{ok:true,value:child}}const value=await dispatch(found.value);if(!isJson(value))return failed('RECOVERY_REQUIRED','恢复结果不能安全序列化。',found.value.id);return{ok:true,value:{state:'committed',value:value as Json}}}
  catch(error){return fail(error instanceof Error?contractError('RECOVERY_REQUIRED',error.message,false,{recoveryId:found.value.id}):contractError('RECOVERY_REQUIRED','恢复未完成；保留现有数据。',false,{recoveryId:found.value.id}))}
 }
 const abort=async(c:{scope:IdScope;operationId:string;actorId:string;idempotencyKey:string}):AsyncResult<Commit<{operationId:string;state:'aborted'}>>=>{
  if(!c.actorId?.trim()||!c.idempotencyKey?.trim())return failed('VALIDATION_ERROR','中止操作需要 actorId 和稳定幂等键。')
  const found=await get({scope:c.scope,operationId:c.operationId});if(!found.ok)return found
  const operation=found.value
  const abortInScope=async(runtime:ServiceRuntime)=>{
   const current=unwrap(await runtime.repos.journal.get({scope:c.scope,operationId:operation.id}))
   if(current.state==='aborted'){
    const receipt=current.resultSnapshot as {recoveryActorId?:string;recoveryIdempotencyKey?:string}|null
    if(receipt?.recoveryActorId!==c.actorId||receipt.recoveryIdempotencyKey!==c.idempotencyKey)throw serviceError('IDEMPOTENCY_CONFLICT','中止幂等键与原中止请求不一致。',false,{recoveryId:current.id})
    return current
   }
   if(current.state!=='prepared')throw serviceError('RECOVERY_REQUIRED','领域操作已提交或进入恢复阶段，只能向前恢复。',false,{recoveryId:current.id})
   if(current.service==='CanvasService'&&current.operationName==='linkAgentOutput'){
    const input=operationPayload<{assetOperationName:'create'|'append_version';assetIdempotencyKey:string}>(current)
    if(!['create','append_version'].includes(input.assetOperationName)||typeof input.assetIdempotencyKey!=='string'||!input.assetIdempotencyKey)throw serviceError('CORRUPT_DATA','Agent 结果日志缺少资产收据信息。',false,{recoveryId:current.id})
    const assetReceipt=unwrap(await runtime.repos.asset!.findReceipt({projectId:current.targetProjectId,operationName:input.assetOperationName,idempotencyKey:input.assetIdempotencyKey}))
    if(assetReceipt)throw serviceError('RECOVERY_REQUIRED','资产版本已经提交；Agent 结果只能向前恢复。',false,{recoveryId:current.id})
   }
   for(const target of current.targets){
    const commandReceipt=await receiptForTarget(runtime,current,target)
    if(commandReceipt)throw serviceError('RECOVERY_REQUIRED','已发现权威领域收据；操作只能向前恢复，不能中止。',false,{recoveryId:current.id})
    if(target.repository==='asset'){
     const receipt=await runtime.repos.asset!.getReceipt({projectId:current.targetProjectId,operationId:current.id})
     if(receipt.ok)throw serviceError('RECOVERY_REQUIRED','已发现资产收据；操作只能向前恢复，不能中止。',false,{recoveryId:current.id})
     if(receipt.error.code!=='NOT_FOUND')throw serviceError(receipt.error.code,receipt.error.message,receipt.error.retryable,{recoveryId:current.id})
    }
    if(target.repository==='material'){
     const pin=unwrap(await runtime.materials.getPinReceipt({projectId:current.targetProjectId,operationId:current.id,materialId:target.aggregateId}))
     if(pin)throw serviceError('RECOVERY_REQUIRED','素材已固定；操作只能向前恢复，不能中止。',false,{recoveryId:current.id})
    }
   }
   const next={...current,state:'aborted' as const,domainReceiptOperationId:null,resultSnapshot:{error:{code:'INVALID_TRANSITION',message:'操作已由用户明确中止。',retryable:false},recoveryActorId:c.actorId,recoveryIdempotencyKey:c.idempotencyKey}}
   return unwrap(await runtime.repos.journal.advance({scope:c.scope,operationId:current.id,expectedState:'prepared',next}))
  }
  const result=operation.commandScope.kind==='global'
   ?await runGlobal(deps,abortInScope,operation.id)
   :await runProject(deps,operation.commandScope.projectId,abortInScope,operation.id)
  if(!result.ok)return fail({...result.error,recoveryId:operation.id})
  return{ok:true,value:{state:'committed',value:{operationId:operation.id,state:'aborted'}}}
 }
 const inspectOperation=(q:{scope:IdScope;operationId:string})=>{
  const inspect=async(runtime:ServiceRuntime)=>{
   const operation=unwrap(await runtime.repos.journal.get(q)),evidence=[] as {target:ProjectCommandOperation['targets'][number];commandReceipt:boolean|null;assetReceipt:boolean|null;materialPresent:boolean|null;pinReceipt:boolean|null}[]
   for(const target of operation.targets){
    if(target.repository==='project_directory'){
     const directory=unwrap(await runtime.repos.project.getDirectoryReceipt({operationId:operation.id}));evidence.push({target,commandReceipt:directory!==null,assetReceipt:null,materialPresent:null,pinReceipt:null});continue
    }
    if(target.repository==='material'){
     const row=await runtime.db.transaction(['material_metadata'],'readonly',tx=>tx.get<{projectId:string}>('material_metadata',target.aggregateId));if(!row.ok)throw serviceError(row.error.code,row.error.message,row.error.retryable,{recoveryId:operation.id})
     const pin=unwrap(await runtime.materials.getPinReceipt({projectId:operation.targetProjectId,operationId:operation.id,materialId:target.aggregateId}));evidence.push({target,commandReceipt:null,assetReceipt:null,materialPresent:!!row.value,pinReceipt:pin!==null});continue
    }
    const repo=target.repository==='project'?runtime.repos.project:target.repository==='canvas'?runtime.repos.canvas!:target.repository==='asset'?runtime.repos.asset!:target.repository==='task'?runtime.repos.task:target.repository==='workflow'?runtime.repos.workflow:target.repository==='export'?runtime.repos.export:runtime.repos.review
    const receipt=operation.service==='AgentRuntimeService'?await receiptForTarget(runtime,operation,target):unwrap(await repo.getCommandReceipt({projectId:operation.targetProjectId,aggregateId:target.aggregateId,operationId:operation.id} as never))
    let assetReceipt:boolean|null=null
    if(target.repository==='asset'){const asset=await runtime.repos.asset!.getReceipt({projectId:operation.targetProjectId,operationId:operation.id});assetReceipt=asset.ok}
    evidence.push({target,commandReceipt:receipt!==null,assetReceipt,materialPresent:null,pinReceipt:null})
   }
   return{operation,evidence}
  }
  return q.scope.kind==='global'?runGlobal(deps,inspect):runProject(deps,q.scope.projectId,inspect)
 }
 const recoverPending=async(c:{scope:IdScope;actorId:string;idempotencyKey:string})=>{
  const results=[] as {operationId:string;ok:boolean;error?:{code:string;message:string}}[]
  let cursor:string|undefined
  do{const page=await listPending({scope:c.scope,cursor});if(!page.ok)return page
   for(const operation of page.value.items){const result=await recover({scope:c.scope,operationId:operation.id,actorId:c.actorId,idempotencyKey:`${c.idempotencyKey}:${operation.id}`});results.push(result.ok?{operationId:operation.id,ok:true}:{operationId:operation.id,ok:false,error:{code:result.error.code,message:result.error.message}})}
   cursor=page.value.nextCursor??undefined
  }while(cursor)
  return{ok:true as const,value:{items:results,recovered:results.filter(item=>item.ok).length,remaining:results.filter(item=>!item.ok).length}}
 }
 const resolveOperation=(c:{scope:IdScope;operationId:string;actorId:string;idempotencyKey:string;action:'recover'|'abort'})=>c.action==='abort'?abort(c):recover(c)
 const retainAgentAsset=(c:{scope:IdScope;operationId:string;actorId:string;idempotencyKey:string})=>c.scope.kind==='project'?services.canvas.retainAgentAsset({projectId:c.scope.projectId,operationId:c.operationId,actorId:c.actorId,idempotencyKey:c.idempotencyKey}):Promise.resolve(failed('PROJECT_MISMATCH','Agent 资产保留操作必须使用项目作用域。'))
 return{get,listPending,recover,abort,inspectOperation,recoverOperation:recover,retryOperation:recover,recoverPending,resolveOperation,retainAgentAsset}
}
export type OperationRecoveryService=ReturnType<typeof createOperationRecoveryService>
