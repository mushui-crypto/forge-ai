CREATE TABLE production_plans (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id text NOT NULL,
  creator_user_id text NOT NULL REFERENCES identity_users(id),
  title text NOT NULL,
  draft_version integer NOT NULL DEFAULT 1 CHECK (draft_version > 0),
  brief_revision integer,
  head_revision integer,
  draft jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, id)
);

CREATE INDEX production_plans_project_list ON production_plans(project_id, updated_at DESC, id);

CREATE TABLE production_brief_revisions (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, plan_id, revision),
  FOREIGN KEY (project_id, plan_id) REFERENCES production_plans(project_id, id) ON DELETE CASCADE
);

CREATE TABLE production_plan_proposals (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  id text NOT NULL,
  brief_revision integer NOT NULL,
  base_revision integer,
  snapshot jsonb NOT NULL,
  decision text CHECK (decision IN ('applied', 'rejected')),
  decided_by text REFERENCES identity_users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, plan_id, id),
  FOREIGN KEY (project_id, plan_id, brief_revision)
    REFERENCES production_brief_revisions(project_id, plan_id, revision) ON DELETE CASCADE,
  CHECK ((decision IS NULL AND decided_by IS NULL AND decided_at IS NULL)
      OR (decision IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL))
);

CREATE TABLE production_plan_revisions (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  parent_revision integer,
  brief_revision integer NOT NULL,
  proposal_id text,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, plan_id, revision),
  FOREIGN KEY (project_id, plan_id, brief_revision)
    REFERENCES production_brief_revisions(project_id, plan_id, revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id, plan_id, proposal_id)
    REFERENCES production_plan_proposals(project_id, plan_id, id) DEFERRABLE,
  FOREIGN KEY (project_id, plan_id, parent_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) DEFERRABLE
);

ALTER TABLE production_plans
  ADD FOREIGN KEY (project_id, id, brief_revision)
    REFERENCES production_brief_revisions(project_id, plan_id, revision) DEFERRABLE,
  ADD FOREIGN KEY (project_id, id, head_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) DEFERRABLE;

ALTER TABLE production_plan_proposals
  ADD FOREIGN KEY (project_id, plan_id, base_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) DEFERRABLE;
