import type { Pool } from 'pg'
import type { ProjectRole } from '../authorization/policy.ts'
import type { WorkflowExecution, WorkflowNodeRun } from '../../../../src/infrastructure/repository/domain.ts'
import { definitionProjection, withoutCredentials } from '../workflow-projection/response.ts'
import { readCommittedInlineOutputs } from './outputs.ts'
import { safeNodeValue } from './executor.ts'

/**
 * The only Server read model for Workflow Execution state and committed results.
 * The underlying tables remain append-only/compatible; callers consume this
 * versioned projection instead of composing state from job and aggregate rows.
 */
export const WORKFLOW_EXECUTION_READ_MODEL_VERSION = 1 as const
export type WorkflowExecutionReadModelVersion = typeof WORKFLOW_EXECUTION_READ_MODEL_VERSION

const executionStates = ['pending', 'running', 'paused', 'awaiting_review', 'needs_revision', 'succeeded', 'failed', 'cancelled'] as const
type Cursor = { projectId: string; createdAt: string; id: string; filter: string; nodeId?: string; attempt?: number }
export class WorkflowExecutionReadModelError extends Error {
  readonly code: string
  constructor(code: string) { super(code); this.code = code; this.name = 'WorkflowExecutionReadModelError' }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
function encodeCursor(cursor: Cursor): string { return Buffer.from(JSON.stringify(cursor)).toString('base64url') }
function decodeCursor(value: string | undefined, projectId: string, filter: string): Cursor | null {
  if (!value) return null
  try {
    const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Cursor
    if (!decoded || decoded.projectId !== projectId || decoded.filter !== filter || typeof decoded.createdAt !== 'string' || !Number.isFinite(Date.parse(decoded.createdAt)) || typeof decoded.id !== 'string') throw new WorkflowExecutionReadModelError('INVALID_CURSOR')
    return decoded
  } catch (error) { if (error instanceof WorkflowExecutionReadModelError) throw error; throw new WorkflowExecutionReadModelError('INVALID_CURSOR') }
}
function limitValue(value: string | null, max = 100): number {
  if (value === null) return 20
  if (!/^[0-9]{1,3}$/.test(value)) throw new WorkflowExecutionReadModelError('INVALID_LIMIT')
  const limit = Number(value)
  if (limit < 1 || limit > max) throw new WorkflowExecutionReadModelError('INVALID_LIMIT')
  return limit
}
function safeNodeError(value: string | null): string | null {
  if (!value) return null
  return ['definitive', 'retryable', 'outcome_unknown', 'cancelled', 'dependency_failed', 'dispatch_limit', 'model_calls_disabled', 'model_concurrency_limit', 'blocked_by_recovery', 'provider_rejected', 'prompt_too_long', 'input_validation', 'output_validation', 'executor_unavailable', 'authorization', 'graph_contract', 'transient'].includes(value) ? value : 'Execution detail is hidden.'
}
function summary(execution: WorkflowExecution) {
  return { id: execution.id, workflowId: execution.workflowDefinitionId, definitionRevision: execution.workflowRevision, status: execution.status, createdAt: execution.createdAt, completedAt: execution.completedAt, nodeCount: execution.nodeRuns.length }
}
function nodeView(node: WorkflowNodeRun, role: ProjectRole) {
  return { id: node.id, nodeId: node.nodeId, status: node.status, attempts: node.attempts, ...(role === 'owner' || role === 'editor' ? { inputRefs: node.inputRefs, outputRefs: node.outputRefs } : {}), error: safeNodeError(node.error) }
}

export class WorkflowExecutionReadModel {
  private readonly pool: Pool
  private readonly simulation: boolean
  constructor(pool: Pool, simulation = false) { this.pool = pool; this.simulation = simulation }

