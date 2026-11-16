import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {createServer as createHttpServer} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {S3Client,PutObjectCommand,DeleteBucketCommand,ListObjectsV2Command} from '@aws-sdk/client-s3'
import sharp from 'sharp'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {config} from './lib/p09-b05-r1-fixture.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {stageMedia} from '../server/src/modules/workflow-runtime/output-staging.ts'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {S3StorageAdapter} from '../server/src/modules/storage/provider.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'

const oom = process.env.FORGE_TEST_PROMOTION_OOM==='1'
const isolation = oom ? await import('./p09-oom-acceptance/decoder-peer.mjs') : null
const endpoint='http://127.0.0.1:9000'
const credentials={accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

test('C02-04B real PostgreSQL and RustFS with a test-only Worker protocol peer',{timeout:120000},async t=>{
  if(isolation)await isolation.preflight()
  await assertMediaIsolation()
  const directory=await mkdtemp(join(tmpdir(),'forge-promotion-test-'))
  const socketPath=join(directory,'worker.sock')
  let onVerified=async()=>{},replyStatus='verified',calls=0,workerTaskId,inject=null,peerError
  const stopInjection=new AbortController()
  const peer=createServer(socket=>{
    let buffer=Buffer.alloc(0)
    socket.on('error',()=>{})
    socket.on('data',async chunk=>{
      buffer=Buffer.concat([buffer,chunk])
      const end=buffer.indexOf(10)
      if(end<0)return
      const identity=JSON.parse(buffer.subarray(0,end).toString())
      const bytes=buffer.subarray(end+1)
      if(bytes.length<identity.byteLength)return
      socket.removeAllListeners('data')
      calls++
      workerTaskId=identity.taskId
      try{
        assert.equal(bytes.length,identity.byteLength)
        assert.equal(sha(bytes),identity.sha256)
        if(isolation && inject!==null){
          socket.end(JSON.stringify({...identity,...await isolation.decodeInCgroup(identity,bytes,inject||null,stopInjection.signal)})+'\n')
          return
        }
        const image=await sharp(bytes).metadata()
        await onVerified()
        if(replyStatus==='disconnect'){socket.destroy();return}
        socket.end(JSON.stringify({...identity,status:replyStatus,width:image.width,height:image.height})+'\n')
      }catch(error){peerError=error;socket.destroy()}
    })
  })
  await new Promise(resolve=>peer.listen(socketPath,resolve))
  t.after(async()=>{await new Promise(resolve=>peer.close(resolve));await rm(directory,{recursive:true,force:true})})
  const outputQuota={FORGE_OUTPUT_RUN_MEDIA_BYTES:String(500*1024*1024),
    FORGE_OUTPUT_PROJECT_MEDIA_BYTES:String(5*1024**3),FORGE_OUTPUT_PROJECT_STAGING_BYTES:String(500*1024*1024)}
  const bucket='forge-d1-get-'+randomUUID()
  const f=await executionFixture({localStorage:true,storageBucket:bucket,promotionSocket:socketPath,outputQuota})
  t.after(()=>f.close())
  const {pool,projectId,actors,root,call}=f
  const storage=new S3StorageAdapter({endpoint,region:'us-east-1',bucket,...credentials,forcePathStyle:true,allowedOrigins:[f.base]})
  const s3=new S3Client({endpoint,region:'us-east-1',credentials,forcePathStyle:true})
  const keys=[]
  let bucketReady=false
  t.after(async()=>{try{for(const key of keys)await storage.delete(key);if(bucketReady)await s3.send(new DeleteBucketCommand({Bucket:bucket}))}finally{storage.close();s3.destroy()}})

  const ports=['png','jpeg','retry','timeout','corrupt','lost','client-timeout'].concat(oom?['oom-before','oom-during','oom-repeat-1','oom-repeat-2','oom-repeat-3','oom-recovery']:[]).map(id=>({id,name:id,direction:'output',dataType:'material.image@1',required:true}))
  const manifest={...f.manifest,typeId:'test.d1.get@1',inputs:[],outputs:ports}
  const registry=createNodeRegistry([manifest]).value
  const definition={id:randomUUID(),projectId,revision:1,name:'D1 GET fixture',schemaVersion:2,
    createdAt:new Date().toISOString(),nodes:[{id:'image',type:manifest.typeId,parameters:{label:'Image'},
      nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:[],outputs:ports}],edges:[]}
  await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
  const identity=new IdentityService(pool,config)
  const token=decodeURIComponent(actors.owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1])
  const session=await identity.authenticate(token)
  const api=new WorkflowExecutionApi(pool,identity,{registry})
  const created=await api.create(projectId,actors.owner.user.id,session,randomUUID(),
    {definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
  const bytes=await sharp({create:{width:2,height:3,channels:3,background:'red'}}).png().toBuffer()
  const jpeg=await sharp({create:{width:2,height:3,channels:3,background:'blue'}}).jpeg().toBuffer()
  Object.assign(process.env,outputQuota)
  const scheduler=new WorkflowScheduler(pool)
  await storage.ensureBucket()
  bucketReady=true
  const worker='b1-d1-get-fixture'
  const job=await scheduler.queue.claim(worker,projectId)
  const node=(await scheduler.state.read(job)).execution.nodeRuns[0]
  const binding=(await scheduler.queue.getSnapshot(projectId,job.execution_id)).snapshot.executionPlan.bindings[0]
  await scheduler.state.begin(job,worker,node.id,binding,{})
  const outputs=await stageMedia(pool,storage,job,worker,node.id,Object.fromEntries(ports.map(port=>[port.id,null])),
    ports.map(port=>({portId:port.id,itemIndex:0,bytes:['jpeg','oom-recovery'].includes(port.id)?jpeg:bytes,
      mediaType:['jpeg','oom-recovery'].includes(port.id)?'image/jpeg':'image/png'})))
  await scheduler.state.commit(job,worker,node.id,outputs,null)
  await scheduler.state.finalize(job,worker,'succeeded')
  const executionId=created.result.execution.id
  const {rows:slots}=await pool.query('SELECT s.*,m.storage_key FROM workflow_output_slots s JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id WHERE s.execution_id=$1',[executionId])
  assert.equal(slots.length,ports.length)
  keys.push(...slots.map(slot=>slot.storage_key))
  const slot=id=>slots.find(slot=>slot.port_id===id)
  const path=id=>root+'/workflows/executions/'+executionId+'/outputs/'+slot(id).output_id+'/promote'
  const promote=(id,actor=actors.owner,name=id,key)=>call(actor,path(id),'POST',{name,outputId:slot(id).output_id},key)
  const counts=async()=> (await pool.query(`SELECT
    (SELECT count(*) FROM assets WHERE project_id=$1)::int AS assets,
    (SELECT count(*) FROM asset_specifications WHERE project_id=$1)::int AS specifications,
    (SELECT count(*) FROM asset_version_materials WHERE project_id=$1)::int AS "versionMaterials",
    (SELECT count(*) FROM material_metadata WHERE project_id=$1)::int AS materials,
    (SELECT count(*) FROM asset_versions WHERE project_id=$1)::int AS versions,
    (SELECT count(*) FROM material_references WHERE project_id=$1 AND owner_type='asset_version')::int AS references,
    (SELECT count(*) FROM command_receipts WHERE project_id=$1 AND service='C02-04B-Promotion')::int AS receipts`,[projectId])).rows[0]
  const good=(response,id)=>{
    assert.equal(response.status,201,JSON.stringify(response.error))
    assert.equal(response.data.sourceOutput.outputId,slot(id).output_id)
    assert.equal(response.data.version.material.id,slot(id).material_id)
    assert.equal(response.data.material.sha256,slot(id).sha256)
    assert.equal(response.data.material.sizeBytes,Number(slot(id).byte_length))
    assert.deepEqual(response.data.version.actualMetadata,response.data.material.actual)
    assert.equal(response.data.material.mediaType,['jpeg','oom-recovery'].includes(id)?'image/jpeg':'image/png')
    return response.data.version.id
  }

  await t.test('ownership, selected slot status and trusted RustFS bytes are checked before calling the peer',async()=>{
    const before=await counts()
    const other=await call(actors.owner,'/api/v1/projects','POST',{name:'Other promotion project'})
    assert.equal(other.status,201)
    assert.equal((await call(actors.owner,path('png').replace(projectId,other.data.project.id),'POST',{name:'png',outputId:slot('png').output_id})).status,404)
    assert.equal((await promote('png',actors.viewer)).status,404)
    const missing=randomUUID()
    assert.equal((await call(actors.owner,path('png').replace(slot('png').output_id,missing),'POST',{name:'missing',outputId:missing})).status,404)
    await s3.send(new PutObjectCommand({Bucket:bucket,Key:slot('corrupt').storage_key,Body:Buffer.alloc(bytes.length),ContentType:'image/png'}))
    assert.equal((await promote('corrupt')).error.code,'OUTPUT_UNAVAILABLE')
    await s3.send(new PutObjectCommand({Bucket:bucket,Key:slot('corrupt').storage_key,Body:Buffer.concat([bytes,Buffer.from([0])]),ContentType:'image/png'}))
    assert.equal((await promote('corrupt')).error.code,'OUTPUT_UNAVAILABLE')
    await storage.delete(slot('corrupt').storage_key)
    assert.equal((await promote('corrupt')).error.code,'OUTPUT_UNAVAILABLE')
    await s3.send(new PutObjectCommand({Bucket:bucket,Key:slot('corrupt').storage_key,Body:bytes,ContentType:'image/png'}))
    assert.equal(calls,0)
    assert.deepEqual(await counts(),before)
  })

  await t.test('one successful PNG is selected from a failed Run and concurrent requests share one receipt',async()=>{
    await pool.query("UPDATE workflow_executions SET status='failed' WHERE id=$1",[executionId])
    assert.deepEqual((await call(actors.owner,path('png'))).data,{assetId:null})
    const [first,second]=await Promise.all([promote('png'),promote('png')])
    assert.equal(good(first,'png'),good(second,'png'))
    assert.deepEqual(await counts(),{assets:1,specifications:1,versionMaterials:1,materials:ports.length,versions:1,references:1,receipts:1})
    const priorCalls=calls
    assert.equal(good(await promote('png'),'png'),first.data.version.id)
    assert.equal(calls,priorCalls)
    assert.equal((await promote('png',actors.owner,'different')).error.code,'IDEMPOTENCY_CONFLICT')
    await assert.rejects(pool.query('UPDATE asset_versions SET payload=payload WHERE id=$1',[first.data.version.id]))
    await f.stop(f.children[0])
    await f.launch('api')
    assert.equal(good(await promote('png'),'png'),first.data.version.id)
    assert.deepEqual((await call(actors.owner,path('png'))).data,{assetId:first.data.asset.id})
    const summary=await call(actors.owner,path('png').split('/outputs/')[0]+'/outputs')
    assert.equal(summary.data.items.flatMap(item=>item.slots).find(row=>row.outputId===slot('png').output_id).promotedAssetId,first.data.asset.id)
    assert.equal((await call(actors.owner,path('png').replace(slot('png').output_id,randomUUID()))).status,404)
    assert.equal(calls,priorCalls,'database receipt survives restart')
    assert.ok(await storage.readObject(slot('png').storage_key,1024))
    await pool.query("UPDATE workflow_executions SET status='succeeded' WHERE id=$1",[executionId])
  })

  await t.test('revocation during Worker verification rejects final write, authorized JPEG retry succeeds',async()=>{
    const before=await counts()
    onVerified=async()=>{await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])}
    assert.equal((await promote('jpeg',actors.editor)).status,404)
    assert.deepEqual(await counts(),before)
    onVerified=async()=>{}
    good(await promote('jpeg'),'jpeg')
    assert.equal((await promote('jpeg',actors.editor)).status,404,'receipt replay rechecks authorization')
  })

  if(isolation)await t.test('isolated decoder kernel OOM with real API, PostgreSQL and RustFS',async()=>{
    const api=f.children.at(-1)
    const fixed=(await pool.query('SELECT id, asset_id FROM asset_versions WHERE project_id=$1 ORDER BY id',[projectId])).rows[0]
    const versionPath=root+'/assets/'+fixed.asset_id+'/versions/'+fixed.id
    const domainTables=['workflow_output_slots','workflow_executions','workflow_node_attempts','task_runs',
      'material_metadata','assets','asset_specifications','asset_versions','asset_version_materials',
      'material_references','command_receipts']
    const snapshot=async()=>{
      const rows={}
      for(const table of domainTables){
        rows[table]=(await pool.query('SELECT to_jsonb(t) AS row FROM '+table+' t WHERE project_id=$1 ORDER BY to_jsonb(t)',[projectId])).rows.map(r=>r.row)
      }
      const objects=(await s3.send(new ListObjectsV2Command({Bucket:bucket}))).Contents??[]
      const refs=await Promise.all(objects.map(async ({Key,Size})=>({key:Key,size:Size,sha256:sha(await storage.readObject(Key,1024))})))
      return {rows,refs}
    }
    const before=await snapshot()
    const fingerprint=value=>Object.fromEntries(Object.entries(value.rows).map(([table,rows])=>
      [table,{count:rows.length,sha256:sha(JSON.stringify(rows))}]))
    const evidenceIds={projectId,executionId,bucket,fixed:{...fixed,assetRevision:before.rows.assets.find(row=>row.id===fixed.asset_id).revision},outputs:slots.map(row=>({
      outputId:row.output_id,materialId:row.material_id,sha256:row.sha256,portId:row.port_id,objectKey:row.storage_key
    }))}
    isolation.record('snapshot.before',{...evidenceIds,tables:fingerprint(before),objects:before.refs})
    const health='/api/v1/health'
    const proc=async()=>({
      pid:api.pid,exitCode:api.exitCode,signalCode:api.signalCode,
      group:(await readFile('/proc/'+api.pid+'/cgroup','utf8')).trim(),
      rssKiB:Number((await readFile('/proc/'+api.pid+'/status','utf8')).match(/^VmRSS:\s+(\d+)/m)[1])
    })
    const ops={health:async()=>({status:(await fetch(f.base+health,{signal:AbortSignal.timeout(500)})).status}),
      outputs:()=>call(actors.owner,path('png').split('/outputs/')[0]+'/outputs'),
      fixedVersion:()=>call(actors.owner,versionPath),
      db:async()=>({status:(await pool.query({text:'SELECT 1 AS n',query_timeout:500})).rows[0].n})}
    let stopping=false
    let probeFailure
    const sample=async(label,run)=>{
      const start=performance.now()
      try{
        const {status}=await run()
        const elapsedMs=performance.now()-start
        const process=await proc()
        isolation.record('probe',{label,status,start,elapsedMs,api:process})
        assert.equal(process.exitCode,null)
        assert.equal(process.signalCode,null)
        assert.equal(process.group,'0::/supervisor')
        assert.equal(status,label==='db'?1:200)
      }catch(error){
        isolation.record('probe.error',{label,start,elapsedMs:performance.now()-start,error:error.name})
        probeFailure??=error
        stopInjection.abort(error)
      }
    }
    const probe=Promise.all(Object.entries(ops).map(async([label,run])=>{
      while(!stopping){
        await sample(label,run)
        await delay(30)
      }
    }))
    try{
      await delay(180)
      assert.ifError(probeFailure)
      for(const [id,mode] of [['oom-before','before'],['oom-during','during'],
        ['oom-repeat-1','during'],['oom-repeat-2','during'],['oom-repeat-3','during']]){
        inject=mode
        const key=randomUUID(), started=performance.now(), priorCalls=calls
        const failure=await promote(id,actors.owner,id,key)
        const requestId=failure.headers.get('x-request-id')
        isolation.record('promotion.response',{id,key,requestId,taskId:workerTaskId,started,status:failure.status,error:failure.error?.code})
        assert.ifError(peerError)
        assert.ifError(probeFailure)
        assert.equal(failure.status,503)
        assert.equal(failure.error.code,'MEDIA_WORKER_UNAVAILABLE')
        await until(()=>api.logs.includes(requestId),'API log')
        const related=api.logs.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
          .filter(row=>row.requestId===requestId&&row.event?.startsWith('media.promotion.worker.'))
        assert.deepEqual(related.map(row=>[row.event,row.taskId]),[
          ['media.promotion.worker.dispatch',workerTaskId],['media.promotion.worker.failure',workerTaskId]])
        isolation.record('api.worker',{records:related})
        const after=await snapshot()
        assert.deepEqual(after,before)
        assert.equal((await pool.query("SELECT count(*)::int n FROM security_audit_events WHERE request_id=$1 AND result='success'",[requestId])).rows[0].n,0)
        assert.equal(calls,priorCalls+1)
        isolation.record('snapshot.after',{id,tables:fingerprint(after),objects:after.refs})
      }
      assert.ifError(probeFailure)
      inject=''
      const priorCalls=calls, started=performance.now(), key=randomUUID()
      const response=await promote('oom-recovery',actors.owner,'oom-recovery',key)
      const versionId=good(response,'oom-recovery')
      assert.ifError(peerError)
      const after=await snapshot()
      const newVersion=after.rows.asset_versions.filter(row=>!before.rows.asset_versions.some(prior=>prior.id===row.id))
      assert.deepEqual(newVersion.map(row=>row.id),[versionId])
      const newReceipt=after.rows.command_receipts.filter(row=>!before.rows.command_receipts.some(prior=>prior.id===row.id))
      assert.equal(newReceipt.length,1)
      for(const table of domainTables){
        const writes=['assets','asset_specifications','asset_versions','asset_version_materials','material_references','command_receipts'].includes(table)
        assert.equal(after.rows[table].length,before.rows[table].length+Number(writes),table)
      }
      assert.equal(newReceipt[0].idempotency_key,slot('oom-recovery').output_id)
      const withoutNew=Object.fromEntries(Object.entries(before.rows).map(([table,rows])=>
        [table,after.rows[table].filter(row=>rows.some(prior=>JSON.stringify(prior)===JSON.stringify(row)))]))
      assert.deepEqual({rows:withoutNew,refs:after.refs},before)
      assert.equal(good(await promote('oom-recovery',actors.owner,'oom-recovery',key),'oom-recovery'),versionId)
      assert.equal(calls,priorCalls+1)
      assert.deepEqual(await snapshot(),after)
      const {rows:[model]}=await pool.query("SELECT count(*)::int AS calls FROM agent_invocations WHERE project_id=$1 AND kind='model'",[projectId])
      assert.equal(model.calls,0)
      isolation.record('promotion.recovery',{requestId:response.headers.get('x-request-id'),taskId:workerTaskId,
        started,status:response.status,versionId,receiptId:newReceipt[0].id,modelCalls:model.calls,tables:fingerprint(after),objects:after.refs})
    }finally{
      inject=null
      stopping=true
      await probe
    }
    assert.ifError(probeFailure)
  })

  if(oom)return

  await t.test('Worker success followed by version write failure rolls back and retries',async()=>{
    const before=await counts()
    await pool.query(`CREATE FUNCTION b1_reject_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected version failure'; END; $$`)
    await pool.query('CREATE TRIGGER b1_reject_version BEFORE INSERT ON asset_versions FOR EACH ROW EXECUTE FUNCTION b1_reject_version()')
    try{assert.equal((await promote('retry')).status,503);assert.deepEqual(await counts(),before)}
    finally{await pool.query('DROP TRIGGER b1_reject_version ON asset_versions');await pool.query('DROP FUNCTION b1_reject_version()')}
    good(await promote('retry'),'retry')
  })

  await t.test('Worker failures preserve bytes, references and task state; manual retry survives API restart',async()=>{
    const taskRunId=created.result.execution.taskRunId
    const versions=(await pool.query('SELECT id,asset_id FROM asset_versions WHERE project_id=$1 ORDER BY id',[projectId])).rows
    const versionIds=versions.map(row=>row.id)
    assert.ok(versionIds.length>0)
    const fingerprint=async()=>{
      const {rows:[base]}=await pool.query(`SELECT
        (SELECT to_jsonb(e) FROM workflow_executions e WHERE id=$2 AND project_id=$1) AS execution,
        (SELECT to_jsonb(t) FROM task_runs t WHERE id=$3 AND project_id=$1) AS task,
        (SELECT jsonb_agg(to_jsonb(a) ORDER BY node_run_id,attempt) FROM workflow_node_attempts a WHERE execution_id=$2 AND project_id=$1) AS attempts,
        (SELECT jsonb_agg(to_jsonb(s) ORDER BY output_id) FROM workflow_output_slots s WHERE execution_id=$2 AND project_id=$1) AS outputs,
        (SELECT jsonb_agg(to_jsonb(m) ORDER BY material_id) FROM material_metadata m WHERE project_id=$1
          AND material_id IN (SELECT material_id FROM workflow_output_slots WHERE execution_id=$2 AND project_id=$1)) AS materials,
        (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM asset_versions v WHERE project_id=$1 AND id=ANY($4::text[])) AS versions,
        (SELECT jsonb_agg(to_jsonb(vm) ORDER BY id) FROM asset_version_materials vm WHERE project_id=$1 AND version_id=ANY($4::text[])) AS version_materials,
        (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM material_references r WHERE project_id=$1 AND owner_type='asset_version' AND owner_id=ANY($4::text[])) AS refs
      `,[projectId,executionId,taskRunId,versionIds])
      assert.equal(base.execution.status,'succeeded')
      assert.equal(base.execution.payload.status,'succeeded')
      assert.equal(base.execution.payload.nodeRuns[0].status,'succeeded')
      assert.equal(base.attempts[0].state,'succeeded')
      const storedBytes=await Promise.all(slots.map(async row=>sha(await storage.readObject(row.storage_key,1024))))
      return {taskStatus:base.task.status,digest:sha(JSON.stringify({base,storedBytes}))}
    }
    const before=await counts()
    const original=await fingerprint()
    assert.equal(original.taskStatus,'succeeded')
    for(const [status,code] of [['timeout','MEDIA_WORKER_TIMEOUT'],['quarantined','MEDIA_WORKER_QUARANTINED'],['unavailable','MEDIA_WORKER_UNAVAILABLE'],['disconnect','MEDIA_WORKER_UNAVAILABLE']]){
      replyStatus=status
      const failure=await promote('timeout')
      assert.equal(failure.status,503)
      assert.equal(failure.error.code,code)
      const requestId=failure.headers.get('x-request-id')
      assert.ok(requestId)
      assert.deepEqual(await counts(),before)
      assert.deepEqual(await fingerprint(),original)
      const logs=f.children.at(-1).logs
      for(const [event,taskStatus,errorType] of [['media.promotion.worker.dispatch','dispatching',null],['media.promotion.worker.failure','failed',code]]){
        const record=logs.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
          .find(row=>row.event===event&&row.requestId===requestId)
        assert.ok(record,event)
        assert.equal(record.taskId,workerTaskId)
        assert.equal(record.status,taskStatus)
        assert.equal(record.errorType,errorType)
        assert.ok(Number.isFinite(Date.parse(record.timestamp)))
      }
    }
    replyStatus='verified'
    const version=good(await promote('timeout'),'timeout')
    assert.deepEqual(await counts(),{...before,assets:before.assets+1,specifications:before.specifications+1,versionMaterials:before.versionMaterials+1,versions:before.versions+1,references:before.references+1,receipts:before.receipts+1})
    const committed=await counts(), priorCalls=calls
    await f.stop(f.children.at(-1))
    await f.launch('api')
    for(const original of versions){
      const read=await call(actors.owner,root+'/assets/'+original.asset_id+'/versions/'+original.id)
      assert.equal(read.status,200)
      assert.equal(read.data.version.id,original.id)
    }
    assert.equal(good(await promote('timeout'),'timeout'),version)
    assert.deepEqual(await fingerprint(),original)
    assert.deepEqual(await counts(),committed)
    assert.equal(calls,priorCalls)
  })
  await t.test('committed response dropped by transport; retry returns the same version',async()=>{
    let committed
    const proxy=createHttpServer(async(_request,response)=>{
      try{committed=await promote('lost');response.destroy()}catch(error){response.destroy(error)}
    })
    await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve))
    try{await assert.rejects(fetch('http://127.0.0.1:'+proxy.address().port,{method:'POST'}))}
    finally{await new Promise(resolve=>proxy.close(resolve))}
    const before=await counts(),priorCalls=calls
    assert.equal(good(await promote('lost'),'lost'),good(committed,'lost'))
    assert.deepEqual(await counts(),before)
    assert.equal(calls,priorCalls)
  })

  await t.test('client deadline while verification is pending can retry safely',async()=>{
    let release
    const barrier=new Promise(resolve=>{release=resolve})
    const abort=new AbortController()
    const before=calls
    onVerified=()=>barrier
    const actor=actors.owner
    const request=fetch(f.base+path('client-timeout'),{
      method:'POST',signal:abort.signal,
      headers:{origin:'http://127.0.0.1:4173',cookie:actor.cookie,'content-type':'application/json',
        'x-csrf-token':actor.csrfToken,'idempotency-key':randomUUID()},
      body:JSON.stringify({name:'client-timeout',outputId:slot('client-timeout').output_id})
    })
    const clientOutcome=request.then(()=>null,error=>error)
    try{
      await until(()=>calls===before+1,'verification started')
      abort.abort(new DOMException('Client deadline expired','TimeoutError'))
      assert.equal((await clientOutcome)?.name,'TimeoutError')
    }finally{release();onVerified=async()=>{}}
    const retried=good(await promote('client-timeout'),'client-timeout')
    assert.equal(good(await promote('client-timeout'),'client-timeout'),retried)
    const result=await pool.query("SELECT count(*)::int n FROM command_receipts WHERE project_id=$1 AND service='C02-04B-Promotion' AND idempotency_key=$2",[projectId,slot('client-timeout').output_id])
    assert.equal(result.rows[0].n,1)
  })

})
