CREATE TABLE production_batches (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  actor_id text NOT NULL REFERENCES identity_users(id),
  session_id text REFERENCES identity_sessions(id) ON DELETE SET NULL,
  command_state text NOT NULL CHECK (command_state IN ('ready','active','paused','cancelled')),
  concurrency integer NOT NULL CHECK (concurrency BETWEEN 1 AND 2),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, plan_id, plan_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) ON DELETE CASCADE
);

CREATE INDEX production_batches_history ON production_batches(project_id,plan_id,plan_revision,created_at DESC,id);
CREATE INDEX production_batches_active ON production_batches(created_at,id) WHERE command_state='active';

CREATE TABLE production_batch_items (
  project_id text NOT NULL,
  batch_id text NOT NULL,
  task_id text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal>=0),
  configuration jsonb NOT NULL,
  execution_id text,
  rejection_code text,
  PRIMARY KEY (project_id,batch_id,task_id),
  UNIQUE (project_id,execution_id),
  FOREIGN KEY (project_id,batch_id) REFERENCES production_batches(project_id,id) ON DELETE CASCADE,
  FOREIGN KEY (project_id,execution_id) REFERENCES production_task_executions(project_id,execution_id)
);

CREATE TABLE production_batch_commands (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id text NOT NULL,
  batch_id text NOT NULL,
  actor_id text NOT NULL REFERENCES identity_users(id),
  action text NOT NULL CHECK (action IN ('prepare','start','pause','resume','cancel')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id,batch_id) REFERENCES production_batches(project_id,id) ON DELETE CASCADE
);
CREATE INDEX production_batch_commands_history ON production_batch_commands(project_id,batch_id,id DESC);
