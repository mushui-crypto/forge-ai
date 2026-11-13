-- B02: immutable execution snapshot and Workflow-specific durable queue.
-- Existing Workflow and Agent rows are untouched; migrations are append-only.
CREATE TABLE workflow_execution_snapshots (
  project_id text NOT NULL,
  execution_id text NOT NULL,
  schema_version smallint NOT NULL CHECK (schema_version = 1),
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  registry_versions jsonb NOT NULL CHECK (jsonb_typeof(registry_versions) = 'array'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (project_id, execution_id),
  FOREIGN KEY (project_id, execution_id) REFERENCES workflow_executions(project_id, id) ON DELETE CASCADE
);
CREATE FUNCTION reject_workflow_snapshot_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'workflow execution snapshots are immutable'; END;
$$;
CREATE TRIGGER workflow_execution_snapshots_immutable
  BEFORE UPDATE ON workflow_execution_snapshots
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_snapshot_update();

CREATE TABLE server_workflow_jobs (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  execution_id text NOT NULL,
  actor_id text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('queued','running','waiting_approval','completed','failed','cancelled','outcome_unknown')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  lease_owner text,
  lease_expires_at timestamptz,
  fencing_token bigint NOT NULL DEFAULT 0 CHECK (fencing_token >= 0),
  last_error text,
  recovery_state text NOT NULL DEFAULT 'ready' CHECK (recovery_state IN ('ready','outcome_unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id,id),
  UNIQUE (project_id,actor_id,idempotency_key),
  FOREIGN KEY (project_id,execution_id) REFERENCES workflow_executions(project_id,id) ON DELETE CASCADE,
  CHECK ((state='running') = (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL))
);
CREATE INDEX server_workflow_jobs_claim_idx ON server_workflow_jobs(created_at,id) WHERE state='queued';
CREATE INDEX server_workflow_jobs_lease_idx ON server_workflow_jobs(lease_expires_at) WHERE state='running';

CREATE TABLE server_workflow_job_events (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  job_id text NOT NULL,
  event_type text NOT NULL,
  actor_id text REFERENCES identity_users(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (project_id,job_id) REFERENCES server_workflow_jobs(project_id,id) ON DELETE CASCADE
);
CREATE INDEX server_workflow_job_events_job_idx ON server_workflow_job_events(project_id,job_id,occurred_at,id);
CREATE FUNCTION reject_workflow_job_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'workflow job events are append-only'; END;
$$;
CREATE TRIGGER server_workflow_job_events_append_only
  BEFORE UPDATE OR DELETE ON server_workflow_job_events
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_job_event_mutation();

-- Agent retains its existing payload and behavior while gaining monotonically increasing ownership epochs.
ALTER TABLE server_agent_jobs
  ADD COLUMN fencing_token bigint NOT NULL DEFAULT 0 CHECK (fencing_token >= 0);
