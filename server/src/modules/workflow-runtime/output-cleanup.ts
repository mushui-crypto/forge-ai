import type {Pool} from 'pg'
import type {DbExecutor} from '../../persistence/postgres.ts'
import {withTransaction} from '../../persistence/postgres.ts'
import type {ObjectStorageProvider} from '../storage/provider.ts'
import type {MediaEntry} from './output-staging.ts'

async function unreferenced(client:DbExecutor,projectId:string,operationId:string,materialId:string){
      const roots=await client.query(`SELECT 1 FROM material_references WHERE project_id=$1 AND material_id=$2 UNION ALL SELECT 1 FROM workflow_output_slots WHERE project_id=$1 AND material_id=$2 UNION ALL SELECT 1 FROM asset_version_materials WHERE project_id=$1 AND material_id=$2 UNION ALL SELECT 1 FROM asset_versions WHERE project_id=$1 AND material_ref->>'id'=$2 UNION ALL SELECT 1 FROM asset_history_tombstones t,jsonb_array_elements(t.version_snapshots) v WHERE t.project_id=$1 AND v->'material'->>'id'=$2 UNION ALL SELECT 1 FROM export_records e,jsonb_array_elements(e.source_snapshot) s WHERE e.project_id=$1 AND s->'material'->>'materialId'=$2`,[projectId,materialId])
      if(roots.rowCount)return false
      const pending=await client.query("SELECT 1 FROM workflow_output_operations WHERE project_id=$1 AND operation_id<>$2 AND state NOT IN ('retained','published') AND staging_payload::text LIKE $3",[projectId,operationId,`%${materialId}%`]);if(pending.rowCount)return false
  return true
}
/** Explicit maintenance action. Unknown/running operations are never candidates, regardless of age. */
export async function cleanupRetainedOutput(pool:Pool,provider:ObjectStorageProvider,operationId:string):Promise<boolean>{
  const keys=await withTransaction(pool,async({client})=>{
    const op=(await client.query<{project_id:string;staging_payload:{media:MediaEntry[]}|null}>("SELECT project_id,staging_payload FROM workflow_output_operations WHERE operation_id=$1 AND state='retained' AND updated_at<=now()-interval '7 days' FOR UPDATE",[operationId])).rows[0]
    if(!op)return null
    for(const m of [...(op.staging_payload?.media??[])].sort((a,b)=>a.materialId.localeCompare(b.materialId))){
      await client.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[op.project_id,m.materialId])
      if(!await unreferenced(client,op.project_id,operationId,m.materialId))return null
    }
    for(const m of op.staging_payload?.media??[]){
      await client.query("UPDATE material_metadata SET payload=jsonb_set(payload,'{storageState}','\"deletion_pending\"') WHERE project_id=$1 AND material_id=$2",[op.project_id,m.materialId])
    }
    return {projectId:op.project_id,media:op.staging_payload?.media??[]}
  })
  if(!keys)return false
  for(const m of keys.media){
    const safe=await withTransaction(pool,async({client})=>{
      const op=await client.query("SELECT 1 FROM workflow_output_operations WHERE operation_id=$1 AND state='retained' FOR UPDATE",[operationId])
      if(!op.rowCount)return false
      const metadata=await client.query<{state:string}>("SELECT payload->>'storageState' state FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE",[keys.projectId,m.materialId])
      if(metadata.rowCount&&!['deletion_pending','deleted'].includes(metadata.rows[0]!.state))return false
      return unreferenced(client,keys.projectId,operationId,m.materialId)
    })
    if(!safe)return false
    // Existing pin paths lock Material and reject deletion_pending; absent orphan metadata
    // is also unpinnable. Keep the operation payload until every idempotent DELETE succeeds.
    await provider.delete(m.key)
  }
  await withTransaction(pool,async({client})=>{
    await client.query("SELECT 1 FROM workflow_output_operations WHERE operation_id=$1 FOR UPDATE",[operationId])
    for(const m of [...keys.media].sort((a,b)=>a.materialId.localeCompare(b.materialId)))await client.query("UPDATE material_metadata SET payload=jsonb_set(payload,'{storageState}','\"deleted\"') WHERE project_id=$1 AND material_id=$2 AND payload->>'storageState'='deletion_pending'",[keys.projectId,m.materialId])
    await client.query("UPDATE workflow_output_operations SET staging_payload=NULL,error_code='STAGING_CLEANED',updated_at=now() WHERE operation_id=$1 AND state='retained'",[operationId])
  })
  return true
}
