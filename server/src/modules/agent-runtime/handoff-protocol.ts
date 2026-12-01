import { createHash, randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { FrozenOutputInput } from '../workflow-runtime/canvas-output-inputs.ts'
import { getGenrePack } from './genre-pack-registry.ts'

export type HandoffRole = 'warrior' | 'qa_reviewer' | 'patch_applier'
export type HandoffRequest = {
  kind: 'handoff_request'
  project_id: string; task_id: string; parent_run_id: string; root_run_id: string
  handoff_id: string; parent_handoff_id?: string | null; snapshot_id: string
  from_role: HandoffRole; to_role: HandoffRole; intent: 'create' | 'edit' | 'produce' | 'revise' | 'review'
  genre_pack_id: string; genre_pack_version: string
  target_artifact: string; expected_artifact_type?: string; commit_key?: string; resolved_target_payload: Record<string, unknown>
  acceptance_ruleset: readonly string[]
  frozen_inputs?: readonly FrozenOutputInput[]
  knowledge_slices?: readonly string[]
  idempotency_key: string
}
export type HandoffResult =
  | { kind: 'handoff_result'; status: 'succeeded'|'completed'; project_id: string; task_id: string; root_run_id: string; parent_run_id: string; handoff_id: string; parent_handoff_id?: string | null; snapshot_id: string; role: HandoffRole; target_artifact: string; resolved_target_payload: Record<string, unknown>; commit_key?: string; verdict?: 'passed' }
  | { kind: 'handoff_result'; status: 'needs_human'; project_id: string; task_id: string; root_run_id: string; parent_run_id: string; handoff_id: string; parent_handoff_id?: string | null; snapshot_id: string; role: HandoffRole; reason: 'non_patchable_structural_defect' }
  | { kind: 'handoff_result'; status: 'failed'; project_id: string; task_id: string; root_run_id: string; parent_run_id: string; handoff_id: string; parent_handoff_id?: string | null; snapshot_id: string; role: HandoffRole; error_code: 'pre_enqueue_validation' | 'output_contract_violation' | 'unsupported_knowledge_snapshot_replay' }

export type TraceProjection = Pick<HandoffRequest, 'root_run_id' | 'parent_run_id' | 'handoff_id' | 'parent_handoff_id' | 'snapshot_id'>
export const ROLE_INTENT_MATRIX: Readonly<Record<HandoffRole, readonly HandoffRole[]>> = Object.freeze({ warrior: ['qa_reviewer'], qa_reviewer: ['patch_applier', 'warrior'], patch_applier: ['warrior'] })
export const protocolError = (code: HandoffResult extends never ? never : 'pre_enqueue_validation' | 'output_contract_violation' | 'unsupported_knowledge_snapshot_replay', message: string) => Object.assign(new Error(message), { code })
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export function projectTrace(value: Pick<HandoffRequest, 'root_run_id'|'parent_run_id'|'handoff_id'|'parent_handoff_id'|'snapshot_id'>): TraceProjection { return { root_run_id: value.root_run_id, parent_run_id: value.parent_run_id, handoff_id: value.handoff_id, parent_handoff_id: value.parent_handoff_id ?? null, snapshot_id: value.snapshot_id } }
export function validateHandoffRequest(request: unknown, phase: 'enqueue' | 'result' = 'enqueue'): HandoffRequest {
  if (!isRecord(request)) throw protocolError(phase === 'enqueue' ? 'pre_enqueue_validation' : 'output_contract_violation', 'Handoff request must be an object.')
  const r = request as Partial<HandoffRequest>
  const required = ['project_id','task_id','parent_run_id','root_run_id','handoff_id','snapshot_id','from_role','to_role','intent','genre_pack_id','genre_pack_version','target_artifact','resolved_target_payload','acceptance_ruleset','idempotency_key']
  if (required.filter(key => key !== 'resolved_target_payload' && key !== 'acceptance_ruleset').some(key => typeof (r as Record<string, unknown>)[key] !== 'string' || !String((r as Record<string, unknown>)[key]).trim()) || !isRecord(r.resolved_target_payload) || !Array.isArray(r.acceptance_ruleset) || r.acceptance_ruleset.some(v => typeof v !== 'string' && !isRecord(v))) throw protocolError(phase === 'enqueue' ? 'pre_enqueue_validation' : 'output_contract_violation', 'Handoff request contract is invalid.')
  if (!ROLE_INTENT_MATRIX[r.from_role as HandoffRole]?.includes(r.to_role as HandoffRole) || !['create','edit','produce','revise','review'].includes(r.intent as string)) throw protocolError('pre_enqueue_validation', 'Role and intent are not permitted.')
  const pack = getGenrePack(String(r.genre_pack_id), String(r.genre_pack_version))
  if (!pack || !pack.intents.includes(String(r.intent))) throw protocolError('pre_enqueue_validation', 'Genre pack or intent is not registered.')
  if (r.expected_artifact_type && r.from_role === 'warrior' && r.expected_artifact_type !== 'art_prompt_brief') throw protocolError('pre_enqueue_validation', 'Warrior handoff artifact type is invalid.')
  if (r.knowledge_slices !== undefined && (!Array.isArray(r.knowledge_slices) || r.knowledge_slices.length > 0)) throw protocolError('unsupported_knowledge_snapshot_replay', 'Knowledge snapshot replay is unsupported.')
  return r as HandoffRequest
}
export function validateHandoffResult(result: unknown, request: HandoffRequest): HandoffResult {
  if (!isRecord(result) || result.kind !== 'handoff_result' || result.project_id !== request.project_id || result.task_id !== request.task_id || result.root_run_id !== request.root_run_id || result.parent_run_id !== request.parent_run_id || result.handoff_id !== request.handoff_id || result.snapshot_id !== request.snapshot_id) throw protocolError('output_contract_violation', 'Handoff result does not match its request trace.')
  if ((result.status === 'succeeded' || result.status === 'completed') && (!isRecord(result.resolved_target_payload) || result.target_artifact !== request.target_artifact || request.commit_key !== undefined && result.commit_key !== request.commit_key)) throw protocolError('output_contract_violation', 'Handoff output contract is invalid.')
  return result as HandoffResult
}

export type HandoffPersistence = { taskRunId: string; jobId: string; handoffId: string }
export function deriveHandoffId(request: Pick<HandoffRequest, 'root_run_id'|'parent_run_id'|'parent_handoff_id'|'handoff_id'|'to_role'|'intent'|'snapshot_id'>): string { return `${request.root_run_id}:${request.parent_run_id}:${request.parent_handoff_id ?? 'root'}:${request.handoff_id}:${request.to_role}:${request.intent}:${request.snapshot_id}` }
const stablePayloadHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value, Object.keys((value as Record<string, unknown>) ?? {}).sort())).digest('hex')
const identityConflict = () => Object.assign(new Error('Handoff idempotency conflict.'), { code: 'IDEMPOTENCY_CONFLICT', status: 409 })
type HandoffOutboxRow = { id:string; project_id:string; task_id:string; root_run_id:string|null; parent_run_id:string; parent_handoff_id:string|null; snapshot_id:string; task_run_id:string; handoff_id:string; dispatch_key:string; payload:HandoffRequest; state:'pending'|'dispatched'|'failed' }
type HandoffJobRow = { id:string; task_run_id:string; task_id?:string }

