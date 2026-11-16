import {hasMultipleGenerators} from './generation-policy.ts'
import {projectionLifetime} from '../server-mode/canvas-object-lifetime.ts'
import {createHash,randomUUID} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import type {CanvasObject,WorkflowExecution,PersistedWorkflowDefinition,WorkflowDefinitionV2} from '../../../../src/infrastructure/repository/domain.ts'
import {createPostgresRepositories,PersistenceError,withTransaction} from '../../persistence/postgres.ts'
import {AuthorizationService} from '../authorization/service.ts'
import {IdentityError} from '../identity/service.ts'
import {ServerModeService} from '../server-mode/service.ts'
import {canvasOutputType,canvasImageSource} from './executor.ts'

type OutputStrategy={canvasId:string;strategy:'auto'|'history';targetId?:undefined;targetRevision?:undefined}
  | {canvasId:string;strategy:'target';targetId:string;targetRevision:number}

export function readCanvasOutputStrategy(value:unknown):OutputStrategy|null {
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const {canvasId,strategy,targetId,targetRevision}=value as Record<string,unknown>
  if(typeof canvasId!=='string'||!canvasId)return null
  if(strategy==='target'&&typeof targetId==='string'&&targetId&&typeof targetRevision==='number'&&Number.isSafeInteger(targetRevision)&&targetRevision>0)
    return {canvasId,strategy,targetId,targetRevision}
  if((strategy==='auto'||strategy==='history')&&targetId===undefined&&targetRevision===undefined)return {canvasId,strategy}
  return null
}

export const maxCanvasOutputs=8

export function getCanvasOutputNodes(definition:PersistedWorkflowDefinition){
  if(!('schemaVersion' in definition)||definition.schemaVersion!==2)return []
  return definition.nodes.filter(node=>node.type===canvasOutputType&&node.nodeSchemaVersion===1&&node.registryVersion===canvasImageSource.registryVersion)
}

function intentKey(executionId:string,sinkId:string,count:number){
  return count===1?executionId:JSON.stringify([executionId,sinkId])
}

const projectionService='WorkflowCanvasOutput'
const intentOperation='intent'
const publishOperation='project'
const batchSize=8
const maxFailures=5

/** Saved under the Run creation transaction while the Canvas revision is locked. */
export async function prepareCanvasProjection(pool:Pool,client:PoolClient,execution:WorkflowExecution,canvasId:string,canvasRevision:number){
  const sinks=getCanvasOutputNodes(execution.definitionSnapshot)
  for(const sink of sinks){
    const target=readCanvasOutputStrategy(sink.parameters)
    if(!target||target.canvasId!==canvasId)throw new Error('Invalid Canvas projection intent.')
    let lifetime:string|undefined
    if(target.strategy==='target'&&sinks.length>1){
      const row=(await client.query<{payload:CanvasObject}>(
        'SELECT payload FROM canvas_objects WHERE project_id=$1 AND document_id=$2 AND id=$3',
        [execution.projectId,canvasId,target.targetId])).rows[0]
      lifetime=projectionLifetime(row?.payload)
      if(!lifetime)throw new IdentityError('VALIDATION','Save the Canvas Workflow to refresh the output target identity.',409)
    }
    const payload={executionId:execution.id,canvasId,sinkId:sink.id,
      ...(target.strategy==='target'?(lifetime?{lifetime}:{canvasRevision}):{})}
    await createPostgresRepositories(pool,{client}).journal.prepare(execution.projectId,{
      id:randomUUID(),service:projectionService,operationName:intentOperation,idempotencyKey:intentKey(execution.id,sink.id,sinks.length),
      payloadHash:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
      ...payload,createdAt:new Date().toISOString(),
    })
  }
}

