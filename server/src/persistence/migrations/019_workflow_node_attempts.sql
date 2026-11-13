-- Additive execution evidence. Existing NodeRun identity and snapshots remain untouched.
CREATE TABLE workflow_node_attempts (
  project_id text NOT NULL,
  execution_id text NOT NULL,
  node_run_id text NOT NULL,
  attempt integer NOT NULL CHECK (attempt > 0),
  executor_version text NOT NULL,
  binding jsonb NOT NULL,
  inputs jsonb NOT NULL,
  outputs jsonb,
  state text NOT NULL CHECK (state IN ('running','succeeded','failed','cancelled','outcome_unknown')),
  error_class text,
  fencing_token bigint NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (project_id,node_run_id,attempt),
  FOREIGN KEY (project_id,execution_id) REFERENCES workflow_executions(project_id,id),
  FOREIGN KEY (project_id,node_run_id) REFERENCES workflow_node_runs(project_id,id),
  CHECK ((state IN ('running','outcome_unknown')) = (completed_at IS NULL)),
  CHECK ((state='succeeded') = (outputs IS NOT NULL))
);
CREATE FUNCTION protect_workflow_attempt_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'workflow attempt history cannot be deleted'; END IF;
  IF OLD.state <> 'running' OR
     (NEW.project_id,NEW.execution_id,NEW.node_run_id,NEW.attempt,NEW.executor_version,NEW.binding,NEW.inputs,NEW.fencing_token,NEW.started_at)
     IS DISTINCT FROM
     (OLD.project_id,OLD.execution_id,OLD.node_run_id,OLD.attempt,OLD.executor_version,OLD.binding,OLD.inputs,OLD.fencing_token,OLD.started_at)
  THEN RAISE EXCEPTION 'workflow attempt evidence is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER workflow_attempt_history BEFORE UPDATE OR DELETE ON workflow_node_attempts
  FOR EACH ROW EXECUTE FUNCTION protect_workflow_attempt_history();
CREATE INDEX workflow_attempt_execution ON workflow_node_attempts(project_id,execution_id);
