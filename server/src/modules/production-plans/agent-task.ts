import type {PoolClient} from 'pg'
import {missingTaskCapability,type CanvasPlan,type TaskAttempt} from '../../../../src/production/domain.ts'
import {AuthorizationService} from '../authorization/service.ts'
import {ProductionPlanError} from './service.ts'
import {readProductionTaskOutput} from './task-outputs.ts'
import {readOutputContent} from '../workflow-runtime/output-reader.ts'
import {satisfiedDependencies} from './executions.ts'
import {currentTaskReviews} from './task-review-state.ts'
import {truncateWithHeadAndTail} from '../agent-runtime/production-canvas-context.ts'

const MAX_UPSTREAM_TOTAL_CHARS = 64_000
const MAX_UPSTREAM_ITEM_CHARS = 24_000

export function budgetUpstream<T extends {outputId:string}>(entries:T[], texts:Map<string,string>) {
  const result = entries.map(entry => ({...entry, text:texts.get(entry.outputId), truncated:false}))
  // Allocate shortest first so unused shares go to the remaining documents.
  const documents = result.flatMap(entry => entry.text === undefined ? [] : [{entry, text:entry.text}])
    .sort((a,b) => a.text.length - b.text.length)
  let remaining = MAX_UPSTREAM_TOTAL_CHARS
  for (const [index, {entry,text}] of documents.entries()) {
    const limit = Math.min(MAX_UPSTREAM_ITEM_CHARS, Math.floor(remaining / (documents.length - index)))
    const bounded = truncateWithHeadAndTail(text, limit)
    entry.text = bounded.text
    entry.truncated = bounded.truncated
    remaining -= bounded.text.length
  }
  return result
}

export async function taskAttempts(db:PoolClient,project:string,planId:string){
  const {rows}=await db.query<TaskAttempt>(`SELECT r.id AS "runId",attempt.task_id AS "taskId",attempt.plan_revision AS revision,
    l.conversation_id AS "conversationId",j.state,j.last_error AS error,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',o.id,'kind',CASE o.source_kind
      WHEN 'canvas_text' THEN 'text' WHEN 'canvas_image' THEN 'image' WHEN 'asset_version' THEN 'asset-version' ELSE o.source_kind END,'name',o.title,
      'preview',o.preview,'materialId',o.material_id) ORDER BY o.created_at,o.id)
      FROM production_task_outputs o WHERE o.project_id=$1 AND o.task_run_id=r.id),'[]'::jsonb) AS outputs
    FROM production_task_executions attempt
    JOIN task_runs r ON r.project_id=attempt.project_id AND r.id=attempt.task_run_id
    JOIN agent_run_details detail ON detail.project_id=attempt.project_id AND detail.task_run_id=attempt.task_run_id
    JOIN agent_conversation_runs l ON l.project_id=attempt.project_id AND l.task_run_id=r.id
    JOIN server_agent_jobs j ON j.project_id=attempt.project_id AND j.task_run_id=r.id
    WHERE attempt.project_id=$1 AND attempt.plan_id=$2 AND attempt.run_kind='agent'
    ORDER BY r.created_at DESC,r.id`,[project,planId])
  return rows
}

export async function recordAgentAttempt(db:PoolClient,input:{projectId:string;planId:string;planRevision:number;taskId:string;taskRunId:string;actorId:string;createdAt:string}){
  await db.query(`INSERT INTO production_task_executions
    (project_id,plan_id,plan_revision,task_id,execution_id,task_run_id,workflow_definition_id,workflow_revision,actor_id,created_at,run_kind)
    VALUES($1,$2,$3,$4,NULL,$5,NULL,NULL,$6,$7,'agent')`,
  [input.projectId,input.planId,input.planRevision,input.taskId,input.taskRunId,input.actorId,input.createdAt])
}

