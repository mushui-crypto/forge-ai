import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createRuntimeController} from '../src/app/bootstrap/runtime.ts'
import {defaultMockAdapter} from '../src/services/shared.ts'

const locks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const must=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result.value}
async function runtime(mockAdapter=defaultMockAdapter){const controller=createRuntimeController({factory:indexedDB,locks,databaseName:`e1-${crypto.randomUUID()}`,mockAdapter}),access=must(await controller.initializeFresh()),project=must(await access.project.create({actorId:'e1',idempotencyKey:'project',name:'SoulPact',context:{description:'A game project',visualStyle:'Industrial Creative',constraints:[]},gameSpec:null}));return{access,projectId:project.id}}
async function taskFor(f){return must(await f.access.agent.submitIntent({projectId:f.projectId,actorId:'e1',idempotencyKey:'task',intent:'Create a scout asset',initiator:'user',source:{kind:'manual'},assetVersionIds:[]}))}

test('formal Agent submit, plan confirmation and execution persist TaskRun, AssetVersion and source links',async()=>{
 const f=await runtime(),created=await taskFor(f),confirmed=must(await f.access.task.confirmPlan({projectId:f.projectId,actorId:'e1',idempotencyKey:'confirm',expectedRevision:created.plan.revision,taskId:created.task.id})),executed=must(await f.access.agent.executePlan({projectId:f.projectId,actorId:'e1',idempotencyKey:'execute',taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}}))
 assert.equal(confirmed.status,'confirmed');assert.equal(executed.run.status,'succeeded');assert.equal(executed.run.runNumber,1);assert.ok(executed.run.artifactRefs.some(ref=>ref.kind==='asset_version'))
 const task=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.equal(task.task.runIds.length,1);assert.equal(task.runs[0].status,'succeeded')
 const asset=must(await f.access.asset.details({projectId:f.projectId,assetId:executed.assetId}));assert.equal(asset.versions.length,1);assert.equal(asset.asset.source.taskId,created.task.id);assert.equal(asset.asset.source.taskRunId,executed.run.id)
})

test('failed execution keeps its Run; retry creates a new Run and one successful AssetVersion',async()=>{
 let shouldFail=true
 const adapter={createPlan:input=>defaultMockAdapter.createPlan(input),execute:async input=>{if(shouldFail){shouldFail=false;throw Error('injected Mock failure')}return defaultMockAdapter.execute(input)}}
 const f=await runtime(adapter),created=await taskFor(f),first=await f.access.agent.executePlan({projectId:f.projectId,actorId:'e1',idempotencyKey:'execute-run-1',taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}})
 assert.equal(first.ok,false);const failed=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.equal(failed.runs.length,1);assert.equal(failed.runs[0].status,'failed')
 const retry=must(await f.access.agent.executePlan({projectId:f.projectId,actorId:'e1',idempotencyKey:'execute-run-2',taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}}));assert.equal(retry.run.runNumber,2);assert.equal(retry.run.status,'succeeded')
 const history=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.deepEqual(history.runs.map(run=>run.status),['failed','succeeded']);const asset=must(await f.access.asset.details({projectId:f.projectId,assetId:retry.assetId}));assert.equal(asset.versions.length,1)
})

test('resuming after TaskRun creation reuses the same Run and creates one AssetVersion',async()=>{
 const f=await runtime(),created=await taskFor(f),confirmed=must(await f.access.task.confirmPlan({projectId:f.projectId,actorId:'e1',idempotencyKey:'confirm',expectedRevision:created.plan.revision,taskId:created.task.id})),executionKey=`agent-execute:${created.task.id}:run:1`
 const started=must(await f.access.agent.startConfirmed({projectId:f.projectId,actorId:'e1',idempotencyKey:`${executionKey}:run`,taskId:created.task.id,confirmedPlanRevision:confirmed.revision,assetVersionIds:[],budget:{amount:0,currency:'CNY',simulated:true}}));assert.equal(started.status,'running')
 const resumed=must(await f.access.agent.executePlan({projectId:f.projectId,actorId:'e1',idempotencyKey:executionKey,taskId:created.task.id,budget:{amount:0,currency:'CNY',simulated:true}}))
 assert.equal(resumed.run.id,started.id);assert.equal(resumed.run.runNumber,1);assert.equal(resumed.run.status,'succeeded');assert.equal(resumed.run.artifactRefs.filter(item=>item.kind==='asset_version').length,1)
 const history=must(await f.access.task.get({projectId:f.projectId,taskId:created.task.id}));assert.equal(history.runs.length,1);assert.equal(history.runs[0].id,started.id)
 const assets=must(await f.access.asset.list(f.projectId));assert.equal(assets.length,1);const output=must(await f.access.asset.details({projectId:f.projectId,assetId:assets[0].id}));assert.equal(output.versions.length,1)
})
