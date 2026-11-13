import {workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB, IDBObjectStore} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager} from '../src/infrastructure/database/database.ts'
import {createServiceLayer} from '../src/services/index.ts'
import {readWorkflowBinding} from '../src/infrastructure/repository/workflow-binding.ts'

const heldLocks=new Set()
const browserLocks={request:async(name,options,callback)=>{assert.equal(heldLocks.has(name),false,'non-reentrant Web Lock must not be reacquired');heldLocks.add(name);try{return await callback({name,mode:'exclusive'})}finally{heldLocks.delete(name)}}}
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

import {localConnectionPort} from '../src/app/service-access/connection-ports.ts'
import {createConnectionCoordinator,applyConnectionChange,browserConnectionJournal} from '../src/services/workflow/canvas-connections.ts'
import {validateWorkflowGraph,validateWorkflowDraft} from '../src/infrastructure/repository/workflow-graph.ts'

const unwrap=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.value}
const manifestNode=(id,type,parameters)=>{const m=workflowNodeRegistry.manifests.find(m=>m.typeId===type);return{id,type,parameters,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs}}
async function setup(services){
 const projectId=(await makeProject(services)).project.id
 const definition=unwrap(await services.workflow.createDefinition({projectId,actorId:'local-user',idempotencyKey:crypto.randomUUID(),schemaVersion:2,name:'Connections',nodes:[manifestNode('a','asset.text@1',{text:'source'}),manifestNode('b','ai.text.generate@1',{model:'mock-only'}),manifestNode('c','asset.text@1',{text:'another'})],edges:[]}))
 const canvas=unwrap(await services.canvas.create({projectId,actorId:'local-user',idempotencyKey:crypto.randomUUID()}));let revision=canvas.revision
 for(const [index,node] of definition.nodes.entries()){
  const object=unwrap(await services.canvas.saveObject({projectId,documentId:canvas.id,expectedRevision:revision++,actorId:'local-user',idempotencyKey:crypto.randomUUID(),object:{kind:'text',position:{x:index*300,y:40},size:{width:180,height:100},content:{text:node.id},references:[],source:{kind:'manual'}}}))
  unwrap(await services.canvas.bindWorkflowNode({projectId,documentId:canvas.id,expectedRevision:revision++,actorId:'local-user',idempotencyKey:crypto.randomUUID(),objectId:object.id,binding:{workflowDefinitionId:definition.id,definitionRevision:1,nodeId:node.id,bindingVersion:1}}))
 }
 const api={canvas:{...services.canvas,getDocument:services.canvas.get},workflow:services.workflow},port=localConnectionPort(api,projectId,canvas.id)
 const storage=new Map(),journal=browserConnectionJournal(port.scope,{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)})
 return{projectId,definition,port,journal,canvas,storage,coordinator:createConnectionCoordinator(port,journal)}
}
const edge=(definition,type='reference',from=0,to=1)=>({id:crypto.randomUUID(),relationType:type,from:{nodeId:definition.nodes[from].id,portId:type==='data'?'text':null},to:{nodeId:definition.nodes[to].id,portId:type==='data'?'prompt':null}})
const add=(definition,e=edge(definition))=>({definitionId:definition.id,before:null,after:e})

test('C02-02 Local creates all three relations, edits and deletes with stable IDs; Undo/Redo creates history',()=>fixture(async({services})=>{
 const f=await setup(services);let previous=null
 for(const type of ['reference','dependency','data']){
  const result=await f.coordinator.run(add(f.definition,edge(f.definition,type)));assert.equal(result.after.relationType,type)
  const canvas=await f.port.canvas();assert.equal(new Set(canvas.objects.map(o=>readWorkflowBinding(o).definitionRevision)).size,1)
  previous=result
 }
 const id=previous.after.id
 const updated=await f.coordinator.run({definitionId:f.definition.id,before:previous.after,after:{...previous.after,from:{...previous.after.from,nodeId:f.definition.nodes[2].id}}});assert.equal(updated.after.id,id)
 const removed=await f.coordinator.run({definitionId:f.definition.id,before:updated.after,after:null});assert.equal(removed.after,null)
 const restored=await f.coordinator.run({definitionId:f.definition.id,before:null,after:updated.after});assert.equal(restored.after.id,id)
 const latest=await f.port.definition(f.definition.id,7);assert.equal(latest.edges.length,3)
 assert.equal((await f.port.definition(f.definition.id,1)).edges.length,0)
 assert.equal(validateWorkflowGraph(f.definition).structurallyValid,false,'incomplete drafts cannot execute')
 assert.equal(validateWorkflowDraft(f.definition).structurallyValid,true)
}))

