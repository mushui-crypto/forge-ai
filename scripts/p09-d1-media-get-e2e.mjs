import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash,randomUUID} from 'node:crypto'
import {createServer,request} from 'node:http'
import {S3Client,PutObjectCommand,DeleteBucketCommand} from '@aws-sdk/client-s3'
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

const endpoint='http://127.0.0.1:9000'
const credentials={accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

test('B1 D1 media GET through real HTTP, PostgreSQL and RustFS',{timeout:60000},async t=>{
  await assertMediaIsolation()
  const pending=[]
  let gate=false,gets=0
  const proxy=createServer((req,res)=>{
    assert.equal(req.method,'GET')
    gets++
    const upstream=request(endpoint+req.url,{headers:req.headers},response=>{
      const forward=()=>{res.writeHead(response.statusCode,response.headers);response.pipe(res)}
      if(gate)pending.push(forward)
      else forward()
    })
    upstream.on('error',()=>{res.writeHead(502);res.end()})
    req.pipe(upstream)
  })
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  t.after(()=>{proxy.closeAllConnections();return new Promise(resolve=>proxy.close(resolve))})
  const bucket='forge-d1-get-'+randomUUID()
  const f=await executionFixture({localStorage:true,storageBucket:bucket,storageEndpoint:'http://127.0.0.1:'+proxy.address().port})
  t.after(()=>f.close())
  const {pool,projectId,actors,root,call}=f
  const storage=new S3StorageAdapter({endpoint,region:'us-east-1',bucket,...credentials,forcePathStyle:true,allowedOrigins:[f.base]})
  const s3=new S3Client({endpoint,region:'us-east-1',credentials,forcePathStyle:true})
  const keys=[]
  let bucketReady=false
  t.after(async()=>{try{for(const key of keys)await storage.delete(key);if(bucketReady)await s3.send(new DeleteBucketCommand({Bucket:bucket}))}finally{storage.close();s3.destroy()}})

  const port={id:'image',name:'image',direction:'output',dataType:'material.image@1',required:true}
  const manifest={...f.manifest,typeId:'test.d1.get@1',inputs:[],outputs:[port]}
  const registry=createNodeRegistry([manifest]).value
  const definition={id:randomUUID(),projectId,revision:1,name:'D1 GET fixture',schemaVersion:2,
    createdAt:new Date().toISOString(),nodes:[{id:'image',type:manifest.typeId,parameters:{label:'Image'},
      nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:[],outputs:[port]}],edges:[]}
  await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
  const identity=new IdentityService(pool,config)
  const token=decodeURIComponent(actors.owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1])
  const session=await identity.authenticate(token)
  const api=new WorkflowExecutionApi(pool,identity,{registry})
  const created=await api.create(projectId,actors.owner.user.id,session,randomUUID(),
    {definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
  const bytes=await sharp({create:{width:2,height:3,channels:3,background:'red'}}).png().toBuffer()
  Object.assign(process.env,{FORGE_OUTPUT_RUN_MEDIA_BYTES:String(500*1024*1024),
    FORGE_OUTPUT_PROJECT_MEDIA_BYTES:String(5*1024**3),FORGE_OUTPUT_PROJECT_STAGING_BYTES:String(500*1024*1024)})
  const scheduler=new WorkflowScheduler(pool)
  await storage.ensureBucket()
  bucketReady=true
  const worker='b1-d1-get-fixture'
  const job=await scheduler.queue.claim(worker,projectId)
  const node=(await scheduler.state.read(job)).execution.nodeRuns[0]
  const binding=(await scheduler.queue.getSnapshot(projectId,job.execution_id)).snapshot.executionPlan.bindings[0]
  await scheduler.state.begin(job,worker,node.id,binding,{})
  const outputs=await stageMedia(pool,storage,job,worker,node.id,{image:null},
    [{portId:'image',itemIndex:0,bytes,mediaType:'image/png'}])
  await scheduler.state.commit(job,worker,node.id,outputs,null)
  await scheduler.state.finalize(job,worker,'succeeded')
  const executionId=created.result.execution.id
  const {rows:[slot]}=await pool.query('SELECT s.*,m.storage_key FROM workflow_output_slots s JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id WHERE s.execution_id=$1',[executionId])
  assert.ok(slot,JSON.stringify((await scheduler.state.read(created.result.job)).attempts))
  keys.push(slot.storage_key)
  assert.equal(slot.sha256,sha(bytes))
  assert.equal(Number(slot.byte_length),bytes.length)
  const path=root+'/workflows/executions/'+executionId+'/outputs/'+slot.output_id+'/content'
  const good=result=>{
    assert.equal(result.status,200,JSON.stringify(result.error))
    assert.equal(result.headers.get('cache-control'),'no-store')
    assert.deepEqual(Buffer.from(result.data.content,'base64'),bytes)
  }
  const refused=result=>{
    assert.ok([401,403,404].includes(result.status),JSON.stringify(result))
    assert.equal(result.data,null)
    assert.equal(result.headers.get('cache-control'),'no-store')
  }
  const setMembership=status=>pool.query('UPDATE project_memberships SET status=$3 WHERE project_id=$1 AND user_id=$2',[projectId,actors.editor.user.id,status])

  await t.test('authorized GET, viewer denial and cross-project scope',async()=>{
    good(await call(actors.owner,path))
    const other=await call(actors.owner,'/api/v1/projects','POST',{name:'Other media scope'})
    assert.equal(other.status,201)
    const before=gets
    refused(await call(actors.viewer,path))
    refused(await call(actors.owner,path.replace(projectId,other.data.project.id)))
    assert.equal(gets,before)
  })

  await t.test('two authorized GETs complete after revoke; overlapping new GET and retry are denied',async()=>{
    gate=true
    const before=gets
    const first=call(actors.editor,path),second=call(actors.editor,path)
    const authorized=Promise.allSettled([first,second])
    try{
      await until(()=>pending.length===2,'two real RustFS responses held before media reaches the API')
      await setMembership('removed')
      refused(await call(actors.editor,path))
      assert.equal(gets,before+2,'revoked requests cannot use an old authorization decision or read the object')
    }finally{
      gate=false
      for(const release of pending.splice(0))release()
      await authorized
    }
    good(await first)
    good(await second)
    refused(await call(actors.editor,path))
    assert.equal(gets,before+2)
    t.diagnostic('Two real S3 responses gated; revocation committed before release; new and retried GETs made zero S3 requests.')
  })

  await t.test('earlier revocation update wins even if the GET arrives before commit',async()=>{
    await setMembership('active')
    const lock=await pool.connect()
    const before=gets
    let result
    try{
      await lock.query('BEGIN')
      await lock.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])
      result=call(actors.editor,path)
      result.catch(()=>{})
      await until(async()=>Number((await pool.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT role FROM project_memberships%FOR SHARE'")).rows[0].n)>0,'GET authorization blocked by revocation row lock')
      await lock.query('COMMIT')
      refused(await result)
      assert.equal(gets,before)
    }finally{await lock.query('ROLLBACK');lock.release();await Promise.allSettled(result?[result]:[])}
  })

  await t.test('same-length SHA mismatch, length mismatch and missing committed object fail closed',async()=>{
    const state=async()=> (await pool.query(`SELECT
      (SELECT count(*) FROM material_metadata WHERE project_id=$1) AS materials,
      (SELECT count(*) FROM asset_versions WHERE project_id=$1) AS versions,
      (SELECT count(*) FROM command_receipts WHERE project_id=$1) AS receipts`,[projectId])).rows[0]
    const before=await state()
    const overwrite=body=>s3.send(new PutObjectCommand({Bucket:bucket,Key:slot.storage_key,
      Body:body,ContentType:'image/png',Metadata:{sha256:sha(body)}}))
    const unavailable=async()=>{
      const result=await call(actors.owner,path+'?sha256='+sha(bytes))
      assert.equal(result.status,409)
      assert.equal(result.error.code,'OUTPUT_UNAVAILABLE')
      assert.equal(result.data,null)
    }
    const different=Buffer.from(bytes)
    different[different.length-1]^=1
    await overwrite(different)
    assert.deepEqual(Buffer.from(await storage.readObject(slot.storage_key,1024)),different)
    assert.equal(different.length,Number(slot.byte_length))
    assert.notEqual(sha(different),slot.sha256)
    await unavailable()
    const longer=Buffer.concat([bytes,Buffer.from([0])])
    await overwrite(longer)
    assert.deepEqual(Buffer.from(await storage.readObject(slot.storage_key,1024)),longer)
    assert.notEqual(longer.length,Number(slot.byte_length))
    await unavailable()
    await storage.delete(slot.storage_key)
    await unavailable()
    assert.deepEqual(await state(),before)
    t.diagnostic(`Trusted slot bytes=${slot.byte_length}, sha256=${slot.sha256}; replacement bytes=${different.length}, sha256=${sha(different)}; longer bytes=${longer.length}; all HTTP 409 without media or new Material, AssetVersion or receipt.`)
  })
})
