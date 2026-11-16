import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {DeleteBucketCommand,ListObjectsV2Command,S3Client} from '@aws-sdk/client-s3'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {outputCanonical,outputDigest} from '../server/src/modules/workflow-runtime/outputs.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'

test('D1 canonical digest is stable across key order and preserves array order',()=>{
  assert.equal(outputCanonical({z:2,a:[true,'中文']}),'{"a":[true,"中文"],"z":2}')
  assert.equal(outputDigest({b:2,a:1}),outputDigest({a:1,b:2}))
  assert.notEqual(outputDigest([1,2]),outputDigest([2,1]))
})

test('D1 image validator rejects truncation, excessive dimensions and unsupported type',async t=>{
  try{await assertMediaIsolation()}catch{return t.skip('Blocked: no verified decoder isolation in this environment; media is disabled')}
  const sharp=(await import('sharp')).default,{decodeOutputImage}=await import('../server/src/modules/workflow-runtime/media.ts')
  const valid=await sharp({create:{width:2,height:3,channels:3,background:'red'}}).png().toBuffer()
  assert.deepEqual(await decodeOutputImage(valid),{width:2,height:3,mediaType:'image/png'})
  await assert.rejects(decodeOutputImage(valid.subarray(0,20)))
  await assert.rejects(decodeOutputImage(Buffer.from('<svg/>')))
  const wide=await sharp({create:{width:16385,height:1,channels:3,background:'red'}}).png().toBuffer()
  await assert.rejects(decodeOutputImage(wide))
})

