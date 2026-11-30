import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import type {Page,WriteBatch} from './contract.ts'
import type {AgentPlan,Asset,AssetVersion,DeepReadonly,ExecutionContextSnapshot,Task,TaskRun} from './domain.ts'
import {allStores,boundary,createRow,err,isDate,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,requireProject,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {same} from '../../shared/value-identity.ts'
type TaskData={task:Task;plan:AgentPlan;runs:TaskRun[]}
type AssetData={asset:Asset;versions:AssetVersion[]}
type CanvasData={objects:{id:string}[]}
type WorkflowData={projectId:string;taskRunId:string;status:string}
const transitions:Record<string,string[]>={pending:['planning','running','cancelled'],planning:['running','awaiting_approval','cancelled','failed'],awaiting_approval:['running','cancelled','failed'],running:['awaiting_approval','paused','succeeded','cancelled','failed'],paused:['running','cancelled'],succeeded:[],failed:[],cancelled:[]}
const stepTransitions:Record<string,string[]>={pending:['running','cancelled'],running:['awaiting_approval','succeeded','failed','cancelled'],awaiting_approval:['running','succeeded','failed','cancelled'],succeeded:[],failed:[],cancelled:[]}
const terminal=new Set(['succeeded','failed','cancelled'])
export function createTaskRepository(config:RepositoryConfig){
 const {db,context}=config
 return {
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>lookupReceipt<TaskData>(config,'tasks',q),
  getRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<TaskData>(config,'tasks',q),
  async get(q:{projectId:string;taskId:string}):AsyncResult<TaskData>{const r=await db.transaction(['tasks'],'readonly',tx=>tx.get<AggregateRow<TaskData>>('tasks',q.taskId));if(!r.ok)return r;if(!r.value)return fail(contractError('NOT_FOUND','任务不存在。',false));return r.value.projectId===q.projectId?ok(r.value.data):fail(contractError('PROJECT_MISMATCH','任务属于其他项目。',false))},
  async getRun(q:{projectId:string;runId:string}):AsyncResult<TaskRun>{const r=await db.transaction(['tasks'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',q.runId));if(!r.ok)return r;const row=r.value.find(x=>x.data.runs.some(run=>run.id===q.runId));if(!row)return fail(contractError('NOT_FOUND','任务运行不存在。',false));if(row.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','任务运行属于其他项目。',false));return ok(row.data.runs.find(run=>run.id===q.runId)!)},
  async list(q:{projectId:string;cursor?:string}):AsyncResult<Page<Task>>{const r=await db.transaction(['tasks'],'readonly',tx=>tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','projectId',q.projectId));if(!r.ok)return r;const items=r.value.map(x=>x.data.task).sort((a,b)=>a.id.localeCompare(b.id)).filter(x=>!q.cursor||x.id>q.cursor);return ok({items:items.slice(0,50),nextCursor:items.length>50?items[49].id:null})},
  commit(b:WriteBatch<Task|AgentPlan|TaskRun>):AsyncResult<number>{return boundary(async()=>{
   if(!isString(b.projectId)||!isString(b.aggregateId)||!Array.isArray(b.records)||b.deleteIds?.length)err('VALIDATION_ERROR','任务批次无效。')
   const held=config.guard.check(context,projectScope(b.projectId));if(!held.ok)return held
   return db.transaction(allStores,'readwrite',async tx=>{
    const old=await tx.get<AggregateRow<TaskData>>('tasks',b.aggregateId),again=replay(old,b);if(again!==null)return again
    await requireProject(tx,b.projectId);await requireJournal(tx,b.receipt,b.projectId,'tasks',b.aggregateId)
    const tasks=b.records.filter((x):x is Task=>'intent'in x),plans=b.records.filter((x):x is AgentPlan=>'workflowSelection'in x),runs=b.records.filter((x):x is TaskRun=>'runNumber'in x)
    if(tasks.length>1||plans.length>1||tasks.length+plans.length+runs.length!==b.records.length)err('VALIDATION_ERROR','任务记录类型无效。')
    const task=tasks[0]??old?.data.task,plan=plans[0]??old?.data.plan;if(!task||!plan)return err('VALIDATION_ERROR','缺少任务或计划。')
    if(task.id!==b.aggregateId||task.projectId!==b.projectId||plan.projectId!==b.projectId||plan.taskId!==task.id||task.planId!==plan.id||!isString(task.intent)||!Array.isArray(task.runIds)||!Array.isArray(plan.steps)||!task.creationContextSnapshot)err('VALIDATION_ERROR','任务关联无效。')
    if(!old){await requireAllocated(tx,'task',task.id,projectScope(b.projectId));await requireAllocated(tx,'plan',plan.id,projectScope(b.projectId))}
    if(old&&(!same(task.creationContextSnapshot,old.data.task.creationContextSnapshot)||!same(task.source,old.data.task.source)||task.id!==old.id))err('VERSION_IMMUTABLE','任务来源或创建快照不可修改。')
    if(old&&old.data.plan.status==='confirmed'&&!same(old.data.plan,plan))err('VERSION_IMMUTABLE','已确认计划不可修改。')
    const validateSnapshot=async(snapshot:DeepReadonly<ExecutionContextSnapshot>,historical:boolean)=>{
      if(!snapshot||snapshot.projectId!==b.projectId||snapshot.project?.id!==b.projectId||snapshot.context?.projectId!==b.projectId||snapshot.project.currentContextId!==snapshot.context.id||snapshot.project.currentGameSpecId!==(snapshot.gameSpecification?.id??null)||snapshot.gameSpecification&&snapshot.gameSpecification.projectId!==b.projectId||!Array.isArray(snapshot.assets)||!isString(snapshot.id))err('PROJECT_MISMATCH','执行快照项目不匹配。')
      await requireAllocated(tx,'snapshot',snapshot.id,projectScope(b.projectId))
      if(snapshot.canvasSource){const object=snapshot.canvasSource.object;if(!object||object.projectId!==b.projectId||object.documentId!==task.source.canvasDocumentId||object.id!==task.source.canvasObjectId||!isDate(snapshot.canvasSource.capturedAt))err('PROJECT_MISMATCH','画布来源快照不属于任务项目。');if(!old){const canvas=await tx.get<AggregateRow<{objects:unknown[]}>>('canvas_documents',object.documentId);if(!canvas||canvas.projectId!==b.projectId||!canvas.data.objects.some(item=>same(item,object)))err('VALIDATION_ERROR','画布来源快照必须与创建时对象一致。')}}
      for(const item of snapshot.assets){if(item.asset.projectId!==b.projectId||item.specification.projectId!==b.projectId||item.version.projectId!==b.projectId||item.specification.assetId!==item.asset.id||item.version.assetId!==item.asset.id)err('PROJECT_MISMATCH','快照资产项目不匹配。');const asset=await tx.get<AggregateRow<AssetData>>('assets',item.asset.id);if(asset&&asset.projectId!==b.projectId)err('PROJECT_MISMATCH','快照资产属于其他项目。');if((!asset||!asset.data.versions.some(v=>v.id===item.version.id&&same(v,item.version)))&&!historical)err('VALIDATION_ERROR','快照资产版本不存在。')}
    }
    await validateSnapshot(task.creationContextSnapshot,!!old&&same(task.creationContextSnapshot,old.data.task.creationContextSnapshot))
    const validateArtifact=async(ref:{kind:string;id:string},historical:boolean)=>{
      if(!ref||!isString(ref.id))err('VALIDATION_ERROR','产物引用无效。')
      if(ref.kind==='asset_version'){
        const rows=await tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',b.projectId)
        if(!rows.some(row=>row.data.versions.some(version=>version.id===ref.id))&&!historical)err('DEPENDENCY_INVALID','TaskRun 引用的 AssetVersion 不属于当前项目。')
      }else if(ref.kind==='canvas_object'){
        const rows=await tx.getAllFromIndex<AggregateRow<CanvasData>>('canvas_documents','projectId',b.projectId)
        if(!rows.some(row=>row.data.objects.some(object=>object.id===ref.id))&&!historical)err('DEPENDENCY_INVALID','TaskRun 引用的 CanvasObject 不属于当前项目。')
      }else if(ref.kind==='build')err('DEPENDENCY_INVALID','当前阶段没有 BuildRun 仓储，不能验证构建产物引用。')
      else err('VALIDATION_ERROR','产物引用类型无效。')
    }
    const validateSource=async(source:Task['source'])=>{
      if(!source||!['manual','canvas','task','workflow','legacy'].includes(source.kind))err('VALIDATION_ERROR','任务来源无效。')
      if(source.canvasDocumentId||source.canvasObjectId){const documentId=source.canvasDocumentId,objectId=source.canvasObjectId;if(!documentId||!objectId)err('VALIDATION_ERROR','画布来源必须同时包含文档和对象。');const canvas=await tx.get<AggregateRow<CanvasData>>('canvas_documents',documentId!);if(!canvas||canvas.projectId!==b.projectId||(!canvas.data.objects.some(object=>object.id===objectId)&&(!old||!same(source,old.data.task.source))))err('PROJECT_MISMATCH','任务画布来源不属于当前项目。')}
      if(source.taskRunId){const rows=await tx.getAllFromIndex<AggregateRow<TaskData>>('tasks','runIds',source.taskRunId);const owner=rows.find(row=>row.data.runs.some(run=>run.id===source.taskRunId));if(!owner||owner.projectId!==b.projectId||source.taskId&&owner.id!==source.taskId)err('PROJECT_MISMATCH','任务来源 Run 不属于当前项目。')}
      if(source.workflowExecutionId){const flow=await tx.get<AggregateRow<WorkflowData|null>>('workflow_executions',source.workflowExecutionId);if(!flow||flow.projectId!==b.projectId||!flow.data||(source.taskRunId&&flow.data.taskRunId!==source.taskRunId))err('PROJECT_MISMATCH','任务 Workflow 来源不属于当前项目。')}
    }
    await validateSource(task.source)
    if(plan.workflowSelection&&plan.workflowSelection.projectId!==b.projectId)err('PROJECT_MISMATCH','计划 Workflow 选择属于其他项目。')
    if(plan.workflowSelection){const definition=await tx.get<AggregateRow<{revisions:{revision:number}[]}>>('workflow_definitions',plan.workflowSelection.id);if(!definition||definition.projectId!==b.projectId||!definition.data.revisions.some(item=>item.revision===plan.workflowSelection!.revision))err('DEPENDENCY_INVALID','计划 Workflow 版本不存在。')}
    for(const step of plan.steps){if(!isString(step.id)||!isString(step.title))err('VALIDATION_ERROR','计划步骤无效。');await requireAllocated(tx,'plan_step',step.id,projectScope(b.projectId))}
    const merged=new Map((old?.data.runs??[]).map(v=>[v.id,v]))
    for(const run of runs){
      const before=merged.get(run.id)
      if(!isString(run.id)||run.projectId!==b.projectId||run.taskId!==task.id||!Number.isInteger(run.runNumber)||run.runNumber<1||!transitions[run.status]||!Array.isArray(run.steps)||!Array.isArray(run.logs)||!Array.isArray(run.workflowExecutionIds)||!Array.isArray(run.artifactRefs)||run.planSnapshot?.taskId!==task.id||run.planSnapshot.projectId!==b.projectId||run.planSnapshot.status!=='confirmed'||!Number.isInteger(run.planSnapshot.revision)||!isString(run.contextSnapshot?.id))err('VALIDATION_ERROR','TaskRun 无效。')
      for(const step of run.steps)if(!isString(step.id)||step.runId!==run.id||!Number.isInteger(step.sequence)||step.sequence<1||!isString(step.title)||!['pending','running','awaiting_approval','succeeded','failed','cancelled'].includes(step.status)||!Array.isArray(step.inputRefs)||!Array.isArray(step.outputRefs))err('VALIDATION_ERROR','TaskStep 结构无效。')
      if(new Set(run.steps.map(step=>step.sequence)).size!==run.steps.length||new Set(run.steps.map(step=>step.id)).size!==run.steps.length)err('VALIDATION_ERROR','TaskStep 序号和 ID 必须唯一。')
      if(run.steps.length!==run.planSnapshot.steps.length||run.steps.some((step,index)=>step.sequence!==index+1||step.title!==run.planSnapshot.steps[index]?.title))err('VALIDATION_ERROR','TaskStep 必须与固定的 AgentPlan 步骤对应。')
      for(const log of run.logs)if(!isString(log.id)||log.runId!==run.id||!isDate(log.at)||!isString(log.message)||!['info','warning','error'].includes(log.level))err('VALIDATION_ERROR','RunLog 结构无效。')
      await validateSnapshot(run.contextSnapshot,!!before&&same(before.contextSnapshot,run.contextSnapshot))
      if(!before&&!same(run.contextSnapshot.canvasSource??null,task.creationContextSnapshot.canvasSource??null))err('VALIDATION_ERROR','TaskRun 画布来源快照必须继承任务创建快照。')
      await validateSource(task.source)
      if(run.contextSnapshot.id===task.creationContextSnapshot.id)err('VALIDATION_ERROR','TaskRun 必须使用独立的执行上下文快照 ID。')
      const oldRefs=before&&terminal.has(before.status)?[...before.artifactRefs,...before.steps.flatMap(step=>[...step.inputRefs,...step.outputRefs])]:[]
      for(const ref of run.artifactRefs)await validateArtifact(ref,oldRefs.some(value=>same(value,ref)))
      for(const step of run.steps)for(const ref of [...step.inputRefs,...step.outputRefs])await validateArtifact(ref,oldRefs.some(value=>same(value,ref)))
      for(const executionId of run.workflowExecutionIds){const flow=await tx.get<AggregateRow<WorkflowData|null>>('workflow_executions',executionId);if(!flow||flow.projectId!==b.projectId||!flow.data||flow.data.taskRunId!==run.id)err('PROJECT_MISMATCH','TaskRun WorkflowExecution 关联不属于当前项目或 Run。')}
      if(run.status==='succeeded'){
        if(run.steps.some(step=>step.status!=='succeeded'))err('INVALID_TRANSITION','TaskRun 仍有未成功完成的步骤。')
        const executions=await tx.getAllFromIndex<AggregateRow<WorkflowData|null>>('workflow_executions','taskRunId',run.id)
        if(executions.some(flow=>flow.projectId!==b.projectId||!flow.data||!terminal.has((flow.data as WorkflowData).status??'')))err('INVALID_TRANSITION','TaskRun 仍有关联的未终结 WorkflowExecution。')
      }
      if(!before){if(task.source.canvasDocumentId&&task.source.canvasObjectId){const canvas=await tx.get<AggregateRow<CanvasData>>('canvas_documents',task.source.canvasDocumentId);if(!canvas?.data.objects.some(object=>object.id===task.source.canvasObjectId))err('DEPENDENCY_INVALID','来源对象已删除，不能启动新的任务运行。')}await requireAllocated(tx,'task_run',run.id,projectScope(b.projectId));if(run.status!=='pending'||plan.status!=='confirmed'||!same(run.planSnapshot,plan)||run.runNumber!==merged.size+1||[...merged.values()].some(x=>!terminal.has(x.status)))err('INVALID_TRANSITION','不能创建该 TaskRun。')}
      else{
       if(before.runNumber!==run.runNumber||!same(before.planSnapshot,run.planSnapshot)||!same(before.contextSnapshot,run.contextSnapshot)||!same(before.budgetSnapshot,run.budgetSnapshot)||before.createdAt!==run.createdAt)err('VERSION_IMMUTABLE','运行快照不可修改。')
       if(before.status!==run.status&&!transitions[before.status]?.includes(run.status))err('INVALID_TRANSITION','TaskRun 状态转换无效。')
       if(terminal.has(before.status)&&!same(before,run))err('INVALID_TRANSITION','终态 TaskRun 不可修改。')
       if(before.logs.some((log,i)=>!same(log,run.logs[i]))||before.workflowExecutionIds.some(id=>!run.workflowExecutionIds.includes(id)))err('VERSION_IMMUTABLE','运行历史不可删除或覆盖。')
       for(const previousStep of before.steps){const next=run.steps.find(step=>step.id===previousStep.id);if(!next)err('VERSION_IMMUTABLE','TaskStep 历史不可删除。');if(previousStep.runId!==next!.runId||previousStep.sequence!==next!.sequence||previousStep.title!==next!.title||!same(previousStep.inputRefs,next!.inputRefs)||previousStep.outputRefs.some(ref=>!next!.outputRefs.some(value=>same(ref,value))))err('VERSION_IMMUTABLE','TaskStep 输入及产物历史不可覆盖。');if(previousStep.status!==next!.status&&!stepTransitions[previousStep.status]?.includes(next!.status))err('INVALID_TRANSITION','TaskStep 状态转换无效。');if(terminal.has(previousStep.status)&&!same(previousStep,next))err('INVALID_TRANSITION','终态 TaskStep 不可修改。')}
      }
      if(new Set(run.logs.map(log=>log.id)).size!==run.logs.length)err('VALIDATION_ERROR','RunLog ID 必须唯一。')
      for(const log of run.logs)if(!before?.logs.some(oldLog=>oldLog.id===log.id))await requireAllocated(tx,'log',log.id,projectScope(b.projectId))
      for(const step of run.steps)if(!before?.steps.some(oldStep=>oldStep.id===step.id))await requireAllocated(tx,'step',step.id,projectScope(b.projectId))
      merged.set(run.id,run)
    }
    if(task.runIds.length!==merged.size||new Set(task.runIds).size!==merged.size||task.runIds.some(id=>!merged.has(id))||task.latestRunId!==(task.runIds.at(-1)??null))err('VALIDATION_ERROR','任务运行索引无效。')
    const data={task,plan,runs:task.runIds.map(id=>merged.get(id)!)};const row=createRow(old,b,data,{runIds:task.runIds});await tx.put('tasks',row);return row.revision
   },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
  })},
 }
}
