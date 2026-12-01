CREATE TABLE agent_handoff_outbox (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  task_id text NOT NULL,
  parent_run_id text NOT NULL,
  task_run_id text NOT NULL,
  handoff_id text NOT NULL,
  dispatch_key text NOT NULL,
  payload jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('pending','dispatched','failed')) DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  UNIQUE (project_id, dispatch_key),
  UNIQUE (project_id, handoff_id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, task_run_id) REFERENCES task_runs(project_id, id) ON DELETE CASCADE
);
CREATE INDEX agent_handoff_outbox_parent_idx ON agent_handoff_outbox(project_id, parent_run_id);
