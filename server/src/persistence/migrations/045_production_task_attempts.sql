-- Production Task Runs may be executed by the Agent Runner or the bound Workflow Runtime.
-- Keep the established table and its Workflow references; make task_run_id the common anchor.
ALTER TABLE production_batch_items
  DROP CONSTRAINT production_batch_items_project_id_execution_id_fkey;
ALTER TABLE production_task_selection_items
  DROP CONSTRAINT production_task_selection_items_project_id_execution_id_fkey;

ALTER TABLE production_task_executions
  DROP CONSTRAINT production_task_executions_project_id_task_run_id_key,
  DROP CONSTRAINT production_task_executions_pkey;

ALTER TABLE production_task_executions
  ADD COLUMN run_kind text NOT NULL DEFAULT 'workflow',
  ALTER COLUMN execution_id DROP NOT NULL,
  ALTER COLUMN workflow_definition_id DROP NOT NULL,
  ALTER COLUMN workflow_revision DROP NOT NULL;

ALTER TABLE production_task_executions
  ADD CONSTRAINT production_task_executions_pkey PRIMARY KEY (project_id, task_run_id),
  ADD CONSTRAINT production_task_executions_execution_unique UNIQUE (project_id, execution_id),
  ADD CONSTRAINT production_task_executions_run_kind_check CHECK (
    (run_kind='workflow' AND execution_id IS NOT NULL AND workflow_definition_id IS NOT NULL AND workflow_revision IS NOT NULL)
    OR (run_kind='agent' AND execution_id IS NULL AND workflow_definition_id IS NULL AND workflow_revision IS NULL)
  );

ALTER TABLE production_batch_items
  ADD COLUMN task_run_id text,
  ADD CONSTRAINT production_batch_items_task_run_unique UNIQUE (project_id, task_run_id),
  ADD CONSTRAINT production_batch_items_task_run_fkey
    FOREIGN KEY (project_id, task_run_id) REFERENCES production_task_executions(project_id, task_run_id);

ALTER TABLE production_batch_items
  ADD CONSTRAINT production_batch_items_execution_fkey
    FOREIGN KEY (project_id, execution_id) REFERENCES production_task_executions(project_id, execution_id);
ALTER TABLE production_task_selection_items
  ADD CONSTRAINT production_task_selection_items_execution_fkey
    FOREIGN KEY (project_id, execution_id) REFERENCES production_task_executions(project_id, execution_id) ON DELETE RESTRICT;

DROP INDEX production_task_execution_history;
CREATE INDEX production_task_execution_history
  ON production_task_executions(project_id, plan_id, plan_revision, task_id, created_at DESC, task_run_id DESC);

CREATE INDEX production_task_execution_workflow
  ON production_task_executions(project_id, execution_id) WHERE run_kind='workflow';

-- Backfill PP-04 Agent task runs that were previously discoverable only from run JSON.
INSERT INTO production_task_executions
  (project_id,plan_id,plan_revision,task_id,execution_id,task_run_id,workflow_definition_id,
   workflow_revision,actor_id,created_at,run_kind)
SELECT detail.project_id, contract->>'planId', (contract->>'revision')::integer, contract->>'taskId',
  NULL, detail.task_run_id, NULL, NULL, job.actor_id, run.created_at, 'agent'
FROM agent_run_details detail
CROSS JOIN LATERAL (SELECT detail.payload->'director'->'productionTask' AS contract) parsed
JOIN task_runs run ON run.project_id=detail.project_id AND run.id=detail.task_run_id
JOIN server_agent_jobs job ON job.project_id=detail.project_id AND job.task_run_id=detail.task_run_id
WHERE contract ? 'planId' AND contract ? 'taskId' AND contract ? 'revision'
ON CONFLICT (project_id,task_run_id) DO NOTHING;
