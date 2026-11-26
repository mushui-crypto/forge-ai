import type {PoolClient} from 'pg'
import {missingTaskCapability,type CanvasPlan,type TaskAttempt} from '../../../../src/production/domain.ts'
import {AuthorizationService} from '../authorization/service.ts'
import {deliveryProjection} from '../agent-runtime/conversation-repository.ts'
import {ProductionPlanError} from './service.ts'
import {satisfiedDependencies} from './executions.ts'

export async function taskAttempts(db:PoolClient,project:string,planId:string){
  const {rows}=await db.query<TaskAttempt>(`SELECT r.id AS "runId",s.contract->>'taskId' AS "taskId",(s.contract->>'revision')::int AS revision,
    l.conversation_id AS "conversationId",j.state,j.last_error AS error,
    COALESCE((SELECT jsonb_agg(result) FROM (
      SELECT m.id,'artifact' AS kind,m.artifact_metadata->>'title' AS name,left(m.content,220) AS preview,NULL::text AS "materialId"
      FROM agent_conversation_replies a JOIN agent_messages m ON m.project_id=$1 AND m.id=a.message_id
      WHERE a.task_run_id=r.id AND m.kind='reply' AND m.artifact_metadata IS NOT NULL
      UNION ALL SELECT d.id,d.kind,d.name,left(d.text,220),coalesce(o.payload->'content'->'material'->>'id',v.material_ref->>'id')
      FROM (${deliveryProjection}) d LEFT JOIN canvas_objects o ON o.project_id=$1 AND o.id=d.id
      LEFT JOIN asset_versions v ON v.project_id=$1 AND v.id=d.id
    ) result),'[]'::jsonb) AS outputs
    FROM agent_run_details detail CROSS JOIN LATERAL (SELECT detail.payload->'director'->'productionTask' AS contract) s
    JOIN task_runs r ON r.project_id=$1 AND r.id=detail.task_run_id
    JOIN agent_conversation_runs l ON l.project_id=$1 AND l.task_run_id=r.id
    JOIN server_agent_jobs j ON j.project_id=$1 AND j.task_run_id=r.id
    WHERE detail.project_id=$1 AND s.contract->>'planId'=$2 ORDER BY r.created_at DESC,r.id`,[project,planId])
  return rows
}

export async function freezeTask(db:PoolClient,project:string,canvas:string,actor:string,prompt:string,reference:unknown){
  const name=prompt.match(/^(?:请)?(?:完成|执行|制作)\s*([^？?。]+?)任务[。！!]?$/)?.[1]?.trim()
  const requestedOutput=!name&&prompt.match(/^(?:请)?(?:根据[^，。？！?]{1,100}?)?生成([^，。？！?]{2,80})[。！!]?$/u)?.[1]
  if(reference===undefined&&!name&&!requestedOutput)return
  const ref=reference as {planId:string;taskId:string;revision:number}|undefined
  if(reference!==undefined&&(!ref||typeof ref.planId!=='string'||typeof ref.taskId!=='string'||!Number.isSafeInteger(ref.revision)))
    throw new ProductionPlanError(422,'INVALID_TASK','任务引用无效。')
  const {rows}=await db.query<CanvasPlan>(`SELECT id,title,draft_version,head_revision,draft FROM production_plans
    WHERE project_id=$1 AND draft->'board'->>'canvasId'=$2 AND ($3::text IS NULL OR id=$3)
    ORDER BY id FOR SHARE`,[project,canvas,ref?.planId??null])
  const matches=rows.flatMap(plan=>plan.draft.tasks.filter(t=>ref?t.id===ref.taskId:t.title===name||t.title===name+'任务'||!!requestedOutput&&(t.title===requestedOutput||t.expectedOutput===requestedOutput)).map(task=>({plan,task})))
  if(!ref&&!matches.length&&!/当前选中/.test(name??''))return
  if(matches.length!==1)throw new ProductionPlanError(409,'TASK_AMBIGUOUS','请从画布中选择要制作的任务。')
  await new AuthorizationService().authorizeProject(db,actor,project,'production-plan.write',true)
  const {plan,task}=matches[0]!
  const revision=plan.head_revision
  const head=(await db.query<{snapshot:CanvasPlan['draft']}>('SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',[project,plan.id,revision])).rows[0]?.snapshot
  const published=head?.tasks.find(t=>t.id===task.id)
  if(!revision||ref&&ref.revision!==revision||!published||!head||JSON.stringify(task)!==JSON.stringify(published))
    throw new ProductionPlanError(409,'TASK_UNPUBLISHED','请先核对需求并发布当前任务版本。')
  const missing=missingTaskCapability(task)
  if(missing||task.workflowRef)throw new ProductionPlanError(422,'TASK_CAPABILITY',missing?'缺少执行能力：'+missing:'请在任务详情中授权执行已绑定的 Workflow。')
  if(!await satisfiedDependencies(db,{projectId:project,planId:plan.id,planRevision:revision},task.dependsOn))
    throw new ProductionPlanError(409,'DEPENDENCY_PENDING','等待前置任务确认。')
  const attempts=await taskAttempts(db,project,plan.id)
  if(attempts.some(a=>a.taskId===task.id&&!['failed','completed','cancelled'].includes(a.state)))
    throw new ProductionPlanError(409,'TASK_ACTIVE','已有执行正在进行或等待核对。')
  const ids=[task.id,...task.dependsOn]
  const pins=plan.draft.board.pins?.filter(p=>p.primary&&ids.includes(p.taskId))??[]
  const upstream=task.dependsOn.flatMap(taskId=>{
    const selection=plan.draft.board.approvedOutputs?.filter(p=>p.revision===revision&&p.taskId===taskId).at(-1)
    if(!selection)return []
    const output=attempts.find(a=>a.runId===selection.runId)?.outputs.find(o=>o.id===selection.outputId)
    if(!output)throw new ProductionPlanError(409,'UPSTREAM_UNAVAILABLE','已确认的前置成果不可读取。')
    return [{...selection,output}]
  })
  const texts=await db.query<{id:string;text:string}>(`SELECT id,left(content,6000) AS text FROM agent_messages WHERE project_id=$1 AND id=ANY($2::text[])
    UNION ALL SELECT id,left(payload->'content'->>'text',6000) FROM canvas_objects WHERE project_id=$1 AND document_id=$3 AND id=ANY($2::text[])`,
    [project,upstream.map(p=>p.outputId),canvas])
  const workflowOutputs=(await db.query(`SELECT DISTINCT ON(task_id) task_id,execution_id,output_id,material_id FROM production_task_selection_items
    WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=ANY($4::text[]) AND role='primary' ORDER BY task_id,revision DESC`,[project,plan.id,revision,task.dependsOn])).rows
  return {planId:plan.id,taskId:task.id,revision,source:head.board.source,brief:head.brief,stage:head.board.groups.find(g=>g.id===task.groupId)?.title,task:published,
    dependencies:head.tasks.filter(t=>task.dependsOn.includes(t.id)),pins,upstream:upstream.map(p=>({...p,text:texts.rows.find(row=>row.id===p.outputId)?.text})),workflowOutputs}
}
