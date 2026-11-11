CREATE TABLE projects (
  id text PRIMARY KEY,
  name text NOT NULL,
  current_context_id text NOT NULL,
  current_game_spec_id text,
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  payload jsonb NOT NULL
);

CREATE TABLE project_contexts (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, revision)
);

CREATE TABLE game_specifications (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, revision)
);

CREATE TABLE canvas_documents (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id)
);
CREATE TABLE canvas_objects (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_id text NOT NULL,
  revision integer NOT NULL CHECK (revision >= 0),
  source_snapshot jsonb NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, document_id) REFERENCES canvas_documents(project_id, id) ON DELETE CASCADE
);

CREATE TABLE assets (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  revision integer NOT NULL CHECK (revision >= 0),
  current_version_id text,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id)
);
CREATE TABLE asset_specifications (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id text NOT NULL,
  revision integer NOT NULL CHECK (revision >= 0),
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, asset_id) REFERENCES assets(project_id, id) ON DELETE CASCADE
);
CREATE TABLE asset_versions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id text NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  parent_version_id text,
  restored_from_version_id text,
  created_at timestamptz NOT NULL,
  specification_snapshot jsonb NOT NULL,
  material_ref jsonb NOT NULL,
  actual_metadata jsonb NOT NULL,
  source_snapshot jsonb NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, asset_id, version_number),
  FOREIGN KEY (project_id, asset_id) REFERENCES assets(project_id, id) ON DELETE CASCADE
);
CREATE TABLE asset_history_tombstones (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id text NOT NULL,
  deleted_at timestamptz NOT NULL,
  version_snapshots jsonb NOT NULL,
  payload jsonb NOT NULL
);

CREATE TABLE tasks (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  creation_context_snapshot jsonb NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id)
);
CREATE TABLE agent_plans (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id text NOT NULL,
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE
);
CREATE TABLE task_runs (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id text NOT NULL,
  run_number integer NOT NULL CHECK (run_number > 0),
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  completed_at timestamptz,
  plan_snapshot jsonb NOT NULL,
  context_snapshot jsonb NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, task_id, run_number),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE
);
CREATE TABLE task_run_steps (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_run_id text NOT NULL,
  sequence integer NOT NULL CHECK (sequence >= 0),
  status text NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, task_run_id, sequence),
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE
);
CREATE TABLE task_run_logs (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_run_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  level text NOT NULL,
  payload jsonb NOT NULL,
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE
);
CREATE TABLE agent_plan_details (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id text NOT NULL,
  plan_revision integer NOT NULL,
  plan_key text NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, task_id, plan_revision),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE
);
CREATE TABLE agent_run_details (
  task_run_id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id text NOT NULL,
  payload jsonb NOT NULL,
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE
);
CREATE TABLE agent_invocations (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id text NOT NULL,
  task_run_id text,
  kind text NOT NULL CHECK (kind IN ('model', 'tool')),
  status text NOT NULL CHECK (status IN ('pending','succeeded','failed','outcome_unknown')),
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  provider text,
  model text,
  usage jsonb,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE
);

CREATE TABLE workflow_definitions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, id, revision)
);
CREATE TABLE workflow_executions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_run_id text NOT NULL,
  workflow_definition_id text NOT NULL,
  workflow_revision integer NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  completed_at timestamptz,
  definition_snapshot jsonb NOT NULL,
  context_snapshot jsonb NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, workflow_definition_id, workflow_revision) REFERENCES workflow_definitions(project_id, id, revision)
);
CREATE TABLE workflow_node_runs (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id text NOT NULL,
  node_id text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, execution_id) REFERENCES workflow_executions(project_id, id) ON DELETE CASCADE
);
CREATE TABLE reviews (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_run_id text NOT NULL,
  workflow_execution_id text,
  node_run_id text,
  target_asset_id text,
  target_version_id text,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE
);
CREATE TABLE review_actions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  review_id text NOT NULL,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, review_id, idempotency_key),
  FOREIGN KEY (project_id, review_id) REFERENCES reviews(project_id, id) ON DELETE CASCADE
);

CREATE TABLE export_records (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 0),
  actor_id text NOT NULL,
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  status text NOT NULL,
  source_snapshot jsonb NOT NULL,
  file_metadata jsonb,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, idempotency_key)
);

CREATE TABLE material_metadata (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  material_id text NOT NULL,
  uri text NOT NULL,
  sha256 text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  payload jsonb NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, material_id)
);
CREATE TABLE material_references (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  material_id text NOT NULL,
  owner_type text NOT NULL,
  owner_id text NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, id)
);

CREATE TABLE operation_journal (
  id text PRIMARY KEY,
  project_id text REFERENCES projects(id) ON DELETE CASCADE,
  scope_kind text NOT NULL CHECK (scope_kind IN ('global','project')),
  service text NOT NULL,
  operation_name text NOT NULL,
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  state text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, service, operation_name, idempotency_key)
);
CREATE UNIQUE INDEX operation_journal_global_key ON operation_journal(service, operation_name, idempotency_key) WHERE project_id IS NULL;
CREATE TABLE command_receipts (
  id text PRIMARY KEY,
  project_id text REFERENCES projects(id) ON DELETE CASCADE,
  scope_kind text NOT NULL CHECK (scope_kind IN ('global','project')),
  service text NOT NULL,
  operation_name text NOT NULL,
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  result_snapshot jsonb NOT NULL,
  committed_at timestamptz NOT NULL,
  payload jsonb NOT NULL
);
CREATE UNIQUE INDEX command_receipts_project_key ON command_receipts(project_id, service, operation_name, idempotency_key) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX command_receipts_global_key ON command_receipts(service, operation_name, idempotency_key) WHERE project_id IS NULL;

CREATE INDEX canvas_objects_document_idx ON canvas_objects(project_id, document_id);
CREATE INDEX asset_versions_asset_idx ON asset_versions(project_id, asset_id, version_number DESC);
CREATE INDEX task_runs_task_idx ON task_runs(project_id, task_id, run_number DESC);
CREATE INDEX agent_invocations_run_idx ON agent_invocations(project_id, task_run_id, started_at);
CREATE INDEX workflow_executions_task_run_idx ON workflow_executions(project_id, task_run_id);
CREATE INDEX reviews_task_run_idx ON reviews(project_id, task_run_id);
