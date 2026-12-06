import type {PoolClient} from 'pg'
import type {ProductionTask} from '../../../../src/production/domain.ts'
import type {DbExecutor} from '../../persistence/postgres.ts'
import {AuthorizationService} from '../authorization/service.ts'
import type {WorkflowExecution} from '../../../../src/infrastructure/repository/domain.ts'
import {WorkflowExecutionApiError} from '../workflow-runtime/api.ts'
import {currentTaskReviews} from './task-review-state.ts'

export type ProductionTaskScope = {projectId:string;planId:string;planRevision:number;taskId:string}

const fail = (status:number, code:string, message:string):never => { throw new WorkflowExecutionApiError(status,code,message) }
export const unresolved = `(j.state='outcome_unknown' OR j.recovery_state='outcome_unknown'
  OR EXISTS (SELECT 1 FROM agent_invocations i WHERE i.project_id=l.project_id AND i.task_run_id=l.task_run_id
    AND i.kind='model' AND i.status IN ('pending','outcome_unknown')))`
const outstanding = `(j.state NOT IN ('completed','failed','cancelled') OR ${unresolved})`

export async function productionOutstandingTasks(db:DbExecutor,projectId:string,planId:string,taskId?:string){
  const {rows}=await db.query<{task_id:string;unknown:boolean}>(`SELECT task_id,bool_or(unknown) "unknown" FROM (
    SELECT l.task_id,(j.state='outcome_unknown' OR EXISTS (SELECT 1 FROM agent_invocations i
      WHERE i.project_id=l.project_id AND i.task_run_id=l.task_run_id AND i.status IN ('pending','outcome_unknown'))) unknown
    FROM production_task_executions l JOIN server_agent_jobs j ON j.project_id=l.project_id AND j.task_run_id=l.task_run_id
    WHERE l.run_kind='agent' AND l.project_id=$1 AND l.plan_id=$2 AND ($3::text IS NULL OR l.task_id=$3)
      AND (j.state NOT IN ('completed','failed','cancelled') OR j.state='outcome_unknown' OR EXISTS (SELECT 1 FROM agent_invocations i
        WHERE i.project_id=l.project_id AND i.task_run_id=l.task_run_id AND i.status IN ('pending','outcome_unknown')))
    UNION ALL
    SELECT l.task_id,${unresolved} unknown FROM production_task_executions l
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    WHERE l.run_kind='workflow' AND l.project_id=$1 AND l.plan_id=$2 AND ($3::text IS NULL OR l.task_id=$3) AND ${outstanding}
  ) active GROUP BY task_id`,[projectId,planId,taskId??null])
  return rows
}

export async function completedDependencies(db:DbExecutor,scope:Omit<ProductionTaskScope,'taskId'>,ids:string[]){
  const {rows}=await db.query<{task_id:string}>(`SELECT c.task_id FROM production_manual_task_completions c
    WHERE c.project_id=$1 AND c.plan_id=$2 AND c.plan_revision=$3 AND c.task_id=ANY($4::text[])
    UNION
    SELECT l.task_id FROM production_task_executions l
    JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    JOIN production_plan_revisions v ON v.project_id=l.project_id AND v.plan_id=l.plan_id AND v.revision=l.plan_revision
    WHERE l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND l.task_id=ANY($4::text[])
      AND e.status='succeeded' AND j.state='completed' AND NOT ${unresolved}
      AND coalesce((SELECT (t->>'reviewRequired')::boolean FROM jsonb_array_elements(v.snapshot->'tasks') t WHERE t->>'id'=l.task_id),false)=false`,
    [scope.projectId,scope.planId,scope.planRevision,ids])
  const reviews=await currentTaskReviews(db,scope.projectId,scope.planId,scope.planRevision,ids)
  const completed=new Set([...rows.map(row=>row.task_id),...reviews.filter(row=>row.compatible&&row.decision==='approve'&&row.output_id).map(row=>row.task_id)])
  for(const review of reviews)if(review.compatible&&review.decision==='clear')completed.delete(review.task_id)
  return completed
}

