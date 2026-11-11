CREATE TABLE server_agent_model_operations (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  task_id text NOT NULL,
  operation_key text NOT NULL,
  payload_hash text NOT NULL,
  invocation_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending','completed','failed','outcome_unknown')),
  result_snapshot jsonb,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id,operation_key),
  FOREIGN KEY (project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE,
  FOREIGN KEY (project_id,invocation_id) REFERENCES agent_invocations(project_id,id) ON DELETE RESTRICT
);
CREATE INDEX server_agent_model_operations_task_idx ON server_agent_model_operations(project_id,task_id,created_at);
