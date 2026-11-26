import type { PoolClient } from 'pg'
import type { ObjectStorageProvider } from '../storage/provider.ts'

export async function projectObjectKeys(client: PoolClient, projectId: string): Promise<string[]> {
  const result = await client.query<{ storage_key: string }>(`
    WITH project_objects AS NOT MATERIALIZED (
      SELECT project_id,storage_key FROM material_metadata
        WHERE storage_key IS NOT NULL AND payload->>'storageState' IS DISTINCT FROM 'deleted'
      UNION ALL SELECT project_id,storage_key FROM material_derivatives WHERE state<>'deleted'
      UNION ALL SELECT project_id,storage_key FROM storage_deletion_jobs WHERE state IN ('pending','retry')
      UNION ALL SELECT project_id,unnest(derivative_storage_keys) FROM storage_deletion_jobs WHERE state IN ('pending','retry')
      UNION ALL SELECT project_id,staging_key FROM storage_upload_sessions
      UNION ALL SELECT project_id,final_key FROM storage_upload_sessions
        WHERE final_key IS NOT NULL AND status<>'completed' AND staging_cleaned_at IS NULL
      UNION ALL SELECT project_id,storage_key FROM storage_orphan_objects WHERE state IN ('pending','retry')
      UNION ALL SELECT project_id,entry->>'key' FROM workflow_output_operations
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(staging_payload->'media','[]')) AS entry
    )
    SELECT DISTINCT own.storage_key FROM project_objects own
    WHERE own.project_id=$1 AND own.storage_key IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM project_objects other WHERE other.project_id<>$1 AND other.storage_key=own.storage_key)
    ORDER BY own.storage_key
  `, [projectId])
  return result.rows.map(row => row.storage_key)
}

export async function deleteProjectRows(client: PoolClient, projectId: string, ownerId: string): Promise<void> {
  await client.query("SELECT set_config('forge.purge_project',$1,true)", [projectId])
  await client.query('SET CONSTRAINTS workflow_canvas_outputs_current_result DEFERRED')
  // Drop project-owned junctions and evidence before their parent cascades.
  for (const table of [
    'production_task_review_items', 'production_task_review_revisions', 'production_task_outputs',
    'production_task_selection_items', 'production_batch_items',
    'workflow_canvas_output_results', 'workflow_canvas_outputs',
    'workflow_output_card_version_items', 'workflow_output_card_draft_items',
    'workflow_output_card_versions', 'workflow_output_cards', 'workflow_output_card_canvas_sources',
    'workflow_output_slots', 'workflow_output_batches', 'workflow_output_operations', 'workflow_node_attempts',
    'server_workflow_job_events', 'server_agent_job_events', 'server_agent_recovery_records',
    'server_agent_model_operations', 'production_task_executions', 'workflow_executions',
    'asset_version_materials', 'asset_versions',
    'storage_deletion_jobs', 'storage_upload_sessions',
  ]) {
    await client.query(`DELETE FROM ${table} WHERE project_id=$1`, [projectId])
  }
  await client.query(`UPDATE material_metadata SET payload=jsonb_set(payload,'{storageState}','"deleted"')
    WHERE project_id=$1 AND storage_key IS NOT NULL`, [projectId])
  // Retain the account-level idempotency key without the former project snapshot.
  await client.query(`UPDATE command_receipts SET
      result_snapshot=jsonb_build_object('project',jsonb_build_object('id',$1::text)),
      payload=jsonb_build_object('project',jsonb_build_object('id',$1::text))
    WHERE project_id IS NULL AND service=$2 AND operation_name='project.create' AND result_snapshot#>>'{project,id}'=$1`,
    [projectId,`MembershipService:${ownerId}`])
  await client.query('DELETE FROM projects WHERE id=$1', [projectId])
  // Validate every deferred FK before issuing irreversible storage requests.
  await client.query('SET CONSTRAINTS ALL IMMEDIATE')
}

export async function deleteProjectObjects(provider: Pick<ObjectStorageProvider, 'delete'> | undefined, keys: string[]) {
  if (!keys.length) return
  if (!provider) throw new Error('Object storage provider is unavailable.')
  for (const key of keys) await provider.delete(key)
}
