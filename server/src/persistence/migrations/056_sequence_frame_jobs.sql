-- Server-side sequence frame jobs: one row per job, one row per (direction, action) sheet.
-- Mirrored sheets (mirror_of) are never sent to the image model; they are flipped from their source sheet.
CREATE TABLE sequence_frame_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  anchor_id TEXT NOT NULL,
  perspective TEXT NOT NULL CHECK (perspective IN ('side', 'topdown')),
  facing TEXT NOT NULL CHECK (facing IN ('left', 'right')),
  appearance_hint TEXT NOT NULL DEFAULT '',
  reference_material_id TEXT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'failed')),
  error TEXT NULL,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ NULL,
  UNIQUE (project_id, idempotency_key)
);
CREATE INDEX sequence_frame_jobs_asset_idx ON sequence_frame_jobs(project_id, asset_id, created_at DESC);
CREATE UNIQUE INDEX sequence_frame_jobs_one_active_idx ON sequence_frame_jobs(project_id, asset_id) WHERE state IN ('queued', 'running');

CREATE TABLE sequence_frame_sheets (
  job_id TEXT NOT NULL REFERENCES sequence_frame_jobs(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left')),
  action TEXT NOT NULL CHECK (action IN ('idle', 'move', 'action')),
  position INTEGER NOT NULL,
  frame_count INTEGER NOT NULL CHECK (frame_count BETWEEN 1 AND 8),
  grid_columns INTEGER NOT NULL CHECK (grid_columns >= 1),
  grid_rows INTEGER NOT NULL CHECK (grid_rows >= 1),
  image_size TEXT NOT NULL,
  mirror_of TEXT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'succeeded', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  frame_refs JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(frame_refs) = 'array'),
  error TEXT NULL,
  lease_owner TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  fencing_token BIGINT NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, direction, action)
);
CREATE INDEX sequence_frame_sheets_claim_idx ON sequence_frame_sheets(state, lease_expires_at) WHERE mirror_of IS NULL AND state IN ('pending', 'running');