export async function recoverCanvasProjections(pool:Pool,projectId?:string){
  const {rows}=await pool.query<{id:string;project_id:string;execution_id:string;actor_id:string;sink_id:string;failures:number}>(`
    SELECT i.id,j.project_id,j.execution_id,j.actor_id,i.payload->>'sinkId' AS sink_id,coalesce((i.payload->>'failures')::int,0) AS failures
    FROM operation_journal i
    JOIN server_workflow_jobs j ON j.project_id=i.project_id AND j.execution_id=coalesce(i.payload->>'executionId',i.idempotency_key) AND j.state IN ('completed','failed','cancelled','outcome_unknown')
    JOIN workflow_executions e ON e.project_id=j.project_id AND e.id=j.execution_id AND e.status IN ('succeeded','failed','cancelled','paused')
    WHERE i.service=$1 AND i.operation_name=$2 AND i.state IN ('prepared','retry')
      AND ($3::text IS NULL OR j.project_id=$3)
      AND (i.state='prepared' OR (i.payload->>'retryAt')::timestamptz<=now())
      AND (e.status='succeeded' OR (SELECT count(*) FROM jsonb_array_elements(e.payload->'definitionSnapshot'->'nodes') n
        WHERE n->>'type' IN ('ai.image.generate@1','ai.text.generate@1'))>1)
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(e.payload->'definitionSnapshot'->'edges') edge
        JOIN jsonb_array_elements(e.payload->'nodeRuns') nr ON nr->>'nodeId'=edge->'from'->>'nodeId' AND nr->>'status'='succeeded'
        JOIN workflow_output_slots s ON s.project_id=e.project_id AND s.execution_id=e.id AND s.node_run_id=nr->>'id'
          AND s.attempt=(nr->>'attempts')::int AND s.port_id=edge->'from'->>'portId'
        WHERE edge->>'relationType'='data' AND edge->'to'->>'nodeId'=i.payload->>'sinkId'
          AND edge->'to'->>'portId'='image' AND s.item_index=0 AND s.data_type='material.image@1' AND s.material_id IS NOT NULL)
    ORDER BY i.updated_at,i.id LIMIT $4`,[projectionService,intentOperation,projectId??null,batchSize])
  for(const intent of rows){
    try{
      await withTransaction(pool,async({client})=>{
        await client.query("SET LOCAL lock_timeout='2s'")
        await projectCanvasOutput(pool,client,intent.project_id,intent.execution_id,intent.actor_id,undefined,intent.sink_id)
      })
    }catch(error){
      const cause=error instanceof PersistenceError?error.cause:error
      const permanent=cause instanceof IdentityError&&[401,403,404,409].includes(cause.status)
      const failures=intent.failures+1
      const exhausted=permanent||failures>=maxFailures
      const reason=permanent&&cause instanceof IdentityError?(cause.status===409?'target_conflict':'output_unavailable'):'projection_unavailable'
      await pool.query(`UPDATE operation_journal SET state=$2,updated_at=now(),
        payload=payload||jsonb_build_object('failures',$3::int,'reason',$4::text,'retryAt',now()+$5::int*interval '1 second')
        WHERE id=$1 AND state IN ('prepared','retry') AND coalesce((payload->>'failures')::int,0)=$6`,
      [intent.id,exhausted?'failed':'retry',failures,reason,2**failures,intent.failures])
      console.warn(JSON.stringify({event:'workflow.canvas-projection.recovery',executionId:intent.execution_id,sinkNodeId:intent.sink_id,reason,exhausted}))
    }
  }
}

