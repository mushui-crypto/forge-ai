import {createExportRepository} from '../infrastructure/repository/export-repository.ts'
import { DatabaseManager } from '../infrastructure/database/database.ts'
import { createLockManager } from '../infrastructure/concurrency/lock-manager.ts'
import type { BrowserLocks, LockContext, LockManager } from '../infrastructure/concurrency/lock-types.ts'
import { createPersistentIdGenerator } from '../infrastructure/identity/persistent-id-generator.ts'
import type { IdNamespace, IdScope, ProjectScope } from '../infrastructure/identity/id-types.ts'
import { createMaterialStorage, type MaterialStorage } from '../infrastructure/material/material-storage.ts'
import { contractError, fail, ok, type AsyncResult, type ContractError, type ContractErrorCode, type Result } from '../infrastructure/result/result.ts'
import { createAssetRepository } from '../infrastructure/repository/asset-repository.ts'
import { createCanvasRepository } from '../infrastructure/repository/canvas-repository.ts'
import type { CommandReceipt, ProjectCommandOperation } from '../infrastructure/repository/contract.ts'
import { createOperationJournalRepository } from '../infrastructure/repository/operation-journal.ts'
import { createProjectRepository } from '../infrastructure/repository/project-repository.ts'
import { createReviewRepository } from '../infrastructure/repository/review-repository.ts'
import { createTaskRepository } from '../infrastructure/repository/task-repository.ts'
import { createWorkflowRepository } from '../infrastructure/repository/workflow-repository.ts'
import { createMaterialReferenceChecks } from '../infrastructure/repository/material-reference-checks.ts'
import {createAgentRuntimeRepository} from '../infrastructure/repository/agent-runtime-repository.ts'

export type ServiceDependencies = {
  db: DatabaseManager
  locks: LockManager
  browserLocks?: BrowserLocks | null
  now?: () => string
  /** Deterministic fault injection used by the Mock Runtime recovery suite. */
  fault?: (point: string, operationId: string) => void | Promise<void>
}

export type ServiceRuntime = ReturnType<typeof createRuntime>
export type RepoSet = ServiceRuntime['repos']
export type IdMap = Record<string, string>

export class ServiceFault extends Error {
  readonly detail: ContractError
  constructor(detail: ContractError) { super(detail.message); this.detail = detail }
}

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new ServiceFault(result.error)
  return result.value
}

export function serviceError(code: ContractErrorCode, message: string, retryable = false, options: { recoveryId?: string; entityId?: string; cause?: unknown } = {}): ServiceFault {
  return new ServiceFault(contractError(code, message, retryable, options))
}

export function failure(cause: unknown, operationId?: string): ContractError {
  if (cause instanceof ServiceFault) {
    const error = cause.detail
    return operationId && !error.recoveryId
      ? contractError(error.code, error.message, error.retryable, { recoveryId: operationId })
      : error
  }
  return contractError('VALIDATION_ERROR', '操作无法完成。', false, { cause, recoveryId: operationId })
}

export function safeAsync<T>(work: () => Promise<T>, operationId?: string): AsyncResult<T> {
  return work().then(ok).catch(cause => fail(failure(cause, operationId)))
}

export function stableJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw serviceError('VALIDATION_ERROR', '命令包含非有限数值。')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
  }
  throw serviceError('VALIDATION_ERROR', '命令只能包含可序列化的 JSON 数据。')
}

