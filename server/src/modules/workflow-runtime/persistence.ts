import { freezeBoundImages, type BoundImageTarget } from './bound-images.ts'
import {isMultiReferenceGenerator,validateMultiReferenceSources} from './multi-reference.ts'
import { prepareCanvasProjection } from './canvas-projection.ts'
import { captureCanvasInputs, type CanvasInput } from './canvas-inputs.ts'
import type { CanvasOutputExecutionV1 } from './canvas-output-inputs.ts'
import type { WorkflowDefinitionV2 } from '../../../../src/infrastructure/repository/domain.ts'
import { CanvasExecutionGuardError, checkCanvasExecution, type CanvasExecutionGuard } from './canvas-binding.ts'
import { recoverWorkflowCheckpoint } from './state.ts'
import type { NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import type { ExecutorBinding } from './executor.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { WorkflowExecution, WorkflowDefinition } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowDefinition } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import { createPostgresRepositories, withTransaction, PersistenceError, type DbExecutor } from '../../persistence/postgres.ts'
import { IdentityError } from '../identity/service.ts'
import { claimNextLease, hasCurrentLease, renewLease } from '../worker/lease.ts'

export type WorkflowJobState='queued'|'running'|'waiting_approval'|'completed'|'failed'|'cancelled'|'outcome_unknown'
export type WorkflowJob=Record<string,unknown>&{id:string;project_id:string;execution_id:string;actor_id:string;idempotency_key:string;request_hash:string;state:WorkflowJobState;attempt:number;lease_owner:string|null;lease_expires_at:Date|string|null;fencing_token:number|string;recovery_state:'ready'|'outcome_unknown';cancel_requested_at:Date|string|null;cancel_requested_by:string|null}
export type WorkflowExecutionSnapshot={canvasOutput?:CanvasOutputExecutionV1;canvasInputs?:CanvasInput[];canvasImageTargets?:BoundImageTarget[];schemaVersion:1;workflowId:string;projectId:string;definitionRevision:number;definitionSchemaVersion:1|2;registryManifestVersions:string[];normalizedGraph:unknown;inputAssetVersionRefs:{assetId:string;versionId:string}[];inputBindings:{nodeId:string;portId:string;assetId:string;versionId:string}[];createdAt:string;executionPlan?:{scope:unknown;selectedNodeIds:string[];bindings:ExecutorBinding[]}}
export type CreateWorkflowJobInput={jobId:string;actorId:string;idempotencyKey:string;execution:WorkflowExecution;canvasOutput?:CanvasOutputExecutionV1;canvasGuard?:CanvasExecutionGuard;fixtureExternalInputs?:boolean;requestFingerprint?:unknown;inputBindings?:WorkflowExecutionSnapshot['inputBindings'];task?:Record<string,unknown>;plan?:Record<string,unknown>;taskRun?:Record<string,unknown>;registry?:NodeRegistry;scope?:unknown;session?:{id:string;userId:string;tokenHash:string}}
type JobIntent = {
  projectId: string
  actorId: string
  idempotencyKey: string
  session?: CreateWorkflowJobInput['session']
}

export type CreatedWorkflowJob={job:WorkflowJob;execution:WorkflowExecution;executionSnapshot:WorkflowExecutionSnapshot;replayed:boolean}
function canonical(value:unknown):string {if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;if(value&&typeof value==='object')return `{${Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;return JSON.stringify(value)??'null'}
function sha(value:unknown):string{return createHash('sha256').update(canonical(value)).digest('hex')}
function safePayload(value:unknown,depth=0):boolean {if(depth>64)return false;if(value===null||typeof value==='boolean')return true;if(typeof value==='number')return Number.isFinite(value);if(typeof value==='string')return !/^(data:|blob:|javascript:)|\bBearer\s+|\bsk-[a-z0-9]{8,}/i.test(value);if(Array.isArray(value))return value.every(item=>safePayload(item,depth+1));if(!value||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype)return false;return Object.entries(value).every(([key,item])=>!/(apikey|accesstoken|authorization|providersecret|password|credential|privatekey)/i.test(key.replace(/[^a-z]/gi,''))&&safePayload(item,depth+1))}
function safeReason(reason:string|null|undefined):string|null {if(!reason)return null;return /bearer\s+|sk-[a-z0-9]{8,}|api[_ -]?key|access[_ -]?token|authorization/i.test(reason)?'Workflow execution requires operator review.':reason.slice(0,240)}
function assert(condition:boolean,message:string):asserts condition {if(!condition)throw new PersistenceError('VALIDATION',message)}
function validateJobInput(input: CreateWorkflowJobInput) {
  assert(!!input?.execution && !!input.jobId && !!input.actorId && !!input.idempotencyKey, 'Workflow job request is invalid.')
  const {jobId,actorId,idempotencyKey,execution,requestFingerprint,inputBindings,task,plan,taskRun,canvasOutput}=input
  assert(safePayload(Object.fromEntries(Object.entries({
    jobId,actorId,idempotencyKey,execution,requestFingerprint,inputBindings,task,plan,taskRun,canvasOutput,
  }).filter(([,value])=>value!==undefined))),'Workflow job request contains unsupported or sensitive values.')
}
function safeSnapshot(execution:WorkflowExecution,inputBindings:WorkflowExecutionSnapshot['inputBindings']=[],registry?:NodeRegistry,scope?:unknown):WorkflowExecutionSnapshot {const parsed=readWorkflowDefinition(execution.definitionSnapshot,registry);if(!parsed.ok)throw new PersistenceError(parsed.error.code==='UNSUPPORTED_SCHEMA'?'UNSUPPORTED_SCHEMA':'VALIDATION','Workflow definition snapshot is invalid.');assert(execution.workflowDefinitionId===execution.definitionSnapshot.id&&execution.workflowRevision===execution.definitionSnapshot.revision,'Execution and Definition snapshot identity mismatch.');assert(execution.contextSnapshot.projectId===execution.projectId&&safePayload(execution.definitionSnapshot)&&safePayload(execution.contextSnapshot),'Execution snapshot contains invalid or sensitive data.');const graph=parsed.value.definition;return {schemaVersion:1,workflowId:execution.workflowDefinitionId,projectId:execution.projectId,definitionRevision:execution.workflowRevision,definitionSchemaVersion:parsed.value.sourceSchemaVersion,registryManifestVersions:[...new Set(graph.nodes.map(node=>node.registryVersion))].sort(),normalizedGraph:graph,inputAssetVersionRefs:execution.contextSnapshot.assets.map(({asset,version})=>({assetId:asset.id,versionId:version.id})).sort((a,b)=>a.assetId.localeCompare(b.assetId)||a.versionId.localeCompare(b.versionId)),inputBindings:[...inputBindings].sort((a,b)=>a.nodeId.localeCompare(b.nodeId)||a.portId.localeCompare(b.portId)),createdAt:execution.createdAt,...(registry?{executionPlan:{scope:scope??null,selectedNodeIds:execution.nodeRuns.map(n=>n.nodeId),bindings:graph.nodes.filter(n=>execution.nodeRuns.some(r=>r.nodeId===n.id)).map(n=>{const m=registry.resolve(n.type,n.nodeSchemaVersion,n.registryVersion);assert(!!m?.executorId&&!!m.adapterVersion,'Executor binding missing.');return {nodeId:n.id,type:n.type,nodeSchemaVersion:n.nodeSchemaVersion,registryVersion:n.registryVersion,executorId:m!.executorId!,executorVersion:m!.adapterVersion!,manifest:m!}})}}:{})}}
function requestHash(input:CreateWorkflowJobInput):string {const e=input.execution;if(input.requestFingerprint!==undefined)return sha({projectId:e.projectId,actorId:input.actorId,fingerprint:input.requestFingerprint});return sha({projectId:e.projectId,actorId:input.actorId,workflowId:e.workflowDefinitionId,definitionRevision:e.workflowRevision,taskRunId:e.taskRunId,definitionSnapshot:e.definitionSnapshot,contextSnapshot:e.contextSnapshot,nodeRuns:e.nodeRuns.map(n=>({nodeId:n.nodeId,status:n.status,attempts:n.attempts,inputRefs:n.inputRefs,outputRefs:n.outputRefs,error:n.error})).sort((a,b)=>a.nodeId.localeCompare(b.nodeId))})}
function snapshotHash(execution:Pick<WorkflowExecution,'id'|'projectId'|'definitionSnapshot'|'contextSnapshot'>,snapshot:WorkflowExecutionSnapshot):string{return sha({executionId:execution.id,projectId:execution.projectId,definitionSnapshot:execution.definitionSnapshot,contextSnapshot:execution.contextSnapshot,executionSnapshot:snapshot})}
export function verifyWorkflowExecutionSnapshot(execution:Pick<WorkflowExecution,'id'|'projectId'|'definitionSnapshot'|'contextSnapshot'>,snapshot:WorkflowExecutionSnapshot,expectedHash:string):boolean {try{return snapshotHash(execution,snapshot)===expectedHash}catch{return false}}
async function addEvent(tx:DbExecutor,projectId:string,jobId:string,event:string,actorId:string|null,payload:unknown):Promise<void>{await tx.query('INSERT INTO server_workflow_job_events(id,project_id,job_id,event_type,actor_id,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),projectId,jobId,event,actorId,payload])}

/** Workflow-specific durable rows with PostgreSQL transactions and the same fenced lease coordinator used by Agent jobs. */
export class WorkflowPersistence {
  private readonly pool:Pool
  private readonly leaseSeconds:number
  constructor(pool:Pool,leaseSeconds=30){this.pool=pool;this.leaseSeconds=leaseSeconds}
  async findExisting(projectId:string,actorId:string,idempotencyKey:string,fingerprint:unknown,session?:{id:string;userId:string;tokenHash:string}):Promise<CreatedWorkflowJob|null>{
    assert(safePayload(fingerprint),'Workflow idempotency fingerprint contains unsupported or sensitive values.')
    return withTransaction(this.pool,async({client})=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,`${actorId}:${idempotencyKey}`])
      if(session){
        const active=await client.query(`SELECT s.id FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id AND u.status='active' WHERE s.id=$1 AND s.user_id=$2 AND s.token_hash=$3 AND s.revoked_at IS NULL AND s.idle_expires_at>now() AND s.expires_at>now() FOR SHARE OF s,u`,[session.id,session.userId,session.tokenHash])
        if(!active.rowCount)throw new PersistenceError('VALIDATION','The authenticated session is no longer active.')
      }
      const membership=await client.query<{role:string;deleting:boolean}>(
        `SELECT m.role,p.payload ? 'deletion' AS deleting FROM project_memberships m JOIN projects p ON p.id=m.project_id
         WHERE m.project_id=$1 AND m.user_id=$2 AND m.status='active' FOR SHARE OF m,p`,[projectId,actorId])
      if(!membership.rowCount||!['owner','editor'].includes(membership.rows[0]!.role))throw new PersistenceError('NOT_FOUND','Workflow execution is not available in this project.')
      if(membership.rows[0]!.deleting)throw new IdentityError('PROJECT_DELETION_PENDING','项目正在删除或等待重试。',409)
      const prior=await client.query<WorkflowJob>('SELECT * FROM server_workflow_jobs WHERE project_id=$1 AND actor_id=$2 AND idempotency_key=$3',[projectId,actorId,idempotencyKey])
      if(!prior.rowCount)return null
      const expected=sha({projectId,actorId,fingerprint})
      if(prior.rows[0]!.request_hash!==expected)throw new PersistenceError('CONFLICT','Workflow idempotency key conflicts with a different request.')
      return this.loadCreated(client,prior.rows[0]!,true)
    })
  }
  async createExecutionJob(
    input: CreateWorkflowJobInput,
    onCreated?: (client: PoolClient, execution: WorkflowExecution, actorId: string) => Promise<void>,
    beforeCreate?: (client: PoolClient) => Promise<void>,
  ): Promise<CreatedWorkflowJob> {
    validateJobInput(input)
    return this.createJob({...input, projectId:input.execution.projectId}, requestHash(input), async client => {
      await beforeCreate?.(client)
      return input
    }, onCreated)
  }

  async createCanvasOutputJob(
    intent: JobIntent & {fingerprint: unknown},
    prepare: (client: PoolClient) => Promise<CreateWorkflowJobInput>,
  ): Promise<CreatedWorkflowJob> {
    assert(safePayload(intent.fingerprint), 'Workflow idempotency fingerprint contains unsupported or sensitive values.')
    const hash=sha({projectId:intent.projectId,actorId:intent.actorId,fingerprint:intent.fingerprint})
    return this.createJob(intent, hash, prepare)
  }

  private async createJob(
    intent: JobIntent,
    hash: string,
    prepare: (client: PoolClient) => Promise<CreateWorkflowJobInput>,
    onCreated?: (client: PoolClient, execution: WorkflowExecution, actorId: string) => Promise<void>,
  ): Promise<CreatedWorkflowJob> {
    return withTransaction(this.pool, async ({client}) => {
      const {projectId,actorId,idempotencyKey,session}=intent
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,`${actorId}:${idempotencyKey}`])
      if(session){
        const active=await client.query(`SELECT s.id FROM identity_sessions s
          JOIN identity_users u ON u.id=s.user_id AND u.status='active'
          WHERE s.id=$1 AND s.user_id=$2 AND s.token_hash=$3 AND s.revoked_at IS NULL
          AND s.idle_expires_at>now() AND s.expires_at>now() FOR SHARE OF s,u`,[session.id,session.userId,session.tokenHash])
        if(!active.rowCount)throw new PersistenceError('VALIDATION','The authenticated session is no longer active.')
      }
      const membership=await client.query<{role:string;deleting:boolean}>(
        `SELECT m.role,p.payload ? 'deletion' AS deleting FROM project_memberships m JOIN projects p ON p.id=m.project_id
         WHERE m.project_id=$1 AND m.user_id=$2 AND m.status='active' FOR SHARE OF m,p`,[projectId,actorId])
      if(!membership.rowCount||!['owner','editor'].includes(membership.rows[0]!.role))
        throw new PersistenceError('NOT_FOUND','Workflow execution is not available in this project.')
      if(membership.rows[0]!.deleting)throw new IdentityError('PROJECT_DELETION_PENDING','项目正在删除或等待重试。',409)
      const prior=await client.query<WorkflowJob>('SELECT * FROM server_workflow_jobs WHERE project_id=$1 AND actor_id=$2 AND idempotency_key=$3',[projectId,actorId,idempotencyKey])
      if(prior.rows[0]){
        if(prior.rows[0].request_hash!==hash)throw new PersistenceError('CONFLICT','Idempotency key conflicts with a different request.')
        return this.loadCreated(client,prior.rows[0],true)
      }

      const input=await prepare(client),execution=input.execution
      assert(!!input.jobId&&input.actorId===actorId&&input.idempotencyKey===idempotencyKey&&execution.projectId===projectId,'Workflow job identity is inconsistent.')
      if(input.canvasOutput)validateJobInput(input)
      const snapshot=safeSnapshot(execution,input.inputBindings,input.registry,input.scope)
      if(input.canvasOutput){
        snapshot.canvasOutput=input.canvasOutput
        const media=new Map(input.canvasOutput.inputs.flatMap(binding=>
          typeof binding.value==='string'?[]:[[binding.value.materialId,binding.value] as const]))
        for(const [id,expected] of [...media].sort(([a],[b])=>a.localeCompare(b))){
          const {rows:[material]}=await client.query<{sha256:string;size_bytes:string;media_type:string;state:string}>(`
            SELECT sha256,size_bytes,payload->>'mediaType' media_type,payload->>'storageState' state
            FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE`,[projectId,id])
          if(!material||material.sha256!==expected.sha256||Number(material.size_bytes)!==expected.byteLength||
            material.media_type!==expected.mediaType||!['verified','referenced'].includes(material.state)){
            throw new CanvasExecutionGuardError(422,'INVALID_CANVAS_INPUT','参考素材已变更或不可用，请重新选择。')
          }
          await client.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'workflow_execution',$4,$5)",
            [randomUUID(),projectId,id,execution.id,{executionId:execution.id}])
        }
      }
      if(input.canvasGuard){
        await checkCanvasExecution(client,execution.projectId,input.canvasGuard,execution.definitionSnapshot,true)
        await prepareCanvasProjection(this.pool,client,execution,input.canvasGuard.canvasId,input.canvasGuard.expectedCanvasRevision)
        const frozen=await captureCanvasInputs(client,execution.projectId,input.canvasGuard.canvasId,snapshot.normalizedGraph as WorkflowDefinitionV2,execution.nodeRuns.map(node=>node.nodeId),true)
        const graph=snapshot.normalizedGraph as WorkflowDefinitionV2
        if(graph.nodes.filter(isMultiReferenceGenerator).some(node=>!validateMultiReferenceSources(graph,node.id,frozen)))
          throw new CanvasExecutionGuardError(422,'INVALID_CANVAS_INPUT','Ordered reference inputs changed or exceed model limits.')
        if(frozen.length)snapshot.canvasInputs=frozen
        const targets=await freezeBoundImages(this.pool,client,execution,input.canvasGuard.canvasId)
        if(targets.length)snapshot.canvasImageTargets=targets
        for(const id of new Set(frozen.flatMap(binding=>typeof binding.value==='string'?[]:[binding.value.materialId]))){
          await client.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'workflow_execution',$4,$5)",
            [randomUUID(),execution.projectId,id,execution.id,{executionId:execution.id}])
        }
      }
      const contentHash=snapshotHash(execution,snapshot)
      const repos=createPostgresRepositories(this.pool,{client});if(input.task||input.plan||input.taskRun){assert(!!input.task&&!!input.plan&&!!input.taskRun&&input.task.projectId===execution.projectId&&input.plan.projectId===execution.projectId&&input.taskRun.projectId===execution.projectId&&input.taskRun.taskId===input.task.id&&input.plan.taskId===input.task.id&&input.taskRun.id===execution.taskRunId,'Workflow Task/Run records are inconsistent.');await repos.tasks.save(execution.projectId,input.task);await repos.agentPlans.save(execution.projectId,input.plan);await repos.tasks.saveRun(execution.projectId,input.taskRun)}const head=await client.query('SELECT archived_at FROM workflow_definitions WHERE project_id=$1 AND id=$2 FOR SHARE',[execution.projectId,execution.workflowDefinitionId]);if(!head.rowCount||head.rows[0]!.archived_at)throw new PersistenceError('NOT_FOUND','Workflow definition is unavailable.');await repos.workflows.saveExecution(execution.projectId,execution,null,Boolean(snapshot.canvasOutput||snapshot.canvasInputs?.length||input.fixtureExternalInputs&&snapshot.inputBindings.length));await client.query('INSERT INTO workflow_execution_snapshots(project_id,execution_id,schema_version,content_hash,registry_versions,payload,created_at) VALUES($1,$2,1,$3,$4,$5,$6)',[execution.projectId,execution.id,contentHash,JSON.stringify(snapshot.registryManifestVersions),snapshot,execution.createdAt]);const inserted=await client.query<WorkflowJob>(`INSERT INTO server_workflow_jobs(id,project_id,execution_id,actor_id,idempotency_key,request_hash,state,attempt,lease_owner,lease_expires_at,fencing_token,last_error,recovery_state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'queued',0,NULL,NULL,0,NULL,'ready',$7,$7) RETURNING *`,[input.jobId,execution.projectId,execution.id,input.actorId,input.idempotencyKey,hash,execution.createdAt]);await addEvent(client,execution.projectId,input.jobId,'queued',input.actorId,{executionId:execution.id});await onCreated?.(client,execution,input.actorId);return {job:inserted.rows[0]!,execution,executionSnapshot:snapshot,replayed:false}})
  }
  async getSnapshot(projectId:string,executionId:string):Promise<{snapshot:WorkflowExecutionSnapshot;contentHash:string}|null>{return withTransaction(this.pool,async({client})=>{const rows=await client.query<{definition_snapshot:WorkflowDefinition;context_snapshot:WorkflowExecution['contextSnapshot'];payload:WorkflowExecutionSnapshot;content_hash:string}>('SELECT e.definition_snapshot,e.context_snapshot,s.payload,s.content_hash FROM workflow_executions e JOIN workflow_execution_snapshots s ON s.project_id=e.project_id AND s.execution_id=e.id WHERE e.project_id=$1 AND e.id=$2',[projectId,executionId]);const row=rows.rows[0];if(!row)return null;const execution={id:executionId,projectId,definitionSnapshot:row.definition_snapshot,contextSnapshot:row.context_snapshot} as WorkflowExecution;if(!verifyWorkflowExecutionSnapshot(execution,row.payload,row.content_hash))throw new PersistenceError('INTERNAL','Workflow execution snapshot integrity check failed.');return {snapshot:row.payload,contentHash:row.content_hash}})}
  async claim(workerId:string,projectId?:string):Promise<WorkflowJob|null>{return withTransaction(this.pool,async({client})=>{const job=await claimNextLease<WorkflowJob>(client,'workflow',workerId,this.leaseSeconds,projectId);if(job)await addEvent(client,job.project_id,job.id,'claimed',null,{workerId,attempt:job.attempt,fencingToken:String(job.fencing_token)});return job})}
  renew(job:WorkflowJob,workerId:string):Promise<boolean>{return renewLease(this.pool,'workflow',job.id,workerId,job.fencing_token,this.leaseSeconds)}
  async release(job:WorkflowJob,workerId:string,next:'queued'|'waiting_approval'='queued',reason:string|null=null):Promise<boolean>{return withTransaction(this.pool,async({client})=>{const result=await client.query(`UPDATE server_workflow_jobs SET state=$4,lease_owner=NULL,lease_expires_at=NULL,last_error=$5,updated_at=now() WHERE project_id=$1 AND id=$2 AND state='running' AND lease_owner=$3 AND fencing_token=$6 AND lease_expires_at>now() AND cancel_requested_at IS NULL RETURNING id`,[job.project_id,job.id,workerId,next,safeReason(reason),job.fencing_token]);if(!result.rowCount)return false;await addEvent(client,job.project_id,job.id,next,null,{workerId,fencingToken:String(job.fencing_token),reason:safeReason(reason)});return true})}
  async finish(job:WorkflowJob,workerId:string,state:'completed'|'failed'|'cancelled',reason:string|null=null):Promise<boolean>{return withTransaction(this.pool,async({client})=>{if(!await hasCurrentLease(client,'workflow',job.id,workerId,job.fencing_token,true))return false;const result=await client.query(`UPDATE server_workflow_jobs SET state=$4,lease_owner=NULL,lease_expires_at=NULL,last_error=$5,updated_at=now() WHERE project_id=$1 AND id=$2 AND lease_owner=$3 AND fencing_token=$6 AND lease_expires_at>now() AND ($4='cancelled' OR cancel_requested_at IS NULL) RETURNING id`,[job.project_id,job.id,workerId,state,safeReason(reason),job.fencing_token]);if(!result.rowCount)return false;await addEvent(client,job.project_id,job.id,state,null,{workerId,fencingToken:String(job.fencing_token)});return true})}
  async markOutcomeUnknown(job:WorkflowJob,workerId:string,reason:string):Promise<boolean>{return withTransaction(this.pool,async({client})=>{const result=await client.query(`UPDATE server_workflow_jobs SET state='outcome_unknown',recovery_state='outcome_unknown',lease_owner=NULL,lease_expires_at=NULL,last_error=$4,updated_at=now() WHERE project_id=$1 AND id=$2 AND state='running' AND lease_owner=$3 AND fencing_token=$5 AND lease_expires_at>now() RETURNING id`,[job.project_id,job.id,workerId,safeReason(reason),job.fencing_token]);if(!result.rowCount)return false;await addEvent(client,job.project_id,job.id,'outcome_unknown',null,{fencingToken:String(job.fencing_token)});return true})}
  /** Commit before any future external request; a crash after this point requires inspection, never replay. */
  async markExternalDispatchStarted(job:WorkflowJob,workerId:string):Promise<boolean>{return withTransaction(this.pool,async({client})=>{const current=await client.query<{recovery_state:string}>('SELECT recovery_state FROM server_workflow_jobs WHERE project_id=$1 AND id=$2 AND state=\'running\' AND lease_owner=$3 AND fencing_token=$4 AND lease_expires_at>now() FOR UPDATE',[job.project_id,job.id,workerId,job.fencing_token]);if(!current.rowCount)return false;if(current.rows[0]!.recovery_state==='outcome_unknown')return true;await client.query(`UPDATE server_workflow_jobs SET recovery_state='outcome_unknown',updated_at=now() WHERE project_id=$1 AND id=$2`,[job.project_id,job.id]);await addEvent(client,job.project_id,job.id,'dispatch_intent',null,{fencingToken:String(job.fencing_token)});return true})}
  async recoverExpired(projectId?:string):Promise<number>{return withTransaction(this.pool,async({client})=>{const expired=await client.query<WorkflowJob>(`SELECT * FROM server_workflow_jobs WHERE state='running' AND lease_expires_at<=now() AND ($1::text IS NULL OR project_id=$1) ORDER BY lease_expires_at,id FOR UPDATE SKIP LOCKED`,[projectId??null]);for(const job of expired.rows){if(await recoverWorkflowCheckpoint(this.pool,client,job))continue;if(job.cancel_requested_at){const repos=createPostgresRepositories(this.pool,{client}),row=await repos.workflows.getExecution(job.project_id,job.execution_id),execution=row?.payload as WorkflowExecution|undefined;if(execution){const completedAt=new Date().toISOString(),cancelled:WorkflowExecution={...execution,status:'cancelled',completedAt,nodeRuns:execution.nodeRuns.map(node=>node.status==='pending'||node.status==='running'||node.status==='awaiting_review'?{...node,status:'cancelled'}:node)};await repos.workflows.saveExecution(job.project_id,cancelled,Number(row!.revision));const taskRun=(await client.query<{payload:Record<string,unknown>}>('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2 FOR UPDATE',[job.project_id,execution.taskRunId])).rows[0]?.payload;if(taskRun)await repos.tasks.saveRun(job.project_id,{...taskRun,status:'cancelled',completedAt})}await client.query("UPDATE server_workflow_jobs SET state='cancelled',lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE project_id=$1 AND id=$2",[job.project_id,job.id]);await addEvent(client,job.project_id,job.id,'cancelled',job.cancel_requested_by??null,{expiredFencingToken:String(job.fencing_token),cancelRequested:true});continue}const uncertain=job.recovery_state==='outcome_unknown',state=uncertain?'outcome_unknown':'queued';await client.query('UPDATE server_workflow_jobs SET state=$3,lease_owner=NULL,lease_expires_at=NULL,last_error=$4,updated_at=now() WHERE project_id=$1 AND id=$2',[job.project_id,job.id,state,uncertain?'External outcome is unknown; manual recovery required.':null]);await addEvent(client,job.project_id,job.id,uncertain?'outcome_unknown':'requeued',null,{expiredFencingToken:String(job.fencing_token),automaticReplay:!uncertain})}return expired.rowCount??0})}
  private async loadCreated(client:PoolClient,job:WorkflowJob,replayed:boolean):Promise<CreatedWorkflowJob>{const executionRow=await createPostgresRepositories(this.pool,{client}).workflows.getExecution(job.project_id,job.execution_id);const execution=executionRow?.payload as WorkflowExecution|undefined;if(!execution)throw new PersistenceError('INTERNAL','Workflow execution is missing for its job.');const row=(await client.query<{payload:WorkflowExecutionSnapshot;content_hash:string}>('SELECT payload,content_hash FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[job.project_id,job.execution_id])).rows[0];if(!row)throw new PersistenceError('INTERNAL','Workflow execution snapshot is missing.');if(!verifyWorkflowExecutionSnapshot(execution,row.payload,row.content_hash))throw new PersistenceError('INTERNAL','Workflow execution snapshot integrity check failed.');return {job,execution,executionSnapshot:row.payload,replayed}}
}
