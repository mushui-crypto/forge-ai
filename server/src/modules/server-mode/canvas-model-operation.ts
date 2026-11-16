import {createHash, randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {createPostgresRepositories} from '../../persistence/postgres.ts'

const service = 'ServerModeApi'
const operationName = 'canvas.removeBackground'
type Journal = ReturnType<typeof createPostgresRepositories>['journal']
export type CanvasModelOperation = {
  projectId: string
  actorId: string
  canvasId: string
  objectId: string
  revision: number
  key: string
}

export async function claimCanvasModelOperation(client: PoolClient, journal: Journal, input: CanvasModelOperation) {
  const {projectId, actorId, canvasId, objectId, revision, key} = input
  const payloadHash = createHash('sha256').update(JSON.stringify([canvasId, objectId, revision])).digest('hex')
  // Serialize only the short claim transaction. The provider call never holds a DB lock.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`canvas.removeBackground:${projectId}`])
  const {rows} = await client.query<{id: string; payload_hash: string; idempotency_key: string; state: string; payload: Record<string, unknown>}>(
    `SELECT id,payload_hash,idempotency_key,state,payload FROM operation_journal
     WHERE project_id=$1 AND service=$2 AND operation_name=$3 AND (idempotency_key=$4 OR payload_hash=$5)
     ORDER BY (idempotency_key=$4) DESC LIMIT 1`,
    [projectId, service, operationName, key, payloadHash],
  )
  const prior = rows[0]
  if (prior) {
    if (prior.payload_hash !== payloadHash) return {kind:'conflict'} as const
    if (prior.state === 'succeeded' && prior.idempotency_key === key) {
      const receipt = await journal.findReceipt(projectId,service,operationName,key)
      if (receipt?.payload_hash === payloadHash) return {kind:'replay', snapshot:receipt.result_snapshot, materialId:String(prior.payload.materialId)} as const
    }
    return {kind:'unresolved'} as const
  }
  const id = randomUUID()
  await journal.prepare(projectId, {id, service, operationName, idempotencyKey:key, payloadHash,
    state:'pending', status:'pending', source:operationName, provider:'tokenbox', actorId, canvasId, objectId, revision,
    createdAt:new Date().toISOString()})
  return {kind:'claimed', id, payloadHash} as const
}

export async function finishCanvasModelOperation(client: PoolClient, projectId: string, id: string, status: 'succeeded'|'failed'|'outcome_unknown'|'not_dispatched', metadata: Record<string, unknown>) {
  if (status === 'not_dispatched') {
    await client.query("DELETE FROM operation_journal WHERE project_id=$1 AND id=$2 AND service=$3 AND operation_name=$4 AND state='pending'",
      [projectId,id,service,operationName])
    return
  }
  const result = await client.query(
    `UPDATE operation_journal SET state=$5,updated_at=now(),payload=payload || $6::jsonb
     WHERE project_id=$1 AND id=$2 AND service=$3 AND operation_name=$4 AND state='pending'`,
    [projectId,id,service,operationName,status,{...metadata,status,completedAt:new Date().toISOString()}],
  )
  if (status === 'succeeded' && result.rowCount !== 1) throw new Error('Canvas model operation is no longer pending.')
}

export async function recordCanvasModelResult(journal: Journal, operation: CanvasModelOperation, payloadHash: string, resultSnapshot: unknown) {
  await journal.recordReceipt(operation.projectId, {id:randomUUID(),service,operationName,actorId:operation.actorId,
    idempotencyKey:operation.key,payloadHash,resultSnapshot,committedAt:new Date().toISOString()})
}
