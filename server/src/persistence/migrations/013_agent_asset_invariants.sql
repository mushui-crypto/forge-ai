CREATE UNIQUE INDEX server_agent_jobs_one_execution_per_run_idx ON server_agent_jobs(project_id,task_run_id);

CREATE FUNCTION reject_asset_version_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'asset versions are immutable'; END;
$$;
CREATE TRIGGER asset_versions_immutable
  BEFORE UPDATE OR DELETE ON asset_versions
  FOR EACH ROW EXECUTE FUNCTION reject_asset_version_mutation();

CREATE TABLE storage_orphan_objects (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  storage_key text NOT NULL UNIQUE,
  reason text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending','retry','deleted')) DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_error text
);
CREATE INDEX storage_orphan_objects_pending_idx ON storage_orphan_objects(state,created_at) WHERE state IN ('pending','retry');
