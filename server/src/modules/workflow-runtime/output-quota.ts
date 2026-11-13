import type {DbExecutor} from '../../persistence/postgres.ts'
import {NodeExecutionError} from './executor.ts'

/** Caller holds Job then project advisory lock. Frozen/staged/blocked bytes reserve capacity.
 * Retained bytes consume project staging capacity until cleanup, but release the Run budget.
 * Publication atomically moves reservations to committed slots, never counting both. */
export async function reserveOutputQuota(tx:DbExecutor,projectId:string,executionId:string,bytes:number,policy:{run:number;project:number;staged:number}){
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1),21421)',[projectId])
  const usage=(await tx.query<{project:string;run:string;project_staged:string;run_reserved:string}>(`SELECT
    (SELECT coalesce(sum(byte_length),0)::text FROM workflow_output_slots WHERE project_id=$1) project,
    (SELECT coalesce(sum(byte_length),0)::text FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2) run,
    (SELECT coalesce(sum((e->>'byteLength')::bigint),0)::text FROM workflow_output_operations o CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.staging_payload->'media','[]')) e WHERE o.project_id=$1 AND o.state<>'published') project_staged,
    (SELECT coalesce(sum((e->>'byteLength')::bigint),0)::text FROM workflow_output_operations o CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.staging_payload->'media','[]')) e WHERE o.project_id=$1 AND o.execution_id=$2 AND o.state NOT IN ('published','retained')) run_reserved`,[projectId,executionId])).rows[0]!
  if(!Number.isSafeInteger(bytes)||bytes<0||Number(usage.project)+Number(usage.project_staged)+bytes>policy.project||Number(usage.run)+Number(usage.run_reserved)+bytes>policy.run||Number(usage.project_staged)+bytes>policy.staged)throw new NodeExecutionError('output_validation')
}
