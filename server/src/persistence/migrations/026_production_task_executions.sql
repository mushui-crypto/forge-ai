CREATE TABLE production_task_executions (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  execution_id text NOT NULL,
  task_run_id text NOT NULL,
  workflow_definition_id text NOT NULL,
  workflow_revision integer NOT NULL,
  actor_id text NOT NULL REFERENCES identity_users(id),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (project_id, execution_id),
  UNIQUE (project_id, task_run_id),
  FOREIGN KEY (project_id, plan_id, plan_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id, execution_id)
    REFERENCES workflow_executions(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, task_run_id)
    REFERENCES task_runs(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, workflow_definition_id, workflow_revision)
    REFERENCES workflow_definition_revisions(project_id, definition_id, revision)
);

CREATE INDEX production_task_execution_history
  ON production_task_executions(project_id, plan_id, task_id, created_at DESC, execution_id DESC);
