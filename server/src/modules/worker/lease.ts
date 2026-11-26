import type { DbExecutor } from '../../persistence/postgres.ts'

export type LeaseQueueKind='agent'|'workflow'
const tables:Record<LeaseQueueKind,{table:string;attempt:string;heartbeat:string|null}>={agent:{table:'server_agent_jobs',attempt:'attempts',heartbeat:'heartbeat_at'},workflow:{table:'server_workflow_jobs',attempt:'attempt',heartbeat:null}}
export async function claimNextLease<T extends Record<string,unknown>>(client:DbExecutor,kind:LeaseQueueKind,workerId:string,leaseSeconds:number,projectId?:string):Promise<T|null>{
  const q=tables[kind]
  const selected=await client.query<T>(`SELECT j.* FROM ${q.table} j JOIN projects p ON p.id=j.project_id
    WHERE j.state='queued' AND ($1::text IS NULL OR j.project_id=$1) AND NOT (p.payload ? 'deletion')
    ${kind==='workflow'?`AND NOT EXISTS (SELECT 1 FROM production_batch_items i JOIN production_batches b
      ON b.project_id=i.project_id AND b.id=i.batch_id WHERE i.project_id=j.project_id AND i.execution_id=j.execution_id
      AND i.configuration->>'production'='true' AND b.command_state='paused')`:''}
    ORDER BY j.created_at,j.id FOR UPDATE OF j SKIP LOCKED FOR SHARE OF p SKIP LOCKED LIMIT 1`,[projectId??null])
  const job=selected.rows[0];if(!job)return null
  const claimed=await client.query<T>(`UPDATE ${q.table} SET state='running',lease_owner=$2,lease_expires_at=now()+($3::int*interval '1 second'),${q.attempt}=${q.attempt}+1,fencing_token=fencing_token+1,updated_at=now()${q.heartbeat?`,${q.heartbeat}=now()`:''} WHERE id=$1 RETURNING *`,[job.id,workerId,leaseSeconds])
  return claimed.rows[0]??null
}
export async function renewLease(client:DbExecutor,kind:LeaseQueueKind,id:string,workerId:string,fencingToken:number|string,leaseSeconds:number):Promise<boolean>{
 const q=tables[kind],r=await client.query(`UPDATE ${q.table} SET lease_expires_at=now()+($4::int*interval '1 second'),updated_at=now()${q.heartbeat?`,${q.heartbeat}=now()`:''} WHERE id=$1 AND lease_owner=$2 AND fencing_token=$3 AND state='running' AND lease_expires_at>now()`,[id,workerId,fencingToken,leaseSeconds]);return Boolean(r.rowCount)
}
export async function hasCurrentLease(client:DbExecutor,kind:LeaseQueueKind,id:string,workerId:string,fencingToken:number|string,lock=false):Promise<boolean>{const q=tables[kind],r=await client.query(`SELECT 1 FROM ${q.table} WHERE id=$1 AND state='running' AND lease_owner=$2 AND fencing_token=$3 AND lease_expires_at>now()${lock?' FOR KEY SHARE':''}`,[id,workerId,fencingToken]);return Boolean(r.rowCount)}
