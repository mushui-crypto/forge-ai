import {randomUUID} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {createPostgresRepositories} from '../../persistence/postgres.ts'

export type BatchBudget={modelCalls:number;images:number;outputTokens:number}
export function validBudget(raw:unknown):raw is BatchBudget {
  if(!raw||Array.isArray(raw)||typeof raw!=='object')return false
  const fields=Object.entries(raw)
  return fields.length===3&&fields.every(([key,value])=>['modelCalls','images','outputTokens'].includes(key)&&
    Number.isSafeInteger(value)&&value>=0&&value<=2147483647)
}

// The first dispatch is serialized with archival even if a Worker has already
// claimed the job. Previously dispatched runs can finish their remaining steps.
export async function productionDispatchAllowed(db:PoolClient,project:string,run:string){
  const {rows:[plan]}=await db.query<{archived_at:Date|null}>(`SELECT p.archived_at FROM production_task_executions e
    JOIN production_plans p ON p.project_id=e.project_id AND p.id=e.plan_id
    WHERE e.project_id=$1 AND e.task_run_id=$2 FOR SHARE OF p`,[project,run])
  if(!plan?.archived_at)return true
  const started=await db.query(`SELECT 1 FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2
    AND kind='model' AND (status IN ('succeeded','outcome_unknown')
      OR (status='pending' AND payload->>'name' LIKE 'workflow.d2.%'))
    UNION ALL SELECT 1 FROM command_receipts WHERE project_id=$1 AND service='ProductionBatchDispatch'
      AND result_snapshot->>'run'=$2 LIMIT 1`,[project,run])
  return Boolean(started.rowCount)
}

// Reserve the whole requested output ceiling. A lost response retains its reservation.
export async function reserveBatchDispatch(pool:Pool,db:PoolClient,project:string,run:string,invocation:string,kind:'text'|'image',tokens:number,slot=0){
  const {rows:[item]}=await db.query<{id:string;budget:BatchBudget;concurrency:number;authorized:boolean}>(`SELECT b.id,
    i.configuration->'budget' budget,b.concurrency,(b.command_state='active' AND b.expires_at>now() AND s.revoked_at IS NULL
      AND s.expires_at>now() AND s.idle_expires_at>now() AND p.head_revision=b.plan_revision
      AND m.status='active' AND m.role IN ('owner','editor') AND u.status='active') authorized
    FROM production_batch_items i JOIN production_batches b ON b.project_id=i.project_id AND b.id=i.batch_id
    JOIN production_plans p ON p.project_id=b.project_id AND p.id=b.plan_id
    LEFT JOIN identity_sessions s ON s.id=b.session_id AND s.user_id=b.actor_id
    LEFT JOIN identity_users u ON u.id=b.actor_id
    LEFT JOIN project_memberships m ON m.project_id=b.project_id AND m.user_id=b.actor_id
    WHERE i.project_id=$1 AND i.task_run_id=$2 AND i.configuration->>'production'='true' FOR UPDATE OF b`,[project,run])
  if(!item)return
  if(!item.authorized||!validBudget(item.budget)||!Number.isSafeInteger(tokens)||tokens<0)throw Error('BATCH_DISPATCH_UNAUTHORIZED')
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['production-provider:'+project])
  const service='ProductionBatchDispatch',key=invocation+':'+slot
  const journal=createPostgresRepositories(pool,{client:db}).journal
  if(await journal.findReceipt(project,service,item.id,key))throw Error('BATCH_DISPATCH_ALREADY_RESERVED')
  const {rows:[usage]}=await db.query(`SELECT count(*) FILTER(WHERE operation_name=$3)::int calls,
    count(*) FILTER(WHERE operation_name=$3 AND result_snapshot->>'kind'='image')::int images,
    coalesce(sum((result_snapshot->>'tokens')::bigint) FILTER(WHERE operation_name=$3),0) tokens,
    count(*) FILTER(WHERE i.status IN ('pending','outcome_unknown'))::int active,
    count(*) FILTER(WHERE operation_name=$3 AND i.status IN ('pending','outcome_unknown'))::int batch_active
    FROM command_receipts r JOIN agent_invocations i ON i.project_id=r.project_id AND i.id=r.result_snapshot->>'invocation'
    WHERE r.project_id=$1 AND r.service=$2`,[project,service,item.id])
  if(usage.calls>=item.budget.modelCalls||kind==='image'&&usage.images>=item.budget.images||
    Number(usage.tokens)+tokens>item.budget.outputTokens)
    throw Error('BATCH_DISPATCH_LIMIT')
  if(usage.active>=2||usage.batch_active>=item.concurrency)throw Error('BATCH_DISPATCH_CAPACITY')
  await journal.recordReceipt(project,{id:randomUUID(),service,operationName:item.id,idempotencyKey:key,payloadHash:key,
    resultSnapshot:{run,invocation,kind,tokens},committedAt:new Date().toISOString()})
}
