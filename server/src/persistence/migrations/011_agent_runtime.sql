-- D: durable, project-scoped execution queue. Frozen TaskRun status remains authoritative;
-- queue state is operational metadata and outcome_unknown is never automatically replayed.
CREATE TABLE server_agent_jobs (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  task_id text NOT NULL,
  task_run_id text NOT NULL,
  session_id text NOT NULL REFERENCES identity_sessions(id) ON DELETE RESTRICT,
  actor_id text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','running','paused','completed','failed','cancelled','outcome_unknown')),
  lease_owner text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id,id),
  UNIQUE (project_id,idempotency_key),
  FOREIGN KEY (project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE,
  FOREIGN KEY (project_id,task_run_id) REFERENCES task_runs(project_id,id) ON DELETE CASCADE
);
CREATE INDEX server_agent_jobs_claim_idx ON server_agent_jobs(state,created_at) WHERE state='queued';
CREATE INDEX server_agent_jobs_lease_idx ON server_agent_jobs(lease_expires_at) WHERE state='running';

CREATE TABLE server_agent_job_events (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  job_id text NOT NULL,
  event_type text NOT NULL,
  actor_id text REFERENCES identity_users(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (project_id,job_id) REFERENCES server_agent_jobs(project_id,id) ON DELETE CASCADE
);
CREATE INDEX server_agent_job_events_job_idx ON server_agent_job_events(project_id,job_id,occurred_at,id);

CREATE FUNCTION reject_agent_job_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'server agent job events are append-only'; END;
$$;
CREATE TRIGGER server_agent_job_events_append_only
  BEFORE UPDATE OR DELETE ON server_agent_job_events
  FOR EACH ROW EXECUTE FUNCTION reject_agent_job_event_mutation();

CREATE FUNCTION protect_terminal_agent_invocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('succeeded','failed','outcome_unknown') AND NEW.payload IS DISTINCT FROM OLD.payload THEN
    RAISE EXCEPTION 'terminal agent invocation results are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER agent_invocations_terminal_payload_immutable
  BEFORE UPDATE ON agent_invocations
  FOR EACH ROW EXECUTE FUNCTION protect_terminal_agent_invocations();
