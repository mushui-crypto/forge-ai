CREATE TABLE server_agent_recovery_records (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  job_id text NOT NULL,
  reason text NOT NULL,
  previous_state text NOT NULL,
  recovered_state text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (project_id,job_id) REFERENCES server_agent_jobs(project_id,id) ON DELETE CASCADE
);
CREATE INDEX server_agent_recovery_records_job_idx ON server_agent_recovery_records(project_id,job_id,occurred_at,id);
CREATE FUNCTION reject_agent_recovery_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'server agent recovery records are append-only'; END;
$$;
CREATE TRIGGER server_agent_recovery_records_append_only
  BEFORE UPDATE OR DELETE ON server_agent_recovery_records
  FOR EACH ROW EXECUTE FUNCTION reject_agent_recovery_mutation();
