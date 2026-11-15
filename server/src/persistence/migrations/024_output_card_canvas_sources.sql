CREATE TABLE workflow_output_card_canvas_sources (
  project_id text NOT NULL REFERENCES projects(id),
  id text NOT NULL,
  canvas_id text NOT NULL,
  object_id text NOT NULL,
  object_revision integer NOT NULL,
  asset_id text,
  asset_version_id text,
  material_id text,
  media_type text NOT NULL CHECK (media_type IN ('text/plain','image/png','image/jpeg','image/webp','image/gif')),
  inline_text text,
  sha256 text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  simulation boolean NOT NULL DEFAULT false,
  PRIMARY KEY (project_id,id),
  UNIQUE (project_id,canvas_id,object_id,object_revision),
  FOREIGN KEY (project_id,asset_version_id) REFERENCES asset_versions(project_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id,material_id) REFERENCES material_metadata(project_id,material_id) ON DELETE RESTRICT,
  CHECK ((asset_id IS NULL) = (asset_version_id IS NULL)),
  CHECK (media_type='text/plain' AND inline_text IS NOT NULL OR media_type<>'text/plain' AND inline_text IS NULL AND material_id IS NOT NULL)
);

CREATE TRIGGER workflow_output_card_canvas_sources_immutable
  BEFORE UPDATE OR DELETE ON workflow_output_card_canvas_sources
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_output_publication_mutation();

ALTER TABLE workflow_output_card_draft_items
  ALTER COLUMN execution_id DROP NOT NULL,
  ADD COLUMN canvas_source_id text,
  ADD FOREIGN KEY (project_id,canvas_source_id) REFERENCES workflow_output_card_canvas_sources(project_id,id),
  ADD CHECK ((execution_id IS NOT NULL AND canvas_source_id IS NULL) OR
    (execution_id IS NULL AND canvas_source_id IS NOT NULL AND canvas_source_id=output_id));

ALTER TABLE workflow_output_card_version_items
  ALTER COLUMN execution_id DROP NOT NULL,
  ADD COLUMN canvas_source_id text,
  ADD FOREIGN KEY (project_id,canvas_source_id) REFERENCES workflow_output_card_canvas_sources(project_id,id),
  ADD CHECK ((execution_id IS NOT NULL AND canvas_source_id IS NULL) OR
    (execution_id IS NULL AND canvas_source_id IS NOT NULL AND canvas_source_id=output_id));
