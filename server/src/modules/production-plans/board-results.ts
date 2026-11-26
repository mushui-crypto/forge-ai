import type {PoolClient} from 'pg'
import type {CanvasPlan,ProductionTask,TaskResultState} from '../../../../src/production/domain.ts'
import {readOutputContent} from '../workflow-runtime/output-reader.ts'

export const requirements=(t:ProductionTask)=>JSON.stringify([t.instructions,t.expectedOutput??'',t.completionCriteria??'',t.workflowRef,t.dependsOn])
export async function resultStates(db:PoolClient,project:string,actor:string,p:CanvasPlan){
  const states:Record<string,TaskResultState>={}
  if(!p.head_revision)return states
  const args=[project,p.id,p.head_revision]
  // A selection can only be written to the current head. Older heads are immutable once superseded.
  const {rows}=await db.query(`WITH latest AS (
    SELECT DISTINCT ON(task_id) * FROM production_task_selection_revisions WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3
    ORDER BY task_id,plan_revision DESC,revision DESC
  ) SELECT r.task_id,r.plan_revision,r.revision,i.output_id,i.execution_id,i.material_id,v.snapshot
    FROM latest r JOIN production_plan_revisions v ON v.project_id=r.project_id AND v.plan_id=r.plan_id AND v.revision=r.plan_revision
    LEFT JOIN production_task_selection_items i ON (i.project_id,i.plan_id,i.plan_revision,i.task_id,i.revision)=(r.project_id,r.plan_id,r.plan_revision,r.task_id,r.revision) AND i.role='primary'`,args)
  const {rows:completed}=await db.query(`SELECT task_id FROM production_manual_task_completions WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3
    UNION SELECT l.task_id FROM production_task_executions l JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id WHERE l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND e.status='succeeded' AND j.state='completed'`,args)
  const head=(await db.query('SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',args)).rows[0]?.snapshot
  for(const t of p.draft.tasks){
    const row=rows.find(r=>r.task_id===t.id),ref=row?.snapshot.tasks.find((item:ProductionTask)=>item.id===t.id)
    const current=head?.tasks.find((item:ProductionTask)=>item.id===t.id)
    const done=completed.some(c=>c.task_id===t.id)
    const pins=p.draft.board.pins?.filter(pin=>pin.taskId===t.id)??[]
    const pin=pins.find(item=>item.primary)
    const review=Boolean(pin&&pin.requirements!==requirements(t)||row?.output_id&&ref&&requirements(ref)!==requirements(t)||done&&current&&requirements(current)!==requirements(t))
    const state:TaskResultState={status:review?'待复核':done?'已完成':'待制作',published:Boolean(current),matchesHead:!!current&&requirements(current)===requirements(t)}
    if(row?.output_id){
      state.primary={planRevision:row.plan_revision,selectionRevision:row.revision,outputId:row.output_id,materialId:row.material_id,label:'主要成果'}
      if(!row.material_id){
        try{const preview=await readOutputContent(db,project,row.execution_id,row.output_id,actor,undefined,true)
          state.primary.label=typeof preview.value==='string'?preview.value.slice(0,220):JSON.stringify(preview.value)?.slice(0,220)??'主要成果'
        }catch(e){if(![404,409,422].includes(Number((e as {status?:number}).status)))throw e;state.primary.label='成果不可用'}
      }
    }
    states[t.id]=state
  }
  return states
}
