import assert from 'node:assert/strict'
import test from 'node:test'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'

test('D1 compatibility reader coexists with Attempt projection across an API restart',{timeout:90000},async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const owner=f.actors.owner
  async function start(label){
    const definition=await f.graph([label],[])
    const canvas=await f.canvas(definition)
    const response=await f.call(owner,canvas.path,'POST',f.body(definition,canvas))
    assert.equal(response.status,202)
    return response.data.executionId
  }
  const runPath=id=>`${f.root}/workflows/executions/${id}`
  const legacy=await start('Legacy')
  const scheduler=new WorkflowScheduler(f.pool,{workerId:'legacy-fixture'})
  const job=await scheduler.queue.claim('legacy-fixture',f.projectId)
  assert.equal(job.execution_id,legacy)
  const {execution}=await scheduler.state.read(job)
  const {snapshot}=await scheduler.queue.getSnapshot(f.projectId,legacy)
  const node=execution.nodeRuns[0]
  await scheduler.state.begin(job,'legacy-fixture',node.id,snapshot.executionPlan.bindings[0],{})
  // Reproduce a historical successful Attempt with no Batch or Slot.
  await f.pool.query("UPDATE workflow_node_attempts SET state='succeeded',outputs=$2,completed_at=now() WHERE node_run_id=$1",[node.id,{text:'historical'}])
  const historical=async()=> (await f.pool.query('SELECT row_to_json(a) value FROM workflow_node_attempts a WHERE node_run_id=$1',[node.id])).rows[0].value

  const current=await start('Current')
  const worker=await f.launch('worker')
  await until(async()=> (await f.call(owner,runPath(current))).data?.execution.status==='succeeded','new output committed')
  await f.stop(worker)

  async function readBoth(){
    const oldOutput=await f.call(owner,runPath(legacy)+'/outputs')
    assert.equal(oldOutput.status,200)
    assert.equal(oldOutput.data.readModelVersion,1)
    assert.deepEqual(oldOutput.data.items.map(({legacy,batchId,slots})=>({legacy,batchId,slots})),[{legacy:true,batchId:null,slots:[]}])
    const currentOutput=await f.call(owner,runPath(current)+'/outputs')
    assert.equal(currentOutput.status,200)
    assert.equal(currentOutput.data.readModelVersion,1)
    const [item]=currentOutput.data.items
    assert.equal(item.legacy,false)
    assert.ok(item.batchId)
    const slot=item.slots.find(s=>s.portId==='text')
    assert.ok(slot?.outputId)
    const content=await f.call(owner,runPath(current)+`/outputs/${slot.outputId}/content`)
    const attemptView=await f.call(owner,runPath(current)+'/nodes')
    assert.equal(content.status,200)
    assert.equal(attemptView.status,200)
    assert.equal(typeof content.data.value,'string')
    assert.deepEqual(content.data.value,attemptView.data.items[0].outputs.text)
    return {legacy:oldOutput.data,current:currentOutput.data,content:content.data}
  }
  const before=await historical()
  const reads=await readBoth()
  const originalApi=f.children[0]
  await f.stop(originalApi)
  const restarted=await f.launch('api')
  assert.notEqual(restarted.pid,originalApi.pid)
  assert.deepEqual(await readBoth(),reads)
  assert.deepEqual(await historical(),before)
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM workflow_output_batches WHERE execution_id=$1',[legacy])).rows[0].n,0)
})
