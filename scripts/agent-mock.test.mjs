import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createRuntimeController} from '../src/app/bootstrap/runtime.ts'
import {defaultMockAdapter} from '../src/services/shared.ts'

const locks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const must=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result.value}
async function setup(adapter=defaultMockAdapter){
 const controller=createRuntimeController({factory:indexedDB,locks,databaseName:'agent-formal-'+crypto.randomUUID(),mockAdapter:adapter}),access=must(await controller.initializeFresh()),project=must(await access.project.create({actorId:'formal-test',idempotencyKey:'project',name:'Project',context:{description:'Context',visualStyle:'Industrial Creative',constraints:[]},gameSpec:null}))
 return{access,projectId:project.id}
}
async function submit(f,key='task',intent='Mock task'){
 return must(await f.access.agent.submitIntent({projectId:f.projectId,actorId:'formal-test',idempotencyKey:key,intent,initiator:'user',source:{kind:'manual'},assetVersionIds:[]}))
}
test('formal Agent plan requires confirmation and records an immutable execution result',async()=>{
 const f=await setup(),created=await submit(f),record=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}))
 assert.equal(record.plan.status,'awaiting_confirmation');assert.equal(record.runs.length,0)
 const confirmed=must(await f.access.task.confirmPlan({projectId:f.projectId,actorId:'formal-test',idempotencyKey:'confirm',expectedRevision:record.plan.revision,taskId:created.task.id}))
 const output=must(await f.access.agent.executePlan({projectId:f.projectId,actorId:'formal-test',idempotencyKey:'execute',taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}}))
 assert.equal(confirmed.status,'confirmed');assert.equal(output.run.status,'succeeded');assert.ok(output.run.artifactRefs.some(ref=>ref.kind==='asset_version'))
})
test('formal plan cancellation does not create a TaskRun',async()=>{
 const f=await setup(),created=await submit(f),cancelled=must(await f.access.task.cancelPlan({projectId:f.projectId,actorId:'formal-test',idempotencyKey:'cancel-plan',expectedRevision:created.plan.revision,taskId:created.task.id}))
 assert.equal(cancelled.status,'cancelled');const task=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.equal(task.runs.length,0)
})
test('formal failed execution retains history and retry appends a new TaskRun',async()=>{
 let fails=true;const adapter={createPlan:input=>defaultMockAdapter.createPlan(input),execute:async input=>{if(fails){fails=false;throw Error('injected failure')}return defaultMockAdapter.execute(input)}},f=await setup(adapter),created=await submit(f),first=await f.access.agent.executePlan({projectId:f.projectId,actorId:'formal-test',idempotencyKey:'run-1',taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}})
 assert.equal(first.ok,false);let task=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.deepEqual(task.runs.map(run=>run.status),['failed'])
 const second=must(await f.access.agent.executePlan({projectId:f.projectId,actorId:'formal-test',idempotencyKey:'run-2',taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}}));assert.equal(second.run.runNumber,2);task=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.deepEqual(task.runs.map(run=>run.status),['failed','succeeded'])
})
test('formal submit is idempotent and tasks are isolated by Project ID',async()=>{
 const f=await setup(),first=await submit(f,'same','Same intent'),replay=await submit(f,'same','Same intent'),other=must(await f.access.project.create({actorId:'formal-test',idempotencyKey:'other',name:'Other',context:{description:'Other',visualStyle:'dark',constraints:[]},gameSpec:null}))
 assert.equal(first.task.id,replay.task.id);const scoped=must(await f.access.task.list({projectId:other.id}));assert.equal(scoped.items.length,0)
})
