import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import type {Page,WriteBatch} from './contract.ts'
import type {TaskRun,WorkflowDefinition,PersistedWorkflowDefinition,WorkflowExecution,WorkflowStartOperation,WorkflowTransitionOperation} from './domain.ts'
import { guardWorkflowWriterVersion, validateWorkflowDraft as validateVersionedGraph } from './workflow-graph.ts'
import {allStores,boundary,createRow,err,isDate,isJson,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,requireProject,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {same} from '../../shared/value-identity.ts'

type DefinitionData={revisions:PersistedWorkflowDefinition[]}
type TaskData={runs:TaskRun[]}
type WorkflowRow=WorkflowExecution|null
type WorkflowOperation=WorkflowStartOperation|WorkflowTransitionOperation
type StoredWorkflowRow=AggregateRow<WorkflowRow>&{operations?:WorkflowOperation[];taskRunId?:string}
const startStates:Record<WorkflowStartOperation['state'],string[]>={prepared:['execution_committed','aborted'],execution_committed:['run_linked'],run_linked:['completed'],completed:[],aborted:[]}
const transitionStates:Record<WorkflowTransitionOperation['state'],string[]>={prepared:['execution_committed','aborted'],execution_committed:['run_synced'],run_synced:['completed'],completed:[],aborted:[]}
const flowTransitions:Record<string,string[]>={pending:['running','cancelled'],running:['paused','awaiting_review','succeeded','failed','cancelled'],paused:['running','cancelled'],awaiting_review:['running','needs_revision','cancelled','failed'],needs_revision:['running','cancelled'],succeeded:[],failed:[],cancelled:[]}
const nodeTransitions:Record<string,string[]>={pending:['running','cancelled'],running:['awaiting_review','succeeded','failed','cancelled'],awaiting_review:['succeeded','failed','cancelled'],succeeded:[],failed:[],cancelled:[]}
const terminal=new Set(['succeeded','failed','cancelled'])
const isDefinition=(value:unknown):value is PersistedWorkflowDefinition=>!!value&&typeof value==='object'&&'nodes'in value&&'edges'in value&&'revision'in value
const isExecution=(value:unknown):value is WorkflowExecution=>!!value&&typeof value==='object'&&'workflowDefinitionId'in value&&'nodeRuns'in value&&'status'in value
const isStartOperation=(value:unknown):value is WorkflowStartOperation=>!!value&&typeof value==='object'&&'definitionSnapshot'in value&&'executionId'in value&&'definitionRevision'in value
const isTransitionOperation=(value:unknown):value is WorkflowTransitionOperation=>!!value&&typeof value==='object'&&'from'in value&&'to'in value&&'payload'in value&&'executionId'in value

function validateGraph(definition:WorkflowDefinition):void{
 if(!Array.isArray(definition.nodes)||!Array.isArray(definition.edges)||new Set(definition.nodes.map(x=>x.id)).size!==definition.nodes.length||new Set(definition.edges.map(x=>x.id)).size!==definition.edges.length)err('VALIDATION_ERROR','Workflow 节点或边无效。')
 const nodes=new Set(definition.nodes.map(x=>x.id)),adj=new Map<string,string[]>()
 for(const node of definition.nodes){if(!isString(node.id)||!isString(node.type)||!isJson(node.parameters))err('VALIDATION_ERROR','节点无效。');adj.set(node.id,[])}
 for(const edge of definition.edges){if(!isString(edge.id)||!nodes.has(edge.from)||!nodes.has(edge.to))err('VALIDATION_ERROR','Workflow 边无效。');adj.get(edge.from)!.push(edge.to)}
 const visiting=new Set<string>(),done=new Set<string>()
 const visit=(id:string):void=>{if(visiting.has(id))err('VALIDATION_ERROR','Workflow 不能包含环。');if(done.has(id))return;visiting.add(id);for(const next of adj.get(id)??[])visit(next);visiting.delete(id);done.add(id)}
 for(const id of nodes)visit(id)
}
const immutableStart=(op:WorkflowStartOperation)=>({...op,state:'prepared' as const})
const immutableTransition=(op:WorkflowTransitionOperation)=>({...op,state:'prepared' as const})

export function createWorkflowRepository(config:RepositoryConfig){
 const {db,context}=config
 return {
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>boundary(async()=>{for(const store of ['workflow_definitions','workflow_executions'] as const){const r=await lookupReceipt(config,store,q);if(!r.ok)return r;if(r.value)return r}return ok(null)}),
  getDefinitionRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<DefinitionData>(config,'workflow_definitions',q),
  getExecutionRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<StoredWorkflowRow>(config,'workflow_executions',q),
  async listDefinitions(q:{projectId:string;cursor?:string}):AsyncResult<Page<PersistedWorkflowDefinition>>{const r=await db.transaction(['workflow_definitions'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<DefinitionData>>('workflow_definitions','projectId',q.projectId));if(!r.ok)return r;const items=r.value.map(row=>row.data.revisions.at(-1)).filter((value):value is PersistedWorkflowDefinition=>!!value).sort((a,b)=>a.id.localeCompare(b.id)).filter(value=>!q.cursor||value.id>q.cursor);return ok({items:items.slice(0,50),nextCursor:items.length>50?items[49].id:null})},
  async listExecutions(q:{projectId:string;cursor?:string}):AsyncResult<Page<WorkflowExecution>>{const r=await db.transaction(['workflow_executions'],'readonly',tx=>tx.getAllFromIndex<StoredWorkflowRow>('workflow_executions','projectId',q.projectId));if(!r.ok)return r;const pending=r.value.find(row=>!row.data);if(pending)return fail(contractError('RECOVERY_REQUIRED','存在尚未完成的 Workflow 启动操作，请检查待恢复日志。',false));const items=r.value.map(row=>row.data!).sort((a,b)=>a.id.localeCompare(b.id)).filter(value=>!q.cursor||value.id>q.cursor);return ok({items:items.slice(0,50),nextCursor:items.length>50?items[49].id:null})},
  async getDefinition(q:{projectId:string;id:string;revision:number}):AsyncResult<PersistedWorkflowDefinition>{const r=await db.transaction(['workflow_definitions'],'readonly',tx=>tx.get<AggregateRow<DefinitionData>>('workflow_definitions',q.id));if(!r.ok)return r;if(!r.value)return fail(contractError('NOT_FOUND','Workflow 定义不存在。',false));if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','Workflow 定义属于其他项目。',false));const definition=r.value.data.revisions.find(value=>value.revision===q.revision);return definition?ok(definition):fail(contractError('NOT_FOUND','Workflow 版本不存在。',false))},
  async getExecution(q:{projectId:string;id:string}):AsyncResult<WorkflowExecution>{const r=await db.transaction(['workflow_executions'],'readonly',tx=>tx.get<StoredWorkflowRow>('workflow_executions',q.id));if(!r.ok)return r;if(!r.value)return fail(contractError('NOT_FOUND','Workflow 执行不存在。',false));if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','Workflow 执行属于其他项目。',false));if(!r.value.data)return fail(contractError('RECOVERY_REQUIRED','Workflow 启动操作已记录但 Execution 尚未提交。',false,{recoveryId:r.value.operations?.find(isStartOperation)?.id}));return ok(r.value.data)},
  async getOperation(q:{projectId:string;operationId:string}):AsyncResult<WorkflowOperation>{const r=await db.transaction(['workflow_executions'],'readonly',tx=>tx.getAllFromIndex<StoredWorkflowRow>('workflow_executions','projectId',q.projectId));if(!r.ok)return r;for(const row of r.value){if(row.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','Workflow 操作属于其他项目。',false));const operation=row.operations?.find(value=>value.id===q.operationId);if(operation)return ok(operation)}return fail(contractError('NOT_FOUND','Workflow 操作不存在。',false))},
  commit(b:WriteBatch<PersistedWorkflowDefinition|WorkflowExecution|WorkflowStartOperation|WorkflowTransitionOperation>):AsyncResult<number>{return boundary(async()=>{
   if(!isString(b.projectId)||!isString(b.aggregateId)||!Array.isArray(b.records)||b.records.length<1||b.records.length>2||b.deleteIds?.length)err('VALIDATION_ERROR','Workflow 批次必须包含一至两条定义、执行或操作记录。')
   const held=config.guard.check(context,projectScope(b.projectId));if(!held.ok)return held
   const definitions=b.records.filter(isDefinition),executions=b.records.filter(isExecution),starts=b.records.filter(isStartOperation),transitions=b.records.filter(isTransitionOperation)
   if(definitions.length){
    if(b.records.length!==1)err('VALIDATION_ERROR','Workflow 定义不能与执行操作混合提交。')
    return db.transaction(allStores,'readwrite',async tx=>{
      await requireProject(tx,b.projectId)
      const definition=definitions[0],old=await tx.get<AggregateRow<DefinitionData>>('workflow_definitions',b.aggregateId),again=replay(old,b);if(again!==null)return again
      await requireJournal(tx,b.receipt,b.projectId,'workflow_definitions',b.aggregateId)
      const previous=old?.data.revisions.at(-1)
      const versionGuard=guardWorkflowWriterVersion(previous??null,definition,2);if(!versionGuard.ok)return err(versionGuard.error.code,versionGuard.error.message)
      const workflowOutputs=versionGuard.value.definition.workflowOutputs
      if(definition.id!==b.aggregateId||definition.projectId!==b.projectId||!isString(definition.name)||!isDate(definition.createdAt)||!Number.isInteger(definition.revision)||definition.revision!==(old?.data.revisions.length??0)+1)err('VALIDATION_ERROR','Workflow 定义版本无效。')
      if ('schemaVersion' in definition && definition.schemaVersion === 2) {
        const report = validateVersionedGraph(definition)
        if (!report.structurallyValid || report.issues.some(issue => ['UNKNOWN_NODE_TYPE','REGISTRY_VERSION_MISMATCH','NODE_SCHEMA_MISMATCH'].includes(issue.errorCode))) err('VALIDATION_ERROR','Invalid versioned graph or registry manifest.')
      } else validateGraph(definition as WorkflowDefinition)
      if(!old)await requireAllocated(tx,'workflow_definition',definition.id,projectScope(b.projectId))
      for(const node of definition.nodes)if(!previous?.nodes.some(value=>value.id===node.id))await requireAllocated(tx,'workflow_node',node.id,projectScope(b.projectId))
      for(const edge of definition.edges)if(!previous?.edges.some(value=>value.id===edge.id))await requireAllocated(tx,'workflow_edge',edge.id,projectScope(b.projectId))
      const persistedDefinition=workflowOutputs?{...definition,workflowOutputs}:definition
      const row=createRow(old,b,{revisions:[...(old?.data.revisions??[]),persistedDefinition]});await tx.put('workflow_definitions',row);return row.revision
    },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
   }
   if(starts.length>1||transitions.length>1||starts.length+transitions.length>1||executions.length>1||b.records.length!==starts.length+transitions.length+executions.length)err('VALIDATION_ERROR','Workflow 执行批次类型无效。')
   const operation=starts[0]??transitions[0],execution=executions[0]??null
   if(!operation&&!execution)err('VALIDATION_ERROR','缺少 Workflow 执行或恢复操作。')
   const aggregateId=operation?.executionId??execution!.id
   if(aggregateId!==b.aggregateId)err('PROJECT_MISMATCH','Workflow 批次目标 ID 不匹配。')
   return db.transaction(allStores,'readwrite',async tx=>{
    await requireProject(tx,b.projectId)
    const old=await tx.get<StoredWorkflowRow>('workflow_executions',b.aggregateId),again=replay(old,b);if(again!==null)return again
    await requireJournal(tx,b.receipt,b.projectId,'workflow_executions',b.aggregateId)
    const previousOperations=old?.operations??[],operations=[...previousOperations]
    if(operation){
      if(operation.projectId!==b.projectId||!isString(operation.id)||!isString(operation.idempotencyKey)||!isString(operation.payloadHash)||!isDate(operation.createdAt))err('VALIDATION_ERROR','Workflow 操作无效。')
      await requireAllocated(tx,'operation',operation.id,projectScope(b.projectId))
      const prior=operations.find(value=>value.id===operation.id)
      if(prior&&!same(prior,operation)){
        if(isStartOperation(prior)&&isStartOperation(operation)){
          if(!same(immutableStart(prior),immutableStart(operation))||!startStates[prior.state].includes(operation.state))err('INVALID_TRANSITION','Workflow Start 操作状态无效或输入已变化。')
        }else if(isTransitionOperation(prior)&&isTransitionOperation(operation)){
          if(!same(immutableTransition(prior),immutableTransition(operation))||!transitionStates[prior.state].includes(operation.state))err('INVALID_TRANSITION','Workflow Transition 操作状态无效或输入已变化。')
        }else err('IDEMPOTENCY_CONFLICT','Workflow 操作 ID 类型冲突。')
        operations[operations.findIndex(value=>value.id===operation.id)]=operation
      }else if(!prior){
        if(operation.state!=='prepared')err('INVALID_TRANSITION','新 Workflow 操作必须从 prepared 开始。')
        const siblings=await tx.getAllFromIndex<StoredWorkflowRow>('workflow_executions','projectId',b.projectId)
        if(siblings.some(row=>row.operations?.some(value=>value.idempotencyKey===operation.idempotencyKey)))err('IDEMPOTENCY_CONFLICT','Workflow 操作幂等键已用于其他执行。')
        operations.push(operation)
      }
    }
    const start=isStartOperation(operation)?operation:operations.find(isStartOperation)
    const transition=isTransitionOperation(operation)?operation:undefined
    let data=old?.data??null
    if(start){
      if(start.executionId!==b.aggregateId||!isString(start.taskRunId)||!isString(start.definitionId)||!Number.isInteger(start.definitionRevision)||!Array.isArray(start.nodeRuns)||!startStates[start.state])err('VALIDATION_ERROR','WorkflowStartOperation 输入无效。')
      const startTaskRows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',start.taskRunId),startTask=startTaskRows.find(row=>row.data.runs.some(value=>value.id===start.taskRunId)),startRun=startTask?.data.runs.find(value=>value.id===start.taskRunId)
      const startDefinition=await tx.get<AggregateRow<DefinitionData>>('workflow_definitions',start.definitionId),selectedDefinition=startDefinition?.data.revisions.find(value=>value.revision===start.definitionRevision)
      if(!startTask||startTask.projectId!==b.projectId||!startRun||!same(startRun.contextSnapshot,start.contextSnapshot)||!startDefinition||startDefinition.projectId!==b.projectId||!selectedDefinition||!same(selectedDefinition,start.definitionSnapshot))err('PROJECT_MISMATCH','WorkflowStartOperation 的 TaskRun、Definition 或快照不匹配。')
      if(!old?.data&&(!startRun||startRun.status!=='running'))err('INVALID_TRANSITION','创建 WorkflowExecution 前，TaskRun 必须保持运行中。')
      if(start.nodeRuns.some(node=>node.executionId!==start.executionId||!start.definitionSnapshot.nodes.some(item=>item.id===node.nodeId)||node.status!=='pending'||!Number.isInteger(node.attempts)||node.attempts<1))err('VALIDATION_ERROR','WorkflowStartOperation 节点快照无效。')
      for(const node of start.nodeRuns)await requireAllocated(tx,'workflow_node_run',node.id,projectScope(b.projectId))
    }
    if(transition){
      const existing=old?.data
      if(!existing)err('INVALID_TRANSITION','WorkflowTransitionOperation 必须关联已提交的 Execution。')
      if(transition.executionId!==b.aggregateId||transition.projectId!==b.projectId||transition.taskRunId!==existing!.taskRunId)err('PROJECT_MISMATCH','WorkflowTransitionOperation 与 Execution 归属不匹配。')
      const priorTransition=old?.operations?.find((value):value is WorkflowTransitionOperation=>isTransitionOperation(value)&&value.id===transition.id)
      if(!priorTransition&&transition.from!==existing!.status)err('REVISION_CONFLICT','WorkflowTransitionOperation 起始状态已变化。')
      if(priorTransition&&(!same(immutableTransition(priorTransition),immutableTransition(transition))||!transitionStates[priorTransition.state].includes(transition.state)))err('INVALID_TRANSITION','WorkflowTransitionOperation 状态或不可变输入无效。')
      if(!flowTransitions[transition.from]?.includes(transition.to))err('INVALID_TRANSITION','WorkflowTransitionOperation 目标状态无效。')
      if('nodeRunId'in transition.payload){
        const payload=transition.payload,node=existing!.nodeRuns.find(value=>value.id===payload.nodeRunId)
        if(!node||node.status!==payload.expectedStatus||nodeTransitions[node.status]?.includes(payload.status)!==true)err('INVALID_TRANSITION','WorkflowTransitionOperation 节点状态无效。')
      }
    }
    if(execution){
      const previous=data
      const taskRows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',execution.taskRunId),task=taskRows.find(row=>row.data.runs.some(run=>run.id===execution.taskRunId)),run=task?.data.runs.find(value=>value.id===execution.taskRunId)
      if(!isString(execution.id)||execution.id!==b.aggregateId||execution.projectId!==b.projectId||!isString(execution.taskRunId)||!flowTransitions[execution.status]||!Array.isArray(execution.nodeRuns)||!isDate(execution.createdAt)||(execution.completedAt!==null&&!isDate(execution.completedAt)))err('VALIDATION_ERROR','Workflow 执行无效。')
      if(!task||task.projectId!==b.projectId||!run)err('PROJECT_MISMATCH','Workflow 必须关联同项目 TaskRun。')
      const definition=await tx.get<AggregateRow<DefinitionData>>('workflow_definitions',execution.workflowDefinitionId),revision=definition?.data.revisions.find(value=>value.revision===execution.workflowRevision)
      if(!definition||definition.projectId!==b.projectId||!revision||!same(revision,execution.definitionSnapshot)||!same(execution.contextSnapshot,run!.contextSnapshot))err('PROJECT_MISMATCH','执行定义或上下文快照不匹配。')
      if(!['pending','cancelled'].includes(execution.status)&&!run!.workflowExecutionIds.includes(execution.id))err('INVALID_TRANSITION','Workflow Execution 必须先关联到 TaskRun 才能执行。')
      if(!previous){
        for(const item of execution.contextSnapshot.assets){const asset=await tx.get<AggregateRow<{versions:{id:string}[]}>>('assets',item.asset.id);if(!asset||asset.projectId!==b.projectId||!asset.data.versions.some(version=>version.id===item.version.id))err('DEPENDENCY_INVALID','新工作流输入引用的资产版本不存在。')}
        if(!start||start.state!=='execution_committed'||start.taskRunId!==execution.taskRunId||start.definitionId!==execution.workflowDefinitionId||start.definitionRevision!==execution.workflowRevision||!same(start.definitionSnapshot,execution.definitionSnapshot)||!same(start.contextSnapshot,execution.contextSnapshot)||!same(start.nodeRuns,execution.nodeRuns))err('RECOVERY_REQUIRED','新 Workflow Execution 必须与已提交的 WorkflowStartOperation 一致。',operation?.id)
        if(execution.status!=='pending'||run!.status!=='running')err('INVALID_TRANSITION','新 Workflow 必须属于运行中的 TaskRun。')
        await requireAllocated(tx,'workflow_execution',execution.id,projectScope(b.projectId))
        const siblings=await tx.getAllFromIndex<StoredWorkflowRow>('workflow_executions','taskRunId',execution.taskRunId)
        if(siblings.some(row=>row.data&&!terminal.has(row.data.status)))err('INVALID_TRANSITION','该 TaskRun 已有未终结 Workflow。')
      }else{
        if(previous.status!==execution.status&&!flowTransitions[previous.status]?.includes(execution.status))err('INVALID_TRANSITION','Workflow 状态转换无效。')
        if(terminal.has(previous.status)&&!same(previous,execution))err('INVALID_TRANSITION','终态 Workflow 不可修改。')
        if(previous.taskRunId!==execution.taskRunId||previous.workflowDefinitionId!==execution.workflowDefinitionId||previous.workflowRevision!==execution.workflowRevision||!same(previous.definitionSnapshot,execution.definitionSnapshot)||!same(previous.contextSnapshot,execution.contextSnapshot))err('VERSION_IMMUTABLE','Workflow 执行快照不可修改。')
        if(previous.nodeRuns.some(node=>!execution.nodeRuns.some(value=>value.id===node.id)))err('VERSION_IMMUTABLE','节点历史不可删除。')
      }
      if(start?.state==='aborted'&&(execution||old?.data))err('RECOVERY_REQUIRED','已创建 Execution 的 Start 操作不能中止。',start.id)
      if(transition){
        if(transition.taskRunId!==execution.taskRunId||transition.from!==(previous?.status??transition.from)||transition.to!==execution.status||transition.state!=='execution_committed')err('INVALID_TRANSITION','WorkflowTransitionOperation 与 Execution 状态不匹配。')
      }
      const ids=new Set<string>()
      for(const node of execution.nodeRuns){
        if(!isString(node.id)||ids.has(node.id)||node.executionId!==execution.id||!execution.definitionSnapshot.nodes.some(value=>value.id===node.nodeId)||!nodeTransitions[node.status]||!Number.isInteger(node.attempts)||node.attempts<1||!Array.isArray(node.inputRefs)||!Array.isArray(node.outputRefs)||node.inputRefs.some(ref=>!isString(ref))||node.outputRefs.some(ref=>!isString(ref))||node.error!==null&&typeof node.error!=='string')err('VALIDATION_ERROR','节点运行无效。');ids.add(node.id)
        const before=previous?.nodeRuns.find(value=>value.id===node.id)
        if(!before){await requireAllocated(tx,'workflow_node_run',node.id,projectScope(b.projectId));if(node.status!=='pending'||node.attempts!==execution.nodeRuns.filter(value=>value.nodeId===node.nodeId&&value.attempts<=node.attempts).length)err('INVALID_TRANSITION','节点尝试顺序无效。')}
        else{if(before.nodeId!==node.nodeId||before.executionId!==node.executionId||before.attempts!==node.attempts||!same(before.inputRefs,node.inputRefs))err('VERSION_IMMUTABLE','节点尝试输入不可修改。');if(before.status!==node.status&&!nodeTransitions[before.status]?.includes(node.status))err('INVALID_TRANSITION','节点状态转换无效。');if(terminal.has(before.status)&&!same(before,node))err('VERSION_IMMUTABLE','终态节点不可修改。')}
      }
      data=execution
    }else if(!old&&!start)err('VALIDATION_ERROR','缺少 WorkflowStartOperation。')
    const row=createRow(old,b,data,{operations,taskRunId:operation?.taskRunId??data?.taskRunId,definitionId:operation&&isStartOperation(operation)?operation.definitionId:undefined}) as StoredWorkflowRow
    await tx.put('workflow_executions',row);return row.revision
   },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
  })},
 }
}
