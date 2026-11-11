CREATE TABLE project_memberships (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner','admin','editor','viewer')),
  status text NOT NULL CHECK (status IN ('active','left','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id)
);
CREATE UNIQUE INDEX project_memberships_one_active_user_idx ON project_memberships(project_id,user_id) WHERE status='active';
CREATE UNIQUE INDEX project_memberships_one_owner_idx ON project_memberships(project_id) WHERE role='owner' AND status='active';
CREATE INDEX project_memberships_user_active_idx ON project_memberships(user_id,project_id) WHERE status='active';

CREATE TABLE project_invitations (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  invited_email_normalized text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','editor','viewer')),
  token_hash char(64) NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('pending','accepted','declined','revoked','expired')),
  invited_by text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  accepted_by text REFERENCES identity_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  responded_at timestamptz,
  CHECK (expires_at > created_at),
  UNIQUE (project_id,id)
);
CREATE UNIQUE INDEX project_invitations_one_pending_email_idx ON project_invitations(project_id,invited_email_normalized) WHERE status='pending';
CREATE INDEX project_invitations_project_idx ON project_invitations(project_id,created_at DESC);

CREATE TABLE project_ownership_transfers (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_user_id text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  to_user_id text NOT NULL REFERENCES identity_users(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,id),
  CHECK(from_user_id <> to_user_id)
);
CREATE INDEX project_ownership_transfers_history_idx ON project_ownership_transfers(project_id,occurred_at DESC);
