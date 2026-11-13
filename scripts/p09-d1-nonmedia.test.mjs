// D1 non-media evidence only. Reuses the real PG/API fixture; no media or asset writes.
import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {config} from './lib/p09-b05-r1-fixture.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {WorkflowStateRepository} from '../server/src/modules/workflow-runtime/state.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {createFakeExecutor,NodeExecutorRegistry} from '../server/src/modules/workflow-runtime/executor.ts'
import {outputCanonical,readCommittedInlineOutputs} from '../server/src/modules/workflow-runtime/outputs.ts'
import {queueKnownOutputRecovery} from '../server/src/modules/workflow-runtime/output-recovery.ts'

const port=(id,dataType,multiple=false)=>({id,name:id,direction:'output',dataType,required:true,...(multiple?{multiple:true}:{})})
const textAtBytes=n=>'界'.repeat(Math.floor((n-2)/3))+'x'.repeat((n-2)%3)
const MiB=1024*1024
const cases=[
  ['empty text',[port('value','text@1')],{value:''}],
  ['Boolean false',[port('value','boolean@1')],{value:false}],
  ['Boolean true',[port('value','boolean@1')],{value:true}],
  ['JSON null',[port('value','json@1')],{value:null}],
  ['nested JSON',[port('value','json@1')],{value:{z:[null,false,'',{中文:[0,true,{a:[] }]}],a:{empty:{}}}}],
  ['JSON array as a single value',[port('value','json@1')],{value:[null,false,['nested'],{n:0}]}],
  ['multiple Text',[port('value','text@1',true)],{value:['','中文','last']}],
  ['multiple Boolean',[port('value','boolean@1',true)],{value:[false,true,false]}],
  ['multiple JSON preserves array items',[port('value','json@1',true)],{value:[[1,2],null,{a:[false]},false,'']}],
  ['empty multiple',[port('value','json@1',true)],{value:[]}],
  ['mixed ports',[port('text','text@1'),port('flag','boolean@1'),port('json','json@1')],{text:'',flag:false,json:null}],
  ['optional missing port',[{...port('optional','json@1'),required:false},port('value','boolean@1')],{value:false}],
  ['1 MiB UTF-8 item equality',[port('value','text@1')],{value:textAtBytes(MiB)}],
  ['4 MiB batch equality',[port('value','text@1',true)],{value:Array(4).fill(textAtBytes(MiB))}],
  ['64 slots equality',[port('value','boolean@1',true)],{value:Array.from({length:64},(_,i)=>i%2===0)}],
]

