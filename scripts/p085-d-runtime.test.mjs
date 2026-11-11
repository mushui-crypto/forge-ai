import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* test database is optional */ }
const connectionString=process.env.DATABASE_URL_TEST

test('P08.5-D lease recovery requeues only safe checkpoints and never replays ambiguous model work', {skip:!connectionString}, async t=>{
  const {createPostgresPool,migratePostgres,withTransaction}=await import('../server/src/persistence/postgres.ts')
  const {AgentJobQueue}=await import('../server/src/modules/agent-runtime/job-queue.ts')
  const {ServerAgentRunner}=await import('../server/src/modules/agent-runtime/runner.ts')
  const pool=createPostgresPool(connectionString,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
  const suffix=randomUUID(),email=`p085d-${suffix}@forge.example`,password='Forge-D-Integration-Password-42!'
  const register=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',`import {createPostgresPool} from './server/src/persistence/postgres.ts';import {IdentityService} from './server/src/modules/identity/service.ts';const p=createPostgresPool(process.env.DATABASE_URL_TEST);try{const r=await new IdentityService(p,{sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60}).register(process.env.TEST_EMAIL,process.env.TEST_PASSWORD,'D test');console.log(JSON.stringify(r))}finally{await p.end()}`],{cwd:process.cwd(),env:{...process.env,TEST_EMAIL:email,TEST_PASSWORD:password},encoding:'utf8'})
  assert.equal(register.status,0,register.stderr)
  const identity=JSON.parse(register.stdout),userId=identity.user.id,sessionId=identity.sessionId,projectId=randomUUID(),contextId=randomUUID(),taskId=randomUUID(),runId=randomUUID(),at=new Date().toISOString()
  const contextRecord={id:contextId,projectId,revision:1,description:'',visualStyle:'',constraints:[],createdAt:at}
  await pool.query(`INSERT INTO projects(id,name,current_context_id,revision,created_at,updated_at,payload) VALUES($1,'D queue test',$2,1,$3,$3,$4)`,[projectId,contextId,at,{id:projectId,name:'D queue test',currentContextId:contextId,revision:1,createdAt:at,updatedAt:at}])
  await pool.query(`INSERT INTO project_contexts(id,project_id,revision,created_at,payload) VALUES($1,$2,1,$3,$4)`,[contextId,projectId,at,contextRecord])
  await pool.query(`INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')`,[randomUUID(),projectId,userId])
  const context={id:randomUUID(),projectId,project:{id:projectId},context:{id:randomUUID(),projectId},gameSpecification:null,assets:[],capturedAt:at}
  const plan={id:randomUUID(),taskId,projectId,revision:1,steps:[],workflowSelection:null,status:'confirmed',confirmation:{actorId:userId,at},createdAt:at}
  const task={id:taskId,projectId,initiator:'user',intent:'test queue',source:{kind:'task'},creationContextSnapshot:context,planId:plan.id,runIds:[runId],latestRunId:runId,createdAt:at,updatedAt:at}
  const run={id:runId,taskId,projectId,runNumber:1,status:'running',planSnapshot:plan,contextSnapshot:context,steps:[{id:'canvas-step',title:'Create Canvas object',status:'pending',inputRefs:[],outputRefs:[],error:null},{id:'image-step',title:'Generate image',status:'pending',inputRefs:[],outputRefs:[],error:null}],logs:[],workflowExecutionIds:[],budgetSnapshot:{},artifactRefs:[],createdAt:at,startedAt:at,completedAt:null,error:null}
  await pool.query(`INSERT INTO tasks(id,project_id,revision,created_at,updated_at,creation_context_snapshot,payload) VALUES($1,$2,1,$3,$3,$4,$5)`,[taskId,projectId,at,context,task])
  await pool.query(`INSERT INTO task_runs(id,project_id,task_id,run_number,status,created_at,plan_snapshot,context_snapshot,payload) VALUES($1,$2,$3,1,'running',$4,$5,$6,$7)`,[runId,projectId,taskId,at,plan,context,run])
  const queue=new AgentJobQueue(pool,2),job=await withTransaction(pool,({client})=>queue.enqueue(client,{id:randomUUID(),projectId,taskId,taskRunId:runId,sessionId,actorId:userId,idempotencyKey:`queue:${suffix}`,payloadHash:'hash'}))
  const lifecycleRunner=new ServerAgentRunner(pool,{});let releaseRecovery,enteredRecovery,claimCalls=0
  const recoveryStarted=new Promise(resolve=>{enteredRecovery=resolve}),recoveryGate=new Promise(resolve=>{releaseRecovery=resolve})
  lifecycleRunner.queue.recoverExpired=async()=>{enteredRecovery();await recoveryGate;return 0};lifecycleRunner.queue.claim=async()=>{claimCalls++;return null}
  const activePoll=lifecycleRunner.runOnce(projectId);await recoveryStarted;lifecycleRunner.stop();let becameIdle=false
  const waiting=lifecycleRunner.waitForIdle().then(()=>{becameIdle=true});await new Promise(resolve=>setImmediate(resolve));assert.equal(becameIdle,false,'shutdown must wait for the active worker poll')
  releaseRecovery();assert.equal(await activePoll,false);await waiting;assert.equal(claimCalls,0,'a worker stopped during recovery must not claim another job')
  assert.equal((await pool.query('SELECT state FROM server_agent_jobs WHERE id=$1',[job.id])).rows[0].state,'queued','shutdown must leave work queued for another worker')
  const claims=await Promise.all([queue.claim(`worker-a-${suffix}`,projectId),queue.claim(`worker-b-${suffix}`,projectId)])
  assert.equal(claims.filter(Boolean).length,1)
  const claimed=claims.find(Boolean);assert.equal(claimed.id,job.id)
  await pool.query(`UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1`,[job.id])
  assert.equal(await queue.recoverExpired(projectId),1)
  const state=await pool.query(`SELECT state FROM server_agent_jobs WHERE id=$1`,[job.id]);assert.equal(state.rows[0].state,'queued','a lease lost before any Invocation or step can be retried safely')
  const runState=await pool.query(`SELECT status,payload->>'status' payload_status FROM task_runs WHERE id=$1`,[runId]);assert.equal(runState.rows[0].status,'pending');assert.equal(runState.rows[0].payload_status,'pending')
  assert.deepEqual((await queue.history(projectId,job.id)).map(row=>row.event_type),['queued','claimed','requeued'])
  const safeRecovery=await pool.query(`SELECT reason,previous_state,recovered_state,payload FROM server_agent_recovery_records WHERE project_id=$1 AND job_id=$2`,[projectId,job.id]);assert.equal(safeRecovery.rows[0].reason,'lease_expired_before_execution');assert.equal(safeRecovery.rows[0].recovered_state,'queued');assert.equal(safeRecovery.rows[0].payload.retrySafe,true);assert.equal(safeRecovery.rows[0].payload.providerReplay,false)
  assert.equal((await pool.query('SELECT count(*)::int count FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2',[projectId,runId])).rows[0].count,0,'safe pre-execution recovery must not have a Model or Tool Invocation')
  const reclaimed=await queue.claim(`worker-c-${suffix}`,projectId);assert.equal(reclaimed?.id,job.id)
  const checkpointRun={...run,status:'running',steps:[{...run.steps[0],status:'succeeded',outputRefs:['asset-version-1']},run.steps[1]]};await pool.query('UPDATE task_runs SET status=$2,payload=$3 WHERE project_id=$1 AND id=$4',[projectId,'running',checkpointRun,runId])
  const completedTool={id:randomUUID(),projectId,taskId,taskRunId:runId,kind:'tool',name:'asset_specification.create',status:'succeeded',startedAt:new Date().toISOString(),completedAt:new Date().toISOString(),provider:'forge-tool-registry',input:{stepIndex:0,parameters:{usage:'concept'}},output:{kind:'asset_version',assetId:'asset-1',versionId:'asset-version-1'}}
  await pool.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,completed_at,provider,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[completedTool.id,projectId,taskId,runId,'tool','succeeded',completedTool.startedAt,completedTool.completedAt,completedTool.provider,completedTool])
  const committedImage={id:randomUUID(),projectId,taskId,taskRunId:runId,kind:'model',name:'image.generate',status:'succeeded',startedAt:new Date().toISOString(),completedAt:new Date().toISOString(),provider:'tokenbox',input:{stepIndex:0,tool:'asset_specification.create',parameters:{usage:'concept'}},output:{byteLength:128,sha256:'fixture'}}
  await pool.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,completed_at,provider,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[committedImage.id,projectId,taskId,runId,'model','succeeded',committedImage.startedAt,committedImage.completedAt,committedImage.provider,committedImage])
  const committedDecision={id:randomUUID(),projectId,taskId,taskRunId:runId,kind:'model',name:'agent.next_step',status:'succeeded',startedAt:new Date().toISOString(),completedAt:new Date().toISOString(),provider:'tokenbox',input:{decisionKey:`${runId}:next:0`},output:{nextStepIndex:1,input:{},reason:'Continue after the stored tool result.'}}
  await pool.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,completed_at,provider,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[committedDecision.id,projectId,taskId,runId,'model','succeeded',committedDecision.startedAt,committedDecision.completedAt,committedDecision.provider,committedDecision])
  await pool.query(`UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1`,[job.id])
  assert.equal(await queue.recoverExpired(projectId),1)
  const checkpointRecovery=await pool.query(`SELECT reason,payload FROM server_agent_recovery_records WHERE project_id=$1 AND job_id=$2 ORDER BY occurred_at,id`,[projectId,job.id]);assert.equal(checkpointRecovery.rows[1].reason,'lease_expired_after_committed_steps');assert.equal(checkpointRecovery.rows[1].payload.completedStepsSkipped,1)
  const checkpointState=await pool.query('SELECT state FROM server_agent_jobs WHERE id=$1',[job.id]);assert.equal(checkpointState.rows[0].state,'queued')
  const checkpointRunState=await pool.query('SELECT status,payload FROM task_runs WHERE id=$1',[runId]);assert.equal(checkpointRunState.rows[0].status,'pending');assert.equal(checkpointRunState.rows[0].payload.steps[0].status,'succeeded');assert.equal(checkpointRunState.rows[0].payload.steps[1].status,'pending')
  const secondReclaim=await queue.claim(`worker-d-${suffix}`,projectId);assert.equal(secondReclaim?.id,job.id)
  const activeRun={...checkpointRun,status:'running',steps:[checkpointRun.steps[0],{...run.steps[1],status:'running'}]};await pool.query('UPDATE task_runs SET status=$2,payload=$3 WHERE project_id=$1 AND id=$4',[projectId,'running',activeRun,runId])
  const activeTool={id:randomUUID(),projectId,taskId,taskRunId:runId,kind:'tool',name:'asset_specification.create',status:'pending',startedAt:new Date().toISOString(),completedAt:null,provider:'forge-tool-registry',input:{usage:'concept'}}
  const modelInvocation={id:randomUUID(),projectId,taskId,taskRunId:runId,kind:'model',name:'image.generate',status:'pending',startedAt:new Date().toISOString(),completedAt:null,provider:'tokenbox',input:{prompt:'uncertain request'}}
  for(const invocation of [activeTool,modelInvocation])await pool.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[invocation.id,projectId,taskId,runId,invocation.kind,'pending',invocation.startedAt,invocation])
  await pool.query(`UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1`,[job.id])
  assert.equal(await queue.recoverExpired(projectId),1)
  const uncertainState=await pool.query(`SELECT state FROM server_agent_jobs WHERE id=$1`,[job.id]);assert.equal(uncertainState.rows[0].state,'outcome_unknown')
  const pausedRun=await pool.query(`SELECT status,payload->>'status' payload_status FROM task_runs WHERE id=$1`,[runId]);assert.equal(pausedRun.rows[0].status,'paused');assert.equal(pausedRun.rows[0].payload_status,'paused')
  const uncertainInvocations=await pool.query('SELECT id,status FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2',[projectId,runId]);assert.equal(uncertainInvocations.rows.find(row=>row.id===completedTool.id).status,'succeeded');assert.equal(uncertainInvocations.rows.find(row=>row.id===activeTool.id).status,'outcome_unknown');assert.equal(uncertainInvocations.rows.find(row=>row.id===modelInvocation.id).status,'outcome_unknown')
  assert.deepEqual((await queue.history(projectId,job.id)).map(row=>row.event_type),['queued','claimed','requeued','claimed','requeued','claimed','outcome_unknown'])
  const recovery=await pool.query(`SELECT reason,previous_state,recovered_state,payload FROM server_agent_recovery_records WHERE project_id=$1 AND job_id=$2 ORDER BY occurred_at,id`,[projectId,job.id]);assert.equal(recovery.rows[2].reason,'lease_expired');assert.equal(recovery.rows[2].recovered_state,'outcome_unknown');assert.equal(recovery.rows[2].payload.automaticReplay,false)
  assert.equal(await queue.claim(`worker-e-${suffix}`,projectId),null)
  const replay=await withTransaction(pool,({client})=>queue.enqueue(client,{id:randomUUID(),projectId,taskId,taskRunId:runId,sessionId,actorId:userId,idempotencyKey:`queue:${suffix}`,payloadHash:'hash'}));assert.equal(replay.id,job.id)
})
