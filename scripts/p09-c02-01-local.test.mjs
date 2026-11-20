import {workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB, IDBObjectStore} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager} from '../src/infrastructure/database/database.ts'
import {createServiceLayer} from '../src/services/index.ts'
import {readWorkflowBinding} from '../src/infrastructure/repository/workflow-binding.ts'

const browserLocks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const code=result=>result.ok?'OK':result.error.code
const context={description:'A compact action adventure about a lantern keeper.',visualStyle:'Industrial Creative; readable hand-painted game art.',constraints:['Keep silhouettes readable at 1280px.']}
const gameSpec={goal:'Explore the flooded archive.',platform:'PC',engine:'Web',rules:['Keep one active objective.'],assumptions:[]}
const specification={usage:'Character portrait',visualStyle:'Warm painted fantasy',target:{width:512,height:512,format:'png',engine:null},constraints:['Readable silhouette'],referenceAssetIds:[]}

async function fixture(run,{fault}={}){
 const manager=createLockManager({locks:browserLocks}),dbName=`forge-b04-${crypto.randomUUID()}`,db=new DatabaseManager(manager.guard,indexedDB,dbName),deps={db,locks:manager,browserLocks,now:()=>new Date().toISOString(),fault},services=createServiceLayer(deps)
 const initialized=await manager.withGlobalDirectoryLock(lock=>db.initialize(lock));assert.equal(code(initialized),'OK',JSON.stringify(initialized))
 try{await run({manager,db,deps,services,dbName})}finally{db.close()}
}
async function makeProject(services,name='SoulPact'){
 const result=await services.project.create({actorId:'b04-test',idempotencyKey:`project:${name}`,name,context,gameSpec});assert.equal(code(result),'OK',JSON.stringify(result));return result.value
}
async function saveMaterial(services,projectId,key,contents='generated mock material'){
 const saved=await services.asset.saveMaterial({projectId,actorId:'b04-test',idempotencyKey:key,bytes:new Blob([contents],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true});assert.equal(code(saved),'OK',JSON.stringify(saved));return saved.value
}
async function reopenServices(manager,deps,dbName){
 const db=new DatabaseManager(manager.guard,indexedDB,dbName),opened=await manager.withGlobalDirectoryLock(lock=>db.open(lock));assert.equal(code(opened),'OK',JSON.stringify(opened));return{db,services:createServiceLayer({...deps,db})}
}

test('C02 Local v2 create/update preserves typed edges, IDs, history and reload',()=>fixture(async({manager,db,deps,services,dbName})=>{
 const projectId=(await makeProject(services,'C02')).project.id
 const node=(id,type,parameters)=>{const m=workflowNodeRegistry.manifests.find(m=>m.typeId===type);return {id,type,parameters,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs}}
 const input={projectId,actorId:'test',idempotencyKey:'v2-create',schemaVersion:2,name:'v2',nodes:[node('a','asset.text@1',{text:'hello'}),node('b','ai.text.generate@1',{model:'mock-only'})],edges:[{id:'data',from:{nodeId:'a',portId:'text'},to:{nodeId:'b',portId:'prompt'},relationType:'data'},{id:'ref',from:{nodeId:'b',portId:null},to:{nodeId:'a',portId:null},relationType:'reference'},{id:'dep',from:{nodeId:'a',portId:null},to:{nodeId:'b',portId:null},relationType:'dependency'}],
  workflowOutputs:[{nodeId:'a',portId:'text',name:' 中间产出 '}]}
 const created=await services.workflow.createDefinition(input);assert.equal(code(created),'OK',JSON.stringify(created));const d=created.value
 assert.equal(d.schemaVersion,2);assert.notEqual(d.nodes[0].id,'a');assert.equal(d.edges[0].from.nodeId,d.nodes[0].id);assert.equal(d.edges[0].from.portId,'text')
 assert.deepEqual(d.workflowOutputs,[{nodeId:d.nodes[0].id,portId:'text',name:'中间产出'}])
 const {workflowOutputs,...definitionWithoutOutputs}=d
 const updated=await services.workflow.saveDefinition({projectId,actorId:'test',idempotencyKey:'v2-update',expectedRevision:1,definition:{...definitionWithoutOutputs,name:'updated'}});assert.equal(code(updated),'OK',JSON.stringify(updated));assert.deepEqual(updated.value.edges,d.edges)
 assert.deepEqual(updated.value.workflowOutputs,workflowOutputs)
 const old=await services.workflow.getDefinition({projectId,definitionId:d.id,revision:1});assert.deepEqual(old.value,d)
 const stale=await services.workflow.saveDefinition({projectId,actorId:'test',idempotencyKey:'stale',expectedRevision:1,definition:d});assert.equal(code(stale),'REVISION_CONFLICT')
 const bad=structuredClone(input);bad.idempotencyKey='invalid';bad.edges[0].from.portId='absent';assert.equal(code(await services.workflow.createDefinition(bad)),'VALIDATION_ERROR')
 const plan=await services.task.updatePlan({projectId,actorId:'test',idempotencyKey:'legacy-plan',taskId:'not-created',expectedRevision:1,steps:[],workflowSelection:{definitionId:d.id,revision:2}});assert.equal(code(plan),'UNSUPPORTED_SCHEMA')
 const duplicate=structuredClone(input);duplicate.idempotencyKey='duplicates';duplicate.nodes[1].id=duplicate.nodes[0].id;assert.equal(code(await services.workflow.createDefinition(duplicate)),'VALIDATION_ERROR')
 const legacy=await services.workflow.createDefinition({projectId,actorId:'test',idempotencyKey:'legacy',name:'legacy',nodes:[{id:'legacy-node',type:'generate',parameters:{mock:true}}],edges:[]});assert.equal(code(legacy),'OK');assert.equal((await services.workflow.getDefinition({projectId,definitionId:legacy.value.id,revision:1})).value.schemaVersion,undefined)
 db.close();const reopened=await reopenServices(manager,deps,dbName);try{
  const loaded=await reopened.services.workflow.getDefinition({projectId,definitionId:d.id,revision:2});assert.equal(code(loaded),'OK');assert.deepEqual(loaded.value.edges,d.edges);assert.deepEqual(loaded.value.workflowOutputs,workflowOutputs)
  const next=await reopened.services.workflow.saveDefinition({projectId,actorId:'test',idempotencyKey:'v2-remove-output',expectedRevision:2,definition:{...loaded.value,workflowOutputs:[]}})
  assert.equal(code(next),'OK',JSON.stringify(next));assert.deepEqual(next.value.workflowOutputs,[]);assert.deepEqual(next.value.edges,d.edges)
 }finally{reopened.db.close()}
}))

test('G02 Local preview is read-only; commit upgrades the complete binding group atomically and retries idempotently',()=>fixture(async({services})=>{
 const projectId=(await makeProject(services,'G02')).project.id
 const node=(id,type='asset.text@1')=>{const m=workflowNodeRegistry.manifests.find(x=>x.typeId===type);return{id,type,parameters:{text:'g02'},nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs}}
 const first=await services.workflow.createDefinition({projectId,actorId:'g02',idempotencyKey:'g02-def',schemaVersion:2,name:'G02',nodes:[node('a'),node('b')],edges:[]});assert.equal(code(first),'OK')
 const old=first.value, second=await services.workflow.saveDefinition({projectId,actorId:'g02',idempotencyKey:'g02-def-v2',expectedRevision:1,definition:{...old,nodes:[node(old.nodes[0].id),node(old.nodes[1].id)]}});assert.equal(code(second),'OK')
 const document=(await services.canvas.create({projectId,actorId:'g02',idempotencyKey:'g02-canvas'})).value
 let revision=document.revision
 for(const [i,n] of old.nodes.entries()){
  const obj=await services.canvas.saveObject({projectId,documentId:document.id,expectedRevision:revision,actorId:'g02',idempotencyKey:`g02-object-${i}`,object:{kind:'reference',position:{x:i*20,y:0},size:{width:10,height:10},content:{label:`keep-${i}`},references:[],source:{kind:'workflow',workflowDefinitionId:old.id,nodeId:n.id,nodeType:n.type}}});assert.equal(code(obj),'OK');revision=(await services.canvas.get({projectId,documentId:document.id})).value.document.revision
  const bound=await services.canvas.bindWorkflowNode({projectId,documentId:document.id,expectedRevision:revision,actorId:'g02',idempotencyKey:`g02-bind-${i}`,objectId:obj.value.id,binding:{workflowDefinitionId:old.id,definitionRevision:1,nodeId:n.id,bindingVersion:1}});assert.equal(code(bound),'OK');revision=(await services.canvas.get({projectId,documentId:document.id})).value.document.revision
 }
 const before=(await services.canvas.get({projectId,documentId:document.id})).value
 const args={projectId,documentId:document.id,definitionId:old.id,sourceRevision:1,targetRevision:2,expectedCanvasRevision:revision}
 const preview=await services.canvas.previewBindingRevisionUpgrade(args);assert.equal(code(preview),'OK');assert.equal(preview.value.allowed,true);assert.equal(preview.value.bindingCount,2)
 assert.deepEqual((await services.canvas.get({projectId,documentId:document.id})).value,before)
 const stale=await services.canvas.apply({projectId,documentId:document.id,expectedRevision:revision,actorId:'g02',idempotencyKey:'g02-intervening',change:{upsert:[{...before.objects[0],position:{x:5,y:0}}],removeObjectIds:[]}});assert.equal(code(stale),'OK')
 const rejected=await services.canvas.commitBindingRevisionUpgrade({...args,actorId:'g02',idempotencyKey:'g02-stale-commit'});assert.equal(code(rejected),'REVISION_CONFLICT')
 const latest=(await services.canvas.get({projectId,documentId:document.id})).value, fresh={...args,expectedCanvasRevision:latest.document.revision}
 const commitInput={...fresh,actorId:'g02',idempotencyKey:'g02-commit'},put=IDBObjectStore.prototype.put;let injected=true;IDBObjectStore.prototype.put=function(value,...rest){if(injected&&this.name==='canvas_documents'){injected=false;throw new DOMException('G02 injected commit failure','AbortError')}return put.call(this,value,...rest)}
 let failed;try{failed=await services.canvas.commitBindingRevisionUpgrade(commitInput)}finally{IDBObjectStore.prototype.put=put}
 assert.notEqual(code(failed),'OK');const afterFailure=(await services.canvas.get({projectId,documentId:document.id})).value;assert.deepEqual(afterFailure,latest)
 const committed=await services.canvas.commitBindingRevisionUpgrade(commitInput);assert.equal(code(committed),'OK');assert.equal(committed.value.document.revision,latest.document.revision+1)
 assert.deepEqual(committed.value.objects.map(o=>o.content.label),['keep-0','keep-1'])
 assert.deepEqual(committed.value.objects.map(o=>readWorkflowBinding(o)?.definitionRevision??null),[2,2],JSON.stringify(committed.value.objects))
 const replay=await services.canvas.commitBindingRevisionUpgrade({...fresh,actorId:'g02',idempotencyKey:'g02-commit'});assert.equal(code(replay),'OK');assert.equal(replay.value.document.revision,committed.value.document.revision)
 assert.equal((await services.workflow.getDefinition({projectId,definitionId:old.id,revision:1})).value.revision,1)
}))
