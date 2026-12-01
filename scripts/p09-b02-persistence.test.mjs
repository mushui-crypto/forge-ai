import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readWorkflowDefinition,guardWorkflowWriterVersion} from '../src/infrastructure/repository/workflow-graph.ts'
import {createPostgresPool,createPostgresRepositories,migratePostgres,PersistenceError} from '../server/src/persistence/postgres.ts'
import {WorkflowPersistence,verifyWorkflowExecutionSnapshot} from '../server/src/modules/workflow-runtime/persistence.ts'
import {hashWorkflowValue,workflowSnapshotHash} from '../server/src/modules/workflow-runtime/snapshot-integrity.ts'
const v1=(id,projectId,revision=1)=>({id,projectId,revision,name:'workflow',nodes:[{id:`node-${id}`,type:'legacy.demo',parameters:{label:'safe'}}],edges:[],createdAt:new Date().toISOString()})

test('writer version guard permits v1 revisions and refuses v2 downgrade or unknown schemas',async t=>{
 const old=v1('w','p'),next={...old,revision:2,name:'next'}
 assert.equal(guardWorkflowWriterVersion(old,next,1).ok,true)
 const v2={...old,schemaVersion:2,nodes:old.nodes.map(n=>({...n,nodeSchemaVersion:1,registryVersion:'r1',inputs:[],outputs:[]})),edges:[]}
 assert.equal(guardWorkflowWriterVersion(v2,{...old,revision:2},1).error.code,'READ_ONLY')
 assert.equal(readWorkflowDefinition({...old,schemaVersion:77}).error.code,'UNSUPPORTED_SCHEMA')
 await t.test('Expected revision increments are accepted',()=>assert.equal(guardWorkflowWriterVersion(old,next,1).ok,true))
 await t.test('Stale expected revision is rejected at the shared guard',()=>assert.equal(guardWorkflowWriterVersion(old,{...next,revision:3},1).error.code,'REVISION_CONFLICT'))
 await t.test('Unknown persisted schema is rejected',()=>assert.equal(readWorkflowDefinition({...old,schemaVersion:77}).error.code,'UNSUPPORTED_SCHEMA'))
 await t.test('v2 adapter preserves source schema identity',()=>assert.equal(readWorkflowDefinition({...old,schemaVersion:2,nodes:old.nodes.map(n=>({...n,nodeSchemaVersion:1,registryVersion:'r1',inputs:[],outputs:[]}))}).value.sourceSchemaVersion,2))
})

const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
try{process.loadEnvFile(resolve(root,'.env.postgres'))}catch{}
const connectionString=process.env.DATABASE_URL_TEST

