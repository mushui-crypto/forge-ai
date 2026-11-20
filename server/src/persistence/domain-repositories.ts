import type { QueryResultRow } from 'pg'
import type { ApprovalAction, ExportRecord, ReviewOpenOperation, ReviewOperation, ReviewRecord, WorkflowDefinition, WorkflowExecution, WorkflowNodeRun, WorkflowStartOperation, WorkflowTransitionOperation } from '../../../src/infrastructure/repository/domain.ts'
import type { DbExecutor, JsonRecord, PersistenceErrorCode } from './postgres.ts'
import { validateCanvasInputDraft, validateWorkflowDraft as validateVersionedGraph, validateWorkflowGraph as validateExecutableGraph, guardWorkflowWriterVersion, readWorkflowDefinition } from '../../../src/infrastructure/repository/workflow-graph.ts'

import type { NodeRegistry } from '../../../src/infrastructure/repository/workflow-node-registry.ts'
import type { WorkflowDefinitionV2 } from '../../../src/infrastructure/repository/domain.ts'

type Atomic = <T>(work: (executor: DbExecutor) => Promise<T>) => Promise<T>
type Raise = (code: PersistenceErrorCode, message: string) => never
type Config = { executor: DbExecutor; atomic: Atomic; raise: Raise }
type StoredOperation = WorkflowStartOperation | WorkflowTransitionOperation | ReviewOpenOperation | ReviewOperation

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
function same(a: unknown, b: unknown): boolean { return stable(a) === stable(b) }
function record(value: unknown): JsonRecord { return value as JsonRecord }
function validId(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 }
function assertScope(projectId: string, recordProjectId: unknown, id: unknown, raise: Raise): void {
  if (!validId(projectId) || recordProjectId !== projectId || !validId(id)) raise('VALIDATION', 'The record ID or project scope is invalid.')
}

function validateWorkflowGraph(definition: WorkflowDefinition, raise: Raise): void {
  if ((definition as unknown as {schemaVersion?:number})?.schemaVersion===2) { const parsed=readWorkflowDefinition(definition); if(!parsed.ok || !validateExecutableGraph(definition).structurallyValid) raise('VALIDATION','Invalid versioned graph.'); return }
  if (!definition || typeof definition !== 'object' || !validId(definition.name) || !Array.isArray(definition.nodes) || !Array.isArray(definition.edges)) raise('VALIDATION', 'Workflow definition graph is invalid.')
  if (definition.nodes.some(node => !node || typeof node !== 'object') || definition.edges.some(edge => !edge || typeof edge !== 'object')) raise('VALIDATION', 'Workflow nodes and edges must be objects.')
  const nodeIds = definition.nodes.map(node => node.id)
  const edgeIds = definition.edges.map(edge => edge.id)
  if (nodeIds.some(id => !validId(id)) || edgeIds.some(id => !validId(id)) || new Set(nodeIds).size !== nodeIds.length || new Set(edgeIds).size !== edgeIds.length) raise('VALIDATION', 'Workflow node or edge IDs are invalid.')
  const nodes = new Set(nodeIds)
  const adjacency = new Map<string, string[]>()
  const validJson = (value: unknown, seen = new Set<object>()): boolean => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
    if (typeof value === 'number') return Number.isFinite(value)
    if (typeof value === 'object') {
      if (seen.has(value) || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)) return false
      seen.add(value)
      const valid = Array.isArray(value) ? value.every(item => validJson(item, seen)) : Object.values(value).every(item => validJson(item, seen))
      seen.delete(value)
      return valid
    }
    return false
  }
  for (const node of definition.nodes) {
    if (!validId(node.type) || !validJson(node.parameters)) raise('VALIDATION', 'Workflow node is invalid.')
    adjacency.set(node.id, [])
  }
  for (const edge of definition.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) raise('VALIDATION', 'Workflow edge refers to an unknown node.')
    adjacency.get(edge.from)!.push(edge.to)
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string): void => {
    if (visiting.has(id)) raise('VALIDATION', 'Workflow definition cannot contain a cycle.')
    if (visited.has(id)) return
    visiting.add(id)
    for (const next of adjacency.get(id)!) visit(next)
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of nodes) visit(id)
}

async function validateTaskRun(tx: DbExecutor, projectId: string, taskRunId: string, raise: Raise): Promise<JsonRecord> {
  const result = await tx.query('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2', [projectId, taskRunId])
  const payload = result.rows[0]?.payload as JsonRecord | undefined
  const context = payload?.contextSnapshot as { projectId?: string; assets?: unknown } | undefined
  if (!payload || payload.id !== taskRunId || !context || context.projectId !== projectId || !Array.isArray(context.assets)) raise('VALIDATION', 'The referenced TaskRun or its context snapshot does not belong to this project.')
  return payload
}

async function validateAssetVersion(tx: DbExecutor, projectId: string, assetId: string, versionId: string, raise: Raise, allowDeleted = false): Promise<JsonRecord> {
  const assetResult = await tx.query('SELECT payload,deleted_at FROM assets WHERE project_id=$1 AND id=$2', [projectId, assetId])
  const asset = assetResult.rows[0]?.payload as JsonRecord | undefined
  if (!asset || (!allowDeleted && assetResult.rows[0].deleted_at !== null)) raise('VALIDATION', 'The referenced Asset does not belong to this project or is deleted.')
  const versionResult = await tx.query('SELECT payload FROM asset_versions WHERE project_id=$1 AND asset_id=$2 AND id=$3', [projectId, assetId, versionId])
  const version = versionResult.rows[0]?.payload as JsonRecord | undefined
  if (!version || version.projectId !== projectId || version.assetId !== assetId) raise('VALIDATION', 'The referenced AssetVersion does not belong to the Asset and project.')
  return version
}

