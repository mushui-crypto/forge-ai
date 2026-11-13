import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {config} from './lib/p09-b05-r1-fixture.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {createD2TextTestRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'

test('D2 stub uses real PG dispatch, budget and Output Commit',{timeout:60000},async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {pool,projectId,actors}=f
  const identity=new IdentityService(pool,config)
  const session=async actor=>identity.authenticate(decodeURIComponent(actor.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1]))
  const policy={projectId,model:'fixture-model',dispatchLimit:5,maxPromptBytes:128,maxOutputTokens:16,timeoutMs:500}
  const response={text:'生成的文本',requestId:'stub-request',usage:{inputTokens:4,outputTokens:5,totalTokens:9}}
  let calls=0
  let behavior=async()=>response
  const provider={async generateText(input){
    calls++
    assert.equal(input.prompt,'测试 prompt')
    assert.equal(input.model,policy.model)
    assert.equal(input.maxOutputTokens,16)
    return behavior(input)
  }}
  assert.throws(()=>createD2TextTestRuntime('production',provider,policy))
  const {registry,executors}=createD2TextTestRuntime('test',provider,policy)
  const api=new WorkflowExecutionApi(pool,identity,{registry,simulation:true})
  function worker(){return new WorkflowScheduler(pool,{executors,heartbeatMs:20})}
  async function setup(duplicate=false){
    const manifest=type=>registry.manifests.find(m=>m.typeId===type&&m.executable)
    const node=(id,type,parameters)=>{const m=manifest(type);return{id,type,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,parameters,inputs:m.inputs,outputs:m.outputs}}
    const source=node('source','asset.text@1',{text:'测试 prompt'})
    const llm=node('llm','ai.text.generate@1',{model:policy.model})
    const edge=id=>({id,relationType:'data',from:{nodeId:'source',portId:'text'},to:{nodeId:id,portId:'prompt'}})
    const definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'D2 stub',createdAt:new Date().toISOString(),nodes:[source,llm,...(duplicate?[{...llm,id:'second'}]:[])],edges:[edge('llm'),...(duplicate?[edge('second')]:[])]}
    await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
    return {definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
  }
  async function start(body,actor=actors.owner,key=randomUUID()){
    return api.create(projectId,actor.user.id,await session(actor),key,body,randomUUID())
  }
  const slots=async id=>(await pool.query('SELECT s.* FROM workflow_output_slots s WHERE s.execution_id=$1 ORDER BY s.port_id,s.node_run_id',[id])).rows
  const model=async id=>(await pool.query("SELECT payload FROM agent_invocations WHERE project_id=$1 AND payload->'input'->>'executionId'=$2",[projectId,id])).rows.map(row=>row.payload)
  const output=async id=>(await slots(id)).find(s=>s.simulation)
  const idOf=result=>result.result.execution.id
  await t.test('permission, replay, actual text commit and manual promotion',async()=>{
    const body=await setup(),key=randomUUID()
    await assert.rejects(start(body,actors.viewer),{status:404})
    const first=await start(body,actors.owner,key),id=idOf(first)
    assert.equal(idOf(await start(body,actors.owner,key)),id)
    await Promise.all([worker().runOnce(projectId),worker().runOnce(projectId)])
    assert.equal(calls,1)
    const [invocation]=await model(id)
    assert.equal(invocation.status,'succeeded')
    assert.equal(invocation.provider,'stub')
    assert.deepEqual(invocation.usage,response.usage)
    assert.equal(invocation.requestId,response.requestId)
    const slot=await output(id)
    assert.equal(invocation.input.operationId,slot.operation_id)
    assert.equal(invocation.input.attempt,slot.attempt)
    const endpoint=f.root+'/workflows/executions/'+id+'/outputs/'+slot.output_id
    assert.equal((await f.call(actors.owner,endpoint+'/content')).data.value,response.text)
    assert.equal((await pool.query('SELECT count(*)::int n FROM asset_versions WHERE project_id=$1',[projectId])).rows[0].n,0)
    const promotion=await f.call(actors.owner,endpoint+'/promote','POST',{outputId:slot.output_id,name:'D2 stub output'})
    assert.equal(promotion.status,201,JSON.stringify(promotion.error))
    assert.equal(promotion.data.version.material.mock,true)
    assert.equal(promotion.data.sourceOutput.executionId,id)
  })
  await t.test('revocation after queue admission stops dispatch',async()=>{
    const id=idOf(await start(await setup(),actors.editor))
    await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])
    await worker().runOnce(projectId)
    assert.equal(calls,1)
    assert.deepEqual(await model(id),[])
    assert.deepEqual(await slots(id),[])
  })
  await t.test('cancellation before dispatch and timeout after dispatch do not publish or replay',async()=>{
    const id=idOf(await start(await setup()))
    const detail=await api.detail(projectId,id,actors.owner.user.id)
    await api.cancel(projectId,id,actors.owner.user.id,await session(actors.owner),detail.revision,randomUUID())
    await worker().runOnce(projectId)
    assert.equal(calls,1)
    assert.deepEqual(await slots(id),[])
    behavior=({signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
    const timed=idOf(await start(await setup()))
    await worker().runOnce(projectId)
    assert.equal((await model(timed))[0].status,'outcome_unknown')
    assert.equal(await output(timed),undefined)
    await worker().runOnce(projectId)
    assert.equal(calls,2)
    behavior=async()=>response
  })
  await t.test('in-flight cancellation aborts the stub and retains the uncertain dispatch',async()=>{
    let entered
    const dispatched=new Promise(resolve=>{entered=resolve})
    behavior=({signal})=>new Promise((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
      entered()
    })
    const id=idOf(await start(await setup()))
    const running=worker().runOnce(projectId)
    try{
      await dispatched
      const detail=await api.detail(projectId,id,actors.owner.user.id)
      await api.cancel(projectId,id,actors.owner.user.id,await session(actors.owner),detail.revision,randomUUID())
    }finally{await running;behavior=async()=>response}
    assert.equal(calls,3)
    assert.equal((await model(id))[0].status,'outcome_unknown')
    assert.equal(await output(id),undefined)
  })
  await t.test('a second LLM node in the same Run cannot dispatch',async()=>{
    const id=idOf(await start(await setup(true)))
    await worker().runOnce(projectId)
    assert.equal(calls,4)
    assert.equal((await model(id)).length,1)
  })
  await t.test('durable result recovers after lost worker without a second call',async()=>{
    const id=idOf(await start(await setup()))
    const w=worker()
    const commit=w.state.commit.bind(w.state)
    const {WorkflowLeaseLost}=await import('../server/src/modules/workflow-runtime/state.ts')
    w.state.commit=async(...args)=>{
      if(args[3]?.text===response.text)throw new WorkflowLeaseLost()
      return commit(...args)
    }
    await w.runOnce(projectId)
    assert.equal(calls,5)
    assert.equal(await output(id),undefined)
    assert.equal((await model(id))[0].status,'succeeded')
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE execution_id=$1",[id])
    await worker().runOnce(projectId)
    assert.equal(calls,5)
    assert.ok(await output(id))
    assert.equal((await model(id)).length,1)
  })
  await t.test('expired worker with an unresolved dispatch records unknown and never sends again',async()=>{
    const id=idOf(await start(await setup()))
    const {registry:crashRegistry,executors:crashExecutors}=createD2TextTestRuntime('test',provider,{...policy,dispatchLimit:6})
    assert.ok(crashRegistry.resolve('ai.text.generate@1',1,'forge-workflow-d2-stub-v1'))
    const w=new WorkflowScheduler(pool,{executors:crashExecutors})
    const originalCommit=w.state.commit.bind(w.state)
    const {WorkflowLeaseLost}=await import('../server/src/modules/workflow-runtime/state.ts')
    w.state.commit=async(...args)=>{
      if(args[4]==='outcome_unknown')throw new WorkflowLeaseLost()
      return originalCommit(...args)
    }
    behavior=async()=>{throw new Error('Unconfirmed upstream outcome')}
    try{await w.runOnce(projectId)}finally{behavior=async()=>response}
    assert.equal(calls,6)
    assert.equal((await model(id))[0].status,'pending')
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE execution_id=$1",[id])
    await worker().runOnce(projectId)
    const [invocation]=await model(id)
    assert.equal(invocation.status,'outcome_unknown')
    assert.equal(invocation.error,'outcome_unknown')
    assert.equal(await output(id),undefined)
    assert.equal(calls,6)
  })
  await t.test('project dispatch quota persists across workers',async()=>{
    const id=idOf(await start(await setup()))
    await worker().runOnce(projectId)
    assert.equal(calls,6)
    assert.deepEqual(await model(id),[])
    assert.equal(await output(id),undefined)
  })
})