export async function dispatchHandoffOutbox(client: PoolClient, outboxId: string, actorId: string, sessionId: string): Promise<HandoffPersistence> {
  const outbox = await client.query<HandoffOutboxRow>(`SELECT * FROM agent_handoff_outbox WHERE id=$1 FOR UPDATE`, [outboxId])
  if (!outbox.rowCount) throw new Error('Handoff outbox intent not found.')
  const intent = outbox.rows[0]
  if (intent.state === 'dispatched') {
    const job = await client.query<HandoffJobRow>('SELECT id,task_run_id FROM server_agent_jobs WHERE project_id=$1 AND idempotency_key=$2', [intent.project_id, intent.dispatch_key])
    if (!job.rowCount) throw new Error('Dispatched handoff is missing its job.')
    return { taskRunId: job.rows[0].task_run_id, jobId: job.rows[0].id, handoffId: intent.handoff_id }
  }
  const request = intent.payload as HandoffRequest
  const taskRunId = intent.task_run_id
  const jobId = randomUUID()
  const inserted = await client.query<HandoffJobRow>(`INSERT INTO server_agent_jobs(id,project_id,task_id,task_run_id,session_id,actor_id,idempotency_key,payload_hash,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued') ON CONFLICT(project_id,idempotency_key) DO NOTHING RETURNING id,task_run_id`,
    [jobId, intent.project_id, intent.task_id, taskRunId, sessionId, actorId, intent.dispatch_key, stablePayloadHash(request)])
  let job = inserted.rows[0]
  if (!job) {
    const prior = await client.query<HandoffJobRow>('SELECT id,task_run_id,task_id FROM server_agent_jobs WHERE project_id=$1 AND idempotency_key=$2 FOR UPDATE', [intent.project_id, intent.dispatch_key])
    if (!prior.rowCount || prior.rows[0].task_id !== intent.task_id || prior.rows[0].task_run_id !== taskRunId) throw identityConflict()
    job = prior.rows[0]
  }
  await client.query(`UPDATE agent_handoff_outbox SET state='dispatched',dispatched_at=COALESCE(dispatched_at,now()) WHERE id=$1`, [outboxId])
  return { taskRunId, jobId: job.id, handoffId: intent.handoff_id }
}

