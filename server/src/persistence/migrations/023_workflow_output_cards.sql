ALTER TABLE workflow_output_slots
  ADD CONSTRAINT workflow_output_slots_scoped_identity UNIQUE (project_id, execution_id, output_id);

CREATE TABLE workflow_output_cards (
  project_id text NOT NULL REFERENCES projects(id),
  id text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  draft_revision integer NOT NULL DEFAULT 1 CHECK (draft_revision > 0),
  latest_confirmed_version integer NOT NULL DEFAULT 0 CHECK (latest_confirmed_version >= 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, id)
);

CREATE TABLE workflow_output_card_draft_items (
  project_id text NOT NULL,
  card_id text NOT NULL,
  execution_id text NOT NULL,
  output_id text NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (project_id, card_id, position),
  UNIQUE (project_id, card_id, output_id),
  FOREIGN KEY (project_id, card_id) REFERENCES workflow_output_cards(project_id, id)
);

CREATE TABLE workflow_output_card_versions (
  project_id text NOT NULL,
  card_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  source_draft_revision integer NOT NULL CHECK (source_draft_revision > 0),
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, card_id, version),
  UNIQUE (project_id, card_id, source_draft_revision),
  FOREIGN KEY (project_id, card_id) REFERENCES workflow_output_cards(project_id, id)
);

CREATE TABLE workflow_output_card_version_items (
  project_id text NOT NULL,
  card_id text NOT NULL,
  version integer NOT NULL,
  execution_id text NOT NULL,
  output_id text NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (project_id, card_id, version, position),
  UNIQUE (project_id, card_id, version, output_id),
  FOREIGN KEY (project_id, card_id, version) REFERENCES workflow_output_card_versions(project_id, card_id, version) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, execution_id, output_id) REFERENCES workflow_output_slots(project_id, execution_id, output_id) ON DELETE RESTRICT
);

CREATE INDEX workflow_output_card_version_items_source
  ON workflow_output_card_version_items(project_id, execution_id, output_id);

CREATE TRIGGER workflow_output_card_versions_immutable
  BEFORE UPDATE OR DELETE ON workflow_output_card_versions
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_output_publication_mutation();

CREATE TRIGGER workflow_output_card_version_items_immutable
  BEFORE UPDATE OR DELETE ON workflow_output_card_version_items
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_output_publication_mutation();
