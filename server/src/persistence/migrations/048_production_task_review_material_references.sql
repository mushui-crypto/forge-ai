-- Preserve every approved media result as immutable project history.
INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload)
SELECT 'production-task-review-'||md5(concat_ws(':',i.project_id,i.plan_id,i.plan_revision,i.task_id,i.revision,i.output_id)),
  i.project_id,o.material_id,'production_task_result_selection',i.plan_id,
  jsonb_build_object('planId',i.plan_id,'planRevision',i.plan_revision,'taskId',i.task_id,
    'selectionRevision',i.revision,'outputId',i.output_id,'role',i.role)
FROM production_task_review_revisions r
JOIN production_task_review_items i USING(project_id,plan_id,plan_revision,task_id,revision)
JOIN production_task_outputs o ON o.project_id=i.project_id AND o.plan_id=i.plan_id
  AND o.plan_revision=i.plan_revision AND o.task_id=i.task_id AND o.id=i.output_id
WHERE r.decision='approve' AND o.material_id IS NOT NULL
ON CONFLICT(id) DO NOTHING;