async function validateReviewRelations(tx: DbExecutor, projectId: string, review: ReviewRecord, previous: ReviewRecord | null, raise: Raise): Promise<void> {
  if (!validId(review.taskRunId) || (review.workflowExecutionId === null && review.nodeRunId !== null) || ((review.targetAssetId === null) !== (review.targetVersionId === null))) raise('VALIDATION', 'Review references are invalid.')
  const run = await validateTaskRun(tx, projectId, review.taskRunId, raise)
  if (review.workflowExecutionId) {
    const workflowResult = await tx.query('SELECT payload FROM workflow_executions WHERE project_id=$1 AND id=$2', [projectId, review.workflowExecutionId])
    const workflow = workflowResult.rows[0]?.payload as WorkflowExecution | undefined
    if (!workflow || workflow.taskRunId !== review.taskRunId || (review.nodeRunId !== null && !workflow.nodeRuns.some(node => node.id === review.nodeRunId))) raise('VALIDATION', 'Review Workflow or NodeRun does not match its TaskRun and project.')
  }
  if (review.targetAssetId && review.targetVersionId) {
    const contextAssets = (run.contextSnapshot as WorkflowExecution['contextSnapshot'] | undefined)?.assets
    const snapshot = Array.isArray(contextAssets) ? contextAssets.find(item => item?.asset?.id === review.targetAssetId && item?.version?.id === review.targetVersionId) : undefined
    if (!snapshot || snapshot.asset.projectId !== projectId || snapshot.version.projectId !== projectId || snapshot.version.assetId !== review.targetAssetId) raise('VALIDATION', 'Review target must match an AssetVersion in its TaskRun context snapshot.')
    const historical = previous !== null && previous.targetAssetId === review.targetAssetId && previous.targetVersionId === review.targetVersionId
    const version = await validateAssetVersion(tx, projectId, review.targetAssetId, review.targetVersionId, raise, historical)
    if (!historical && !same(version, snapshot.version)) raise('VALIDATION', 'Review AssetVersion does not match the persisted version snapshot.')
  }
}

