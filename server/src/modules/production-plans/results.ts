import type {PoolClient} from 'pg'
import type {DbExecutor,PostgresRepositorySet} from '../../persistence/postgres.ts'
import {readOutputContent} from '../workflow-runtime/output-reader.ts'
import {WorkflowExecutionApiError} from '../workflow-runtime/api.ts'
import {savedProductionTask,unresolved,type ProductionTaskScope} from './executions.ts'
import {indexWorkflowTaskOutputs} from './task-outputs.ts'
import {saveTaskReview,taskReviewHistory,type TaskReviewHistoryVersion} from './task-reviews.ts'
const fail=(status:number,code:string,message:string):never=>{throw new WorkflowExecutionApiError(status,code,message)}

type Candidate={
  outputId:string;sourceKind:string;executionId:string|null;taskRunId:string;definitionId:string|null;definitionRevision:number|null;batchId:string|null;
  nodeRunId:string|null;portId:string|null;itemIndex:number|null;dataType:string|null;mediaType:string|null;createdAt:string;materialId:string|null;
  title:string|null;storedPreview:string|null;
}
type Preview={value?:unknown;mediaType?:string;encoding?:string;content?:string}
const keyOf=(scope:ProductionTaskScope)=>[scope.projectId,scope.planId,scope.planRevision,scope.taskId]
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
  LEFT JOIN production_batch_items i ON i.project_id=l.project_id AND (i.task_run_id=l.task_run_id OR (i.task_run_id IS NULL AND i.execution_id=l.execution_id))
  LEFT JOIN server_agent_jobs aj ON aj.project_id=l.project_id AND aj.task_run_id=l.task_run_id
  LEFT JOIN task_runs ar ON ar.project_id=l.project_id AND ar.id=l.task_run_id`
const eligible=`${scopeSql} AND ((l.run_kind='workflow' AND e.status='succeeded' AND j.state='completed' AND NOT ${unresolved}
  AND s.output_id IS NOT NULL AND b.batch_id IS NOT NULL AND op.operation_id IS NOT NULL AND a.node_run_id IS NOT NULL)
  OR (l.run_kind='agent' AND aj.state='completed' AND ar.status='succeeded' AND o.source_kind<>'workflow_output'))`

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
export async function selectionHistory(db:DbExecutor,scope:ProductionTaskScope,before:number|null){
  const history=await taskReviewHistory(db,scope,before)
  let effective=history.current
  if(effective?.decision==='reject'){
    const {rows:[approval]}=await db.query<{revision:number}>(`SELECT revision FROM production_task_review_revisions
      WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4 AND decision IN ('approve','clear')
      ORDER BY revision DESC LIMIT 1`,keyOf(scope))
    effective=approval?(await taskReviewHistory(db,scope,approval.revision+1)).versions[0]:undefined
  }
  const ids=[...(effective?.choices.map(choice=>choice.outputId)??[]),...history.versions.flatMap(row=>row.choices.map(choice=>choice.outputId)),...(history.current?.choices.map(choice=>choice.outputId)??[])]
  const executions=ids.length?(await db.query<{id:string;execution_id:string|null}>(`SELECT id,workflow_execution_id execution_id
    FROM production_task_outputs WHERE project_id=$1 AND id=ANY($2::text[])`,[scope.projectId,ids])).rows:[]
  const executionByOutput=new Map(executions.map(row=>[row.id,row.execution_id]))
  const legacy=(row:TaskReviewHistoryVersion)=>({revision:row.revision,previousRevision:row.previousRevision,actorId:row.actorId,
    createdAt:row.createdAt,decision:row.decision,subjectOutputId:row.subjectOutputId,reason:row.reason,
    operation:row.decision==='clear'?'clear':row.decision==='reject'?'reject':row.previousRevision?'replace':'select',
    choices:row.choices.map(({outputId,role})=>({outputId,role,executionId:executionByOutput.get(outputId)??null}))})
  return {...history,effectiveChoices:effective?legacy(effective).choices:[],versions:history.versions.map(legacy),current:history.current?legacy(history.current):history.current}
}

export async function saveSelection(db:PoolClient,repos:PostgresRepositorySet,scope:ProductionTaskScope,actorId:string,key:string,body:Record<string,unknown>){
  if(Object.keys(body).some(field=>!['expectedRevision','choices','reason'].includes(field))||!Array.isArray(body.choices))
    throw new WorkflowExecutionApiError(422,'INVALID_SELECTION','成果选择格式无效。')
  const choices=body.choices as {outputId:string;role:'primary'|'alternative'}[]
  try{
    const saved=await saveTaskReview(db,repos,scope,actorId,key,{expectedRevision:body.expectedRevision,
      decision:choices.length?'approve':'clear',...(choices.length?{choices}:{}),reason:body.reason??''})
    const outputIds=saved.choices.map((choice:{outputId:string})=>choice.outputId)
    const executions=outputIds.length?(await db.query<{id:string;execution_id:string|null}>(`SELECT id,workflow_execution_id execution_id
      FROM production_task_outputs WHERE project_id=$1 AND id=ANY($2::text[])`,[scope.projectId,outputIds])).rows:[]
    return {...saved,operation:saved.decision==='clear'?'clear':saved.previousRevision?'replace':'select',
      choices:saved.choices.map((choice:{outputId:string;role:'primary'|'alternative'})=>({...choice,executionId:executions.find(row=>row.id===choice.outputId)?.execution_id??null}))}
  }
  catch(error){
    if(error instanceof WorkflowExecutionApiError&&error.code==='REVIEW_VERSION_CONFLICT')
      throw new WorkflowExecutionApiError(error.status,'SELECTION_VERSION_CONFLICT',error.message)
    throw error
  }
}
