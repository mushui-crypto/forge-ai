import type { GameSpecification, Project, ProjectContext } from '../../infrastructure/repository/domain.ts'
import type { Page, ProjectCommandOperation } from '../../infrastructure/repository/contract.ts'
import { contractError, fail, type AsyncResult } from '../../infrastructure/result/result.ts'
import type { ServiceDependencies, ServiceRuntime } from '../shared.ts'
import { commitStep, completeRoot, createRuntime, ensureRootCommitted, failure, findExistingRoot, globalScope, hashPayload, injectFault, nowIso, operationPayload, prepareRoot, projectScope, receiptFor, runGlobal, runProject, safeAsync, ServiceFault, serviceError, unwrap, withRecovery } from '../shared.ts'

export type ContextInput = Pick<ProjectContext, 'description' | 'visualStyle' | 'constraints'>
export type GameSpecInput = Pick<GameSpecification, 'goal' | 'platform' | 'engine' | 'rules' | 'assumptions'>
type ProjectResult = { project: Project; context: ProjectContext; gameSpec: GameSpecification | null }
type CreateInput = { name: string; context: ContextInput; gameSpec: GameSpecInput | null }

const validText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
function validateContext(input: ContextInput): void {
  if (!input || typeof input.description !== 'string' || typeof input.visualStyle !== 'string' || !Array.isArray(input.constraints) || input.constraints.some(item => typeof item !== 'string')) throw serviceError('VALIDATION_ERROR', '项目上下文无效。')
}
function validateGameSpec(input: GameSpecInput | null): void {
  if (input === null) return
  if (!input || typeof input.goal !== 'string' || !(input.platform === null || typeof input.platform === 'string') || !(input.engine === null || typeof input.engine === 'string') || !Array.isArray(input.rules) || input.rules.some(item => typeof item !== 'string') || !Array.isArray(input.assumptions) || input.assumptions.some(item => typeof item !== 'string')) throw serviceError('VALIDATION_ERROR', '游戏规格无效。')
}
function terminalValue<T>(operation: ProjectCommandOperation): T | null {
  if (operation.state === 'completed') return operation.resultSnapshot as unknown as T
  if (operation.state === 'aborted') {
    const failureResult = operation.resultSnapshot as { error?: { code?: string; message?: string; retryable?: boolean } } | null
    throw serviceError((failureResult?.error?.code as 'INVALID_TRANSITION') ?? 'INVALID_TRANSITION', failureResult?.error?.message ?? '项目创建已终止。', failureResult?.error?.retryable ?? false, { recoveryId: operation.id })
  }
  return null
}