async function saveReviewRow(tx: DbExecutor, projectId: string, review: ReviewRecord, expectedRevision: number | null, decisionCommit: boolean, raise: Raise): Promise<QueryResultRow> {
  assertScope(projectId, review.projectId, review.id, raise)
  if (!reviewTransitions[review.status]) raise('VALIDATION', 'Review status is invalid.')
  const oldResult = await tx.query('SELECT revision,payload,archived_at FROM reviews WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, review.id])
  const old = oldResult.rows[0]
  if (old?.archived_at) raise('CONFLICT', 'Archived reviews are read-only.')
  if (old && same(old.payload, record(review))) return old
  if ((old?.revision ?? null) !== expectedRevision || (!old && review.status !== 'open')) raise(old ? 'CONFLICT' : 'VALIDATION', 'Review revision conflict or invalid initial state.')
  const before = old ? old.payload as ReviewRecord : null
  await validateReviewRelations(tx, projectId, review, before, raise)
  if (before) {
    if (before.taskRunId !== review.taskRunId || before.workflowExecutionId !== review.workflowExecutionId || before.nodeRunId !== review.nodeRunId || before.targetAssetId !== review.targetAssetId || before.targetVersionId !== review.targetVersionId || before.createdAt !== review.createdAt) raise('CONFLICT', 'Review source references are immutable.')
    if (before.status !== review.status && !reviewTransitions[before.status]?.includes(review.status)) raise('VALIDATION', 'Review status transition is invalid.')
    if (!['open', 'committing'].includes(before.status) && !same(before, review)) raise('CONFLICT', 'Terminal reviews are immutable.')
  }
  if (['approved', 'changes_requested', 'rejected'].includes(review.status) && !decisionCommit) raise('VALIDATION', 'Review decisions must use the atomic commitDecision operation.')
  const result = before
    ? await tx.query('UPDATE reviews SET revision=revision+1,status=$4,payload=$5 WHERE project_id=$1 AND id=$2 AND revision=$3 AND archived_at IS NULL RETURNING *', [projectId, review.id, expectedRevision, review.status, review])
    : await tx.query('INSERT INTO reviews(id,project_id,task_run_id,workflow_execution_id,node_run_id,target_asset_id,target_version_id,status,created_at,revision,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10) RETURNING *', [review.id, projectId, review.taskRunId, review.workflowExecutionId, review.nodeRunId, review.targetAssetId, review.targetVersionId, review.status, review.createdAt, review])
  if (!result.rowCount) raise('CONFLICT', 'Review revision conflict.')
  return result.rows[0]!
}

async function insertDecisionAction(tx: DbExecutor, projectId: string, action: ApprovalAction, raise: Raise): Promise<{ replayed: boolean; action: ApprovalAction }> {
  assertScope(projectId, action.projectId, action.id, raise)
  if (!validId(action.reviewId) || !validId(action.idempotencyKey) || !validId(action.actorId) || typeof action.comment !== 'string') raise('VALIDATION', 'Approval action is invalid.')
  const reviewResult = await tx.query('SELECT payload FROM reviews WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, action.reviewId])
  const review = reviewResult.rows[0]?.payload as ReviewRecord | undefined
  if (!review) raise('NOT_FOUND', 'Review not found in this project.')
  const expectedStatus = action.decision === 'approve' ? 'approved' : action.decision === 'request_changes' ? 'changes_requested' : 'rejected'
  if (review.taskRunId !== action.taskRunId || review.status !== expectedStatus) raise('VALIDATION', 'Approval action must match the committed Review decision and TaskRun.')
  if (action.decision !== 'approve' && action.outputVersionId !== null) raise('VALIDATION', 'Only an approval action can reference an output AssetVersion.')
  if (action.outputVersionId) {
    if (!review.targetAssetId) raise('VALIDATION', 'An approval output requires a Review target Asset.')
    await validateAssetVersion(tx, projectId, review.targetAssetId, action.outputVersionId, raise)
  }
  const existingActions = await tx.query('SELECT payload FROM review_actions WHERE project_id=$1 AND review_id=$2 FOR UPDATE', [projectId, action.reviewId])
  const decisionActions = existingActions.rows.map(row => row.payload as ApprovalAction).filter(item => ['approve', 'request_changes', 'reject'].includes(item.decision))
  const replay = decisionActions.find(item => item.idempotencyKey === action.idempotencyKey)
  if (replay) {
    if (!same(replay, record(action))) raise('CONFLICT', 'Approval action idempotency key conflicts with existing history.')
    return { replayed: true, action: replay }
  }
  if (decisionActions.length) raise('CONFLICT', 'A conflicting Review decision has already been recorded.')
  const inserted = await tx.query('INSERT INTO review_actions(id,project_id,review_id,idempotency_key,created_at,payload) VALUES($1,$2,$3,$4,$5,$6) RETURNING payload', [action.id, projectId, action.reviewId, action.idempotencyKey, action.createdAt, action])
  return { replayed: false, action: inserted.rows[0]!.payload as ApprovalAction }
}

const workflowTransitions: Record<string, readonly string[]> = {
  pending: ['running', 'cancelled'], running: ['paused', 'awaiting_review', 'succeeded', 'failed', 'cancelled'],
  paused: ['running', 'cancelled'], awaiting_review: ['running', 'needs_revision', 'cancelled', 'failed'],
  needs_revision: ['running', 'cancelled'], succeeded: [], failed: [], cancelled: [],
}
const nodeTransitions: Record<string, readonly string[]> = {
  pending: ['running', 'cancelled'], running: ['awaiting_review', 'succeeded', 'failed', 'cancelled'],
  awaiting_review: ['succeeded', 'failed', 'cancelled'], succeeded: [], failed: [], cancelled: [],
}
const exportTransitions: Record<string, readonly string[]> = { prepared: ['generating', 'failed'], generating: ['ready', 'failed'], failed: ['generating'], ready: [] }
const reviewTransitions: Record<string, readonly string[]> = {
  open: ['committing', 'changes_requested', 'rejected', 'cancelled'],
  committing: ['approved', 'changes_requested', 'rejected', 'open'], approved: [], changes_requested: [], rejected: [], cancelled: [],
}
const terminal = new Set(['succeeded', 'failed', 'cancelled'])

async function getScoped(executor: DbExecutor, table: string, projectId: string, id: string): Promise<QueryResultRow | null> {
  const result = await executor.query(`SELECT * FROM ${table} WHERE project_id=$1 AND id=$2`, [projectId, id])
  return result.rows[0] ?? null
}

export type WorkflowPostgresRepository = {
  saveDefinition(projectId: string, definition: WorkflowDefinition | WorkflowDefinitionV2, expectedRevision: number | null, writer?: {schemaVersion:2;registry:NodeRegistry;canvasInputDraft?:boolean}): Promise<QueryResultRow>
  getDefinition(projectId: string, id: string, revision?: number): Promise<WorkflowDefinition | null>
  listDefinitions(projectId: string, cursor?: string): Promise<WorkflowDefinition[]>
  archiveDefinition(projectId: string, id: string, expectedArchiveRevision: number): Promise<QueryResultRow>
  saveExecution(projectId: string, execution: WorkflowExecution, expectedRevision: number | null, hasCanvasInputs?: boolean): Promise<QueryResultRow>
  getExecution(projectId: string, id: string): Promise<QueryResultRow | null>
  listExecutions(projectId: string, cursor?: string): Promise<WorkflowExecution[]>
  listNodeRuns(projectId: string, executionId: string): Promise<WorkflowNodeRun[]>
  saveOperation(projectId: string, operation: StoredOperation, expectedRevision: number | null): Promise<QueryResultRow>
  getOperation(projectId: string, id: string): Promise<QueryResultRow | null>
}

export type ReviewPostgresRepository = {
  save(projectId: string, review: ReviewRecord, expectedRevision: number | null): Promise<QueryResultRow>
  commitDecision(projectId: string, review: ReviewRecord, expectedRevision: number, operation: ReviewOperation, expectedOperationRevision: number, action: ApprovalAction): Promise<{ replayed: boolean; review: QueryResultRow; action: ApprovalAction }>
  get(projectId: string, id: string): Promise<{ review: ReviewRecord; actions: ApprovalAction[]; operations: (ReviewOpenOperation | ReviewOperation)[] } | null>
  list(projectId: string, cursor?: string): Promise<ReviewRecord[]>
  recordAction(projectId: string, action: ApprovalAction): Promise<{ replayed: boolean; action: ApprovalAction }>
  saveOperation(projectId: string, operation: ReviewOpenOperation | ReviewOperation, expectedRevision: number | null): Promise<QueryResultRow>
  archive(projectId: string, id: string, expectedArchiveRevision: number): Promise<QueryResultRow>
}

export type ExportPostgresRepository = {
  save(projectId: string, exportRecord: ExportRecord, expectedRevision: number | null): Promise<QueryResultRow>
  get(projectId: string, id: string): Promise<ExportRecord | null>
  list(projectId: string, cursor?: string): Promise<ExportRecord[]>
  listRevisions(projectId: string, id: string): Promise<ExportRecord[]>
  archive(projectId: string, id: string, expectedArchiveRevision: number): Promise<QueryResultRow>
}

export type WorkflowReviewExportRepositories = {
  workflows: WorkflowPostgresRepository
  reviews: ReviewPostgresRepository
  exports: ExportPostgresRepository
}

export function createWorkflowReviewExportRepositories(config: Config): WorkflowReviewExportRepositories {
  const { executor, atomic, raise } = config
  const workflows: WorkflowPostgresRepository = {
    saveDefinition: (projectId, definition, expectedRevision, writer) => atomic(async tx => {
      assertScope(projectId, definition.projectId, definition.id, raise)
      if (!Number.isInteger(definition.revision) || definition.revision < 1) raise('VALIDATION', 'Workflow definition revision is invalid.')
      const incoming=readWorkflowDefinition(definition)
      if(!incoming.ok||incoming.value.sourceSchemaVersion!==(writer?.schemaVersion??1))return raise('UNSUPPORTED_SCHEMA','Workflow schema version is not writable through this repository.')
      const workflowOutputs=incoming.value.definition.workflowOutputs
      const persistedDefinition=workflowOutputs?{...definition,workflowOutputs}:definition
      const current = await tx.query('SELECT revision,payload,archived_at FROM workflow_definitions WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, definition.id])
      const old = current.rows[0]
      if (old?.archived_at) raise('CONFLICT', 'Archived workflow definitions are read-only.')
      if(old){const persisted=readWorkflowDefinition(old.payload);if(!persisted.ok||persisted.value.sourceSchemaVersion>(writer?.schemaVersion??1))raise('UNSUPPORTED_SCHEMA','A versioned Workflow definition is read-only to this writer.')}
      if(old&&definition.revision===old.revision&&same(old.payload,record(persistedDefinition)))return old
      const versionGuard=guardWorkflowWriterVersion(old?.payload??null,definition,writer?.schemaVersion??1,writer?.registry)
      if(!versionGuard.ok){
        if(versionGuard.error.code==='UNSUPPORTED_SCHEMA'||versionGuard.error.code==='READ_ONLY')raise('UNSUPPORTED_SCHEMA',versionGuard.error.message)
        if(versionGuard.error.code==='REVISION_CONFLICT')raise('CONFLICT',versionGuard.error.message)
        raise('VALIDATION',versionGuard.error.message)
      }
      if(writer){
        const prior=writer.canvasInputDraft&&old?readWorkflowDefinition(old.payload,writer.registry):null
        const validation=prior?.ok&&prior.value.sourceSchemaVersion===2
          ?validateCanvasInputDraft(incoming.value.definition,prior.value.definition,writer.registry)
          :validateVersionedGraph(definition,writer.registry)
        if(!validation.structurallyValid)raise('VALIDATION','Invalid versioned graph.')
      }else validateWorkflowGraph(definition as WorkflowDefinition, raise)
      const expectedNext = expectedRevision === null ? 1 : expectedRevision + 1
      if (definition.revision !== expectedNext || (old?.revision ?? null) !== expectedRevision) raise(old ? 'CONFLICT' : 'NOT_FOUND', 'Workflow definition revision conflict.')
      let head: QueryResultRow
      if (!old) {
        head = (await tx.query('INSERT INTO workflow_definitions(id,project_id,revision,created_at,payload) VALUES($1,$2,$3,$4,$5) RETURNING *', [definition.id, projectId, definition.revision, definition.createdAt, persistedDefinition])).rows[0]!
      } else {
        head = (await tx.query('UPDATE workflow_definitions SET revision=$3,created_at=$4,payload=$5 WHERE project_id=$1 AND id=$2 AND revision=$6 AND archived_at IS NULL RETURNING *', [projectId, definition.id, definition.revision, definition.createdAt, persistedDefinition, expectedRevision])).rows[0]!
        if (!head) raise('CONFLICT', 'Workflow definition revision conflict.')
      }
      await tx.query('INSERT INTO workflow_definition_revisions(project_id,definition_id,revision,created_at,payload) VALUES($1,$2,$3,$4,$5)', [projectId, definition.id, definition.revision, definition.createdAt, persistedDefinition])
      return head
    }),
    getDefinition: async (projectId, id, revision) => {
      const result = revision === undefined
        ? await executor.query('SELECT revision,payload FROM workflow_definitions WHERE project_id=$1 AND id=$2', [projectId, id])
        : await executor.query('SELECT revision,payload FROM workflow_definition_revisions WHERE project_id=$1 AND definition_id=$2 AND revision=$3', [projectId, id, revision])
      return (result.rows[0]?.payload as WorkflowDefinition | undefined) ?? null
    },
    listDefinitions: async (projectId, cursor) => {
      const result = await executor.query('SELECT payload FROM workflow_definitions WHERE project_id=$1 AND archived_at IS NULL AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT 50', [projectId, cursor ?? null])
      return result.rows.map(row => row.payload as WorkflowDefinition)
    },
    archiveDefinition: (projectId, id, expectedArchiveRevision) => atomic(async tx => {
      const updated = await tx.query('UPDATE workflow_definitions SET archived_at=coalesce(archived_at,now()),archive_revision=archive_revision+1 WHERE project_id=$1 AND id=$2 AND archive_revision=$3 AND archived_at IS NULL RETURNING *', [projectId, id, expectedArchiveRevision])
      if (updated.rowCount) return updated.rows[0]!
      const current = await tx.query('SELECT * FROM workflow_definitions WHERE project_id=$1 AND id=$2', [projectId, id])
      if (!current.rowCount) raise('NOT_FOUND', 'Workflow definition not found in this project.')
      if (current.rows[0].archived_at && current.rows[0].archive_revision === expectedArchiveRevision + 1) return current.rows[0]!
      raise('CONFLICT', 'Workflow archive revision conflict.')
    }),
    saveExecution: (projectId, execution, expectedRevision, hasCanvasInputs) => atomic(async tx => {
      assertScope(projectId, execution.projectId, execution.id, raise)
      if (!Number.isInteger(execution.workflowRevision) || execution.workflowRevision < 1 || !workflowTransitions[execution.status]) raise('VALIDATION', 'Workflow execution is invalid.')
      const oldResult = await tx.query('SELECT revision,payload FROM workflow_executions WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, execution.id])
      const old = oldResult.rows[0]
      if (old && same(old.payload, record(execution))) return old
      const revision = expectedRevision === null ? 1 : expectedRevision + 1
      if ((old?.revision ?? null) !== expectedRevision) raise(old ? 'CONFLICT' : 'NOT_FOUND', 'Workflow execution revision conflict.')
      if (!old && execution.status !== 'pending') raise('VALIDATION', 'New workflow executions must start pending.')
      if (old) {
        const previous = old.payload as WorkflowExecution
        if (previous.taskRunId !== execution.taskRunId || previous.workflowDefinitionId !== execution.workflowDefinitionId || previous.workflowRevision !== execution.workflowRevision || !same(previous.definitionSnapshot, execution.definitionSnapshot) || !same(previous.contextSnapshot, execution.contextSnapshot)) raise('CONFLICT', 'Workflow execution snapshots are immutable.')
        if (previous.nodeRuns.some(before => !execution.nodeRuns.some(after => after.id === before.id))) raise('CONFLICT', 'Workflow node history cannot be removed.')
        if (previous.status !== execution.status && !workflowTransitions[previous.status]?.includes(execution.status)) raise('VALIDATION', 'Workflow status transition is invalid.')
        if (terminal.has(previous.status) && !same(previous, execution)) raise('CONFLICT', 'Terminal workflow executions are immutable.')
      }
      const definitionResult = await tx.query('SELECT payload FROM workflow_definition_revisions WHERE project_id=$1 AND definition_id=$2 AND revision=$3', [projectId, execution.workflowDefinitionId, execution.workflowRevision])
      const formalDefinition = definitionResult.rows[0]?.payload as WorkflowDefinition | undefined
      if (!formalDefinition || !same(formalDefinition, execution.definitionSnapshot)) raise('VALIDATION', 'Workflow execution snapshot does not match its persisted definition revision.')
      if ('schemaVersion' in formalDefinition! && formalDefinition.schemaVersion===2 && (old||hasCanvasInputs)) {
        if(!validateVersionedGraph(formalDefinition).structurallyValid)raise('VALIDATION','Invalid versioned graph.')
      } else validateWorkflowGraph(formalDefinition!, raise)
      const taskRun = await validateTaskRun(tx, projectId, execution.taskRunId, raise)
      if (!same(taskRun.contextSnapshot, execution.contextSnapshot)) raise('VALIDATION', 'Workflow execution context does not match its TaskRun snapshot.')
      if (!old) {
        if (!execution.contextSnapshot || execution.contextSnapshot.projectId !== projectId || !Array.isArray(execution.contextSnapshot.assets)) raise('VALIDATION', 'Workflow execution context snapshot is invalid.')
        for (const item of execution.contextSnapshot.assets) {
          if (!item?.asset || !item.version || !validId(item.asset.id) || !validId(item.version.id) || item.asset.projectId !== projectId || item.version.projectId !== projectId || item.version.assetId !== item.asset.id) raise('VALIDATION', 'Workflow execution contains a cross-project asset snapshot.')
          const version = await validateAssetVersion(tx, projectId, item.asset.id, item.version.id, raise)
          if (!same(version, item.version)) raise('VALIDATION', 'Workflow execution AssetVersion snapshot does not match persisted history.')
        }
      }
      const nodeIds = new Set<string>()
      const row = old
        ? (await tx.query('UPDATE workflow_executions SET revision=$3,status=$4,completed_at=$5,payload=$6 WHERE project_id=$1 AND id=$2 AND revision=$7 RETURNING *', [projectId, execution.id, revision, execution.status, execution.completedAt, execution, expectedRevision])).rows[0]
        : (await tx.query('INSERT INTO workflow_executions(id,project_id,task_run_id,workflow_definition_id,workflow_revision,status,revision,created_at,completed_at,definition_snapshot,context_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *', [execution.id, projectId, execution.taskRunId, execution.workflowDefinitionId, execution.workflowRevision, execution.status, revision, execution.createdAt, execution.completedAt, execution.definitionSnapshot, execution.contextSnapshot, execution])).rows[0]
      if (!row) raise('CONFLICT', 'Workflow execution revision conflict.')
      for (const node of execution.nodeRuns) {
        if (!validId(node.id) || nodeIds.has(node.id) || !Number.isInteger(node.attempts) || node.attempts < 1 || !Array.isArray(node.inputRefs) || !Array.isArray(node.outputRefs) || node.executionId !== execution.id || !execution.definitionSnapshot.nodes.some(def => def.id === node.nodeId) || !nodeTransitions[node.status]) raise('VALIDATION', 'Workflow node run is invalid.')
        nodeIds.add(node.id)
        const prior = old?.payload.nodeRuns?.find((item: WorkflowNodeRun) => item.id === node.id)
        if (prior && (prior.nodeId !== node.nodeId || prior.executionId !== node.executionId || prior.attempts !== node.attempts || !same(prior.inputRefs, node.inputRefs))) raise('CONFLICT', 'Workflow node input history is immutable.')
        if (prior && prior.status !== node.status && !nodeTransitions[prior.status]?.includes(node.status)) raise('VALIDATION', 'Workflow node status transition is invalid.')
        if (!prior && node.status !== 'pending') raise('VALIDATION', 'New workflow node runs must start pending.')
        if (prior && terminal.has(prior.status) && !same(prior,node)) raise('CONFLICT','Terminal node history is immutable.')
        if (prior) await tx.query('UPDATE workflow_node_runs SET status=$4,payload=$5,revision=revision+1 WHERE project_id=$1 AND execution_id=$2 AND id=$3', [projectId, execution.id, node.id, node.status, node])
        else await tx.query('INSERT INTO workflow_node_runs(id,project_id,execution_id,node_id,status,attempts,revision,payload) VALUES($1,$2,$3,$4,$5,$6,1,$7)', [node.id, projectId, execution.id, node.nodeId, node.status, node.attempts, node])
      }
      return row
    }),
    getExecution: (projectId, id) => getScoped(executor, 'workflow_executions', projectId, id),
    listExecutions: async (projectId, cursor) => {
      const result = await executor.query('SELECT payload FROM workflow_executions WHERE project_id=$1 AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT 50', [projectId, cursor ?? null])
      return result.rows.map(row => row.payload as WorkflowExecution)
    },
    listNodeRuns: async (projectId, executionId) => {
      const result = await executor.query('SELECT payload FROM workflow_node_runs WHERE project_id=$1 AND execution_id=$2 ORDER BY node_id,attempts,id', [projectId, executionId])
      return result.rows.map(row => row.payload as WorkflowNodeRun)
    },
    saveOperation: (projectId, operation, expectedRevision) => saveOperation(config, 'workflow_operations', projectId, operation, expectedRevision, (value): value is WorkflowStartOperation => 'definitionSnapshot' in value),
    getOperation: (projectId, id) => getScoped(executor, 'workflow_operations', projectId, id),
  }

  const reviews: ReviewPostgresRepository = {
    save: (projectId, review, expectedRevision) => atomic(tx => saveReviewRow(tx, projectId, review, expectedRevision, false, raise)),
    commitDecision: (projectId, review, expectedRevision, operation, expectedOperationRevision, action) => atomic(async tx => {
      assertScope(projectId, operation.projectId, operation.id, raise)
      const status = operation.decision === 'approve' ? 'approved' : operation.decision === 'request_changes' ? 'changes_requested' : 'rejected'
      if (operation.state !== 'decision_recorded' || operation.reviewId !== review.id || operation.taskRunId !== review.taskRunId || operation.decision !== action.decision || operation.actorId !== action.actorId || operation.targetAssetId !== review.targetAssetId || operation.targetVersionId !== review.targetVersionId || operation.outputVersionId !== action.outputVersionId || review.status !== status || action.projectId !== projectId || action.reviewId !== review.id || action.taskRunId !== review.taskRunId) raise('VALIDATION', 'Review decision, operation, action, and status must agree.')
      const lockedReview = await tx.query('SELECT revision,payload FROM reviews WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, review.id])
      if (!lockedReview.rowCount) raise('NOT_FOUND', 'Review not found in this project.')
      if (operation.workflowTransitionOperationId) {
        const transition = await tx.query('SELECT payload FROM workflow_operations WHERE project_id=$1 AND id=$2', [projectId, operation.workflowTransitionOperationId])
        const transitionPayload = transition.rows[0]?.payload as WorkflowTransitionOperation | undefined
        if (!transitionPayload || transitionPayload.taskRunId !== review.taskRunId || transitionPayload.state === 'aborted') raise('VALIDATION', 'Review decision Workflow transition does not belong to this TaskRun and project.')
      }
      const existingAction = await tx.query('SELECT payload FROM review_actions WHERE project_id=$1 AND review_id=$2 AND idempotency_key=$3', [projectId, review.id, action.idempotencyKey])
      if (existingAction.rowCount) {
        const existingReview = lockedReview.rows[0].payload as ReviewRecord
        const existingOperation = await tx.query('SELECT payload,state FROM review_operations WHERE project_id=$1 AND id=$2', [projectId, operation.id])
        if (!same(existingAction.rows[0].payload, record(action)) || !same(existingReview, record(review)) || !existingOperation.rowCount || existingOperation.rows[0].state !== 'completed' || !same(existingOperation.rows[0].payload, record({ ...operation, state: 'completed' }))) raise('CONFLICT', 'Review decision idempotency key conflicts with committed history.')
        return { replayed: true, review: lockedReview.rows[0], action: existingAction.rows[0].payload as ApprovalAction }
      }
      const txConfig: Config = { executor: tx, atomic: async work => work(tx), raise }
      const operationAtDecision = await saveOperation(txConfig, 'review_operations', projectId, operation, expectedOperationRevision, (value): value is ReviewOpenOperation => !('decision' in value))
      const savedReview = await saveReviewRow(tx, projectId, review, expectedRevision, true, raise)
      const savedAction = await insertDecisionAction(tx, projectId, action, raise)
      const completedOperation = { ...operation, state: 'completed' as const }
      await saveOperation(txConfig, 'review_operations', projectId, completedOperation, Number(operationAtDecision.revision), (value): value is ReviewOpenOperation => !('decision' in value))
      return { replayed: false, review: savedReview, action: savedAction.action }
    }),
    get: async (projectId, id) => {
      const [reviewResult, actionResult, operationResult] = await Promise.all([
        executor.query('SELECT payload FROM reviews WHERE project_id=$1 AND id=$2', [projectId, id]),
        executor.query('SELECT payload FROM review_actions WHERE project_id=$1 AND review_id=$2 ORDER BY created_at,id', [projectId, id]),
        executor.query('SELECT payload FROM review_operations WHERE project_id=$1 AND review_id=$2 ORDER BY created_at,id', [projectId, id]),
      ])
      if (!reviewResult.rowCount) return null
      return { review: reviewResult.rows[0].payload as ReviewRecord, actions: actionResult.rows.map(row => row.payload as ApprovalAction), operations: operationResult.rows.map(row => row.payload as ReviewOpenOperation | ReviewOperation) }
    },
    list: async (projectId, cursor) => {
      const result = await executor.query('SELECT payload FROM reviews WHERE project_id=$1 AND archived_at IS NULL AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT 50', [projectId, cursor ?? null])
      return result.rows.map(row => row.payload as ReviewRecord)
    },
    recordAction: (projectId, action) => atomic(async tx => {
      assertScope(projectId, action.projectId, action.id, raise)
      const existing = await tx.query('SELECT payload FROM review_actions WHERE project_id=$1 AND review_id=$2 AND idempotency_key=$3', [projectId, action.reviewId, action.idempotencyKey])
      if (existing.rowCount && same(existing.rows[0].payload, record(action))) return { replayed: true, action: existing.rows[0].payload as ApprovalAction }
      if (existing.rowCount) raise('CONFLICT', 'Approval action idempotency key conflicts with existing history.')
      return raise('VALIDATION', 'New approval actions must be committed atomically with the Review decision.')
    }),
    saveOperation: (projectId, operation, expectedRevision) => saveOperation(config, 'review_operations', projectId, operation, expectedRevision, (value): value is ReviewOpenOperation => !('decision' in value)),
    archive: (projectId, id, expectedArchiveRevision) => atomic(async tx => {
      const current = await tx.query('SELECT payload FROM reviews WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, id])
      if (!current.rowCount) raise('NOT_FOUND', 'Review not found in this project.')
      if (['open', 'committing'].includes((current.rows[0].payload as ReviewRecord).status)) raise('VALIDATION', 'Active reviews cannot be archived.')
      return archiveRow(tx, 'reviews', projectId, id, expectedArchiveRevision, raise)
    }),
  }

  const exports: ExportPostgresRepository = {
    save: (projectId, exportRecord, expectedRevision) => atomic(async tx => {
      assertScope(projectId, exportRecord.projectId, exportRecord.id, raise)
      if (!exportTransitions[exportRecord.status] || !Number.isInteger(exportRecord.revision) || exportRecord.revision < 1 || !validId(exportRecord.actorId) || !validId(exportRecord.idempotencyKey) || !validId(exportRecord.payloadHash) || !['original', 'zip'].includes(exportRecord.format) || !Array.isArray(exportRecord.sourceSnapshot) || exportRecord.sourceSnapshot.length === 0 || (exportRecord.format === 'original' && exportRecord.sourceSnapshot.length !== 1) || !Number.isFinite(Date.parse(exportRecord.createdAt)) || !Number.isFinite(Date.parse(exportRecord.updatedAt))) raise('VALIDATION', 'Export record is invalid.')
      const oldResult = await tx.query('SELECT revision,payload FROM export_records WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, exportRecord.id])
      const old = oldResult.rows[0]
      if (old && exportRecord.revision === old.revision && same(old.payload, record(exportRecord))) return old
      if ((old?.revision ?? null) !== expectedRevision || exportRecord.revision !== (expectedRevision === null ? 1 : expectedRevision + 1)) raise(old ? 'CONFLICT' : 'NOT_FOUND', 'Export revision conflict.')
      const fixed = (value: ExportRecord) => ({ id: value.id, projectId: value.projectId, actorId: value.actorId, idempotencyKey: value.idempotencyKey, payloadHash: value.payloadHash, format: value.format, sourceSnapshot: value.sourceSnapshot, createdAt: value.createdAt })
      if (!old && exportRecord.status !== 'prepared') raise('VALIDATION', 'New exports must start prepared.')
      if (old) {
        const before = old.payload as ExportRecord
        if (!same(fixed(before), fixed(exportRecord))) raise('CONFLICT', 'Export source snapshots are immutable.')
        if (!exportTransitions[before.status]?.includes(exportRecord.status)) raise('VALIDATION', 'Export status transition is invalid.')
        if (before.status === 'failed' && !before.failure?.retryable) raise('VALIDATION', 'Non-retryable exports cannot be restarted.')
      } else {
        for (const source of exportRecord.sourceSnapshot) {
          if (!source?.asset || !source.version || !source.material || source.asset.projectId !== projectId || source.version.projectId !== projectId || source.material.projectId !== projectId || source.version.assetId !== source.asset.id) raise('VALIDATION', 'Export source contains a cross-project or mismatched AssetVersion.')
          const version = await validateAssetVersion(tx, projectId, source.asset.id, source.version.id, raise)
          if (!same(version, source.version)) raise('VALIDATION', 'Export AssetVersion snapshot does not match persisted history.')
          const versionMaterial = version.material as { id?: string; uri?: string } | undefined
          if (versionMaterial?.id !== source.material.materialId || versionMaterial.uri !== source.material.uri) raise('VALIDATION', 'Export Material does not match the AssetVersion material reference.')
          const metadataResult = await tx.query('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2', [projectId, source.material.materialId])
          const metadata = metadataResult.rows[0]?.payload as JsonRecord | undefined
          const referenceResult = metadata ? null : await tx.query("SELECT 1 FROM material_references WHERE project_id=$1 AND material_id=$2 AND owner_type='asset_version' AND owner_id=$3 LIMIT 1", [projectId, source.material.materialId, source.version.id])
          if (metadata) {
            const matchingFields = ['uri', 'mediaType', 'originalFileName', 'sizeBytes', 'sha256', 'actual', 'mock']
            if (metadata.projectId !== projectId || metadata.materialId !== source.material.materialId || matchingFields.some(key => !same(metadata[key], record(source.material)[key]))) raise('VALIDATION', 'Export Material metadata does not match its project and source snapshot.')
          } else if (!referenceResult?.rowCount) raise('VALIDATION', 'Export Material has no valid project metadata or AssetVersion reference.')
        }
      }
      if ((exportRecord.status === 'failed') !== (exportRecord.failure !== null) || (exportRecord.status === 'ready') !== (exportRecord.file !== null)) raise('VALIDATION', 'Export status must match its file or failure snapshot.')
      if (exportRecord.file && (exportRecord.file.projectId !== projectId || !validId(exportRecord.file.fileName) || !validId(exportRecord.file.mediaType) || !Number.isInteger(exportRecord.file.sizeBytes) || exportRecord.file.sizeBytes <= 0 || !/^[a-f0-9]{64}$/.test(exportRecord.file.sha256) || !Number.isFinite(Date.parse(exportRecord.file.createdAt)))) raise('VALIDATION', 'Export file metadata is invalid.')
      const result = old
        ? await tx.query('UPDATE export_records SET revision=$3,status=$4,file_metadata=$5,payload_hash=$6,payload=$7,updated_at=$8 WHERE project_id=$1 AND id=$2 AND revision=$9 RETURNING *', [projectId, exportRecord.id, exportRecord.revision, exportRecord.status, exportRecord.file, exportRecord.payloadHash, exportRecord, exportRecord.updatedAt, expectedRevision])
        : await tx.query('INSERT INTO export_records(id,project_id,revision,actor_id,idempotency_key,payload_hash,status,source_snapshot,file_metadata,payload,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *', [exportRecord.id, projectId, exportRecord.revision, exportRecord.actorId, exportRecord.idempotencyKey, exportRecord.payloadHash, exportRecord.status, JSON.stringify(exportRecord.sourceSnapshot), exportRecord.file, exportRecord, exportRecord.createdAt, exportRecord.updatedAt])
      if (!result.rowCount) raise('CONFLICT', 'Export revision conflict or idempotency key collision.')
      await tx.query('INSERT INTO export_revision_history(project_id,export_id,revision,status,created_at,payload) VALUES($1,$2,$3,$4,$5,$6)', [projectId, exportRecord.id, exportRecord.revision, exportRecord.status, exportRecord.updatedAt, exportRecord])
      return result.rows[0]!
    }),
    get: async (projectId, id) => {
      const result = await executor.query('SELECT payload FROM export_records WHERE project_id=$1 AND id=$2', [projectId, id])
      return (result.rows[0]?.payload as ExportRecord | undefined) ?? null
    },
    list: async (projectId, cursor) => {
      const result = await executor.query('SELECT payload FROM export_records WHERE project_id=$1 AND archived_at IS NULL AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT 50', [projectId, cursor ?? null])
      return result.rows.map(row => row.payload as ExportRecord)
    },
    listRevisions: async (projectId, id) => {
      const result = await executor.query('SELECT payload FROM export_revision_history WHERE project_id=$1 AND export_id=$2 ORDER BY revision', [projectId, id])
      return result.rows.map(row => row.payload as ExportRecord)
    },
    archive: (projectId, id, expectedArchiveRevision) => atomic(async tx => {
      const current = await tx.query('SELECT payload FROM export_records WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, id])
      if (!current.rowCount) raise('NOT_FOUND', 'Export not found in this project.')
      if (['prepared', 'generating'].includes((current.rows[0].payload as ExportRecord).status)) raise('VALIDATION', 'Active exports cannot be archived.')
      return archiveRow(tx, 'export_records', projectId, id, expectedArchiveRevision, raise)
    }),
  }
  return { workflows, reviews, exports }
}

function saveOperation(config: Config, table: 'workflow_operations' | 'review_operations', projectId: string, operation: StoredOperation, expectedRevision: number | null, kind: (value: StoredOperation) => boolean): Promise<QueryResultRow> {
  const { atomic, raise } = config
  return atomic(async tx => {
    assertScope(projectId, operation.projectId, operation.id, raise)
    if (!validId(operation.idempotencyKey) || !validId(operation.payloadHash)) raise('VALIDATION', 'Operation idempotency metadata is invalid.')
    const operationKind = kind(operation) ? (table === 'workflow_operations' ? 'start' : 'open') : (table === 'workflow_operations' ? 'transition' : 'decision')
    const parentField = table === 'workflow_operations' ? 'execution_id' : 'review_id'
    const parentId = table === 'workflow_operations'
      ? ('executionId' in operation ? operation.executionId : raise('VALIDATION', 'Workflow operation is invalid.'))
      : ('reviewId' in operation ? operation.reviewId : raise('VALIDATION', 'Review operation is invalid.'))
    const oldResult = await tx.query(`SELECT * FROM ${table} WHERE project_id=$1 AND id=$2 FOR UPDATE`, [projectId, operation.id])
    const old = oldResult.rows[0]
    const immutable = (value: StoredOperation) => {
      const result = { ...record(value), state: 'prepared' } as JsonRecord
      if (table === 'review_operations' && 'decision' in value) result.outputVersionId = null
      return result
    }
    if (old && !same(immutable(old.payload as StoredOperation), immutable(operation))) raise('CONFLICT', 'Operation input and idempotency metadata are immutable.')
    if (old && same(old.payload, record(operation))) return old
    const revision = expectedRevision === null ? 1 : expectedRevision + 1
    if ((old?.revision ?? null) !== expectedRevision) raise(old ? 'CONFLICT' : 'NOT_FOUND', 'Operation revision conflict.')
    if (old && (old.idempotency_key !== operation.idempotencyKey || old.payload_hash !== operation.payloadHash || old.operation_kind !== operationKind)) raise('CONFLICT', 'Operation input and idempotency metadata are immutable.')
    const nextStates: Record<string, readonly string[]> = table === 'workflow_operations'
      ? operationKind === 'start'
        ? { prepared: ['execution_committed', 'aborted'], execution_committed: ['run_linked'], run_linked: ['completed'], completed: [], aborted: [] }
        : { prepared: ['execution_committed', 'aborted'], execution_committed: ['run_synced'], run_synced: ['completed'], completed: [], aborted: [] }
      : operationKind === 'open'
        ? { prepared: ['review_created', 'aborted'], review_created: ['execution_synced', 'completed'], execution_synced: ['completed'], completed: [], aborted: [] }
        : { prepared: ['asset_committed', 'decision_recorded', 'aborted'], asset_committed: ['decision_recorded'], decision_recorded: ['completed'], completed: [], aborted: [] }
    if (!old && operation.state !== 'prepared') raise('VALIDATION', 'New operations must start prepared.')
    if (old && old.state !== operation.state && !nextStates[old.state]?.includes(operation.state)) raise('VALIDATION', 'Operation state transition is invalid.')
    const payload = record(operation)
    const result = old
      ? await tx.query(`UPDATE ${table} SET state=$4,revision=$5,payload=$6 WHERE project_id=$1 AND id=$2 AND revision=$3 RETURNING *`, [projectId, operation.id, expectedRevision, operation.state, revision, payload])
      : await tx.query(`INSERT INTO ${table}(id,project_id,${parentField},operation_kind,idempotency_key,payload_hash,state,revision,created_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8,$9) ON CONFLICT DO NOTHING RETURNING *`, [operation.id, projectId, parentId, operationKind, operation.idempotencyKey, operation.payloadHash, operation.state, operation.createdAt, payload])
    if (result.rowCount) return result.rows[0]!
    const sameKey = await tx.query(`SELECT * FROM ${table} WHERE project_id=$1 AND idempotency_key=$2`, [projectId, operation.idempotencyKey])
    if (!sameKey.rowCount || sameKey.rows[0].payload_hash !== operation.payloadHash || !same(immutable(sameKey.rows[0].payload), immutable(operation))) raise('CONFLICT', 'Operation idempotency key conflicts with existing history.')
    return sameKey.rows[0]!
  })
}

async function archiveRow(executor: DbExecutor, table: 'workflow_definitions' | 'reviews' | 'export_records', projectId: string, id: string, expectedArchiveRevision: number, raise: Raise): Promise<QueryResultRow> {
  const update = await executor.query(`UPDATE ${table} SET archived_at=coalesce(archived_at,now()),archive_revision=archive_revision+1 WHERE project_id=$1 AND id=$2 AND archive_revision=$3 AND archived_at IS NULL RETURNING *`, [projectId, id, expectedArchiveRevision])
  if (update.rowCount) return update.rows[0]!
  const current = await executor.query(`SELECT * FROM ${table} WHERE project_id=$1 AND id=$2`, [projectId, id])
  if (!current.rowCount) raise('NOT_FOUND', 'Record not found in this project.')
  if (current.rows[0].archived_at && current.rows[0].archive_revision === expectedArchiveRevision + 1) return current.rows[0]!
  raise('CONFLICT', 'Archive revision conflict.')
}