export async function canvasProjectionStatus(client:Pick<Pool,'query'>,projectId:string,canvasId:string,executionId:string){
  const run=(await client.query<{payload:WorkflowExecution}>(
    'SELECT payload FROM workflow_executions WHERE project_id=$1 AND id=$2',[projectId,executionId])).rows[0]?.payload
  const definition=run?.definitionSnapshot as PersistedWorkflowDefinition|undefined
  const sinks=definition?getCanvasOutputNodes(definition):[]
  if(!run||!sinks.length)return {status:'pending',objectId:null,items:[]}
  const graph=definition as WorkflowDefinitionV2
  const receipts=await client.query<{id:string;idempotency_key:string;result_snapshot:{objectId:string|null;outputId:string;sinkNodeId?:string}}>(`
    SELECT id,idempotency_key,result_snapshot FROM command_receipts WHERE project_id=$1 AND service=$2 AND operation_name=$3
      AND starts_with(idempotency_key,$4||':') AND result_snapshot->>'canvasId'=$5`,[projectId,projectionService,publishOperation,executionId,canvasId])
  const failures=await client.query<{sink_id:string;reason:string}>(`SELECT payload->>'sinkId' AS sink_id,payload->>'reason' AS reason
    FROM operation_journal WHERE project_id=$1 AND service=$2 AND operation_name=$3
      AND coalesce(payload->>'executionId',idempotency_key)=$4 AND state='failed' AND payload->>'canvasId'=$5`,
    [projectId,projectionService,intentOperation,executionId,canvasId])
  const slots=await client.query<{output_id:string;node_run_id:string;port_id:string;attempt:number}>(`SELECT output_id,node_run_id,port_id,attempt
    FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND data_type='material.image@1' AND item_index=0`,[projectId,executionId])
  const items=sinks.flatMap(sink=>{
    const target=readCanvasOutputStrategy(sink.parameters)
    if(!target||target.canvasId!==canvasId)return []
    const edge=graph.edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===sink.id&&edge.to.portId==='image')
    const source=run.nodeRuns.find(node=>node.nodeId===edge?.from.nodeId)
    const slot=slots.rows.find(slot=>slot.node_run_id===source?.id&&slot.attempt===source.attempts&&slot.port_id===edge?.from.portId)
    const receipt=receipts.rows.find(row=>row.result_snapshot.sinkNodeId===sink.id||
      Boolean(slot&&row.idempotency_key===`${executionId}:${sink.id}:${slot.output_id}`))
    const failure=failures.rows.find(row=>row.sink_id===sink.id)
    const terminal=['succeeded','failed','cancelled','paused'].includes(run.status)
    const status=receipt?(receipt.result_snapshot.objectId?'projected':'history'):
      failure?(failure.reason==='target_conflict'?'conflict':'failed'):terminal&&!slot?'unavailable':'pending'
    const objectId=receipt?.result_snapshot.objectId??null
    return [{executionId,sinkNodeId:sink.id,sourceNodeRunId:source?.id??null,outputId:slot?.output_id??null,
      targetCanvasObjectId:objectId??target.targetId??null,objectId,projectionReceipt:receipt?.id??null,status}]
  })
  const first=items.length===1?items[0]:undefined
  return {status:first?.status??'pending',objectId:first?.objectId??null,items}
}