export async function hashPayload(value: unknown): Promise<string> {
  const cryptoApi = globalThis.crypto
  if (!cryptoApi?.subtle) throw serviceError('ID_ALLOCATION_FAILED', '当前环境无法计算安全的命令摘要。')
  const bytes = new TextEncoder().encode(stableJson(value))
  const digest = await cryptoApi.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function projectScope(projectId: string): ProjectScope { return { kind: 'project', projectId } }
export const globalScope: IdScope = { kind: 'global' }
export const nowIso = (deps: ServiceDependencies): string => (deps.now ?? (() => new Date().toISOString()))()

export function createRuntime(deps: ServiceDependencies, context: LockContext) {
  const { db, locks } = deps
  const guard = locks.guard
  const idGenerator = createPersistentIdGenerator({ db, guard, context, locks: deps.browserLocks, lockManager: locks })
  const repos = {
    export: createExportRepository({db,guard,context}),
    project: createProjectRepository({ db, guard, context }),
    canvas: undefined as ReturnType<typeof createCanvasRepository> | undefined,
    asset: undefined as ReturnType<typeof createAssetRepository> | undefined,
    task: createTaskRepository({ db, guard, context }),
    workflow: createWorkflowRepository({ db, guard, context }),
    review: createReviewRepository({ db, guard, context }),
    agentRuntime:createAgentRuntimeRepository({db,guard,context}),
    journal: createOperationJournalRepository({ db, guard, context }),
  }
  const refs = createMaterialReferenceChecks({ db, guard, context })
  const materials: MaterialStorage = createMaterialStorage({ db, guard, context, locks: deps.browserLocks, fault: (point, operationId) => { const result = deps.fault?.(point, operationId); if (result instanceof Promise) void result.catch(() => undefined) }, ...refs })
  repos.canvas = createCanvasRepository({ db, guard, context, materials })
  repos.asset = createAssetRepository({ db, guard, context, materials })
  return { db, deps, context, guard, locks, ids: idGenerator, repos, materials, refs }
}

export function runProject<T>(deps: ServiceDependencies, projectId: string, work: (runtime: ServiceRuntime) => Promise<T>, operationId?: string): AsyncResult<T> {
  return deps.locks.withProjectLock(projectId, context => safeAsync(() => work(createRuntime(deps, context)), operationId), { operationId })
}

export function runProjectWithContext<T>(deps: ServiceDependencies, projectId: string, context: import('../infrastructure/concurrency/lock-types.ts').LockContext, work: (runtime: ServiceRuntime) => Promise<T>, operationId?: string): AsyncResult<T> {
  return deps.locks.withProjectLock(projectId, inherited => safeAsync(() => work(createRuntime(deps, inherited)), operationId), { context, operationId })
}

export function runGlobal<T>(deps: ServiceDependencies, work: (runtime: ServiceRuntime) => Promise<T>, operationId?: string): AsyncResult<T> {
  return deps.locks.withGlobalDirectoryLock(context => safeAsync(() => work(createRuntime(deps, context)), operationId), { operationId })
}

export async function allocateId(runtime: ServiceRuntime, scope: IdScope, namespace: IdNamespace, actorId: string, idempotencyKey: string, payloadHash: string): Promise<string> {
  const previous = unwrap(await runtime.ids.lookupAllocation({ scope, namespace, actorId, idempotencyKey }))
  if (previous) {
    if (previous.payloadHash !== payloadHash) throw serviceError('IDEMPOTENCY_CONFLICT', '幂等键已用于不同的 ID 分配输入。')
    return previous.id
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const candidate = unwrap(runtime.ids.candidate({ namespace }))
    const result = await runtime.ids.allocate({ scope, namespace, candidate, actorId, idempotencyKey, payloadHash })
    if (result.ok) return result.value.id
    if (result.error.code !== 'ID_COLLISION' || attempt === 2) throw new ServiceFault(result.error)
  }
  throw serviceError('ID_COLLISION', '无法分配唯一 ID。', true)
}

export type PrepareRootInput = {
  scope: IdScope
  targetProjectId: string
  service: string
  operationName: string
  actorId: string
  idempotencyKey: string
  semanticInput: unknown
  storedInput: unknown
  storedInputFactory?: (allocatedIds:Record<string,string>,operationId:string)=>unknown
  targets: ProjectCommandOperation['targets']
  ids?: Record<string, { namespace: IdNamespace; scope?: IdScope }>
}

export type PreparedRoot = { operation: ProjectCommandOperation; payloadHash: string; created: boolean }

export async function findExistingRoot(runtime: ServiceRuntime, input: Pick<PrepareRootInput, 'scope' | 'service' | 'operationName' | 'actorId' | 'idempotencyKey' | 'semanticInput'>): Promise<PreparedRoot | null> {
  const payloadHash = await hashPayload({ scope: input.scope, service: input.service, operationName: input.operationName, actorId: input.actorId, input: input.semanticInput })
  const existing = unwrap(await runtime.repos.journal.findByKey({ scope: input.scope, service: input.service, operationName: input.operationName, idempotencyKey: input.idempotencyKey }))
  if (!existing) return null
  if (existing.payloadHash !== payloadHash) throw serviceError('IDEMPOTENCY_CONFLICT', '幂等键已用于不同的业务输入。')
  return { operation: existing, payloadHash, created: false }
}

export async function prepareRoot(runtime: ServiceRuntime, input: PrepareRootInput): Promise<PreparedRoot> {
  const built=await buildRoot(runtime,input)
  if(!built.created)return built
  const saved=unwrap(await runtime.repos.journal.prepare({scope:input.scope,operation:built.operation}))
  await injectFault(runtime,'journal.after-prepare',saved.id)
  return {...built,operation:saved}
}

/** Allocates stable root/sub-operation IDs and builds a Journal record without persisting it. */
export async function buildRoot(runtime: ServiceRuntime, input: PrepareRootInput): Promise<PreparedRoot> {
  const { scope, targetProjectId, service, operationName, actorId, idempotencyKey } = input
  const existing = await findExistingRoot(runtime, input)
  if (existing) return existing
  const payloadHash = await hashPayload({ scope, service, operationName, actorId, input: input.semanticInput })
  const allocatedIds: Record<string, string> = {}
  for (const [role, value] of Object.entries(input.ids ?? {})) {
    allocatedIds[role] = await allocateId(runtime, value.scope ?? scope, value.namespace, actorId, `${service}:${operationName}:${idempotencyKey}:${role}`, payloadHash)
  }
  const id = await allocateId(runtime, scope, 'operation', actorId, `${service}:${operationName}:${idempotencyKey}:root`, payloadHash)
  const storedInput=input.storedInputFactory?input.storedInputFactory(allocatedIds,id):input.storedInput
  const common = {
    id, targetProjectId,
    service, operationName, actorId, idempotencyKey, payloadHash,
    input: { ...toJsonRecord(storedInput), allocatedIds },
    targets: input.targets, state: 'prepared' as const, domainReceiptOperationId: null, resultSnapshot: null,
    createdAt: nowIso(runtime.deps),
  }
  const operation: ProjectCommandOperation = scope.kind === 'global'
    ? { ...common, commandScope: { kind: 'global' }, projectId: null }
    : { ...common, commandScope: { kind: 'project', projectId: scope.projectId }, projectId: scope.projectId }
  return { operation, payloadHash, created: true }
}

export function toJsonRecord(value: unknown): Record<string, import('../infrastructure/repository/contract.ts').Json> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw serviceError('VALIDATION_ERROR', '操作输入必须是 JSON 对象。')
  stableJson(value)
  return value as Record<string, import('../infrastructure/repository/contract.ts').Json>
}