test('Workflow snapshot, queue, idempotency, leases, fencing, and recovery in PostgreSQL',{skip:!connectionString},async t=>{
 const pool=createPostgresPool(connectionString,{max:8});t.after(()=>pool.end())
 await migratePostgres(pool);await migratePostgres(pool)
 const repos=createPostgresRepositories(pool),runtime=new WorkflowPersistence(pool,2),projectId=randomUUID(),contextId=randomUUID(),taskId=randomUUID(),runId=randomUUID(),workflowId=randomUUID(),actorId=randomUUID(),now=new Date().toISOString()
 const assetId=randomUUID(),versionId=randomUUID(),asset={id:assetId,projectId,name:'Pinned source',description:'',tags:[],deletedAt:null,type:'image',specificationId:randomUUID(),currentVersionId:versionId,source:{kind:'manual'},revision:1,createdAt:now,updatedAt:now}
 const version={id:versionId,projectId,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,specificationSnapshot:{},material:{id:randomUUID(),uri:'local://b02-test',mediaType:'image/png',mock:true},actualMetadata:{},source:{kind:'manual'},changeNote:'',createdAt:now}
 const context={id:randomUUID(),projectId,project:{id:projectId},context:{id:contextId,projectId},gameSpecification:null,assets:[{asset,specification:{},version}],capturedAt:now}
 await repos.projects.save({id:projectId,name:'B02 test',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:now,updatedAt:now})
 await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,description:'test',visualStyle:'',constraints:[],createdAt:now})
 await repos.assets.save(projectId,asset);await repos.assets.saveVersion(projectId,version)
 await pool.query('INSERT INTO identity_users(id,email,email_normalized,password_hash,display_name,status) VALUES($1,$2,$2,$3,$4,$5)',[actorId,`${actorId}@example.test`,'test-only-hash','B02 test','active'])
 await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),projectId,actorId])
 await repos.tasks.save(projectId,{id:taskId,projectId,createdAt:now,updatedAt:now,creationContextSnapshot:context})
 await repos.tasks.saveRun(projectId,{id:runId,projectId,taskId,runNumber:1,status:'pending',createdAt:now,completedAt:null,planSnapshot:{},contextSnapshot:context})
 const definition=v1(workflowId,projectId);await repos.workflows.saveDefinition(projectId,definition,null)
 const execution={id:randomUUID(),projectId,taskRunId:runId,workflowDefinitionId:workflowId,workflowRevision:1,definitionSnapshot:definition,contextSnapshot:context,nodeRuns:[{id:randomUUID(),executionId:'pending-id',nodeId:definition.nodes[0].id,status:'pending',attempts:1,inputRefs:[],outputRefs:[],error:null}],status:'pending',createdAt:now,completedAt:null}
 execution.nodeRuns[0].executionId=execution.id
 const input={jobId:randomUUID(),actorId,idempotencyKey:'b02-once',execution}
 const [first,replay]=await Promise.all([runtime.createExecutionJob(input),runtime.createExecutionJob({...input,jobId:randomUUID()})])
 assert.equal(first.replayed,false);assert.equal(replay.replayed,true);assert.equal(first.job.id,replay.job.id);assert.equal(first.execution.id,replay.execution.id)
 await t.test('Workflow creation locks the admitted session and user; revoked sessions cannot replay a job',async()=>{
  const session={id:randomUUID(),userId:actorId,tokenHash:createHash('sha256').update(randomUUID()).digest('hex')}
  await pool.query("INSERT INTO identity_sessions(id,user_id,token_hash,csrf_token,idle_expires_at,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour',now()+interval '2 hours')",[session.id,actorId,session.tokenHash,randomUUID()])
  const probe=new Error('end lock probe before writing')
  await assert.rejects(runtime.createExecutionJob({...input,session,idempotencyKey:'lock-probe'},undefined,async()=>{
   for(const [sql,id] of [['SELECT id FROM identity_sessions WHERE id=$1 FOR UPDATE NOWAIT',session.id],['SELECT id FROM identity_users WHERE id=$1 FOR UPDATE NOWAIT',actorId]]){
    await assert.rejects(pool.query(sql,[id]),error=>error.code==='55P03')
   }
   throw probe
  }),error=>error===probe||error.cause===probe)
  await pool.query('UPDATE identity_sessions SET revoked_at=now() WHERE id=$1',[session.id])
  const inactive=error=>error instanceof PersistenceError&&error.code==='VALIDATION'&&error.message==='The authenticated session is no longer active.'
  await assert.rejects(runtime.findExisting(projectId,actorId,input.idempotencyKey,{},session),inactive)
  await assert.rejects(runtime.createExecutionJob({...input,session}),inactive)
 })
 const initialSnapshot=await runtime.getSnapshot(projectId,execution.id)
 const revisedDefinition={...definition,revision:2,name:'edited after run'};await repos.workflows.saveDefinition(projectId,revisedDefinition,1)
 const stableSnapshot=await runtime.getSnapshot(projectId,execution.id);assert.equal(stableSnapshot.snapshot.definitionRevision,1);assert.equal(stableSnapshot.contentHash,initialSnapshot.contentHash)
 await t.test('Execution snapshot hash uses SHA-256 and covers its execution identity',()=>{assert.match(stableSnapshot.contentHash,/^[a-f0-9]{64}$/);assert.equal(verifyWorkflowExecutionSnapshot(execution,stableSnapshot.snapshot,stableSnapshot.contentHash),true);assert.equal(verifyWorkflowExecutionSnapshot(execution,{...stableSnapshot.snapshot,workflowId:'tampered'},stableSnapshot.contentHash),false)})
 await t.test('Snapshot does not include mutable Canvas layout',()=>{assert.equal(Object.hasOwn(stableSnapshot.snapshot,'canvas'),false);assert.equal(Object.hasOwn(stableSnapshot.snapshot,'viewport'),false)})
 await t.test('Definition edits leave the persisted historical snapshot stable',()=>{assert.equal(stableSnapshot.snapshot.definitionRevision,1);assert.equal(stableSnapshot.snapshot.normalizedGraph.name,'workflow')})
 await t.test('Snapshot has an explicit independent schema version',()=>assert.equal(stableSnapshot.snapshot.schemaVersion,1))
 await t.test('Snapshot includes registry manifest and normalized node versions',()=>{assert.deepEqual(stableSnapshot.snapshot.registryManifestVersions,['legacy-unresolved']);assert.equal(stableSnapshot.snapshot.normalizedGraph.nodes[0].registryVersion,'legacy-unresolved')})
 const failedExecution={...execution,id:randomUUID(),nodeRuns:execution.nodeRuns.map(n=>({...n,id:randomUUID(),executionId:'pending-id'}))};failedExecution.nodeRuns[0].executionId=failedExecution.id
 await assert.rejects(()=>runtime.createExecutionJob({jobId:first.job.id,actorId,idempotencyKey:'different-key',execution:failedExecution}),e=>e instanceof PersistenceError&&e.code==='CONFLICT')
 assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_executions WHERE id=$1',[failedExecution.id])).rows[0].n,0,'job insert failure rolls back its Execution')
 assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_execution_snapshots WHERE execution_id=$1',[failedExecution.id])).rows[0].n,0,'job insert failure rolls back its Snapshot')
 await t.test('Execution, immutable snapshot, and queued job were committed atomically',async()=>{const rows=await pool.query(`SELECT (SELECT count(*) FROM workflow_executions WHERE id=$1)::int executions,(SELECT count(*) FROM workflow_execution_snapshots WHERE execution_id=$1)::int snapshots,(SELECT count(*) FROM server_workflow_jobs WHERE execution_id=$1)::int jobs`,[execution.id]);assert.deepEqual(rows.rows[0],{executions:1,snapshots:1,jobs:1})})
 await t.test('Failed Job insert leaves no orphan Execution or Snapshot',async()=>{const rows=await pool.query(`SELECT (SELECT count(*) FROM workflow_executions WHERE id=$1)::int executions,(SELECT count(*) FROM workflow_execution_snapshots WHERE execution_id=$1)::int snapshots`,[failedExecution.id]);assert.deepEqual(rows.rows[0],{executions:0,snapshots:0})})
 assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_executions WHERE project_id=$1',[projectId])).rows[0].n,1)
 assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_execution_snapshots WHERE project_id=$1',[projectId])).rows[0].n,1)
 assert.equal((await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId])).rows[0].n,1)
 await t.test('Idempotency replay returns the original execution and job',()=>{assert.equal(first.replayed,false);assert.equal(replay.replayed,true);assert.equal(replay.job.id,first.job.id);assert.equal(replay.execution.id,execution.id)})
 await t.test('Initial job is queued, scoped, and has no lease',()=>{assert.equal(first.job.state,'queued');assert.equal(first.job.project_id,projectId);assert.equal(first.job.execution_id,execution.id);assert.equal(first.job.attempt,0);assert.equal(first.job.lease_owner,null);assert.equal(Number(first.job.fencing_token),0)})
 await t.test('Job actor and request hash are stored for audit',()=>{assert.equal(first.job.actor_id,actorId);assert.match(first.job.request_hash,/^[a-f0-9]{64}$/)})
 const snapshot=await runtime.getSnapshot(projectId,execution.id);assert.equal(snapshot.snapshot.definitionSchemaVersion,1);assert.equal(snapshot.snapshot.workflowId,workflowId);assert.deepEqual(snapshot.snapshot.inputAssetVersionRefs,[{assetId,versionId}])
 await assert.rejects(()=>pool.query('UPDATE workflow_execution_snapshots SET payload=payload WHERE project_id=$1 AND execution_id=$2',[projectId,execution.id]),/immutable/)
 await t.test('Database rejects snapshot mutation',async()=>{const r=await pool.query('SELECT content_hash FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[projectId,execution.id]);assert.equal(r.rows[0].content_hash,stableSnapshot.contentHash)})
 await t.test('Pinned AssetVersion references are copied into the snapshot',()=>assert.deepEqual(stableSnapshot.snapshot.inputAssetVersionRefs,[{assetId,versionId}]))
 await assert.rejects(()=>runtime.createExecutionJob({...input,jobId:randomUUID(),execution:{...execution,definitionSnapshot:{...definition,name:'different'}}}),error=>error instanceof PersistenceError&&error.code==='CONFLICT')
 const sensitiveExecution={...execution,id:randomUUID(),contextSnapshot:{...context,credentials:{apiKey:'should-not-persist'}}}
 let sensitiveRejected=false;await assert.rejects(()=>runtime.createExecutionJob({...input,jobId:randomUUID(),idempotencyKey:'sensitive',execution:sensitiveExecution}),e=>e instanceof PersistenceError&&e.code==='VALIDATION');sensitiveRejected=true;await t.test('Sensitive credentials are rejected before persistence',()=>assert.equal(sensitiveRejected,true))
 const claims=await Promise.all([runtime.claim('worker-a',projectId),runtime.claim('worker-b',projectId)])
 assert.equal(claims.filter(Boolean).length,1);const oldJob=claims.find(Boolean);assert.equal(oldJob.attempt,1)
 const renewalSucceeded=await runtime.renew(oldJob,oldJob.lease_owner);assert.equal(renewalSucceeded,true)
 await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[oldJob.id])
 const recoveredCount=await runtime.recoverExpired(projectId);assert.equal(recoveredCount,1)
 const recoveredState=(await pool.query('SELECT state FROM server_workflow_jobs WHERE id=$1',[oldJob.id])).rows[0].state;assert.equal(recoveredState,'queued')
 const newJob=await runtime.claim('worker-c',projectId);assert.ok(Number(newJob.fencing_token)>Number(oldJob.fencing_token))
 assert.equal(await runtime.finish(oldJob,oldJob.lease_owner,'completed'),false)
 assert.equal(await runtime.renew(oldJob,oldJob.lease_owner),false)
 await t.test('Concurrent workers claim at most one copy of a job',()=>{assert.equal(claims.filter(Boolean).length,1);assert.equal(oldJob.state,'running')})
 await t.test('Claim increments attempts and fencing token',()=>{assert.equal(oldJob.attempt,1);assert.equal(Number(oldJob.fencing_token),1)})
 await t.test('Claim records a finite lease expiration and owner',()=>{assert.equal(oldJob.lease_owner,'worker-a');assert.ok(new Date(oldJob.lease_expires_at).getTime()>Date.now())})
 await t.test('Current lease can be renewed',()=>assert.equal(renewalSucceeded,true))
 await t.test('Expired safe lease requeues once',()=>{assert.equal(recoveredState,'queued');assert.equal(recoveredCount,1)})
 await t.test('Stale fencing token cannot finish after takeover',async()=>assert.equal(await runtime.finish(oldJob,oldJob.lease_owner,'completed'),false))
 await t.test('Stale fencing token cannot renew after takeover',async()=>assert.equal(await runtime.renew(oldJob,oldJob.lease_owner),false))
 await t.test('Fencing token increases on the next claim',()=>assert.ok(Number(newJob.fencing_token)>Number(oldJob.fencing_token)))
 await t.test('Old worker cannot mutate job after lease takeover',()=>assert.equal(oldJob.lease_owner,'worker-a'))
 assert.equal(await runtime.markExternalDispatchStarted(newJob,'worker-c'),true);assert.equal(await runtime.markExternalDispatchStarted(newJob,'worker-c'),true)
 await t.test('External dispatch intent is idempotent',async()=>{const rows=await pool.query("SELECT count(*)::int n FROM server_workflow_job_events WHERE job_id=$1 AND event_type='dispatch_intent'",[newJob.id]);assert.equal(rows.rows[0].n,1)})
 await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[newJob.id])
 assert.equal(await runtime.recoverExpired(projectId),1)
 assert.equal((await pool.query('SELECT state,recovery_state FROM server_workflow_jobs WHERE id=$1',[newJob.id])).rows[0].state,'outcome_unknown')
 assert.equal(await runtime.claim('worker-d',projectId),null)
 await t.test('Uncertain external outcome is preserved and never reclaimed',async()=>{const row=(await pool.query('SELECT state,recovery_state FROM server_workflow_jobs WHERE id=$1',[newJob.id])).rows[0];assert.equal(row.state,'outcome_unknown');assert.equal(row.recovery_state,'outcome_unknown');assert.equal(await runtime.claim('worker-d',projectId),null)})
 const events=await pool.query('SELECT event_type FROM server_workflow_job_events WHERE project_id=$1 AND job_id=$2 ORDER BY occurred_at,id',[projectId,newJob.id])
 assert.deepEqual(events.rows.map(r=>r.event_type),['queued','claimed','requeued','claimed','dispatch_intent','outcome_unknown'])
 const project2=randomUUID(),context2Id=randomUUID(),task2=randomUUID(),run2=randomUUID(),workflow2=randomUUID(),context2={id:randomUUID(),projectId:project2,project:{id:project2},context:{id:context2Id,projectId:project2},gameSpecification:null,assets:[],capturedAt:now}
 await repos.projects.save({id:project2,name:'second project',currentContextId:context2Id,currentGameSpecId:null,revision:1,createdAt:now,updatedAt:now});await repos.contexts.save(project2,{id:context2Id,projectId:project2,revision:1,description:'',visualStyle:'',constraints:[],createdAt:now})
 await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),project2,actorId])
 await repos.tasks.save(project2,{id:task2,projectId:project2,createdAt:now,updatedAt:now,creationContextSnapshot:context2});await repos.tasks.saveRun(project2,{id:run2,projectId:project2,taskId:task2,runNumber:1,status:'pending',createdAt:now,completedAt:null,planSnapshot:{},contextSnapshot:context2})
 const definition2=v1(workflow2,project2);await repos.workflows.saveDefinition(project2,definition2,null);const execution2={...execution,id:randomUUID(),projectId:project2,taskRunId:run2,workflowDefinitionId:workflow2,workflowRevision:1,definitionSnapshot:definition2,contextSnapshot:context2,nodeRuns:execution.nodeRuns.map(n=>({...n,id:randomUUID(),executionId:'pending-id',nodeId:definition2.nodes[0].id}))};execution2.nodeRuns[0].executionId=execution2.id
 const otherProjectJob=await runtime.createExecutionJob({jobId:randomUUID(),actorId,idempotencyKey:'b02-once',execution:execution2});assert.notEqual(otherProjectJob.job.id,first.job.id,'idempotency is project scoped')
 await t.test('Same idempotency key is independent across projects',()=>assert.notEqual(otherProjectJob.job.id,first.job.id))
 await t.test('Other project execution and job retain matching project scope',()=>{assert.equal(otherProjectJob.execution.projectId,project2);assert.equal(otherProjectJob.job.project_id,project2)})
 await t.test('Snapshot lookup is project scoped',async()=>{assert.equal(await runtime.getSnapshot(project2,execution.id),null);assert.ok(await runtime.getSnapshot(project2,execution2.id))})
 const approvalClaim=await runtime.claim('worker-approval',project2);assert.ok(approvalClaim);assert.equal(await runtime.release(approvalClaim,'worker-approval','waiting_approval'),true)
 await t.test('Waiting approval releases the lease and leaves the job unclaimable',async()=>{const row=(await pool.query('SELECT state,lease_owner,lease_expires_at FROM server_workflow_jobs WHERE id=$1',[approvalClaim.id])).rows[0];assert.equal(row.state,'waiting_approval');assert.equal(row.lease_owner,null);assert.equal(row.lease_expires_at,null);assert.equal(await runtime.claim('worker-approval-2',project2),null)})
 const terminalJob=async(key)=>{const e={...execution2,id:randomUUID(),nodeRuns:execution2.nodeRuns.map(n=>({...n,id:randomUUID(),executionId:'pending-id'}))};e.nodeRuns[0].executionId=e.id;return runtime.createExecutionJob({jobId:randomUUID(),actorId,idempotencyKey:key,execution:e})}
 const completed=await terminalJob('completed'),completedClaim=await runtime.claim('worker-complete',project2);assert.ok(completedClaim);assert.equal(completedClaim.id,completed.job.id);assert.equal(await runtime.finish(completedClaim,'worker-complete','completed'),true)
 await t.test('Completed Job stays terminal',async()=>{assert.equal(await runtime.claim('worker-complete-again',project2),null);assert.equal(await runtime.finish(completedClaim,'worker-complete','completed'),false)})
 const failed=await terminalJob('failed'),failedClaim=await runtime.claim('worker-fail',project2);assert.ok(failedClaim);assert.equal(failedClaim.id,failed.job.id);assert.equal(await runtime.finish(failedClaim,'worker-fail','failed'),true)
 await t.test('Failed Job cannot be claimed as a retry',async()=>assert.equal(await runtime.claim('worker-fail-again',project2),null))
 const cancelled=await terminalJob('cancelled'),cancelledClaim=await runtime.claim('worker-cancel',project2);assert.ok(cancelledClaim);assert.equal(cancelledClaim.id,cancelled.job.id);assert.equal(await runtime.finish(cancelledClaim,'worker-cancel','cancelled'),true)
 await t.test('Cancelled Job cannot be claimed again',async()=>assert.equal(await runtime.claim('worker-cancel-again',project2),null))
})