/** Project a committed output from a successful Run. Repeating the command never dispatches work. */
export async function projectCanvasOutput(pool:Pool,client:PoolClient,projectId:string,executionId:string,actorId:string,canvasId?:string,sinkNodeId?:string){
  const unavailable=()=>new IdentityError('NOT_FOUND','Canvas Workflow output is unavailable.',404)
  const conflict=()=>new IdentityError('VALIDATION','Canvas output target changed. The result remains in Run history.',409)
  const repos=createPostgresRepositories(pool,{client})
  const active=await client.query("SELECT 1 FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actorId])
  if(!active.rowCount)throw unavailable()
  const role=await new AuthorizationService().authorizeProject(client,actorId,projectId,'canvas.write',true)
  const row=(await client.query<{execution:WorkflowExecution;actor_id:string}>(`SELECT e.payload execution,j.actor_id
    FROM workflow_executions e JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id
    WHERE e.project_id=$1 AND e.id=$2`,[projectId,executionId])).rows[0]
  if(!row||role!=='owner'&&row.actor_id!==actorId)throw unavailable()
  const run=row.execution, definition=run.definitionSnapshot as PersistedWorkflowDefinition
  const sinks=getCanvasOutputNodes(definition)
  const sink=sinkNodeId?sinks.find(item=>item.id===sinkNodeId):sinks.length===1?sinks[0]:undefined
  const partial=hasMultipleGenerators(definition)&&['failed','cancelled','paused'].includes(run.status)
  if(!sink||(run.status!=='succeeded'&&!partial))throw unavailable()
  const target=readCanvasOutputStrategy(sink.parameters)
  if(!target||canvasId!==undefined&&target.canvasId!==canvasId)throw unavailable()
  const edge=(definition as WorkflowDefinitionV2).edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===sink.id&&edge.to.portId==='image')
  const source=run.nodeRuns.find(node=>node.nodeId===edge?.from.nodeId&&node.status==='succeeded')
  if(!edge||!source)throw unavailable()

  const output=(await client.query<{output_id:string;material_id:string;media_type:string;uri:string;simulation:boolean}>(`SELECT s.output_id,s.material_id,s.media_type,m.uri,s.simulation
    FROM workflow_output_slots s
    JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
      AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
    JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id
    WHERE s.project_id=$1 AND s.execution_id=$2 AND s.node_run_id=$3 AND s.attempt=$4 AND s.port_id=$5
      AND s.item_index=0 AND s.data_type='material.image@1' AND m.payload->>'storageState' IN ('verified','referenced')`,
  [projectId,executionId,source.id,source.attempts,edge.from.portId])).rows[0]
  if(!output)throw unavailable()
  const key=`${executionId}:${sink.id}:${output.output_id}`
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,key])
  const intent=(await client.query<{id:string;payload:{canvasId:string;sinkId:string;canvasRevision?:number;lifetime?:string}}>(
    'SELECT id,payload FROM operation_journal WHERE project_id=$1 AND service=$2 AND operation_name=$3 AND idempotency_key=$4',
    [projectId,projectionService,intentOperation,intentKey(executionId,sink.id,sinks.length)])).rows[0]
  if(partial&&!intent)throw unavailable()
  if(intent&&(intent.payload.canvasId!==target.canvasId||intent.payload.sinkId!==sink.id))throw unavailable()
  const complete=async()=>{
    if(intent)await client.query("UPDATE operation_journal SET state='completed',updated_at=now() WHERE id=$1 AND state<>'completed'",[intent.id])
  }
  const previous=await repos.journal.findReceipt(projectId,projectionService,publishOperation,key)
  if(previous){
    await complete()
    return previous.result_snapshot
  }
  let objectId:string|null=null
  if(target.strategy!=='history'){
    const canvasService=new ServerModeService(repos)
    const lock=await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,target.canvasId])
    if(!lock.rowCount)throw conflict()
    const canvas=await canvasService.canvas(projectId,target.canvasId)
    const existing=canvas.objects.find(object=>object.id===target.targetId)
    // The locked document revision also detects deletion followed by reuse of the
    // same object ID and revision. Legacy runs preserve their original CAS.
    if(target.strategy==='target'&&(!existing||existing.revision!==target.targetRevision||
      (intent&&(intent.payload.lifetime?intent.payload.lifetime!==projectionLifetime(existing):intent.payload.canvasRevision!==canvas.document.revision))||!['image','result'].includes(existing.kind)))
      throw conflict()
    const digest=createHash('sha256').update(key).digest('hex')
    objectId=existing?.id??`workflow-${digest.slice(0,32)}`
    if(!existing&&canvas.objects.some(object=>object.id===objectId))throw conflict()
    const anchor=canvas.objects.find(object=>object.id===sink.id)
    const x=anchor?anchor.position.x+anchor.size.width+48:80
    const y=anchor?.position.y??80
    const fields=existing?.content&&typeof existing.content==='object'&&!Array.isArray(existing.content)?existing.content:{}
    const object:CanvasObject={
      id:objectId,projectId,documentId:target.canvasId,kind:'image',
      position:existing?.position??{x,y},size:existing?.size??{width:320,height:320},references:existing?.references??[],
      revision:existing?.revision??1,source:{kind:'workflow',workflowExecutionId:run.id,taskRunId:run.taskRunId},
      content:{...fields,name:typeof fields.name==='string'?fields.name:'Workflow 图片',result:true,
        material:{id:output.material_id,uri:output.uri,mediaType:output.media_type,mock:output.simulation},
        workflowOutput:{executionId:run.id,definitionId:run.workflowDefinitionId,definitionRevision:run.workflowRevision,nodeRunId:source.id,sinkNodeId:sink.id,outputId:output.output_id}},
    }
    await canvasService.applyCanvas(projectId,target.canvasId,canvas.document.revision,{upsert:[object],deleteIds:[]})
  }
  const receiptId=randomUUID()
  const resultSnapshot={executionId,sinkNodeId:sink.id,sourceNodeRunId:source.id,canvasId:target.canvasId,objectId,
    targetCanvasObjectId:objectId,outputId:output.output_id,projectionReceipt:receiptId,status:objectId?'projected':'history'}
  await repos.journal.recordReceipt(projectId,{
    id:receiptId,service:projectionService,operationName:publishOperation,idempotencyKey:key,payloadHash:createHash('sha256').update(key).digest('hex'),
    resultSnapshot,committedAt:new Date().toISOString(),actorId,
  })
  await complete()
  return resultSnapshot
}
