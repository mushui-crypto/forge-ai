import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync, writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../../lib/p09-c02-03-fixture.mjs'
import {collectProbe, observeWindow} from './observe.mjs'
import {snapshot} from './snapshot.mjs'

export async function runRecovery(ctx){
  const {t,formalMode,f,storage,s3,bucket,slots,executionId,phase,health,unit,task,leaf,modeFile,base,run,read,
    brokerEvents,log,apiProcess,rootOom,parentOom,countOom}=ctx
  const {pool,projectId,actors}=f
  const owner=actors.owner
  const origin='http://127.0.0.1:4173'
  const outputRoot=f.root+'/workflows/executions/'+executionId+'/outputs'
  const slot=id=>slots.find(row=>row.port_id===id).output_id
  const path=id=>outputRoot+'/'+slot(id)+'/promote'
  const versionPath=({asset,version})=>f.root+'/assets/'+asset.id+'/versions/'+version.id
  const seed=(await phase('normal','normal','Succeeded',201)).response.data
  const db=new URL(process.env.DATABASE_URL_TEST)
  db.pathname='/'+f.database
  const probe={interval:Number(process.env.FORGE_PROBE_INTERVAL_MS??50),timeout:500,base:f.base,origin,cookie:owner.cookie,
    apiPid:apiProcess.pid,databaseUrl:db.toString(),outputPath:outputRoot,versionPath:versionPath(seed)}
  const emit=row=>log(row.event,row)
  const bootId=read('/proc/sys/kernel/random/boot_id')
  const snap=()=>snapshot({pool,projectId,storage,s3,bucket})
  const baseline=await snap()
  const report=(id,x)=>log('data.snapshot',{id,tables:x.digests,objects:x.objects})
  assert.equal(baseline.rows.agent_invocations.filter(row=>row.kind==='model').length,0)
  report('baseline',baseline)
  const same=async(id,before)=>{
    const after=await snap()
    report(id,after)
    assert.deepEqual(after,before,id)
  }
  const bounded=async(id,fn)=>{
    const result=await collectProbe({...probe,base:f.base,apiPid:f.children.at(-1).pid,interval:50,duration:45000},fn,row=>emit({scenario:id,...row}))
    log('matrix.probes',{id,channels:result.stats})
    for(const channel of Object.values(result.stats)){
      assert.ok(channel.samples>0)
      assert.equal(channel.failed,0)
    }
    assert.equal(result.evidence.find(row=>row.event==='probe.start').bootId,bootId)
    assert.equal(countOom(base+'/memory.events.local'),parentOom)
    assert.equal(countOom('/sys/fs/cgroup/memory.events.local'),rootOom)
    return result.fault
  }
  const pidsGone=worker=>{
    assert.equal(worker.cleanup,'confirmed')
    assert.equal(existsSync(leaf),false)
    for(const pid of [worker.decoderUnitPid,worker.decoderPid].filter(Boolean)){
      assert.equal(existsSync('/proc/'+pid),false)
    }
  }
  const dispatches=()=>brokerEvents().filter(row=>row.event==='promotion_dispatch').length
  const assertRejected=async(id)=>{
    const before=dispatches()
    const worker=await phase(id,'normal','WorkerUnavailable',503,undefined,{noInvocation:true})
    assert.equal(worker.reason,'isolation_quarantined')
    assert.equal(dispatches(),before+1)
    assert.equal(brokerEvents().some(row=>row.event==='promotion_decoder_started'&&row.taskId===worker.taskId),false)
  }
  const step=async(name,fn)=>{
    let verified=false
    await t.test(name,async()=>{await fn();verified=true})
    assert.ok(verified,'Stop on failed recovery scenario')
  }
  const pause=()=>delay(2500)

  if(formalMode==='recovery-limit'){
    await step('unchanged systemd start limit retains latch and blocks another decoder',async()=>{
      await bounded('limit',async()=>{
        // Successful inactive units can be garbage-collected, resetting the
        // rate counter. Keep the failed unit loaded with five ordinary crashes.
        for(let i=1;i<=5;i++){
          const crash=await phase('limit-'+i,'hold','ProcessCrash',503,
            ()=>run('systemctl','kill','--kill-who=main','-s','SIGKILL',unit))
          pidsGone(crash)
        }
        const refused=await phase('limit-6','normal','CleanupFailed',503,undefined,{noInvocation:true})
        assert.equal(refused.cleanup,'unconfirmed')
        assert.ok(run('journalctl','-b','--no-pager','-u',unit,'-o','cat').includes('Start request repeated too quickly'))
        await same('limit refusal',baseline)
        await delay(10500)
        await assertRejected('limit-block-next')
        await same('limit latch rejection after expiry',baseline)
      })
    })
    return
  }

  async function interruptedConnection(kind){
    const requestId=randomUUID()
    const key=randomUUID()
    const abort=new AbortController()
    const before=dispatches()
    const counter=countOom(base+'/memory.events')
    const controller=kind==='cancel'?abort.signal:AbortSignal.timeout(35000)
    writeFileSync(modeFile,'hold')
    const response=fetch(f.base+path(kind),{method:'POST',signal:controller,
      headers:{origin,cookie:owner.cookie,'x-csrf-token':owner.csrfToken,'content-type':'application/json',
        'idempotency-key':key,'x-request-id':requestId},body:JSON.stringify({name:kind,outputId:slot(kind)})})
      .then(async value=>({status:value.status,error:(await value.json()).error?.code}),
        error=>({status:null,error:error.name}))
    const started=await until(()=>{
      const dispatch=apiProcess.logs.split('\n').filter(line=>line.startsWith('{')).map(JSON.parse)
        .find(row=>row.requestId===requestId&&row.event==='media.promotion.worker.dispatch')
      const recorded=dispatch&&brokerEvents().find(row=>row.taskId===dispatch.taskId&&row.event==='promotion_decoder_started')
      return recorded&&existsSync(leaf+'/cgroup.procs')&&existsSync(task+'/result.jsonl')&&
        read(task+'/result.jsonl').includes('"event":"decoder"')&&recorded
    },'formal decoder running')
    const pids=read(leaf+'/cgroup.procs').split(/\s+/)
    const injectedAt=new Date().toISOString()
    if(kind==='cancel')abort.abort()
    else run('systemctl','kill','--kill-who=main','-s','SIGKILL','forge-media-broker.service')
    const client=await response
    const result=kind==='cancel'?await until(()=>brokerEvents()
      .find(row=>row.taskId===started.taskId&&row.event==='promotion_result'),'cancel terminal',35000):null
    await until(()=>!existsSync(leaf),'interrupted decoder exit',35000)
    const unitState=run('systemctl','show',unit,'-p','Result','-p','MainPID','-p','InvocationID')
    const latch=existsSync(task+'/isolation-latched')
    const serverResult=apiProcess.logs.split('\n').filter(line=>line.startsWith('{')).map(JSON.parse)
      .filter(row=>row.requestId===requestId&&['http.request','media.promotion.worker.failure'].includes(row.event))
    log('connection.case',{kind,requestId,key,started,pids,injectedAt,client,result,unitState,latch,serverResult,
      oomBefore:counter,oomAfter:countOom(base+'/memory.events')})
    for(const pid of pids)assert.equal(existsSync('/proc/'+pid),false)
    assert.equal(countOom(base+'/memory.events'),counter)
    assert.equal(dispatches(),before+1)
    if(kind==='cancel'){
      assert.deepEqual(client,{status:null,error:'AbortError'})
      // The current HTTP close does not propagate into the media adapter.
      assert.equal(result.classification,'Timeout')
      assert.equal(latch,false)
    }else{
      assert.equal(client.status,503)
      assert.equal(client.error,'MEDIA_WORKER_UNAVAILABLE')
      assert.equal(latch,true)
    }
    await health(f.base)
  }

  if(formalMode==='recovery-disconnect'){
    await step('broker disconnect leaves its active task quarantined',async()=>{
      await bounded('disconnect',()=>interruptedConnection('disconnect'))
      await same('disconnect',baseline)
    })
    return
  }

  await pause()
  let failed
  for(const [id,mode] of [['oom-before','before'],['oom-during','during'],
    ['oom-repeat-1','before'],['oom-repeat-2','before'],['oom-repeat-3','before']]){
    await step(id,async()=>{
      await observeWindow(probe,async()=>{
        const worker=await phase(id,mode,'OOMKilled',503)
        pidsGone(worker)
        if(id==='oom-before')failed=worker
        return {worker,bootId,requestId:worker.requestId,requestEnteredMs:worker.requestEnteredMs,
          responseReceivedMs:worker.responseReceivedMs}
      },row=>emit({scenario:id,...row}))
      await same(id,baseline)
    })
    await pause()
  }
  await step('ordinary crash no OOM or partial commit',async()=>{
    const crash=await bounded('crash',()=>phase('crash','hold','ProcessCrash',503,
      ()=>run('systemctl','kill','--kill-who=main','-s','SIGKILL',unit)))
    pidsGone(crash)
    await same('crash',baseline)
  })
  await pause()
  await step('original broker deadline',async()=>{
    const timeout=await bounded('timeout',()=>phase('timeout','hold','Timeout',503))
    pidsGone(timeout)
    assert.equal(timeout.reason,'timeout')
    await same('timeout',baseline)
  })
  await pause()
  await step('HTTP client abort followed by existing deadline',async()=>{
    await bounded('cancel',()=>interruptedConnection('cancel'))
    await same('cancel',baseline)
  })
  await pause()

  await step('new Output, original command and durable replay after restart',async()=>{
    const retry=await bounded('original-retry',()=>phase('oom-before','normal','Succeeded',201,undefined,{key:failed.key}))
    const fresh=await bounded('fresh',()=>phase('recovery-new','normal','Succeeded',201))
    for(const promoted of [retry,fresh]){
      const readback=await f.call(owner,versionPath(promoted.response.data))
      assert.equal(readback.status,200)
      assert.equal(readback.data.version.id,promoted.response.data.version.id)
      assert.equal(readback.data.version.material.id,promoted.response.data.version.material.id)
      const material=baseline.rows.material_metadata.find(row=>row.material_id===readback.data.version.material.id)
      assert.ok(material)
      assert.equal(baseline.objects.find(object=>object.key===material.storage_key).sha256,material.sha256)
    }
    const after=await snap()
    report('after two recoveries',after)
    assert.deepEqual(after.objects,baseline.objects)
    const additions=new Set(['assets','asset_versions','asset_specifications','asset_version_materials',
      'material_references','command_receipts'])
    for(const [table,rows] of Object.entries(baseline.rows)){
      assert.equal(after.rows[table].length,rows.length+(additions.has(table)?2:0),table)
      assert.deepEqual(after.rows[table].filter(row=>rows.some(old=>JSON.stringify(old)===JSON.stringify(row))),rows,table)
    }
    await assert.rejects(pool.query('UPDATE asset_versions SET payload=payload WHERE id=$1',[seed.version.id]))
    const other=await f.call(owner,'/api/v1/projects','POST',{name:'isolated cross project'})
    assert.equal(other.status,201)
    const wrong=path('oom-before').replace(projectId,other.data.project.id)
    assert.equal((await f.call(owner,wrong,'POST',{name:'oom-before',outputId:slot('oom-before')},retry.key)).status,404)
    const before=dispatches()
    await f.stop(apiProcess)
    await f.launch('api')
    for(const [id,receipt] of [['oom-before',retry],['recovery-new',fresh]]){
      const replay=await f.call(owner,path(id),'POST',{name:id,outputId:slot(id)},receipt.key)
      assert.equal(replay.status,201)
      assert.equal(replay.data.version.id,receipt.response.data.version.id)
    }
    assert.equal(dispatches(),before)
    await same('replays after restart',after)
    log('recovery.replay',{originalHttpKey:retry.key,newHttpKey:fresh.key,
      originalVersion:retry.response.data.version.id,newVersion:fresh.response.data.version.id,
      dispatchesBefore:before,dispatchesAfter:dispatches(),crossProjectStatus:404})
  })
  // Quarantine is terminal for this fixture. No state file is removed.
  const beforeMonitor=await snap()
  await step('monitor failure retains latch and rejects next invocation',async()=>{
    await bounded('monitor-uncertain',async()=>{
      const worker=await phase('monitor-uncertain','hold','Unknown',503,
        ()=>writeFileSync(task+'/monitor-read-unavailable',''))
      pidsGone(worker)
      assert.equal(worker.latch,true)
      assert.equal(worker.reason,'monitor_unavailable')
      await assertRejected('monitor-block-next')
    })
    await same('monitor quarantine',beforeMonitor)
  })
}
