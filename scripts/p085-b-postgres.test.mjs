import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPostgresPool, createPostgresRepositories, migratePostgres, PersistenceError, withTransaction } from '../server/src/persistence/postgres.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST

test('PostgreSQL connection and transaction failures map safely and release clients', async () => {
  const connectionCause = Object.assign(new Error('postgresql://user:secret@db/private'), { code: 'ECONNREFUSED' })
  await assert.rejects(() => withTransaction({ connect: async () => { throw connectionCause } }, async () => null), error => {
    assert.ok(error instanceof PersistenceError)
    assert.equal(error.code, 'UNAVAILABLE')
    assert.equal(error.stage, 'connection')
    assert.equal(error.retryable, true)
    assert.equal(error.cause, connectionCause)
    assert.equal(error.message.includes('secret'), false)
    return true
  })

  let released = false
  const queryCause = Object.assign(new Error('internal query detail'), { code: 'XX000' })
  const queryPool = { connect: async () => ({ query: async (sql) => { if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 }; throw queryCause }, release: () => { released = true } }) }
  await assert.rejects(() => withTransaction(queryPool, ({ client }) => client.query('SELECT injected failure')), error => {
    assert.ok(error instanceof PersistenceError)
    assert.equal(error.code, 'INTERNAL')
    assert.equal(error.stage, 'query')
    assert.equal(error.cause, queryCause)
    return true
  })
  assert.equal(released, true)

  let transactionReleased = false
  const commitPool = { connect: async () => ({ query: async sql => { if (sql === 'COMMIT') throw Object.assign(new Error('commit unavailable'), { code: '57P01' }); return { rows: [], rowCount: 0 } }, release: () => { transactionReleased = true } }) }
  await assert.rejects(() => withTransaction(commitPool, async () => 'value'), error => error instanceof PersistenceError && error.code === 'UNAVAILABLE' && error.stage === 'transaction')
  assert.equal(transactionReleased, true)
})

