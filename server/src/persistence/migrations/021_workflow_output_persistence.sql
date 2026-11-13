-- D1: durable Workflow output identity, atomic publication, and recoverable staging.
-- Existing execution snapshots and workflow_node_attempts remain unchanged.

CREATE TABLE workflow_output_operations (
  operation_id text PRIMARY KEY,
  project_id text NOT NULL,
  execution_id text NOT NULL,
  node_run_id text NOT NULL,
  attempt integer NOT NULL CHECK (attempt > 0),
  original_attempt_token bigint NOT NULL CHECK (original_attempt_token >= 0),
  intent_digest text NOT NULL CHECK (intent_digest ~ '^[a-f0-9]{64}$'),
  output_contract_version smallint NOT NULL CHECK (output_contract_version = 1),
  manifest_state text NOT NULL CHECK (manifest_state IN ('open','frozen')) DEFAULT 'open',
  state text NOT NULL CHECK (state IN ('intended','frozen','staged','verified','published','retained','recovery_blocked')) DEFAULT 'intended',
  manifest_digest text CHECK (manifest_digest IS NULL OR manifest_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb,
  staging_payload jsonb,
  simulation boolean NOT NULL DEFAULT false,
  recovery_owner text,
  recovery_fencing_token bigint CHECK (recovery_fencing_token IS NULL OR recovery_fencing_token >= 0),
  recovery_epoch integer NOT NULL DEFAULT 0 CHECK (recovery_epoch >= 0),
  recovery_lease_expires_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, execution_id, node_run_id, attempt),
  UNIQUE (project_id, node_run_id, attempt),
  FOREIGN KEY (project_id, execution_id) REFERENCES workflow_executions(project_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, node_run_id, attempt) REFERENCES workflow_node_attempts(project_id, node_run_id, attempt) ON DELETE RESTRICT,
  CHECK ((manifest_state='open') = (manifest_digest IS NULL AND manifest IS NULL)),
  CHECK ((manifest_state='frozen') = (manifest_digest IS NOT NULL AND manifest IS NOT NULL)),
  CHECK ((recovery_owner IS NULL) = (recovery_fencing_token IS NULL AND recovery_lease_expires_at IS NULL))
);
CREATE INDEX workflow_output_operations_recovery_idx
  ON workflow_output_operations(project_id, state, recovery_lease_expires_at, updated_at);

CREATE FUNCTION validate_workflow_output_operation_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM workflow_node_attempts a JOIN workflow_node_runs n
    ON n.project_id=a.project_id AND n.id=a.node_run_id AND n.execution_id=a.execution_id
    WHERE a.project_id=NEW.project_id AND a.execution_id=NEW.execution_id
      AND a.node_run_id=NEW.node_run_id AND a.attempt=NEW.attempt
      AND a.fencing_token=NEW.original_attempt_token AND a.state='running')
  THEN RAISE EXCEPTION 'workflow output source does not match original running attempt'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER workflow_output_operation_source BEFORE INSERT ON workflow_output_operations
  FOR EACH ROW EXECUTE FUNCTION validate_workflow_output_operation_source();

CREATE FUNCTION protect_workflow_output_operation_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'workflow output operation history cannot be deleted'; END IF;
  IF (NEW.operation_id,NEW.project_id,NEW.execution_id,NEW.node_run_id,NEW.attempt,NEW.original_attempt_token,NEW.intent_digest,NEW.output_contract_version,NEW.created_at)
     IS DISTINCT FROM
     (OLD.operation_id,OLD.project_id,OLD.execution_id,OLD.node_run_id,OLD.attempt,OLD.original_attempt_token,OLD.intent_digest,OLD.output_contract_version,OLD.created_at)
  THEN RAISE EXCEPTION 'workflow output operation identity is immutable'; END IF;
  IF OLD.manifest_state='frozen' AND
     (NEW.manifest_state,NEW.manifest_digest,NEW.manifest) IS DISTINCT FROM (OLD.manifest_state,OLD.manifest_digest,OLD.manifest)
  THEN RAISE EXCEPTION 'workflow output manifest is immutable after freeze'; END IF;
  IF OLD.state='published' AND NEW.state<>'published' THEN RAISE EXCEPTION 'published workflow output cannot be reopened'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER workflow_output_operation_history
  BEFORE UPDATE OR DELETE ON workflow_output_operations
  FOR EACH ROW EXECUTE FUNCTION protect_workflow_output_operation_identity();

