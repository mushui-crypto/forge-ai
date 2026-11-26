import type {PoolClient} from 'pg'
import type {DbExecutor} from '../../persistence/postgres.ts'
import {readOutputContent} from '../workflow-runtime/output-reader.ts'
import type {ProductionTaskScope} from './executions.ts'
import {WorkflowExecutionApiError} from '../workflow-runtime/api.ts'

type AgentOutput={id:string;kind:'artifact'|'canvas_text'|'canvas_image'|'asset_version';sourceId:string;conversationId?:string;
  materialId:string|null;title:string|null;preview:string|null;createdAt:string}
const fail=(status:number,code:string,message:string):never=>{throw new WorkflowExecutionApiError(status,code,message)}

async function saveAgentOutput(db:DbExecutor,scope:{projectId:string;planId:string;planRevision:number;taskId:string;taskRunId:string},output:AgentOutput){
  await db.query(`INSERT INTO production_task_outputs
    (id,project_id,plan_id,plan_revision,task_id,task_run_id,source_kind,source_id,conversation_id,
     agent_message_id,canvas_object_id,asset_version_id,material_id,title,preview,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
    ON CONFLICT (project_id,id) DO NOTHING`,[
    output.id,scope.projectId,scope.planId,scope.planRevision,scope.taskId,scope.taskRunId,output.kind,output.sourceId,
    output.conversationId??null,output.kind==='artifact'?output.sourceId:null,
    output.kind.startsWith('canvas_')?output.sourceId:null,output.kind==='asset_version'?output.sourceId:null,
    output.materialId,output.title,output.preview,output.createdAt,
  ])
}

/** Index verified, durable Agent outputs before the Task Run is marked successful. */
export async function indexAgentTaskOutputs(db:PoolClient,projectId:string,taskRunId:string){
  const {rows:[attempt]}=await db.query<{planId:string;planRevision:number;taskId:string}>(`SELECT plan_id "planId",plan_revision "planRevision",task_id "taskId"
    FROM production_task_executions WHERE project_id=$1 AND task_run_id=$2 AND run_kind='agent'`,[projectId,taskRunId])
  if(!attempt)return
  const scope={projectId,...attempt,taskRunId}
  const {rows:artifacts}=await db.query<AgentOutput>(`SELECT m.id,m.id "sourceId",'artifact' kind,r.conversation_id "conversationId",
    NULL::text "materialId",m.artifact_metadata->>'title' title,left(m.content,220) preview,m.created_at "createdAt"
    FROM agent_conversation_replies reply JOIN agent_conversation_runs r ON r.task_run_id=reply.task_run_id AND r.project_id=$1
    JOIN agent_messages m ON m.project_id=r.project_id AND m.conversation_id=r.conversation_id AND m.id=reply.message_id
    WHERE reply.task_run_id=$2 AND m.kind='reply' AND m.artifact_metadata IS NOT NULL`,[projectId,taskRunId])
  for(const output of artifacts)await saveAgentOutput(db,scope,output)

  const {rows:canvas}=await db.query<AgentOutput>(`SELECT o.id,o.id "sourceId",
    CASE o.payload->>'kind' WHEN 'text' THEN 'canvas_text' ELSE 'canvas_image' END kind,NULL::text "conversationId",
    o.payload->'content'->'material'->>'id' "materialId",o.payload->'content'->>'name' title,
    left(o.payload->'content'->>'text',220) preview,i.completed_at "createdAt"
    FROM canvas_objects o JOIN agent_invocations i ON i.project_id=o.project_id AND i.task_run_id=$2
      AND i.kind='tool' AND i.status='succeeded' AND i.payload->'output'->>'documentId'=o.document_id
      AND (i.payload->'output'->>'id'=o.id OR (i.payload->'output'->'objectIds') ? o.id)
    WHERE o.project_id=$1 AND o.payload->'source'->>'taskRunId'=$2 AND o.payload->>'kind' IN ('text','image')`,[projectId,taskRunId])
  for(const output of canvas)await saveAgentOutput(db,scope,output)

  const {rows:assets}=await db.query<AgentOutput>(`SELECT v.id,v.id "sourceId",'asset_version' kind,NULL::text "conversationId",
    v.material_ref->>'id' "materialId",a.payload->>'name' title,NULL::text preview,i.completed_at "createdAt"
    FROM agent_invocations i JOIN asset_versions v ON v.project_id=i.project_id AND v.id=i.payload->'output'->>'versionId'
      AND v.asset_id=i.payload->'output'->>'assetId'
    JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
    WHERE i.project_id=$1 AND i.task_run_id=$2 AND i.kind='tool' AND i.status='succeeded'
      AND i.payload->'output'->>'kind' IN ('asset_version','asset_version_candidate')`,[projectId,taskRunId])
  for(const output of assets)await saveAgentOutput(db,scope,output)
}

