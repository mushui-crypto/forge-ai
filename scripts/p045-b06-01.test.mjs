import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {readFileSync} from 'node:fs'
import {createRuntimeController} from '../src/app/bootstrap/runtime.ts'
import {projectView,canvasView,assetView,runView,workflowView,reviewView,exportView,projectCommand,resultState} from '../src/presentation/view-models.ts'
import {previewLegacyReset,resetLegacyMock,isLegacyMockKey} from '../src/app/dev-tools/legacy-reset.ts'
const browserLocks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
test('B06 runtime initializes once and production seed/reset are denied',async()=>{
 const runtime=createRuntimeController({factory:indexedDB,locks:browserLocks,databaseName:`forge-test-${crypto.randomUUID()}`}),a=runtime.initializeFresh(),b=runtime.initializeFresh();assert.equal(a,b);const result=await a;assert.equal(result.ok,true,JSON.stringify(result));assert.equal((await runtime.connectExisting()).value,result.value)
 const seed=await result.value.development.seed('SoulPact');assert.equal(seed.ok,false);assert.equal(seed.error.code,'READ_ONLY')
 const storage={length:1,key:()=> 'forge-demo-data-v1',removeItem:()=>{throw Error('must not run')}};assert.equal(previewLegacyReset(storage).error.code,'READ_ONLY');assert.equal(resetLegacyMock(storage,['forge-demo-data-v1']).error.code,'READ_ONLY');assert.equal(isLegacyMockKey('forge-canvas-v1-a'),true);assert.equal(isLegacyMockKey('other-app'),false)
})
test('B06 view models copy domain fields and map asynchronous results',()=>{
 assert.deepEqual(projectView({id:'p',name:'SoulPact',revision:1,updatedAt:'now'}),{id:'p',name:'SoulPact',revision:1,updatedAt:'now'})
 const data={document:{id:'d',projectId:'p',revision:1},objects:[{id:'o',kind:'text',position:{x:1,y:2},size:{width:3,height:4},references:[{assetId:'a'}]}]},vm=canvasView(data);vm.objects[0].position.x=9;assert.equal(data.objects[0].position.x,1)
 assert.equal(assetView({asset:{id:'a',projectId:'p',name:'a',currentVersionId:'v',revision:1},specification:{usage:'x',visualStyle:'y',revision:1},versions:[{id:'v',versionNumber:1,material:{mock:true}}]}).versions[0].label,'V1.0')
 assert.equal(runView({id:'r',taskId:'t',status:'running',runNumber:1,error:null}).status,'running');assert.equal(workflowView({id:'w',taskRunId:'r',status:'running',nodeRuns:[]}).runId,'r');assert.equal(reviewView({review:{id:'x',taskRunId:'r',status:'open'},actions:[]}).status,'open');assert.equal(exportView(null).fileAvailable,false)
 assert.equal(projectCommand({name:' A ',description:' D ',visualStyle:' V ',actorId:'u',idempotencyKey:'k'}).name,'A');assert.equal(resultState({ok:true,value:[]},v=>!v.length).status,'empty');assert.equal(resultState({ok:false,error:{code:'READ_ONLY',message:'readonly',retryable:false}}).status,'error')
})
test('B06 provider keeps components away from repository and IndexedDB imports',()=>{for(const path of ['src/app/providers/ServiceProvider.tsx','src/presentation/view-models.ts']){const text=readFileSync(path,'utf8');assert.doesNotMatch(text,/infrastructure\/repository|indexedDB|MaterialStorage/)}})
