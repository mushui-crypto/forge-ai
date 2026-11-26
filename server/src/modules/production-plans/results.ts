import {createHash,randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {DbExecutor,PostgresRepositorySet} from '../../persistence/postgres.ts'
import {readOutputContent} from '../workflow-runtime/output-reader.ts'
import {WorkflowExecutionApiError} from '../workflow-runtime/api.ts'
import {savedProductionTask,unresolved,type ProductionTaskScope} from './executions.ts'
import {indexWorkflowTaskOutputs} from './task-outputs.ts'

type Candidate={
  outputId:string;sourceKind:string;executionId:string|null;taskRunId:string;definitionId:string|null;definitionRevision:number|null;batchId:string|null;
  nodeRunId:string|null;portId:string|null;itemIndex:number|null;dataType:string|null;mediaType:string|null;createdAt:string;materialId:string|null;
  title:string|null;storedPreview:string|null;
}
type Choice={outputId:string;role:'primary'|'alternative'}
type Preview={value?:unknown;mediaType?:string;encoding?:string;content?:string}
const fail=(status:number,code:string,message:string):never=>{throw new WorkflowExecutionApiError(status,code,message)}
const unavailable=()=>fail(422,'INVALID_PRODUCTION_OUTPUT','成果未确认完成、不可读取或不属于此任务版本。')
const keyOf=(scope:ProductionTaskScope)=>[scope.projectId,scope.planId,scope.planRevision,scope.taskId]
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const scopeSql='l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND l.task_id=$4'
const projection=`o.id "outputId",o.source_kind "sourceKind",l.execution_id "executionId",l.task_run_id "taskRunId",
  l.workflow_definition_id "definitionId",l.workflow_revision "definitionRevision",i.batch_id "batchId",
  s.node_run_id "nodeRunId",s.port_id "portId",s.item_index "itemIndex",s.data_type "dataType",
  s.media_type "mediaType",o.created_at "createdAt",o.material_id "materialId",o.title,o.preview "storedPreview"`
const source=`FROM production_task_outputs o JOIN production_task_executions l
  ON l.project_id=o.project_id AND l.task_run_id=o.task_run_id
  LEFT JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id
  LEFT JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
  LEFT JOIN workflow_output_slots s ON s.project_id=o.project_id AND s.output_id=o.id
  LEFT JOIN workflow_output_batches b ON b.batch_id=s.batch_id AND b.project_id=s.project_id
    AND b.execution_id=s.execution_id AND b.node_run_id=s.node_run_id AND b.attempt=s.attempt
  LEFT JOIN workflow_output_operations op ON op.operation_id=s.operation_id AND op.operation_id=b.operation_id
    AND op.project_id=s.project_id AND op.execution_id=s.execution_id AND op.state='published' AND op.manifest_state='frozen'
  LEFT JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
    AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
  LEFT JOIN production_batch_items i ON i.project_id=l.project_id AND i.execution_id=l.execution_id
  LEFT JOIN server_agent_jobs aj ON aj.project_id=l.project_id AND aj.task_run_id=l.task_run_id
  LEFT JOIN task_runs ar ON ar.project_id=l.project_id AND ar.id=l.task_run_id`
const eligible=`${scopeSql} AND ((l.run_kind='workflow' AND e.status='succeeded' AND j.state='completed' AND NOT ${unresolved}
  AND s.output_id IS NOT NULL AND b.batch_id IS NOT NULL AND op.operation_id IS NOT NULL AND a.node_run_id IS NOT NULL)
  OR (l.run_kind='agent' AND aj.state='completed' AND ar.status='succeeded' AND o.source_kind<>'workflow_output'))`

async function workflowTask(db:DbExecutor,scope:ProductionTaskScope){
  if((await savedProductionTask(db,scope)).kind!=='workflow')return fail(404,'NOT_FOUND','Workflow 成果选择不存在。')
}

async function readCandidate(db:DbExecutor,scope:ProductionTaskScope,actorId:string,row:Candidate,lock=false){
  if(row.sourceKind!=='workflow_output')return {preview:row.storedPreview?{text:row.storedPreview}:undefined,materialId:row.materialId}
  try{
    if(!row.executionId)return null
    const content=await readOutputContent(db,scope.projectId,row.executionId,row.outputId,actorId,undefined,true) as Preview
    if(row.materialId)return content.encoding==='base64'&&content.mediaType==='image/webp'&&content.content?
      {preview:{image:content.content},materialId:row.materialId}:null
    if(row.dataType==='asset-version@1'){
      if(typeof content.value!=='string')return null
      const {rows:[asset]}=await db.query<{material_id:string;name:string}>(`SELECT m.material_id,a.payload->>'name' name
        FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
        JOIN material_metadata m ON m.project_id=v.project_id AND m.material_id=v.material_ref->>'id'
        WHERE v.project_id=$1 AND v.id=$2 AND a.deleted_at IS NULL AND m.storage_key IS NOT NULL
          AND m.payload->>'storageState' IN ('verified','referenced') ${lock?'FOR SHARE OF a,v':''}`,
      [scope.projectId,content.value])
      return asset?{preview:{text:asset.name||'固定资产版本'},materialId:asset.material_id}:null
    }
    if(content.value===undefined)return null
    const text=typeof content.value==='string'?content.value:JSON.stringify(content.value)
    return {preview:{text:text.slice(0,220)},materialId:null}
  }catch(error){
    if([404,409].includes((error as {status?:number})?.status??0))return null
    throw error
  }
}

export async function productionCandidates(db:DbExecutor,scope:ProductionTaskScope,actorId:string,after:string|null){
  await savedProductionTask(db,scope)
  await indexWorkflowTaskOutputs(db,scope)
  if(after!==null&&(!after||after.length>160))return fail(400,'INVALID_CURSOR','成果游标无效。')
  if(after&&!(await db.query(`SELECT 1 ${source} WHERE ${eligible} AND o.id=$5`,[...keyOf(scope),after])).rowCount)
    return fail(400,'INVALID_CURSOR','成果游标无效。')
  const {rows}=await db.query<Candidate>(`SELECT ${projection} ${source} WHERE ${eligible}
    AND ($5::text IS NULL OR (o.created_at,o.id)<(SELECT created_at,id FROM production_task_outputs WHERE project_id=$1 AND id=$5))
    ORDER BY o.created_at DESC,o.id DESC LIMIT 13`,[...keyOf(scope),after])
  const items=[]
  for(const row of rows.slice(0,12)){
    const checked=await readCandidate(db,scope,actorId,row)
    if(checked)items.push({...row,preview:checked.preview,materialId:checked.materialId})
  }
  return {scope,items,nextAfter:rows.length>12?rows[11]!.outputId:null}
}

const revisionColumns=`r.revision,r.previous_revision "previousRevision",r.actor_id "actorId",r.created_at "createdAt",r.operation,r.reason`
export async function selectionHistory(db:DbExecutor,scope:ProductionTaskScope,before:number|null){
  await workflowTask(db,scope)
  const {rows}=await db.query<{revision:number}>(`SELECT ${revisionColumns},
    coalesce(jsonb_agg(jsonb_build_object('outputId',i.output_id,'executionId',i.execution_id,'role',i.role)
      ORDER BY i.role DESC,i.output_id) FILTER (WHERE i.output_id IS NOT NULL),'[]') choices
    FROM production_task_selection_revisions r
    LEFT JOIN production_task_selection_items i USING(project_id,plan_id,plan_revision,task_id,revision)
    WHERE r.project_id=$1 AND r.plan_id=$2 AND r.plan_revision=$3 AND r.task_id=$4 AND ($5::integer IS NULL OR r.revision<$5)
    GROUP BY r.project_id,r.plan_id,r.plan_revision,r.task_id,r.revision ORDER BY r.revision DESC LIMIT 21`,[...keyOf(scope),before])
  return {versions:rows.slice(0,20),nextBefore:rows.length>20?rows[19]!.revision:null,current:before===null?rows[0]??null:undefined}
}

function isChoice(value:unknown):value is Choice{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const choice=value as Record<string,unknown>
  return Object.keys(choice).length===2&&typeof choice.outputId==='string'&&choice.outputId.length>0&&choice.outputId.length<=160&&
    (choice.role==='primary'||choice.role==='alternative')
}

export async function saveSelection(db:PoolClient,repos:PostgresRepositorySet,scope:ProductionTaskScope,actorId:string,key:string,body:Record<string,unknown>){
  const {expectedRevision,choices,reason=''}=body
  if(Object.keys(body).some(field=>!['expectedRevision','choices','reason'].includes(field))||
    !Number.isSafeInteger(expectedRevision)||Number(expectedRevision)<0||Number(expectedRevision)>=2147483647||
    typeof reason!=='string'||reason.length>1000||!Array.isArray(choices)||choices.length>24||!choices.every(isChoice)||
    new Set(choices.map(choice=>choice.outputId)).size!==choices.length||
    choices.filter(choice=>choice.role==='primary').length>1)
    return fail(422,'INVALID_SELECTION','成果选择无效。最多 24 项且只能有一个主方案。')
  const chosen=(choices as Choice[]).map(({outputId,role})=>({outputId,role})).sort((a,b)=>
    a.role===b.role?a.outputId.localeCompare(b.outputId):a.role==='primary'?-1:1)
  const scopeIds=keyOf(scope)
  const service='ProductionTaskResults',operationName='select',idempotencyKey=digest([actorId,key])
  const payloadHash=digest([scopeIds,expectedRevision,chosen,reason.trim()])
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[digest([scope.projectId,service,idempotencyKey])])
  const prior=await repos.journal.findReceipt(scope.projectId,service,operationName,idempotencyKey)
  if(prior){
    if(prior.payload_hash!==payloadHash)return fail(409,'IDEMPOTENCY_CONFLICT','请求键已用于其他成果选择。')
    return prior.result_snapshot
  }
  await workflowTask(db,scope)
  const {rows:[plan]}=await db.query('SELECT head_revision FROM production_plans WHERE project_id=$1 AND id=$2 FOR NO KEY UPDATE',scopeIds.slice(0,2))
  if(plan?.head_revision!==scope.planRevision)return fail(409,'PLAN_VERSION_CONFLICT','请在当前正式版本修改成果选择。')
  const {rows:[head]}=await db.query<{revision:number}>(`SELECT coalesce(max(revision),0) revision FROM production_task_selection_revisions
    WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4`,scopeIds)
  if(head!.revision!==expectedRevision)return fail(409,'SELECTION_VERSION_CONFLICT','成果选择已更新，请重新读取。')
  const {rows}=await db.query<Candidate>(`SELECT ${projection} ${source} WHERE ${eligible} AND o.source_kind='workflow_output' AND s.output_id=ANY($5::text[])
    ORDER BY s.output_id FOR SHARE OF l`,[...scopeIds,chosen.map(choice=>choice.outputId)])
  if(rows.length!==chosen.length)return unavailable()
  const found=new Map<string,{executionId:string;materialId:string|null}>()
  for(const row of rows){
    if(!row.executionId)return unavailable()
    const verified=await readCandidate(db,scope,actorId,row,true)
    if(!verified)return unavailable()
    found.set(row.outputId,{executionId:row.executionId,materialId:verified.materialId})
  }
  const materials=[...new Set([...found.values()].flatMap(row=>row.materialId?[row.materialId]:[]))]
  if(materials.length){
    const locked=await db.query(`SELECT material_id FROM material_metadata WHERE project_id=$1 AND material_id=ANY($2::text[])
      AND storage_key IS NOT NULL AND payload->>'storageState' IN ('verified','referenced') ORDER BY material_id FOR UPDATE`,
    [scope.projectId,materials])
    if(locked.rowCount!==materials.length)return unavailable()
  }
  const revision=head!.revision+1,previousRevision=head!.revision||null
  const operation=chosen.length?(previousRevision?'replace':'select'):'clear'
  const createdAt=new Date().toISOString()
  await db.query(`INSERT INTO production_task_selection_revisions
    (project_id,plan_id,plan_revision,task_id,revision,previous_revision,actor_id,created_at,operation,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[...scopeIds,revision,previousRevision,actorId,createdAt,operation,reason.trim()])
  const snapshot=[]
  for(const choice of chosen){
    const {executionId,materialId}=found.get(choice.outputId)!
    await db.query(`INSERT INTO production_task_selection_items
      (project_id,plan_id,plan_revision,task_id,revision,execution_id,output_id,material_id,role)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...scopeIds,revision,executionId,choice.outputId,materialId,choice.role])
    snapshot.push({...choice,executionId})
  }
  for(const materialId of materials)await repos.materials.saveReference(scope.projectId,{id:randomUUID(),materialId,
    ownerType:'production_task_result_selection',ownerId:scope.planId,planRevision:scope.planRevision,taskId:scope.taskId,selectionRevision:revision})
  const result={revision,previousRevision,actorId,createdAt,operation,reason:reason.trim(),choices:snapshot}
  await repos.journal.recordReceipt(scope.projectId,{id:randomUUID(),service,operationName,actorId,idempotencyKey,
    payloadHash,resultSnapshot:result,committedAt:createdAt})
  return result
}
