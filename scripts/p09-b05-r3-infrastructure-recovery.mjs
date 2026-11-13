// Dedicated destructive-fault suite; intentionally excluded from *.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { fork } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createPostgresPool, createPostgresRepositories, migratePostgres, withTransaction } from '../server/src/persistence/postgres.ts'
import { createForgeApi } from '../server/src/app.ts'
import { WorkflowScheduler } from '../server/src/modules/workflow-runtime/scheduler.ts'
import { WorkflowPersistence } from '../server/src/modules/workflow-runtime/persistence.ts'
import { startWorkerLoop } from '../server/src/modules/worker/poll-loop.ts'
import { S3StorageAdapter } from '../server/src/modules/storage/provider.ts'
import { StorageService } from '../server/src/modules/storage/service.ts'
import { config, fakeRuntime, origin } from './lib/p09-b05-r1-fixture.mjs'
import { docker, ownedContainer, pgProxy, until } from './lib/p09-b05-r3-infra.mjs'

const migrationDir = new URL('../server/src/persistence/migrations/', import.meta.url)
const files = (await readdir(migrationDir)).filter(n => /^\d+_.+\.sql$/.test(n)).sort()
const migrations = await Promise.all(files.map(async name => { const sql = await readFile(new URL(name,migrationDir),'utf8'); return {name,sql,hash:createHash('sha256').update(sql).digest('hex')} }))
function gate() { let release; const promise = new Promise(r=>{release=r}); return { promise,release } }
function errorInfo(e) { return { name:e.name,code:e.code??null,stage:e.stage??null,retryable:e.retryable??null,cause:e.cause?.code??null } }

