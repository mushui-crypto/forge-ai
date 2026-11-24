CREATE FUNCTION project_purge_in_progress(owner_project text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT owner_project = current_setting('forge.purge_project', true)
    AND EXISTS (SELECT 1 FROM projects WHERE id=owner_project AND payload ? 'deletion')
$$;

-- Permit project-scoped removal of immutable children only in the purge transaction.
-- Keep their existing update and standalone delete guards.
DO $$
DECLARE guard record;
BEGIN
  FOR guard IN SELECT * FROM (VALUES
    ('asset_versions', 'asset_versions_immutable', 'reject_asset_version_mutation'),
    ('asset_version_materials', 'asset_version_materials_immutable', 'reject_asset_version_material_mutation'),
    ('server_agent_recovery_records', 'server_agent_recovery_records_append_only', 'reject_agent_recovery_mutation'),
    ('server_agent_job_events', 'server_agent_job_events_append_only', 'reject_agent_job_event_mutation'),
    ('server_workflow_job_events', 'server_workflow_job_events_append_only', 'reject_workflow_job_event_mutation'),
    ('workflow_node_attempts', 'workflow_attempt_history', 'protect_workflow_attempt_history'),
    ('workflow_output_operations', 'workflow_output_operation_history', 'protect_workflow_output_operation_identity'),
    ('workflow_output_batches', 'workflow_output_batches_immutable', 'reject_workflow_output_publication_mutation'),
    ('workflow_output_slots', 'workflow_output_slots_immutable', 'reject_workflow_output_publication_mutation'),
    ('workflow_output_card_versions', 'workflow_output_card_versions_immutable', 'reject_workflow_output_publication_mutation'),
    ('workflow_output_card_version_items', 'workflow_output_card_version_items_immutable', 'reject_workflow_output_publication_mutation'),
    ('workflow_output_card_canvas_sources', 'workflow_output_card_canvas_sources_immutable', 'reject_workflow_output_publication_mutation'),
    ('workflow_canvas_output_results', 'workflow_canvas_output_results_immutable', 'reject_workflow_output_publication_mutation')
  ) AS guards(table_name, trigger_name, function_name)
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %I', guard.trigger_name, guard.table_name);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION %I()',
      guard.trigger_name, guard.table_name, guard.function_name);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW WHEN (project_purge_in_progress(OLD.project_id) IS NOT TRUE) EXECUTE FUNCTION %I()',
      guard.trigger_name || '_delete', guard.table_name, guard.function_name);
  END LOOP;
END;
$$;

-- RESTRICT is immediate even for a deferrable constraint. Use NO ACTION for the
-- circular reference so the purge can remove both rows in one transaction.
ALTER TABLE workflow_canvas_outputs DROP CONSTRAINT workflow_canvas_outputs_current_result;
ALTER TABLE workflow_canvas_outputs ADD CONSTRAINT workflow_canvas_outputs_current_result
  FOREIGN KEY (project_id, canvas_id, id, current_version)
  REFERENCES workflow_canvas_output_results(project_id, canvas_id, instance_id, version)
  DEFERRABLE INITIALLY IMMEDIATE;

CREATE INDEX projects_deletion_queue_idx ON projects ((payload#>>'{deletion,nextAttemptAt}'), id)
  WHERE payload#>>'{deletion,state}'='pending';

-- Previously issued retry URLs could outlive the session's expires_at value.
ALTER TABLE storage_upload_sessions ADD COLUMN presign_bounded boolean NOT NULL DEFAULT false;
