import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash, randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {execFileSync} from 'node:child_process'
import {readFileSync, writeFileSync, existsSync} from 'node:fs'
import {S3Client, DeleteBucketCommand, ListObjectsV2Command} from '@aws-sdk/client-s3'
import sharp from 'sharp'
import {executionFixture, until} from '../../lib/p09-c02-03-fixture.mjs'
import {config} from '../../lib/p09-b05-r1-fixture.mjs'
import {IdentityService} from '../../../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../../../server/src/modules/workflow-runtime/api.ts'
import {WorkflowScheduler} from '../../../server/src/modules/workflow-runtime/scheduler.ts'
import {stageMedia} from '../../../server/src/modules/workflow-runtime/output-staging.ts'
import {S3StorageAdapter} from '../../../server/src/modules/storage/provider.ts'
import {monotonicMs, observeWindow} from '../window/observe.mjs'
import {testL2} from './l2.mjs'
import {testAdmin} from './admin.mjs'
import {runRecovery} from '../window/recovery.mjs'
import {createNodeRegistry} from '../../../src/infrastructure/repository/workflow-node-registry.ts'

const unit='forge-media-decoder.service'
const socket='/run/forge-media-promotion/promotion.sock'
const task='/var/lib/forge-media-qualification/current'
const modeFile='/opt/forge-media-worker/qualification/test-mode'
const leaf='/sys/fs/cgroup/forgemedia.slice/'+unit
const base='/sys/fs/cgroup/forgemedia.slice'
const run=(command,...args)=>execFileSync(command,args,{encoding:'utf8',timeout:5000}).trim()
const log=(event,data)=>console.log(JSON.stringify({event,at:new Date().toISOString(),...data}))
const read=path=>readFileSync(path,'utf8').trim()
const brokerEvents=()=>run('journalctl','-b','--no-pager','-u','forge-media-broker','-o','cat','-n','160')
  .split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
const countOom=path=>Number(read(path).match(/^oom_kill (\d+)$/m)[1])
const formalMode=process.env.FORGE_FORMAL_MODE??'formal'
const ids=['normal','oom-before','oom-during','oom-repeat-1','oom-repeat-2','oom-repeat-3','crash','timeout','concurrent-a','concurrent-b','monitor-uncertain']

if(['admin','l2'].includes(formalMode))ids.push('admin-recovered','admin-blocked')
if(formalMode==='l2')ids.push('l2-emergency','l2-rollback','l2-card-normal','l2-card-stop','l2-card-config','l2-card-inflight')
if(formalMode.startsWith('recovery'))ids.push(...(formalMode==='recovery'?
  ['recovery-new','cancel','monitor-block-next']:formalMode==='recovery-limit'?
  ['limit-1','limit-2','limit-3','limit-4','limit-5','limit-6','limit-block-next']:['disconnect']))

