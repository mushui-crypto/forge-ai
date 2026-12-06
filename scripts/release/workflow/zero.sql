BEGIN READ ONLY;
SELECT
 (SELECT count(*) FROM server_agent_jobs WHERE state NOT IN ('completed','failed','cancelled')) +
 (SELECT count(*) FROM server_workflow_jobs WHERE state NOT IN ('completed','failed','cancelled')) +
 (SELECT count(*) FROM workflow_output_operations WHERE state NOT IN ('published','retained')) +
 (SELECT count(*) FROM server_agent_model_operations WHERE state IN ('pending','outcome_unknown')) +
 (SELECT count(*) FROM storage_orphan_objects WHERE state IN ('pending','retry')) +
 (SELECT count(*) FROM workflow_node_attempts WHERE state IN ('running','outcome_unknown')) +
 (SELECT count(*) FROM storage_upload_sessions WHERE status IN ('pending','verifying') OR staging_cleaned_at IS NULL) +
 (SELECT count(*) FROM material_derivative_jobs WHERE state IN ('queued','running','retry')) +
 (SELECT count(*) FROM production_batches WHERE command_state='active') +
 (SELECT count(*) FROM projects WHERE payload#>>'{deletion,state}' IN ('pending','running')) +
 (SELECT count(*) FROM storage_deletion_jobs WHERE state IN ('pending','retry'));
COMMIT;