/** Backfill lazily-created Workflow output references into the same result contract. */
export async function indexWorkflowTaskOutputs(db:DbExecutor,scope:ProductionTaskScope){
  await db.query(`INSERT INTO production_task_outputs
    (id,project_id,plan_id,plan_revision,task_id,task_run_id,source_kind,source_id,workflow_execution_id,
     workflow_output_id,material_id,title,created_at)
    SELECT s.output_id,l.project_id,l.plan_id,l.plan_revision,l.task_id,l.task_run_id,'workflow_output',s.output_id,
      s.execution_id,s.output_id,s.material_id,s.port_id,s.committed_at
    FROM production_task_executions l
    JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id AND e.status='succeeded'
    JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id AND j.state='completed'
    JOIN workflow_output_slots s ON s.project_id=l.project_id AND s.execution_id=l.execution_id
    JOIN workflow_output_batches b ON b.project_id=s.project_id AND b.execution_id=s.execution_id AND b.batch_id=s.batch_id
      AND b.node_run_id=s.node_run_id AND b.attempt=s.attempt
    JOIN workflow_output_operations op ON op.operation_id=s.operation_id AND op.operation_id=b.operation_id
      AND op.project_id=s.project_id AND op.execution_id=s.execution_id AND op.state='published' AND op.manifest_state='frozen'
    JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
      AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
    WHERE l.run_kind='workflow' AND l.project_id=$1 AND l.plan_id=$2 AND l.plan_revision=$3 AND l.task_id=$4
    ON CONFLICT (project_id,id) DO NOTHING`,[scope.projectId,scope.planId,scope.planRevision,scope.taskId])
}

export async function readProductionTaskOutput(db:DbExecutor,scope:ProductionTaskScope,outputId:string,expectedRunId:string,actorId:string){
  const {rows:[output]}=await db.query<{source_kind:string;source_id:string;workflow_execution_id:string|null;workflow_output_id:string|null;
    task_run_id:string;material_id:string|null;title:string|null;preview:string|null;state:string|null;status:string|null;
    conversation_id:string|null;agent_message_id:string|null;canvas_object_id:string|null;asset_version_id:string|null}>(`SELECT
      o.source_kind,o.source_id,o.workflow_execution_id,o.workflow_output_id,o.task_run_id,o.material_id,o.title,o.preview,
      j.state,ar.status,aj.conversation_id,o.agent_message_id,o.canvas_object_id,o.asset_version_id
    FROM production_task_outputs o JOIN production_task_executions l
      ON l.project_id=o.project_id AND l.task_run_id=o.task_run_id
    LEFT JOIN server_agent_jobs j ON j.project_id=l.project_id AND l.run_kind='agent' AND j.task_run_id=l.task_run_id
    LEFT JOIN task_runs ar ON ar.project_id=l.project_id AND ar.id=l.task_run_id
    LEFT JOIN agent_conversation_runs aj ON aj.project_id=l.project_id AND aj.task_run_id=l.task_run_id
    WHERE o.project_id=$1 AND o.plan_id=$2 AND o.plan_revision=$3 AND o.task_id=$4 AND o.id=$5`,
  [scope.projectId,scope.planId,scope.planRevision,scope.taskId,outputId])
  if(!output||output.task_run_id!==expectedRunId)return fail(404,'NOT_FOUND','制作成果不存在。')
  if(output.source_kind==='workflow_output'){
    if(!output.workflow_execution_id||!output.workflow_output_id)return fail(404,'NOT_FOUND','Workflow 成果不可读取。')
    return readOutputContent(db,scope.projectId,output.workflow_execution_id,output.workflow_output_id,actorId,undefined,true)
  }
  if(output.state!=='completed'||output.status!=='succeeded')return fail(409,'OUTPUT_NOT_READY','制作成果尚未完成。')
  if(output.source_kind==='artifact'){
    const {rows:[message]}=await db.query<{content:string}>(`SELECT content FROM agent_messages
      WHERE project_id=$1 AND conversation_id=$2 AND id=$3 AND artifact_metadata IS NOT NULL`,
    [scope.projectId,output.conversation_id,output.agent_message_id])
    if(!message)return fail(404,'NOT_FOUND','Artifact 正文不可读取。')
    return {kind:'artifact',title:output.title,content:message.content}
  }
  if(output.source_kind==='canvas_text'){
    const {rows:[object]}=await db.query<{content:string}>(`SELECT btrim(payload #>> '{input,parameters,text}') content
      FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 AND kind='tool' AND status='succeeded'
        AND payload #>> '{output,id}'=$3 AND payload #>> '{input,parameters,text}' IS NOT NULL
      ORDER BY completed_at DESC,id DESC LIMIT 1`,[scope.projectId,expectedRunId,output.canvas_object_id])
    if(!object)return fail(404,'NOT_FOUND','画布正文不可读取。')
    return {kind:'canvas_text',title:output.title,content:object.content}
  }
  if(output.source_kind==='canvas_image'||output.source_kind==='asset_version')
    return {kind:output.source_kind,sourceId:output.source_id,materialId:output.material_id,title:output.title,preview:output.preview}
  return fail(404,'NOT_FOUND','制作成果不可读取。')
}
