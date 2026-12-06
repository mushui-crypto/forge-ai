import {contractError,fail,type AsyncResult} from '../result/result.ts'
import type {LockContext,WriteGuard} from '../concurrency/lock-types.ts'
import type {DatabaseManager} from '../database/database.ts'
import {projectScope} from './shared.ts'
import {key,scopeKey} from '../identity/persistent-id-generator.ts'
import type {ProjectCommandReceipt} from './contract.ts'

export type PlannedTool='project_context.get'|'canvas.list'|'asset.list'|'canvas_object.create_text'|'asset_specification.create'
export type ValidatedPlanStep={id:string;title:string;tool:PlannedTool;input:Record<string,unknown>;dependsOn:number[];expectedOutput:string;completionCriteria:string}
export type AgentPlanDetail={id:string;planKey:string;projectId:string;taskId:string;planRevision:number;schemaVersion:1;runtimeMode:'mock'|'tokenbox';goal:string;steps:ValidatedPlanStep[];createdAt:string}
export type AgentRunDetail={taskRunId:string;projectId:string;taskId:string;runtimeMode:'mock'|'tokenbox';schemaVersion:1;planDetail:AgentPlanDetail;createdAt:string}
export type AgentInvocation={id:string;projectId:string;taskId:string;taskRunId:string|null;kind:'model'|'tool';name:string;status:'pending'|'succeeded'|'failed'|'outcome_unknown';startedAt:string;completedAt:string|null;requestId?:string;provider?:string;model?:string;usage?:unknown;input:unknown;output?:unknown;error?:string;errorCode?:string;diagnostic?:Record<string,unknown>;promptSnapshot?:unknown}
type Config={db:DatabaseManager;guard:WriteGuard;context:LockContext}
const validString=(value:unknown)=>typeof value==='string'&&value.trim().length>0
export function createAgentRuntimeRepository(config:Config){
 const {db,guard,context}=config
 const write=(store:'agent_plan_details'|'agent_run_details'|'agent_invocations',row:AgentPlanDetail|AgentRunDetail|AgentInvocation,projectId:string,receipt?:ProjectCommandReceipt)=>{
  const permission=guard.check(context,projectScope(projectId));if(!permission.ok)return permission
  if(!validString(projectId)||!('projectId'in row)||row.projectId!==projectId)return fail(contractError('PROJECT_MISMATCH','Agent 扩展记录项目不匹配。',false))
  if(store==='agent_plan_details'&&(!('taskId'in row)||!('planRevision'in row)||!('planKey'in row)))return fail(contractError('VALIDATION_ERROR','Agent 计划扩展结构无效。',false))
  if(store==='agent_run_details'&&(!('taskRunId'in row)||!('planDetail'in row)))return fail(contractError('VALIDATION_ERROR','Agent Run 扩展结构无效。',false))
  if(store==='agent_invocations'&&(!('taskRunId'in row)||!('kind'in row)||!('status'in row)))return fail(contractError('VALIDATION_ERROR','Agent Invocation 结构无效。',false))
  const stores=receipt?([store,'command_receipts'] as const):([store] as const)
  return db.transaction([...stores],'readwrite',async tx=>{
   if(receipt){if(receipt.commandScope.kind!=='project'||receipt.projectId!==projectId||receipt.operationId===''||receipt.payloadHash===''||!receipt.resultSnapshot)throw new Error('Invalid AgentRuntime receipt');const commandKey=key(scopeKey(projectScope(projectId)),receipt.service,receipt.operationName,receipt.idempotencyKey),saved=await tx.get<{projectId:string;operationId:string;payloadHash:string;resultSnapshot:unknown}>('command_receipts',commandKey);if(saved&&(saved.projectId!==projectId||saved.operationId!==receipt.operationId||saved.payloadHash!==receipt.payloadHash))throw new Error('AgentRuntime receipt idempotency conflict');await tx.put(store,row);await tx.put('command_receipts',{...receipt,commandKey})
   }else await tx.put(store,row)
   return row
  },{context,scope:projectScope(projectId),...(receipt?{operationId:receipt.operationId}:{})})
 }
 return {
  getPlanDetail(q:{projectId:string;taskId:string;planRevision:number}):AsyncResult<AgentPlanDetail|null>{return db.transaction(['agent_plan_details'],'readonly',async tx=>{const row=await tx.getFromIndex<AgentPlanDetail>('agent_plan_details','planKey',`${q.taskId}:${q.planRevision}`);if(row&&row.projectId!==q.projectId)throw new Error('PROJECT_MISMATCH');return row??null})},
  savePlanDetail:(row:AgentPlanDetail,receipt?:ProjectCommandReceipt)=>write('agent_plan_details',row,row.projectId,receipt),
  getRunDetail(q:{projectId:string;taskRunId:string}):AsyncResult<AgentRunDetail|null>{return db.transaction(['agent_run_details'],'readonly',async tx=>{const row=await tx.get<AgentRunDetail>('agent_run_details',q.taskRunId);if(row&&row.projectId!==q.projectId)throw new Error('PROJECT_MISMATCH');return row??null})},
  saveRunDetail:(row:AgentRunDetail,receipt?:ProjectCommandReceipt)=>write('agent_run_details',row,row.projectId,receipt),
  getInvocations(q:{projectId:string;taskRunId:string}):AsyncResult<AgentInvocation[]>{return db.transaction(['agent_invocations'],'readonly',async tx=>{const rows=await tx.getAllFromIndex<AgentInvocation>('agent_invocations','taskRunId',q.taskRunId);if(rows.some(row=>row.projectId!==q.projectId))throw new Error('PROJECT_MISMATCH');return rows})},
  getTaskInvocations(q:{projectId:string;taskId:string}):AsyncResult<AgentInvocation[]>{return db.transaction(['agent_invocations'],'readonly',async tx=>{const rows=await tx.getAllFromIndex<AgentInvocation>('agent_invocations','taskId',q.taskId);if(rows.some(row=>row.projectId!==q.projectId))throw new Error('PROJECT_MISMATCH');return rows})},
  markPendingUnknown(q:{projectId:string;taskRunId?:string;taskId?:string}):AsyncResult<AgentInvocation[]>{
   const held=guard.check(context,projectScope(q.projectId));if(!held.ok)return Promise.resolve(held)
   if(!q.taskRunId&&!q.taskId)return Promise.resolve(fail(contractError('VALIDATION_ERROR','缺少 Invocation 查询范围。',false)))
   return db.transaction(['agent_invocations'],'readwrite',async tx=>{const rows=q.taskRunId?await tx.getAllFromIndex<AgentInvocation>('agent_invocations','taskRunId',q.taskRunId):await tx.getAllFromIndex<AgentInvocation>('agent_invocations','taskId',q.taskId!);const changed:AgentInvocation[]=[];for(const row of rows){if(row.projectId!==q.projectId)throw new Error('PROJECT_MISMATCH');if(row.status==='pending'){const next={...row,status:'outcome_unknown' as const,completedAt:new Date().toISOString(),error:'刷新时调用仍为 pending；为避免重复操作，未自动重放。'};await tx.put('agent_invocations',next);changed.push(next)}}return changed},{context,scope:projectScope(q.projectId)})
  },
  saveInvocation:(row:AgentInvocation,receipt?:ProjectCommandReceipt)=>write('agent_invocations',row,row.projectId,receipt),
 }
}