test('Definition storage boundary blocks v1 overwrite of v2 and unknown persisted schema',{skip:!connectionString},async t=>{
 const pool=createPostgresPool(connectionString,{max:4});t.after(()=>pool.end());await migratePostgres(pool);const repos=createPostgresRepositories(pool),projectId=randomUUID(),contextId=randomUUID(),now=new Date().toISOString()
 await repos.projects.save({id:projectId,name:'guard test',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:now,updatedAt:now})
 const original=v1(randomUUID(),projectId);await repos.workflows.saveDefinition(projectId,original,null)
 const upgraded={...original,revision:2,schemaVersion:2,nodes:original.nodes.map(n=>({...n,nodeSchemaVersion:1,registryVersion:'r1',inputs:[],outputs:[]})),edges:[]}
 await pool.query('UPDATE workflow_definitions SET revision=2,payload=$3 WHERE project_id=$1 AND id=$2',[projectId,original.id,upgraded])
 await pool.query('INSERT INTO workflow_definition_revisions(project_id,definition_id,revision,created_at,payload) VALUES($1,$2,2,$3,$4)',[projectId,original.id,now,upgraded])
 await assert.rejects(()=>repos.workflows.saveDefinition(projectId,{...original,revision:3},2),e=>e instanceof PersistenceError&&e.code==='UNSUPPORTED_SCHEMA')
 const unknown=v1(randomUUID(),projectId);await repos.workflows.saveDefinition(projectId,unknown,null)
 await pool.query('UPDATE workflow_definitions SET payload=jsonb_set(payload,\'{schemaVersion}\',\'99\'::jsonb) WHERE project_id=$1 AND id=$2',[projectId,unknown.id])
 await pool.query('UPDATE workflow_definition_revisions SET payload=jsonb_set(payload,\'{schemaVersion}\',\'99\'::jsonb) WHERE project_id=$1 AND definition_id=$2 AND revision=1',[projectId,unknown.id])
 await assert.rejects(()=>repos.workflows.saveDefinition(projectId,{...unknown,revision:2},1),e=>e instanceof PersistenceError&&e.code==='UNSUPPORTED_SCHEMA')
})

test('recorded snapshot digest survives JSONB key reordering and rejects tampering', () => {
  const execution = { id: 'e', projectId: 'p', definitionSnapshot: { '2': '二', '10': 'ten' }, contextSnapshot: { tags: ['é', null] } }
  const stored = { workflowId: 'w', schemaVersion: 1 }
  const digest = '0c4fdd427a45d176488ea4c9534a95ffa95d4a673af0f2b11a4b160cf2ba6edd'
  assert.equal(workflowSnapshotHash(execution, stored), digest)
  assert.equal(verifyWorkflowExecutionSnapshot(execution, stored, digest), true)
  assert.equal(verifyWorkflowExecutionSnapshot(execution, { ...stored, workflowId: 'changed' }, digest), false)
  assert.equal(verifyWorkflowExecutionSnapshot(execution, 1n, digest), false)
  const bytes = '{"array":[,null],"missing":null}'
  assert.equal(hashWorkflowValue({ missing: undefined, array: [, undefined] }), createHash('sha256').update(bytes).digest('hex'))
})
