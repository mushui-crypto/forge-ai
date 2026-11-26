-- One append-only review history for Agent, Skill, image, and Workflow outputs.
ALTER TABLE production_task_outputs
  ADD CONSTRAINT production_task_outputs_task_scope_unique UNIQUE (project_id,plan_id,plan_revision,task_id,id);

CREATE TABLE production_task_review_revisions (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  previous_revision integer,
  actor_id text NOT NULL REFERENCES identity_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  decision text NOT NULL CHECK (decision IN ('approve','reject','clear')),
  subject_output_id text,
  reason text NOT NULL CHECK (char_length(reason)<=1000),
  provenance text NOT NULL DEFAULT 'user' CHECK (provenance IN ('user','legacy_selection')),
  PRIMARY KEY (project_id,plan_id,plan_revision,task_id,revision),
  FOREIGN KEY (project_id,plan_id,plan_revision)
    REFERENCES production_plan_revisions(project_id,plan_id,revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id,plan_id,plan_revision,task_id,previous_revision)
    REFERENCES production_task_review_revisions(project_id,plan_id,plan_revision,task_id,revision),
  FOREIGN KEY (project_id,plan_id,plan_revision,task_id,subject_output_id)
    REFERENCES production_task_outputs(project_id,plan_id,plan_revision,task_id,id) ON DELETE RESTRICT,
  CHECK ((revision=1 AND previous_revision IS NULL) OR (revision>1 AND previous_revision=revision-1)),
  CHECK ((decision IN ('approve','reject'))=(subject_output_id IS NOT NULL))
);

CREATE TABLE production_task_review_items (
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  revision integer NOT NULL,
  output_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('primary','alternative')),
  PRIMARY KEY (project_id,plan_id,plan_revision,task_id,revision,output_id),
  FOREIGN KEY (project_id,plan_id,plan_revision,task_id,revision)
    REFERENCES production_task_review_revisions(project_id,plan_id,plan_revision,task_id,revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id,plan_id,plan_revision,task_id,output_id)
    REFERENCES production_task_outputs(project_id,plan_id,plan_revision,task_id,id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX production_task_review_single_primary
  ON production_task_review_items(project_id,plan_id,plan_revision,task_id,revision) WHERE role='primary';
CREATE INDEX production_task_review_history
  ON production_task_review_revisions(project_id,plan_id,plan_revision,task_id,revision DESC);

CREATE FUNCTION reject_production_task_review_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Production Task review history is append-only'; END;
$$;
CREATE TRIGGER production_task_review_revisions_append_only
  BEFORE UPDATE ON production_task_review_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_production_task_review_update();
CREATE TRIGGER production_task_review_items_append_only
  BEFORE UPDATE ON production_task_review_items
  FOR EACH ROW EXECUTE FUNCTION reject_production_task_review_update();

-- Preserve the exact Workflow selection history as review history without rewriting its source rows.
INSERT INTO production_task_review_revisions
  (project_id,plan_id,plan_revision,task_id,revision,previous_revision,actor_id,created_at,decision,subject_output_id,reason,provenance)
SELECT r.project_id,r.plan_id,r.plan_revision,r.task_id,r.revision,r.previous_revision,r.actor_id,r.created_at,
  CASE WHEN primary_choice.output_id IS NULL THEN 'clear' ELSE 'approve' END,
  primary_choice.output_id,r.reason,'legacy_selection'
FROM production_task_selection_revisions r
LEFT JOIN production_task_selection_items primary_choice
  ON primary_choice.project_id=r.project_id AND primary_choice.plan_id=r.plan_id
    AND primary_choice.plan_revision=r.plan_revision AND primary_choice.task_id=r.task_id
    AND primary_choice.revision=r.revision AND primary_choice.role='primary'
ON CONFLICT (project_id,plan_id,plan_revision,task_id,revision) DO NOTHING;

INSERT INTO production_task_review_items
  (project_id,plan_id,plan_revision,task_id,revision,output_id,role)
SELECT i.project_id,i.plan_id,i.plan_revision,i.task_id,i.revision,i.output_id,i.role
FROM production_task_selection_items i
JOIN production_task_outputs o ON o.project_id=i.project_id AND o.id=i.output_id
ON CONFLICT DO NOTHING;
