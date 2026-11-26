import type {PoolClient} from 'pg'
import type {CanvasPlan,ProductionTask,TaskResultState} from '../../../../src/production/domain.ts'
import {taskAttempts} from './agent-task.ts'
import {missingTaskCapability} from '../../../../src/production/domain.ts'
import {unresolved} from './executions.ts'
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
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id WHERE l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND e.status='succeeded' AND j.state='completed' AND NOT ${unresolved}`,args)
  const {rows:jobs}=await db.query(`SELECT DISTINCT ON(l.task_id) l.task_id,j.state,${unresolved} AS unresolved FROM production_task_executions l
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    WHERE l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 ORDER BY l.task_id,l.created_at DESC,l.execution_id DESC`,args)
  const {rows:origins}=await db.query<{task_id:string;versions:number[]}>(`SELECT task_id,array_agg(DISTINCT plan_revision ORDER BY plan_revision DESC) AS versions
    FROM (SELECT task_id,plan_revision FROM production_task_selection_revisions WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3
      UNION SELECT task_id,plan_revision FROM production_task_executions WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3) origins GROUP BY task_id`,args)
  const head=(await db.query('SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',args)).rows[0]?.snapshot
  const attempts=await taskAttempts(db,project,p.id)
  for(const t of p.draft.tasks){
    const row=rows.find(r=>r.task_id===t.id),ref=row?.snapshot.tasks.find((item:ProductionTask)=>item.id===t.id)
    const current=head?.tasks.find((item:ProductionTask)=>item.id===t.id)
    const done=completed.some(c=>c.task_id===t.id)
    const pins=p.draft.board.pins?.filter(pin=>pin.taskId===t.id)??[]
    const pin=pins.find(item=>item.primary)
    const lastSelection=p.draft.board.assetSelections?.filter(s=>s.taskId===t.id&&s.versionId===pin?.versionId).at(-1)
    const review=Boolean(pin&&(lastSelection?.requirements??pin.requirements)!==requirements(t)||row?.output_id&&ref&&requirements(ref)!==requirements(t)||done&&current&&requirements(current)!==requirements(t))
    const job=jobs.find(j=>j.task_id===t.id)
    const labels:Record<string,string>={running:'制作中',queued:'排队中',waiting_approval:'待确认',failed:'执行失败',cancelled:'已取消'}
    const state:TaskResultState={historyRevisions:origins.find(r=>r.task_id===t.id)?.versions??[],status:review?'待复核':job?.unresolved?'待核对':labels[job?.state]??(done?'已完成':'待制作'),published:Boolean(current),matchesHead:!!current&&JSON.stringify(current)===JSON.stringify(t)}
    if(row?.output_id){
      state.primary={planRevision:row.plan_revision,selectionRevision:row.revision,outputId:row.output_id,materialId:row.material_id,label:'主要成果'}
      if(!row.material_id){
        try{const preview=await readOutputContent(db,project,row.execution_id,row.output_id,actor,undefined,true)
          state.primary.label=typeof preview.value==='string'?preview.value.slice(0,220):JSON.stringify(preview.value)?.slice(0,220)??'主要成果'
        }catch(e){if(![404,409,422].includes(Number((e as {status?:number}).status)))throw e;state.primary.label='成果不可用'}
      }
    }
    const history=attempts.filter(a=>a.taskId===t.id)
    const latest=history.find(a=>a.revision===p.head_revision)
    if(history.length)state.attempts=history
    const approved=p.draft.board.approvedOutputs?.filter(a=>a.taskId===t.id).at(-1)
    if(approved&&(!state.matchesHead||approved.revision!==p.head_revision))state.status='待复核'
    const missing=missingTaskCapability(t)
    if(!done&&state.status!=='待复核'&&!t.workflowRef){
      if(missing){state.status='能力缺失';state.blocked='缺少执行能力：'+missing}
      else if(t.dependsOn.some(id=>!completed.some(c=>c.task_id===id))){state.status='等待依赖';state.blocked='等待前置任务确认。'}
      else if(latest)state.status=['queued','running','paused'].includes(latest.state)?'制作中':latest.state==='completed'&&latest.outputs.length?'待确认':latest.state==='outcome_unknown'?'待复核':'制作失败'
    }
    states[t.id]=state
  }
  return states
}
