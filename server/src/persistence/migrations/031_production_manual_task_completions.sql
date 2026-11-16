CREATE TABLE production_manual_task_completions (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  actor_id text NOT NULL REFERENCES identity_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, plan_id, plan_revision, task_id),
  FOREIGN KEY (project_id, plan_id, plan_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) ON DELETE CASCADE
);
