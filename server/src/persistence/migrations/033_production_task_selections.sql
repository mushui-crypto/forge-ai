CREATE TABLE production_task_selection_revisions (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  previous_revision integer,
  actor_id text NOT NULL REFERENCES identity_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  operation text NOT NULL CHECK (operation IN ('select','replace','clear')),
  reason text NOT NULL CHECK (char_length(reason) <= 1000),
  PRIMARY KEY (project_id, plan_id, plan_revision, task_id, revision),
  FOREIGN KEY (project_id, plan_id, plan_revision)
    REFERENCES production_plan_revisions(project_id, plan_id, revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id, plan_id, plan_revision, task_id, previous_revision)
    REFERENCES production_task_selection_revisions(project_id, plan_id, plan_revision, task_id, revision),
  CHECK ((revision=1 AND previous_revision IS NULL) OR (revision>1 AND previous_revision IS NOT NULL AND previous_revision=revision-1))
);

CREATE TABLE production_task_selection_items (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  revision integer NOT NULL,
  execution_id text NOT NULL,
  output_id text NOT NULL,
  material_id text,
  role text NOT NULL CHECK (role IN ('primary','alternative')),
  PRIMARY KEY (project_id, plan_id, plan_revision, task_id, revision, output_id),
  FOREIGN KEY (project_id, plan_id, plan_revision, task_id, revision)
    REFERENCES production_task_selection_revisions(project_id, plan_id, plan_revision, task_id, revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id, execution_id) REFERENCES production_task_executions(project_id, execution_id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, execution_id, output_id)
    REFERENCES workflow_output_slots(project_id, execution_id, output_id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, material_id) REFERENCES material_metadata(project_id, material_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX production_task_single_primary
  ON production_task_selection_items(project_id,plan_id,plan_revision,task_id,revision) WHERE role='primary';

CREATE INDEX production_task_selection_output_reference
  ON production_task_selection_items(project_id,execution_id,output_id);
