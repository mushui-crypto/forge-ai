import type {DbExecutor} from '../../persistence/postgres.ts'

export type CurrentTaskReview={task_id:string;plan_revision:number;revision:number;decision:'approve'|'clear';output_id:string|null;
  task_run_id:string|null;source_kind:string|null;material_id:string|null;title:string|null;preview:string|null;compatible:boolean}

/** Latest non-rejection decision whose frozen task contract still matches the selected Plan head. */
export async function currentTaskReviews(db:DbExecutor,projectId:string,planId:string,planRevision:number,taskIds:string[]){
  if(!taskIds.length)return [] as CurrentTaskReview[]
  const {rows}=await db.query<CurrentTaskReview>(`WITH current_head AS (
      SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3
    ), decisions AS (
      SELECT r.*,
        (SELECT task - ARRAY['groupId','phase'] FROM jsonb_array_elements(old.snapshot->'tasks') AS t(task) WHERE task->>'id'=r.task_id)
          IS NOT DISTINCT FROM (SELECT task - ARRAY['groupId','phase'] FROM jsonb_array_elements(head.snapshot->'tasks') AS t(task) WHERE task->>'id'=r.task_id) compatible,
        row_number() OVER (PARTITION BY r.task_id ORDER BY r.plan_revision DESC,r.revision DESC) rank
      FROM production_task_review_revisions r CROSS JOIN current_head head
      JOIN production_plan_revisions old ON old.project_id=r.project_id AND old.plan_id=r.plan_id AND old.revision=r.plan_revision
      WHERE r.project_id=$1 AND r.plan_id=$2 AND r.plan_revision<=$3 AND r.task_id=ANY($4::text[])
        AND r.decision IN ('approve','clear')
    )
    SELECT r.task_id,r.plan_revision,r.revision,r.decision,r.compatible,i.output_id,o.task_run_id,o.source_kind,o.material_id,o.title,o.preview
    FROM decisions r LEFT JOIN production_task_review_items i
      ON i.project_id=r.project_id AND i.plan_id=r.plan_id AND i.plan_revision=r.plan_revision
        AND i.task_id=r.task_id AND i.revision=r.revision AND i.role='primary'
    LEFT JOIN production_task_outputs o ON o.project_id=i.project_id AND o.plan_id=i.plan_id
      AND o.plan_revision=i.plan_revision AND o.task_id=i.task_id AND o.id=i.output_id
    WHERE r.rank=1 ORDER BY array_position($4::text[],r.task_id)`,[projectId,planId,planRevision,taskIds])
  return rows
}
