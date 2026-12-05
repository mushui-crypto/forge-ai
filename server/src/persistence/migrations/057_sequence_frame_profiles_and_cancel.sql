-- Sequence frames round 2: project-wide play perspective, per-character symmetry, user cancellation.
-- Additive only: existing jobs keep mirroring (mirrored=true) and their states stay valid.

-- One perspective per project, decided once by the vision model (source='model') or by the user (source='manual').
CREATE TABLE sequence_project_viewpoints (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  perspective TEXT NOT NULL CHECK (perspective IN ('side', 'topdown')),
  source TEXT NOT NULL CHECK (source IN ('model', 'manual')),
  reason TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What the vision model saw in one character image; re-read when the character image changes.
CREATE TABLE sequence_asset_profiles (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  material_id TEXT NOT NULL,
  facing TEXT NOT NULL CHECK (facing IN ('left', 'right')),
  is_symmetric BOOLEAN NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, asset_id)
);

-- false: the character is not left-right symmetric, so left-facing directions are drawn instead of mirrored.
ALTER TABLE sequence_frame_jobs ADD COLUMN mirrored BOOLEAN NOT NULL DEFAULT TRUE;
-- Output frame size in px. Earlier jobs saved 128px frames; new jobs keep the drawn resolution (512px).
ALTER TABLE sequence_frame_jobs ADD COLUMN frame_size INTEGER NOT NULL DEFAULT 128 CHECK (frame_size BETWEEN 16 AND 2048);

ALTER TABLE sequence_frame_jobs DROP CONSTRAINT sequence_frame_jobs_state_check;
ALTER TABLE sequence_frame_jobs ADD CONSTRAINT sequence_frame_jobs_state_check CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'cancelled'));
ALTER TABLE sequence_frame_sheets DROP CONSTRAINT sequence_frame_sheets_state_check;
ALTER TABLE sequence_frame_sheets ADD CONSTRAINT sequence_frame_sheets_state_check CHECK (state IN ('pending', 'running', 'succeeded', 'failed', 'skipped', 'cancelled'));
CREATE INDEX sequence_frame_jobs_view_idx ON sequence_frame_jobs(project_id, asset_id, perspective, created_at DESC);