export function receiptFor(operation: ProjectCommandOperation, resultSnapshot: unknown, committedAt: string): CommandReceipt {
  stableJson(resultSnapshot)
  return {
    operationId: operation.id, commandScope: operation.commandScope, projectId: operation.projectId,
    service: operation.service, operationName: operation.operationName, idempotencyKey: operation.idempotencyKey,
    payloadHash: operation.payloadHash, resultSnapshot: resultSnapshot as import('../infrastructure/repository/contract.ts').Json, committedAt,
  } as CommandReceipt
}

export async function ensureRootCommitted(runtime: ServiceRuntime, operation: ProjectCommandOperation): Promise<ProjectCommandOperation> {
  const current = unwrap(await runtime.repos.journal.get({ scope: operation.commandScope, operationId: operation.id }))
  if (current.state === 'prepared') {
    const next = { ...current, state: 'domain_committed' as const, domainReceiptOperationId: current.id, resultSnapshot: null }
    return unwrap(await runtime.repos.journal.advance({ scope: current.commandScope, operationId: current.id, expectedState: 'prepared', next }))
  }
  if (current.state === 'domain_committed' || current.state === 'completed') return current
  throw serviceError('INVALID_TRANSITION', '已终止的操作不能提交。', false, { recoveryId: current.id })
}

export async function completeRoot<T>(runtime: ServiceRuntime, operation: ProjectCommandOperation, result: T): Promise<T> {
  const current = unwrap(await runtime.repos.journal.get({ scope: operation.commandScope, operationId: operation.id }))
  if (current.state === 'completed') return current.resultSnapshot as T
  if (current.state === 'prepared') await ensureRootCommitted(runtime, current)
  const reloaded = unwrap(await runtime.repos.journal.get({ scope: operation.commandScope, operationId: operation.id }))
  if (reloaded.state !== 'domain_committed') throw serviceError('RECOVERY_REQUIRED', '操作尚未提交领域收据。', false, { recoveryId: operation.id })
  stableJson(result)
  const next = { ...reloaded, state: 'completed' as const, domainReceiptOperationId: reloaded.domainReceiptOperationId ?? operation.id, resultSnapshot: result as ProjectCommandOperation['resultSnapshot'] }
  return unwrap(await runtime.repos.journal.advance({ scope: operation.commandScope, operationId: operation.id, expectedState: 'domain_committed', next })).resultSnapshot as T
}

export function operationPayload<T = Record<string, unknown>>(operation: ProjectCommandOperation): T {
  return operation.input as T
}

