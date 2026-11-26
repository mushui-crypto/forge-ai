-- A single immutable, project-scoped reference shape for Agent and Workflow outputs.
ALTER TABLE workflow_output_slots
  ADD CONSTRAINT workflow_output_slots_project_execution_output_unique UNIQUE (project_id,execution_id,output_id);

CREATE TABLE production_task_outputs (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  task_id text NOT NULL,
  task_run_id text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('artifact','canvas_text','canvas_image','asset_version','workflow_output')),
  source_id text NOT NULL,
  conversation_id text,
  agent_message_id text,
  canvas_object_id text,
  asset_version_id text,
  workflow_execution_id text,
  workflow_output_id text,
  material_id text,
  title text,
  preview text,
  created_at timestamptz NOT NULL,
  UNIQUE (project_id,id),
  UNIQUE (project_id,task_run_id,source_kind,source_id),
  FOREIGN KEY (project_id,plan_id,plan_revision)
    REFERENCES production_plan_revisions(project_id,plan_id,revision) ON DELETE CASCADE,
  FOREIGN KEY (project_id,task_run_id) REFERENCES production_task_executions(project_id,task_run_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id,conversation_id,agent_message_id)
    REFERENCES agent_messages(project_id,conversation_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id,canvas_object_id) REFERENCES canvas_objects(project_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id,asset_version_id) REFERENCES asset_versions(project_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id,workflow_execution_id,workflow_output_id)
    REFERENCES workflow_output_slots(project_id,execution_id,output_id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id,material_id) REFERENCES material_metadata(project_id,material_id) ON DELETE RESTRICT,
  CHECK (
    (source_kind='artifact' AND conversation_id IS NOT NULL AND agent_message_id=source_id AND canvas_object_id IS NULL AND asset_version_id IS NULL AND workflow_execution_id IS NULL AND workflow_output_id IS NULL)
    OR (source_kind IN ('canvas_text','canvas_image') AND canvas_object_id=source_id AND conversation_id IS NULL AND agent_message_id IS NULL AND asset_version_id IS NULL AND workflow_execution_id IS NULL AND workflow_output_id IS NULL)
    OR (source_kind='asset_version' AND asset_version_id=source_id AND conversation_id IS NULL AND agent_message_id IS NULL AND canvas_object_id IS NULL AND workflow_execution_id IS NULL AND workflow_output_id IS NULL)
    OR (source_kind='workflow_output' AND workflow_output_id=source_id AND workflow_execution_id IS NOT NULL AND conversation_id IS NULL AND agent_message_id IS NULL AND canvas_object_id IS NULL AND asset_version_id IS NULL)
  )
);

CREATE INDEX production_task_outputs_history
  ON production_task_outputs(project_id,plan_id,plan_revision,task_id,created_at DESC,id DESC);
CREATE INDEX production_task_outputs_run ON production_task_outputs(project_id,task_run_id,created_at,id);
CREATE FUNCTION reject_production_task_output_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Production Task output references are immutable'; END;
$$;
CREATE TRIGGER production_task_outputs_immutable
  BEFORE UPDATE ON production_task_outputs
  FOR EACH ROW EXECUTE FUNCTION reject_production_task_output_update();

-- Import all durable Workflow output slots and PP-04 Agent deliveries without rewriting their sources.
INSERT INTO production_task_outputs
  (id,project_id,plan_id,plan_revision,task_id,task_run_id,source_kind,source_id,
   workflow_execution_id,workflow_output_id,material_id,title,created_at)
SELECT s.output_id,s.project_id,l.plan_id,l.plan_revision,l.task_id,l.task_run_id,'workflow_output',s.output_id,
  s.execution_id,s.output_id,s.material_id,s.port_id,s.committed_at
FROM production_task_executions l JOIN workflow_output_slots s
  ON s.project_id=l.project_id AND s.execution_id=l.execution_id
WHERE l.run_kind='workflow'
ON CONFLICT (project_id,id) DO NOTHING;

INSERT INTO production_task_outputs
  (id,project_id,plan_id,plan_revision,task_id,task_run_id,source_kind,source_id,conversation_id,
   agent_message_id,title,preview,created_at)
SELECT m.id,l.project_id,l.plan_id,l.plan_revision,l.task_id,l.task_run_id,'artifact',m.id,
  r.conversation_id,m.id,m.artifact_metadata->>'title',left(m.content,220),m.created_at
FROM production_task_executions l
JOIN agent_conversation_runs r ON r.project_id=l.project_id AND r.task_run_id=l.task_run_id
JOIN agent_conversation_replies reply ON reply.task_run_id=l.task_run_id
JOIN agent_messages m ON m.project_id=l.project_id AND m.conversation_id=r.conversation_id AND m.id=reply.message_id
WHERE l.run_kind='agent' AND m.kind='reply' AND m.artifact_metadata IS NOT NULL
ON CONFLICT (project_id,id) DO NOTHING;

INSERT INTO production_task_outputs
  (id,project_id,plan_id,plan_revision,task_id,task_run_id,source_kind,source_id,canvas_object_id,
   material_id,title,preview,created_at)
SELECT o.id,l.project_id,l.plan_id,l.plan_revision,l.task_id,l.task_run_id,
  CASE o.payload->>'kind' WHEN 'text' THEN 'canvas_text' ELSE 'canvas_image' END,o.id,o.id,
  o.payload->'content'->'material'->>'id',o.payload->'content'->>'name',left(o.payload->'content'->>'text',220),
  i.completed_at
FROM production_task_executions l JOIN canvas_objects o
  ON o.project_id=l.project_id AND o.payload->'source'->>'taskRunId'=l.task_run_id
JOIN agent_invocations i ON i.project_id=l.project_id AND i.task_run_id=l.task_run_id AND i.kind='tool' AND i.status='succeeded'
  AND i.payload->'output'->>'documentId'=o.document_id AND (i.payload->'output'->>'id'=o.id OR (i.payload->'output'->'objectIds') ? o.id)
WHERE l.run_kind='agent' AND o.payload->>'kind' IN ('text','image')
ON CONFLICT (project_id,id) DO NOTHING;

INSERT INTO production_task_outputs
  (id,project_id,plan_id,plan_revision,task_id,task_run_id,source_kind,source_id,asset_version_id,
   material_id,title,created_at)
SELECT v.id,l.project_id,l.plan_id,l.plan_revision,l.task_id,l.task_run_id,'asset_version',v.id,v.id,
  v.material_ref->>'id',a.payload->>'name',i.completed_at
FROM production_task_executions l JOIN agent_invocations i
  ON i.project_id=l.project_id AND i.task_run_id=l.task_run_id AND i.kind='tool' AND i.status='succeeded'
  AND i.payload->'output'->>'kind' IN ('asset_version','asset_version_candidate')
JOIN asset_versions v ON v.project_id=l.project_id AND v.id=i.payload->'output'->>'versionId'
  AND v.asset_id=i.payload->'output'->>'assetId'
JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
WHERE l.run_kind='agent'
ON CONFLICT (project_id,id) DO NOTHING;