test('HTTP Image Promotion through formal ingress and broker', {timeout:180000}, async t=>{
  assert.equal(read('/proc/1/comm'),'systemd')
  const uid=Number(run('id','-u','forge-b1-api'))
  const gid=Number(run('id','-g','forge-b1-api'))
  const quotas={FORGE_OUTPUT_RUN_MEDIA_BYTES:String(500*1024*1024),
    FORGE_OUTPUT_PROJECT_MEDIA_BYTES:String(5*1024**3),FORGE_OUTPUT_PROJECT_STAGING_BYTES:String(500*1024*1024)}
  Object.assign(process.env,quotas)
  const bucket='forge-b1-'+randomUUID()
  const credentials={accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}
  const endpoint='http://127.0.0.1:9000'
  const f=await executionFixture({localStorage:true,storageBucket:bucket,promotionSocket:socket,
    outputQuota:quotas,apiIdentity:{uid,gid}})
  t.after(()=>f.close())
  const storage=new S3StorageAdapter({endpoint,region:'us-east-1',bucket,...credentials,forcePathStyle:true,allowedOrigins:[f.base]})
  const s3=new S3Client({endpoint,region:'us-east-1',credentials,forcePathStyle:true})
  await storage.ensureBucket()
  t.after(async()=>{
    try{
      for(const {Key} of (await s3.send(new ListObjectsV2Command({Bucket:bucket}))).Contents??[])await storage.delete(Key)
      await s3.send(new DeleteBucketCommand({Bucket:bucket}))
    }finally{storage.close();s3.destroy()}
  })
  const {pool,projectId,actors}=f
  const owner=actors.owner
  const ports=ids.map(id=>({id,name:id,direction:'output',dataType:'material.image@1',required:true}))
  const manifest={...f.manifest,typeId:'test.b1.media@1',inputs:[],outputs:ports}
  const registry=createNodeRegistry([manifest]).value
  const definition={id:randomUUID(),projectId,revision:1,name:'B1 synthetic media',schemaVersion:2,
    createdAt:new Date().toISOString(),nodes:[{id:'image',type:manifest.typeId,parameters:{label:'image'},
      nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:[],outputs:ports}],edges:[]}
  await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
  const identity=new IdentityService(pool,config)
  const token=decodeURIComponent(owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1])
  const api=new WorkflowExecutionApi(pool,identity,{registry})
  const created=await api.create(projectId,owner.user.id,await identity.authenticate(token),randomUUID(),
    {definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
  const executionId=created.result.execution.id
  const scheduler=new WorkflowScheduler(pool)
  const worker='forge-b1-attachment'
  const job=await scheduler.queue.claim(worker,projectId)
  const node=(await scheduler.state.read(job)).execution.nodeRuns[0]
  const binding=(await scheduler.queue.getSnapshot(projectId,job.execution_id)).snapshot.executionPlan.bindings[0]
  await scheduler.state.begin(job,worker,node.id,binding,{})
  const png=await sharp({create:{width:32,height:32,channels:3,background:'blue'}}).png().toBuffer()
  const outputs=await stageMedia(pool,storage,job,worker,node.id,Object.fromEntries(ids.map(id=>[id,null])),
    ids.map(portId=>({portId,itemIndex:0,bytes:png,mediaType:'image/png'})))
  await scheduler.state.commit(job,worker,node.id,outputs,null)
  await scheduler.state.finalize(job,worker,'succeeded')
  const {rows:slots}=await pool.query('SELECT port_id, output_id FROM workflow_output_slots WHERE execution_id=$1',[executionId])
  assert.equal(slots.length,ids.length)
  const apiProcess=f.children[0]
  const apiGroup=read('/proc/'+apiProcess.pid+'/cgroup')
  const apiStatus=read('/proc/'+apiProcess.pid+'/status')
  assert.doesNotMatch(apiGroup,/forgemedia\.slice/)
  assert.equal(Number(apiStatus.match(/^Uid:\s+(\d+)/m)[1]),uid)
  const rootOom=countOom('/sys/fs/cgroup/memory.events.local')
  const parentOom=countOom(base+'/memory.events.local')
  const workerUnits=['forge-media-promotion.service','forge-media-broker.service',unit]
  const properties=['Id','User','Group','MemoryMax','MemorySwapMax','TasksMax','OOMPolicy','PrivateNetwork',
    'ProtectSystem','ProtectControlGroups','RestrictAddressFamilies','StartLimitIntervalUSec','StartLimitBurst']
  const hashes=Object.fromEntries(['runtime.py','decoder.mjs','image-decode.mjs','injection.mjs'].map(name=>
    [name,createHash('sha256').update(readFileSync('/opt/forge-media-worker/qualification/'+name)).digest('hex')]))
  log('preflight',{units:workerUnits.map(name=>run('systemctl','show',...properties.flatMap(key=>['-p',key]),name)),
    hashes,uid,gid,apiPid:apiProcess.pid,apiGroup,bootId:read('/proc/sys/kernel/random/boot_id'),
    socketMode:run('stat','-c','%U:%G:%a',socket),status:await health(f.base),rootOom,parentOom})
  async function health(url){
    const checked=await fetch(url+'/api/v1/health',{signal:AbortSignal.timeout(1000)})
    await checked.arrayBuffer()
    assert.equal(checked.status,200)
    return checked.status
  }
  const writes=async()=> (await pool.query(`SELECT
    (SELECT count(*) FROM asset_versions WHERE project_id=$1)::int AS versions,
    (SELECT count(*) FROM command_receipts WHERE project_id=$1 AND service='C02-04B-Promotion')::int AS receipts`,[projectId])).rows[0]
  async function phase(id, mode, expected, expectedStatus, intervene, options={}){
    const activeApi=f.children.findLast(child=>child.exitCode===null&&child.signalCode===null&&
      child.messages.some(message=>message.event==='ready'&&message.mode==='api'))
    assert.ok(activeApi)
    const beforeWrites=await writes()
    const outputId=slots.find(slot=>slot.port_id===id).output_id
    const before=countOom(base+'/memory.events')
    writeFileSync(modeFile,mode,{mode:0o644})
    const started=new Date().toISOString()
    const key=options.key??randomUUID()
    const previousDispatches=brokerEvents().filter(e=>e.event==='promotion_dispatch').length
    const post=f.call(owner,f.root+'/workflows/executions/'+executionId+'/outputs/'+outputId+'/promote','POST',
      {name:id,outputId},key,AbortSignal.timeout(35000))
    post.catch(()=>{})
    let injection=null
    if(intervene){
      await until(()=>existsSync(leaf+'/memory.events') && existsSync(task+'/result.jsonl') &&
        read(task+'/result.jsonl').includes('"event":"decoder"'),
        'formal decoder child started')
      injection={at:new Date().toISOString(),invocation:run('systemctl','show','-P','InvocationID',unit),
        pids:read(leaf+'/cgroup.procs'),events:read(leaf+'/memory.events')}
      intervene()
    }
    const response=await post
    const responseReceivedMs=monotonicMs()
    const requestId=response.headers.get('x-request-id')
    await until(()=>activeApi.logs.includes(requestId),'API journal request')
    const records=activeApi.logs.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
      .filter(line=>line.requestId===requestId && line.event?.startsWith('media.promotion.worker.'))
    const [dispatch]=records
    assert.equal(dispatch.event,'media.promotion.worker.dispatch')
    const taskId=dispatch.taskId
    const result=await until(()=>brokerEvents().find(e=>e.event==='promotion_result'&&e.taskId===taskId),'formal broker receipt')
    const after=countOom(base+'/memory.events')
    const afterWrites=await writes()
    log('case',{id,mode,started,requestId,taskId,key,outputId,invocation:result.invocationId,apiPid:activeApi.pid,
      status:response.status,error:response.error?.code,records,result,before,after,beforeWrites,afterWrites,injection,
      latch:existsSync(task+'/isolation-latched'),leafPresent:existsSync(leaf)})
    assert.equal(result.classification,expected)
    assert.equal(response.status,expectedStatus)
    assert.deepEqual(afterWrites,{versions:beforeWrites.versions+Number(expectedStatus===201),
      receipts:beforeWrites.receipts+Number(expectedStatus===201)})
    if(expectedStatus===503)assert.equal(response.error.code,
      expected==='Timeout'?'MEDIA_WORKER_TIMEOUT':options.noInvocation?'MEDIA_WORKER_QUARANTINED':'MEDIA_WORKER_UNAVAILABLE')
    assert.equal(brokerEvents().filter(e=>e.event==='promotion_dispatch').length,previousDispatches+1)
    assert.equal(brokerEvents().filter(e=>e.event==='promotion_dispatch'&&e.taskId===taskId).length,1)
    assert.equal(after>before,expected==='OOMKilled')
    assert.equal(countOom(base+'/memory.events.local'),parentOom)
    assert.equal(countOom('/sys/fs/cgroup/memory.events.local'),rootOom)
    assert.equal(activeApi.exitCode,null)
    await health(f.base)
    if(options.noInvocation){
      assert.equal(result.invocationId,null)
      assert.equal(result.latch,true)
    }else{
      assert.match(result.invocationId,/^[a-f0-9]{32}$/)
      assert.ok(Number(result.decoderUnitPid)>0)
      if(expected!=='Unknown')assert.equal(result.latch,false)
    }
    const requestEvent=activeApi.logs.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
      .find(row=>row.requestId===requestId&&row.event==='media.promotion.request')
    return {...result,key,response,requestId,responseReceivedMs,requestEnteredMs:Number(requestEvent?.enteredMonotonicNs)/1e6}
  }
  const completed=new Set()
  async function scenario(id,mode,expected,status,intervene){
    await t.test(id,async()=>{
      const result=await phase(id,mode,expected,status,intervene)
      if(id==='monitor-uncertain'){
        assert.equal(result.reason,'monitor_unavailable')
        assert.equal(result.latch,true)
      }else{
        assert.equal(result.cleanup,'confirmed')
        assert.equal(result.latch,false)
      }
      completed.add(id)
    })
    assert.ok(completed.has(id),'Stop on failed formal scenario')
    // Keep the inherited manager start limit (5 starts in 10s) active.
    if(id!=='monitor-uncertain')await delay(2500)
  }
  if(['admin','l2'].includes(formalMode)){
    const context={t,f,phase,log,task,leaf,run,read,brokerEvents,slots,executionId,pool,projectId,storage,s3,bucket,health,socket,modeFile,unit,origin:'http://127.0.0.1:4173'}
    await testAdmin(context)
    if(formalMode==='l2')await testL2(context)
    return
  }
  if(formalMode.startsWith('recovery')){
    await runRecovery({t,formalMode,f,storage,s3,bucket,slots,executionId,phase,health,unit,task,leaf,modeFile,base,run,read,
      brokerEvents,log,apiProcess,rootOom,parentOom,countOom})
    return
  }
  if(formalMode==='window'){
    await t.test('independent probe brackets one formal decoder OOM',async()=>{
      const fixed=await phase('normal','normal','Succeeded',201)
      const {asset,version}=fixed.response.data
      assert.ok(asset.id&&version.id)
      const db=new URL(process.env.DATABASE_URL_TEST)
      db.pathname='/'+f.database
      const verified=await observeWindow({
        interval:Number(process.env.FORGE_PROBE_INTERVAL_MS??50), timeout:500,
        base:f.base,origin:'http://127.0.0.1:4173',cookie:owner.cookie,apiPid:apiProcess.pid,
        databaseUrl:db.toString(), outputPath:f.root+'/workflows/executions/'+executionId+'/outputs',
        versionPath:f.root+'/assets/'+asset.id+'/versions/'+version.id
      },async()=>{
        const worker=await phase('oom-before','before','OOMKilled',503)
        return {worker,bootId:read('/proc/sys/kernel/random/boot_id'),requestId:worker.requestId,
          requestEnteredMs:worker.requestEnteredMs,responseReceivedMs:worker.responseReceivedMs}
      },row=>console.log(JSON.stringify(row)))
      assert.ok(verified,'Not Verified: insufficient independent samples or kernel timeline; stop before the full matrix')
    })
    return
  }
  await scenario('normal','normal','Succeeded',201)
  await scenario('oom-before','before','OOMKilled',503)
  for(const id of ['oom-during','oom-repeat-1','oom-repeat-2','oom-repeat-3'])await scenario(id,'during','OOMKilled',503)
  await scenario('crash','hold','ProcessCrash',503,()=>run('systemctl','kill','--kill-who=main','-s','SIGKILL',unit))
  await scenario('timeout','hold','Timeout',503)
  let linkedConcurrent=false
  await t.test('concurrent requests keep separate dispatch and unit identities',async()=>{
    writeFileSync(modeFile,'normal')
    const before=await writes()
    const response=await Promise.all(['concurrent-a','concurrent-b'].map(name=>{
      const outputId=slots.find(slot=>slot.port_id===name).output_id
      return f.call(owner,f.root+'/workflows/executions/'+executionId+'/outputs/'+outputId+'/promote',
        'POST',{name,outputId})
    }))
    const requestIds=response.map(row=>row.headers.get('x-request-id'))
    assert.equal(new Set(requestIds).size,2)
    assert.deepEqual(response.map(row=>row.status),[201,201])
    const records=apiProcess.logs.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
      .filter(line=>requestIds.includes(line.requestId)&&line.event==='media.promotion.worker.dispatch')
    assert.equal(records.length,2)
    assert.equal(new Set(records.map(row=>row.taskId)).size,2)
    const results=brokerEvents().filter(row=>row.event==='promotion_result'&&records.some(record=>record.taskId===row.taskId))
    assert.deepEqual(results.map(row=>row.classification),['Succeeded','Succeeded'])
    assert.equal(new Set(results.map(row=>row.invocationId)).size,2)
    assert.deepEqual(await writes(),{versions:before.versions+2,receipts:before.receipts+2})
    log('concurrent',{statuses:response.map(row=>row.status),records,results})
    linkedConcurrent=true
  })
  assert.ok(linkedConcurrent,'Stop on failed correlation control')
  await scenario('monitor-uncertain','hold','Unknown',503,()=>writeFileSync(task+'/monitor-read-unavailable',''))
  assert.equal((await pool.query("SELECT count(*)::int AS calls FROM agent_invocations WHERE project_id=$1 AND kind='model'",[projectId])).rows[0].calls,0)
})
