import assert from 'node:assert/strict'
import test from 'node:test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createApiHandler} from '../server/src/api/router.ts'
import {randomUUID} from 'node:crypto'
import {createPostgresPool,migratePostgres,createPostgresRepositories} from '../server/src/persistence/postgres.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {createBusinessApiHandler} from '../server/src/api/business-router.ts'
import {WorkflowPersistence} from '../server/src/modules/workflow-runtime/persistence.ts'
import {createNodeRegistry,workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'

try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{}
const connectionString=process.env.DATABASE_URL_TEST
const origin='http://127.0.0.1:4173'
const config={environment:'test',corsOrigins:new Set([origin]),sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const now=()=>new Date().toISOString()
const user=async(identity,label)=>identity.register(`p09b03-${label}-${randomUUID()}@forge.example`,'P09-B03-Test-Password-42!','B03 test')
const cookieFor=issued=>`forge_session=${encodeURIComponent(issued.token)}; forge_csrf=${encodeURIComponent(issued.csrfToken)}`
const fakeManifest=(typeId)=>{const source=workflowNodeRegistry.manifests.find(item=>item.typeId===typeId);assert.ok(source,`missing builtin manifest ${typeId}`);const registry=createNodeRegistry([{...source,availability:'available',executable:true,executorId:'test.fake',adapterVersion:'test-v1'}]);assert.equal(registry.ok,true);return registry.value}
const makeHandler=(pool,identity,registry)=>createBusinessApiHandler(pool,identity,config,registry?{registry,maxStarts:100}:undefined)
const call=(handler,path,{method='GET',actor,body={},key=randomUUID()}={})=>handler({method,url:path,headers:{cookie:actor?cookieFor(actor):'',origin,...(method==='GET'?{}:{'x-csrf-token':actor?.csrfToken??'', 'idempotency-key':key})}},new URL(path,'http://localhost').pathname,body,randomUUID())

 test('P09-B03 Workflow Execution API, authorization, controls, and PostgreSQL persistence',{skip:!connectionString},async t=>{
  const pool=createPostgresPool(connectionString,{max:12});t.after(()=>pool.end());await migratePostgres(pool)
  const identity=new IdentityService(pool,config),repos=createPostgresRepositories(pool),persistence=new WorkflowPersistence(pool),projectId=randomUUID(),contextId=randomUUID(),at=now()
  await repos.projects.save({id:projectId,name:'B03 API project',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at})
  await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,description:'test context',visualStyle:'',constraints:[],createdAt:at})
  const owner=await user(identity,'owner'),editor=await user(identity,'editor'),admin=await user(identity,'admin'),viewer=await user(identity,'viewer')
  for(const [issued,role] of [[owner,'owner'],[editor,'editor'],[admin,'admin'],[viewer,'viewer']])await pool.query('INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,\'active\')',[randomUUID(),projectId,issued.user.id,role])
  const definitionId=randomUUID(),definition={id:definitionId,projectId,revision:1,name:'Text source',createdAt:at,nodes:[{id:'text-node',type:'asset.text@1',parameters:{text:'fixed'}}],edges:[]}
  await repos.workflows.saveDefinition(projectId,definition,null)
  const fake=fakeManifest('asset.text@1'),handler=makeHandler(pool,identity,fake)
  const createBody={definitionId,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
  const firstKey=`create:${randomUUID()}`,first=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:createBody,key:firstKey})
  assert.equal(first.status,202,JSON.stringify(first.error));assert.equal(first.data.workflowId,definitionId);assert.equal(first.data.status,'pending');assert.ok(first.data.jobId);assert.equal(first.data.definitionRevision,1)
  const executionId=first.data.executionId,jobId=first.data.jobId
  await t.test('Owner creates one pending Execution and returns its durable Job',async()=>{const row=await pool.query('SELECT e.status,j.state FROM workflow_executions e JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id WHERE e.project_id=$1 AND e.id=$2',[projectId,executionId]);assert.deepEqual(row.rows[0],{status:'pending',state:'queued'})})
  await t.test('Execution, snapshot, TaskRun and Job are one creation result',async()=>{const rows=await pool.query(`SELECT (SELECT count(*) FROM workflow_executions WHERE id=$1)::int executions,(SELECT count(*) FROM workflow_execution_snapshots WHERE execution_id=$1)::int snapshots,(SELECT count(*) FROM server_workflow_jobs WHERE id=$2)::int jobs,(SELECT count(*) FROM task_runs WHERE id=$3)::int runs`,[executionId,jobId,first.data.taskRunId]);assert.deepEqual(rows.rows[0],{executions:1,snapshots:1,jobs:1,runs:1})})
  await t.test('Creation emits a queued event and does not claim a running status',async()=>{const row=await pool.query('SELECT event_type FROM server_workflow_job_events WHERE project_id=$1 AND job_id=$2 ORDER BY occurred_at,id',[projectId,jobId]);assert.deepEqual(row.rows.map(item=>item.event_type),['queued']);assert.equal(first.data.status,'pending')})
  const replay=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:createBody,key:firstKey})
  await t.test('Same key and request replays the existing Execution',()=>{assert.equal(replay.status,200);assert.equal(replay.data.replayed,true);assert.equal(replay.data.executionId,executionId);assert.equal(replay.data.jobId,jobId)})
  const conflict=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:{...createBody,scope:{kind:'single',nodeIds:['text-node']}},key:firstKey})
  await t.test('Same key with a different semantic request conflicts',()=>{assert.equal(conflict.status,409);assert.equal(conflict.error.code,'IDEMPOTENCY_CONFLICT')})
  const beforeConcurrent=await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId]),parallelKey=`parallel:${randomUUID()}`
  const parallel=await Promise.all([call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:createBody,key:parallelKey}),call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:createBody,key:parallelKey})])
  await t.test('Concurrent identical requests create exactly one durable Job',async()=>{assert.deepEqual(parallel.map(item=>item.status).sort(),[200,202]);assert.equal(new Set(parallel.map(item=>item.data.executionId)).size,1);assert.equal((await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId])).rows[0].n,beforeConcurrent.rows[0].n+1)})
  const editorCreate=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:editor,body:createBody,key:`editor:${randomUUID()}`})
  await t.test('Editor can create execution under existing workflow.execute policy',()=>assert.equal(editorCreate.status,202))
  for(const [label,actor] of [['Admin',admin],['Viewer',viewer]]){const denied=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor,body:createBody,key:`denied:${label}:${randomUUID()}`});await t.test(`${label} does not receive execution permission`,()=>{assert.equal(denied.status,404);assert.equal(denied.error.code,'NOT_FOUND')})}
  const unauthenticated=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',body:createBody,key:`unauth:${randomUUID()}`})
  await t.test('Unauthenticated create is rejected',()=>{assert.equal(unauthenticated.status,401);assert.equal(unauthenticated.error.code,'UNAUTHENTICATED')})
  const noCsrf=await handler({method:'POST',url:'/api/v1/projects/x/workflows/executions',headers:{cookie:cookieFor(owner),origin,'idempotency-key':`csrf:${randomUUID()}`}},'/api/v1/projects/x/workflows/executions',createBody,randomUUID())
  await t.test('Mutation requires a valid CSRF token',()=>{assert.equal(noCsrf.status,403);assert.equal(noCsrf.error.code,'CSRF')})
  const productionHandler=makeHandler(pool,identity),unsupported=await call(productionHandler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:createBody,key:`prod-cap:${randomUUID()}`})
  await t.test('Production Registry rejects currently non-executable nodes clearly',()=>{assert.equal(unsupported.status,503);assert.equal(unsupported.error.code,'UNSUPPORTED_NODE_CAPABILITY')})
  const afterUnsupported=await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId])
  await t.test('Unavailable production node capability leaves no Execution or Job',()=>assert.equal(afterUnsupported.rows[0].n,beforeConcurrent.rows[0].n+2))
  const list=await call(handler,`/api/v1/projects/${projectId}/workflows/executions?status=pending&limit=1`,{actor:viewer})
  await t.test('Viewer can list paged execution summaries with status filtering',()=>{assert.equal(list.status,200,JSON.stringify(list.error));assert.equal(list.data.readModelVersion,1);assert.equal(list.data.items.length,1);assert.ok(list.data.nextCursor)})
  const nextPage=await call(handler,`/api/v1/projects/${projectId}/workflows/executions?status=pending&limit=1&cursor=${encodeURIComponent(list.data.nextCursor)}`,{actor:viewer})
  await t.test('List cursor is stable and advances within the same filter',()=>{assert.equal(nextPage.status,200);assert.equal(nextPage.data.items.length,1);assert.notEqual(nextPage.data.items[0].id,list.data.items[0].id)})
  const wrongCursor=await call(handler,`/api/v1/projects/${projectId}/workflows/executions?status=failed&limit=1&cursor=${encodeURIComponent(list.data.nextCursor)}`,{actor:viewer})
  await t.test('Cursor cannot be reused with another filter',()=>{assert.equal(wrongCursor.status,400);assert.equal(wrongCursor.error.code,'INVALID_CURSOR')})
  const invalidLimit=await call(handler,`/api/v1/projects/${projectId}/workflows/executions?limit=101`,{actor:viewer})
  await t.test('List rejects out of range page sizes',()=>{assert.equal(invalidLimit.status,400);assert.equal(invalidLimit.error.code,'INVALID_LIMIT')})
  const detail=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}`,{actor:viewer})
  await t.test('Viewer detail is a summary without definition parameters or execution context',()=>{assert.equal(detail.status,200);assert.equal(detail.data.readModelVersion,1);assert.equal(detail.data.execution.id,executionId);assert.equal(Object.hasOwn(detail.data,'definition'),false);assert.equal(Object.hasOwn(detail.data,'context'),false)})
  const privilegedDetail=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}`,{actor:owner})
  await t.test('Owner can read the protected Definition and Context projection',()=>{assert.equal(privilegedDetail.status,200);assert.equal(privilegedDetail.data.definition.id,definitionId);assert.equal(privilegedDetail.data.context.projectId,projectId)})
  const nodes=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/nodes?limit=10`,{actor:viewer})
  await t.test('NodeRun endpoint is project scoped and returns safe node summaries',()=>{assert.equal(nodes.status,200);assert.equal(nodes.data.readModelVersion,1);assert.equal(nodes.data.items.length,1);assert.equal(nodes.data.items[0].nodeId,'text-node');assert.equal(Object.hasOwn(nodes.data.items[0],'parameters'),false)})
  const events=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/logs?limit=10`,{actor:viewer})
  await t.test('Log endpoint exposes event metadata without raw payloads',()=>{assert.equal(events.status,200);assert.equal(events.data.readModelVersion,1);assert.equal(events.data.items[0].type,'queued');assert.equal(Object.hasOwn(events.data.items[0],'payload'),false)})
  const project2=randomUUID(),context2=randomUUID(),other=await user(identity,'other'),otherAt=now()
  await repos.projects.save({id:project2,name:'Other B03 project',currentContextId:context2,currentGameSpecId:null,revision:1,createdAt:otherAt,updatedAt:otherAt});await repos.contexts.save(project2,{id:context2,projectId:project2,revision:1,description:'',visualStyle:'',constraints:[],createdAt:otherAt});await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),project2,other.user.id])
  const otherExecution=await call(handler,`/api/v1/projects/${project2}/workflows/executions/${executionId}`,{actor:other})
  await t.test('Another project cannot read an Execution by ID',()=>{assert.equal(otherExecution.status,404);assert.equal(otherExecution.error.code,'NOT_FOUND')})
  const hiddenWorkflow={...definition,id:randomUUID(),projectId:project2};await repos.workflows.saveDefinition(project2,hiddenWorkflow,null)
  const crossWorkflow=await call(handler,`/api/v1/projects/${project2}/workflows/executions`,{method:'POST',actor:other,body:{...createBody,definitionId,scope:{kind:'all',nodeIds:[]}},key:`cross:${randomUUID()}`})
  await t.test('Another project cannot execute a foreign Workflow ID',()=>{assert.equal(crossWorkflow.status,404);assert.equal(crossWorkflow.error.code,'NOT_FOUND')})
  const crossCancel=await call(handler,`/api/v1/projects/${project2}/workflows/executions/${executionId}/cancel`,{method:'POST',actor:other,body:{expectedRevision:1},key:`cross-cancel:${randomUUID()}`})
  await t.test('Another project cannot cancel an Execution by ID',()=>{assert.equal(crossCancel.status,404);assert.equal(crossCancel.error.code,'NOT_FOUND')})
  const crossRetry=await call(handler,`/api/v1/projects/${project2}/workflows/executions/${executionId}/retry`,{method:'POST',actor:other,body:{expectedRevision:1,reuseSuccessfulOutputs:false},key:`cross-retry:${randomUUID()}`})
  await t.test('Another project cannot retry an Execution by ID',()=>{assert.equal(crossRetry.status,404);assert.equal(crossRetry.error.code,'NOT_FOUND')})
  const badRevision=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:{...createBody,definitionRevision:99},key:`revision:${randomUUID()}`})
  await t.test('A missing persisted Definition revision returns a conflict',()=>{assert.equal(badRevision.status,409);assert.equal(badRevision.error.code,'REVISION_CONFLICT')})
  const badScope=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:{...createBody,scope:{kind:'single',nodeIds:[]}},key:`scope:${randomUUID()}`})
  await t.test('Scope and node selection must agree',()=>{assert.equal(badScope.status,422);assert.equal(badScope.error.code,'INVALID_EXECUTION_SCOPE')})
  const extraField=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:{...createBody,unexpected:true},key:`schema:${randomUUID()}`})
  await t.test('Request schema rejects unrecognized fields',()=>{assert.equal(extraField.status,400);assert.equal(extraField.error.code,'INVALID_REQUEST')})
  const modelOverride=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:{...createBody,modelOverrides:[{model:'arbitrary'}]},key:`model:${randomUUID()}`})
  await t.test('Unapproved model overrides remain unavailable',()=>{assert.equal(modelOverride.status,503);assert.equal(modelOverride.error.code,'CAPABILITY_UNAVAILABLE')})
  const mismatchedBinding=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:{...createBody,inputs:[{nodeId:'missing',portId:'text',assetId:randomUUID(),versionId:randomUUID()}]},key:`input:${randomUUID()}`})
  await t.test('Bindings to nodes outside the execution scope are rejected',()=>{assert.equal(mismatchedBinding.status,422);assert.equal(mismatchedBinding.error.code,'INVALID_EXECUTION_SCOPE')})
  const cancelQueued=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/cancel`,{method:'POST',actor:owner,body:{expectedRevision:1},key:`cancel:${randomUUID()}`})
  await t.test('Queued cancellation atomically completes Execution, NodeRun, TaskRun and Job',async()=>{assert.equal(cancelQueued.status,200,JSON.stringify(cancelQueued.error));assert.equal(cancelQueued.data.status,'cancelled');const rows=await pool.query(`SELECT e.status,j.state,n.status node_status,t.status task_status FROM workflow_executions e JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id JOIN workflow_node_runs n ON n.project_id=e.project_id AND n.execution_id=e.id JOIN task_runs t ON t.project_id=e.project_id AND t.id=e.task_run_id WHERE e.project_id=$1 AND e.id=$2`,[projectId,executionId]);assert.deepEqual(rows.rows[0],{status:'cancelled',state:'cancelled',node_status:'cancelled',task_status:'cancelled'})})
  const cancelAgain=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/cancel`,{method:'POST',actor:owner,body:{expectedRevision:1},key:`cancel-replay:${randomUUID()}`})
  await t.test('Repeated queued cancellation is idempotent',()=>{assert.equal(cancelAgain.status,200);assert.equal(cancelAgain.data.status,'cancelled')})
  const cancelViewer=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${editorCreate.data.executionId}/cancel`,{method:'POST',actor:viewer,body:{expectedRevision:1},key:`cancel-denied:${randomUUID()}`})
  await t.test('Viewer cannot cancel an Execution',()=>{assert.equal(cancelViewer.status,404);assert.equal(cancelViewer.error.code,'NOT_FOUND')})
  const runningCreate=await call(handler,`/api/v1/projects/${projectId}/workflows/executions`,{method:'POST',actor:owner,body:createBody,key:`running:${randomUUID()}`});await pool.query('UPDATE server_workflow_jobs SET created_at=to_timestamp(0) WHERE id=$1',[runningCreate.data.jobId]);const runningJob=await persistence.claim('b03-worker',projectId)
  assert.ok(runningJob);assert.equal(runningCreate.data.executionId,runningJob.execution_id)
  const runningCancel=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${runningJob.execution_id}/cancel`,{method:'POST',actor:owner,body:{expectedRevision:1},key:`running-cancel:${randomUUID()}`})
  await t.test('Running cancellation records a request without force-ending its lease',async()=>{assert.equal(runningCancel.status,202);assert.equal(runningCancel.data.cancelRequested,true);const job=await pool.query('SELECT state,lease_owner,cancel_requested_at FROM server_workflow_jobs WHERE id=$1',[runningJob.id]);assert.equal(job.rows[0].state,'running');assert.equal(job.rows[0].lease_owner,'b03-worker');assert.ok(job.rows[0].cancel_requested_at)})
  await t.test('Worker cannot complete after the persisted cancellation request',async()=>assert.equal(await persistence.finish(runningJob,'b03-worker','completed'),false))
  await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[runningJob.id]);assert.equal(await persistence.recoverExpired(projectId),1)
  await t.test('Expired running cancellation is completed by safe recovery',async()=>{const row=await pool.query('SELECT e.status,j.state FROM workflow_executions e JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id WHERE e.id=$1',[runningJob.execution_id]);assert.deepEqual(row.rows[0],{status:'cancelled',state:'cancelled'});assert.equal(await persistence.finish(runningJob,'b03-worker','completed'),false)})
  const cancelTerminal=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/cancel`,{method:'POST',actor:owner,body:{expectedRevision:99},key:`terminal-cancel:${randomUUID()}`})
  await t.test('Cancelled terminal state replays without requiring a stale revision',()=>{assert.equal(cancelTerminal.status,200);assert.equal(cancelTerminal.data.status,'cancelled')})
  const retryTerminal=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/retry`,{method:'POST',actor:owner,body:{expectedRevision:2,reuseSuccessfulOutputs:false},key:`retry:${randomUUID()}`})
  await t.test('Terminal retry is explicitly unavailable without safe retry lineage and scheduler',()=>{assert.equal(retryTerminal.status,503);assert.equal(retryTerminal.error.code,'CAPABILITY_UNAVAILABLE')})
  const jobsBeforeRetry=(await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId])).rows[0].n,repeatRetry=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/retry`,{method:'POST',actor:owner,body:{expectedRevision:2,reuseSuccessfulOutputs:false},key:`retry:${executionId}`})
  await t.test('Repeated retry requests remain safely rejected and create no duplicate history',async()=>{assert.equal(repeatRetry.status,503);assert.equal(repeatRetry.error.code,'CAPABILITY_UNAVAILABLE');assert.equal((await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId])).rows[0].n,jobsBeforeRetry)})
  const badRetry=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/retry`,{method:'POST',actor:owner,body:{expectedRevision:2},key:`retry-invalid:${randomUUID()}`})
  await t.test('Retry request schema requires the explicit output reuse choice',()=>{assert.equal(badRetry.status,400);assert.equal(badRetry.error.code,'INVALID_REQUEST')})
  const eventAfterCancel=await call(handler,`/api/v1/projects/${projectId}/workflows/executions/${executionId}/logs?limit=100`,{actor:viewer})
  await t.test('Cancellation history is append only and visible as safe metadata',()=>{assert.equal(eventAfterCancel.status,200);assert.ok(eventAfterCancel.data.items.some(item=>item.type==='cancelled'))})
  await t.test('Workflow start limit sends the remaining delay and queues only the accepted request',async()=>{
    const windowMs=31_000,path=`/api/v1/projects/${projectId}/workflows/executions`
    const server=createServer(createApiHandler({...config,maxBodyBytes:65536},pool,{registry:fake,maxStarts:1,windowMs}))
    server.listen(0,'127.0.0.1')
    try{
      await once(server,'listening')
      const submit=()=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method:'POST',
        headers:{origin,cookie:cookieFor(owner),'x-csrf-token':owner.csrfToken,'content-type':'application/json','idempotency-key':randomUUID()},
        body:JSON.stringify(createBody)})
      const countJobs=async()=>(await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1',[projectId])).rows[0].n
      const before=await countJobs(),start=Date.now(),accepted=await submit()
      assert.equal(accepted.status,202);assert.equal(accepted.headers.get('retry-after'),null)
      const limited=await submit(),body=await limited.json()
      assert.equal(limited.status,429);assert.equal(body.error.code,'RATE_LIMITED');assert.equal(body.error.retryable,true)
      assert.equal(await countJobs(),before+1)
      const delay=limited.headers.get('retry-after')
      assert.match(delay??'',/^[1-9]\d*$/)
      assert.ok(Number(delay)>=Math.max(1,Math.ceil((windowMs-(Date.now()-start))/1000))&&Number(delay)<=Math.ceil(windowMs/1000))
    }finally{await new Promise(resolve=>server.close(resolve))}
  })
 })
