import {resultStates} from '../server/src/modules/production-plans/board-results.ts'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {test} from 'node:test'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'

test('D03-D scopes candidates to successful published single and batch Run slots and preserves every selection', {timeout:75000},async t=>{
  const f=await executionFixture({productionTaskFixture:true})
  t.after(f.close)
  const {actors:{owner,editor,viewer},pool,root,call}=f
  const multi=await f.graph(['A','B'],[],{A:{label:'First candidate'},B:{label:'Second candidate'}})
  const single=await f.graph(['S'],[],{S:{label:'Single candidate'}})
  const failed=await f.graph(['A','B'],[['A','B','dependency']],{A:{label:'Committed before failure'},B:{fail:true}})
  const unknown=await f.graph(['A','B'],[['A','B','dependency']],{A:{label:'Committed before unknown'},B:{delayMs:4000}})
  const task=(name,graph)=>({id:randomUUID(),title:name,phase:'production',kind:'workflow',instructions:'',required:true,dependsOn:[],
    workflowRef:{definitionId:graph.id,revision:1}})
  const multiTask=task('Multi',multi),singleTask=task('Single',single),failedTask=task('Failed',failed),unknownTask=task('Unknown',unknown)
  const draft={title:'Results plan',brief:{intentText:'Review results',fields:{},materialIds:[]},tasks:[multiTask,singleTask,failedTask,unknownTask]}
  async function expect(status,path,method='GET',body,key,actor=owner){
    const r=await call(actor,path,method,body,key)
    assert.equal(r.status,status,JSON.stringify(r.error));return r.data
  }
  const {id}=await expect(201,root+'/production-plans','POST',{title:draft.title})
  const plan=root+'/production-plans/'+id
  await expect(200,plan+'/draft','PATCH',{...draft,expectedDraftVersion:1})
  await expect(200,plan+'/brief','POST',{expectedDraftVersion:2})
  await expect(201,plan+'/revisions','POST',{expectedDraftVersion:3})
  const path=(item=multiTask,rev=1)=>plan+'/revisions/'+rev+'/tasks/'+item.id
  const select=(expectedRevision,choices,reason='',key,actor)=>expect(200,path()+'/results/selection','POST',{expectedRevision,choices,reason},key,actor)
  const read=async(item=multiTask)=>(await expect(200,path(item)+'/results')).items
  const status=async(item,state)=>until(async()=> (await expect(200,path(item)+'/runs')).runs.find(run=>run.jobState===state),state)
  async function start(item){
    const result=await expect(200,path(item)+'/runs/preflight','POST',{})
    return expect(202,path(item)+'/runs','POST',{confirmationId:result.id})
  }
  const worker=await f.launch('worker')
  const first=await start(multiTask)
  const completed=await status(multiTask,'completed')
  assert.equal(completed.outputCount,2)
  assert.equal(completed.batchId,null)
  const firstOutputs=await read()
  assert.equal(firstOutputs.length,2)
  assert.equal(new Set(firstOutputs.map(row=>row.outputId)).size,2)
  assert.ok(firstOutputs.every(row=>row.executionId===first.executionId&&!row.batchId))
  const singleRun=await start(singleTask)
  await status(singleTask,'completed')
  assert.deepEqual((await read(singleTask)).map(row=>row.executionId),[singleRun.executionId])

  const batchPath=plan+'/revisions/1/batches'
  const batch=await expect(200,batchPath+'/prepare','POST',{taskIds:[multiTask.id],concurrency:1})
  await expect(200,batchPath+'/'+batch.id+'/control','POST',{action:'start'})
  await f.launch('batch')
  await until(async()=> (await expect(200,batchPath)).batches.some(row=>row.id===batch.id&&row.state==='completed'),'batch completes')
  const all=await read()
  assert.equal(all.length,4)
  assert.equal(all.filter(item=>item.batchId===batch.id).length,2)
  const [a,b,c]=all.map(row=>row.outputId)
  const firstChoice=[{outputId:a,role:'primary'},{outputId:b,role:'alternative'},{outputId:c,role:'alternative'}]
  const key=randomUUID()
  const v1=await select(0,firstChoice,'Distinct options',key)
  assert.equal(v1.revision,1)
  assert.deepEqual(await select(0,[...firstChoice].reverse(),'Distinct options',key),v1)
  assert.equal((await call(owner,path()+'/results/selection','POST',{expectedRevision:0,choices:[],reason:'Different'},key)).error.code,'IDEMPOTENCY_CONFLICT')
  await expect(422,path()+'/results/selection','POST',{expectedRevision:1,choices:[...firstChoice,{outputId:a,role:'alternative'}]})
  await expect(422,path()+'/results/selection','POST',{expectedRevision:1,choices:[{outputId:a,role:'primary'},{outputId:b,role:'primary'}]})
  await expect(422,path()+'/results/selection','POST',{expectedRevision:1,choices:[{outputId:(await read(singleTask))[0].outputId,role:'primary'}]})
  await expect(404,path()+'/results','GET',undefined,undefined,viewer)
  await expect(404,path()+'/results/selection','POST',{expectedRevision:1,choices:[]},undefined,viewer)
  const other=await expect(201,'/api/v1/projects','POST',{name:'Other project'})
  await expect(404,path().replace(f.projectId,other.project.id)+'/results/selection','POST',{expectedRevision:0,choices:firstChoice})

  const changed=[{outputId:b,role:'primary'},{outputId:a,role:'alternative'},{outputId:c,role:'alternative'}]
  const v2=await select(1,changed,'Replace primary')
  assert.equal(v2.previousRevision,1)
  const concurrent=await Promise.all([
    call(owner,path()+'/results/selection','POST',{expectedRevision:2,choices:changed,reason:'Keep'}),
    call(editor,path()+'/results/selection','POST',{expectedRevision:2,choices:[],reason:'Remove'}),
  ])
  assert.deepEqual(concurrent.map(row=>row.status).sort(),[200,409])
  assert.equal(concurrent.find(row=>row.status===409).error.code,'SELECTION_VERSION_CONFLICT')
  const otherChoices=[{outputId:a,role:'primary'}]
  const both=await Promise.all([
    call(owner,path()+'/results/selection','POST',{expectedRevision:3,choices:changed}),
    call(editor,path()+'/results/selection','POST',{expectedRevision:3,choices:otherChoices}),
  ])
  assert.deepEqual(both.map(row=>row.status).sort(),[200,409])
  const cleared=await select(4,[],'Retain previous decisions')
  assert.equal(cleared.operation,'clear')
  assert.equal(cleared.previousRevision,4)
  await f.stop(f.children[0]);await f.launch('api')
  assert.deepEqual(await select(0,firstChoice,'Distinct options',key),v1)
  const history=await expect(200,path()+'/results/selection')
  assert.deepEqual(history.versions.map(row=>row.revision),[5,4,3,2,1])
  assert.deepEqual(history.versions.at(-1),v1)
  assert.deepEqual(history.current.choices,[])
  assert.deepEqual((await read()).map(row=>row.outputId),all.map(row=>row.outputId))
  await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[f.projectId,editor.user.id])
  await expect(404,path()+'/results/selection','POST',{expectedRevision:5,choices:[]},undefined,editor)

  await start(failedTask);await status(failedTask,'failed')
  assert.equal((await expect(200,path(failedTask)+'/runs')).runs[0].outputCount,1)
  assert.deepEqual(await read(failedTask),[])
  const uncertain=await start(unknownTask)
  await until(async()=> (await pool.query("SELECT 1 FROM workflow_node_runs WHERE execution_id=$1 AND node_id='B' AND status='running'",[uncertain.executionId])).rowCount,'second node begins')
  const stopped=once(worker,'exit');worker.kill('SIGKILL');await stopped
  await f.launch('worker')
  await until(async()=> (await expect(200,path(unknownTask)+'/runs')).runs[0].unresolved,'unknown run')
  assert.equal((await expect(200,path(unknownTask)+'/runs')).runs[0].outputCount,1)
  assert.deepEqual(await read(unknownTask),[])

  const sourceOutput=(await read(singleTask))[0]
  await expect(200,path(singleTask)+'/results/selection','POST',{expectedRevision:0,choices:[{outputId:sourceOutput.outputId,role:'primary'}]})
  await expect(201,plan+'/revisions','POST',{expectedDraftVersion:4})
  const projected=await resultStates(pool,f.projectId,owner.user.id,{id,head_revision:2,draft:{board:{},tasks:[{...singleTask,instructions:'Require another balance pass.'},multiTask]}})
  assert.equal(projected[singleTask.id].primary.outputId,sourceOutput.outputId)
  assert.equal(projected[singleTask.id].primary.planRevision,1)
  assert.equal(projected[singleTask.id].primary.selectionRevision,1)
  assert.equal(projected[singleTask.id].status,'待复核')
  assert.equal(projected[multiTask.id].primary,undefined,'explicit clear remains cleared')
  assert.deepEqual((await expect(200,path(multiTask,2)+'/results/selection')).versions,[])
  await expect(422,path(multiTask,2)+'/results/selection','POST',{expectedRevision:0,choices:firstChoice})
  await expect(409,path()+'/results/selection','POST',{expectedRevision:5,choices:firstChoice})
  await expect(200,root+'/workflows/definitions/'+multi.id+'/archive','POST',{expectedRevision:1})
  assert.equal((await read()).length,4)
  assert.equal((await expect(200,path()+'/results/selection')).versions.length,5)
  assert.equal((await pool.query('SELECT 1 FROM asset_versions')).rowCount,0)
  assert.equal((await pool.query('SELECT 1 FROM agent_invocations')).rowCount,0)
  assert.ok(f.children.every(child=>!child.messages.some(row=>row.event==='outbound.blocked')))
})