export async function freezeTask(db:PoolClient,project:string,canvas:string,actor:string,prompt:string,reference:unknown){
  const name=prompt.match(/^(?:请)?(?:完成|执行|制作)\s*([^？?。]+?)任务[。！!]?$/)?.[1]?.trim()
  const requestedOutput=!name&&prompt.match(/^(?:请)?(?:根据[^，。？！?]{1,100}?)?生成([^，。？！?]{2,80})[。！!]?$/u)?.[1]
  if(reference===undefined&&!name&&!requestedOutput)return
  const ref=reference as {planId:string;taskId:string;revision:number}|undefined
  if(reference!==undefined&&(!ref||typeof ref.planId!=='string'||typeof ref.taskId!=='string'||!Number.isSafeInteger(ref.revision)))
    throw new ProductionPlanError(422,'INVALID_TASK','任务引用无效。')
  const {rows}=await db.query<CanvasPlan>(`SELECT id,title,draft_version,head_revision,draft FROM production_plans
    WHERE project_id=$1 AND draft->'board'->>'canvasId'=$2 AND archived_at IS NULL AND ($3::text IS NULL OR id=$3)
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
  const reviews=await currentTaskReviews(db,project,plan.id,revision,task.dependsOn)
  const upstreamIds=reviews.flatMap(row=>row.compatible&&row.decision==='approve'&&row.output_id?[row.output_id]:[])
  const {rows:reviewOutputs}=upstreamIds.length?await db.query<{id:string;task_id:string;plan_revision:number;source_kind:string;title:string|null;preview:string|null;material_id:string|null;task_run_id:string}>(
    `SELECT id,task_id,plan_revision,source_kind,title,preview,material_id,task_run_id FROM production_task_outputs
      WHERE project_id=$1 AND plan_id=$2 AND id=ANY($3::text[])`,[project,plan.id,upstreamIds]):{rows:[] as {id:string;task_id:string;plan_revision:number;source_kind:string;title:string|null;preview:string|null;material_id:string|null;task_run_id:string}[]}
  const assetInputs=(await db.query<{id:string;asset_id:string}>(`SELECT v.id,v.asset_id FROM asset_versions v
    JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id AND a.deleted_at IS NULL
    WHERE v.project_id=$1 AND v.id=ANY($2::text[])`,[project,reviewOutputs.filter(o=>o.source_kind==='asset_version').map(o=>o.id)])).rows
  const reviewsByTask=new Map(reviews.map(review=>[review.task_id,review]))
  const legacyByTask=new Map(plan.draft.board.approvedOutputs?.map(item=>[item.taskId,item]))
  const upstream=task.dependsOn.map(taskId=>{
    const review=reviewsByTask.get(taskId)
    if(review?.compatible&&review.decision==='approve'&&review.output_id){
      const ref=reviewOutputs.find(row=>row.id===review.output_id)
      if(!ref)throw new ProductionPlanError(409,'UPSTREAM_UNAVAILABLE','已确认的前置成果不可读取。')
      return {taskId,revision:review.plan_revision,outputId:ref.id,output:{id:ref.id,kind:ref.source_kind,name:ref.title,preview:ref.preview,materialId:ref.material_id}}
    }
    const item=legacyByTask.get(taskId)
    if(!item)return
    const output=attempts.find(run=>run.runId===item.runId)?.outputs.find(row=>row.id===item.outputId)
    if(!output)throw new ProductionPlanError(409,'UPSTREAM_UNAVAILABLE','已确认的前置成果不可读取。')
    return {...item,output}
  }).filter(entry=>entry!==undefined)
  const textIds=upstream.map(row=>row.outputId)
  const messages=await db.query<{id:string;text:string}>(`SELECT id,content AS text FROM agent_messages WHERE project_id=$1 AND id=ANY($2::text[])`,[project,textIds])
  const texts=new Map(messages.rows.map(row=>[row.id,row.text]))
  for(const output of reviewOutputs.filter(row=>row.source_kind==='canvas_text')){
    const frozen=await readProductionTaskOutput(db,{projectId:project,planId:plan.id,planRevision:output.plan_revision,taskId:output.task_id},output.id,output.task_run_id,actor)
    if('content' in frozen && typeof frozen.content==='string')texts.set(output.id,frozen.content)
  }
  const workflowOutputs=(await db.query(`SELECT DISTINCT ON(task_id) task_id,workflow_execution_id execution_id,workflow_output_id output_id,material_id
    FROM production_task_outputs WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3 AND task_id=ANY($4::text[])
      AND source_kind='workflow_output' AND id=ANY($5::text[]) ORDER BY task_id,plan_revision DESC,created_at DESC`,
    [project,plan.id,revision,task.dependsOn,upstreamIds])).rows
  for(const row of workflowOutputs){
    if(row.material_id)continue
    const content=await readOutputContent(db,project,row.execution_id,row.output_id,actor)
    if('value' in content&&typeof content.value==='string')texts.set(row.output_id,content.value)
  }
  const legacyWorkflowOutputs=(await db.query(`SELECT DISTINCT ON(task_id) task_id,execution_id,output_id,material_id FROM production_task_selection_items
    WHERE project_id=$1 AND plan_id=$2 AND plan_revision<=$3 AND task_id=ANY($4::text[]) AND role='primary'
      AND NOT EXISTS(SELECT 1 FROM production_task_outputs o WHERE o.project_id=production_task_selection_items.project_id
        AND o.plan_id=production_task_selection_items.plan_id AND o.task_id=production_task_selection_items.task_id
        AND o.id=production_task_selection_items.output_id)
    ORDER BY task_id,revision DESC`,[project,plan.id,revision,task.dependsOn])).rows
  const allWorkflowOutputs=[...workflowOutputs,...legacyWorkflowOutputs]
  return {planId:plan.id,taskId:task.id,revision,source:head.board.source,brief:head.brief,stage:head.board.groups.find(g=>g.id===task.groupId)?.title,task:published,
    dependencies:task.dependsOn.flatMap(id=>head.tasks.find(t=>t.id===id)??[]),pins,assetInputs,
    upstream:budgetUpstream(upstream,texts),
    workflowOutputs:task.dependsOn.flatMap(id=>allWorkflowOutputs.filter(row=>row.task_id===id))}
}
