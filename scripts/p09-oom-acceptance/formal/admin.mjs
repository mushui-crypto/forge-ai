import assert from 'node:assert/strict'
import {execFile,spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync,unlinkSync,writeFileSync} from 'node:fs'
import {until} from '../../lib/p09-c02-03-fixture.mjs'
import {fingerprint,snapshot} from '../window/snapshot.mjs'

const operator='/opt/forge-media-worker/qualification/admin_recovery.py'
function cli(...args){
  return new Promise((resolve,reject)=>execFile('python3',[operator,...args],(error,stdout)=>{
    try{resolve({exit:error?.code??0,...JSON.parse(stdout)})}catch{reject(error??Error('CLI response missing'))}
  }))
}

export async function testAdmin({t,f,phase,log,task,leaf,run,read,brokerEvents,slots,executionId,pool,projectId,storage,s3,bucket}){
  const recovery=()=>cli('recover','--confirm')
  const latch=task+'/isolation-latched'
  const monitor=task+'/monitor-read-unavailable'
  const control=async(...args)=>{
    const result=await cli(...args)
    log('admin.case',{action:args[0],result})
    return result
  }
  const snap=()=>snapshot({pool,projectId,storage,s3,bucket})
  await t.test('inspect normal and reject active decoder',async()=>{
    assert.equal((await control('inspect')).reason,'no recovery latch')
    const fixed=await phase('normal','normal','Succeeded',201)
    assert.ok(fixed.response.data.version.id)
    await phase('monitor-uncertain','hold','Unknown',503,()=>{
      assert.equal(existsSync(leaf),true)
      const active=JSON.parse(run('sh','-c',`python3 "${operator}" inspect; test "$?" -eq 1`))
      log('admin.case',{action:'inspect-active',result:active})
      assert.equal(active.status,'Unsafe to Recover')
      const refused=JSON.parse(run('sh','-c',`python3 "${operator}" recover --confirm; test "$?" -eq 1`))
      log('admin.case',{action:'recover-active',result:refused})
      assert.equal(refused.status,'Unsafe to Recover')
      writeFileSync(monitor,'')
    })
  })
  assert.ok(existsSync(latch),'Stop without a real quarantined incident')
  const incident=JSON.parse(read(latch))
  const baseline=await snap()
  log('admin.data',{phase:'before',tables:baseline.digests,objects:baseline.objects})
  let released=false
  await t.test('inspect and recover refuse monitor uncertainty and a residual decoder UID process',async()=>{
    assert.equal((await control('inspect')).status,'Unable to Verify')
    assert.equal((await control('recover','--confirm')).status,'Unable to Verify')
    assert.equal(existsSync(latch),true)
    const blocked=await phase('admin-blocked','normal','WorkerUnavailable',503,undefined,{noInvocation:true})
    assert.equal(blocked.reason,'isolation_quarantined')
    unlinkSync(monitor) // Remove only the injected monitor fault, not the incident latch.
    const early=await control('recover','--confirm')
    assert.equal(early.reason,'start-limit interval has not elapsed')
    const residual=spawn('runuser',['-u','forge-media-decoder','--','sleep','15'],{stdio:'ignore'})
    const closed=once(residual,'close')
    try{
      await until(()=>{try{return run('pgrep','-u','forge-media-decoder')}catch{return false}},'synthetic residual UID process')
      const result=await control('recover','--confirm')
      assert.equal(result.status,'Unsafe to Recover')
      assert.ok(result.pids.length>0)
      assert.equal(existsSync(latch),true)
    }finally{
      residual.kill('SIGTERM')
      await closed
    }
    const runningApi=await until(async()=>{
      const state=await cli('inspect')
      return state.reason==='stop and drain the dedicated Promotion API before recovery'&&state
    },'verified idle decoder and elapsed start-limit budget')
    log('admin.case',{action:'inspect-api-live',result:runningApi})
    const refused=await control('recover','--confirm')
    assert.equal(refused.status,'Unsafe to Recover')
    assert.ok(refused.apiPids.includes(f.children.at(-1).pid))
    await f.stop(f.children.at(-1))
    const safe=await control('inspect')
    assert.equal(safe.status,'Safe to Recover')
    assert.deepEqual(safe.apiPids,[])
    log('admin.case',{action:'inspect-safe',result:safe})
    assert.equal(safe.faultId,incident.faultId)
  })
  await t.test('concurrent recovery archives only once and retains a durable audit',async()=>{
    const results=await Promise.all([recovery(),recovery()])
    log('admin.concurrent',{results})
    assert.deepEqual(results.map(result=>result.status).sort(),['Recovered','Unsafe to Recover'])
    assert.equal(existsSync(latch),false)
    const archived=task+'/recovered-'+incident.faultId+'.json'
    const audit=JSON.parse(read(task+'/recovery-audit-'+incident.faultId+'.json'))
    assert.equal(audit.faultId,incident.faultId)
    assert.equal(audit.actorUid,0)
    assert.equal(audit.after.latch,false)
    assert.equal(audit.archiveSha256,fingerprint(Buffer.from(read(archived))))
    assert.deepEqual(JSON.parse(read(archived)),incident)
    assert.ok(brokerEvents().some(row=>row.event==='admin_recovery'&&row.faultId===incident.faultId&&row.outcome==='recovered'))
    log('admin.audit',{audit,archiveSha256:audit.archiveSha256})
    released=true
  })
  assert.ok(released,'Stop without an audited recovery')
  await t.test('post-recovery promotion and original key replay preserve existing data',async()=>{
    await f.launch('api')
    const saved=await phase('admin-recovered','normal','Succeeded',201)
    const outputId=slots.find(row=>row.port_id==='admin-recovered').output_id
    const path=f.root+'/workflows/executions/'+executionId+'/outputs/'+outputId+'/promote'
    const dispatches=brokerEvents().filter(row=>row.event==='promotion_dispatch').length
    const replay=await f.call(f.actors.owner,path,'POST',{name:'admin-recovered',outputId},saved.key)
    assert.equal(replay.status,201)
    assert.equal(replay.data.version.id,saved.response.data.version.id)
    assert.equal(brokerEvents().filter(row=>row.event==='promotion_dispatch').length,dispatches)
    const after=await snap()
    assert.deepEqual(after.objects,baseline.objects)
    const changes=new Set(['assets','asset_versions','asset_specifications','asset_version_materials','material_references','command_receipts'])
    for(const [table,before] of Object.entries(baseline.rows)){
      assert.equal(after.rows[table].length,before.length+Number(changes.has(table)),table)
      assert.deepEqual(after.rows[table].filter(row=>before.some(old=>JSON.stringify(old)===JSON.stringify(row))),before,table)
    }
    assert.equal(after.rows.agent_invocations.filter(row=>row.kind==='model').length,0)
    log('admin.data',{phase:'after',tables:after.digests,objects:after.objects,dispatches,versionId:replay.data.version.id})
  })
}
