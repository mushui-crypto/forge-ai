import type { DbExecutor } from '../../persistence/postgres.ts'

export type LeaseQueueKind='agent'|'workflow'
const tables:Record<LeaseQueueKind,{table:string;attempt:string;heartbeat:string|null}>={agent:{table:'server_agent_jobs',attempt:'attempts',heartbeat:'heartbeat_at'},workflow:{table:'server_workflow_jobs',attempt:'attempt',heartbeat:null}}
export async function claimNextLease<T extends Record<string,unknown>>(client:DbExecutor,kind:LeaseQueueKind,workerId:string,leaseSeconds:number,projectId?:string):Promise<T|null>{
  const q=tables[kind]
  const selected=await client.query<T>(`SELECT * FROM ${q.table} WHERE state='queued' AND ($1::text IS NULL OR project_id=$1) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,[projectId??null])
  const job=selected.rows[0];if(!job)return null
  const claimed=await client.query<T>(`UPDATE ${q.table} SET state='running',lease_owner=$2,lease_expires_at=now()+($3::int*interval '1 second'),${q.attempt}=${q.attempt}+1,fencing_token=fencing_token+1,updated_at=now()${q.heartbeat?`,${q.heartbeat}=now()`:''} WHERE id=$1 RETURNING *`,[job.id,workerId,leaseSeconds])
  return claimed.rows[0]??null
}
export async function renewLease(client:DbExecutor,kind:LeaseQueueKind,id:string,workerId:string,fencingToken:number|string,leaseSeconds:number):Promise<boolean>{
 const q=tables[kind],r=await client.query(`UPDATE ${q.table} SET lease_expires_at=now()+($4::int*interval '1 second'),updated_at=now()${q.heartbeat?`,${q.heartbeat}=now()`:''} WHERE id=$1 AND lease_owner=$2 AND fencing_token=$3 AND state='running' AND lease_expires_at>now()`,[id,workerId,fencingToken,leaseSeconds]);return Boolean(r.rowCount)
}
export async function hasCurrentLease(client:DbExecutor,kind:LeaseQueueKind,id:string,workerId:string,fencingToken:number|string,lock=false):Promise<boolean>{const q=tables[kind],r=await client.query(`SELECT 1 FROM ${q.table} WHERE id=$1 AND state='running' AND lease_owner=$2 AND fencing_token=$3 AND lease_expires_at>now()${lock?' FOR KEY SHARE':''}`,[id,workerId,fencingToken]);return Boolean(r.rowCount)}
