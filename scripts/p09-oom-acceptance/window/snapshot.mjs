import {createHash} from 'node:crypto'
import {ListObjectsV2Command} from '@aws-sdk/client-s3'

export const fingerprint=bytes=>createHash('sha256').update(bytes).digest('hex')
const tables=['workflow_output_slots','workflow_executions','workflow_node_attempts','task_runs',
  'material_metadata','assets','asset_specifications','asset_versions','asset_version_materials',
  'material_references','command_receipts','workflow_output_operations','agent_invocations']

export async function snapshot({pool,projectId,storage,s3,bucket}){
  const rows={}
  for(const table of tables){
    const result=await pool.query('SELECT to_jsonb(t) AS row FROM '+table+' t WHERE project_id=$1 ORDER BY to_jsonb(t)',[projectId])
    rows[table]=result.rows.map(row=>row.row)
  }
  const list=await s3.send(new ListObjectsV2Command({Bucket:bucket}))
  if(list.IsTruncated)throw Error('Unexpected paginated fixture bucket')
  const objects=await Promise.all((list.Contents??[]).map(async({Key,Size})=>({
    key:Key,size:Size,sha256:fingerprint(await storage.readObject(Key,1024))
  })))
  const digests=Object.fromEntries(Object.entries(rows).map(([table,values])=>[table,{
    count:values.length,sha256:fingerprint(JSON.stringify(values))
  }]))
  return {rows,objects,digests}
}
