import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'

test('archive cancels an Agent run waiting for its Worker and undo never requeues it',{timeout:60000},async t=>{
  const fixture=await executionFixture()
  t.after(fixture.close)
  const {root,pool,projectId}=fixture
  const call=async(path,method='GET',body,status=200)=>{
    const result=await fixture.call(fixture.actors.owner,path,method,body)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  const canvas=await call(root+'/canvases','POST',{},201)
  const planRoute=root+'/production-plans/canvas/'+canvas.id
  const raw=JSON.parse(await readFile(new URL('../docs/architecture/pp-01/cases.json',import.meta.url),'utf8')).A
  const {planId}=await call(planRoute,'POST',{action:'create',plan:raw,source:'Queued archive fixture'})
  const [draft]=(await call(planRoute)).plans
  const planPath=root+'/production-plans/'+planId
  const brief=await call(planPath+'/brief','POST',{expectedDraftVersion:draft.draft_version})
  await call(planPath+'/revisions','POST',{expectedDraftVersion:brief.draftVersion},201)
  const [published]=(await call(planRoute)).plans
  const task=published.draft.tasks.find(item=>!item.dependsOn.length)
  const {runId}=await call(root+'/conversations','POST',{canvasId:canvas.id,prompt:'执行当前选中的制作任务。',
    productionTask:{planId,taskId:task.id,revision:1}},202)
  const state=async()=>(await pool.query(`SELECT j.state,j.attempts,r.status,
    (SELECT count(*)::int FROM agent_invocations i WHERE i.project_id=j.project_id AND i.task_run_id=r.id) invocations
    FROM server_agent_jobs j JOIN task_runs r ON r.project_id=j.project_id AND r.id=j.task_run_id WHERE r.project_id=$1 AND r.id=$2`,
    [projectId,runId])).rows[0]
  assert.deepEqual(await state(),{state:'queued',attempts:0,status:'pending',invocations:0})
  const canvasRoute=root+'/canvases/'+canvas.id
  const edit=async planEdit=>call(canvasRoute,'PATCH',{expectedRevision:(await call(canvasRoute)).document.revision,upsert:[],deleteIds:[],planEdit})
  const archived=await edit({plans:[{id:planId,version:published.draft_version,remove:true}]})
  assert.deepEqual((await call(planRoute)).plans,[])
  let calls=0
  const forbidden=()=>{calls++;throw Error('Unexpected provider call')}
  const runner=new ServerAgentRunner(pool,new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}),
    {provider:{structuredStreaming:forbidden,image:forbidden},environment:'test'})
  assert.equal(await runner.drain(3,projectId),0)
  assert.deepEqual(await state(),{state:'cancelled',attempts:0,status:'cancelled',invocations:0})
  assert.deepEqual((await call(planRoute)).plans,[])
  const undone=await edit({inverse:archived.planInverse})
  assert.equal((await call(planRoute)).plans[0].id,planId)
  assert.equal(await runner.drain(3,projectId),0)
  const redone=await edit({inverse:undone.planInverse})
  assert.deepEqual((await call(planRoute)).plans,[])
  assert.deepEqual(await state(),{state:'cancelled',attempts:0,status:'cancelled',invocations:0})
  await edit({inverse:redone.planInverse})
  const active=(await call(planRoute)).plans[0]
  const {runId:claimedRun}=await call(root+'/conversations','POST',{canvasId:canvas.id,prompt:'执行当前选中的制作任务。',
    productionTask:{planId,taskId:task.id,revision:1}},202)
  let enter, release
  const atDispatch=new Promise(resolve=>{enter=resolve})
  const continueDispatch=new Promise(resolve=>{release=resolve})
  const racingRunner=new ServerAgentRunner(pool,new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}),
    {provider:{structuredStreaming:async input=>{
      enter()
      await continueDispatch
      await input.beforeDispatch()
      calls++
      throw Error('Unexpected provider call')
    }},environment:'test'})
  const claimed=racingRunner.runOnce(projectId)
  try{
    await Promise.race([atDispatch,claimed.then(()=>assert.fail('Worker completed without reaching the dispatch guard'))])
    await edit({plans:[{id:planId,version:active.draft_version,remove:true}]})
  }finally{release()}
  assert.equal(await claimed,true)
  assert.equal(await racingRunner.drain(3,projectId),0)
  const terminal=(await pool.query('SELECT state,attempts FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,claimedRun])).rows[0]
  assert.deepEqual(terminal,{state:'failed',attempts:1})
  assert.deepEqual((await call(planRoute)).plans,[])
  assert.equal(calls,0)
})
