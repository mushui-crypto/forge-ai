import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import type {Page,WriteBatch} from './contract.ts'
import type {ApprovalAction,Asset,AssetVersion,ReviewOpenOperation,ReviewOperation,ReviewRecord,TaskRun,WorkflowExecution,WorkflowStartOperation,WorkflowTransitionOperation} from './domain.ts'
import {allStores,boundary,createRow,err,isDate,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,requireProject,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {same} from '../../shared/value-identity.ts'

type ReviewOperationRecord=ReviewOpenOperation|ReviewOperation
type ReviewData={review:ReviewRecord|null;actions:ApprovalAction[];operations?:ReviewOperationRecord[]}
type TaskData={runs:TaskRun[]}
type AssetData={asset:Asset;versions:AssetVersion[];assetReceipts?:{operationId:string;outputVersionId:string|null}[]}
type WorkflowRow=AggregateRow<WorkflowExecution|null>&{operations?: (WorkflowStartOperation|WorkflowTransitionOperation)[]}
const transitions:Record<string,string[]>={open:['committing','changes_requested','rejected','cancelled'],committing:['approved','changes_requested','rejected','open'],approved:[],changes_requested:[],rejected:[],cancelled:[]}
const openStates:Record<ReviewOpenOperation['state'],string[]>={prepared:['review_created','aborted'],review_created:['execution_synced','completed'],execution_synced:['completed'],completed:[],aborted:[]}
const decisionStates:Record<ReviewOperation['state'],string[]>={prepared:['asset_committed','decision_recorded','aborted'],asset_committed:['decision_recorded'],decision_recorded:['completed'],completed:[],aborted:[]}
const isReview=(value:unknown):value is ReviewRecord=>!!value&&typeof value==='object'&&'status'in value&&'createdAt'in value&&'taskRunId'in value
const isAction=(value:unknown):value is ApprovalAction=>!!value&&typeof value==='object'&&'decision'in value&&'actorId'in value&&'reviewId'in value&&'outputVersionId'in value&&!('output'in value)&&!('state'in value)
const isOpenOperation=(value:unknown):value is ReviewOpenOperation=>!!value&&typeof value==='object'&&'workflowTransitionOperationId'in value&&'payloadHash'in value&&'reviewId'in value&& !('decision'in value)
const isDecisionOperation=(value:unknown):value is ReviewOperation=>!!value&&typeof value==='object'&&'decision'in value&&'output'in value&&'outputVersionId'in value
const terminalDecision=(decision:ReviewOperation['decision']):ReviewRecord['status']=>decision==='approve'?'approved':decision==='request_changes'?'changes_requested':'rejected'
const immutableOpen=(operation:ReviewOpenOperation)=>({...operation,state:'prepared' as const})
const immutableDecision=(operation:ReviewOperation)=>({...operation,state:'prepared' as const,outputVersionId:null})

export function createReviewRepository(config:RepositoryConfig){
 const {db,context}=config
 return {
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>lookupReceipt<ReviewData>(config,'review_records',q),
  getRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<ReviewData>(config,'review_records',q),
  async get(q:{projectId:string;id:string}):AsyncResult<{review:ReviewRecord;actions:ApprovalAction[]}>{
    const result=await db.transaction(['review_records'],'readonly',tx=>tx.get<AggregateRow<ReviewData>>('review_records',q.id));if(!result.ok)return result
    if(!result.value)return fail(contractError('NOT_FOUND','审核不存在。',false));if(result.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','审核属于其他项目。',false))
    if(!result.value.data.review)return fail(contractError('RECOVERY_REQUIRED','审核创建操作已记录但审核实体尚未提交。',false,{recoveryId:result.value.data.operations?.find(isOpenOperation)?.id}))
    return ok({review:result.value.data.review,actions:result.value.data.actions})
  },
  async list(q:{projectId:string;cursor?:string}):AsyncResult<Page<ReviewRecord>>{
    const result=await db.transaction(['review_records'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<ReviewData>>('review_records','projectId',q.projectId));if(!result.ok)return result
    const items=result.value.map(row=>row.data.review).filter((value):value is ReviewRecord=>!!value).sort((a,b)=>a.id.localeCompare(b.id)).filter(value=>!q.cursor||value.id>q.cursor)
    return ok({items:items.slice(0,50),nextCursor:items.length>50?items[49].id:null})
  },
  async getOperation(q:{projectId:string;operationId:string}):AsyncResult<ReviewOperationRecord>{
    const result=await db.transaction(['review_records'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<ReviewData>>('review_records','projectId',q.projectId));if(!result.ok)return result
    for(const row of result.value){if(row.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','审核操作属于其他项目。',false));const operation=row.data.operations?.find(value=>value.id===q.operationId);if(operation)return ok(operation)}
    return fail(contractError('NOT_FOUND','审核操作不存在。',false))
  },
  commit(b:WriteBatch<ReviewRecord|ApprovalAction|ReviewOpenOperation|ReviewOperation>):AsyncResult<number>{return boundary(async()=>{
    if(!isString(b.projectId)||!isString(b.aggregateId)||!Array.isArray(b.records)||b.records.length<1||b.records.length>3||b.deleteIds?.length)err('VALIDATION_ERROR','审核批次无效。')
    const held=config.guard.check(context,projectScope(b.projectId));if(!held.ok)return held
    return db.transaction(allStores,'readwrite',async tx=>{
      const old=await tx.get<AggregateRow<ReviewData>>('review_records',b.aggregateId),again=replay(old,b);if(again!==null)return again
      await requireProject(tx,b.projectId);await requireJournal(tx,b.receipt,b.projectId,'review_records',b.aggregateId)
      const reviews=b.records.filter(isReview),actions=b.records.filter(isAction),openOps=b.records.filter(isOpenOperation),decisionOps=b.records.filter(isDecisionOperation)
      if(reviews.length>1||actions.length+reviews.length+openOps.length+decisionOps.length!==b.records.length||openOps.length+decisionOps.length>1)err('VALIDATION_ERROR','审核记录类型无效。')
      const oldData=old?.data,operations=[...(oldData?.operations??[])],incomingOperation=openOps[0]??decisionOps[0]
      const review=reviews[0]??oldData?.review??null
      if(!review&&!incomingOperation)return err('VALIDATION_ERROR','缺少审核记录或审核操作。')
      if(incomingOperation){
        if(incomingOperation.projectId!==b.projectId||incomingOperation.reviewId!==b.aggregateId||!isString(incomingOperation.id)||!isString(incomingOperation.idempotencyKey)||!isString(incomingOperation.payloadHash)||!isDate(incomingOperation.createdAt))err('VALIDATION_ERROR','审核操作字段无效。')
        await requireAllocated(tx,'operation',incomingOperation.id,projectScope(b.projectId))
        const prior=operations.find(value=>value.id===incomingOperation.id)
        if(prior&&!same(prior,incomingOperation)){
          if(isOpenOperation(prior)&&isOpenOperation(incomingOperation)){
            if(!same(immutableOpen(prior),immutableOpen(incomingOperation))||!openStates[prior.state].includes(incomingOperation.state))err('INVALID_TRANSITION','ReviewOpenOperation 状态无效或输入已变化。')
          }else if(isDecisionOperation(prior)&&isDecisionOperation(incomingOperation)){
            if(!same(immutableDecision(prior),immutableDecision(incomingOperation))||!decisionStates[prior.state].includes(incomingOperation.state))err('INVALID_TRANSITION','ReviewOperation 状态无效或输入已变化。')
          }else err('IDEMPOTENCY_CONFLICT','审核操作 ID 类型冲突。')
          operations[operations.findIndex(value=>value.id===incomingOperation.id)]=incomingOperation
        }else if(!prior){
          if(incomingOperation.state!=='prepared')err('INVALID_TRANSITION','新审核操作必须从 prepared 开始。')
          const siblings=await tx.getAllFromIndex<AggregateRow<ReviewData>>('review_records','projectId',b.projectId)
          if(siblings.some(row=>row.data.operations?.some(value=>value.idempotencyKey===incomingOperation.idempotencyKey)))err('IDEMPOTENCY_CONFLICT','审核操作幂等键已用于其他审核。')
          operations.push(incomingOperation)
        }
      }
      if(!old)await requireAllocated(tx,'review',b.aggregateId,projectScope(b.projectId))
      if(review){
        if(review.id!==b.aggregateId||review.projectId!==b.projectId||!isString(review.taskRunId)||!transitions[review.status]||!isDate(review.createdAt)||(review.workflowExecutionId===null&&review.nodeRunId!==null)||(review.targetAssetId===null)!==(review.targetVersionId===null))err('VALIDATION_ERROR','审核关联无效。')
        const taskRows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',review.taskRunId),task=taskRows.find(row=>row.data.runs.some(run=>run.id===review.taskRunId))
        if(!task||task.projectId!==b.projectId)err('PROJECT_MISMATCH','审核必须关联同项目 TaskRun。')
        if(review.workflowExecutionId){const flow=await tx.get<WorkflowRow>('workflow_executions',review.workflowExecutionId);if(!flow||flow.projectId!==b.projectId||!flow.data||flow.data.taskRunId!==review.taskRunId||(review.nodeRunId&&!flow.data.nodeRuns.some(node=>node.id===review.nodeRunId)))err('PROJECT_MISMATCH','审核 Workflow 或节点不匹配。')}
        if(review.targetAssetId){const asset=await tx.get<AggregateRow<AssetData>>('assets',review.targetAssetId),historical=!!oldData?.review&&!['open','committing'].includes(oldData.review.status)&&same(review,oldData.review);if(asset&&asset.projectId!==b.projectId||(!asset||!asset.data.versions.some(version=>version.id===review.targetVersionId))&&!historical)err('PROJECT_MISMATCH','审核目标资产或版本不匹配。')}
        if(oldData?.review){
          const before=oldData.review
          if(before.taskRunId!==review.taskRunId||before.workflowExecutionId!==review.workflowExecutionId||before.nodeRunId!==review.nodeRunId||before.targetAssetId!==review.targetAssetId||before.targetVersionId!==review.targetVersionId||before.createdAt!==review.createdAt)err('VERSION_IMMUTABLE','审核来源不可修改。')
          if(before.status!==review.status&&!transitions[before.status]?.includes(review.status))err('INVALID_TRANSITION','审核状态转换无效。')
          if(!['open','committing'].includes(before.status)&&!same(before,review))err('INVALID_TRANSITION','终态审核不可修改。')
        }else if(review.status!=='open')err('INVALID_TRANSITION','新审核必须以 open 状态创建。')
      }
      const merged=[...(oldData?.actions??[])]
      for(const action of actions){
        if(!review)err('RECOVERY_REQUIRED','审批动作不能早于审核实体。',b.receipt.operationId)
        const prior=merged.find(value=>value.id===action.id);if(prior){if(!same(prior,action))err('VERSION_IMMUTABLE','审核动作不可修改。');continue}
        if(action.reviewId!==review.id||action.projectId!==b.projectId||action.taskRunId!==review.taskRunId)err('PROJECT_MISMATCH','审核动作不匹配。')
        if(!isString(action.actorId)||!isString(action.idempotencyKey)||!isDate(action.createdAt)||typeof action.comment!=='string'||!(action.outputVersionId===null||isString(action.outputVersionId)))err('VALIDATION_ERROR','审核动作字段无效。')
        await requireAllocated(tx,'approval',action.id,projectScope(b.projectId))
        const existingAction=merged.find(value=>value.idempotencyKey===action.idempotencyKey)
        if(existingAction)err('IDEMPOTENCY_CONFLICT','审核动作幂等键已使用。')
        if(merged.some(value=>['approve','request_changes','reject'].includes(value.decision)))err('INVALID_TRANSITION','审核已存在终结决策。')
        if(!['approve','request_changes','reject'].includes(action.decision))err('VALIDATION_ERROR','审核决策类型无效。')
        const expected=terminalDecision(action.decision)
        if(review.status!==expected)err('INVALID_TRANSITION','审核决策与审核状态不匹配。')
        if(action.decision==='approve'&&action.outputVersionId){
          if(!review.targetAssetId)err('VALIDATION_ERROR','没有审核目标资产时不能关联输出版本。')
          const asset=await tx.get<AggregateRow<AssetData>>('assets',review.targetAssetId!);if(!asset||asset.projectId!==b.projectId||!asset.data.versions.some(version=>version.id===action.outputVersionId))err('PROJECT_MISMATCH','批准输出版本不属于审核资产。')
          const operation=operations.find((value):value is ReviewOperation=>isDecisionOperation(value)&&value.reviewId===review!.id)
          if(operation&&operation.outputVersionId!==action.outputVersionId)err('IDEMPOTENCY_CONFLICT','审批输出版本与审核操作不一致。')
        }
        if(action.decision!=='approve'&&action.outputVersionId!==null)err('VALIDATION_ERROR','非批准动作不能关联输出版本。')
        merged.push(action)
      }
      if(review){
        if(review.status==='committing'&&!operations.some(isDecisionOperation))err('RECOVERY_REQUIRED','committing 状态必须由持久化 ReviewOperation 支持。',b.receipt.operationId)
        if(review.status==='approved'&&!merged.some(action=>action.decision==='approve')||review.status==='changes_requested'&&!merged.some(action=>action.decision==='request_changes')||review.status==='rejected'&&!merged.some(action=>action.decision==='reject'))err('VALIDATION_ERROR','审核终态必须由匹配的不可变动作支持。')
        if(['approved','changes_requested','rejected'].includes(review.status)&&!operations.some(operation=>isDecisionOperation(operation)&&operation.state==='decision_recorded'||isDecisionOperation(operation)&&operation.state==='completed'))err('RECOVERY_REQUIRED','审核决定必须先完成 ReviewOperation 的 decision_recorded 阶段。',b.receipt.operationId)
      }
      for(const operation of operations){
        const historical=!!oldData?.operations?.some(previous=>same(previous,operation))&&['completed','aborted'].includes(operation.state)
        if(isOpenOperation(operation)){
          const taskRows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',operation.taskRunId),owner=taskRows.find(row=>row.data.runs.some(run=>run.id===operation.taskRunId));if(!owner||owner.projectId!==b.projectId)err('PROJECT_MISMATCH','ReviewOpenOperation 必须关联同项目 TaskRun。')
          if(operation.workflowExecutionId){const flow=await tx.get<WorkflowRow>('workflow_executions',operation.workflowExecutionId);if(!flow||flow.projectId!==b.projectId||!flow.data||flow.data.taskRunId!==operation.taskRunId)err('PROJECT_MISMATCH','ReviewOpenOperation Workflow 不匹配。')}
          if(operation.workflowTransitionOperationId){const flows=await tx.getAllFromIndex<WorkflowRow>('workflow_executions','projectId',b.projectId);if(!flows.some(flow=>flow.operations?.some(value=>value.id===operation.workflowTransitionOperationId)))err('DEPENDENCY_INVALID','ReviewOpenOperation WorkflowTransitionOperation 不存在。')}
        }else{
          if((operation.targetAssetId===null)!==(operation.targetVersionId===null)||operation.output&&(!operation.targetAssetId||operation.decision!=='approve'))err('VALIDATION_ERROR','ReviewOperation 资产输出与目标不匹配。')
          if(operation.output){const metadata=await tx.get<{projectId:string;uri:string;actual:unknown}>('material_metadata',operation.output.material.id);if(!metadata||metadata.projectId!==b.projectId||metadata.uri!==operation.output.material.uri)err('PROJECT_MISMATCH','ReviewOperation 输出素材不属于当前项目。');if(!same(metadata!.actual,operation.output.actual))err('VALIDATION_ERROR','ReviewOperation 实际元数据与素材不匹配。')}
          if(operation.targetAssetId){const asset=await tx.get<AggregateRow<AssetData&{specification:import('./domain.ts').AssetSpecification}>>('assets',operation.targetAssetId);if(asset&&asset.projectId!==b.projectId||(!asset||!asset.data.versions.some(version=>version.id===operation.targetVersionId))&&!historical)err('PROJECT_MISMATCH','ReviewOperation 目标 Asset/Version 不匹配。');const runRows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',operation.taskRunId),run=runRows.find(row=>row.data.runs.some(value=>value.id===operation.taskRunId))?.data.runs.find(value=>value.id===operation.taskRunId),snapshot=run?.contextSnapshot.assets.find(item=>item.asset.id===operation.targetAssetId&&item.version.id===operation.targetVersionId);if(!snapshot&&!historical)err('DEPENDENCY_INVALID','审核目标版本不在 TaskRun 执行快照中。');if(operation.specificationSnapshot&&snapshot&&(!same(snapshot.specification,operation.specificationSnapshot)||operation.specificationSnapshot.projectId!==b.projectId||operation.specificationSnapshot.assetId!==operation.targetAssetId))err('VERSION_IMMUTABLE','ReviewOperation 执行时规范快照不匹配。')}
          if(operation.workflowTransitionOperationId){const flows=await tx.getAllFromIndex<WorkflowRow>('workflow_executions','projectId',b.projectId);if(!flows.some(flow=>flow.operations?.some(value=>value.id===operation.workflowTransitionOperationId)))err('DEPENDENCY_INVALID','ReviewOperation WorkflowTransitionOperation 不存在。')}
          if(operation.state==='asset_committed'&&operation.output){const asset=await tx.get<AggregateRow<AssetData>>('assets',operation.targetAssetId!);if(!asset?.data.assetReceipts?.some(receipt=>receipt.outputVersionId===operation.outputVersionId&&receipt.operationId===operation.id))err('RECOVERY_REQUIRED','ReviewOperation 输出版本缺少 AssetOperationReceipt。',operation.id)}
          if(operation.state==='decision_recorded'&&!merged.some(action=>action.idempotencyKey===operation.idempotencyKey&&action.decision===operation.decision))err('RECOVERY_REQUIRED','ReviewOperation 决策尚未写入 ApprovalAction。',operation.id)
          if(operation.outputVersionId&&operation.targetAssetId){const asset=await tx.get<AggregateRow<AssetData>>('assets',operation.targetAssetId);if(asset&&asset.projectId!==b.projectId||(!asset||!asset.data.versions.some(version=>version.id===operation.outputVersionId))&&!historical)err('PROJECT_MISMATCH','ReviewOperation 输出版本不存在于目标 Asset。')}
          if(operation.state==='aborted'){
            const assets=await tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',b.projectId)
            if(assets.some(asset=>asset.data.assetReceipts?.some(receipt=>receipt.operationId===operation.id)))err('RECOVERY_REQUIRED','已有 AssetOperationReceipt 的审核不能中止。',operation.id)
          }
        }
      }
      const data:ReviewData={review,actions:merged,operations},row=createRow(old,b,data,{taskRunId:review?.taskRunId??incomingOperation?.taskRunId});await tx.put('review_records',row);return row.revision
    },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
  })},
 }
}
