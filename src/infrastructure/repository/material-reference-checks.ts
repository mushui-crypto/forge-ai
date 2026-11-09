import { key, scopeKey } from '../identity/persistent-id-generator.ts'
import { contractError, fail, type AsyncResult } from '../result/result.ts'
import { DatabaseManager, StorageFailure, type Store, type TransactionAccess } from '../database/database.ts'
import type { LockContext, WriteGuard } from '../concurrency/lock-types.ts'
import { projectScope, type AggregateRow } from './shared.ts'

type JournalRow = { operationKey:string; scopeKey:string; operation:{id:string;projectId:string|null;targetProjectId:string;commandScope:{kind:'global'|'project';projectId?:string};state:string;targets:{repository:string;aggregateId:string}[];input:unknown} }
type MaterialRefValue = { id:string; uri:string }
type AssetData = { versions:{material:MaterialRefValue}[] }
type CanvasData = { objects:{content:unknown}[] }
type ReviewData = { operations?:{output:{material:MaterialRefValue}|null}[] }

function includesMaterial(value:unknown, materialId:string):boolean {
  if(Array.isArray(value)) return value.some(item=>includesMaterial(item,materialId))
  if(!value || typeof value!=='object') return false
  const record=value as Record<string,unknown>
  if(record.id===materialId && typeof record.uri==='string' && record.uri.startsWith('forge-material:///')) return true
  return Object.values(record).some(item=>includesMaterial(item,materialId))
}

/** Conservative scan used inside the same readwrite transaction as permanent cleanup. */
export async function hasMaterialReferenceInTransaction(tx:TransactionAccess,materialId:string,excludedOperationId:string):Promise<boolean>{
  for(const store of ['assets','canvas_documents','tasks','workflow_definitions','workflow_executions','review_records'] as const){
    const rows=await tx.getAll<AggregateRow<unknown>>(store)
    for(const row of rows){
      if(!row||typeof row.projectId!=='string'||!row.data||typeof row.data!=='object')throw new StorageFailure(contractError('CORRUPT_DATA','无法确认业务引用完整性；保留素材。',false))
      if(includesMaterial(row.data,materialId))return true
    }
  }
  for(const row of await tx.getAll<AggregateRow<import('./domain.ts').ExportRecord>>('export_records')){if(!row?.data||!['prepared','generating','failed','ready'].includes(row.data.status))throw new StorageFailure(contractError('CORRUPT_DATA','导出引用损坏；保留素材。',false));if(row.data.status!=='ready'&&includesMaterial(row.data.sourceSnapshot,materialId))return true}
  for(const row of await tx.getAll<JournalRow>('operation_journal')){
    const op=row?.operation
    if(!op||typeof op.id!=='string'||!['prepared','domain_committed','completed','aborted'].includes(op.state))throw new StorageFailure(contractError('CORRUPT_DATA','操作日志损坏；保留素材。',false))
    if(op.id!==excludedOperationId&&['prepared','domain_committed'].includes(op.state)&&includesMaterial(op.input,materialId))return true
  }
  return false
}

