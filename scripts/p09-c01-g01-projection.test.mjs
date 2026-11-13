import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {createPostgresPool,migratePostgres,createPostgresRepositories} from '../server/src/persistence/postgres.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {createApiHandler} from '../server/src/api/router.ts'
import {createNodeRegistry,workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {definitionProjection,withoutCredentials} from '../server/src/modules/workflow-projection/response.ts'

try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{}
const sentinel='TEST_SECRET_DO_NOT_EXPOSE',credential='TEST_CREDENTIAL_NEVER_EXPOSE',origin='http://127.0.0.1:4173'
const config={environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:1024*1024,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}

test('G01 projection whitelist, recursive credentials, and immutable input',()=>{
 const raw={id:'definition',projectId:'project',revision:1,name:sentinel,createdAt:'2026-11-12T00:00:00Z',unknown:sentinel,nodes:[{id:'node',type:'test',unknown:sentinel,parameters:{prompt:'normal business prompt',model:{temperature:0.2,maxTokens:1200},nested:[{API_KEY:credential,keep:'business',credentialRef:{secret:credential}}],auth:{token:credential},echo:credential}}],edges:[]}
 const before=JSON.stringify(raw)
 for(const role of ['admin','viewer']){const value=definitionProjection(raw,role);assert.equal(JSON.stringify(value).includes(sentinel),false);assert.equal(value.kind,'summary');assert.equal('nodes' in value,false);assert.equal('unknown' in value,false)}
 for(const role of ['owner','editor']){const value=definitionProjection(raw,role);assert.equal(value.kind,'detail');assert.equal(value.nodes[0].parameters.prompt,'normal business prompt');assert.deepEqual(value.nodes[0].parameters.model,{temperature:0.2,maxTokens:1200});assert.equal(JSON.stringify(value).includes(credential),false);assert.equal('unknown' in value.nodes[0],false)}
 assert.equal(JSON.stringify(raw),before)
 assert.equal(JSON.stringify(withoutCredentials({nested:[{access_token:credential,Authorization:`Bearer ${credential}`}],url:`https://user:${credential}@example.test/?token=${credential}`})).includes(credential),false)
})

test('G01 real HTTP and PostgreSQL role matrix',async t=>{
 assert.ok(process.env.DATABASE_URL_TEST,'DATABASE_URL_TEST is required; G01 must not silently skip')
 const pool=createPostgresPool(process.env.DATABASE_URL_TEST,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
 const identity=new IdentityService(pool,config),repos=createPostgresRepositories(pool),projectId=randomUUID(),contextId=randomUUID(),at=new Date().toISOString()
 await repos.projects.save({id:projectId,name:'G01',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at})
 await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,description:'G01 context',visualStyle:'',constraints:[],createdAt:at})
 const actors={}
 for(const role of ['owner','editor','admin','viewer']){const actor=await identity.register(`g01-${role}-${randomUUID()}@forge.example`,'G01-Test-Password-42!','G01');actors[role]=actor;await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')",[randomUUID(),projectId,actor.user.id,role])}
 const registry=createNodeRegistry([{...workflowNodeRegistry.manifests.find(m=>m.typeId==='asset.text@1'),availability:'available',executable:true,executorId:'test.fake',adapterVersion:'test-v1'}]);assert.equal(registry.ok,true)
 const api=createApiHandler(config,pool,{registry:registry.value,maxStarts:100}),server=createServer((req,res)=>void api(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)))
 const base=`http://127.0.0.1:${server.address().port}`,root=`/api/v1/projects/${projectId}`
 const call=async(role,path,method='GET',body)=>{const actor=actors[role];const response=await fetch(base+path,{method,headers:{origin,'content-type':'application/json',...(actor?{cookie:`forge_session=${encodeURIComponent(actor.token)}; forge_csrf=${encodeURIComponent(actor.csrfToken)}`} : {}),...(method==='GET'?{}:{'x-csrf-token':actor?.csrfToken??'','idempotency-key':randomUUID()})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')}}
 const definition={id:randomUUID(),projectId,revision:1,name:sentinel,createdAt:at,nodes:[{id:'text-node',type:'asset.text@1',parameters:{text:sentinel}}],edges:[]}
 await repos.workflows.saveDefinition(projectId,definition,null)
 const credentialDefinition={...definition,id:randomUUID(),nodes:[{...definition.nodes[0],parameters:{prompt:'business prompt',nested:[{apiKey:credential,provider:{access_token:credential},temperature:0.5}]}}]}
 // Seed a legacy malformed record directly: current writers already reject credential-bearing graphs.
 await pool.query('INSERT INTO workflow_definitions(id,project_id,revision,created_at,payload) VALUES($1,$2,1,$3,$4)',[credentialDefinition.id,projectId,at,credentialDefinition])
 await pool.query('INSERT INTO workflow_definition_revisions(project_id,definition_id,revision,created_at,payload) VALUES($1,$2,1,$3,$4)',[projectId,credentialDefinition.id,at,credentialDefinition])
 const snapshotBefore=await repos.workflows.getDefinition(projectId,credentialDefinition.id,1)
 const createBody={definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
 const created=await call('owner',root+'/workflows/executions','POST',createBody);assert.equal(created.status,202,JSON.stringify(created.body))
 const executionId=created.body.data.executionId,runId=created.body.data.taskRunId,jobId=created.body.data.jobId
 const run=(await repos.tasks.getRun(projectId,runId)).payload,taskId=run.taskId
 await pool.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),projectId,taskId,runId,'model','pending',at,{id:randomUUID(),projectId,taskId,taskRunId:runId,kind:'model',status:'pending',input:{prompt:sentinel},output:{value:sentinel},provider:{secret:credential}}])
 await pool.query('INSERT INTO server_workflow_job_events(id,project_id,job_id,event_type,payload) VALUES($1,$2,$3,$4,$5)',[randomUUID(),projectId,jobId,'test_evidence',{prompt:sentinel,secret:credential}])
 await pool.query("UPDATE workflow_node_runs SET payload=jsonb_set(payload,'{error}',$2::jsonb) WHERE execution_id=$1",[executionId,JSON.stringify(sentinel)])
 await pool.query("UPDATE workflow_executions SET payload=jsonb_set(payload,'{nodeRuns,0,error}',$2::jsonb) WHERE id=$1",[executionId,JSON.stringify(sentinel)])
 const snapshotHash=async()=>JSON.stringify((await pool.query('SELECT payload,content_hash FROM workflow_execution_snapshots WHERE execution_id=$1',[executionId])).rows)
 const originalSnapshot=await snapshotHash()
 for(const role of Object.keys(actors)){
  await t.test(`${role}: list/detail/history and query bypass`,async()=>{
   for(const suffix of ['', '?full=true&include=parameters&role=owner&sort=parameters&search='+sentinel, '/'+definition.id, '/'+definition.id+'?revision=1&projection=detail']){
    const result=await call(role,root+'/workflows/definitions'+suffix);assert.equal(result.status,200);assert.equal(result.cache,'no-store')
    const rows=Array.isArray(result.body.data.definitions)?result.body.data.definitions:[result.body.data]
    for(const row of rows)assert.equal(row.kind,['owner','editor'].includes(role)?'detail':'summary')
    if(['admin','viewer'].includes(role))assert.equal(JSON.stringify(result.body).includes(sentinel),false)
    assert.equal(JSON.stringify(result.body).includes(credential),false)
   }
   const result=await call(role,root+'/workflows/definitions/'+credentialDefinition.id)
   if(['owner','editor'].includes(role))assert.equal(result.body.data.nodes[0].parameters.prompt,'business prompt')
   assert.equal(JSON.stringify(result.body).includes(credential),false)
  })
  await t.test(`${role}: execution, snapshot, logs, task, run and Invocation bypass`,async()=>{
   for(const path of ['/workflows/executions','/workflows/executions/'+executionId,'/workflows/executions/'+executionId+'/nodes','/workflows/executions/'+executionId+'/logs','/tasks','/tasks/'+taskId,'/tasks/'+taskId+'/invocations','/runs/'+runId]){
    const result=await call(role,root+path);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(JSON.stringify(result.body).includes(credential),false)
    if(['admin','viewer'].includes(role))assert.equal(JSON.stringify(result.body).includes(sentinel),false,path)
   }
   const detail=await call(role,root+'/workflows/executions/'+executionId)
   assert.equal(detail.body.data.nodes[0].error,'Execution detail is hidden.')
   if(['owner','editor'].includes(role))assert.equal(detail.body.data.definition.nodes[0].parameters.text,sentinel)
   const snapshot=await call(role,root+'/workflows/executions/'+executionId+'/snapshot');assert.equal(snapshot.status,404)
   const events=await call(role,root+'/workflows/executions/'+executionId+'/events');assert.equal(events.status,404)
  })
  await t.test(`${role}: write and execute matrix`,async()=>{
   const write=await call(role,root+'/workflows/definitions','POST',{name:'safe',nodes:[],edges:[]}),execute=await call(role,root+'/workflows/executions','POST',createBody)
   assert.equal(write.status,['owner','editor'].includes(role)?201:404)
   assert.equal(execute.status,['owner','editor'].includes(role)?202:404)
  })
 }
 await t.test('No session and cross-project direct IDs are rejected',async()=>{
  assert.equal((await call(null,root+'/workflows/definitions')).status,401)
  const foreign=randomUUID();await repos.projects.save({id:foreign,name:'foreign',currentContextId:randomUUID(),currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at})
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),foreign,actors.owner.user.id])
  for(const path of ['/workflows/definitions/'+definition.id,'/workflows/executions/'+executionId,'/runs/'+runId,'/tasks/'+taskId+'/invocations']){const result=await call('owner',`/api/v1/projects/${foreign}`+path);assert.equal(result.status,404);assert.equal(JSON.stringify(result.body).includes(sentinel),false)}
  assert.equal((await call('viewer',`/api/v1/projects/${foreign}/workflows/definitions`)).status,404)
 })
 await t.test('Summary/detail projections cannot be submitted; name-only updates preserve graph and history',async()=>{
  for(const role of ['viewer','owner']){const projected=(await call(role,root+'/workflows/definitions/'+credentialDefinition.id)).body.data;assert.equal((await call('owner',root+'/workflows/definitions/'+credentialDefinition.id,'PATCH',{...projected,expectedRevision:1})).status,422)}
  const renamed=await call('owner',root+'/workflows/definitions/'+definition.id,'PATCH',{expectedRevision:1,name:'Renamed'});assert.equal(renamed.status,200)
  assert.deepEqual((await repos.workflows.getDefinition(projectId,definition.id,2)).nodes,definition.nodes)
  assert.deepEqual(await repos.workflows.getDefinition(projectId,credentialDefinition.id,1),snapshotBefore)
  assert.equal(await snapshotHash(),originalSnapshot)
 })
 await t.test('Error responses do not echo raw input or snapshot',async()=>{
  for(const path of ['/workflows/definitions/'+definition.id+'?revision='+sentinel,'/workflows/executions/'+executionId+'?limit='+sentinel]){const result=await call('viewer',root+path);assert.equal(JSON.stringify(result.body).includes(sentinel),false)}
  const result=await call('owner',root+'/workflows/definitions','POST',{name:sentinel,nodes:[{id:'x',type:'x',parameters:{secret:credential}}],edges:[{id:sentinel,from:'missing',to:'x'}]});assert.ok(result.status>=400);assert.equal(JSON.stringify(result.body).includes(sentinel),false);assert.equal(JSON.stringify(result.body).includes(credential),false)
 })
 await t.test('Role downgrade does not reuse a privileged response or receipt',async()=>{
  const first=await call('editor',root+'/workflows/definitions/'+definition.id);assert.equal(first.body.data.kind,'detail')
  await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])
  const second=await call('editor',root+'/workflows/definitions/'+definition.id);assert.equal(second.body.data.kind,'summary');assert.equal(JSON.stringify(second.body).includes(sentinel),false);assert.equal(second.cache,'no-store')
  assert.equal((await call('editor',root+'/workflows/definitions/'+definition.id,'PATCH',{expectedRevision:1,name:'Denied'})).status,404)
 })
})