test('D1 additive migration and existing scheduler real PG regression',{timeout:120000},async t=>{
  if(!process.env.DATABASE_URL_TEST)process.loadEnvFile(new URL('../.env.postgres',import.meta.url))
  const connection=process.env.DATABASE_URL_TEST
  assert.ok(connection,'DATABASE_URL_TEST is required; no skip')
  const url=new URL(connection)
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54330','Only isolated local test cluster is accepted')
  const admin=createPostgresPool(connection),name=`forge_d1_${randomUUID().replaceAll('-','')}`
  let owned=false,pool
  t.after(async()=>{await pool?.end();try{if(owned)await admin.query(`DROP DATABASE "${name}"`)}finally{await admin.end()}})
  await admin.query(`CREATE DATABASE "${name}"`);owned=true
  url.pathname=`/${name}`;pool=createPostgresPool(url.toString())
  await migratePostgres(pool)
  await t.test('PNG/JPEG private PUT/GET and multi-port atomic publication',async t=>{
    try{await assertMediaIsolation()}catch{return t.skip('Blocked: no verified decoder isolation; no media acceptance claimed')}
    const sharp=(await import('sharp')).default
    const {IdentityService}=await import('../server/src/modules/identity/service.ts')
    const {createPostgresRepositories}=await import('../server/src/persistence/postgres.ts')
    const {WorkflowExecutionApi}=await import('../server/src/modules/workflow-runtime/api.ts')
    const {WorkflowScheduler}=await import('../server/src/modules/workflow-runtime/scheduler.ts')
    const {NodeExecutorRegistry}=await import('../server/src/modules/workflow-runtime/executor.ts')
    const {createNodeRegistry}=await import('../src/infrastructure/repository/workflow-node-registry.ts')
    const {S3StorageAdapter}=await import('../server/src/modules/storage/provider.ts')
    const config={environment:'test',corsOrigins:new Set(['http://localhost']),sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
    const identity=new IdentityService(pool,config),issued=await identity.register(`d1-${randomUUID()}@forge.example`,'D1-Password-42!-secure','D1'),session=await identity.authenticate(issued.token)
    const repos=createPostgresRepositories(pool),projectId=randomUUID(),contextId=randomUUID(),at=new Date().toISOString()
    await repos.projects.save({id:projectId,name:'D1 media',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at})
    await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,description:'',visualStyle:'',constraints:[],createdAt:at})
    await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),projectId,issued.user.id])
    const ports=['png','jpeg'].map(id=>({id,name:id,direction:'output',dataType:'material.image@1',required:true}))
    const manifest={typeId:'test.d1.image@1',nodeSchemaVersion:1,registryVersion:'d1-test',category:'processing',title:'D1',inputs:[],outputs:ports,configSchema:{id:'d1',digest:'a'.repeat(64),properties:{}},capability:'local-mock',availability:'available',executable:true,executorId:'test.d1',adapterVersion:'fake-v1',permissions:['workflow.execute'],providerRequirement:null,errorClassification:['validation']}
    const registry=createNodeRegistry([manifest]).value,definition={id:randomUUID(),projectId,revision:1,name:'D1',schemaVersion:2,createdAt:at,nodes:[{id:'image',type:manifest.typeId,parameters:{},nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:[],outputs:ports}],edges:[]}
    await repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
    const bytes=await Promise.all(['png','jpeg'].map(f=>sharp({create:{width:2,height:3,channels:3,background:'red'}})[f]().toBuffer()))
    const bucket=`forge-d1-${randomUUID()}`
    const storage={endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket,accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost']}
    const provider=new S3StorageAdapter(storage)
    t.after(async()=>{
      const s3=new S3Client({endpoint:storage.endpoint,region:storage.region,forcePathStyle:storage.forcePathStyle,
        credentials:{accessKeyId:storage.accessKeyId,secretAccessKey:storage.secretAccessKey}})
      try{
        // Include staged bytes that never made it into PostgreSQL on a failed run.
        let token
        do{
          const page=await s3.send(new ListObjectsV2Command({Bucket:bucket,ContinuationToken:token}))
          for(const {Key} of page.Contents??[])await provider.delete(Key)
          token=page.NextContinuationToken
        }while(token)
        await s3.send(new DeleteBucketCommand({Bucket:bucket}))
      }catch(error){
        if(error.name!=='NoSuchBucket')throw error
      }finally{
        s3.destroy()
        provider.close()
      }
    })
    process.env.FORGE_OUTPUT_RUN_MEDIA_BYTES=String(500*1024*1024);process.env.FORGE_OUTPUT_PROJECT_MEDIA_BYTES=String(5*1024**3);process.env.FORGE_OUTPUT_PROJECT_STAGING_BYTES=String(500*1024*1024)
    let calls=0
    const executor={type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,executorId:manifest.executorId,executorVersion:manifest.adapterVersion,inputSchema:[],outputSchema:ports,execute:async()=>{calls++;return{outputs:{png:null,jpeg:null},media:bytes.map((b,i)=>({portId:i?'jpeg':'png',itemIndex:0,bytes:b,mediaType:i?'image/jpeg':'image/png'}))}}}
    const api=new WorkflowExecutionApi(pool,identity,{registry}),created=await api.create(projectId,issued.user.id,session,randomUUID(),{definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
    const worker=new WorkflowScheduler(pool,{executors:new NodeExecutorRegistry(registry,[executor]),outputStorage:provider})
    await worker.runOnce(projectId)
    assert.equal(calls,1)
    const detail=await worker.state.read(created.result.job)
    assert.equal(detail.execution.status,'succeeded',JSON.stringify(detail))
    const slots=(await pool.query('SELECT s.*,m.storage_key,m.payload FROM workflow_output_slots s JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id WHERE s.project_id=$1',[projectId])).rows
    assert.equal(slots.length,2)
    Object.assign(process.env,{FORGE_S3_ENDPOINT:'http://127.0.0.1:9000',FORGE_S3_BUCKET:bucket,FORGE_S3_ACCESS_KEY_ID:'forge-local-s3',FORGE_S3_SECRET_ACCESS_KEY:'forge-local-only-secret',FORGE_S3_FORCE_PATH_STYLE:'true'})
    const {readOutputContent}=await import('../server/src/modules/workflow-runtime/output-reader.ts')
    const content=await readOutputContent(pool,projectId,created.result.execution.id,slots[0].output_id,issued.user.id)
    assert.deepEqual(Buffer.from(content.content,'base64'),bytes[slots[0].port_id==='png'?0:1])
    await assert.rejects(readOutputContent(pool,randomUUID(),created.result.execution.id,slots[0].output_id,issued.user.id))
    await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1",[projectId])
    await assert.rejects(readOutputContent(pool,projectId,created.result.execution.id,slots[0].output_id,issued.user.id))
    await pool.query("UPDATE project_memberships SET role='owner',status='removed' WHERE project_id=$1",[projectId])
    await assert.rejects(readOutputContent(pool,projectId,created.result.execution.id,slots[0].output_id,issued.user.id))
    await pool.query("UPDATE project_memberships SET status='active' WHERE project_id=$1",[projectId])
    const {stageMedia}=await import('../server/src/modules/workflow-runtime/output-staging.ts')
    const second=await api.create(projectId,issued.user.id,session,randomUUID(),{definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
    const old=await worker.queue.claim('d1-crashed',projectId),node=second.result.execution.nodeRuns[0],binding=(await worker.queue.getSnapshot(projectId,second.result.execution.id)).snapshot.executionPlan.bindings[0]
    await worker.state.begin(old,'d1-crashed',node.id,binding,{})
    await stageMedia(pool,provider,old,'d1-crashed',node.id,{png:null,jpeg:null},bytes.map((b,i)=>({portId:i?'jpeg':'png',itemIndex:0,bytes:b,mediaType:i?'image/jpeg':'image/png'})))
    const before=(await pool.query('SELECT manifest,original_attempt_token FROM workflow_output_operations WHERE node_run_id=$1',[node.id])).rows[0]
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[old.id])
    const competitor=new WorkflowScheduler(pool,{workerId:'d1-new',executors:new NodeExecutorRegistry(registry,[executor]),outputStorage:provider})
    await Promise.all([worker.runOnce(projectId),competitor.runOnce(projectId)])
    const recovered=await worker.state.read(old)
    assert.equal(recovered.execution.status,'succeeded',JSON.stringify(recovered))
    assert.equal(calls,1,'recovery never invokes Executor again')
    assert.equal(String(recovered.attempts[0].fencing_token),String(before.original_attempt_token))
    const after=(await pool.query('SELECT manifest FROM workflow_output_operations WHERE node_run_id=$1',[node.id])).rows[0]
    assert.deepEqual(after.manifest,before.manifest)
    await assert.rejects(worker.state.commit(old,'d1-crashed',node.id,{png:null,jpeg:null},null))
    const {cleanupRetainedOutput}=await import('../server/src/modules/workflow-runtime/output-cleanup.ts')
    const published=(await pool.query('SELECT operation_id FROM workflow_output_operations WHERE node_run_id=$1',[node.id])).rows[0]
    assert.equal(await cleanupRetainedOutput(pool,provider,published.operation_id),false,'published bytes are not seven-day candidates')
    const third=await api.create(projectId,issued.user.id,session,randomUUID(),{definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
    const cancelJob=await worker.queue.claim('d1-cancel',projectId),cancelNode=third.result.execution.nodeRuns[0]
    await worker.state.begin(cancelJob,'d1-cancel',cancelNode.id,binding,{})
    const retainedOutputs=await stageMedia(pool,provider,cancelJob,'d1-cancel',cancelNode.id,{png:null,jpeg:null},bytes.map((b,i)=>({portId:i?'jpeg':'png',itemIndex:0,bytes:b,mediaType:i?'image/jpeg':'image/png'})))
    const detailBefore=await api.detail(projectId,third.result.execution.id,issued.user.id)
    await api.cancel(projectId,third.result.execution.id,issued.user.id,session,detailBefore.revision,randomUUID())
    await worker.state.commit(cancelJob,'d1-cancel',cancelNode.id,retainedOutputs,null)
    const retained=(await pool.query('SELECT operation_id,staging_payload FROM workflow_output_operations WHERE node_run_id=$1',[cancelNode.id])).rows[0]
    assert.equal(await cleanupRetainedOutput(pool,provider,retained.operation_id),false,'grace period protects new staging')
    await pool.query("UPDATE workflow_output_operations SET updated_at=now()-interval '8 days' WHERE operation_id=$1",[retained.operation_id])
    assert.equal(await cleanupRetainedOutput(pool,provider,retained.operation_id),true)
    for(const m of retained.staging_payload.media)await assert.rejects(provider.readObject(m.key,1024))
    await worker.state.finalize(cancelJob,'d1-cancel','cancelled')
    for(const slot of slots){assert.equal(slot.payload.mock,true);assert.deepEqual(Buffer.from(await provider.readObject(slot.storage_key,1024)),bytes[slot.port_id==='png'?0:1]);await provider.delete(slot.storage_key)}
    const recoveredObjects=await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1',[projectId]);for(const row of recoveredObjects.rows)await provider.delete(row.storage_key)
    await assert.rejects(readOutputContent(pool,projectId,created.result.execution.id,slots[0].output_id,issued.user.id),e=>e.code==='OUTPUT_UNAVAILABLE')
    assert.deepEqual(detail.execution.nodeRuns[0].outputRefs,[])
  })
  assert.equal((await pool.query("SELECT count(*)::int n FROM schema_migrations WHERE version='021_workflow_output_persistence.sql'")).rows[0].n,1)
  const {spawn}=await import('node:child_process')
  // Existing fixture loads .env.postgres unconditionally. Keep the owned database authoritative.
  const childEnv={...process.env,DATABASE_URL_TEST:url.toString()};delete childEnv.NODE_TEST_CONTEXT
  const child=spawn(process.execPath,['--experimental-strip-types','--import','data:text/javascript,process.loadEnvFile%3D()%3D%3E%7B%7D','--test','scripts/p09-b04-scheduler.test.mjs'],{env:childEnv,stdio:['ignore','pipe','pipe']})
  let log='';for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{log+=data})
  const status=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
  assert.equal(status,0,log)
  const rows=await pool.query('SELECT count(*)::int n FROM workflow_output_batches')
  assert.ok(rows.rows[0].n>0,log)
  assert.equal((await pool.query(`SELECT count(*)::int n FROM workflow_output_batches b JOIN workflow_node_attempts a
    ON a.project_id=b.project_id AND a.node_run_id=b.node_run_id AND a.attempt=b.attempt WHERE a.state<>'succeeded'`)).rows[0].n,0)
  t.diagnostic(log.slice(-600))
})
