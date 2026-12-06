import {isLegacyPrivateAdmission} from './legacy-private-admission.ts'
import type {WorkflowExecutionSnapshot} from './persistence.ts'
import {IdentityError} from '../identity/service.ts'
import {authorizeWorkflowActor} from '../authorization/policy.ts'
import {productionDispatchAllowed,reserveBatchDispatch} from '../production-plans/batch-budget.ts'
import { CanvasOutputRepository } from './canvas-output-repository.ts'
import type { CanvasOutputExecutionV1 } from './canvas-output-inputs.ts'
import { publishBoundImage } from './bound-images.ts'
import {hasMultipleGenerators} from './generation-policy.ts'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { createPostgresRepositories, PersistenceError, withTransaction, type DbExecutor } from '../../persistence/postgres.ts'
import type { WorkflowExecution, TaskRun } from '../../../../src/infrastructure/repository/domain.ts'
import type { WorkflowJob } from './persistence.ts'
import { isCanvasImageSource, isCanvasOutputGenerator, NodeExecutionError, type ExecutorBinding, type PortValues, type NodeErrorClass, type WorkflowModelResult } from './executor.ts'
import {isAssetImageSource} from './asset-image-source.ts'
import { prepareOutputOperation, publishInlineOutputs,createOutputManifest,outputDigest } from './outputs.ts'