export async function deriveHandoffRun(client: PoolClient, request: HandoffRequest, actorId: string, sessionId: string): Promise<HandoffPersistence> {
  validateHandoffRequest(request)
  const existing = await client.query<Pick<HandoffOutboxRow, 'id'|'task_run_id'|'task_id'|'root_run_id'|'parent_run_id'|'parent_handoff_id'|'handoff_id'|'snapshot_id'>>(`SELECT id,task_run_id,task_id,root_run_id,parent_run_id,parent_handoff_id,handoff_id,snapshot_id FROM agent_handoff_outbox WHERE project_id=$1 AND dispatch_key=$2 FOR UPDATE`, [request.project_id, request.idempotency_key])
  if (existing.rowCount) {
    const row = existing.rows[0]
    if (row.task_id !== request.task_id || row.root_run_id !== request.root_run_id || row.parent_run_id !== request.parent_run_id || row.parent_handoff_id !== (request.parent_handoff_id ?? null) || row.handoff_id !== request.handoff_id || row.snapshot_id !== request.snapshot_id) throw identityConflict()
    return dispatchHandoffOutbox(client, row.id, actorId, sessionId)
  }
  const taskRunId = randomUUID()
  const payload = { protocol: 'agent_handoff_v1.4', trace: projectTrace(request), role: request.to_role, intent: request.intent, targetArtifact: request.target_artifact, resolvedTargetPayload: request.resolved_target_payload }
  await client.query('SELECT id FROM tasks WHERE project_id=$1 AND id=$2 FOR UPDATE', [request.project_id, request.task_id])
  const runNumber = await client.query<{run_number:number}>(`SELECT COALESCE(MAX(run_number),0)+1 AS run_number FROM task_runs WHERE project_id=$1 AND task_id=$2`, [request.project_id, request.task_id])
  await client.query(`INSERT INTO task_runs(id,project_id,task_id,run_number,status,created_at,plan_snapshot,context_snapshot,payload) VALUES($1,$2,$3,$4,'pending',now(),$5,$6,$7)`, [taskRunId, request.project_id, request.task_id, runNumber.rows[0]!.run_number, {handoff: request}, {trace: projectTrace(request)}, payload])
  await client.query(`INSERT INTO agent_run_details(task_run_id,project_id,task_id,payload) VALUES($1,$2,$3,$4)`, [taskRunId, request.project_id, request.task_id, payload])
  if (request.commit_key) {
    const contentHash = stablePayloadHash({ target_artifact: request.target_artifact, resolved_target_payload: request.resolved_target_payload })
    const prior = await client.query<{target_artifact:string;content_hash:string;id:string}>('SELECT target_artifact,content_hash,id FROM agent_handoff_artifact_versions WHERE project_id=$1 AND commit_key=$2 FOR UPDATE', [request.project_id, request.commit_key])
    if (prior.rowCount && (prior.rows[0].target_artifact !== request.target_artifact || prior.rows[0].content_hash !== contentHash)) throw identityConflict()
    if (!prior.rowCount) await client.query('INSERT INTO agent_handoff_artifact_versions(id,project_id,commit_key,target_artifact,content_hash,payload) VALUES($1,$2,$3,$4,$5,$6)', [randomUUID(), request.project_id, request.commit_key, request.target_artifact, contentHash, request.resolved_target_payload])
  }
  const outbox = await client.query<{id:string}>(`INSERT INTO agent_handoff_outbox(id,project_id,task_id,root_run_id,parent_run_id,parent_handoff_id,snapshot_id,expected_artifact_type,commit_key,task_run_id,handoff_id,dispatch_key,payload,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending') RETURNING id`, [randomUUID(), request.project_id, request.task_id, request.root_run_id, request.parent_run_id, request.parent_handoff_id ?? null, request.snapshot_id, request.expected_artifact_type ?? null, request.commit_key ?? null, taskRunId, request.handoff_id, request.idempotency_key, request])
  return dispatchHandoffOutbox(client, outbox.rows[0]!.id, actorId, sessionId)
}