export async function prepareStep(runtime: ServiceRuntime, root: ProjectCommandOperation, step: string, data: unknown, targets: ProjectCommandOperation['targets']): Promise<ProjectCommandOperation> {
  const rootScope = root.commandScope
  const semanticInput = { rootOperationId: root.id, step, data }
  await hashPayload(semanticInput)
  return (await prepareRoot(runtime, {
    scope: rootScope, targetProjectId: root.targetProjectId, service: root.service,
    operationName: `${root.operationName}.${step}`, actorId: root.actorId,
    idempotencyKey: `${root.id}:${step}`, semanticInput, storedInput: { kind: 'service_step', ...toJsonRecord(semanticInput) }, targets,
  })).operation
}

export async function commitStep(runtime: ServiceRuntime, root: ProjectCommandOperation, step: string, data: unknown, target: { repository: ProjectCommandOperation['targets'][number]['repository']; aggregateId: string }, commit: (receipt: CommandReceipt, operationId: string) => Promise<Result<number>>, useRoot = false): Promise<number> {
  const operation = useRoot ? root : await prepareStep(runtime, root, step, data, [target])
  if (!useRoot && operation.state === 'completed') {
    const old = unwrap(await runtime.repos.journal.get({ scope: operation.commandScope, operationId: operation.id }))
    if (old.resultSnapshot && typeof old.resultSnapshot === 'object' && 'revision' in old.resultSnapshot) return Number(old.resultSnapshot.revision)
  }
  const stepHash = useRoot ? root.payloadHash : operation.payloadHash
  const resultSnapshot = { rootOperationId: root.id, step, data } as const
  const receipt = receiptFor({ ...operation, payloadHash: stepHash }, resultSnapshot, nowIso(runtime.deps))
  const result = await commit(receipt, operation.id)
  const revision = unwrap(result)
  if (useRoot) await ensureRootCommitted(runtime, root)
  else {
    const current = unwrap(await runtime.repos.journal.get({ scope: operation.commandScope, operationId: operation.id }))
    if (current.state === 'prepared') {
      const committed = { ...current, state: 'domain_committed' as const, domainReceiptOperationId: current.id, resultSnapshot: null }
      unwrap(await runtime.repos.journal.advance({ scope: current.commandScope, operationId: current.id, expectedState: 'prepared', next: committed }))
    }
    const committed = unwrap(await runtime.repos.journal.get({ scope: operation.commandScope, operationId: operation.id }))
    if (committed.state === 'domain_committed') {
      unwrap(await runtime.repos.journal.advance({ scope: committed.commandScope, operationId: committed.id, expectedState: 'domain_committed', next: { ...committed, state: 'completed', resultSnapshot: { revision } } }))
    }
  }
  return revision
}

export function withRecovery(error: ContractError, operationId: string): ContractError {
  return contractError(error.code, error.message, error.retryable, { recoveryId: operationId })
}

export async function injectFault(runtime: ServiceRuntime, point: string, operationId: string): Promise<void> {
  try { await runtime.deps.fault?.(point, operationId) }
  catch (cause) { throw serviceError('RECOVERY_REQUIRED', '操作在跨域提交步骤中断，请恢复操作日志。', false, { recoveryId: operationId, cause }) }
}

export type MockAdapter = {
  createPlan(input: { intent: string; context: unknown; allowWorkflow: boolean }): { steps: { id: string; title: string }[]; workflowRequired: boolean }
  execute(input: { intent: string; stepTitles: string[]; context: unknown; workflow: boolean }): Promise<{ bytes: Blob; mediaType: string; actual: { width: number | null; height: number | null; format: string | null; sizeBytes: number | null }; summary: string }>
}

export const defaultMockAdapter: MockAdapter = {
  createPlan(input) {
    const normalized = input.intent.trim() || '完成当前游戏创作任务'
    return { steps: [{ id: 'context', title: '整理项目与画布上下文' }, { id: 'compose', title: `生成：${normalized.slice(0, 48)}` }, { id: 'review', title: '保存产物并检查关联' }], workflowRequired: input.allowWorkflow }
  },
  async execute(input) {
    const summary = `${input.workflow ? 'Workflow Mock' : 'Agent Mock'} · ${input.intent.trim()}\n${input.stepTitles.join(' → ')}`
    const bytes = new Blob([summary], { type: 'text/plain' })
    return { bytes, mediaType: 'text/plain', actual: { width: null, height: null, format: 'txt', sizeBytes: bytes.size }, summary }
  },
}

export function createDefaultLockManager(browserLocks?: BrowserLocks | null): LockManager {
  return createLockManager({ locks: browserLocks })
}