export class WorkflowLeaseLost extends Error {}
export type Attempt = { node_run_id:string; attempt:number; state:string; inputs:PortValues; outputs:PortValues|null; executor_version:string; fencing_token:string }
export async function workflowEvent(tx:DbExecutor,job:WorkflowJob,type:string):Promise<void> {
  await tx.query('INSERT INTO server_workflow_job_events(id,project_id,job_id,event_type,payload) VALUES($1,$2,$3,$4,$5)',[randomUUID(),job.project_id,job.id,type,{fencingToken:String(job.fencing_token)}])
}
async function load(tx:DbExecutor,job:WorkflowJob) {
  const row=(await tx.query<{payload:WorkflowExecution;revision:number}>('SELECT payload,revision FROM workflow_executions WHERE project_id=$1 AND id=$2 FOR UPDATE',[job.project_id,job.execution_id])).rows[0]
  if(!row)throw new NodeExecutionError('graph_contract')
  return row
}
async function save(pool:Pool,tx:DbExecutor,job:WorkflowJob,execution:WorkflowExecution,revision:number) {
  // Caller owns the job row lock. All node commits serialize only for this short transaction.
  const repos=createPostgresRepositories(pool,{client:tx as import('pg').PoolClient})
  await repos.workflows.saveExecution(job.project_id,execution,revision)
  const task=(await tx.query<{payload:TaskRun}>('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2 FOR UPDATE',[job.project_id,execution.taskRunId])).rows[0]?.payload
  if(!task || ['succeeded','failed','cancelled'].includes(task.status))throw new NodeExecutionError('graph_contract')
  const status=execution.status==='paused'?'paused':execution.status==='running'?'running':execution.status==='pending'?'pending':execution.status
  if(status==='awaiting_review'||status==='needs_revision')throw new NodeExecutionError('graph_contract')
  await repos.tasks.saveRun(job.project_id,{...task,status,startedAt:task.startedAt??new Date().toISOString(),completedAt:execution.completedAt,error:execution.status==='failed'?'WORKFLOW_FAILED':task.error})
}
async function terminalize(pool:Pool,tx:DbExecutor,job:WorkflowJob,status:'succeeded'|'failed'|'cancelled'|'paused') {
  if(status==='succeeded')await authorizeJobActor(tx,job)
  const row=await load(tx,job),e=row.payload
  if(['succeeded','failed','cancelled'].includes(e.status))throw new NodeExecutionError('graph_contract')
  if(e.status==='pending' && status!=='cancelled'){e.status='running';await save(pool,tx,job,e,row.revision);row.revision++}
  const now=new Date().toISOString()
  if(status==='succeeded'&&!e.nodeRuns.every(n=>n.status==='succeeded'))throw new NodeExecutionError('graph_contract')
  e.status=status;e.completedAt=status==='paused'?null:now
  if(status==='failed'||status==='cancelled') {
    e.nodeRuns=e.nodeRuns.map(n=>['pending','running','awaiting_review'].includes(n.status)?{...n,status:'cancelled',error:n.error??(status==='failed'&&hasMultipleGenerators(e.definitionSnapshot)?'dependency_failed':status==='cancelled'?'cancelled':null)}:n)
    await tx.query("UPDATE workflow_node_attempts SET state='cancelled',completed_at=now(),error_class='cancelled' WHERE project_id=$1 AND execution_id=$2 AND state='running'",[job.project_id,job.execution_id])
    await tx.query("UPDATE workflow_output_operations o SET state='retained',updated_at=now() WHERE o.project_id=$1 AND o.execution_id=$2 AND o.state<>'published' AND EXISTS(SELECT 1 FROM workflow_node_attempts a WHERE a.project_id=o.project_id AND a.node_run_id=o.node_run_id AND a.attempt=o.attempt AND a.state IN ('cancelled','failed'))",[job.project_id,job.execution_id])
  }
  if(status==='paused'&&hasMultipleGenerators(e.definitionSnapshot)){
    const unresolved=await tx.query<{node_run_id:string;state:string}>(
      "SELECT node_run_id,state FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND state IN ('running','outcome_unknown')",
      [job.project_id,job.execution_id])
    for(const node of e.nodeRuns){
      if(node.status==='pending')node.error='blocked_by_recovery'
      if(node.status==='running')node.error=unresolved.rows.some(attempt=>attempt.node_run_id===node.id&&attempt.state==='outcome_unknown')
        ?'outcome_unknown':'blocked_by_recovery'
    }
  }
  await save(pool,tx,job,e,row.revision)
  if(status==='succeeded'&&e.definitionSnapshot.nodes.some(node=>
    'registryVersion' in node&&isCanvasOutputGenerator(node)&&e.nodeRuns.some(run=>run.nodeId===node.id))){
    // A cancelled Run may already have published a slot. Only a successful
    // terminal transaction may make that slot part of an Output's history.
    const {rows:[snapshot]}=await tx.query<{canvasOutput:CanvasOutputExecutionV1}>(
      "SELECT payload->'canvasOutput' AS \"canvasOutput\" FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2",
      [job.project_id,job.execution_id])
    const output=snapshot?.canvasOutput
    const node=output&&e.nodeRuns.find(run=>run.nodeId===output.nodeId)
    if(!output||output.version!==1||!node||e.nodeRuns.length!==1)throw new NodeExecutionError('graph_contract')
    const {rows:[slot]}=await tx.query<{output_id:string}>(`SELECT output_id FROM workflow_output_slots
      WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND attempt=$4 AND port_id=$5 AND item_index=0`,
    [job.project_id,job.execution_id,node.id,node.attempts,output.resultPortId])
    if(!slot)throw new NodeExecutionError('output_validation')
    await new CanvasOutputRepository(tx,job.project_id,output.canvasId).publish({
      id:output.instanceId,executionId:job.execution_id,outputId:slot.output_id,selectionRevision:output.selectionRevision,keepSelection:output.keepSelection,
    })
  }
  const state=status==='succeeded'?'completed':status==='paused'?'outcome_unknown':status
  await tx.query('UPDATE server_workflow_jobs SET state=$3,recovery_state=$4,lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE project_id=$1 AND id=$2',[job.project_id,job.id,state,status==='paused'?'outcome_unknown':'ready'])
  await workflowEvent(tx,job,state)
}
/** Called under the existing queue recovery transaction and job row lock. */
/** Keep uncertain provider dispatches visible for reconciliation without releasing their reservation. */
async function reconcileUnknownModelDispatches(tx:DbExecutor,job:WorkflowJob){
  await tx.query(`UPDATE agent_invocations i SET
    status='outcome_unknown',completed_at=now(),
    payload=i.payload || jsonb_build_object('status','outcome_unknown','completedAt',now(),'error','outcome_unknown')
    FROM workflow_node_attempts a JOIN workflow_output_operations o
      ON o.project_id=a.project_id AND o.node_run_id=a.node_run_id AND o.attempt=a.attempt
    WHERE i.project_id=$1 AND a.project_id=$1 AND a.execution_id=$2
      AND a.state='outcome_unknown' AND i.id=o.operation_id
      AND i.status='pending' AND i.payload->>'name' IN ('workflow.d2.text.stub','workflow.d2.text.tokenbox','workflow.d2.image.tokenbox')`,[job.project_id,job.execution_id])
}