test('P09-B05-R3 dedicated PostgreSQL/RustFS infrastructure and migration recovery', {timeout:600000}, async t => {
  const run=randomUUID().replaceAll('-',''), resources=[], pools=[], proxies=[], servers=[], loops=[], records=[], calls=[], errors=[]
  let api,actor,admin,db,pg,rust,cleaned=false
  const nativeFetch=globalThis.fetch
  let outbound=0
  globalThis.fetch=async (url,...args)=>{const u=new URL(typeof url==='string'||url instanceof URL?url:url.url);if(!['127.0.0.1','localhost'].includes(u.hostname)){outbound++;throw new Error('R3 forbids external HTTP')}return nativeFetch(url,...args)}
  const makePool=url=>{const pool=createPostgresPool(url,{max:6,connectionTimeoutMillis:700,idleTimeoutMillis:1000});pools.push(pool);return pool}
  t.after(async()=>{
    const failures=[]
    for(const loop of loops)try{await loop.stop()}catch(e){failures.push(e)}
    for(const server of servers){server.closeAllConnections();await new Promise(r=>server.close(r))}
    for(const proxy of proxies)proxy.restore()
    for(const pool of pools)try{await pool.end()}catch(e){failures.push(e)}
    for(const proxy of proxies)await proxy.close()
    for(const resource of resources.reverse())try{await resource.remove()}catch(e){failures.push(e)}
    globalThis.fetch=nativeFetch;cleaned=failures.length===0
    if(process.env.FORGE_R3_EVIDENCE_PATH)await writeFile(process.env.FORGE_R3_EVIDENCE_PATH,JSON.stringify({run,cleaned,applicationPid:process.pid,containers:resources.map(r=>({id:r.id,name:r.name,imageId:r.imageId,port:r.port})),postgres:pg?.name,rustfs:rust?.name,records,faults:proxies.flatMap(p=>p.events),calls,errors,outbound},null,2)+'\n')
    t.diagnostic(`cleanup owned containers=${resources.length}, clean=${cleaned}, external HTTP=${outbound}`)
    assert.equal(outbound,0);if(failures.length)throw new AggregateError(failures,'R3 cleanup failed')
  })
  await docker('info','--format','{{.ServerVersion}}')
  const password=randomUUID(),accessKey=`r3${run.slice(0,16)}`,secret=randomUUID()
  pg=await ownedContainer(run,'pg','postgres:17-alpine',5432,{POSTGRES_PASSWORD:password,POSTGRES_DB:'forge_r3'});resources.push(pg)
  rust=await ownedContainer(run,'s3','rustfs/rustfs:latest',9000,{RUSTFS_ADDRESS:':9000',RUSTFS_CONSOLE_ENABLE:'false',RUSTFS_ACCESS_KEY:accessKey,RUSTFS_SECRET_KEY:secret,RUSTFS_OBS_LOGGER_LEVEL:'error'},['/data']);resources.push(rust)
  const urlFor=(port,database='forge_r3')=>`postgresql://postgres:${password}@127.0.0.1:${port}/${database}?sslmode=disable`
  admin=makePool(urlFor(pg.port));await until(async()=>{await admin.query('SELECT 1');return true},'isolated PG ready',30000)
  db=admin
  await t.test('M-01 fresh database migrates through latest with matching checksums',async()=>{
    await migratePostgres(db)
    const ledger=(await db.query('SELECT version,checksum FROM schema_migrations ORDER BY version')).rows
    assert.deepEqual(ledger,migrations.map(m=>({version:m.name,checksum:m.hash})));records.push({scenario:'M-01',migrations:ledger.length,postgres:(await db.query('SHOW server_version')).rows[0].server_version})
  })
  async function proxyPool(database='forge_r3'){const proxy=await pgProxy(pg.port);proxies.push(proxy);return {proxy,pool:makePool(urlFor(proxy.port,database))}}
  const apiConnection=await proxyPool(), repos=createPostgresRepositories(db), fake=fakeRuntime('test',m=>calls.push({...m,at:new Date().toISOString()}))
  api=createForgeApi(config,apiConnection.pool,{registry:fake.registry})
  const server=createServer((req,res)=>{void api.handle(req,res).then(handled=>{if(!handled){res.writeHead(404);res.end()}}).catch(e=>{errors.push(errorInfo(e));res.writeHead(500);res.end()})});servers.push(server)
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`
  async function http(path,{method='GET',body,key=randomUUID(),auth=actor}={}){
    const response=await fetch(base+path,{method,signal:AbortSignal.timeout(8000),headers:{origin,'content-type':'application/json','idempotency-key':key,...(auth?{cookie:auth.cookie,'x-csrf-token':auth.csrfToken}:{})},...(body?{body:JSON.stringify(body)}:{})})
    return {status:response.status,...await response.json(),headers:response.headers}
  }
  const expect=(r,status)=>{assert.equal(r.status,status,JSON.stringify(r.error));return r.data}
  const registration=await http('/api/v1/auth/register',{method:'POST',body:{email:`${run}@example.test`,password:'R3-Isolated-Password-42!',displayName:'R3 owner'}})
  actor={...expect(registration,201),cookie:registration.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
  async function fixture(ids=['A'],behavior={}){
    const project=expect(await http('/api/v1/projects',{method:'POST',body:{name:'R3 isolated'}}),201),projectId=project.project?.id??project.id
    const definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'R3 fake',createdAt:new Date().toISOString(),nodes:ids.map(id=>({id,type:fake.manifest.typeId,parameters:{label:id,...behavior[id]},nodeSchemaVersion:1,registryVersion:fake.manifest.registryVersion,inputs:fake.manifest.inputs,outputs:fake.manifest.outputs})),edges:ids.slice(1).map((id,i)=>({id:`e${i}`,relationType:'data',from:{nodeId:ids[i],portId:'text'},to:{nodeId:id,portId:'in'}}))}
    await repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry:fake.registry})
    const body={definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},path=`/api/v1/projects/${projectId}/workflows/executions`,key=randomUUID()
    return {projectId,path,body,key}
  }
  async function start(f){return {...expect(await http(f.path,{method:'POST',body:f.body,key:f.key}),202),...f}}
  async function read(e){
    const job=(await db.query('SELECT * FROM server_workflow_jobs WHERE execution_id=$1',[e.executionId])).rows[0]
    return {job,execution:(await db.query('SELECT * FROM workflow_executions WHERE id=$1',[e.executionId])).rows[0],snapshot:(await db.query('SELECT * FROM workflow_execution_snapshots WHERE execution_id=$1',[e.executionId])).rows[0],nodes:(await db.query('SELECT * FROM workflow_node_runs WHERE execution_id=$1 ORDER BY node_id',[e.executionId])).rows,attempts:(await db.query('SELECT * FROM workflow_node_attempts WHERE execution_id=$1 ORDER BY node_run_id,attempt',[e.executionId])).rows,taskRun:(await db.query('SELECT * FROM task_runs WHERE id=$1',[e.taskRunId])).rows[0],events:(await db.query('SELECT * FROM server_workflow_job_events WHERE job_id=$1 ORDER BY occurred_at,id',[e.jobId])).rows}
  }
  async function counts(projectId){const names=['workflow_executions','workflow_execution_snapshots','server_workflow_jobs','server_workflow_job_events'];return Promise.all(names.map(async n=>(await db.query(`SELECT count(*)::int n FROM ${n} WHERE project_id=$1`,[projectId])).rows[0].n))}
  async function expired(e){await until(async()=>Boolean((await db.query('SELECT lease_expires_at<=clock_timestamp() expired FROM server_workflow_jobs WHERE id=$1',[e.jobId])).rows[0].expired),'natural lease expiry',5000)}
  function worker(pool,id=randomUUID()){return new WorkflowScheduler(pool,{executors:fake.executors,workerId:id,leaseSeconds:1,heartbeatMs:100,concurrency:2})}
  async function finish(e,w,status){for(let i=0;i<4;i++){await w.runOnce(e.projectId);if((await read(e)).execution.status===status)break}const x=await read(e);assert.equal(x.execution.status,status);assert.equal(x.taskRun.status,status);assert.equal(x.job.state,status==='succeeded'?'completed':status==='paused'?'outcome_unknown':status);return x}
  async function audit(e,before){const x=await read(e);assert.deepEqual(x.snapshot,before.snapshot);assert.deepEqual(x.nodes.map(n=>n.id),before.nodes.map(n=>n.id));assert.deepEqual(x.taskRun.plan_snapshot,before.taskRun.plan_snapshot);for(const ev of before.events)assert.deepEqual(x.events.find(v=>v.id===ev.id),ev);assert.equal(new Set(x.attempts.map(a=>`${a.node_run_id}:${a.attempt}`)).size,x.attempts.length);return x}
  async function capture(scenario,e,before,extra={}){const after=await audit(e,before);records.push({scenario,executionId:e.executionId,jobId:e.jobId,before,after,callCount:calls.filter(c=>c.event==='fake.start'&&c.executionId===e.executionId).length,...extra});t.diagnostic(`${scenario}: ${before.job.state} -> ${after.job.state}; fence ${before.job.fencing_token} -> ${after.job.fencing_token}`)}

  await t.test('PG-01 unavailable before create returns 503 and leaves no partial records',async()=>{
    const f=await fixture();apiConnection.proxy.cut('PG-01');const r=await http(f.path,{method:'POST',body:f.body,key:f.key});expect(r,503);assert.equal(r.error.code,'SERVICE_UNAVAILABLE');assert.deepEqual(await counts(f.projectId),[0,0,0,0]);apiConnection.proxy.restore();const e=await start(f),before=await read(e);await finish(e,worker(db),'succeeded');await capture('PG-01',e,before,{httpStatus:r.status,interruptedCounts:[0,0,0,0]})
  })
  for(const mode of ['before','commit'])await t.test(`PG-02 create transaction ${mode==='before'?'rollback':'lost COMMIT acknowledgement'} with same-key reconciliation`,async()=>{
    const f=await fixture();apiConnection.proxy.arm(sql=>sql.startsWith('INSERT INTO workflow_execution_snapshots'),mode,`PG-02-${mode}`)
    const r=await http(f.path,{method:'POST',body:f.body,key:f.key});expect(r,503);await until(()=>apiConnection.proxy.events.some(e=>e.tag===`PG-02-${mode}`),'create fault');assert.deepEqual(await counts(f.projectId),mode==='before'?[0,0,0,0]:[1,1,1,1]);apiConnection.proxy.restore()
    const retry=await http(f.path,{method:'POST',body:f.body,key:f.key}),e={...expect(retry,mode==='before'?202:200),...f};assert.equal(e.replayed,mode==='commit');assert.deepEqual(await counts(f.projectId),[1,1,1,1]);const before=await read(e);await finish(e,worker(db),'succeeded');await capture(`PG-02-${mode}`,e,before,{httpStatus:r.status,retryStatus:retry.status,interruptedCounts:mode==='before'?[0,0,0,0]:[1,1,1,1]})
  })
  await t.test('PG-03 claim transaction cut rolls back owner and fence, then recovers',async()=>{
    const e=await start(await fixture()),before=await read(e),c=await proxyPool(),w=worker(c.pool)
    c.proxy.arm(sql=>sql.startsWith('INSERT INTO server_workflow_job_events'),'before','PG-03');await assert.rejects(()=>w.runOnce(e.projectId));assert.equal((await read(e)).job.fencing_token,'0');assert.equal((await read(e)).job.lease_owner,null);const interrupted=await read(e);c.proxy.restore();await finish(e,w,'succeeded');await capture('PG-03',e,before,{interrupted})
  })
  await t.test('PG-04 renewal disconnect aborts new dispatch, safe expiry takeover rejects stale SQL',async()=>{
    const e=await start(await fixture()),before=await read(e),c=await proxyPool(),w=worker(c.pool,'r3-old'),hold=gate();let entered=false,oldJob
    const original=w.state.read.bind(w.state);w.state.read=async job=>{if(!entered){entered=true;oldJob=job;await hold.promise}return original(job)}
    c.proxy.arm(sql=>sql.includes('SET lease_expires_at'),'before','PG-04');const running=w.runOnce(e.projectId).catch(e=>errors.push(errorInfo(e)))
    await until(()=>c.proxy.events.some(e=>e.tag==='PG-04'),'renew disconnect');hold.release();await running;const interrupted=await read(e);assert.equal(calls.filter(m=>m.event==='fake.start'&&m.executionId===e.executionId).length,0);await expired(e)
    await finish(e,worker(db,'r3-new'),'succeeded');c.proxy.restore()
    assert.equal(await w.queue.renew(oldJob,'r3-old'),false);assert.equal(await w.queue.finish(oldJob,'r3-old','failed'),false);await assert.rejects(()=>w.state.finalize(oldJob,'r3-old','failed'));assert.equal((await read(e)).job.fencing_token,'2');await capture('PG-04',e,before,{staleWritesRejected:3,interrupted})
  })
  for(const mode of ['before','commit'])await t.test(`PG-05 result ${mode==='before'?'uncommitted':'committed but acknowledgement lost'} is never replayed`,async()=>{
    const e=await start(await fixture()),before=await read(e),c=await proxyPool(),w=worker(c.pool)
    c.proxy.arm(sql=>sql.startsWith('UPDATE workflow_node_attempts SET state=$5'),mode,`PG-05-${mode}`);await w.runOnce(e.projectId).catch(e=>errors.push(errorInfo(e)));await until(()=>c.proxy.events.some(e=>e.tag===`PG-05-${mode}`),'commit fault');const interrupted=await read(e);assert.equal(interrupted.attempts[0].state,mode==='before'?'running':'succeeded');await expired(e);c.proxy.restore()
    const recovered=await finish(e,w,'succeeded');assert.equal(recovered.attempts.length,1);assert.equal(recovered.attempts[0].state,'succeeded');assert.equal(calls.filter(m=>m.event==='fake.start'&&m.executionId===e.executionId).length,1)
    for(let i=0;i<3;i++)await w.runOnce(e.projectId);await capture(`PG-05-${mode}`,e,before,{interrupted})
    if(mode==='before'){
      const detail=expect(await http(e.pollUrl),200);assert.equal(detail.execution.status,'succeeded');assert.equal(detail.nodes[0].status,'succeeded');assert.equal(detail.workerActive,false)
      const nodes=expect(await http(e.pollUrl+'/nodes'),200);assert.equal(nodes.workerActive,false);assert.equal(nodes.items[0].executionState,'succeeded')
    }
  })
  for(const mode of ['before','commit'])await t.test(`PG-06 finalization ${mode} fault safely converges`,async()=>{
    const e=await start(await fixture()),before=await read(e),c=await proxyPool(),w=worker(c.pool)
    c.proxy.arm(sql=>sql.startsWith('UPDATE server_workflow_jobs SET state=$3,recovery_state=$4'),mode,`PG-06-${mode}`);await w.runOnce(e.projectId).catch(e=>errors.push(errorInfo(e)));await until(()=>c.proxy.events.some(e=>e.tag===`PG-06-${mode}`),'finalize fault');const interrupted=await read(e)
    if(mode==='before')await expired(e);else assert.equal((await read(e)).job.state,'completed')
    c.proxy.restore();await finish(e,w,'succeeded');for(let i=0;i<3;i++)await w.runOnce(e.projectId);assert.equal(calls.filter(m=>m.event==='fake.start'&&m.executionId===e.executionId).length,1);await capture(`PG-06-${mode}`,e,before,{interrupted})
  })
  await t.test('POOL real PostgreSQL stop/start recovers HTTP and existing Worker loop without application restart',async()=>{
    const c=await proxyPool(),e=await start(await fixture()),before=await read(e),w=worker(c.pool);const seen=[]
    // Establish idle sockets before stopping the dedicated instance.
    await c.pool.query('SELECT 1');await apiConnection.pool.query('SELECT 1')
    await pg.action('stop');const failed=await http(e.pollUrl);expect(failed,503)
    const scoped={get isStopped(){return w.isStopped},runOnce:()=>w.runOnce(e.projectId),stop:()=>w.stop(),waitForIdle:()=>w.waitForIdle()}
    const loop=startWorkerLoop(scoped,{intervalMs:100,onError:e=>seen.push({...errorInfo(e),at:Date.now()})});loops.push(loop)
    await until(()=>seen.length>=3,'worker reports unavailable with backoff');assert.ok(seen[1].at-seen[0].at>=170);assert.ok(seen[2].at-seen[1].at>=350);assert.ok(seen.every(e=>e.code==='UNAVAILABLE')); await pg.action('start');await until(async()=>{await db.query('SELECT 1');return true},'PG restart')
    await until(async()=>(await read(e)).job.state==='completed','same loop resumes');expect(await http(e.pollUrl),200);await loop.stop();await capture('POOL',e,before,{workerErrors:seen,applicationRestart:false})
  })

  const s3Config={endpoint:`http://127.0.0.1:${rust.port}`,region:'us-east-1',bucket:`r3-${run}`,accessKeyId:accessKey,secretAccessKey:secret,forcePathStyle:true,allowedOrigins:[origin]}
  const storage=new S3StorageAdapter(s3Config);t.after(()=>storage.close())
  await until(async()=>{try{await storage.ensureBucket();return true}catch{return false}},'isolated RustFS bucket ready',45000)
  await t.test('S3-01 healthy HTTP but unavailable S3 rejects bucket readiness and retries after recovery',async()=>{
    let ready=false,puts=0,objectWrites=0
    const gateway=createServer(async(req,res)=>{
      if(req.url==='/health'){res.writeHead(200);res.end('ok');return}
      if(req.method==='PUT' && req.url.includes('/must-not-write'))objectWrites++;
      if(!ready){if(req.method==='PUT')puts++;res.writeHead(503,{'content-type':'application/xml'});res.end('<Error><Code>ServiceUnavailable</Code></Error>');return}
      const upstream=httpRequest(s3Config.endpoint+req.url,{method:req.method,headers:req.headers},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res)});upstream.on('error',()=>{res.writeHead(503);res.end()});req.pipe(upstream)
    });servers.push(gateway);await new Promise(r=>gateway.listen(0,'127.0.0.1',r));const endpoint=`http://127.0.0.1:${gateway.address().port}`,probe=new S3StorageAdapter({...s3Config,endpoint});t.after(()=>probe.close())
    assert.equal((await fetch(endpoint+'/health')).status,200);await assert.rejects(()=>probe.ensureBucket());await assert.rejects(()=>probe.putObject('must-not-write',Buffer.from('x'),'text/plain'));assert.equal(objectWrites,0);const before=puts;ready=true;await probe.ensureBucket();assert.ok(before>0);records.push({scenario:'S3-01',health:200,bucketReadyWhileUnavailable:false,sameAdapterRecovered:true})
  })
  const materialFixture=await fixture(),storageService=new StorageService(storage,db)
  let stored,assetVersionBefore
  await t.test('S3-02 missing object is an error and preserves AssetVersion references',async()=>{
    stored=await withTransaction(db,({client})=>storageService.saveGenerated(client,{projectId:materialFixture.projectId,fileName:'fixture.txt',mediaType:'text/plain',bytes:Buffer.from('r3 private fixture'),source:{kind:'test'}}))
    await storageService.markGeneratedCommitted(materialFixture.projectId,stored.materialId)
    const assetId=randomUUID(),versionId=randomUUID(),now=new Date().toISOString()
    await repos.assets.save(materialFixture.projectId,{id:assetId,projectId:materialFixture.projectId,name:'R3 test asset',revision:1,createdAt:now,updatedAt:now,currentVersionId:versionId})
    await repos.assets.saveVersion(materialFixture.projectId,{id:versionId,projectId:materialFixture.projectId,assetId,versionNumber:1,createdAt:now,specificationSnapshot:{},material:stored,actualMetadata:{},source:{kind:'manual'}})
    assetVersionBefore=(await db.query('SELECT * FROM asset_versions WHERE id=$1',[versionId])).rows[0]
    const object=(await db.query('SELECT storage_key FROM material_metadata WHERE material_id=$1',[stored.materialId])).rows[0];await storage.delete(object.storage_key)
    await assert.rejects(()=>storage.inspect(object.storage_key,1024),e=>e.name==='NoSuchKey');assert.deepEqual((await db.query('SELECT * FROM asset_versions WHERE id=$1',[versionId])).rows[0],assetVersionBefore);records.push({scenario:'S3-02',error:'NoSuchKey',assetVersionId:versionId,referencePreserved:true})
  })
  await t.test('S3-03 stopped storage cannot create successful material or AssetVersion',async()=>{
    await rust.action('stop');const before=(await db.query('SELECT * FROM material_metadata WHERE project_id=$1',[materialFixture.projectId])).rows
    await assert.rejects(()=>withTransaction(db,({client})=>storageService.saveGenerated(client,{projectId:materialFixture.projectId,fileName:'failed.txt',mediaType:'text/plain',bytes:Buffer.from('failure fixture'),source:{kind:'test'}})))
    assert.deepEqual((await db.query('SELECT * FROM material_metadata WHERE project_id=$1',[materialFixture.projectId])).rows,before);assert.deepEqual((await db.query('SELECT * FROM asset_versions WHERE id=$1',[assetVersionBefore.id])).rows[0],assetVersionBefore)
    const pending=(await db.query("SELECT reason,state FROM storage_orphan_objects WHERE project_id=$1",[materialFixture.projectId])).rows;assert.ok(pending.some(x=>x.state==='pending'));records.push({scenario:'S3-03',successfulMaterialsAdded:0,assetVersionUnchanged:true,diagnostics:pending})
  })
  await t.test('S3-04 dedicated RustFS restarts, Bucket Probe and real read/write recover',async()=>{
    await assert.rejects(()=>storage.inspect('unavailable',1024));await rust.action('start')
    const fresh=new S3StorageAdapter(s3Config);t.after(()=>fresh.close());await until(async()=>{try{await fresh.ensureBucket();return true}catch{return false}},'RustFS restart bucket probe',45000)
    const material=await withTransaction(db,({client})=>storageService.saveGenerated(client,{projectId:materialFixture.projectId,fileName:'recovered.txt',mediaType:'text/plain',bytes:Buffer.from('recovered'),source:{kind:'test'}}));assert.equal(material.sizeBytes,9);records.push({scenario:'S3-04',sameServiceRecovered:true,bytes:material.sizeBytes})
  })

  // Migration scenarios use separate databases on this run's dedicated container.
  async function migrationDb(name,baseline=0){await admin.query(`CREATE DATABASE "${name}"`);const pool=makePool(urlFor(pg.port,name));if(baseline){await pool.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');for(const m of migrations.slice(0,baseline))await withTransaction(pool,async({client})=>{await client.query(m.sql);await client.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[m.name,m.hash])})}return pool}
  async function schema(pool){return {ledger:(await pool.query('SELECT * FROM schema_migrations ORDER BY version')).rows,columns:(await pool.query("SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position")).rows,constraints:(await pool.query("SELECT conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY conname,definition")).rows}}
  let legacy,legacyBefore
  const historyTables=['identity_users','identity_sessions','projects','project_contexts','project_memberships','tasks','agent_plans','task_runs','workflow_definitions','workflow_definition_revisions','workflow_executions','workflow_node_runs','assets','asset_versions','server_agent_jobs']
  async function copyHistory(source,target){
    for(const table of historyTables){
      if(!(await target.query('SELECT to_regclass($1) name',[table])).rows[0].name)continue
      const columns=(await target.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",[table])).rows.map(r=>r.column_name)
      const names=columns.map(c=>'"'+c+'"').join(',')
      for(const row of (await source.query(`SELECT ${names} FROM ${table}`)).rows)await target.query(`INSERT INTO ${table} (${names}) VALUES(${columns.map((_,i)=>'$'+(i+1)).join(',')})`,columns.map(c=>row[c]))
    }
  }
  async function historySnapshot(pool){return Object.fromEntries(await Promise.all(['server_agent_jobs','workflow_executions','asset_versions','task_runs','agent_plans'].map(async table=>[table,(await pool.query(table==='server_agent_jobs'?'SELECT id,project_id,task_id,task_run_id,state,payload_hash FROM server_agent_jobs ORDER BY id':`SELECT * FROM ${table} ORDER BY id`)).rows])))}
  await t.test('M-02 append 017/018/019 preserves legacy Agent Job, WorkflowExecution and AssetVersion',async()=>{
    legacy=await migrationDb('legacy',16)
    // Copy realistic pre-017 rows from the HTTP-created fixture, respecting FK order.
    const sourceProject=records.find(r=>r.scenario==='PG-01').before.job.project_id
    const sourceExecution=records.find(r=>r.scenario==='PG-01').executionId
    const tables=['identity_users','identity_sessions','projects','project_contexts','project_memberships','tasks','agent_plans','task_runs','workflow_definitions','workflow_definition_revisions','workflow_executions','workflow_node_runs','assets','asset_versions']
    for(const table of tables){const exists=await legacy.query('SELECT to_regclass($1) name',[table]);if(!exists.rows[0].name)continue;const columns=(await legacy.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",[table])).rows.map(x=>x.column_name);const rows=(await db.query(`SELECT ${columns.map(c=>'"'+c+'"').join(',')} FROM ${table}`)).rows;for(const row of rows)await legacy.query(`INSERT INTO ${table} (${columns.map(c=>'"'+c+'"').join(',')}) VALUES(${columns.map((_,i)=>'$'+(i+1)).join(',')})`,columns.map(c=>row[c]))}
    const task=(await legacy.query('SELECT task_id,id FROM task_runs WHERE id=(SELECT task_run_id FROM workflow_executions WHERE id=$1)',[sourceExecution])).rows[0],session=(await legacy.query('SELECT id,user_id FROM identity_sessions LIMIT 1')).rows[0]
    await legacy.query("INSERT INTO server_agent_jobs(id,project_id,task_id,task_run_id,session_id,actor_id,idempotency_key,payload_hash,state) VALUES($1,$2,$3,$4,$5,$6,'legacy','legacy','completed')",[randomUUID(),sourceProject,task.task_id,task.id,session.id,session.user_id])
    const history=async()=>({agent:(await legacy.query('SELECT id,project_id,task_id,task_run_id,session_id,actor_id,state,payload_hash FROM server_agent_jobs ORDER BY id')).rows,executions:(await legacy.query('SELECT * FROM workflow_executions ORDER BY id')).rows,versions:(await legacy.query('SELECT * FROM asset_versions ORDER BY id')).rows})
    legacyBefore=await history();await migratePostgres(legacy);assert.deepEqual(await history(),legacyBefore);assert.equal((await legacy.query('SELECT fencing_token FROM server_agent_jobs')).rows[0].fencing_token,'0');records.push({scenario:'M-02',historyRows:{agent:legacyBefore.agent.length,executions:legacyBefore.executions.length,versions:legacyBefore.versions.length},preserved:true})
  })
  await t.test('M-03 repeated migration startup preserves ledger timestamps and schema',async()=>{const before=await schema(legacy);await migratePostgres(legacy);await migratePostgres(legacy);assert.deepEqual(await schema(legacy),before);records.push({scenario:'M-03',unchanged:true})})
  for(const version of [17,18,19,20]){
    await t.test(`M-04 migration ${version} SQL error rolls back DDL and ledger`,async()=>{
      const pool=await migrationDb(`sql_error_${version}`,version-1);await copyHistory(legacy,pool);const saved=await historySnapshot(pool),before=await schema(pool),connect=pool.connect.bind(pool)
      // Test-only observer runs a real failing SQL after the original DDL, inside the runner transaction.
      const decorated={connect:async()=>{const client=await connect(),query=client.query.bind(client);client.query=async(sql,...args)=>{const result=await query(sql,...args);if(sql===migrations[version-1].sql)await query('SELECT 1/0');return result};const release=client.release.bind(client);client.release=(...args)=>{client.query=query;release(...args)};return client}}
      await assert.rejects(()=>migratePostgres(decorated));assert.deepEqual(await schema(pool),before);await migratePostgres(pool);assert.deepEqual(await historySnapshot(pool),saved);records.push({scenario:`M-04-${version}`,rolledBack:true,recovered:true})
    })
    await t.test(`M-05/M-06 migration ${version} real connection cut before ledger safely reruns`,async()=>{
      const name=`cut_${version}`,pool=await migrationDb(name,version-1);await copyHistory(legacy,pool);const saved=await historySnapshot(pool),before=await schema(pool),c=await proxyPool(name)
      c.proxy.arm(sql=>sql===migrations[version-1].sql,'after',`M-05-${version}`);await assert.rejects(()=>migratePostgres(c.pool));await until(()=>c.proxy.events.some(e=>e.tag===`M-05-${version}`),'migration cut');assert.deepEqual(await schema(pool),before);c.proxy.restore();await migratePostgres(c.pool);const after=await schema(pool);assert.equal(after.ledger.length,migrations.length);await migratePostgres(c.pool);assert.deepEqual(await schema(pool),after);assert.deepEqual(await historySnapshot(pool),saved);records.push({scenario:`M-05/M-06-${version}`,rolledBack:true,recovered:true,migrations:after.ledger.length})
    })
  }
  await t.test('M-07 concurrent real migration runners serialize on advisory lock',async()=>{
    const pool=await migrationDb('concurrent',16),children=[]
    function launch(hold){
      const nonce=randomUUID(),child=fork(new URL('./lib/p09-b05-r3-migrate-process.mjs',import.meta.url),[],{env:{PATH:process.env.PATH,NODE_ENV:'test',FORGE_R3_TEST:'1'},execArgv:['--experimental-strip-types'],stdio:['ignore','pipe','pipe','ipc']})
      const state={child,nonce,messages:[],exit:null,logs:''};children.push(state)
      child.on('message',m=>{assert.equal(m.pid,child.pid);assert.equal(m.nonce,nonce);state.messages.push(m)})
      child.on('exit',(code,signal)=>{state.exit={code,signal}})
      for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{state.logs=(state.logs+b).slice(-2000)})
      child.send({databaseUrl:urlFor(pg.port,'concurrent'),nonce,hold});return state
    }
    try{
      const A=launch(true);await until(()=>A.messages.some(m=>m.event==='locked'),'first migration holds lock')
      const B=launch(false);await until(()=>B.messages.some(m=>m.event==='started'),'second migration starts')
      const waiting=await until(async()=>(await admin.query("SELECT pid,wait_event FROM pg_stat_activity WHERE datname='concurrent' AND wait_event='advisory'")).rows[0],'second OS process waits for advisory lock')
      assert.notEqual(A.child.pid,B.child.pid);A.child.send({command:'release'})
      await until(()=>children.every(c=>c.exit),'migration processes finish')
      for(const c of children){assert.deepEqual(c.exit,{code:0,signal:null},c.logs);assert.ok(c.messages.some(m=>m.event==='done'))}
      assert.equal((await schema(pool)).ledger.length,migrations.length);assert.deepEqual((await schema(pool)).columns,(await schema(legacy)).columns)
      records.push({scenario:'M-07',runners:children.map(c=>({pid:c.child.pid,backendPid:c.messages.find(m=>m.event==='locked').backendPid,exit:c.exit})),waiting,migrations:migrations.length})
    }finally{
      for(const c of children)if(!c.exit){c.child.send({command:'release'});c.child.kill('SIGTERM');await until(()=>c.exit,'owned migration child exit',5000)}
    }
  })
  await t.test('Consistency audit rejects snapshot/event mutation and cross-project references',async()=>{
    const r=records.find(r=>r.scenario==='PG-05-before'),e={executionId:r.executionId,jobId:r.jobId,taskRunId:r.after.taskRun.id};const before=await read(e)
    await assert.rejects(()=>db.query('UPDATE workflow_execution_snapshots SET payload=payload WHERE execution_id=$1',[e.executionId]),/immutable/)
    await assert.rejects(()=>db.query('UPDATE server_workflow_job_events SET payload=payload WHERE job_id=$1',[e.jobId]),/append-only/)
    await assert.rejects(()=>db.query('DELETE FROM server_workflow_job_events WHERE job_id=$1',[e.jobId]),/append-only/)
    let detachedSnapshot=false
    await assert.rejects(()=>withTransaction(db,async({client})=>{await client.query('DELETE FROM workflow_execution_snapshots WHERE execution_id=$1',[e.executionId]);detachedSnapshot=true;throw new Error('R3 rolls back deletion probe')}))
    assert.equal(detachedSnapshot,false,'A live Execution must not lose its immutable Snapshot')
    const successful=records.find(r=>r.scenario==='PG-05-commit').after.attempts[0]
    await assert.rejects(()=>db.query('UPDATE workflow_node_attempts SET outputs=outputs WHERE node_run_id=$1',[successful.node_run_id]),/immutable/)
    await assert.rejects(()=>db.query('UPDATE server_workflow_jobs SET project_id=$1 WHERE id=$2',[materialFixture.projectId,e.jobId]),error=>error.code==='23503')
    assert.deepEqual(await read(e),before)
    const orphan=(await db.query('SELECT count(*)::int n FROM server_workflow_jobs j LEFT JOIN workflow_executions e ON (e.project_id,e.id)=(j.project_id,j.execution_id) LEFT JOIN workflow_execution_snapshots s ON (s.project_id,s.execution_id)=(e.project_id,e.id) WHERE e.id IS NULL OR s.execution_id IS NULL')).rows[0].n;assert.equal(orphan,0)
    assert.equal((await db.query('SELECT count(*)::int n FROM server_agent_jobs')).rows[0].n,0);records.push({scenario:'CONSISTENCY',orphans:0,immutable:true,crossProjectRejected:true})
  })
  await t.test('020 guard preserves parent Execution cascade without deleting existing histories',async()=>{
    const source=records.find(r=>r.scenario==='PG-01').executionId,id=randomUUID()
    await assert.rejects(()=>withTransaction(db,async({client})=>{
      await client.query(`INSERT INTO workflow_executions(id,project_id,task_run_id,workflow_definition_id,workflow_revision,status,created_at,completed_at,definition_snapshot,context_snapshot,payload)
        SELECT $2,project_id,task_run_id,workflow_definition_id,workflow_revision,status,created_at,completed_at,definition_snapshot,context_snapshot,jsonb_set(payload,'{id}',to_jsonb($2::text)) FROM workflow_executions WHERE id=$1`,[source,id])
      await client.query(`INSERT INTO workflow_execution_snapshots(project_id,execution_id,schema_version,content_hash,registry_versions,payload,created_at)
        SELECT project_id,$2,schema_version,content_hash,registry_versions,payload,created_at FROM workflow_execution_snapshots WHERE execution_id=$1`,[source,id])
      await client.query('DELETE FROM workflow_executions WHERE id=$1',[id])
      assert.equal((await client.query('SELECT 1 FROM workflow_execution_snapshots WHERE execution_id=$1',[id])).rowCount,0)
      throw new Error('ROLLBACK_CASCADE_FIXTURE')
    }),e=>e.cause?.message==='ROLLBACK_CASCADE_FIXTURE')
    for(const m of migrations)assert.equal(createHash('sha256').update(await readFile(new URL(m.name,migrationDir),'utf8')).digest('hex'),m.hash)
    records.push({scenario:'020-CASCADE',existingCascadePreserved:true,migrationFilesUnchanged:true})
  })

})
