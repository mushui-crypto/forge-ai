import assert from 'node:assert/strict'
import test from 'node:test'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'

test('hard-stopped Director workers only resume from a durable safe checkpoint',{timeout:60000},async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {pool,root,call,projectId,actors:{owner}}=f
  const config={environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}
  const canvas=(await call(owner,root+'/canvases','POST',{})).data
  for(const stage of ['before','dispatched','partial','result','reply','fail_invocation','fail_reply','fail_status']){
    const result=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt:'只回复公开文本'})
    assert.equal(result.status,202)
    const {conversationId,runId}=result.data
    const route=root+'/conversations/'+conversationId
    const events=[]
    const stderr=[]
    const child=fork(new URL('./lib/director-crash-worker.mjs',import.meta.url),[],{
      stdio:['ignore','ignore','pipe','ipc'],execArgv:['--experimental-strip-types'],
    })
    child.on('message',event=>events.push(event))
    child.stderr.on('data',chunk=>stderr.push(String(chunk)))
    const closed=once(child,'close')
    child.send({connectionString:pool.options.connectionString,projectId,stage})
    const fault=stage.startsWith('fail_')
    try{
      if(fault){
        assert.deepEqual(await closed,[0,null])
        assert.ok(events.includes('fault'),stage)
      }else await until(async()=>stage==='partial'
        ?(await call(owner,route)).data?.progress.runs[0]?.preview==='公开片段'
        :events.includes('checkpoint'),'worker checkpoint '+stage)
    }finally{
      if(!fault)child.kill('SIGKILL')
      if(!fault)await closed
    }
    await pool.query("UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 second' WHERE project_id=$1 AND task_run_id=$2",[projectId,runId])
    let dispatched=0
    const provider={structuredStreaming:async()=>{
      dispatched++
      return {result:{mode:'reply',message:'恢复后的公开回复',steps:[]},requestId:null,usage:{modelId:'fixture'}}
    }}
    await new ServerAgentRunner(pool,new IdentityService(pool,config),{provider,environment:'test'}).runOnce(projectId)
    const {status,data}=await call(owner,route)
    assert.equal(status,200)
    const jobId=(await pool.query('SELECT id FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,runId])).rows[0].id
    assert.equal(events.filter(event=>event==='dispatch').length,stage==='before'?0:1)
    assert.equal(dispatched,stage==='before'?1:0)
    const recoverable=stage==='before'||stage==='reply'
    const expected=recoverable?'completed':stage==='fail_reply'||stage==='fail_status'?'failed':'outcome_unknown'
    assert.equal(data.runs[0].jobState,expected)
    assert.equal(data.messages.filter(message=>message.role==='assistant').length,recoverable||stage==='fail_status'?1:0)
    assert.equal(data.progress.runs[0].preview,stage==='partial'||stage==='result'||stage==='fail_invocation'||stage==='fail_reply'?'公开片段':null)
    assert.equal(data.runs[0].recovery.actions.includes('resume'),false)
    if(expected==='outcome_unknown')assert.ok(data.runs[0].recovery.actions.includes('rerun'),stage)
    else assert.equal(data.runs[0].recovery.actions.includes('rerun'),false,stage)
    if(fault){
      const diagnostics=stderr.join('').split('\n').flatMap(line=>{try{return[JSON.parse(line)]}catch{return[]}})
      assert.ok(diagnostics.some(item=>item.event==='agent.run.interrupted'&&item.jobId===jobId&&item.runId===runId),stage)
    }
  }
})