  async list(projectId: string, query: URLSearchParams) {
    const limit = limitValue(query.get('limit')), status = query.get('status'), definitionId = query.get('definitionId')
    if (status && !executionStates.includes(status as typeof executionStates[number])) throw new WorkflowExecutionReadModelError('INVALID_STATUS_FILTER')
    if (definitionId !== null && (!definitionId || definitionId.length > 160)) throw new WorkflowExecutionReadModelError('INVALID_DEFINITION_FILTER')
    const filter = stable({ status: status ?? null, definitionId: definitionId ?? null }), cursor = decodeCursor(query.get('cursor') ?? undefined, projectId, filter)
    const rows = await this.pool.query<{ id: string; created_at: Date | string; payload: WorkflowExecution }>('SELECT id,created_at,payload FROM workflow_executions WHERE project_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR workflow_definition_id=$3) AND ($4::timestamptz IS NULL OR (created_at,id)<($4::timestamptz,$5::text)) ORDER BY created_at DESC,id DESC LIMIT $6', [projectId, status ?? null, definitionId, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1])
    const items = rows.rows.slice(0, limit).map(row => summary(row.payload)), last = rows.rows[Math.min(limit, rows.rows.length) - 1]
    const nextCursor = rows.rows.length > limit && last ? encodeCursor({ projectId, createdAt: new Date(last.created_at).toISOString(), id: last.id, filter }) : null
    return { readModelVersion: WORKFLOW_EXECUTION_READ_MODEL_VERSION, items, executions: items, nextCursor }
  }

  async detail(projectId: string, executionId: string, role: ProjectRole, actorId: string) {
    const row = await this.pool.query<{ payload: WorkflowExecution; revision: number }>('SELECT payload,revision FROM workflow_executions WHERE project_id=$1 AND id=$2', [projectId, executionId])
    if (!row.rowCount) throw new WorkflowExecutionReadModelError('NOT_FOUND')
    const execution = row.rows[0]!.payload
    const job = (await this.pool.query<{ state: string; recovery_state: string; cancel_requested_at: Date | string | null; actor_id: string }>('SELECT state,recovery_state,cancel_requested_at,actor_id FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2', [projectId, executionId])).rows[0]
    const runtime = await this.runtimeView(projectId, executionId)
    const committed = await this.pool.query<{ count: number }>('SELECT count(*)::int AS count FROM workflow_output_slots s JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state=\'succeeded\' WHERE s.project_id=$1 AND s.execution_id=$2', [projectId, executionId])
    return { readModelVersion: WORKFLOW_EXECUTION_READ_MODEL_VERSION, ...runtime, committedOutputCount: committed.rows[0]!.count, canCancel: (role === 'owner' || role === 'editor' && job?.actor_id === actorId) && !!job && ['queued', 'running', 'waiting_approval'].includes(job.state), mode: this.simulation ? 'simulation' : 'runtime', runRetry: false, nodeRetry: false, execution: summary(execution), revision: row.rows[0]!.revision, recoveryState: job?.recovery_state ?? 'ready', cancelRequested: Boolean(job?.cancel_requested_at), nodes: execution.nodeRuns.map(node => ({ ...nodeView(node, role), ...runtime })), nodeRuns: execution.nodeRuns.map(node => ({ ...nodeView(node, role), ...runtime })), ...(role === 'owner' || role === 'editor' ? { definition: definitionProjection(execution.definitionSnapshot, role), context: withoutCredentials(execution.contextSnapshot) } : {}) }
  }

  async nodes(projectId: string, executionId: string, role: ProjectRole, query: URLSearchParams) {
    const runtime = await this.runtimeView(projectId, executionId), limit = limitValue(query.get('limit')), filter = `nodes:${executionId}`, cursor = decodeCursor(query.get('cursor') ?? undefined, projectId, filter)
    const rows = await this.pool.query<{ id: string; node_id: string; attempts: number; payload: WorkflowNodeRun }>('SELECT id,node_id,attempts,payload FROM workflow_node_runs WHERE project_id=$1 AND execution_id=$2 AND ($3::text IS NULL OR (node_id,attempts,id)>($3::text,$4::int,$5::text)) ORDER BY node_id,attempts,id LIMIT $6', [projectId, executionId, cursor?.nodeId ?? null, cursor?.attempt ?? null, cursor?.id ?? null, limit + 1])
    const items = rows.rows.slice(0, limit).map(row => ({ ...nodeView(row.payload, role), ...runtime })), last = rows.rows[Math.min(limit, rows.rows.length) - 1]
    const nextCursor = rows.rows.length > limit && last ? encodeCursor({ projectId, createdAt: new Date(0).toISOString(), id: last.id, filter, nodeId: last.node_id, attempt: last.attempts }) : null
    if (role !== 'owner' && role !== 'editor') return { readModelVersion: WORKFLOW_EXECUTION_READ_MODEL_VERSION, ...runtime, items, nextCursor }
    const outputs = await this.pool.query<{ node_run_id: string; attempt: number; outputs: unknown }>('SELECT node_run_id,attempt,outputs FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND node_run_id=ANY($3::text[]) AND state=\'succeeded\'', [projectId, executionId, items.map(item => item.id)])
    return { readModelVersion: WORKFLOW_EXECUTION_READ_MODEL_VERSION, ...runtime, items: items.map(item => { const committed = outputs.rows.find(row => row.node_run_id === item.id && row.attempt === item.attempts); return { ...item, outputs: item.status === 'succeeded' && committed && safeNodeValue(committed.outputs) ? withoutCredentials(committed.outputs) : null } }), nextCursor }
  }

