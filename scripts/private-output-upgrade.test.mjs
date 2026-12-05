import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID,createHash} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtemp,rm,symlink,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,extname,resolve} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import test from 'node:test'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {WorkflowPersistence} from '../server/src/modules/workflow-runtime/persistence.ts'
import {workflowSnapshotHash} from '../server/src/modules/workflow-runtime/snapshot-integrity.ts'
import {isLegacyPrivateAdmission} from '../server/src/modules/workflow-runtime/legacy-private-admission.ts'
import {createForgeApi} from '../server/src/app.ts'
import {createD2TextRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {WorkflowLeaseLost} from '../server/src/modules/workflow-runtime/state.ts'
import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

const database=process.env.FORGE_PRIVATE_OUTPUT_UPGRADE_FIXTURE_DATABASE
const root=fileURLToPath(new URL('../',import.meta.url))
const oldCommit='fc2185470d22d73dff1bf8e001ec3503b7f383d1'
test('real pre-Output-fix private jobs survive a bounded upgrade and drain rehearsal',{skip:!database,timeout:120000},async t=>{
  assert.equal(process.env.NODE_ENV,'test')
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_private_upgrade_[a-f0-9]{16}$/)
  const folder=await mkdtemp(join(tmpdir(),'forge-private-upgrade-'))
  const pool=createPostgresPool(database,{max:12})
  let server,origin,calls=0,activePool=pool
  const text='Legacy private UTF-8 Café\n原始固定正文'
  const provider={async generateText(){calls++;return {text,requestId:'upgrade-fixture',usage:{inputTokens:1,outputTokens:2,totalTokens:3}}}}
  const limits={projectId:null,model:'gpt-6.1-sol',dispatchLimit:100,maxPromptBytes:8192,maxOutputTokens:64,timeoutMs:8000}
  const origins=new Set()
  const config={environment:'test',corsOrigins:origins,maxBodyBytes:262144,sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
  async function stop(){if(server){const current=server;server=undefined;await new Promise(resolve=>{current.close(resolve);current.closeAllConnections()})}}
  t.after(async()=>{await stop();await pool.end();await rm(folder,{recursive:true,force:true})})
  try{execFileSync('git',['cat-file','-e',oldCommit+'^{commit}'],{cwd:root,stdio:'ignore'})}catch{execFileSync('git',['fetch','--depth=1','origin',oldCommit],{cwd:root})}
  const archive=execFileSync('git',['archive',oldCommit,'server','src','package.json'],{cwd:root,maxBuffer:64*1024*1024})
  execFileSync('tar',['-xf','-','-C',folder],{input:archive})
  await symlink(join(root,'node_modules'),join(folder,'node_modules'),'dir')
  const load=path=>import(pathToFileURL(join(folder,path)))
  const oldApp=await load('server/src/app.ts')
  const oldRuntime=await load('server/src/modules/workflow-runtime/d2-text.ts')
  const oldScheduler=await load('server/src/modules/workflow-runtime/scheduler.ts')
  const oldState=await load('server/src/modules/workflow-runtime/state.ts')
  const oldPg=await load('server/src/persistence/postgres.ts')
  await oldPg.migratePostgres(pool)
  const old=oldRuntime.createD2TextRuntime(provider,limits,'stub')
  const current=createD2TextRuntime(provider,limits,'stub')
  async function start(version){
    const runtime=version==='old'?old:current
    const factory=version==='old'?oldApp.createForgeApi:createForgeApi
    const api=factory(config,activePool,undefined,{registry:runtime.registry,projectId:null,model:limits.model,maxPromptBytes:8192,simulation:true,dispatchLimits:{text:100,image:null}},
      new TokenBoxAdapter({},async()=>assert.fail('No external provider')))
    server=createServer(async(req,res)=>{
      if(await api.handle(req,res))return
      const pathname=new URL(req.url,'http://localhost').pathname
      const relative=pathname.startsWith('/assets/')?pathname.slice(1):'index.html'
      const file=resolve(root,'dist',relative)
      if(!file.startsWith(resolve(root,'dist')+'/')){res.writeHead(403);res.end();return}
      try{
        const bytes=await readFile(file)
        res.writeHead(200,{'content-type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'})[extname(file)]??'application/octet-stream'})
        res.end(bytes)
      }catch{res.writeHead(404);res.end()}
    })
    server.listen(0,'127.0.0.1');await once(server,'listening')
    origin='http://127.0.0.1:'+server.address().port;origins.add(origin)
  }
  async function request(actor,path,body,status=200,method=body?'POST':'GET'){
    const response=await fetch(origin+path,{method,headers:{origin,'content-type':'application/json','idempotency-key':randomUUID(),
      ...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrfToken}:{})},body:body?JSON.stringify(body):undefined})
    const value=await response.json()
    assert.equal(response.status,status,JSON.stringify(value.error))
    return {...value.data,cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')}
  }
  await start('old')
  const password='Legacy-Upgrade-Fixture-2026!'
  const email='private-upgrade-'+randomUUID()+'@example.test'
  const owner=await request(null,'/api/v1/auth/register',{email,password,displayName:'Legacy owner'},201)
  const other=await request(null,'/api/v1/auth/register',{email:'other-'+randomUUID()+'@example.test',password,displayName:'Other'},201)
  const scope='/api/v1/projects/'
  async function createLegacy(state,revoked=false){
    const projectId=randomUUID()
    const created=await request(owner,'/api/v1/canvas-drafts/'+projectId,{expectedRevision:0,prompt:'Legacy admitted '+state},201)
    const canvasPath=scope+projectId+'/canvases/'+projectId
    const run=await request(owner,canvasPath+'/workflow-executions',{expectedCanvasRevision:created.canvas.document.revision,definitionId:created.definitionId,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},202)
    const detail=await request(owner,scope+projectId+'/workflows/executions/'+run.executionId)
    const generator=detail.definition.nodes.find(node=>node.type==='ai.text.generate@1')
    const generatorRun=detail.nodes.find(node=>node.nodeId===generator.id)
    const worker=new oldScheduler.WorkflowScheduler(pool,{executors:old.executors,workerId:'old-'+randomUUID(),leaseSeconds:1,heartbeatMs:100})
    if(state!=='queued'){
      const begin=worker.state.begin.bind(worker.state)
      const finish=worker.state.commit.bind(worker.state)
      if(state==='running')worker.state.begin=async(...args)=>{const result=await begin(...args);if(args[2]===generatorRun.id)throw new oldState.WorkflowLeaseLost();return result}
      if(state==='frozen')worker.state.commit=async(...args)=>{if(args[2]===generatorRun.id&&args[3])throw new oldState.WorkflowLeaseLost();return finish(...args)}
      if(state==='slot')worker.state.finalize=async()=>{throw new oldState.WorkflowLeaseLost()}
      await worker.runOnce(projectId)
    }
    const snapshot=(await pool.query('SELECT payload,content_hash FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[projectId,run.executionId])).rows[0]
    assert.ok(snapshot);assert.equal(snapshot.payload.actorSessionId,undefined);assert.equal(snapshot.payload.canvasOutput,undefined)
    assert.ok(snapshot.payload.normalizedGraph.nodes.every(node=>!node.registryVersion.endsWith('-canvas-output-v1')))
    const operations=(await pool.query('SELECT state,manifest_state FROM workflow_output_operations WHERE project_id=$1',[projectId])).rows
    if(state==='frozen')assert.ok(operations.some(row=>row.manifest_state==='frozen'))
    if(state==='slot')assert.ok((await pool.query('SELECT 1 FROM workflow_output_slots WHERE project_id=$1',[projectId])).rowCount)
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE project_id=$1 AND lease_owner IS NOT NULL",[projectId])
    return {projectId,runId:run.executionId,state,revoked,snapshot,generatorRunId:generatorRun.id}
  }
  const fixtures=[]
  for(const state of ['queued','running','frozen','slot','completed'])fixtures.push(await createLegacy(state))
  for(const state of ['queued','running','frozen','slot'])fixtures.push(await createLegacy(state,true))
  for(const state of ['queued','frozen','slot'])fixtures.push(await createLegacy(state,'owner'))
  const completed=fixtures.find(row=>row.state==='completed')
  const runPath=row=>scope+row.projectId+'/workflows/executions/'+row.runId
  const outputs=await request(owner,runPath(completed)+'/outputs')
  const slot=outputs.items.find(item=>item.nodeRunId===completed.generatorRunId).slots.find(item=>item.dataType==='text@1')
  assert.ok(slot)
  const contentPath=runPath(completed)+'/outputs/'+slot.outputId
  assert.equal((await request(owner,contentPath+'/content')).value,text)
  const promoted=await request(owner,contentPath+'/promote',{outputId:slot.outputId,name:'Legacy fixed asset'},201)
  const fixed={assetId:promoted.asset.id,versionId:promoted.version.id}
  const oldCalls=calls
  await request(owner,'/api/v1/auth/logout',{})
  await stop()
  await migratePostgres(pool)
  await start('new')
  const loggedIn=await request(null,'/api/v1/auth/login',{email,password})
  for(const row of fixtures.filter(row=>row.revoked)){
    if(row.revoked==='owner')await pool.query("UPDATE projects SET payload=jsonb_set(payload,'{canvasDraftOwnerId}',to_jsonb($2::text)) WHERE id=$1",[row.projectId,other.user.id])
    else await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[row.projectId,owner.user.id])
  }
  const observations=[]
  for(const row of fixtures){
    if(row.state!=='completed'){
      const worker=new WorkflowScheduler(pool,{executors:current.executors,leaseSeconds:1,heartbeatMs:100})
      await worker.runOnce(row.projectId)
    }
    const result=(await pool.query('SELECT payload FROM workflow_executions WHERE project_id=$1 AND id=$2',[row.projectId,row.runId])).rows[0].payload
    const snapshot=(await pool.query('SELECT payload,content_hash FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[row.projectId,row.runId])).rows[0]
    assert.deepEqual(snapshot,row.snapshot,'upgrade never backfills immutable snapshots')
    observations.push({state:row.state,revoked:row.revoked,status:result.status,errors:result.nodeRuns.map(node=>node.error)})
  }
  console.log('PRIVATE_UPGRADE_MATRIX',oldCommit,JSON.stringify(observations),'provider calls after upgrade',calls-oldCalls)
  // Compare successful continuations separately from crash states whose old recovery is already conservative.
  for(const row of observations.filter(row=>!row.revoked&&['queued','frozen','slot','completed'].includes(row.state)))assert.equal(row.status,'succeeded',JSON.stringify(row))
  for(const row of observations.filter(row=>row.revoked))assert.notEqual(row.status,'succeeded',JSON.stringify(row))
  assert.equal((await request(loggedIn,contentPath+'/content')).value,text)
  await request(other,contentPath+'/content',undefined,404)
  const assetPath=scope+completed.projectId+'/assets/'+fixed.assetId+'/versions/'+fixed.versionId
  const materials=(await request(loggedIn,assetPath+'/materials')).materials
  assert.equal(materials[0].snapshot.content,text)
  assert.equal(materials[0].snapshot.sha256,createHash('sha256').update(text).digest('hex'))
  await request(other,assetPath,undefined,404)
  console.log('PRIVATE_UPGRADE_FIXED_HISTORY',JSON.stringify(fixed),'new-session exact UTF-8 and cross-actor refusal')
  if(process.env.FORGE_UPGRADE_BROWSER==='true'){
    const browser=await openChrome()
    try{
      await browser.navigate(origin+'/?view=canvas&project='+completed.projectId+'&draft='+completed.projectId)
      await browser.type('.server-form input[autocomplete=username]',email)
      await browser.type('input[type=password]',password)
      await browser.click('登录')
      await browser.wait("!!document.querySelector('.canvas-direct-status')",'real old private Canvas loaded')
      if(!await browser.evaluate("!!document.querySelector('.canvas-inspector-tabs')?.getClientRects().length"))await browser.clickSelector('button[title="展开属性"]')
      await browser.click('Workflow','.canvas-inspector-tabs button')
      await browser.wait("document.querySelectorAll('.execution-history button').length===1",'old completed Run remains in real history UI')
      await browser.navigate(origin+'/?view=assets&project='+completed.projectId+'&assetProject='+completed.projectId+'&asset='+fixed.assetId+'&assetVersion='+fixed.versionId)
      await browser.wait("document.querySelector('.server-asset-detail')?.textContent.includes('Legacy fixed asset')",'old fixed AssetVersion after new login')
      await browser.clickSelector('.server-linked-preview')
      await browser.wait("document.querySelector('.artifact-reader')?.textContent.includes('复制完整内容')",'old immutable material in current reader')
      await browser.call('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']})
      await browser.click('复制完整内容','.artifact-reader button')
      await browser.wait("document.querySelector('.artifact-reader')?.textContent.includes('已复制完整内容')",'old material copied')
      assert.equal(await browser.evaluate('navigator.clipboard.readText()'),text)
      await browser.capture('old-fixed-history',process.env.FORGE_UPGRADE_EVIDENCE_DIR,'.artifact-reader')
      assert.deepEqual(browser.errors,[])
      console.log('PRIVATE_UPGRADE_OLD_VISUAL','real old writer -> current private history + fixed asset + exact copied UTF-8')
    }finally{await browser.close()}
  }
  // Downgrade rehearsal: stop admission at the listener; drain only with the compatible Worker.
  await stop()
  await assert.rejects(fetch(origin+'/api/v1/canvas-drafts'))
  const pending=(await pool.query("SELECT count(*)::int n FROM server_workflow_jobs j JOIN projects p ON p.id=j.project_id WHERE p.payload ? 'canvasDraftOwnerId' AND j.state IN ('queued','running','waiting_approval','outcome_unknown')")).rows[0].n
  console.log('PRIVATE_DOWNGRADE_STOP_ADMISSION',{pending,mayStartOldWorker:pending===0})
  assert.ok(pending>0,'revoked/uncertain work blocks downgrade rather than deleting evidence')
  // Independent clean host: prove the positive operational sequence without erasing the blocked matrix.
  const drainName='forge_private_drain_'+randomUUID().replaceAll('-','').slice(0,16)
  const drainUrl=new URL(database);drainUrl.pathname='/'+drainName
  await pool.query('CREATE DATABASE "'+drainName+'"')
  const drainPool=createPostgresPool(drainUrl.toString())
  try{
    activePool=drainPool
    await migratePostgres(drainPool);await start('new')
    const drainEmail='drain-'+randomUUID()+'@example.test'
    const drainActor=await request(null,'/api/v1/auth/register',{email:drainEmail,password,displayName:'Drain owner'},201)
    const id=randomUUID(),canvasPath=scope+id+'/canvases/'+id
    const created=await request(drainActor,'/api/v1/canvas-drafts/'+id,{expectedRevision:0,prompt:'new private ordinary'},201)
    const command={definitionId:created.definitionId,definitionRevision:1,expectedCanvasRevision:created.canvas.document.revision,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
    const ordinary=await request(drainActor,canvasPath+'/workflow-executions',command,202)
    const persisted=(await drainPool.query('SELECT e.payload execution,s.payload snapshot,s.content_hash FROM workflow_executions e JOIN workflow_execution_snapshots s ON s.project_id=e.project_id AND s.execution_id=e.id WHERE e.id=$1',[ordinary.executionId])).rows[0]
    assert.ok(persisted.snapshot.actorSessionId)
    assert.equal(isLegacyPrivateAdmission(persisted.execution,persisted.snapshot,persisted.content_hash),false)
    const jobsBefore=(await drainPool.query('SELECT count(*)::int n FROM server_workflow_jobs')).rows[0].n
    await assert.rejects(new WorkflowPersistence(drainPool).createExecutionJob({jobId:randomUUID(),actorId:drainActor.user.id,
      idempotencyKey:randomUUID(),execution:persisted.execution,registry:current.registry}),error=>error.cause?.code==='NOT_FOUND')
    assert.equal((await drainPool.query('SELECT count(*)::int n FROM server_workflow_jobs')).rows[0].n,jobsBefore)
    await request(drainActor,canvasPath+'/workflow-executions',{...command,actorSessionId:persisted.snapshot.actorSessionId},400)
    const manifest=(type,managed=false)=>current.registry.manifests.find(item=>item.typeId===type&&item.executable&&
      (managed?item.registryVersion.endsWith('-canvas-output-v1'):!item.registryVersion.endsWith('-canvas-output-v1')))
    const node=(m,parameters)=>({id:randomUUID(),type:m.typeId,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs,parameters})
    const source=node(manifest('asset.text@1'),{text:'new managed drain'})
    const target=node(manifest('ai.text.generate@1',true),{model:limits.model})
    const canvas=await request(drainActor,canvasPath)
    await request(drainActor,canvasPath+'/workflows',{name:'managed drain',schemaVersion:2,nodes:[source,target],
      edges:[{id:randomUUID(),relationType:'data',from:{nodeId:source.id,portId:'text'},to:{nodeId:target.id,portId:'prompt'}}],
      workflowOutputs:[{nodeId:target.id,portId:'text',name:'Text'}],expectedCanvasRevision:canvas.document.revision},201)
    const output=(await request(drainActor,canvasPath+'/workflow-outputs')).items[0]
    const fresh=await request(drainActor,canvasPath)
    const managed=await request(drainActor,canvasPath+'/workflow-outputs/'+output.id+'/executions',
      {version:1,action:'generate',expectedCanvasRevision:fresh.document.revision},202)
    const managedSnapshot=(await drainPool.query('SELECT e.payload execution,s.payload snapshot,s.content_hash FROM workflow_executions e JOIN workflow_execution_snapshots s ON s.project_id=e.project_id AND s.execution_id=e.id WHERE e.id=$1',[managed.executionId])).rows[0]
    assert.equal(isLegacyPrivateAdmission(managedSnapshot.execution,managedSnapshot.snapshot,managedSnapshot.content_hash),false)
    // Session omission, graph tampering and a managed graph cannot be converted to legacy admissions.
    const malformed=structuredClone(managedSnapshot.snapshot);delete malformed.actorSessionId
    assert.equal(isLegacyPrivateAdmission(managedSnapshot.execution,malformed,managedSnapshot.content_hash),false)
    delete malformed.canvasOutput
    assert.equal(isLegacyPrivateAdmission(managedSnapshot.execution,malformed,workflowSnapshotHash(managedSnapshot.execution,malformed)),false,'even a matching hash cannot conceal managed semantics in the complete graph')
    await assert.rejects(drainPool.query("UPDATE workflow_execution_snapshots SET payload=payload-'actorSessionId' WHERE execution_id=$1",[managed.executionId]),/immutable/)
    await stop()
    await assert.rejects(fetch(origin+'/api/v1/canvas-drafts'))
    const compatible=new WorkflowScheduler(drainPool,{executors:current.executors,leaseSeconds:1,heartbeatMs:100})
    assert.equal(await compatible.runOnce(id),true)
    assert.equal(await compatible.runOnce(id),true)
    const remaining=(await drainPool.query("SELECT count(*)::int n FROM server_workflow_jobs WHERE state IN ('queued','running','waiting_approval','outcome_unknown')")).rows[0].n
    const frozen=(await drainPool.query("SELECT count(*)::int n FROM workflow_output_operations WHERE state IN ('frozen','staged','recovery_blocked')")).rows[0].n
    assert.equal(remaining,0);assert.equal(frozen,0)
    await start('old')
    const beforeOld=calls
    assert.equal(await new oldScheduler.WorkflowScheduler(drainPool,{executors:old.executors}).runOnce(id),false)
    assert.equal(calls,beforeOld)
    assert.equal((await request(drainActor,scope+id+'/workflows/executions/'+managed.executionId)).execution.status,'succeeded')
    console.log('PRIVATE_DOWNGRADE_DRAINED',{remaining,frozen,oldWorkerDispatched:calls-beforeOld})
  }finally{await stop();await drainPool.end();await pool.query('DROP DATABASE "'+drainName+'" WITH (FORCE)');activePool=pool}
})
