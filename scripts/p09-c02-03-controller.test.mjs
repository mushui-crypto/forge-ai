import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {CanvasExecutionController,executionGroups} from '../src/services/workflow/canvas-execution.ts'
const binding={workflowDefinitionId:'d',definitionRevision:1,nodeId:'A',status:'valid',bindingVersion:1}
const command={definitionId:'d',definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[],expectedCanvasRevision:2}
function fixture(t,overrides={},data=new Map()){
 const counts={reads:0,starts:[],checks:0},storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
 const port={scope:'server:owner:project:canvas',bindings:async()=>[binding],capabilities:async()=>({canExecute:true,mode:'simulation',runRetry:false,nodeRetry:false}),history:async()=>{counts.reads++;return{items:[],nextCursor:null}},detail:async id=>({execution:{id,workflowId:'d',definitionRevision:1,status:'pending'},revision:1,canCancel:true,nodes:[]}),nodes:async()=>[],check:async c=>{counts.checks++;return{definitionId:c.definitionId,definitionRevision:c.definitionRevision,selectedNodeIds:['A'],mode:'simulation'}},start:async(c,k)=>{counts.starts.push({c,k});return{executionId:'run'}},cancel:async()=>({cancelRequested:true}),...overrides}
 const controller=new CanvasExecutionController(port,storage,100000);t.after(()=>controller.close());return{controller,port,storage,data,counts}
}
test('C02-03 groups only formal bindings; invalid, duplicate and mixed revisions block',()=>{
 assert.equal(executionGroups([]).length,0)
 assert.equal(executionGroups([binding,{...binding,nodeId:'B',updateAvailable:true}])[0].valid,true)
 for(const extra of [binding,{...binding,nodeId:'B',definitionRevision:2},{...binding,status:'node_removed'}])assert.equal(executionGroups([binding,extra])[0].valid,false)
})
test('C02-03 start requires matching preflight, and duplicate clicks share one command',async t=>{
 let resolve;const f=fixture(t,{start:(c,k)=>{f.counts.starts.push({c,k});return new Promise(r=>{resolve=r})}});await f.controller.open()
 await f.controller.start(command);assert.equal(f.counts.starts.length,0)
 await f.controller.check(command);await f.controller.start({...command,definitionRevision:2});assert.equal(f.counts.starts.length,0)
 const pending=f.controller.start(command);await f.controller.start(command);assert.equal(f.counts.starts.length,1)
 resolve({executionId:'run'});await pending;assert.equal(f.controller.state.executionId,'run');assert.equal(f.controller.state.pending,null)
})
test('C02-03 lost create response survives remount; explicit recovery uses original command key',async t=>{
 const data=new Map();let firstKey
 const first=fixture(t,{start:async(c,key)=>{firstKey=key;throw Object.assign(Error('lost'),{code:'NETWORK_ERROR',retryable:true})}},data);await first.controller.open();await first.controller.check(command);await first.controller.start(command);assert.ok(first.controller.state.pending);first.controller.close()
 const second=fixture(t,{},data);await second.controller.open();assert.equal(second.counts.starts.length,0);await second.controller.recover();assert.equal(second.counts.starts[0].k,firstKey);assert.deepEqual(second.counts.starts[0].c,command);assert.equal(second.controller.state.pending,null)
 assert.ok([...data.values()].every(v=>!v.includes('outputs')))
})
test('C02-03 definitive revision/binding errors clear only failed command; no auto start',async t=>{
 const f=fixture(t,{start:async()=>{throw Object.assign(Error('revision conflict'),{status:409,code:'CANVAS_REVISION_CONFLICT'})}});await f.controller.open();await f.controller.check(command);await f.controller.start(command);assert.equal(f.controller.state.pending,null);assert.match(f.controller.state.error,/revision/);assert.equal(f.controller.state.check,null)
})
test('C02-03 storage failure prevents any create; corrupt recovery data fails closed',async t=>{
 const f=fixture(t);f.storage.setItem=()=>{throw Error('quota')};await f.controller.open();await f.controller.check(command);await f.controller.start(command);assert.equal(f.counts.starts.length,0)
 const g=fixture(t,{},new Map([['forge.canvas.run.command:server:owner:project:canvas','{']]));await g.controller.open();await g.controller.check(command);await g.controller.start(command);assert.equal(g.counts.starts.length,0)
})
test('C02-03 account/project/Canvas scopes isolate recovery and late read responses',async t=>{
 let finish;const f=fixture(t,{bindings:()=>new Promise(resolve=>{finish=resolve})});const open=f.controller.open();f.controller.close();finish([binding]);await open;assert.equal(f.controller.state.groups.length,0)
 const data=new Map([['forge.canvas.run.command:other-user',JSON.stringify({key:'foreign',command})]]),g=fixture(t,{},data);await g.controller.open();assert.equal(g.controller.state.pending,null)
})
test('C02-03 polling coalesces overlapping reads and aborts on close',async t=>{
 let finish,signal;const f=fixture(t,{bindings:s=>{signal=s;return new Promise(resolve=>{finish=resolve})}});const open=f.controller.open();assert.equal(f.controller.refresh(),f.controller.refresh());f.controller.close();assert.equal(signal.aborted,true);finish([binding]);await open;assert.equal(f.counts.reads,0)
})
test('C02-03 history recovery reads existing Run without creating one; node data stays authoritative',async t=>{
 const f=fixture(t,{history:async()=>({items:[{id:'old',workflowId:'d',definitionRevision:1,status:'failed'}],nextCursor:null}),nodes:async()=>[{id:'node',nodeId:'A',status:'failed',error:'definitive'}]});await f.controller.open();assert.equal(f.controller.state.executionId,'old');assert.equal(f.controller.state.detail.nodes[0].status,'failed');assert.equal(f.counts.starts.length,0)
})
test('catalog selection reads the chosen workflow even when it has no canvas binding',async t=>{
 const f=fixture(t,{
  history:async id=>({items:[{id,workflowId:id}],nextCursor:null}),
  detail:async id=>({execution:{id,workflowId:id,status:'succeeded'},nodes:[]}),
 })
 await f.controller.open()
 assert.equal(f.controller.state.detail.execution.workflowId,'d')
 f.controller.selectDefinition('unbound',true)
 assert.equal(f.controller.state.detail,null)
 await f.controller.refresh()
 assert.equal(f.controller.state.detail.execution.workflowId,'unbound')
 assert.deepEqual(f.controller.state.groups.map(group=>group.id),['d'])
 f.controller.selectDefinition('d',true)
 await f.controller.refresh()
 assert.equal(f.controller.state.detail.execution.workflowId,'d')
})
test('C02-03 cancellation request stays running until authoritative Worker result',async t=>{
 const f=fixture(t);await f.controller.open();f.controller.selectRun('run');await f.controller.refresh();await f.controller.cancel();assert.equal(f.controller.state.detail.execution.status,'pending');assert.equal(f.controller.state.busy,false)
})
test('C02-03 cancellation retries once with the latest execution revision',async t=>{
 let reads=0,cancels=[]
 const f=fixture(t,{
  detail:async id=>{reads++;return{execution:{id,workflowId:'d',definitionRevision:1,status:'running'},revision:reads===1?1:2,canCancel:true,cancelRequested:false,nodes:[]}},
  cancel:async(id,revision,key)=>{cancels.push({id,revision,key});if(cancels.length===1)throw Object.assign(Error('stale revision'),{code:'REVISION_CONFLICT',status:409});return{cancelRequested:true}},
 })
 await f.controller.open();f.controller.selectRun('run');await f.controller.refresh();await f.controller.cancel()
 assert.deepEqual(cancels,[{id:'run',revision:1,key:'cancel:run'},{id:'run',revision:2,key:'cancel:run:latest'}])
 assert.equal(f.controller.state.error,'');assert.equal(f.controller.state.busy,false)
})
test('C02-03 read permissions clear sensitive state and forbid startup/cancel',async t=>{
 const f=fixture(t,{capabilities:async()=>({canExecute:false,mode:'runtime'})});await f.controller.open();await f.controller.check(command);await f.controller.start(command);assert.equal(f.counts.starts.length,0)
 f.port.detail=async()=>{throw Object.assign(Error('forbidden'),{status:403})};f.controller.selectRun('run');await f.controller.refresh();assert.equal(f.controller.state.detail,null);assert.equal(f.controller.state.canExecute,false)
})
test('C02-03 history pagination remains after polling refresh',async t=>{
 const f=fixture(t,{history:async(_id,cursor)=>cursor?{items:[{id:'older'}],nextCursor:null}:{items:[{id:'new'}],nextCursor:'page2'}});await f.controller.open();await f.controller.more();assert.equal(f.controller.state.history.length,2);await f.controller.refresh();assert.equal(f.controller.state.history.length,2)
})
test('C02-03 transient unavailable query preserves error and backs off without overlapping requests',async t=>{
 let calls=0;const f=fixture(t,{bindings:async()=>{calls++;throw Object.assign(Error('offline'),{retryable:true})}});await f.controller.open();await delay(15);assert.equal(calls,1);assert.match(f.controller.state.error,/offline/);f.controller.close();await delay(10);assert.equal(calls,1)
})
