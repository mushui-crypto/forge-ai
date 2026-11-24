CREATE TABLE material_derivative_jobs (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  material_id text NOT NULL,
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  processor_version text NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','running','retry','completed','failed','unsupported','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 4 CHECK (max_attempts BETWEEN 1 AND 8),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_expires_at timestamptz,
  fencing_token bigint NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,material_id,source_sha256,processor_version),
  FOREIGN KEY(project_id,material_id) REFERENCES material_metadata(project_id,material_id) ON DELETE CASCADE
);
CREATE INDEX material_derivative_jobs_claim_idx
  ON material_derivative_jobs(next_attempt_at,created_at)
  WHERE state IN ('queued','retry','running');

CREATE TABLE material_derivatives (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  material_id text NOT NULL,
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  variant text NOT NULL CHECK (variant IN ('thumbnail','preview')),
  processor_version text NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','ready','failed','unsupported','delete_pending','deleted')),
  storage_key text NOT NULL,
  media_type text NOT NULL DEFAULT 'image/webp',
  width integer CHECK (width IS NULL OR width > 0),
  height integer CHECK (height IS NULL OR height > 0),
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  source_width integer CHECK (source_width IS NULL OR source_width > 0),
  source_height integer CHECK (source_height IS NULL OR source_height > 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,material_id,source_sha256,variant,processor_version),
  UNIQUE(storage_key),
  FOREIGN KEY(project_id,material_id) REFERENCES material_metadata(project_id,material_id) ON DELETE CASCADE,
  FOREIGN KEY(project_id,material_id,source_sha256,processor_version)
    REFERENCES material_derivative_jobs(project_id,material_id,source_sha256,processor_version) ON DELETE CASCADE
);
CREATE INDEX material_derivatives_lookup_idx
  ON material_derivatives(project_id,material_id,variant,state);

ALTER TABLE storage_deletion_jobs ADD COLUMN derivative_storage_keys text[] NOT NULL DEFAULT '{}';

CREATE FUNCTION enqueue_material_derivatives(p_project_id text,p_material_id text,p_retry_failed boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  source material_metadata%ROWTYPE;
  version constant text := 'image-v1';
  job_id text;
  media_type text;
BEGIN
  SELECT * INTO source FROM material_metadata
    WHERE project_id=p_project_id AND material_id=p_material_id;
  IF NOT FOUND OR source.storage_key IS NULL OR coalesce(source.sha256,'') !~ '^[a-f0-9]{64}$'
     OR coalesce(source.payload->>'storageState','') NOT IN ('verified','referenced') THEN
    RETURN false;
  END IF;
  media_type := lower(coalesce(source.payload->>'mediaType',''));
  IF media_type NOT LIKE 'image/%' OR source.payload->>'mock'='true' THEN
    RETURN false;
  END IF;

  INSERT INTO material_derivative_jobs(id,project_id,material_id,source_sha256,processor_version,state)
    VALUES(md5(random()::text||clock_timestamp()::text||p_material_id),p_project_id,p_material_id,source.sha256,version,'queued')
    ON CONFLICT(project_id,material_id,source_sha256,processor_version) DO UPDATE SET
      state=CASE WHEN p_retry_failed AND material_derivative_jobs.state='failed' THEN 'queued' ELSE material_derivative_jobs.state END,
      attempts=CASE WHEN p_retry_failed AND material_derivative_jobs.state='failed' THEN 0 ELSE material_derivative_jobs.attempts END,
      next_attempt_at=CASE WHEN p_retry_failed AND material_derivative_jobs.state='failed' THEN now() ELSE material_derivative_jobs.next_attempt_at END,
      lease_owner=CASE WHEN p_retry_failed AND material_derivative_jobs.state='failed' THEN NULL ELSE material_derivative_jobs.lease_owner END,
      lease_expires_at=CASE WHEN p_retry_failed AND material_derivative_jobs.state='failed' THEN NULL ELSE material_derivative_jobs.lease_expires_at END,
      last_error=CASE WHEN p_retry_failed AND material_derivative_jobs.state='failed' THEN NULL ELSE material_derivative_jobs.last_error END,
      updated_at=now()
    RETURNING id INTO job_id;

  INSERT INTO material_derivatives(id,project_id,material_id,source_sha256,variant,processor_version,state,storage_key)
    SELECT md5(random()::text||clock_timestamp()::text||source.material_id||spec.variant),p_project_id,p_material_id,source.sha256,spec.variant,version,'queued',
      'projects/'||p_project_id||'/derivatives/'||p_material_id||'/'||source.sha256||'/'||version||'/'||spec.variant||'.webp'
    FROM (VALUES('thumbnail'),('preview')) AS spec(variant)
    ON CONFLICT(project_id,material_id,source_sha256,variant,processor_version) DO UPDATE SET
      state=CASE WHEN p_retry_failed AND material_derivatives.state='failed' THEN 'queued' ELSE material_derivatives.state END,
      last_error=CASE WHEN p_retry_failed AND material_derivatives.state='failed' THEN NULL ELSE material_derivatives.last_error END,
      updated_at=now();
  RETURN true;
END $$;

CREATE FUNCTION enqueue_inserted_material_derivatives() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM enqueue_material_derivatives(NEW.project_id,NEW.material_id,false);
  RETURN NEW;
END $$;
CREATE TRIGGER material_derivative_enqueue_trigger
  AFTER INSERT OR UPDATE OF storage_key,sha256,payload ON material_metadata
  FOR EACH ROW EXECUTE FUNCTION enqueue_inserted_material_derivatives();