test('D1 non-media real PG commit, HTTP read and durable recovery',{timeout:180000},async t=>{
  const f=await executionFixture();t.after(()=>f.close())
  const {pool,projectId,actors,root,call}=f
  const identity=new IdentityService(pool,config)
  const token=decodeURIComponent(actors.owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1])
  const session=await identity.authenticate(token)
  async function fixture(schema,outputs){
    const manifest={...f.manifest,typeId:'test.d1.nonmedia@1',inputs:[],outputs:schema}
    const registryResult=createNodeRegistry([manifest]);assert.equal(registryResult.ok,true)
    const registry=registryResult.value,at=new Date().toISOString()
    const definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'D1 non-media',createdAt:at,nodes:[{id:'A',type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,parameters:{label:'A'},inputs:[],outputs:schema}],edges:[]}
    await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
    const api=new WorkflowExecutionApi(pool,identity,{registry,maxStarts:1000})
    const created=await api.create(projectId,actors.owner.user.id,session,randomUUID(),{definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
    const fake=createFakeExecutor(manifest,{outputs}),executors=new NodeExecutorRegistry(registry,[fake.executor]),workerId=`nonmedia-${randomUUID()}`
    const worker=new WorkflowScheduler(pool,{workerId,executors})
    const executionId=created.result.execution.id,node=created.result.execution.nodeRuns[0]
    return{worker,workerId,executors,fake,executionId,node,schema,outputs,path:`${root}/workflows/executions/${executionId}/outputs`}
  }
  async function dispatch(p){
    const job=await p.worker.queue.claim(p.workerId,projectId);assert.equal(job.execution_id,p.executionId)
    const binding=(await p.worker.queue.getSnapshot(projectId,p.executionId)).snapshot.executionPlan.bindings[0]
    await p.worker.state.begin(job,p.workerId,p.node.id,binding,{})
    const operationId=await p.worker.state.outputOperationId(job,p.node.id,1)
    const result=await p.fake.executor.execute({projectId,executionId:p.executionId,nodeRunId:p.node.id,attempt:1,operationId,fencingToken:String(job.fencing_token),parameters:{label:'A'},inputs:{},signal:new AbortController().signal})
    return{job,result}
  }
  async function verify(p){
    const rows=await readCommittedInlineOutputs(pool,projectId,p.executionId)
    assert.equal(rows.length,1);assert.equal(rows[0].legacy,false);assert.deepEqual(rows[0].outputs,p.outputs)
    const summary=await call(actors.owner,p.path);assert.equal(summary.status,200)
    assert.equal('outputs' in summary.data.items[0],false)
    const expected=p.schema.flatMap(s=>!(s.id in p.outputs)?[]:(s.multiple?p.outputs[s.id]:[p.outputs[s.id]]).map((value,itemIndex)=>({portId:s.id,itemIndex,value})))
    assert.equal(rows[0].slots.length,expected.length)
    for(const item of expected){
      const slot=rows[0].slots.find(s=>s.portId===item.portId&&s.itemIndex===item.itemIndex);assert.ok(slot)
      const content=await call(actors.owner,`${p.path}/${slot.outputId}/content`)
      assert.equal(content.status,200);assert.ok(Object.hasOwn(content.data,'value'));assert.deepEqual(content.data.value,item.value)
      assert.equal((await call(actors.viewer,`${p.path}/${slot.outputId}/content`)).status,404)
    }
    const state=await p.worker.state.read({project_id:projectId,execution_id:p.executionId})
    assert.equal(state.execution.status,'succeeded');assert.equal(state.attempts.length,1);assert.equal(state.attempts[0].state,'succeeded')
    assert.deepEqual(state.execution.nodeRuns[0].outputRefs,[])
    const op=(await pool.query('SELECT * FROM workflow_output_operations WHERE node_run_id=$1',[p.node.id])).rows[0]
    assert.equal(op.state,'published');assert.equal(op.staging_payload,null)
    assert.equal((await pool.query("SELECT count(*)::int n FROM command_receipts WHERE service='WorkflowOutput' AND idempotency_key=$1",[op.operation_id])).rows[0].n,1)
    assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_batches WHERE node_run_id=$1',[p.node.id])).rows[0].n,1)
    assert.equal(p.fake.calls.length,1)
    return{op,slots:rows[0].slots}
  }
  for(const [name,schema,outputs]of cases){
    await t.test(`${name}: commit and HTTP roundtrip`,async()=>{
      const p=await fixture(schema,outputs);await p.worker.runOnce(projectId);await verify(p)
    })
    await t.test(`${name}: durable recovery without re-execution`,async()=>{
      const p=await fixture(schema,outputs),{job,result}=await dispatch(p)
      await p.worker.state.stageInline(job,p.workerId,p.node.id,result.outputs)
      const before=(await pool.query('SELECT operation_id,manifest,original_attempt_token FROM workflow_output_operations WHERE node_run_id=$1',[p.node.id])).rows[0]
      assert.deepEqual(await readCommittedInlineOutputs(pool,projectId,p.executionId),[])
      assert.deepEqual((await call(actors.owner,p.path)).data.items,[])
      for(const entry of before.manifest.entries)assert.equal((await call(actors.owner,`${p.path}/${entry.outputId}/content`)).status,404)
      // Existing maintenance recovery; no terminal unknown revival, no second Runtime.
      await p.worker.state.finalize(job,p.workerId,'paused')
      const blocked=(await pool.query('SELECT a.state,o.state operation FROM workflow_node_attempts a JOIN workflow_output_operations o USING(project_id,node_run_id,attempt) WHERE a.node_run_id=$1',[p.node.id])).rows[0]
      assert.deepEqual(blocked,{state:'running',operation:'recovery_blocked'})
      assert.equal(await queueKnownOutputRecovery(pool,projectId,p.executionId,actors.owner.user.id),true)
      await Promise.all([new WorkflowScheduler(pool,{workerId:'nonmedia-recover-a',executors:p.executors}).runOnce(projectId),new WorkflowScheduler(pool,{workerId:'nonmedia-recover-b',executors:p.executors}).runOnce(projectId)])
      const after=await verify(p)
      assert.equal(after.op.operation_id,before.operation_id);assert.equal(after.op.original_attempt_token,before.original_attempt_token);assert.deepEqual(after.op.manifest,before.manifest)
      assert.deepEqual(after.slots.map(s=>s.outputId).sort(),before.manifest.entries.map(s=>s.outputId).sort())
      await assert.rejects(p.worker.state.commit(job,p.workerId,p.node.id,{late:'replacement'},null))
    })
  }
  for(const [name,schema,outputs]of [
    ['1 MiB plus one byte',[port('value','text@1')],{value:textAtBytes(MiB+1)}],
    ['4 MiB plus one byte',[port('value','json@1',true)],{value:[...Array(4).fill(textAtBytes(MiB)),0]}],
    ['65 slots',[port('value','boolean@1',true)],{value:Array(65).fill(false)}],
    ['missing required',[port('value','json@1')],{}],
    ['null is not Boolean',[port('value','boolean@1')],{value:null}],
    ['nested unsafe value',[port('value','json@1')],{value:{nested:{accessToken:'forbidden'}}}],
  ])await t.test(`${name}: reject before freeze and publication`,async()=>{
    // Aggregate overflow: four full items plus the one-byte JSON number 0.
    const p=await fixture(schema,outputs),{job,result}=await dispatch(p)
    const bytes=Object.values(outputs).flatMap(v=>schema[0].multiple?v:[v]).reduce((n,v)=>n+Buffer.byteLength(outputCanonical(v)),0)
    if(name==='1 MiB plus one byte')assert.equal(bytes,MiB+1)
    if(name==='4 MiB plus one byte')assert.equal(bytes,4*MiB+1)
    await assert.rejects(p.worker.state.stageInline(job,p.workerId,p.node.id,result.outputs),e=>(e.cause??e).classification==='output_validation')
    assert.equal((await pool.query('SELECT manifest_state FROM workflow_output_operations WHERE node_run_id=$1',[p.node.id])).rows[0].manifest_state,'open')
    assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_slots WHERE node_run_id=$1',[p.node.id])).rows[0].n,0)
    assert.deepEqual(await readCommittedInlineOutputs(pool,projectId,p.executionId),[])
    await p.worker.state.commit(job,p.workerId,p.node.id,null,'output_validation');await p.worker.state.finalize(job,p.workerId,'failed')
  })
  await t.test('PG publication failure after first slot rolls back; same frozen batch recovers',async()=>{
    const p=await fixture([port('a','boolean@1'),port('b','json@1')],{a:false,b:null}),{job,result}=await dispatch(p)
    await p.worker.state.stageInline(job,p.workerId,p.node.id,result.outputs)
    const frozen=(await pool.query('SELECT manifest FROM workflow_output_operations WHERE node_run_id=$1',[p.node.id])).rows[0].manifest
    await pool.query("CREATE FUNCTION d1_nonmedia_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected nonmedia publication failure'; END; $$")
    await pool.query('CREATE TRIGGER d1_nonmedia_fail AFTER INSERT ON workflow_output_slots FOR EACH ROW EXECUTE FUNCTION d1_nonmedia_fail()')
    try{await assert.rejects(p.worker.state.commit(job,p.workerId,p.node.id,p.outputs,null))}finally{await pool.query('DROP TRIGGER d1_nonmedia_fail ON workflow_output_slots');await pool.query('DROP FUNCTION d1_nonmedia_fail()')}
    assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_batches WHERE node_run_id=$1',[p.node.id])).rows[0].n,0)
    assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_slots WHERE node_run_id=$1',[p.node.id])).rows[0].n,0)
    assert.equal((await pool.query('SELECT state FROM workflow_node_attempts WHERE node_run_id=$1',[p.node.id])).rows[0].state,'running')
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[job.id])
    await new WorkflowScheduler(pool,{executors:p.executors}).runOnce(projectId)
    assert.deepEqual((await verify(p)).op.manifest,frozen)
  })
  await t.test('injected lost COMMIT acknowledgement reconciles original false/null batch',async()=>{
    const p=await fixture([port('flag','boolean@1'),port('value','json@1')],{flag:false,value:null}),{job,result}=await dispatch(p)
    await p.worker.state.stageInline(job,p.workerId,p.node.id,result.outputs)
    let lost=false
    const wrapped={query:pool.query.bind(pool),connect:async()=>{
      const client=await pool.connect()
      return new Proxy(client,{get(target,key){if(key==='query')return async(...args)=>{const result=await target.query(...args);if(args[0]==='COMMIT'&&!lost){lost=true;throw Error('Injected acknowledgement loss after real COMMIT')}return result};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
    }}
    await new WorkflowStateRepository(wrapped).commit(job,p.workerId,p.node.id,p.outputs,null)
    assert.equal(lost,true);await p.worker.state.finalize(job,p.workerId,'succeeded')
    const first=await verify(p)
    await p.worker.state.commit(job,p.workerId,p.node.id,p.outputs,null)
    const replay=await verify(p);assert.deepEqual(replay.slots,first.slots)
  })
  for(const [dataType,values]of [['text@1',['','中文']],['boolean@1',[false,true,false]],['json@1',[[1,2],null,{nested:[false]}]]]){
    await t.test(`${dataType}: downstream multiple input preserves items and order`,async()=>{
      const source={...f.manifest,typeId:'test.d1.source@1',inputs:[],outputs:[port('value',dataType,true)]}
      const target={...f.manifest,typeId:'test.d1.target@1',inputs:[{...port('in',dataType,true),direction:'input'}],outputs:[port('seen','json@1')]}
      const registryResult=createNodeRegistry([source,target]);assert.equal(registryResult.ok,true)
      const registry=registryResult.value,definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'D1 typed data edge',createdAt:new Date().toISOString(),nodes:[source,target].map((m,i)=>({id:String(i),type:m.typeId,nodeSchemaVersion:1,registryVersion:m.registryVersion,parameters:{label:String(i)},inputs:m.inputs,outputs:m.outputs})),edges:[{id:'typed-data',relationType:'data',from:{nodeId:'0',portId:'value'},to:{nodeId:'1',portId:'in'}}]}
      await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
      const api=new WorkflowExecutionApi(pool,identity,{registry,maxStarts:1000}),created=await api.create(projectId,actors.owner.user.id,session,randomUUID(),{definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
      const a=createFakeExecutor(source,{outputs:{value:values}}),b=createFakeExecutor(target,{transform:ctx=>({seen:ctx.inputs.in})})
      const worker=new WorkflowScheduler(pool,{executors:new NodeExecutorRegistry(registry,[a.executor,b.executor])})
      await worker.runOnce(projectId)
      assert.equal(a.calls.length,1);assert.equal(b.calls.length,1);assert.deepEqual(b.calls[0].inputs.in,values)
      const rows=await readCommittedInlineOutputs(pool,projectId,created.result.execution.id)
      assert.equal(rows.length,2);assert.deepEqual(rows.find(r=>Object.hasOwn(r.outputs,'seen')).outputs.seen,values)
      assert.equal((await worker.state.read(created.result.job)).execution.status,'succeeded')
    })
  }
  await t.test('evidence suite created no Assets, Versions, Materials or Invocations',async()=>{
    for(const table of ['assets','asset_versions','material_metadata','agent_invocations'])assert.equal((await pool.query(`SELECT count(*)::int n FROM ${table} WHERE project_id=$1`,[projectId])).rows[0].n,0)
  })
})