test('C02-02 rejects ports, cycles, duplicates, self edges, unbound endpoints and foreign Definition',()=>fixture(async({services})=>{
 const f=await setup(services),d=f.definition
 assert.throws(()=>applyConnectionChange(d,add(d,{...edge(d,'data'),to:{nodeId:d.nodes[1].id,portId:'missing'}})),/端口/)
 assert.throws(()=>applyConnectionChange(d,add(d,edge(d,'reference',0,0))),/自身/)
 const saved=await f.coordinator.run(add(d,edge(d,'dependency'))),now=await f.port.definition(d.id,2)
 assert.throws(()=>applyConnectionChange(now,add(d,edge(d,'dependency',1,0))),/循环/)
 assert.throws(()=>applyConnectionChange(now,add(d,{...saved.after,id:crypto.randomUUID()})),/已存在/)
 await assert.rejects(()=>f.coordinator.run(add(d,{...edge(d),to:{nodeId:'unbound',portId:null}})),/已绑定/)
 assert.throws(()=>applyConnectionChange(now,{...add(d),definitionId:'foreign'}),/Definition/)
}))

for(const stage of ['definition','preview','commit'])test(`C02-02 ${stage} failure keeps old Binding and resumes after journal reload without extra revisions`,()=>fixture(async({services})=>{
 const f=await setup(services),change=add(f.definition);let fail=true,saves=0
 const port={...f.port,save:async(...args)=>{saves++;if(stage==='definition'&&fail){fail=false;throw Error('network timeout')}return f.port.save(...args)},preview:async(...args)=>{if(stage==='preview'&&fail){fail=false;throw Error('preview failed')}return f.port.preview(...args)},commit:async(...args)=>{if(stage==='commit'&&fail){fail=false;throw Error('commit failed')}return f.port.commit(...args)}}
 const first=createConnectionCoordinator(port,f.journal)
 await assert.rejects(()=>first.run(change))
 assert.equal((await f.port.canvas()).objects[0].content.workflowBinding.definitionRevision,1)
 assert.ok(f.journal.read());const before=saves
 const resumed=createConnectionCoordinator(port,f.journal);await resumed.retry()
 assert.equal((await f.port.canvas()).objects[0].content.workflowBinding.definitionRevision,2)
 assert.equal(f.journal.read(),null);assert.equal(saves,before+(stage==='definition'?1:0))
 assert.equal((await services.workflow.listDefinitions({projectId:f.projectId})).value.items[0].revision,2)
}))

test('C02-02 lost Definition response and lost G02 response replay durable service receipts',()=>fixture(async({services})=>{
 for(const lost of ['definition','commit']){
  const f=await setup(services);let fail=true
  const port={...f.port,save:async(...args)=>{const value=await f.port.save(...args);if(lost==='definition'&&fail){fail=false;throw Error('lost response')}return value},commit:async(...args)=>{const value=await f.port.commit(...args);if(lost==='commit'&&fail){fail=false;throw Error('lost response')}return value}}
  await assert.rejects(()=>createConnectionCoordinator(port,f.journal).run(add(f.definition)))
  await createConnectionCoordinator(port,f.journal).retry()
  assert.equal((await f.port.canvas()).objects[0].content.workflowBinding.definitionRevision,2)
 }
}))

test('C02-02 concurrent Canvas revision conflict retries the same target; other Canvas stays pinned',()=>fixture(async({services})=>{
 const f=await setup(services),before=await f.port.canvas()
 const second=unwrap(await services.canvas.create({projectId:f.projectId,actorId:'local-user',idempotencyKey:crypto.randomUUID()}))
 const obj=unwrap(await services.canvas.saveObject({projectId:f.projectId,documentId:second.id,expectedRevision:1,actorId:'local-user',idempotencyKey:crypto.randomUUID(),object:{kind:'text',position:{x:0,y:0},size:{width:100,height:100},content:{text:'second'},references:[],source:{kind:'manual'}}}))
 unwrap(await services.canvas.bindWorkflowNode({projectId:f.projectId,documentId:second.id,expectedRevision:2,actorId:'local-user',idempotencyKey:crypto.randomUUID(),objectId:obj.id,binding:readWorkflowBinding(before.objects[0])}))
 let mutate=true
 const port={...f.port,preview:async input=>{if(mutate){mutate=false;unwrap(await services.canvas.apply({projectId:f.projectId,documentId:f.canvas.id,expectedRevision:before.document.revision,actorId:'local-user',idempotencyKey:crypto.randomUUID(),change:{upsert:[{...before.objects[0],position:{x:99,y:22}}],removeObjectIds:[]}}))}return f.port.preview(input)}}
 const c=createConnectionCoordinator(port,f.journal);await assert.rejects(()=>c.run(add(f.definition)));assert.equal(f.journal.read().targetRevision,2);await c.retry()
 assert.deepEqual((await f.port.canvas()).objects[0].position,{x:99,y:22})
 assert.equal(unwrap(await services.canvas.get({projectId:f.projectId,documentId:second.id})).objects[0].content.workflowBinding.definitionRevision,1)
}))