async function performCreate(runtime: ServiceRuntime, operation: ProjectCommandOperation, projectId: string): Promise<ProjectResult> {
  const terminal = terminalValue<ProjectResult>(operation)
  if (terminal) return terminal
  const input = operationPayload<{ context: ContextInput; gameSpec: GameSpecInput | null; name: string; createdAt: string; allocatedIds: Record<string, string> }>(operation)
  const contextId = input.allocatedIds.context
  const gameSpecId = input.allocatedIds.gameSpecification
  const createdAt = input.createdAt
  const context: ProjectContext = { ...input.context, id: contextId, projectId, revision: 1, createdAt }
  const gameSpec: GameSpecification | null = input.gameSpec ? { ...input.gameSpec, id: gameSpecId, projectId, revision: 1, createdAt } : null
  const project: Project = { id: projectId, name: input.name.trim(), currentContextId: context.id, currentGameSpecId: gameSpec?.id ?? null, revision: 1, createdAt, updatedAt: createdAt }
  const resultSnapshot: ProjectResult = { project, context, gameSpec }
  const existing = await runtime.repos.project.get({ projectId })
  if (!existing.ok && existing.error.code !== 'NOT_FOUND') throw new Error(existing.error.message)
  const projectRevision = existing.ok ? unwrap(await runtime.repos.project.getRevision({ projectId, aggregateId: projectId })) : null
  const committedProject = await runtime.repos.project.commit({ projectId, aggregateId: projectId, expectedRevision: projectRevision, receipt: receiptFor(operation, resultSnapshot, createdAt), records: [project, context, ...(gameSpec ? [gameSpec] : [])] })
  if (!committedProject.ok) throw new ServiceFault(committedProject.error)
  if (operation.state === 'prepared') await ensureRootCommitted(runtime, operation)
  await injectFault(runtime,'project.after-project-commit',operation.id)

  const directory = unwrap(await runtime.repos.project.getDirectory())
  const matching = directory.entries.find(entry => entry.projectId === projectId)
  if (matching && matching.createOperationId !== operation.id) throw serviceError('PROJECT_MISMATCH', '项目目录中的创建操作与项目记录不一致。', false, { recoveryId: operation.id })
  if (!matching) {
    const nextDirectory = { revision: directory.revision + 1, entries: [...directory.entries, { projectId, createOperationId: operation.id }] }
    const directoryResult = await runtime.repos.project.commitDirectory({ expectedRevision: directory.revision, directory: nextDirectory, receipt: receiptFor(operation, resultSnapshot, nowIso(runtime.deps)) as Extract<ReturnType<typeof receiptFor>, { commandScope: { kind: 'global' } }> })
    if (!directoryResult.ok) throw new ServiceFault(directoryResult.error)
  } else {
    const directoryReceipt = unwrap(await runtime.repos.project.getDirectoryReceipt({ operationId: operation.id }))
    if (!directoryReceipt) throw serviceError('RECOVERY_REQUIRED', '项目目录包含项目但缺少创建收据。', false, { recoveryId: operation.id })
  }
  await injectFault(runtime,'project.after-directory-commit',operation.id)
  return completeRoot(runtime, operation, resultSnapshot)
}