  async events(projectId: string, executionId: string, query: URLSearchParams) {
    await this.runtimeView(projectId, executionId)
    const limit = limitValue(query.get('limit')), filter = `events:${executionId}`, cursor = decodeCursor(query.get('cursor') ?? undefined, projectId, filter)
    const rows = await this.pool.query<{ id: string; event_type: string; occurred_at: Date | string }>('SELECT e.id,e.event_type,e.occurred_at FROM server_workflow_job_events e JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.id=e.job_id WHERE e.project_id=$1 AND j.execution_id=$2 AND ($3::timestamptz IS NULL OR (e.occurred_at,e.id)<($3::timestamptz,$4::text)) ORDER BY e.occurred_at DESC,e.id DESC LIMIT $5', [projectId, executionId, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1])
    const items = rows.rows.slice(0, limit).map(row => ({ id: row.id, type: row.event_type, occurredAt: new Date(row.occurred_at).toISOString() })), last = rows.rows[Math.min(limit, rows.rows.length) - 1]
    const nextCursor = rows.rows.length > limit && last ? encodeCursor({ projectId, createdAt: new Date(last.occurred_at).toISOString(), id: last.id, filter }) : null
    return { readModelVersion: WORKFLOW_EXECUTION_READ_MODEL_VERSION, items, nextCursor }
  }

  async outputs(db: Pick<Pool, 'query'>, projectId: string, executionId: string, query: URLSearchParams, includeTextPromotion: boolean, includeImageDetails: boolean) {
    const limit = limitValue(query.get('limit'), 50)
    let after = ''
    if (query.has('cursor')) {
      try { const cursor = JSON.parse(Buffer.from(query.get('cursor')!, 'base64url').toString('utf8')); if (cursor.projectId !== projectId || cursor.executionId !== executionId || typeof cursor.nodeRunId !== 'string') throw Error(); after = cursor.nodeRunId } catch { throw new WorkflowExecutionReadModelError('INVALID_CURSOR') }
    }
    const rows = await readCommittedInlineOutputs(db, projectId, executionId, after, limit, includeTextPromotion, includeImageDetails), page = rows.slice(0, limit)
    return { readModelVersion: WORKFLOW_EXECUTION_READ_MODEL_VERSION, items: page.map(row => ({ nodeRunId: row.nodeRunId, attempt: row.attempt, batchId: row.batchId, legacy: row.legacy, slots: row.slots })), nextCursor: rows.length > limit ? Buffer.from(JSON.stringify({ projectId, executionId, nodeRunId: page.at(-1)!.nodeRunId })).toString('base64url') : null }
  }

  private async runtimeView(projectId: string, executionId: string) {
    const row = (await this.pool.query<{ execution_state: string; recovery_state: string | null; worker_active: boolean }>('SELECT e.status execution_state,j.recovery_state,coalesce(j.state=\'running\' AND j.lease_owner IS NOT NULL AND j.lease_expires_at>clock_timestamp(),false) worker_active FROM workflow_executions e LEFT JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id WHERE e.project_id=$1 AND e.id=$2', [projectId, executionId])).rows[0]
    if (!row) throw new WorkflowExecutionReadModelError('NOT_FOUND')
    return { executionState: row.execution_state, recoveryState: row.recovery_state ?? 'ready', workerActive: row.worker_active, recoveryReason: row.execution_state === 'paused' && row.recovery_state === 'outcome_unknown' ? 'UNRESOLVED_DISPATCH' : null }
  }
}
