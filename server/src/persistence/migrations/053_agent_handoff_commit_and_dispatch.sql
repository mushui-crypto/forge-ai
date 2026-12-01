-- Durable handoff identity and commit-key idempotency for Agent Handoff V1.4.
CREATE TABLE IF NOT EXISTS agent_handoff_artifact_versions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  commit_key text NOT NULL,
  target_artifact text NOT NULL,
  content_hash text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, commit_key)
);

ALTER TABLE agent_handoff_outbox ADD COLUMN IF NOT EXISTS root_run_id text;
ALTER TABLE agent_handoff_outbox ADD COLUMN IF NOT EXISTS parent_handoff_id text;
ALTER TABLE agent_handoff_outbox ADD COLUMN IF NOT EXISTS snapshot_id text;
ALTER TABLE agent_handoff_outbox ADD COLUMN IF NOT EXISTS expected_artifact_type text;
ALTER TABLE agent_handoff_outbox ADD COLUMN IF NOT EXISTS commit_key text;
ALTER TABLE agent_handoff_outbox ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;
CREATE INDEX IF NOT EXISTS agent_handoff_outbox_pending_idx ON agent_handoff_outbox(project_id, created_at) WHERE state='pending';