export async function satisfiedDependencies(db:DbExecutor,scope:Omit<ProductionTaskScope,'taskId'>,ids:string[]){
  const completed=await completedDependencies(db,scope,ids)
  return ids.every(id=>completed.has(id))
}

export async function manualCompletion(db:DbExecutor,scope:ProductionTaskScope,actorId?:string){
  if(actorId){
    await db.query('SELECT id FROM production_plans WHERE project_id=$1 AND id=$2 FOR NO KEY UPDATE',[scope.projectId,scope.planId])
    const {rows:[head]}=await db.query('SELECT head_revision FROM production_plans WHERE project_id=$1 AND id=$2',[scope.projectId,scope.planId])
    if(head?.head_revision!==scope.planRevision)return fail(409,'PLAN_VERSION_CONFLICT','只有当前正式计划版本可以确认。')
  }
  const task=await savedProductionTask(db,scope)
  if(task.kind!=='manual')return fail(422,'INVALID_PRODUCTION_TASK','只有人工任务可以人工确认。')
  const params=[scope.projectId,scope.planId,scope.planRevision,scope.taskId]
  if(actorId){
    if(task.dependsOn.length&&!await satisfiedDependencies(db,scope,task.dependsOn))
      return fail(409,'PRODUCTION_DEPENDENCY_PENDING','前置任务尚未完成。')
    await db.query(`INSERT INTO production_manual_task_completions(project_id,plan_id,plan_revision,task_id,actor_id)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[...params,actorId])
  }
  const {rows:[row]}=await db.query('SELECT actor_id "actorId",created_at "createdAt" FROM production_manual_task_completions WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4',params)
  return {completion:row??null}
}

export async function savedProductionTask(db:DbExecutor, scope:ProductionTaskScope) {
  const result = await db.query<{snapshot:{tasks:ProductionTask[]}}>(
    'SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',[scope.projectId,scope.planId,scope.planRevision])
  const version = result.rows[0]
  const task = version?.snapshot.tasks.find(item=>item.id===scope.taskId)
  if(!version||!task)return fail(404,'NOT_FOUND','制作任务或计划版本不存在。')
  return task
}

export async function productionExecutionHistory(db:DbExecutor,scope:ProductionTaskScope,full:boolean,before:string|null) {
  await savedProductionTask(db,scope)
  const key = [scope.projectId,scope.planId,scope.planRevision,scope.taskId]
  const {rows} = await db.query(`SELECT l.execution_id "executionId",l.task_run_id "taskRunId",
      l.plan_revision "planRevision",l.workflow_definition_id "definitionId",l.workflow_revision "definitionRevision",
      l.created_at "createdAt",e.status,j.state "jobState",j.recovery_state "recoveryState",(j.state<>'running' AND ${unresolved}) "unresolved"
      ,batch.batch_id "batchId", (SELECT count(*)::int FROM workflow_output_slots s
        WHERE s.project_id=l.project_id AND s.execution_id=l.execution_id) "outputCount"
      ${full?',l.actor_id "actorId"':''}
    FROM production_task_executions l
    JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    LEFT JOIN production_batch_items batch ON batch.project_id=l.project_id AND batch.execution_id=l.execution_id
    WHERE l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND l.task_id=$4
      AND ($5::text IS NULL OR (l.created_at,l.execution_id)<(SELECT c.created_at,c.execution_id
        FROM production_task_executions c WHERE c.project_id=$1 AND c.plan_id=$2 AND c.plan_revision=$3 AND c.task_id=$4 AND c.execution_id=$5))
    ORDER BY l.created_at DESC,l.execution_id DESC LIMIT 21`,[...key,before])
  if(before&&!rows.length){
    const cursor=await db.query('SELECT 1 FROM production_task_executions WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4 AND execution_id=$5',[...key,before])
    if(!cursor.rowCount)return fail(400,'INVALID_CURSOR','运行历史游标无效。')
  }
  return {runs:rows.slice(0,20),nextBefore:rows.length>20?rows[19]!.executionId:null}
}

export async function productionExecutionLink(db:DbExecutor,scope:ProductionTaskScope,actorId:string) {
  const {projectId,planId,planRevision,taskId}=scope
  await new AuthorizationService().authorizeProject(db,actorId,projectId,'workflow.execute')
  const task = await savedProductionTask(db,scope)
  if(task.kind!=='workflow'||!task.workflowRef)return fail(422,'INVALID_PRODUCTION_TASK','制作任务需要固定 Workflow 版本。')
  const workflowRef=task.workflowRef
  async function check(db:DbExecutor,lock=false){
    const head=await db.query<{head_revision:number}>(
      `SELECT head_revision FROM production_plans WHERE project_id=$1 AND id=$2 AND archived_at IS NULL${lock?' FOR NO KEY UPDATE':''}`,[projectId,planId])
    if(head.rows[0]?.head_revision!==planRevision)return fail(409,'PLAN_VERSION_CONFLICT','只有当前正式计划版本可以启动运行。')
    const active=await productionOutstandingTasks(db,projectId,planId,taskId)
    if(active.length)return fail(409,'PRODUCTION_EXECUTION_ACTIVE','制作任务已有运行进行中或待核对。')
    if(task.dependsOn.length&&!await satisfiedDependencies(db,scope,task.dependsOn))
      return fail(409,'PRODUCTION_DEPENDENCY_PENDING','当前版本仍有尚未确认完成的前置任务。')
  }
  return {
    workflowRef,
    check,
    fingerprint:{planId,planRevision,taskId},
    async onCreated(client:PoolClient,execution:WorkflowExecution,executionActorId:string){
      if(executionActorId!==actorId)return fail(404,'NOT_FOUND','制作任务不可用。')
      if(execution.projectId!==projectId||execution.workflowDefinitionId!==workflowRef.definitionId||execution.workflowRevision!==workflowRef.revision)
        return fail(409,'PRODUCTION_WORKFLOW_CONFLICT','运行必须匹配制作任务的固定 Workflow 版本。')
      const reviews=await currentTaskReviews(client,projectId,planId,planRevision,task.dependsOn)
      const upstream=reviews.filter(row=>row.compatible&&row.decision==='approve'&&row.output_id)
        .map(row=>({taskId:row.task_id,outputId:row.output_id,revision:row.plan_revision}))
      await client.query(`UPDATE task_runs SET payload=jsonb_set(payload,'{productionTaskInputs}',$3::jsonb)
        WHERE project_id=$1 AND id=$2`,[projectId,execution.taskRunId,JSON.stringify(upstream)])
      await client.query(`INSERT INTO production_task_executions
        (project_id,plan_id,plan_revision,task_id,execution_id,task_run_id,workflow_definition_id,workflow_revision,actor_id,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[
        projectId,planId,planRevision,taskId,execution.id,execution.taskRunId,
        execution.workflowDefinitionId,execution.workflowRevision,actorId,execution.createdAt,
      ])
    },
  }
}

export async function activeProjectRuns(db:DbExecutor,projectId:string){
  const {rows:[row]}=await db.query<{total:number}>(`SELECT (
    (SELECT count(*) FROM server_workflow_jobs WHERE project_id=$1
      AND state IN ('queued','running','paused','waiting_approval','outcome_unknown')) +
    (SELECT count(*) FROM production_task_executions l JOIN server_agent_jobs j
      ON j.project_id=l.project_id AND j.task_run_id=l.task_run_id
      WHERE l.project_id=$1 AND l.run_kind='agent' AND j.state IN ('queued','running','paused','outcome_unknown'))
    )::int total`,[projectId])
  return row!.total
}
