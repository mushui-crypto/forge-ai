import {createHash,randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {DbExecutor,PostgresRepositorySet} from '../../persistence/postgres.ts'
import type {ProductionTaskScope} from './executions.ts'
import {savedProductionTask} from './executions.ts'
import {readProductionTaskOutput} from './task-outputs.ts'
import {WorkflowExecutionApiError} from '../workflow-runtime/api.ts'

type ReviewDecision='approve'|'reject'|'clear'
type Choice={outputId:string;role:'primary'|'alternative'}
export type TaskReviewHistoryVersion={revision:number;previousRevision:number|null;actorId:string;createdAt:string;decision:ReviewDecision;
  subjectOutputId:string|null;reason:string;provenance:string;choices:(Choice&{kind:string|null;title:string|null;materialId:string|null})[]}
const fail=(status:number,code:string,message:string):never=>{throw new WorkflowExecutionApiError(status,code,message)}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const keyOf=(scope:ProductionTaskScope)=>[scope.projectId,scope.planId,scope.planRevision,scope.taskId]
function isChoice(value:unknown):value is Choice{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const choice=value as Record<string,unknown>
  return Object.keys(choice).length===2&&typeof choice.outputId==='string'&&choice.outputId.length>0&&choice.outputId.length<=160&&
    (choice.role==='primary'||choice.role==='alternative')
}

export async function taskReviewHistory(db:DbExecutor,scope:ProductionTaskScope,before:number|null){
  await savedProductionTask(db,scope)
  const {rows}=await db.query<TaskReviewHistoryVersion>(`SELECT r.revision,r.previous_revision "previousRevision",r.actor_id "actorId",r.created_at "createdAt",
    r.decision,r.subject_output_id "subjectOutputId",r.reason,r.provenance,
    coalesce(jsonb_agg(jsonb_build_object('outputId',i.output_id,'role',i.role,'kind',o.source_kind,'title',o.title,'materialId',o.material_id)
      ORDER BY i.role DESC,i.output_id) FILTER (WHERE i.output_id IS NOT NULL),'[]') choices
    FROM production_task_review_revisions r LEFT JOIN production_task_review_items i
      USING(project_id,plan_id,plan_revision,task_id,revision)
    LEFT JOIN production_task_outputs o ON o.project_id=i.project_id AND o.plan_id=i.plan_id AND o.plan_revision=i.plan_revision
      AND o.task_id=i.task_id AND o.id=i.output_id
    WHERE r.project_id=$1 AND r.plan_id=$2 AND r.plan_revision=$3 AND r.task_id=$4
      AND ($5::integer IS NULL OR r.revision<$5)
    GROUP BY r.project_id,r.plan_id,r.plan_revision,r.task_id,r.revision
    ORDER BY r.revision DESC LIMIT 21`,[...keyOf(scope),before])
  return {versions:rows.slice(0,20),nextBefore:rows.length>20?rows[19]!.revision:null,current:before===null?rows[0]??null:undefined}
}

export async function saveTaskReview(db:PoolClient,repos:PostgresRepositorySet,scope:ProductionTaskScope,actorId:string,key:string,body:Record<string,unknown>){
  const {expectedRevision,decision,outputId,choices,reason=''}=body
  const allowed=['expectedRevision','decision','outputId','choices','reason']
  if(Object.keys(body).some(field=>!allowed.includes(field))||!Number.isSafeInteger(expectedRevision)||Number(expectedRevision)<0||
    Number(expectedRevision)>=2147483647||!['approve','reject','clear'].includes(String(decision))||typeof reason!=='string'||reason.length>1000)
    return fail(422,'INVALID_REVIEW','成果审查格式无效。')
  const selected:Choice[]=decision==='approve'&&Array.isArray(choices)?choices as Choice[]:[]
  if(decision==='approve'&&(!Array.isArray(choices)||choices.length<1||choices.length>24||!choices.every(isChoice)||
      new Set(selected.map(choice=>choice.outputId)).size!==selected.length||selected.filter(choice=>choice.role==='primary').length!==1||outputId!==undefined)||
    decision==='reject'&&(typeof outputId!=='string'||!outputId||choices!==undefined)||
    decision==='clear'&&(outputId!==undefined||choices!==undefined))
    return fail(422,'INVALID_REVIEW','确认需指定一个主要成果；拒绝需指定单个候选；清除需明确单独提交。')
  const sorted=selected.slice().sort((a,b)=>a.role===b.role?a.outputId.localeCompare(b.outputId):a.role==='primary'?-1:1)
  const service='ProductionTaskReview',operation='record',idempotencyKey=digest([actorId,key])
  const payloadHash=digest([keyOf(scope),expectedRevision,decision,outputId??null,sorted,reason.trim()])
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[digest([scope.projectId,service,idempotencyKey])])
  const prior=await repos.journal.findReceipt(scope.projectId,service,operation,idempotencyKey)
  if(prior){if(prior.payload_hash!==payloadHash)return fail(409,'IDEMPOTENCY_CONFLICT','请求键已用于其他成果审查。');return prior.result_snapshot}
  await savedProductionTask(db,scope)
  const {rows:[plan]}=await db.query<{head_revision:number}>('SELECT head_revision FROM production_plans WHERE project_id=$1 AND id=$2 AND archived_at IS NULL FOR NO KEY UPDATE',keyOf(scope).slice(0,2))
  if(plan?.head_revision!==scope.planRevision)return fail(409,'PLAN_VERSION_CONFLICT','请先在当前正式版本审查成果。')
  const {rows:[head]}=await db.query<{revision:number}>(`SELECT coalesce(max(revision),0) revision FROM production_task_review_revisions
    WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4`,keyOf(scope))
  if(head!.revision!==expectedRevision)return fail(409,'REVIEW_VERSION_CONFLICT','成果审查已更新，请重新读取。')
  const subject=decision==='approve'?sorted.find(choice=>choice.role==='primary')!.outputId:decision==='reject'?outputId as string:null
  const ids=decision==='approve'?sorted.map(choice=>choice.outputId):subject?[subject]:[]
  const {rows:outputs}=ids.length?await db.query<{id:string;task_run_id:string;material_id:string|null}>(`SELECT id,task_run_id,material_id
    FROM production_task_outputs WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4 AND id=ANY($5::text[])
    ORDER BY id FOR SHARE`,[...keyOf(scope),ids]):{rows:[] as {id:string;task_run_id:string;material_id:string|null}[]}
  if(outputs.length!==ids.length)return fail(422,'INVALID_PRODUCTION_OUTPUT','成果不属于当前任务版本。')
  for(const row of outputs){
    try{await readProductionTaskOutput(db,scope,row.id,row.task_run_id,actorId)}
    catch(error){
      if([404,409].includes((error as {status?:number})?.status??0))
        return fail(422,'INVALID_PRODUCTION_OUTPUT','成果素材不可用或无法读取。')
      throw error
    }
  }
  const materials=[...new Set(outputs.flatMap(row=>row.material_id?[row.material_id]:[]))]
  if(materials.length){
    const locked=await db.query(`SELECT material_id FROM material_metadata WHERE project_id=$1 AND material_id=ANY($2::text[])
      AND storage_key IS NOT NULL AND payload->>'storageState' IN ('verified','referenced') ORDER BY material_id FOR UPDATE`,[scope.projectId,materials])
    if(locked.rowCount!==materials.length)return fail(422,'INVALID_PRODUCTION_OUTPUT','成果素材不可用或已被移除。')
  }
  const revision=head!.revision+1,previousRevision=head!.revision||null,createdAt=new Date().toISOString()
  await db.query(`INSERT INTO production_task_review_revisions
    (project_id,plan_id,plan_revision,task_id,revision,previous_revision,actor_id,created_at,decision,subject_output_id,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
  [...keyOf(scope),revision,previousRevision,actorId,createdAt,decision,subject,reason.trim()])
  for(const choice of sorted){
    await db.query(`INSERT INTO production_task_review_items
      (project_id,plan_id,plan_revision,task_id,revision,output_id,role) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [...keyOf(scope),revision,choice.outputId,choice.role])
    const materialId=outputs.find(output=>output.id===choice.outputId)?.material_id
    if(materialId)await db.query(`INSERT INTO material_references
      (id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'production_task_result_selection',$4,$5)`,
    [randomUUID(),scope.projectId,materialId,scope.planId,{planId:scope.planId,planRevision:scope.planRevision,taskId:scope.taskId,
      selectionRevision:revision,outputId:choice.outputId,role:choice.role}])
  }
  const result={revision,previousRevision,actorId,createdAt,decision,subjectOutputId:subject,reason:reason.trim(),choices:sorted}
  await repos.journal.recordReceipt(scope.projectId,{id:randomUUID(),service,operationName:operation,actorId,idempotencyKey,payloadHash,resultSnapshot:result,committedAt:createdAt})
  return result
}