/** Creates the production read-only checks required by MaterialStorage.pin/deleteTemporary. */
export function createMaterialReferenceChecks(config:{db:DatabaseManager;guard:WriteGuard;context:LockContext}) {
  const {db,guard,context}=config
  return {
    async journalCheck(projectId:string, operationId:string, materialId:string):AsyncResult<boolean> {
      const scope=projectScope(projectId),permission=guard.check(context,scope)
      if(!permission.ok) return permission
      const result=await db.transaction(['operation_journal'],'readonly',tx=>tx.get<JournalRow>('operation_journal',key(scopeKey(scope),operationId)))
      if(!result.ok) return result
      const row=result.value
      if(!row) return fail(contractError('RECOVERY_REQUIRED','素材操作缺少对应的项目操作日志。',false,{recoveryId:operationId}))
      const op=row.operation
      if(row.scopeKey!==scopeKey(scope)||op.id!==operationId||op.commandScope?.kind!=='project'||op.commandScope.projectId!==projectId||op.projectId!==projectId||op.targetProjectId!==projectId)
        return fail(contractError('PROJECT_MISMATCH','素材操作日志的项目归属不匹配。',false,{recoveryId:operationId}))
      if(!['prepared','domain_committed'].includes(op.state)) return fail(contractError('INVALID_TRANSITION','素材操作日志当前状态不允许固定素材。',false,{recoveryId:operationId}))
      const declared=op.targets?.some(target=>target.repository==='material'&&target.aggregateId===materialId)
      if(!declared&&!includesMaterial(op.input,materialId)) return fail(contractError('PROJECT_MISMATCH','操作日志未声明该素材。',false,{recoveryId:operationId}))
      return {ok:true,value:true}
    },
    async referenceCheck(projectId:string, materialId:string):AsyncResult<boolean> {
      const permission=guard.check(context,projectScope(projectId))
      if(!permission.ok) return permission
      const stores:Store[]=['assets','canvas_documents','tasks','workflow_definitions','workflow_executions','review_records','export_records','operation_journal']
      const result=await db.transaction(stores,'readonly',async tx=>{
        const [assets,canvases,tasks,definitions,executions,reviews,journals]=await Promise.all([
          tx.getAllFromIndex<AggregateRow<AssetData>>('assets','projectId',projectId),
          tx.getAllFromIndex<AggregateRow<CanvasData>>('canvas_documents','projectId',projectId),
          tx.getAllFromIndex<AggregateRow<{task:{creationContextSnapshot:unknown};runs:unknown[]}>>('tasks','projectId',projectId),
          tx.getAllFromIndex<AggregateRow<unknown>>('workflow_definitions','projectId',projectId),
          tx.getAllFromIndex<AggregateRow<unknown>>('workflow_executions','projectId',projectId),
          tx.getAllFromIndex<AggregateRow<ReviewData>>('review_records','projectId',projectId),
          tx.getAllFromIndex<JournalRow>('operation_journal','scopeKey',scopeKey(projectScope(projectId))),
        ])
        for(const row of assets){
          if(row.projectId!==projectId||!Array.isArray(row.data?.versions)) throw new StorageFailure(contractError('CORRUPT_DATA','资产版本引用结构损坏；素材保留待检查。',false))
          if(row.data.versions.some(version=>version?.material?.id===materialId)) return true
        }
        for(const row of canvases){
          if(row.projectId!==projectId||!Array.isArray(row.data?.objects)) throw new StorageFailure(contractError('CORRUPT_DATA','画布素材引用结构损坏；素材保留待检查。',false))
          if(row.data.objects.some(object=>includesMaterial(object?.content,materialId))) return true
        }
        for(const row of tasks){if(row.projectId!==projectId||!row.data?.task?.creationContextSnapshot||!Array.isArray(row.data.runs))throw new StorageFailure(contractError('CORRUPT_DATA','任务来源快照结构损坏；素材保留待检查。',false));if(includesMaterial(row.data.task.creationContextSnapshot,materialId)||includesMaterial(row.data.runs,materialId))return true}
        for(const row of [...definitions,...executions]){if(row.projectId!==projectId||!row.data||typeof row.data!=='object')throw new StorageFailure(contractError('CORRUPT_DATA','工作流记录损坏；素材保留待检查。',false));if(includesMaterial(row.data,materialId))return true}
        for(const row of reviews){
          if(row.projectId!==projectId||row.data.operations!==undefined&&!Array.isArray(row.data.operations)) throw new StorageFailure(contractError('CORRUPT_DATA','审核输出引用结构损坏；素材保留待检查。',false))
          if(row.data.operations?.some(operation=>operation.output?.material?.id===materialId)) return true
        }
        for(const row of await tx.getAllFromIndex<AggregateRow<import('./domain.ts').ExportRecord>>('export_records','projectId',projectId)){if(!row?.data||!['prepared','generating','failed','ready'].includes(row.data.status))throw new StorageFailure(contractError('CORRUPT_DATA','导出引用损坏；保留素材。',false));if(row.data.status!=='ready'&&includesMaterial(row.data.sourceSnapshot,materialId))return true}
        for(const row of journals){
          const op=row.operation
          if(!op||op.projectId!==projectId||op.targetProjectId!==projectId) throw new StorageFailure(contractError('CORRUPT_DATA','待处理操作日志归属损坏；素材保留待检查。',false))
          if(['prepared','domain_committed'].includes(op.state)&&includesMaterial(op.input,materialId)) return true
        }
        return false
      })
      return result
    },
  }
}