CREATE TABLE workflow_output_batches (
  batch_id text PRIMARY KEY,
  operation_id text NOT NULL UNIQUE REFERENCES workflow_output_operations(operation_id) ON DELETE RESTRICT,
  project_id text NOT NULL,
  execution_id text NOT NULL,
  node_run_id text NOT NULL,
  attempt integer NOT NULL,
  definition_id text NOT NULL,
  definition_revision integer NOT NULL CHECK (definition_revision > 0),
  snapshot_digest text NOT NULL CHECK (snapshot_digest ~ '^[a-f0-9]{64}$'),
  manifest_digest text NOT NULL CHECK (manifest_digest ~ '^[a-f0-9]{64}$'),
  input_digest text NOT NULL CHECK (input_digest ~ '^[a-f0-9]{64}$'),
  output_contract_version smallint NOT NULL CHECK (output_contract_version = 1),
  batch_digest text NOT NULL CHECK (batch_digest ~ '^[a-f0-9]{64}$'),
  simulation boolean NOT NULL DEFAULT false,
  committed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, execution_id, node_run_id, attempt),
  FOREIGN KEY (project_id, execution_id) REFERENCES workflow_executions(project_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, node_run_id, attempt) REFERENCES workflow_node_attempts(project_id, node_run_id, attempt) ON DELETE RESTRICT
);
CREATE INDEX workflow_output_batches_execution_idx
  ON workflow_output_batches(project_id, execution_id, committed_at, batch_id);

CREATE TABLE workflow_output_slots (
  output_id text PRIMARY KEY,
  batch_id text NOT NULL REFERENCES workflow_output_batches(batch_id) ON DELETE RESTRICT,
  operation_id text NOT NULL REFERENCES workflow_output_operations(operation_id) ON DELETE RESTRICT,
  project_id text NOT NULL,
  execution_id text NOT NULL,
  node_run_id text NOT NULL,
  attempt integer NOT NULL,
  port_id text NOT NULL,
  item_index integer NOT NULL CHECK (item_index >= 0),
  data_type text NOT NULL CHECK (data_type IN ('text@1','boolean@1','json@1','material.image@1','asset-version@1')),
  value_digest text NOT NULL CHECK (value_digest ~ '^[a-f0-9]{64}$'),
  schema_digest text NOT NULL CHECK (schema_digest ~ '^[a-f0-9]{64}$'),
  material_id text,
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  byte_length bigint CHECK (byte_length IS NULL OR byte_length > 0),
  media_type text CHECK (media_type IS NULL OR media_type IN ('image/png','image/jpeg')),
  width integer CHECK (width IS NULL OR width > 0),
  height integer CHECK (height IS NULL OR height > 0),
  simulation boolean NOT NULL DEFAULT false,
  committed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, port_id, item_index),
  UNIQUE (project_id, node_run_id, attempt, port_id, item_index),
  FOREIGN KEY (project_id, execution_id) REFERENCES workflow_executions(project_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, node_run_id, attempt) REFERENCES workflow_node_attempts(project_id, node_run_id, attempt) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, material_id) REFERENCES material_metadata(project_id, material_id) ON DELETE RESTRICT,
  CHECK ((data_type='material.image@1') = (material_id IS NOT NULL AND sha256 IS NOT NULL AND byte_length IS NOT NULL AND media_type IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL))
);
CREATE INDEX workflow_output_slots_execution_idx
  ON workflow_output_slots(project_id, execution_id, committed_at, output_id);
CREATE INDEX workflow_output_slots_material_idx
  ON workflow_output_slots(project_id, material_id) WHERE material_id IS NOT NULL;

CREATE FUNCTION reject_workflow_output_publication_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'committed workflow output publication is immutable'; END;
$$;
CREATE TRIGGER workflow_output_batches_immutable
  BEFORE UPDATE OR DELETE ON workflow_output_batches
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_output_publication_mutation();
CREATE TRIGGER workflow_output_slots_immutable
  BEFORE UPDATE OR DELETE ON workflow_output_slots
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_output_publication_mutation();
