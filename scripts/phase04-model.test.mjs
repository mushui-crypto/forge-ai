import test from 'node:test'
import assert from 'node:assert/strict'
import {createDefinition,createRun,orderedNodes,regenerate,retryNode,reviewRun,tick,validStore,initialStore} from '../src/phase04/model.ts'

const advance=(run,predicate)=>{for(let i=0;i<100&&!predicate(run);i++)run=tick(run);assert.ok(predicate(run),'run did not reach expected state');return run}
test('connected run uses a definition snapshot and pauses for review',()=>{
 const definition=createDefinition();let run=createRun(definition);assert.ok(run);definition.nodes[0].name='later edit';assert.notEqual(run.definition.nodes[0].name,definition.nodes[0].name)
 run=advance(run,r=>r.status==='Waiting for Review');assert.equal(run.nodeRuns.filter(n=>n.status==='Completed').length,4)
 const returned=reviewRun(run,false,'调整轮廓');assert.equal(returned.status,'Needs Revision');assert.equal(returned.review.comment,'调整轮廓')
 run=regenerate(returned,'更清晰的轮廓');run=advance(run,r=>r.status==='Waiting for Review');assert.equal(run.overrides.generation,'更清晰的轮廓')
 run=reviewRun(run,true,'通过');run=advance(run,r=>r.status==='Completed');assert.ok(run.outputAssetId);assert.equal(run.review.status,'approved');assert.equal(run.reviews.length,2);assert.equal(run.reviews[0].comments,'调整轮廓');assert.ok(run.reviews[0].nodeRunId)
})
test('invalid cycles are rejected, a failed node can be retried',()=>{
 const d=createDefinition();const cycle={...d,edges:[...d.edges,{id:'cycle',from:d.nodes.at(-1).id,to:d.nodes[0].id}]};assert.equal(orderedNodes(cycle),null);assert.equal(createRun(cycle),null)
 d.nodes[0].parameters.detail='[fail]';let run=createRun(d);run=advance(run,r=>r.status==='Failed');assert.equal(run.nodeRuns[0].attempts,1)
 run=retryNode(run,d.nodes[0].id);run=advance(run,r=>r.status==='Waiting for Review');assert.equal(run.nodeRuns[0].attempts,2)
})
test('storage validation rejects incomplete data before writing',()=>{
 const state=initialStore();assert.equal(validStore(state),true);assert.equal(validStore({...state,definitions:[{id:'broken',nodes:[],edges:[]}]}),false)
})