export async function recoverWorkflowCheckpoint(pool:Pool,tx:DbExecutor,job:WorkflowJob):Promise<boolean> {
  const modern=await tx.query("SELECT 1 FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2 AND payload ? 'executionPlan'",[job.project_id,job.execution_id])
  if(!modern.rowCount)return false
  const unresolved=await tx.query("SELECT 1 FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND state IN ('running','outcome_unknown')",[job.project_id,job.execution_id])
  const recoverable=await tx.query(`SELECT 1 FROM workflow_node_attempts a JOIN workflow_output_operations o ON o.project_id=a.project_id AND o.node_run_id=a.node_run_id AND o.attempt=a.attempt WHERE a.project_id=$1 AND a.execution_id=$2 AND a.state='running' AND o.state IN ('frozen','staged') AND o.staging_payload IS NOT NULL`,[job.project_id,job.execution_id])
  const unknown=await tx.query(`SELECT 1 FROM workflow_node_attempts a WHERE a.project_id=$1 AND a.execution_id=$2 AND (a.state='outcome_unknown' OR (a.state='running' AND NOT EXISTS(SELECT 1 FROM workflow_output_operations o WHERE o.project_id=a.project_id AND o.node_run_id=a.node_run_id AND o.attempt=a.attempt AND o.state IN ('frozen','staged') AND o.staging_payload IS NOT NULL)))`,[job.project_id,job.execution_id])
  if(recoverable.rowCount&&!unknown.rowCount){await tx.query("UPDATE server_workflow_jobs SET state='queued',lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1",[job.id]);await workflowEvent(tx,job,'output_recovery_queued');return true}
  if(unresolved.rowCount || job.recovery_state==='outcome_unknown') {
    await tx.query("UPDATE workflow_node_attempts a SET state='outcome_unknown',error_class='outcome_unknown' WHERE project_id=$1 AND execution_id=$2 AND state='running' AND NOT EXISTS(SELECT 1 FROM workflow_output_operations o WHERE o.project_id=a.project_id AND o.node_run_id=a.node_run_id AND o.attempt=a.attempt AND o.state IN ('frozen','staged','recovery_blocked') AND o.manifest_state='frozen' AND o.staging_payload IS NOT NULL)",[job.project_id,job.execution_id])
    await reconcileUnknownModelDispatches(tx,job)
    // An unresolved dispatch takes precedence over a cancellation request.
    await terminalize(pool,tx,job,'paused')
  } else if(job.cancel_requested_at)await terminalize(pool,tx,job,'cancelled')
  else {await tx.query("UPDATE server_workflow_jobs SET state='queued',lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE project_id=$1 AND id=$2",[job.project_id,job.id]);await workflowEvent(tx,job,'requeued')}
  return true
}
export class WorkflowStateRepository {
  private readonly pool:Pool
  constructor(pool:Pool){this.pool=pool}
  private async lock(tx:DbExecutor,job:WorkflowJob,workerId:string):Promise<WorkflowJob> {
    const row=(await tx.query<WorkflowJob>("SELECT * FROM server_workflow_jobs WHERE project_id=$1 AND id=$2 AND state='running' AND lease_owner=$3 AND fencing_token=$4 AND lease_expires_at>now() FOR UPDATE",[job.project_id,job.id,workerId,job.fencing_token])).rows[0]
    if(!row)throw new WorkflowLeaseLost()
    return row
  }
  async read(job:WorkflowJob){
    const row=(await this.pool.query<{payload:WorkflowExecution}>('SELECT payload FROM workflow_executions WHERE project_id=$1 AND id=$2',[job.project_id,job.execution_id])).rows[0]
    if(!row)throw new NodeExecutionError('graph_contract')
    const attempts=(await this.pool.query<Attempt>('SELECT * FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2',[job.project_id,job.execution_id])).rows
    return {execution:row.payload,attempts}
  }
  async control(job:WorkflowJob,workerId:string):Promise<boolean>{return withTransaction(this.pool,async({client})=>Boolean((await this.lock(client,job,workerId)).cancel_requested_at))}
  async outputOperationId(job:WorkflowJob,nodeRunId:string,attempt:number):Promise<string>{
    const row=(await this.pool.query<{operation_id:string}>('SELECT operation_id FROM workflow_output_operations WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND attempt=$4',[job.project_id,job.execution_id,nodeRunId,attempt])).rows[0]
    if(!row)throw new NodeExecutionError('graph_contract')
    return row.operation_id
  }
  async claimOutputRecovery(job:WorkflowJob,workerId:string,nodeRunId:string){
    return withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId)
      const claimed=await client.query<{staging_payload:{outputs:PortValues;media:import('./output-staging.ts').MediaEntry[]};recovery_epoch:number}>(`UPDATE workflow_output_operations o SET recovery_owner=$4,recovery_fencing_token=$5,recovery_epoch=recovery_epoch+1,recovery_lease_expires_at=$6 WHERE o.project_id=$1 AND o.execution_id=$2 AND o.node_run_id=$3 AND o.state IN ('frozen','staged') AND o.manifest_state='frozen' AND o.staging_payload IS NOT NULL AND (o.recovery_owner IS NULL OR o.recovery_lease_expires_at<=now() OR (o.recovery_owner=$4 AND o.recovery_fencing_token=$5)) AND EXISTS(SELECT 1 FROM workflow_node_attempts a WHERE a.project_id=o.project_id AND a.node_run_id=o.node_run_id AND a.attempt=o.attempt AND a.state='running' AND a.fencing_token=o.original_attempt_token) RETURNING staging_payload,recovery_epoch`,[job.project_id,job.execution_id,nodeRunId,workerId,job.fencing_token,current.lease_expires_at])
      if(!claimed.rowCount)throw new WorkflowLeaseLost()
      return {...claimed.rows[0]!,cancelled:Boolean(current.cancel_requested_at)}
    })
  }
  async verifyRecoveredOutput(job:WorkflowJob,workerId:string,nodeRunId:string,epoch:number,payload:{outputs:PortValues;media:import('./output-staging.ts').MediaEntry[]}){
    await withTransaction(this.pool,async({client})=>{
      await this.lock(client,job,workerId)
      const r=await client.query("UPDATE workflow_output_operations SET state='staged',staging_payload=$7,updated_at=now() WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND recovery_owner=$4 AND recovery_fencing_token=$5 AND recovery_epoch=$6 AND recovery_lease_expires_at>now() AND state IN ('frozen','staged')",[job.project_id,job.execution_id,nodeRunId,workerId,job.fencing_token,epoch,payload])
      if(r.rowCount!==1)throw new WorkflowLeaseLost()
    })
  }
  async renewOutputRecovery(job:WorkflowJob,workerId:string){
    await this.pool.query("UPDATE workflow_output_operations o SET recovery_lease_expires_at=j.lease_expires_at FROM server_workflow_jobs j WHERE j.id=$1 AND j.project_id=$2 AND j.state='running' AND j.lease_owner=$3 AND j.fencing_token=$4 AND j.lease_expires_at>now() AND o.project_id=j.project_id AND o.execution_id=j.execution_id AND o.recovery_owner=$3 AND o.recovery_fencing_token=$4 AND o.state IN ('frozen','staged')",[job.id,job.project_id,workerId,job.fencing_token])
  }
  async reserveModelDispatch(job:WorkflowJob,workerId:string,nodeRunId:string,operationId:string,limit:number|null,provider:'stub'|'tokenbox'='stub',kind:'text'|'image'='text',tokens=0){
    await withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId)
      if(current.cancel_requested_at)throw new NodeExecutionError('cancelled')
      await authorizeJobActor(client,job)
      const {payload:execution}=await load(client,job)
      if(!await productionDispatchAllowed(client,job.project_id,execution.taskRunId))throw new NodeExecutionError('cancelled')
      const taskRun=(await client.query<{task_id:string}>('SELECT task_id FROM task_runs WHERE project_id=$1 AND id=$2',[job.project_id,execution.taskRunId])).rows[0]
      const operation=(await client.query<{attempt:number}>("SELECT attempt FROM workflow_output_operations WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND operation_id=$4 AND original_attempt_token=$5 AND manifest_state='open'",[job.project_id,job.execution_id,nodeRunId,operationId,job.fencing_token])).rows[0]
      if(!taskRun||!operation)throw new NodeExecutionError('graph_contract')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['workflow-d2:'+job.project_id])
      const names=kind==='image'?['workflow.d2.image.tokenbox']:['workflow.d2.text.stub','workflow.d2.text.tokenbox']
      const node=execution.nodeRuns.find(run=>run.id===nodeRunId)
      if(!node||node.status!=='running'||node.attempts!==operation.attempt)throw new NodeExecutionError('graph_contract')
      const count=(await client.query<{total:number}>(`
        SELECT count(*)::int total FROM agent_invocations
        WHERE project_id=$1 AND payload->>'name'=ANY($2::text[])
          AND coalesce(payload->>'error','') NOT IN ('model_calls_disabled','model_concurrency_limit')
      `,[job.project_id,names])).rows[0]!
      const prior=await client.query(`
        SELECT 1 FROM agent_invocations i
        LEFT JOIN workflow_output_operations o ON o.project_id=i.project_id AND o.operation_id=i.id
        LEFT JOIN workflow_node_runs n ON n.project_id=i.project_id AND n.execution_id=$3
          AND n.id=coalesce(o.node_run_id,i.payload->'input'->>'nodeRunId')
        WHERE i.project_id=$1 AND i.payload->>'name'=ANY($2::text[])
          AND (CASE WHEN $6='image'
            THEN (coalesce(o.execution_id,i.payload->'input'->>'executionId')=$3 AND n.node_id=$4)
              OR (i.task_run_id=$5 AND n.id IS NULL)
            ELSE i.task_run_id=$5 END)
        LIMIT 1
      `,[job.project_id,names,job.execution_id,node.nodeId,execution.taskRunId,kind])
      if(prior.rowCount)throw new NodeExecutionError('outcome_unknown')
      if(limit!==null&&count.total>=limit)throw new NodeExecutionError('definitive')
      const now=new Date().toISOString()
      await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,{
        id:operationId,projectId:job.project_id,taskId:taskRun.task_id,taskRunId:execution.taskRunId,
        kind:'model',name:`workflow.d2.${kind}.${provider}`,status:'pending',provider,startedAt:now,completedAt:null,
        input:{executionId:job.execution_id,nodeId:node.nodeId,nodeRunId,attempt:operation.attempt,operationId,simulation:provider==='stub'},
      })
      await reserveBatchDispatch(this.pool,client,job.project_id,execution.taskRunId,operationId,kind,tokens).catch(error=>{
        if(error instanceof Error&&error.message.startsWith('BATCH_DISPATCH_'))throw new NodeExecutionError('definitive')
        throw error
      })
    }).catch((error: unknown) => {
      // Preserve a known pre-dispatch denial. Storage failures remain uncertain.
      if (error instanceof PersistenceError &&
          (error.cause instanceof NodeExecutionError || error.cause instanceof WorkflowLeaseLost)) throw error.cause
      throw error
    })
  }
  private async finishModelDispatch(client:import('pg').PoolClient,job:WorkflowJob,nodeRunId:string,result:WorkflowModelResult|null,status:'failed'|'outcome_unknown'|'succeeded',error?:string){
    const row=(await client.query<{payload:Record<string,unknown>}>("SELECT payload FROM agent_invocations WHERE project_id=$1 AND status='pending' AND payload->>'name' IN ('workflow.d2.text.stub','workflow.d2.text.tokenbox','workflow.d2.image.tokenbox') AND payload->'input'->>'executionId'=$2 AND payload->'input'->>'nodeRunId'=$3 FOR UPDATE",[job.project_id,job.execution_id,nodeRunId])).rows[0]
    if(!row)return
    await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,{
      ...row.payload,...(result??{}),status,completedAt:new Date().toISOString(),...(error?{error}:{}),
    })
  }
  async stageInline(job:WorkflowJob,workerId:string,nodeRunId:string,outputs:PortValues,modelResult?:WorkflowModelResult){
    await withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId);if(current.cancel_requested_at)throw new NodeExecutionError('cancelled')
      const attempt=(await client.query<{binding:ExecutorBinding}>('SELECT binding FROM workflow_node_attempts WHERE project_id=$1 AND node_run_id=$2 AND fencing_token=$3 AND state=\'running\'',[job.project_id,nodeRunId,job.fencing_token])).rows[0]
      if(!attempt)throw new WorkflowLeaseLost()
      const manifest=createOutputManifest(attempt.binding.manifest.outputs,outputs,isCanvasImageSource(attempt.binding)||isAssetImageSource(attempt.binding))
      const r=await client.query("UPDATE workflow_output_operations SET manifest_state='frozen',manifest=$4,manifest_digest=$5,staging_payload=$6,state='staged',updated_at=now() WHERE project_id=$1 AND node_run_id=$2 AND original_attempt_token=$3 AND manifest_state='open'",[job.project_id,nodeRunId,job.fencing_token,manifest,outputDigest(manifest),{outputs,media:[],digest:outputDigest(outputs)}]);if(r.rowCount!==1)throw new NodeExecutionError('graph_contract')
      if(modelResult)await this.finishModelDispatch(client,job,nodeRunId,modelResult,'succeeded')
    })
  }
  async notePreDispatchFailure(job:WorkflowJob,workerId:string,nodeId:string,error:NodeErrorClass){
    await withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId)
      if(current.cancel_requested_at)return
      const {payload:execution,revision}=await load(client,job)
      const node=execution.nodeRuns.find(run=>run.nodeId===nodeId&&run.status==='pending')
      if(node){
        node.error=error
        await save(this.pool,client,job,execution,revision)
      }
    })
  }
  async begin(job:WorkflowJob,workerId:string,nodeRunId:string,binding:ExecutorBinding,inputs:PortValues):Promise<number>{
    return withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId)
      if(current.cancel_requested_at)throw new NodeExecutionError('cancelled')
      await authorizeJobActor(client,job)
      const row=await load(client,job),e=row.payload,n=e.nodeRuns.find(n=>n.id===nodeRunId)
      if(!n||n.status!=='pending'||!['pending','running'].includes(e.status))throw new NodeExecutionError('graph_contract')
      if(!hasMultipleGenerators(e.definitionSnapshot)&&e.nodeRuns.some(n=>n.status==='failed'))throw new NodeExecutionError('definitive')
      n.status='running';e.status='running'
      await save(this.pool,client,job,e,row.revision)
      await client.query("INSERT INTO workflow_node_attempts(project_id,execution_id,node_run_id,attempt,executor_version,binding,inputs,state,fencing_token) VALUES($1,$2,$3,$4,$5,$6,$7,'running',$8)",[job.project_id,job.execution_id,n.id,n.attempts,binding.executorVersion,binding,inputs,job.fencing_token])
      await prepareOutputOperation(client,{projectId:job.project_id,executionId:job.execution_id,nodeRunId:n.id,attempt:n.attempts,token:String(job.fencing_token),binding:binding as unknown as import('../../../../src/infrastructure/repository/contract.ts').Json,inputs})
      await client.query("UPDATE server_workflow_jobs SET recovery_state='outcome_unknown' WHERE project_id=$1 AND id=$2",[job.project_id,job.id])
      await workflowEvent(client,job,'node_dispatch_intent')
      return n.attempts
    })
  }
  async commit(job:WorkflowJob,workerId:string,nodeRunId:string,outputs:PortValues|null,error:NodeErrorClass|null,recovery=false,modelResult?:WorkflowModelResult):Promise<void>{
    try{await withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId),row=await load(client,job),e=row.payload,n=e.nodeRuns.find(n=>n.id===nodeRunId)
      if(!n||n.status!=='running')throw new NodeExecutionError('graph_contract')
      let originalToken=String(job.fencing_token)
      if(recovery){
        if(e.status==='paused')e.status='running'
        const operation=(await client.query<{original_attempt_token:string}>(`SELECT o.original_attempt_token FROM workflow_output_operations o JOIN workflow_node_attempts a ON a.project_id=o.project_id AND a.node_run_id=o.node_run_id AND a.attempt=o.attempt WHERE o.project_id=$1 AND o.node_run_id=$2 AND o.attempt=$3 AND o.state IN ('frozen','staged') AND o.recovery_owner=$4 AND o.recovery_fencing_token=$5 AND o.recovery_lease_expires_at>now() AND a.state='running' AND a.fencing_token=o.original_attempt_token FOR UPDATE OF o`,[job.project_id,n.id,n.attempts,workerId,job.fencing_token])).rows[0]
        if(!operation)throw new WorkflowLeaseLost();originalToken=String(operation.original_attempt_token)
      }
      const status=error==='outcome_unknown'?'outcome_unknown':current.cancel_requested_at||error==='cancelled'?'cancelled':error?'failed':'succeeded'
      if(status==='succeeded') {
        await authorizeJobActor(client,job)
        if(!outputs)throw new NodeExecutionError('output_validation')
        await publishInlineOutputs(client,{projectId:job.project_id,executionId:job.execution_id,nodeRunId:n.id,attempt:n.attempts,token:originalToken,outputs})
        if(e.definitionSnapshot.nodes.some(item=>item.id===n.nodeId&&item.type==='ai.image.generate@1'&&
          !('registryVersion' in item&&isCanvasOutputGenerator(item))))
          await publishBoundImage(this.pool,client,e,n)
      }
      const updated=await client.query("UPDATE workflow_node_attempts SET state=$5,outputs=$6,error_class=$7,completed_at=CASE WHEN $5='outcome_unknown' THEN NULL ELSE now() END WHERE project_id=$1 AND node_run_id=$2 AND attempt=$3 AND fencing_token=$4 AND state='running' RETURNING attempt",[job.project_id,n.id,n.attempts,originalToken,status,status==='succeeded'?outputs:null,error])
      if(!updated.rowCount)throw new WorkflowLeaseLost()
      if(status==='succeeded')await this.finishModelDispatch(client,job,nodeRunId,modelResult??null,'succeeded')
      if(status!=='succeeded'&&(modelResult||error))await this.finishModelDispatch(client,job,nodeRunId,modelResult??null,status==='outcome_unknown'?'outcome_unknown':'failed',error??status)
      if(status==='cancelled'||status==='failed')await client.query("UPDATE workflow_output_operations SET state='retained',updated_at=now() WHERE project_id=$1 AND node_run_id=$2 AND attempt=$3 AND state<>'published'",[job.project_id,n.id,n.attempts])
      if(status!=='outcome_unknown')n.status=status
      n.error=error
      await save(this.pool,client,job,e,row.revision)
      await client.query("UPDATE server_workflow_jobs SET recovery_state=CASE WHEN EXISTS(SELECT 1 FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$3 AND state IN ('running','outcome_unknown')) THEN 'outcome_unknown' ELSE 'ready' END WHERE project_id=$1 AND id=$2",[job.project_id,job.id,job.execution_id])
      await workflowEvent(client,job,`node_${status}`)
    })}catch(cause){
      if(!error&&outputs){
        const committed=await this.pool.query("SELECT 1 FROM workflow_output_batches b JOIN workflow_node_attempts a ON a.project_id=b.project_id AND a.node_run_id=b.node_run_id AND a.attempt=b.attempt WHERE b.project_id=$1 AND b.execution_id=$2 AND b.node_run_id=$3 AND b.batch_digest=$4 AND a.state='succeeded'",[job.project_id,job.execution_id,nodeRunId,outputDigest(outputs)])
        if(committed.rowCount)return
      }
      throw cause
    }
  }
  async finalize(job:WorkflowJob,workerId:string,requested:'succeeded'|'failed'|'cancelled'|'paused'):Promise<void>{
    await withTransaction(this.pool,async({client})=>{
      const current=await this.lock(client,job,workerId)
      const unresolved=await client.query("SELECT 1 FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND state IN ('running','outcome_unknown')",[job.project_id,job.execution_id])
      const status=unresolved.rowCount?'paused':current.cancel_requested_at?'cancelled':requested
      if(status==='paused'){
        await client.query("UPDATE workflow_node_attempts a SET state='outcome_unknown',error_class='outcome_unknown' WHERE project_id=$1 AND execution_id=$2 AND state='running' AND NOT EXISTS(SELECT 1 FROM workflow_output_operations o WHERE o.project_id=a.project_id AND o.node_run_id=a.node_run_id AND o.attempt=a.attempt AND o.state IN ('frozen','staged','recovery_blocked') AND o.manifest_state='frozen' AND o.staging_payload IS NOT NULL)",[job.project_id,job.execution_id])
        await reconcileUnknownModelDispatches(client,job)
        await client.query("UPDATE workflow_output_operations SET state='recovery_blocked',error_code='LOCAL_COMMIT_BLOCKED',updated_at=now() WHERE project_id=$1 AND execution_id=$2 AND state IN ('frozen','staged') AND manifest_state='frozen' AND staging_payload IS NOT NULL",[job.project_id,job.execution_id])
      }
      await terminalize(this.pool,client,job,status)
    })
  }
}

async function authorizeJobActor(db:DbExecutor,job:WorkflowJob) {
  const {rows:[row]}=await db.query<{execution:WorkflowExecution;snapshot:WorkflowExecutionSnapshot;content_hash:string}>(
    "SELECT e.payload AS execution,s.payload AS snapshot,s.content_hash FROM workflow_executions e JOIN workflow_execution_snapshots s ON s.project_id=e.project_id AND s.execution_id=e.id WHERE e.project_id=$1 AND e.id=$2",
    [job.project_id,job.execution_id])
  if(!row)throw new NodeExecutionError('authorization')
  const legacy=isLegacyPrivateAdmission(row.execution,row.snapshot,row.content_hash)
  try { await authorizeWorkflowActor(db,job.project_id,job.actor_id,row.snapshot.actorSessionId,legacy) }
  catch(error) { if(error instanceof IdentityError)throw new NodeExecutionError('authorization');throw error }
}
