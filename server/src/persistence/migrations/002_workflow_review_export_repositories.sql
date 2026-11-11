-- Additive expansion for PostgreSQL repository coverage. Keep 001 immutable.
CREATE TABLE workflow_definition_revisions (
  project_id text NOT NULL,
  definition_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (project_id, definition_id, revision),
  FOREIGN KEY (project_id, definition_id) REFERENCES workflow_definitions(project_id, id) ON DELETE CASCADE
);
INSERT INTO workflow_definition_revisions(project_id, definition_id, revision, created_at, payload)
SELECT project_id, id, revision, created_at, payload FROM workflow_definitions
ON CONFLICT DO NOTHING;

DO $$
DECLARE constraint_row record;
BEGIN
  FOR constraint_row IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'workflow_executions'::regclass
      AND confrelid = 'workflow_definitions'::regclass
      AND contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE workflow_executions DROP CONSTRAINT %I', constraint_row.conname);
  END LOOP;
END $$;
ALTER TABLE workflow_executions
  ADD CONSTRAINT workflow_executions_definition_revision_fk
  FOREIGN KEY (project_id, workflow_definition_id, workflow_revision)
  REFERENCES workflow_definition_revisions(project_id, definition_id, revision);
ALTER TABLE workflow_executions ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE workflow_node_runs ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE workflow_definitions ADD COLUMN archived_at timestamptz;
ALTER TABLE workflow_definitions ADD COLUMN archive_revision integer NOT NULL DEFAULT 0 CHECK (archive_revision >= 0);

CREATE TABLE workflow_operations (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id text NOT NULL,
  operation_kind text NOT NULL CHECK (operation_kind IN ('start', 'transition')),
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  state text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, idempotency_key)
);
CREATE INDEX workflow_operations_execution_idx ON workflow_operations(project_id, execution_id, created_at);

ALTER TABLE reviews ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE reviews ADD COLUMN archived_at timestamptz;
ALTER TABLE reviews ADD COLUMN archive_revision integer NOT NULL DEFAULT 0 CHECK (archive_revision >= 0);
CREATE TABLE review_operations (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  review_id text NOT NULL,
  operation_kind text NOT NULL CHECK (operation_kind IN ('open', 'decision')),
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  state text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  UNIQUE (project_id, idempotency_key)
);
CREATE INDEX review_operations_review_idx ON review_operations(project_id, review_id, created_at);

ALTER TABLE export_records ADD COLUMN archived_at timestamptz;
ALTER TABLE export_records ADD COLUMN archive_revision integer NOT NULL DEFAULT 0 CHECK (archive_revision >= 0);
CREATE TABLE export_revision_history (
  project_id text NOT NULL,
  export_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (project_id, export_id, revision),
  FOREIGN KEY (project_id, export_id) REFERENCES export_records(project_id, id) ON DELETE CASCADE
);
INSERT INTO export_revision_history(project_id, export_id, revision, status, created_at, payload)
SELECT project_id, id, revision, status, (payload->>'createdAt')::timestamptz, payload FROM export_records
ON CONFLICT DO NOTHING;
