import type {PoolClient} from 'pg'
import type {CanvasPlan,ProductionTask,TaskResultState} from '../../../../src/production/domain.ts'
import {taskAttempts} from './agent-task.ts'
import {missingTaskCapability} from '../../../../src/production/domain.ts'
import {unresolved} from './executions.ts'
import {currentTaskReviews} from './task-review-state.ts'

export const requirements=(t:ProductionTask)=>JSON.stringify([t.instructions,t.expectedOutput??'',t.completionCriteria??'',t.workflowRef,t.dependsOn,t.reviewRequired??false])
export async function resultStates(db:PoolClient,project:string,_actor:string,p:CanvasPlan){
  const states:Record<string,TaskResultState>={}
  if(!p.head_revision)return states
  const args=[project,p.id,p.head_revision],taskIds=p.draft.tasks.map(task=>task.id)
  const reviews=await currentTaskReviews(db,project,p.id,p.head_revision,taskIds)
  // Optimistic writes follow the latest decision in this revision, including a rejected candidate.
  const {rows:reviewHeads}=await db.query<{task_id:string;revision:number}>(`SELECT task_id,max(revision) revision
    FROM production_task_review_revisions WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 GROUP BY task_id`,args)
  const reviewVersions=new Map(reviewHeads.map(row=>[row.task_id,row.revision]))
  const {rows:completedRows}=await db.query<{task_id:string}>(`SELECT task_id FROM production_manual_task_completions WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3
    UNION SELECT l.task_id FROM production_task_executions l JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    JOIN production_plan_revisions v ON v.project_id=l.project_id AND v.plan_id=l.plan_id AND v.revision=l.plan_revision
    WHERE l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND e.status='succeeded' AND j.state='completed' AND NOT ${unresolved}
      AND coalesce((SELECT (t->>'reviewRequired')::boolean FROM jsonb_array_elements(v.snapshot->'tasks') t WHERE t->>'id'=l.task_id),false)=false`,args)
  const completed=new Set([...completedRows.map(row=>row.task_id),...reviews.filter(row=>row.compatible&&row.decision==='approve'&&row.output_id).map(row=>row.task_id)])
  for(const review of reviews)if(review.compatible&&review.decision==='clear')completed.delete(review.task_id)
  const {rows:jobs}=await db.query<{task_id:string;state:string;unresolved:boolean;outputCount:number}>(`SELECT DISTINCT ON(task_id) task_id,state,unresolved,output_count "outputCount" FROM (
    SELECT l.task_id,j.state,(j.state='outcome_unknown' OR EXISTS(SELECT 1 FROM agent_invocations i WHERE i.project_id=l.project_id
      AND i.task_run_id=l.task_run_id AND i.status IN ('pending','outcome_unknown'))) unresolved,
      (SELECT count(*)::int FROM production_task_outputs o WHERE o.project_id=l.project_id AND o.task_run_id=l.task_run_id) output_count,l.created_at,l.task_run_id
    FROM production_task_executions l JOIN server_agent_jobs j ON j.project_id=l.project_id AND j.task_run_id=l.task_run_id
    WHERE l.run_kind='agent' AND l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3
    UNION ALL
    SELECT l.task_id,j.state,${unresolved} unresolved,
      (SELECT count(*)::int FROM production_task_outputs o WHERE o.project_id=l.project_id AND o.task_run_id=l.task_run_id) output_count,l.created_at,l.task_run_id
    FROM production_task_executions l JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    WHERE l.run_kind='workflow' AND l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3
  ) all_jobs ORDER BY task_id,created_at DESC,task_run_id DESC`,args)
  const {rows:pendingReviews}=await db.query<{task_id:string;count:number}>(`SELECT o.task_id,count(DISTINCT o.id)::int count
    FROM production_task_outputs o JOIN production_task_executions l ON l.project_id=o.project_id AND l.task_run_id=o.task_run_id
    LEFT JOIN server_agent_jobs aj ON l.run_kind='agent' AND aj.project_id=l.project_id AND aj.task_run_id=l.task_run_id
    LEFT JOIN workflow_executions we ON l.run_kind='workflow' AND we.project_id=l.project_id AND we.id=l.execution_id
    LEFT JOIN server_workflow_jobs wj ON l.run_kind='workflow' AND wj.project_id=l.project_id AND wj.execution_id=l.execution_id
    WHERE o.project_id=$1 AND o.plan_id=$2 AND o.plan_revision=$3
      AND ((l.run_kind='agent' AND aj.state='completed') OR (l.run_kind='workflow' AND we.status='succeeded' AND wj.state='completed'))
      AND NOT EXISTS(SELECT 1 FROM production_task_review_revisions r WHERE r.project_id=o.project_id AND r.plan_id=o.plan_id
        AND r.plan_revision=o.plan_revision AND r.task_id=o.task_id AND r.subject_output_id=o.id
        UNION ALL SELECT 1 FROM production_task_review_items i WHERE i.project_id=o.project_id AND i.plan_id=o.plan_id
          AND i.plan_revision=o.plan_revision AND i.task_id=o.task_id AND i.output_id=o.id)
    GROUP BY o.task_id`,args)
  const approvedRuns=reviews.flatMap(row=>row.task_run_id?[row.task_run_id]:[])
  const {rows:frozenInputs}=await db.query<{task_id:string;upstream:{taskId:string;outputId:string}[]|null}>(`SELECT l.task_id,
      coalesce(d.payload->'director'->'productionTask'->'upstream',r.payload->'productionTaskInputs') upstream
    FROM production_task_executions l JOIN task_runs r ON r.project_id=l.project_id AND r.id=l.task_run_id
    LEFT JOIN agent_run_details d ON d.project_id=l.project_id AND d.task_run_id=l.task_run_id
    WHERE l.project_id=$1 AND l.plan_id=$2 AND l.task_run_id=ANY($3::text[])`,[project,p.id,approvedRuns])
  const {rows:origins}=await db.query<{task_id:string;versions:number[]}>(`SELECT task_id,array_agg(DISTINCT plan_revision ORDER BY plan_revision DESC) AS versions
    FROM (SELECT task_id,plan_revision FROM production_task_review_revisions WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3
      UNION SELECT task_id,plan_revision FROM production_task_selection_revisions WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3
      UNION SELECT task_id,plan_revision FROM production_task_executions WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3) origins GROUP BY task_id`,args)
  const head=(await db.query<{snapshot:{tasks:ProductionTask[]}}>('SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',args)).rows[0]?.snapshot
  const attempts=await taskAttempts(db,project,p.id)
  const pendingByTask=new Map(pendingReviews.map(row=>[row.task_id,row.count]))
  const frozenByTask=new Map(frozenInputs.map(row=>[row.task_id,row.upstream??[]]))
  for(const task of p.draft.tasks){
    const current=head?.tasks.find(item=>item.id===task.id)
    const reviewed=reviews.find(item=>item.task_id===task.id)
    const done=completed.has(task.id)
    const pins=p.draft.board.pins?.filter(pin=>pin.taskId===task.id)??[]
    const pin=pins.find(item=>item.primary)
    const lastSelection=p.draft.board.assetSelections?.filter(item=>item.taskId===task.id&&item.versionId===pin?.versionId).at(-1)
    const stalePin=Boolean(pin&&(lastSelection?.requirements??pin.requirements)!==requirements(task))
    const staleReview=Boolean(reviewed?.decision==='approve'&&(!reviewed.compatible||current&&requirements(task)!==requirements(current)))
    const accepted=reviewed?.compatible&&reviewed.decision==='approve'&&reviewed.output_id
    const frozen=frozenByTask.get(task.id)??[]
    const upstreamChanged=Boolean(accepted&&task.dependsOn.some(dependency=>{
      const expected=reviews.find(row=>row.task_id===dependency&&row.compatible&&row.decision==='approve')?.output_id??null
      const used=frozen.find(row=>row.taskId===dependency)?.outputId??null
      return expected!==used
    }))
    const job=jobs.find(item=>item.task_id===task.id)
    const labels:Record<string,string>={running:'制作中',queued:'排队中',waiting_approval:'待确认',failed:'执行失败',cancelled:'已取消',paused:'已暂停'}
    const state:TaskResultState={historyRevisions:origins.find(row=>row.task_id===task.id)?.versions??[],
      status:stalePin||staleReview||upstreamChanged?'待复核':job?.unresolved?'待核对':done?'已完成':(job?labels[job.state]:undefined)??'待制作',
      published:Boolean(current),matchesHead:!!current&&JSON.stringify(current)===JSON.stringify(task)}
    const pendingReviewCount=pendingByTask.get(task.id)??0
    if(pendingReviewCount)state.pendingReviewCount=pendingReviewCount
    state.reviewRevision=reviewVersions.get(task.id)??0
    if(reviewed){
      if(reviewed.output_id)state.primary={planRevision:reviewed.plan_revision,selectionRevision:reviewed.revision,
        outputId:reviewed.output_id,materialId:reviewed.material_id,label:reviewed.preview??reviewed.title??'主要成果'}
    }else{
      const legacy=p.draft.board.approvedOutputs?.filter(item=>item.taskId===task.id).at(-1)
      const output=legacy&&attempts.find(item=>item.runId===legacy.runId)?.outputs.find(item=>item.id===legacy.outputId)
      if(legacy&&output)state.primary={planRevision:legacy.revision,selectionRevision:0,outputId:legacy.outputId,
        materialId:output.materialId,label:output.preview??output.name??'主要成果'}
      if(legacy&&(!state.matchesHead||legacy.revision!==p.head_revision))state.status='待复核'
    }
    const history=attempts.filter(item=>item.taskId===task.id)
    const latest=history.find(item=>item.revision===p.head_revision)
    if(history.length)state.attempts=history
    const missing=missingTaskCapability(task)
    if(!done&&state.status!=='待复核'){
      if(missing){state.status='能力缺失';state.blocked='缺少执行能力：'+missing}
      else if(task.dependsOn.some(id=>!completed.has(id))){state.status='等待依赖';state.blocked='等待前置任务确认。'}
      else if(job)state.status=['queued','running','paused'].includes(job.state)?'制作中':job.state==='completed'&&job.outputCount?'待确认':job.state==='completed'||job.state==='failed'?'制作失败':job.state==='outcome_unknown'?'待复核':'待制作'
      else if(latest)state.status=['queued','running','paused'].includes(latest.state)?'制作中':latest.state==='completed'&&latest.outputs.length?'待确认':latest.state==='outcome_unknown'?'待复核':'制作失败'
    }
    states[task.id]=state
  }
  return states
}