test('PostgreSQL schema and repository integration', { skip: !connectionString }, async t => {
  const pool = createPostgresPool(connectionString, { max: 4 })
  t.after(() => pool.end())
  await migratePostgres(pool)
  await migratePostgres(pool)

  const repos = createPostgresRepositories(pool)
  const suffix = randomUUID()
  const projectId = `p085b-project-${suffix}`
  const contextId = `p085b-context-${suffix}`
  const taskId = `p085b-task-${suffix}`
  const runId = `p085b-run-${suffix}`
  const assetId = `p085b-asset-${suffix}`
  const versionId = `p085b-version-${suffix}`
  const now = new Date().toISOString()

  const project = { id: projectId, name: 'Integration project', currentContextId: contextId, currentGameSpecId: null, revision: 1, createdAt: now, updatedAt: now }
  await repos.projects.save(project)
  await repos.contexts.save(projectId, { id: contextId, projectId, revision: 1, description: 'test', visualStyle: '', constraints: [], createdAt: now })
  assert.equal((await repos.contexts.get(`other-${suffix}`, contextId)), null)

  const materialId = `material-${suffix}`
  const assetSnapshot = { id: assetId, projectId, name: 'Asset snapshot', description: '', tags: [], deletedAt: null, type: 'image', specificationId: `spec-${suffix}`, currentVersionId: versionId, source: { kind: 'manual' }, revision: 1, createdAt: now, updatedAt: now }
  const versionSnapshot = { id: versionId, projectId, assetId, versionNumber: 1, parentVersionId: null, restoredFromVersionId: null, specificationSnapshot: {}, material: { id: materialId, uri: 'local://material', mediaType: 'image/png', mock: true }, actualMetadata: {}, source: { kind: 'manual' }, changeNote: '', createdAt: now }
  await repos.assets.save(projectId, assetSnapshot)
  await repos.assets.saveVersion(projectId, versionSnapshot)
  assert.equal((await repos.assets.listVersions(projectId, assetId)).length, 1)

  const otherProjectId = `p085b-other-project-${suffix}`
  const otherAssetId = `p085b-other-asset-${suffix}`
  const otherVersionId = `p085b-other-version-${suffix}`
  await repos.projects.save({ id: otherProjectId, name: 'Other project', currentContextId: `other-context-${suffix}`, currentGameSpecId: null, revision: 1, createdAt: now, updatedAt: now })
  const otherAssetSnapshot = { ...assetSnapshot, id: otherAssetId, projectId: otherProjectId, specificationId: `other-spec-${suffix}`, currentVersionId: otherVersionId }
  const otherVersionSnapshot = { ...versionSnapshot, id: otherVersionId, projectId: otherProjectId, assetId: otherAssetId, material: { ...versionSnapshot.material, id: `other-material-${suffix}` } }
  await repos.assets.save(otherProjectId, otherAssetSnapshot)
  await repos.assets.saveVersion(otherProjectId, otherVersionSnapshot)

  const executionContextSnapshot = { id: `snapshot-${suffix}`, projectId, project: { id: projectId }, context: { id: contextId, projectId }, gameSpecification: null, assets: [{ asset: assetSnapshot, specification: {}, version: versionSnapshot }], capturedAt: now, canvasSource: { object: { id: `canvas-object-${suffix}`, projectId }, capturedAt: now } }
  const crossProjectContext = { ...executionContextSnapshot, assets: [{ asset: otherAssetSnapshot, specification: {}, version: otherVersionSnapshot }] }
  const crossProjectRunId = `p085b-cross-project-run-${suffix}`
  await repos.tasks.save(projectId, { id: taskId, projectId, createdAt: now, updatedAt: now, creationContextSnapshot: {} })
  await repos.tasks.saveRun(projectId, { id: crossProjectRunId, taskId, runNumber: 2, status: 'running', createdAt: now, completedAt: null, planSnapshot: {}, contextSnapshot: crossProjectContext })

  await repos.tasks.saveRun(projectId, { id: runId, taskId, runNumber: 1, status: 'running', createdAt: now, completedAt: null, planSnapshot: {}, contextSnapshot: executionContextSnapshot })
  await repos.invocations.save(projectId, { id: `inv-${suffix}`, projectId, taskId, taskRunId: runId, kind: 'model', status: 'succeeded', startedAt: now, completedAt: now, provider: 'tokenbox', model: 'test-model', usage: { inputTokens: 3 } })
  assert.equal((await repos.invocations.listByTask(projectId, taskId)).length, 1)
  await repos.materials.saveMetadata(projectId, { projectId, materialId: `material-${suffix}`, uri: 'local://material', originalFileName: null, mediaType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64), actual: {}, mock: true, state: 'temporary', createdAt: now })
  await repos.materials.saveReference(projectId, { id: `material-ref-${suffix}`, materialId: `material-${suffix}`, ownerType: 'asset_version', ownerId: versionId })

  const definitionId = `p085b-workflow-${suffix}`
  const nodeId = `p085b-node-${suffix}`
  const definition = { id: definitionId, projectId, revision: 1, name: 'Integration workflow', nodes: [{ id: nodeId, type: 'test', parameters: {} }], edges: [], createdAt: now }
  const definitionRow = await repos.workflows.saveDefinition(projectId, definition, null)
  assert.equal(definitionRow.revision, 1)
  assert.deepEqual(await repos.workflows.getDefinition(projectId, definitionId, 1), definition)
  assert.equal(await repos.workflows.getDefinition(`other-${suffix}`, definitionId), null)
  assert.equal((await repos.workflows.saveDefinition(projectId, definition, null)).revision, 1)
  await assert.rejects(() => repos.workflows.saveDefinition(projectId, { ...definition, name: 'Conflict' }, 0), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  const definition2 = { ...definition, revision: 2, name: 'Integration workflow revision two' }
  await repos.workflows.saveDefinition(projectId, definition2, 1)
  assert.deepEqual(await repos.workflows.getDefinition(projectId, definitionId, 1), definition)
  await assert.rejects(() => repos.workflows.saveDefinition(projectId, { ...definition, id: `p085b-invalid-graph-${suffix}`, edges: [{ id: 'edge-a', from: nodeId, to: nodeId }] }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  const rollbackDefinition = { ...definition, id: `p085b-rollback-workflow-${suffix}` }
  await assert.rejects(() => repos.transaction(async tx => {
    await tx.workflows.saveDefinition(projectId, rollbackDefinition, null)
    throw new Error('rollback workflow definition transaction')
  }), error => error instanceof PersistenceError)
  assert.equal(await repos.workflows.getDefinition(projectId, rollbackDefinition.id), null)

  const canvasSnapshot = { id: `canvas-${suffix}`, projectId, revision: 1, objectIds: [], createdAt: now, updatedAt: now }
  const nodeRun = { id: `p085b-node-run-${suffix}`, executionId: `p085b-execution-${suffix}`, nodeId, status: 'pending', attempts: 1, inputRefs: [], outputRefs: [], error: null }
  const execution = { id: nodeRun.executionId, projectId, taskRunId: runId, workflowDefinitionId: definitionId, workflowRevision: 1, definitionSnapshot: definition, contextSnapshot: executionContextSnapshot, nodeRuns: [nodeRun], status: 'pending', createdAt: now, completedAt: null }
  await assert.rejects(() => repos.workflows.saveExecution(projectId, { ...execution, id: `bad-revision-execution-${suffix}`, workflowRevision: 2, definitionSnapshot: definition }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.workflows.saveExecution(projectId, { ...execution, id: `bad-run-execution-${suffix}`, taskRunId: `missing-run-${suffix}` }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.workflows.saveExecution(projectId, { ...execution, id: `bad-context-execution-${suffix}`, contextSnapshot: { ...executionContextSnapshot, projectId: `other-${suffix}` } }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.workflows.saveExecution(projectId, { ...execution, id: `cross-project-resource-execution-${suffix}`, taskRunId: crossProjectRunId, contextSnapshot: crossProjectContext }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.workflows.saveExecution(`other-${suffix}`, execution, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  const executionRow = await repos.workflows.saveExecution(projectId, execution, null)
  assert.equal(executionRow.revision, 1)
  assert.equal((await repos.workflows.listNodeRuns(projectId, execution.id)).length, 1)
  assert.equal(await repos.workflows.getExecution(`other-${suffix}`, execution.id), null)
  const rollbackExecutionId = `p085b-rollback-execution-${suffix}`
  const rollbackNode = { ...nodeRun, id: `p085b-rollback-node-${suffix}`, executionId: rollbackExecutionId }
  const rollbackExecution = { ...execution, id: rollbackExecutionId, nodeRuns: [rollbackNode] }
  await assert.rejects(() => repos.transaction(async tx => { await tx.workflows.saveExecution(projectId, rollbackExecution, null); throw new Error('rollback workflow execution') }), error => error instanceof PersistenceError)
  assert.equal(await repos.workflows.getExecution(projectId, rollbackExecutionId), null)
  assert.equal((await repos.workflows.listNodeRuns(projectId, rollbackExecutionId)).length, 0)
  const runningExecution = { ...execution, status: 'running', nodeRuns: [{ ...nodeRun, status: 'running' }] }
  await repos.workflows.saveExecution(projectId, runningExecution, 1)
  await assert.rejects(() => repos.workflows.saveExecution(projectId, { ...execution, status: 'cancelled', nodeRuns: [{ ...nodeRun, status: 'cancelled' }] }, 1), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  const concurrentExecutions = await Promise.allSettled([
    repos.workflows.saveExecution(projectId, { ...runningExecution, status: 'paused' }, 2),
    repos.workflows.saveExecution(projectId, { ...runningExecution, status: 'cancelled', nodeRuns: [{ ...nodeRun, status: 'cancelled' }] }, 2),
  ])
  assert.equal(concurrentExecutions.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(concurrentExecutions.filter(result => result.status === 'rejected' && result.reason instanceof PersistenceError && result.reason.code === 'CONFLICT').length, 1)
  assert.equal(concurrentExecutions.find(result => result.status === 'rejected').reason.stage, 'concurrency')

  const transition = { id: `p085b-flow-op-${suffix}`, projectId, taskRunId: runId, executionId: execution.id, idempotencyKey: `workflow-op-${suffix}`, payloadHash: 'transition-hash', from: 'running', to: 'paused', payload: { kind: 'control', action: 'pause', newNodeRuns: [] }, state: 'prepared', createdAt: now }
  assert.equal((await repos.workflows.saveOperation(projectId, transition, null)).state, 'prepared')
  assert.equal((await repos.workflows.saveOperation(projectId, transition, null)).state, 'prepared')
  assert.equal((await repos.workflows.saveOperation(projectId, { ...transition, state: 'execution_committed' }, 1)).state, 'execution_committed')
  await assert.rejects(() => repos.workflows.saveOperation(projectId, { ...transition, state: 'completed' }, 1), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  await assert.rejects(() => repos.workflows.saveOperation(projectId, { ...transition, id: `conflicting-op-${suffix}`, idempotencyKey: transition.idempotencyKey, payloadHash: 'different-hash' }, null), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  const archivedDefinition = await repos.workflows.archiveDefinition(projectId, definitionId, 0)
  assert.ok(archivedDefinition.archived_at)
  assert.deepEqual(await repos.workflows.getDefinition(projectId, definitionId, 1), definition)
  assert.equal((await repos.workflows.listDefinitions(projectId)).some(item => item.id === definitionId), false)

  const reviewId = `p085b-review-${suffix}`
  const review = { id: reviewId, projectId, taskRunId: runId, workflowExecutionId: execution.id, nodeRunId: nodeRun.id, targetAssetId: assetId, targetVersionId: versionId, status: 'open', createdAt: now }
  await repos.reviews.save(projectId, review, null)
  assert.equal(await repos.reviews.get(`other-${suffix}`, reviewId), null)
  await assert.rejects(() => repos.reviews.save(projectId, { ...review, id: `bad-task-review-${suffix}`, taskRunId: `missing-run-${suffix}` }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.reviews.save(projectId, { ...review, id: `bad-flow-review-${suffix}`, workflowExecutionId: `missing-flow-${suffix}` }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.reviews.save(projectId, { ...review, id: `bad-version-review-${suffix}`, targetVersionId: `missing-version-${suffix}` }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.reviews.save(projectId, { ...review, id: `cross-project-review-${suffix}`, taskRunId: crossProjectRunId, workflowExecutionId: null, nodeRunId: null, targetAssetId: otherAssetId, targetVersionId: otherVersionId }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.reviews.save(`other-${suffix}`, review, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.reviews.save(projectId, { ...review, status: 'approved' }, 1), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  const committingReview = { ...review, status: 'committing' }
  await repos.reviews.save(projectId, committingReview, 1)
  const decisionOperation = { id: `p085b-decision-op-${suffix}`, projectId, reviewId, taskRunId: runId, idempotencyKey: `decision-op-${suffix}`, payloadHash: 'decision-hash', decision: 'request_changes', actorId: 'tester', comment: 'revise', targetAssetId: assetId, targetVersionId: versionId, expectedAssetRevision: null, specificationSnapshot: null, workflowTransitionOperationId: null, output: null, state: 'prepared', outputVersionId: null, createdAt: now }
  await repos.reviews.saveOperation(projectId, decisionOperation, null)
  const changedReview = { ...review, status: 'changes_requested' }
  const action = { id: `p085b-action-${suffix}`, reviewId, projectId, taskRunId: runId, idempotencyKey: `review-action-${suffix}`, decision: 'request_changes', actorId: 'tester', comment: 'revise', createdAt: now, outputVersionId: null }
  const committedDecision = await repos.reviews.commitDecision(projectId, changedReview, 2, { ...decisionOperation, state: 'decision_recorded' }, 1, action)
  assert.equal(committedDecision.replayed, false)
  assert.equal((await repos.reviews.commitDecision(projectId, changedReview, 2, { ...decisionOperation, state: 'decision_recorded' }, 1, action)).replayed, true)
  assert.deepEqual(await repos.reviews.recordAction(projectId, action), { replayed: true, action })
  await assert.rejects(() => repos.reviews.recordAction(projectId, { ...action, comment: 'different payload' }), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  await assert.rejects(() => repos.reviews.save(projectId, { ...review, status: 'rejected' }, 2), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  assert.equal((await repos.reviews.get(projectId, reviewId)).actions.length, 1)
  const makeDecisionOperation = (reviewKey, operationKey, decision) => ({ id: `decision-op-${operationKey}`, projectId, reviewId: reviewKey, taskRunId: runId, idempotencyKey: `decision-idem-${operationKey}`, payloadHash: `decision-hash-${operationKey}`, decision, actorId: 'tester', comment: decision, targetAssetId: assetId, targetVersionId: versionId, expectedAssetRevision: null, specificationSnapshot: null, workflowTransitionOperationId: null, output: null, state: 'prepared', outputVersionId: null, createdAt: now })
  const rollbackReview = { ...review, id: `rollback-review-${suffix}` }
  await repos.reviews.save(projectId, rollbackReview, null)
  const rollbackCommitting = { ...rollbackReview, status: 'committing' }
  await repos.reviews.save(projectId, rollbackCommitting, 1)
  const rollbackDecisionOperation = makeDecisionOperation(rollbackReview.id, `rollback-${suffix}`, 'approve')
  await repos.reviews.saveOperation(projectId, rollbackDecisionOperation, null)
  const rollbackAction = { id: `rollback-action-${suffix}`, reviewId: rollbackReview.id, projectId, taskRunId: runId, idempotencyKey: `rollback-action-${suffix}`, decision: 'approve', actorId: 'tester', comment: 'approve', createdAt: now, outputVersionId: null }
  await assert.rejects(() => repos.transaction(async tx => { await tx.reviews.commitDecision(projectId, { ...rollbackReview, status: 'approved' }, 2, { ...rollbackDecisionOperation, state: 'decision_recorded' }, 1, rollbackAction); throw new Error('rollback review decision') }), error => error instanceof PersistenceError)
  const rollbackReviewState = await repos.reviews.get(projectId, rollbackReview.id)
  assert.equal(rollbackReviewState.review.status, 'committing')
  assert.equal(rollbackReviewState.actions.length, 0)
  assert.equal(rollbackReviewState.operations.find(item => item.id === rollbackDecisionOperation.id).state, 'prepared')

  const concurrentReview = { ...review, id: `concurrent-review-${suffix}` }
  await repos.reviews.save(projectId, concurrentReview, null)
  await repos.reviews.save(projectId, { ...concurrentReview, status: 'committing' }, 1)
  const approveOperation = makeDecisionOperation(concurrentReview.id, `approve-${suffix}`, 'approve')
  const rejectOperation = makeDecisionOperation(concurrentReview.id, `reject-${suffix}`, 'reject')
  await repos.reviews.saveOperation(projectId, approveOperation, null)
  await repos.reviews.saveOperation(projectId, rejectOperation, null)
  const concurrentDecisions = await Promise.allSettled([
    repos.reviews.commitDecision(projectId, { ...concurrentReview, status: 'approved' }, 2, { ...approveOperation, state: 'decision_recorded' }, 1, { id: `approve-action-${suffix}`, reviewId: concurrentReview.id, projectId, taskRunId: runId, idempotencyKey: `approve-action-${suffix}`, decision: 'approve', actorId: 'tester', comment: 'approve', createdAt: now, outputVersionId: null }),
    repos.reviews.commitDecision(projectId, { ...concurrentReview, status: 'rejected' }, 2, { ...rejectOperation, state: 'decision_recorded' }, 1, { id: `reject-action-${suffix}`, reviewId: concurrentReview.id, projectId, taskRunId: runId, idempotencyKey: `reject-action-${suffix}`, decision: 'reject', actorId: 'tester', comment: 'reject', createdAt: now, outputVersionId: null }),
  ])
  assert.equal(concurrentDecisions.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(concurrentDecisions.filter(result => result.status === 'rejected' && result.reason instanceof PersistenceError && result.reason.code === 'CONFLICT').length, 1)
  assert.equal(concurrentDecisions.find(result => result.status === 'rejected').reason.stage, 'concurrency')
  const reviewOperation = { id: `p085b-review-op-${suffix}`, projectId, reviewId, taskRunId: runId, workflowExecutionId: execution.id, nodeRunId: nodeRun.id, workflowTransitionOperationId: null, targetAssetId: assetId, targetVersionId: versionId, idempotencyKey: `review-op-${suffix}`, payloadHash: 'open-hash', state: 'prepared', createdAt: now }
  await repos.reviews.saveOperation(projectId, reviewOperation, null)
  await repos.reviews.saveOperation(projectId, { ...reviewOperation, state: 'review_created' }, 1)
  await repos.reviews.archive(projectId, reviewId, 0)
  assert.equal((await repos.reviews.get(projectId, reviewId)).actions.length, 1)
  assert.equal((await repos.reviews.list(projectId)).some(item => item.id === reviewId), false)

  const sourceSnapshot = { asset: assetSnapshot, version: versionSnapshot, material: { projectId, materialId: `material-${suffix}`, uri: 'local://material', originalFileName: null, mediaType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64), actual: {}, mock: true, state: 'pinned', createdAt: now }, reviews: [{ review: changedReview, actions: [] }], canvasSource: { object: {}, capturedAt: now } }
  const exportId = `p085b-export-${suffix}`
  const exportRecord = { id: exportId, projectId, revision: 1, actorId: 'tester', idempotencyKey: `export-${suffix}`, payloadHash: 'export-hash', format: 'original', sourceSnapshot: [sourceSnapshot], status: 'prepared', file: null, failure: null, createdAt: now, updatedAt: now }
  await assert.rejects(() => repos.exports.save(projectId, { ...exportRecord, id: `bad-version-export-${suffix}`, idempotencyKey: `bad-version-key-${suffix}`, sourceSnapshot: [{ ...sourceSnapshot, version: { ...versionSnapshot, id: `missing-version-${suffix}` } }] }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.exports.save(projectId, { ...exportRecord, id: `bad-material-export-${suffix}`, idempotencyKey: `bad-material-key-${suffix}`, sourceSnapshot: [{ ...sourceSnapshot, material: { ...sourceSnapshot.material, materialId: `wrong-material-${suffix}` } }] }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  await assert.rejects(() => repos.exports.save(projectId, { ...exportRecord, id: `cross-project-export-${suffix}`, idempotencyKey: `cross-project-key-${suffix}`, sourceSnapshot: [{ ...sourceSnapshot, asset: otherAssetSnapshot, version: otherVersionSnapshot, material: { ...sourceSnapshot.material, projectId: otherProjectId, materialId: otherVersionSnapshot.material.id, uri: otherVersionSnapshot.material.uri } }] }, null), error => error instanceof PersistenceError && error.code === 'VALIDATION')
  const rollbackExport = { ...exportRecord, id: `rollback-export-${suffix}`, idempotencyKey: `rollback-export-key-${suffix}` }
  await assert.rejects(() => repos.transaction(async tx => {
    await tx.exports.save(projectId, rollbackExport, null)
    throw new Error('rollback export revision transaction')
  }), error => error instanceof PersistenceError)
  assert.equal(await repos.exports.get(projectId, rollbackExport.id), null)
  assert.equal((await repos.exports.listRevisions(projectId, rollbackExport.id)).length, 0)
  await repos.exports.save(projectId, exportRecord, null)
  assert.equal(await repos.exports.get(`other-${suffix}`, exportId), null)
  await assert.rejects(() => repos.exports.save(projectId, { ...exportRecord, id: `conflicting-export-${suffix}`, payloadHash: 'different-hash' }, null), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  const generatingExport = { ...exportRecord, revision: 2, status: 'generating' }
  await repos.exports.save(projectId, generatingExport, 1)
  await assert.rejects(() => repos.exports.save(projectId, { ...exportRecord, revision: 2, status: 'failed', failure: { code: 'INTERNAL', message: 'failed', retryable: true, operationId: 'failure' } }, 1), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  const readyExport = { ...exportRecord, revision: 3, status: 'ready', file: { id: `export-file-${suffix}`, projectId, fileName: 'test.zip', mediaType: 'application/zip', sizeBytes: 10, sha256: 'b'.repeat(64), createdAt: now }, updatedAt: now }
  await repos.exports.save(projectId, readyExport, 2)
  assert.equal((await repos.exports.listRevisions(projectId, exportId)).length, 3)
  await repos.exports.archive(projectId, exportId, 0)
  assert.ok(await repos.exports.get(projectId, exportId))
  assert.equal((await repos.exports.list(projectId)).some(item => item.id === exportId), false)
  await repos.assets.save(projectId, { ...assetSnapshot, deletedAt: now, revision: 2, updatedAt: now }, 1)
  assert.deepEqual((await repos.exports.get(projectId, exportId)).sourceSnapshot, [sourceSnapshot])

  const nextProject = { ...project, name: 'Revision two', revision: 2, updatedAt: now }
  await repos.projects.save(nextProject, 1)
  await assert.rejects(() => repos.projects.save({ ...project, revision: 2 }, 1), error => error instanceof PersistenceError && error.code === 'CONFLICT')

  const receipt = { id: `receipt-${suffix}`, service: 'IntegrationService', operationName: 'save', idempotencyKey: suffix, payloadHash: 'hash-a', resultSnapshot: { saved: true }, committedAt: now }
  assert.equal((await repos.journal.recordReceipt(projectId, receipt)).replayed, false)
  assert.equal((await repos.journal.recordReceipt(projectId, receipt)).replayed, true)
  await assert.rejects(() => repos.journal.recordReceipt(projectId, { ...receipt, payloadHash: 'hash-b' }), error => error instanceof PersistenceError && error.code === 'CONFLICT')
  const concurrentReceipt = { ...receipt, id: `concurrent-receipt-${suffix}`, operationName: 'concurrent' }
  const concurrentReplay = await Promise.all([repos.journal.recordReceipt(projectId, concurrentReceipt), repos.journal.recordReceipt(projectId, concurrentReceipt)])
  assert.equal(concurrentReplay.filter(item => item.replayed).length, 1)

  await assert.rejects(() => repos.transaction(async tx => {
    await tx.journal.recordReceipt(projectId, { ...receipt, id: `rollback-${suffix}`, operationName: 'rollback' })
    throw new Error('force rollback')
  }), error => error instanceof PersistenceError)
  const rolledBack = await pool.query('SELECT 1 FROM command_receipts WHERE id=$1', [`rollback-${suffix}`])
  assert.equal(rolledBack.rowCount, 0)

  await repos.transaction(tx => tx.assets.preservePermanentDelete(projectId, assetId, `tombstone-${suffix}`))
  const tombstone = await pool.query('SELECT version_snapshots FROM asset_history_tombstones WHERE id=$1', [`tombstone-${suffix}`])
  assert.equal(tombstone.rows[0].version_snapshots[0].id, versionId)
  assert.equal(await repos.assets.get(projectId, assetId), null)
  assert.equal((await repos.workflows.getExecution(projectId, execution.id)).payload.contextSnapshot.assets[0].version.id, versionId)
  assert.equal((await repos.reviews.get(projectId, reviewId)).review.targetVersionId, versionId)
  assert.equal((await repos.exports.get(projectId, exportId)).sourceSnapshot[0].version.id, versionId)
  assert.equal((await repos.exports.listRevisions(projectId, exportId)).length, 3)
})