export function createProjectService(deps: ServiceDependencies) {
  return {
    create(c: { idempotencyKey: string; actorId: string } & CreateInput): AsyncResult<ProjectResult> {
      if (!validText(c.name) || !validText(c.actorId) || !validText(c.idempotencyKey)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '项目名称或命令标识无效。', false)))
      try { validateContext(c.context); validateGameSpec(c.gameSpec) } catch (cause) { return Promise.resolve(fail(failure(cause))) }
      const semanticInput: CreateInput = { name: c.name.trim(), context: c.context, gameSpec: c.gameSpec }
      const payloadHashPromise = hashPayload({ scope: globalScope, service: 'ProjectService', operationName: 'create', actorId: c.actorId, input: semanticInput })
      return deps.locks.withGlobalDirectoryLock(globalContext => safeAsync(async () => {
          const globalRuntime = createRuntime(deps, globalContext)
          const payloadHash = await payloadHashPromise
          const projectAllocationKey = `ProjectService:create:${c.idempotencyKey}:project`
          const existingAllocation = unwrap(await globalRuntime.ids.lookupAllocation({ scope: globalScope, namespace: 'project', actorId: c.actorId, idempotencyKey: projectAllocationKey }))
          if (existingAllocation && existingAllocation.payloadHash !== payloadHash) throw serviceError('IDEMPOTENCY_CONFLICT', '项目创建幂等键已用于不同输入。')
          const projectId = existingAllocation?.id ?? unwrap(globalRuntime.ids.candidate({ namespace: 'project' }))
          const locked = await deps.locks.withProjectLock(projectId, async context => safeAsync(async () => {
            const runtime = createRuntime(deps, context)
            const allocation = unwrap(await runtime.ids.allocate({ scope: globalScope, namespace: 'project', candidate: projectId, idempotencyKey: projectAllocationKey, payloadHash, actorId: c.actorId }))
            const createdAt = nowIso(deps)
            const prepared = await prepareRoot(runtime, {
              scope: globalScope, targetProjectId: allocation.id, service: 'ProjectService', operationName: 'create', actorId: c.actorId, idempotencyKey: c.idempotencyKey,
              semanticInput, storedInput: { kind: 'project.create', ...semanticInput, createdAt, projectId: allocation.id },
              targets: [{ repository: 'project', aggregateId: allocation.id }, { repository: 'project_directory', aggregateId: 'directory' }],
              ids: { context: { namespace: 'context', scope: projectScope(allocation.id) }, ...(c.gameSpec ? { gameSpecification: { namespace: 'game_specification', scope: projectScope(allocation.id) } } : {}) },
            })
            return performCreate(runtime, prepared.operation, allocation.id)
          }, existingAllocation?.id), { context: globalContext })
          if (!locked.ok) throw new ServiceFault(locked.error)
          return locked.value
      }))
    },
    get(q: { projectId: string }): AsyncResult<ProjectResult> {
      if (!validText(q.projectId)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '项目 ID 无效。', false)))
      return runGlobal(deps, async runtime => {
        const directory = unwrap(await runtime.repos.project.getDirectory())
        const entry = directory.entries.find(item => item.projectId === q.projectId)
        if (!entry) {
          const pending = unwrap(await runtime.repos.journal.listPending({ scope: globalScope }))
          const operation = pending.items.find(item => item.targetProjectId === q.projectId)
          if (operation) throw serviceError('RECOVERY_REQUIRED', '项目创建仍待恢复，尚未进入正式项目目录。', false, { recoveryId: operation.id })
          throw serviceError('NOT_FOUND', '项目不存在。')
        }
        const operation = unwrap(await runtime.repos.journal.get({ scope: globalScope, operationId: entry.createOperationId }))
        if (operation.state !== 'completed') throw serviceError('RECOVERY_REQUIRED', '项目目录创建尚未完成恢复。', false, { recoveryId: operation.id })
        return unwrap(await runtime.repos.project.get({ projectId: q.projectId }))
      })
    },
    list(q: { cursor?: string } = {}): AsyncResult<Page<Project>> {
      return runGlobal(deps, async runtime => {
        const directory = unwrap(await runtime.repos.project.getDirectory())
        const projects:Project[]=[]
        let cursor:string|undefined
        do { const page=unwrap(await runtime.repos.project.list({cursor}));projects.push(...page.items);cursor=page.nextCursor??undefined } while(cursor)
        const entries = new Map(directory.entries.map(entry => [entry.projectId, entry.createOperationId]))
        const completed: Project[] = []
        for (const project of projects) {
          const createOperationId = entries.get(project.id)
          if (!createOperationId) continue
          const operation = await runtime.repos.journal.get({ scope: globalScope, operationId: createOperationId })
          if (operation.ok && operation.value.state === 'completed') completed.push(project)
        }
        const filtered = completed.filter(project => !q.cursor || project.id > q.cursor)
        return { items: filtered.slice(0, 50), nextCursor: filtered.length > 50 ? filtered[49].id : null }
      })
    },
    updateDetails(c: {projectId:string;expectedRevision:number;idempotencyKey:string;actorId:string;name:string;context:ContextInput}): AsyncResult<{project:Project;context:ProjectContext}> {
      try { validateContext(c.context) } catch (cause) { return Promise.resolve(fail(failure(cause))) }
      if (!validText(c.name)||!validText(c.context.description)||!validText(c.projectId)||!validText(c.actorId)||!validText(c.idempotencyKey)||!Number.isInteger(c.expectedRevision)) return Promise.resolve(fail(contractError('VALIDATION_ERROR','项目名称、描述或命令参数无效。',false)))
      return runProject(deps,c.projectId,async runtime=>{
        const semanticInput={projectId:c.projectId,expectedRevision:c.expectedRevision,name:c.name.trim(),context:c.context}
        const args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'ProjectService',operationName:'updateDetails',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput}
        const previous=await findExistingRoot(runtime,args)
        if(previous){
          const complete=terminalValue<{project:Project;context:ProjectContext}>(previous.operation);if(complete)return complete
          const receipt=unwrap(await runtime.repos.project.getCommandReceipt({projectId:c.projectId,aggregateId:c.projectId,operationId:previous.operation.id}))
          if(receipt){if(receipt.payloadHash!==previous.operation.payloadHash||receipt.projectId!==c.projectId)throw serviceError('RECOVERY_REQUIRED','项目收据与操作不匹配。',false,{recoveryId:previous.operation.id});return completeRoot(runtime,previous.operation,receipt.resultSnapshot as unknown as {project:Project;context:ProjectContext})}
        }
        const current=unwrap(await runtime.repos.project.get({projectId:c.projectId}))
        if(current.project.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','项目已被其他页面修改，请重新读取。')
        const prepared=previous??await prepareRoot(runtime,{...args,storedInput:{kind:'project.updateDetails',semantic:semanticInput,createdAt:nowIso(deps)},targets:[{repository:'project',aggregateId:c.projectId}],ids:{context:{namespace:'context'}}})
        const saved=operationPayload<{createdAt:string;allocatedIds:Record<string,string>}>(prepared.operation)
        const project:Project={...current.project,name:c.name.trim(),currentContextId:saved.allocatedIds.context,revision:current.project.revision+1,updatedAt:saved.createdAt}
        const context:ProjectContext={...c.context,id:saved.allocatedIds.context,projectId:c.projectId,revision:current.context.revision+1,createdAt:saved.createdAt}
        const result={project,context},storageRevision=unwrap(await runtime.repos.project.getRevision({projectId:c.projectId,aggregateId:c.projectId}))
        const committed=await runtime.repos.project.commit({projectId:c.projectId,aggregateId:c.projectId,expectedRevision:storageRevision,receipt:receiptFor(prepared.operation,result,saved.createdAt),records:[project,context,...(current.gameSpec?[current.gameSpec]:[])]})
        if(!committed.ok)throw new ServiceFault(withRecovery(committed.error,prepared.operation.id))
        await injectFault(runtime,'project.after-details-commit',prepared.operation.id)
        await ensureRootCommitted(runtime,prepared.operation)
        return completeRoot(runtime,prepared.operation,result)
      })
    },
    updateContext(c: { projectId: string; expectedRevision: number; idempotencyKey: string; actorId: string; context: ContextInput }): AsyncResult<{ project: Project; context: ProjectContext }> {
      try { validateContext(c.context) } catch (cause) { return Promise.resolve(fail(failure(cause))) }
      if (!Number.isInteger(c.expectedRevision) || !validText(c.actorId) || !validText(c.idempotencyKey)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '项目修订或命令标识无效。', false)))
      return runProject(deps, c.projectId, async runtime => {
        const semanticInput = { projectId: c.projectId, expectedRevision: c.expectedRevision, context: c.context }
        const prepared = await prepareRoot(runtime, { scope: projectScope(c.projectId), targetProjectId: c.projectId, service: 'ProjectService', operationName: 'updateContext', actorId: c.actorId, idempotencyKey: c.idempotencyKey, semanticInput, storedInput: { kind: 'project.updateContext', ...semanticInput, createdAt: nowIso(deps) }, targets: [{ repository: 'project', aggregateId: c.projectId }], ids: { context: { namespace: 'context' } } })
        const old = terminalValue<{ project: Project; context: ProjectContext }>(prepared.operation)
        if (old) return old
        const saved = operationPayload<{ context: ContextInput; expectedRevision: number; createdAt: string; allocatedIds: Record<string, string> }>(prepared.operation)
        const current = unwrap(await runtime.repos.project.get({ projectId: c.projectId }))
        if (current.project.revision !== saved.expectedRevision) throw serviceError('REVISION_CONFLICT', '项目上下文已变化。', false, { recoveryId: prepared.operation.id })
        const project = { ...current.project, currentContextId: saved.allocatedIds.context, revision: current.project.revision + 1, updatedAt: saved.createdAt }
        const context: ProjectContext = { ...saved.context, id: saved.allocatedIds.context, projectId: c.projectId, revision: current.context.revision + 1, createdAt: saved.createdAt }
        const storageRevision = unwrap(await runtime.repos.project.getRevision({ projectId: c.projectId, aggregateId: c.projectId }))
        const result = { project, context }
        try {
          await commitStep(runtime, prepared.operation, 'update', result, { repository: 'project', aggregateId: c.projectId }, (receipt) => runtime.repos.project.commit({ projectId: c.projectId, aggregateId: c.projectId, expectedRevision: storageRevision, receipt, records: [project, context, ...(current.gameSpec ? [current.gameSpec] : [])] }), true)
          return await completeRoot(runtime, prepared.operation, result)
        } catch (cause) { throw new ServiceFault(withRecovery(failure(cause), prepared.operation.id)) }
      })
    },
    updateGameSpecification(c: { projectId: string; expectedRevision: number; idempotencyKey: string; actorId: string; gameSpec: GameSpecInput }): AsyncResult<{ project: Project; gameSpec: GameSpecification }> {
      try { validateGameSpec(c.gameSpec) } catch (cause) { return Promise.resolve(fail(failure(cause))) }
      if (!Number.isInteger(c.expectedRevision) || !validText(c.actorId) || !validText(c.idempotencyKey)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '项目修订或命令标识无效。', false)))
      return runProject(deps, c.projectId, async runtime => {
        const semanticInput = { projectId: c.projectId, expectedRevision: c.expectedRevision, gameSpec: c.gameSpec }
        const rootArgs = { scope: projectScope(c.projectId), targetProjectId: c.projectId, service: 'ProjectService', operationName: 'updateGameSpecification', actorId: c.actorId, idempotencyKey: c.idempotencyKey, semanticInput: semanticInput }
        const previous = await findExistingRoot(runtime, rootArgs)
        if (previous) { const replayed = terminalValue<{ project: Project; gameSpec: GameSpecification }>(previous.operation); if (replayed) return replayed }
        const current = unwrap(await runtime.repos.project.get({ projectId: c.projectId }))
        const prepared = previous ?? await prepareRoot(runtime, { ...rootArgs, storedInput: { kind: 'project.updateGameSpecification', ...semanticInput, createdAt: nowIso(deps) }, targets: [{ repository: 'project', aggregateId: c.projectId }], ids: current.gameSpec ? {} : { gameSpecification: { namespace: 'game_specification' } } })
        const existing = terminalValue<{ project: Project; gameSpec: GameSpecification }>(prepared.operation)
        if (existing) return existing
        const saved = operationPayload<{ gameSpec: GameSpecInput; createdAt: string; allocatedIds: Record<string, string> }>(prepared.operation)
        if (current.project.revision !== c.expectedRevision) throw serviceError('REVISION_CONFLICT', '项目游戏规格已变化。', false, { recoveryId: prepared.operation.id })
        const id = current.gameSpec?.id ?? saved.allocatedIds.gameSpecification
        const gameSpec: GameSpecification = { ...saved.gameSpec, id, projectId: c.projectId, revision: (current.gameSpec?.revision ?? 0) + 1, createdAt: current.gameSpec?.createdAt ?? saved.createdAt }
        const project = { ...current.project, currentGameSpecId: id, revision: current.project.revision + 1, updatedAt: saved.createdAt }
        const storageRevision = unwrap(await runtime.repos.project.getRevision({ projectId: c.projectId, aggregateId: c.projectId }))
        const result = { project, gameSpec }
        const savedResult = await runtime.repos.project.commit({ projectId: c.projectId, aggregateId: c.projectId, expectedRevision: storageRevision, receipt: receiptFor(prepared.operation, result, saved.createdAt), records: [project, current.context, gameSpec] })
        if (!savedResult.ok) throw new ServiceFault(withRecovery(savedResult.error, prepared.operation.id))
        await ensureRootCommitted(runtime, prepared.operation)
        return completeRoot(runtime, prepared.operation, result)
      })
    },
  }
}

export type ProjectService = ReturnType<typeof createProjectService>
