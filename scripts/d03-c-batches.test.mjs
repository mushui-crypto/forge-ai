import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {test} from 'node:test'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'

async function scenario(t){
  const f=await executionFixture({productionTaskFixture:true})
  t.after(f.close)
  const {owner,viewer}=f.actors
  const normal=await f.graph(['good'],[],{good:{label:'committed Fixture',delayMs:1250}})
  const broken=await f.graph(['bad'],[],{bad:{fail:true}})
  const uncertain=await f.graph(['unknown'],[],{unknown:{delayMs:3000}})
  const task=(title,definition,dependsOn=[])=>({id:randomUUID(),title,phase:'production',kind:definition?'workflow':'manual',required:true,
    instructions:'',dependsOn:dependsOn.map(task=>task.id),workflowRef:definition?{definitionId:definition.id,revision:1}:null})
  async function expect(status,path,method='GET',body,key,actor=owner){
    const result=await f.call(actor,path,method,body,key)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  async function plan(tasks){
    const {id}=await expect(201,f.root+'/production-plans','POST',{title:'Batch test'})
    const root=f.root+'/production-plans/'+id
    const revision=root+'/revisions/1'
    const path=revision+'/batches'
    await expect(200,root+'/draft','PATCH',{expectedDraftVersion:1,title:'Batch test',brief:{intentText:'Test',fields:{},materialIds:[]},tasks})
    await expect(200,root+'/brief','POST',{expectedDraftVersion:2})
    await expect(201,root+'/revisions','POST',{expectedDraftVersion:3})
    return {root,path,revision,prepare:(taskIds=null,concurrency=2,key)=>expect(200,path+'/prepare','POST',{taskIds,concurrency},key),
      control:(id,action,key,status=200,actor)=>expect(status,path+'/'+id+'/control','POST',{action},key,actor),
      get:async id=>(await expect(200,path)).batches.find(row=>row.id===id),
      complete:task=>expect(200,revision+'/tasks/'+task.id+'/completion','POST',{})}
  }
  return {f,owner,viewer,expect,normal,broken,uncertain,task,plan}
}

test('D03-C fixture batch closure, parallel project/batch capacity, explicit start and restart', {timeout:60000},async t=>{
  const {f,owner,viewer,expect,normal,task,plan}=await scenario(t)
  const manual=task('Approved brief',null)
  const a=task('A',normal,[manual]),b=task('B',normal,[manual]),c=task('C',normal,[a,b])
  const p=await plan([manual,a,b,c])
  await expect(422,p.path+'/prepare','POST',{taskIds:[a.id],concurrency:1})
  await expect(404,p.path+'/prepare','POST',{taskIds:null,concurrency:1},undefined,viewer)
  const other=await expect(201,'/api/v1/projects','POST',{name:'Other Batch project'})
  await expect(404,p.path.replace(f.projectId,other.project.id)+'/prepare','POST',{taskIds:null,concurrency:1})
  const key=randomUUID(),prepared=await p.prepare(null,2,key)
  assert.equal(prepared.estimatedRuns,3);assert.equal(prepared.cost,0)
  assert.deepEqual(await p.prepare(null,2,key),prepared)
  await expect(409,p.path+'/prepare','POST',{taskIds:null,concurrency:1},key)
  assert.equal((await p.get(prepared.id)).state,'ready')
  const startKey=randomUUID()
  await Promise.all([p.control(prepared.id,'start',startKey),p.control(prepared.id,'start',startKey)])
  await p.control(prepared.id,'pause',startKey,409)
  const [scheduler1,scheduler2]=await Promise.all([f.launch('batch'),f.launch('batch')])
  await p.complete(manual)
  const concurrent=await until(async()=>{
    const row=await p.get(prepared.id)
    return row.items.filter(item=>item.executionId).length===2&&row
  },'two independent tasks admitted')
  assert.deepEqual(concurrent.items.map(item=>item.state),['succeeded','dispatched','dispatched','waiting'])
  const independent=task('Independent',normal)
  const otherPlan=await plan([independent])
  const otherBatch=await otherPlan.prepare(null,1)
  await otherPlan.control(otherBatch.id,'start')
  await new Promise(resolve=>setTimeout(resolve,180))
  assert.equal((await otherPlan.get(otherBatch.id)).items[0].executionId,null)
  await f.stop(f.children[0]);await f.launch('api')
  await Promise.all([f.stop(scheduler1),f.stop(scheduler2)])
  await Promise.all([f.launch('batch'),f.launch('batch'),f.launch('worker')])
  const complete=await until(async()=>{
    const row=await p.get(prepared.id)
    return row.state==='completed'&&row
  },'DAG completes after restart')
  assert.equal(new Set(complete.items.flatMap(item=>item.executionId?[item.executionId]:[])).size,3)
  assert.equal(complete.commands.filter(item=>item.action==='start').length,1)
  const e=complete.items.find(item=>item.taskId===a.id).executionId
  const run=await expect(200,f.root+'/workflows/executions/'+e)
  assert.equal(run.execution.definitionRevision,1)
  const outputs=await expect(200,f.root+'/workflows/executions/'+e+'/outputs')
  assert.ok(outputs.items[0].slots.length)
  await expect(201,p.root+'/revisions','POST',{expectedDraftVersion:4})
  assert.equal((await p.get(prepared.id)).current,false)
  assert.equal((await p.get(prepared.id)).items.find(item=>item.taskId===a.id).executionId,e)
  assert.deepEqual(await expect(200,f.root+'/workflows/executions/'+e+'/outputs'),outputs)
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM agent_invocations')).rows[0].n,0)
  assert.ok(f.children.every(child=>!child.messages.some(event=>event.event==='outbound.blocked'||event.event==='batch.error')))
})

test('D03-C pause and cancel serialize with selected but uncommitted dispatch', {timeout:60000},async t=>{
  const {f,normal,task,plan}=await scenario(t)
  const first=task('First',normal),next=task('Next',normal,[first])
  const p=await plan([first,next])
  const batch=await p.prepare(null,1)
  await p.control(batch.id,'start')
  const login=await f.call(null,'/api/v1/auth/login','POST',{email:f.actors.owner.user.email,password:'C0203-Test-Password-42!'})
  assert.equal(login.status,200)
  const controlSession={...login.data,cookie:login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')}
  let coordinator
  const hold=await f.pool.connect()
  try{
    await hold.query('BEGIN')
    await hold.query('SELECT id FROM production_plans WHERE id=$1 FOR NO KEY UPDATE',[p.root.split('/').at(-1)])
    coordinator=await f.launch('batch')
    await until(async()=> (await f.pool.query(`SELECT 1 FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT head_revision FROM production_plans%' `)).rowCount,'scheduler selected before pause')
    await p.control(batch.id,'pause',undefined,200,controlSession)
  }finally{await hold.query('ROLLBACK');hold.release()}
  assert.equal((await p.get(batch.id)).state,'paused')
  await new Promise(resolve=>setTimeout(resolve,220))
  assert.ok((await p.get(batch.id)).items.every(item=>item.executionId===null))
  await p.control(batch.id,'resume')
  const dispatched=await until(async()=> (await p.get(batch.id)).items[0].executionId,'resumed task queued')
  await p.control(batch.id,'pause')
  await f.launch('worker')
  await p.control(batch.id,'cancel')
  const finished=await until(async()=>{
    const row=await p.get(batch.id)
    return row.state==='cancelled'&&row
  },'existing run finishes without Runtime cancellation')
  assert.equal(finished.items[0].executionId,dispatched)
  assert.equal(finished.items[0].state,'succeeded')
  assert.equal(finished.items[1].executionId,null)
  assert.equal(finished.items[1].state,'cancelled')
  await p.control(batch.id,'resume',undefined,409)
  await f.stop(coordinator)
  const cancelFirst=task('Cancel before commit',normal)
  const cancelPlan=await plan([cancelFirst])
  const cancelled=await cancelPlan.prepare(null,1)
  const barrier=await f.pool.connect()
  try{
    await barrier.query('BEGIN')
    await cancelPlan.control(cancelled.id,'start')
    await barrier.query('SELECT id FROM production_plans WHERE id=$1 FOR NO KEY UPDATE',[cancelPlan.root.split('/').at(-1)])
    await f.launch('batch')
    await until(async()=> (await f.pool.query(`SELECT 1 FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT head_revision FROM production_plans%'`)).rowCount,'scheduler selected before cancel')
    await cancelPlan.control(cancelled.id,'cancel',undefined,200,controlSession)
  }finally{await barrier.query('ROLLBACK');barrier.release()}
  assert.equal((await cancelPlan.get(cancelled.id)).state,'cancelled')
  await new Promise(resolve=>setTimeout(resolve,180))
  assert.equal((await cancelPlan.get(cancelled.id)).items[0].executionId,null)
  const manual=task('Wait for a manual task',null)
  const racePlan=await plan([manual,task('Blocked while controls race',normal,[manual])])
  const race=await racePlan.prepare(null,1)
  await racePlan.control(race.id,'start');await racePlan.control(race.id,'pause')
  const response=action=>f.call(f.actors.owner,racePlan.path+'/'+race.id+'/control','POST',{action})
  const [resume,cancel]=await Promise.all([response('resume'),response('cancel')])
  assert.ok([200,409].includes(resume.status))
  assert.equal(cancel.status,200)
  assert.equal((await racePlan.get(race.id)).state,'cancelled')
  assert.ok((await racePlan.get(race.id)).items.every(item=>!item.executionId))
  const {rows:[counts]}=await f.pool.query('SELECT count(*)::int n FROM production_task_executions')
  assert.equal(counts.n,1)
})

test('D03-C failure and Worker SIGKILL fence descendants and recover the original identity', {timeout:60000},async t=>{
  const {f,normal,broken,uncertain,task,plan}=await scenario(t)
  const bad=task('Broken',broken),blocked=task('Blocked',normal,[bad])
  const stopped=task('Unknown',uncertain),dependent=task('No replay',normal,[stopped])
  const p=await plan([bad,blocked,stopped,dependent])
  const first=await p.prepare([bad.id,blocked.id],1)
  const second=await p.prepare([stopped.id,dependent.id],1)
  await p.control(first.id,'start');await p.control(second.id,'start')
  await f.launch('batch')
  const worker=await f.launch('worker')
  await until(async()=> (await p.get(first.id)).state==='failed','definitive failure')
  assert.deepEqual((await p.get(first.id)).items.map(item=>item.state),['failed','blocked'])
  const target=await until(async()=> (await p.get(second.id)).items[0].executionId,'uncertain run admitted')
  await until(()=>worker.messages.some(event=>event.event==='fake.start'&&event.executionId===target),'Worker starts before SIGKILL')
  const exit=once(worker,'exit');worker.kill('SIGKILL');await exit
  const recovery=await f.launch('worker')
  await until(async()=> (await p.get(second.id)).state==='recovery_required','original lease expires and outcome unknown')
  await p.control(second.id,'cancel')
  const row=await p.get(second.id)
  assert.equal(row.state,'recovery_required')
  assert.equal(row.items[0].executionId,target)
  assert.equal(row.items[1].executionId,null)
  assert.ok(!recovery.messages.some(event=>event.event==='fake.start'&&event.executionId===target))
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM production_task_executions')).rows[0].n,2)
})

test('D03-C API loss, a dropped database connection and coordinator SIGKILL recover without partial Run identity', {timeout:60000},async t=>{
  const {f,normal,task,plan}=await scenario(t)
  const manual=task('Approved before batch',null),work=task('One admission',normal,[manual])
  const p=await plan([manual,work])
  await p.complete(manual)
  const ready=await p.prepare([work.id],1)
  assert.equal(ready.estimatedRuns,1)
  async function kill(child){
    const exit=once(child,'exit')
    child.kill('SIGKILL')
    await exit
  }
  await kill(f.children[0])
  const api=await f.launch('api')
  assert.equal((await p.get(ready.id)).state,'ready')
  assert.equal((await f.pool.query('SELECT 1 FROM workflow_executions')).rowCount,0)
  const key=randomUUID()
  await p.control(ready.id,'start',key)
  await kill(api)
  await f.launch('api')
  await p.control(ready.id,'start',key)
  const barrier=await f.pool.connect()
  try{
    await barrier.query('BEGIN')
    await barrier.query('SELECT id FROM production_plans WHERE id=$1 FOR NO KEY UPDATE',[p.root.split('/').at(-1)])
    const coordinator=await f.launch('batch')
    const waiting=async()=> (await f.pool.query(`SELECT pid FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT head_revision FROM production_plans%'`)).rows[0]
    const interrupted=await until(waiting,'first transaction held before admission')
    await f.pool.query('SELECT pg_terminate_backend($1)',[interrupted.pid])
    await until(waiting,'coordinator reconnects and revalidates')
    await kill(coordinator)
  }finally{await barrier.query('ROLLBACK');barrier.release()}
  assert.equal((await f.pool.query('SELECT 1 FROM workflow_executions')).rowCount,0)
  assert.equal((await f.pool.query('SELECT 1 FROM production_task_executions')).rowCount,0)
  assert.equal((await p.get(ready.id)).items[0].executionId,null)
  await Promise.all([f.launch('batch'),f.launch('batch'),f.launch('worker')])
  const completed=await until(async()=>{
    const batch=await p.get(ready.id)
    return batch.state==='completed'&&batch
  },'two scans recover single admission')
  assert.equal((await f.pool.query('SELECT 1 FROM workflow_executions')).rowCount,1)
  assert.ok(completed.items[0].executionId)
  assert.ok(completed.commands.every(event=>event.actorId===f.actors.owner.user.id&&Date.parse(event.createdAt)>0))
  assert.equal(completed.commands.filter(event=>event.action==='start').length,1)
})