test('C02-02 duplicate clicks share one operation; scope change prevents G02 and keeps recovery',()=>fixture(async({services})=>{
 const f=await setup(services),change=add(f.definition);const a=f.coordinator.run(change),b=f.coordinator.run(change);assert.equal(a,b);await Promise.all([a,b])
 let active=true
 const port={...f.port,save:async(...args)=>{const saved=await f.port.save(...args);active=false;return saved}}
 await assert.rejects(()=>createConnectionCoordinator(port,f.journal,()=>active).run(add(f.definition,edge(f.definition,'dependency'))),/切换/)
 assert.equal(f.journal.read().targetRevision,3);assert.equal((await f.port.canvas()).objects[0].content.workflowBinding.definitionRevision,2)
 assert.notEqual(f.port.scope,JSON.stringify(['server','local-user',f.projectId,f.canvas.id]))
 await assert.rejects(()=>createConnectionCoordinator({...f.port,canEdit:false},f.journal).run(change),/只读/)
}))

test('C02-02 explicit upgrade reuses G02 without saving a Definition; missing node blocks atomically',()=>fixture(async({services})=>{
 const f=await setup(services)
 const next=unwrap(await services.workflow.saveDefinition({projectId:f.projectId,actorId:'local-user',idempotencyKey:'new-version',expectedRevision:1,definition:{...f.definition,name:'new version'}}))
 await f.coordinator.upgrade(f.definition.id,next.revision)
 assert.equal((await f.port.canvas()).objects[0].content.workflowBinding.definitionRevision,2)
 const removed=unwrap(await services.workflow.saveDefinition({projectId:f.projectId,actorId:'local-user',idempotencyKey:'removed-target',expectedRevision:2,definition:{...next,nodes:next.nodes.slice(0,1)}}))
 await assert.rejects(()=>f.coordinator.upgrade(f.definition.id,removed.revision),/无法升级/)
 assert.ok((await f.port.canvas()).objects.every(o=>o.content.workflowBinding.definitionRevision===2))
 assert.equal(f.journal.read().targetRevision,3)
}))

test('C02-02 Data rejects incompatible manifest types and occupied input; read-only runtime still rejects draft',()=>fixture(async({services})=>{
 const f=await setup(services),d=f.definition
 const image=manifestNode(d.nodes[2].id,'asset.image@1',{assetId:'fixture-image',versionId:'fixture-fixed'})
 assert.throws(()=>applyConnectionChange({...d,nodes:[...d.nodes.slice(0,2),image]},add(d,{...edge(d,'data',2,1),from:{nodeId:image.id,portId:'image'}})),/不兼容/)
 const saved=await f.coordinator.run(add(d,edge(d,'data'))),next=await f.port.definition(d.id,2)
 assert.throws(()=>applyConnectionChange(next,add(d,edge(d,'data',2,1))),/已有数据连接/)
 assert.equal(next.edges[0].id,saved.after.id)
 assert.equal(validateWorkflowGraph(d).executable,false)
}))

test('C02-02 journal corruption and storage failure cannot start a Definition write',()=>fixture(async({services})=>{
 const f=await setup(services);let writes=0
 const port={...f.port,save:async(...args)=>{writes++;return f.port.save(...args)}}
 const journal={read:()=>null,write:()=>{throw Error('quota exceeded')},clear:()=>{}}
 await assert.rejects(()=>createConnectionCoordinator(port,journal).run(add(f.definition)),/quota/);assert.equal(writes,0)
 const corrupt=browserConnectionJournal(port.scope,{getItem:()=>'{broken',setItem:()=>{},removeItem:()=>{}})
 await assert.rejects(()=>createConnectionCoordinator(port,corrupt).run(add(f.definition)));assert.equal(writes,0)
}))
