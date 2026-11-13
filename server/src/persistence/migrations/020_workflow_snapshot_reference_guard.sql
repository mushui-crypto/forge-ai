-- Keep an existing Execution's immutable snapshot attached. Preserve the existing
-- FK cascade when the owning Execution itself has already been removed.
CREATE FUNCTION protect_workflow_snapshot_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM workflow_executions
    WHERE project_id = OLD.project_id AND id = OLD.execution_id
  ) THEN
    RAISE EXCEPTION 'a referenced workflow execution snapshot cannot be deleted';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER workflow_execution_snapshots_reference_guard
  BEFORE DELETE ON workflow_execution_snapshots
  FOR EACH ROW EXECUTE FUNCTION protect_workflow_snapshot_reference();
