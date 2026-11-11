ALTER TABLE material_metadata ADD COLUMN storage_key text;
CREATE UNIQUE INDEX material_metadata_storage_key_idx ON material_metadata(storage_key) WHERE storage_key IS NOT NULL;

CREATE TABLE storage_upload_sessions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  original_file_name text NOT NULL,
  declared_media_type text NOT NULL,
  declared_size_bytes bigint NOT NULL CHECK (declared_size_bytes > 0),
  staging_key text NOT NULL UNIQUE,
  final_key text UNIQUE,
  status text NOT NULL CHECK (status IN ('pending','verifying','completed','cancelled','expired')),
  material_id text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE(project_id, idempotency_key),
  UNIQUE(project_id, id),
  FOREIGN KEY(project_id, material_id) REFERENCES material_metadata(project_id, material_id) ON DELETE RESTRICT
);
CREATE INDEX storage_upload_sessions_cleanup_idx ON storage_upload_sessions(project_id, status, expires_at);

CREATE TABLE storage_deletion_jobs (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  material_id text NOT NULL,
  storage_key text NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','retry','completed')),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id, id),
  FOREIGN KEY(project_id, material_id) REFERENCES material_metadata(project_id, material_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX storage_deletion_jobs_open_idx ON storage_deletion_jobs(project_id, material_id) WHERE state IN ('pending','retry');

CREATE TABLE asset_version_materials (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  version_id text NOT NULL,
  material_id text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id, id),
  UNIQUE(project_id, version_id, material_id),
  FOREIGN KEY(project_id, version_id) REFERENCES asset_versions(project_id, id) ON DELETE RESTRICT,
  FOREIGN KEY(project_id, material_id) REFERENCES material_metadata(project_id, material_id) ON DELETE RESTRICT
);
CREATE INDEX asset_version_materials_material_idx ON asset_version_materials(project_id, material_id);

CREATE FUNCTION reject_asset_version_material_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AssetVersion material snapshots are immutable.' USING ERRCODE='55000';
END $$;
CREATE TRIGGER asset_version_materials_immutable
  BEFORE UPDATE OR DELETE ON asset_version_materials
  FOR EACH ROW EXECUTE FUNCTION reject_asset_version_material_mutation();
