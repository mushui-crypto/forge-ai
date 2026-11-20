import {createConnectionCoordinator} from '../src/services/workflow/canvas-connections.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {createPostgresPool,migratePostgres,createPostgresRepositories} from '../server/src/persistence/postgres.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {createApiHandler} from '../server/src/api/router.ts'
import {createNodeRegistry,workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {definitionProjection,withoutCredentials} from '../server/src/modules/workflow-projection/response.ts'

try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{}
const sentinel='TEST_SECRET_DO_NOT_EXPOSE',credential='TEST_CREDENTIAL_NEVER_EXPOSE',origin='http://127.0.0.1:4173'
const config={environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:1024*1024,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}

test('C02-01 v2 controlled HTTP writes',async t=>{
 assert.ok(process.env.DATABASE_URL_TEST,'DATABASE_URL_TEST is required; G01 must not silently skip')
 const pool=createPostgresPool(process.env.DATABASE_URL_TEST,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
 const identity=new IdentityService(pool,config),repos=createPostgresRepositories(pool),projectId=randomUUID(),contextId=randomUUID(),at=new Date().toISOString()
 await repos.projects.save({id:projectId,name:'G01',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at})
 await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,description:'G01 context',visualStyle:'',constraints:[],createdAt:at})
 const actors={}
 for(const role of ['owner','editor','admin','viewer']){const actor=await identity.register(`g01-${role}-${randomUUID()}@forge.example`,'G01-Test-Password-42!','G01');actors[role]=actor;await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')",[randomUUID(),projectId,actor.user.id,role])}
 const registry=createNodeRegistry(workflowNodeRegistry.manifests.filter(m=>['asset.text@1','ai.text.generate@1'].includes(m.typeId)).map(m=>({...m,availability:'available',executable:true,executorId:'test.fake',adapterVersion:'test-v1'})));assert.equal(registry.ok,true)
 const api=createApiHandler(config,pool,{registry:registry.value,maxStarts:100}),server=createServer((req,res)=>void api(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)))
 const base=`http://127.0.0.1:${server.address().port}`,root=`/api/v1/projects/${projectId}`
 const call=async(role,path,method='GET',body,idempotencyKey=randomUUID())=>{const actor=actors[role];const response=await fetch(base+path,{method,headers:{origin,'content-type':'application/json',...(actor?{cookie:`forge_session=${encodeURIComponent(actor.token)}; forge_csrf=${encodeURIComponent(actor.csrfToken)}`} : {}),...(method==='GET'?{}:{'x-csrf-token':actor?.csrfToken??'','idempotency-key':idempotencyKey})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')}}
 const emptyCanvas=async()=>{
  // The create endpoint reuses the project's canvas, so reset its fixtures between scenarios.
  const created=await call('owner',root+'/canvases','POST',{})
  assert.equal(created.status,201,JSON.stringify(created.body))
  const path=root+'/canvases/'+created.body.data.id
  const current=await call('owner',path)
  assert.equal(current.status,200,JSON.stringify(current.body))
  const {document,objects}=current.body.data
  if(!objects.length)return document
  const reset=await call('owner',path,'PATCH',{expectedRevision:document.revision,upsert:[],deleteIds:objects.map(object=>object.id)})
  assert.equal(reset.status,200,JSON.stringify(reset.body))
  assert.deepEqual(reset.body.data.objects,[])
  return reset.body.data.document
 }
 const node=(id,type,parameters)=>{const m=workflowNodeRegistry.manifests.find(m=>m.typeId===type);return {id,type,parameters,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs}}
 const nodes=[node('a','asset.text@1',{text:'source'}),node('b','ai.text.generate@1',{model:'mock-only'})]
 const edges=[{id:'data',from:{nodeId:'a',portId:'text'},to:{nodeId:'b',portId:'prompt'},relationType:'data'},{id:'reference',from:{nodeId:'b',portId:null},to:{nodeId:'a',portId:null},relationType:'reference'},{id:'dependency',from:{nodeId:'a',portId:null},to:{nodeId:'b',portId:null},relationType:'dependency'}]
 const input={schemaVersion:2,name:'v2',nodes,edges}
 for(const role of ['admin','viewer'])await t.test(role+' rejects write',async()=>assert.equal((await call(role,root+'/workflows/definitions','POST',input)).status,404))
 const created=await call('owner',root+'/workflows/definitions','POST',input);assert.equal(created.status,201,JSON.stringify(created.body))
 const id=created.body.data.id,url=root+'/workflows/definitions/'+id
 assert.deepEqual(created.body.data.edges,edges)
 await t.test('v2 update preserves schema and historical edges',async()=>{
  const result=await call('editor',url,'PATCH',{expectedRevision:1,name:'updated'});assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.data.schemaVersion,2);assert.equal(result.body.data.revision,2)
  assert.deepEqual((await call('owner',url+'?revision=1')).body.data.edges,edges)
 })
 await t.test('Workflow outputs persist by port across copy, placement, rename and execution snapshots',async()=>{
  const definitions=root+'/workflows/definitions',outputs=[{nodeId:'a',portId:'text',name:' 中间产出 '},{nodeId:'b',portId:'text',name:'生成文本'}]
  const created=await call('owner',definitions,'POST',{...input,workflowOutputs:outputs})
  assert.equal(created.status,201,JSON.stringify(created.body))
  const stored=created.body.data,endpoint=definitions+'/'+stored.id
  const names=[{...outputs[0],name:'中间产出'},outputs[1]]
  assert.deepEqual(stored.workflowOutputs,names)
  assert.deepEqual(stored.edges,edges)
  assert.equal((await call('viewer',endpoint)).body.data.workflowOutputs,undefined)
  const copied=await call('owner',endpoint+'/copy','POST',{name:'Workflow copy',expectedRevision:1})
  assert.equal(copied.status,201,JSON.stringify(copied.body))
  assert.deepEqual(copied.body.data.workflowOutputs,names)
  const canvas=await emptyCanvas(),placement=root+'/canvases/'+canvas.id+'/workflow-placement'
  const place=(expectedCanvasRevision,x)=>call('owner',placement,'POST',{
   definitionId:stored.id,definitionRevision:1,expectedCanvasRevision,position:{x,y:120},
  })
  const firstPlacement=await place(canvas.revision,120)
  assert.equal(firstPlacement.status,200,JSON.stringify(firstPlacement.body))
  assert.equal(firstPlacement.body.data.definitionId,stored.id)
  const repeatedPlacement=await place(firstPlacement.body.data.document.revision,600)
  assert.equal(repeatedPlacement.status,200,JSON.stringify(repeatedPlacement.body))
  assert.notEqual(repeatedPlacement.body.data.definitionId,stored.id)
  assert.equal(repeatedPlacement.body.data.objects.length,nodes.length*2)
  const placedCopy=await call('owner',definitions+'/'+repeatedPlacement.body.data.definitionId)
  assert.deepEqual(placedCopy.body.data.workflowOutputs,names)
  const request={definitionId:stored.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
  const started=await call('owner',root+'/workflows/executions','POST',request)
  assert.equal(started.status,202,JSON.stringify(started.body))
  const runPath=root+'/workflows/executions/'+started.body.data.executionId
  const renamed=await call('owner',endpoint,'PATCH',{expectedRevision:1,name:'Renamed Workflow'})
  assert.equal(renamed.status,200,JSON.stringify(renamed.body));assert.deepEqual(renamed.body.data.workflowOutputs,names)
  const invalidOutput=await call('owner',endpoint,'PATCH',{expectedRevision:2,name:'Invalid port',workflowOutputs:[{...names[0],portId:'missing'}]})
  assert.equal(invalidOutput.status,422,JSON.stringify(invalidOutput.body))
  const changed=await call('owner',endpoint,'PATCH',{expectedRevision:2,name:'Renamed Workflow',workflowOutputs:[{...names[0],name:'中间产出新名称'}]})
  assert.equal(changed.status,200,JSON.stringify(changed.body));assert.deepEqual(changed.body.data.edges,edges)
  const cleared=await call('owner',endpoint,'PATCH',{expectedRevision:3,name:'Renamed Workflow',workflowOutputs:[]})
  assert.equal(cleared.status,200,JSON.stringify(cleared.body));assert.deepEqual(cleared.body.data.workflowOutputs,[])
  assert.deepEqual((await call('owner',endpoint+'?revision=1')).body.data.workflowOutputs,names)
  const run=await call('owner',runPath)
  assert.equal(run.status,200,JSON.stringify(run.body));assert.deepEqual(run.body.data.definition.workflowOutputs,names)
  assert.equal(run.body.data.execution.nodeCount,nodes.length)
 })
 await t.test('G02 PostgreSQL Preview/Commit, transaction rollback, idempotency, conflicts and history',async()=>{
  const makeObject=(canvasId,binding,index)=>({id:randomUUID(),projectId,documentId:canvasId,kind:'reference',position:{x:index*20,y:0},size:{width:10,height:10},content:{label:`preserve-${index}`,...(binding?{workflowBinding:binding}:{})},references:[],source:{kind:'workflow'},revision:1})
  const legacyDefinition=(definitionId,name,nodeId=randomUUID())=>({id:definitionId,projectId,revision:1,name,createdAt:at,nodes:[{id:nodeId,type:'generate',parameters:{mock:true}}],edges:[]}),secondId=randomUUID(),secondDefinition=legacyDefinition(secondId,'other definition');await repos.workflows.saveDefinition(projectId,secondDefinition,null)
  const missingId=randomUUID(),missingDef=legacyDefinition(missingId,'missing target node');await repos.workflows.saveDefinition(projectId,missingDef,null)
  const missingDef2={...missingDef,revision:2,nodes:[{...missingDef.nodes[0],id:randomUUID()}]};await repos.workflows.saveDefinition(projectId,missingDef2,1)
  const makeCanvas=async(bindings)=>{
   const doc=await emptyCanvas()
   const objects=bindings.map((binding,i)=>makeObject(doc.id,binding,i))
   const next={...doc,revision:doc.revision+1,objectIds:objects.map(o=>o.id),updatedAt:new Date().toISOString()}
   await repos.canvases.apply(projectId,next,objects,[],doc.revision)
   return{doc:next,objects}
  }
  const b=(definitionId,revision,nodeId)=>({workflowDefinitionId:definitionId,definitionRevision:revision,nodeId,bindingVersion:1}),mainBindings=created.body.data.nodes
  const single=await makeCanvas([b(id,1,mainBindings[0].id),b(secondId,1,secondDefinition.nodes[0].id)]),singlePath=root+`/canvases/${single.doc.id}`,singlePreviewPath=singlePath+'/workflow-binding-upgrades/preview',singleCommitPath=singlePath+'/workflow-binding-upgrades',request={definitionId:id,sourceRevision:1,targetRevision:2,expectedCanvasRevision:single.doc.revision}
  for(const role of ['owner','editor']){const preview=await call(role,singlePreviewPath,'POST',request);assert.equal(preview.status,200,JSON.stringify(preview.body));assert.equal(preview.body.data.allowed,true);assert.equal(preview.body.data.bindingCount,1)}
  const readBefore=await call('owner',singlePath);assert.deepEqual(readBefore.body.data.objects.map(o=>o.id).sort(),single.objects.map(o=>o.id).sort())
  const beforeDoc=readBefore.body.data.document
  const firstCommitKey='g02-single-commit-key',singleCommit=await call('owner',singleCommitPath,'POST',request,firstCommitKey);assert.equal(singleCommit.status,200,JSON.stringify(singleCommit.body));assert.equal(singleCommit.body.data.document.revision,beforeDoc.revision+1)
  const persisted=await call('owner',singlePath);assert.equal(persisted.body.data.document.revision,beforeDoc.revision+1);assert.deepEqual(persisted.body.data.objects.sort((a,b)=>a.content.label.localeCompare(b.content.label)).map(o=>o.content.workflowBinding?.definitionRevision??null),[2,1])
  const replay=await call('owner',singleCommitPath,'POST',request,firstCommitKey);assert.equal(replay.status,200);assert.deepEqual(replay.body.data,singleCommit.body.data)
  const keyConflict=await call('owner',singleCommitPath,'POST',{...request,targetRevision:1},firstCommitKey);assert.equal(keyConflict.status,409)
  const history=await call('owner',url+'?revision=1');assert.equal(history.status,200);assert.equal(history.body.data.revision,1);assert.deepEqual(history.body.data.edges,edges)

  const multi=await makeCanvas(mainBindings.slice(0,2).map((n,i)=>b(id,1,n.id))),multiPath=root+`/canvases/${multi.doc.id}`,multiPreview={...request,expectedCanvasRevision:multi.doc.revision},preview=await call('editor',multiPath+'/workflow-binding-upgrades/preview','POST',multiPreview);assert.equal(preview.status,200);assert.equal(preview.body.data.bindingCount,2)
  const changed={...multi.objects[0],position:{x:99,y:99}},mutation=await call('owner',multiPath,'PATCH',{expectedRevision:multi.doc.revision,upsert:[changed],deleteIds:[]});assert.equal(mutation.status,200)
  const stale=await call('editor',multiPath+'/workflow-binding-upgrades','POST',multiPreview);assert.equal(stale.status,409)
  const refreshed=await call('editor',multiPath+'/workflow-binding-upgrades/preview','POST',{...multiPreview,expectedCanvasRevision:multi.doc.revision+1});assert.equal(refreshed.status,200);assert.equal(refreshed.body.data.allowed,true)
  const triggerSuffix=randomUUID().replaceAll('-',''),functionName=`g02_fail_receipt_${triggerSuffix}`,triggerName=`g02_fail_receipt_trigger_${triggerSuffix}`
  await pool.query(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.service='ServerModeApi' AND NEW.operation_name='canvas.bindingRevisionUpgrade' THEN RAISE EXCEPTION 'G02 injected receipt failure'; END IF; RETURN NEW; END $$`)
  await pool.query(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON command_receipts FOR EACH ROW
    WHEN (NEW.project_id = '${projectId}') EXECUTE FUNCTION ${functionName}()`)
  const rollbackKey='g02-rollback-retry-key',fresh={...multiPreview,expectedCanvasRevision:multi.doc.revision+1},multiCommitPath=multiPath+'/workflow-binding-upgrades'
  let injected;try{injected=await call('owner',multiCommitPath,'POST',fresh,rollbackKey)}finally{await pool.query(`DROP TRIGGER IF EXISTS ${triggerName} ON command_receipts`);await pool.query(`DROP FUNCTION IF EXISTS ${functionName}()`)}assert.equal(injected.status,503,JSON.stringify(injected.body))
  const afterRollback=await call('owner',multiPath);assert.equal(afterRollback.body.data.document.revision,fresh.expectedCanvasRevision);assert.deepEqual(afterRollback.body.data.objects.map(o=>o.content.workflowBinding.definitionRevision),[1,1])
  const afterFailurePreview=await call('owner',multiPath+'/workflow-binding-upgrades/preview','POST',fresh);assert.equal(afterFailurePreview.status,200);assert.equal(afterFailurePreview.body.data.allowed,true)
  const recovered=await call('owner',multiCommitPath,'POST',fresh,rollbackKey);assert.equal(recovered.status,200,JSON.stringify(recovered.body));assert.equal(recovered.body.data.document.revision,fresh.expectedCanvasRevision+1);assert.deepEqual(recovered.body.data.objects.map(o=>o.content.workflowBinding.definitionRevision),[2,2])
  const afterSuccessPreview=await call('owner',multiPath+'/workflow-binding-upgrades/preview','POST',{...fresh,expectedCanvasRevision:fresh.expectedCanvasRevision+1});assert.equal(afterSuccessPreview.status,200);assert.equal(afterSuccessPreview.body.data.allowed,false)

  const mismatch=await makeCanvas([b(id,1,mainBindings[0].id)]),mismatchPath=root+`/canvases/${mismatch.doc.id}`,incompatible=await call('owner',mismatchPath+'/workflow-binding-upgrades/preview','POST',{definitionId:id,sourceRevision:2,targetRevision:2,expectedCanvasRevision:mismatch.doc.revision});assert.equal(incompatible.status,200);assert.equal(incompatible.body.data.allowed,false);assert.ok(incompatible.body.data.incompatibleObjectIds.includes(mismatch.objects[0].id))
  const missing=await makeCanvas([b(missingId,1,missingDef.nodes[0].id)]),missingPath=root+`/canvases/${missing.doc.id}`,missingRequest={definitionId:missingId,sourceRevision:1,targetRevision:2,expectedCanvasRevision:missing.doc.revision},missingPreview=await call('owner',missingPath+'/workflow-binding-upgrades/preview','POST',missingRequest);assert.equal(missingPreview.status,200);assert.equal(missingPreview.body.data.allowed,false);assert.deepEqual(missingPreview.body.data.missingNodeObjectIds,[missing.objects[0].id]);assert.equal((await call('owner',missingPath+'/workflow-binding-upgrades','POST',missingRequest)).status,422)
  const outsider=await call('owner',`/api/v1/projects/${randomUUID()}/canvases/${single.doc.id}/workflow-binding-upgrades/preview`,'POST',request);assert.equal(outsider.status,404)
  for(const role of ['admin','viewer'])assert.equal((await call(role,singleCommitPath,'POST',request)).status,404)
  const editorCanvas=await makeCanvas([b(id,1,mainBindings[1].id)]),editorPath=root+`/canvases/${editorCanvas.doc.id}`,editorRequest={...request,expectedCanvasRevision:editorCanvas.doc.revision};assert.equal((await call('editor',editorPath+'/workflow-binding-upgrades/preview','POST',editorRequest)).status,200);assert.equal((await call('editor',editorPath+'/workflow-binding-upgrades','POST',editorRequest)).status,200)
 })
 const empty=await emptyCanvas(),canvasId=empty.id,upgrade={definitionId:id,sourceRevision:1,targetRevision:2,expectedCanvasRevision:empty.revision},previewPath=root+`/canvases/${canvasId}/workflow-binding-upgrades/preview`,commitPath=root+`/canvases/${canvasId}/workflow-binding-upgrades`
 await t.test('G02 preview is read-only and commit requires canvas.write',async()=>{
  for(const role of ['owner','editor','admin','viewer']){const result=await call(role,previewPath,'POST',upgrade);assert.equal(result.status,200,`${role}: ${JSON.stringify(result.body)}`);assert.equal(result.body.data.allowed,false);assert.equal(result.body.data.edges,undefined)}
  const foreign=await call('owner',commitPath,'POST',{...upgrade,definitionId:randomUUID()});assert.equal(foreign.status,404)
  const other=await call('owner',`/api/v1/projects/${randomUUID()}/canvases/${canvasId}/workflow-binding-upgrades/preview`,'POST',upgrade);assert.equal(other.status,404)
  for(const role of ['admin','viewer'])assert.equal((await call(role,commitPath,'POST',upgrade)).status,404,role)
  for(const role of ['owner','editor'])assert.equal((await call(role,commitPath,'POST',upgrade)).status,422,role)
 })

 await t.test('stale revision rejected',async()=>assert.equal((await call('owner',url,'PATCH',{expectedRevision:1,name:'stale'})).status,409))
 await t.test('concurrent update has one winner',async()=>{const values=await Promise.all(['one','two'].map(name=>call('owner',url,'PATCH',{expectedRevision:2,name})));assert.deepEqual(values.map(x=>x.status).sort(),[200,409])})
 await t.test('invalid ports rejected',async()=>{const bad=structuredClone(input);bad.edges[0].from.portId='missing';assert.equal((await call('owner',root+'/workflows/definitions','POST',bad)).status,422)})
 await t.test('cycle rejected',async()=>{const bad=structuredClone(input);bad.edges.push({id:'cycle',from:{nodeId:'b',portId:null},to:{nodeId:'a',portId:null},relationType:'dependency'});assert.equal((await call('owner',root+'/workflows/definitions','POST',bad)).status,422)})
 await t.test('G01 summaries hide graph',async()=>{for(const role of ['admin','viewer']){const result=await call(role,url);assert.equal(result.body.data.kind,'summary');assert.equal(result.body.data.edges,undefined)}})
 await t.test('registry mismatch rejected',async()=>{const bad=structuredClone(input);bad.nodes[0].registryVersion='unknown';assert.equal((await call('owner',root+'/workflows/definitions','POST',bad)).status,422)})
 await t.test('incompatible data type rejected',async()=>{const bad=structuredClone(input);bad.nodes[0]=node('a','asset.image@1',{assetId:'image',versionId:'fixed'});bad.edges[0].from.portId='image';assert.equal((await call('owner',root+'/workflows/definitions','POST',bad)).status,422)})
 await t.test('cross project denied',async()=>assert.equal((await call('owner',`/api/v1/projects/${randomUUID()}/workflows/definitions/${id}`,'PATCH',{expectedRevision:3,name:'foreign'})).status,404))
 await t.test('HTTP server restart retains v2 and history',async()=>{const result=await call('owner',url);assert.equal(result.status,200);assert.equal(result.body.data.revision,3);assert.deepEqual(result.body.data.edges,edges);assert.equal((await call('owner',url+'?revision=1')).body.data.revision,1)})

 await t.test('C02-02 HTTP connection coordinator: durable Definition replay, G02 recovery, roles and stable history',async()=>{
  const created=await call('owner',root+'/workflows/definitions','POST',{schemaVersion:2,name:'C02 connections',nodes,edges:[]});assert.equal(created.status,201,JSON.stringify(created.body))
  const d=created.body.data,canvas=await emptyCanvas()
  const boundObjectIds=[]
  let canvasRevision=canvas.revision
  for(const [i,node] of d.nodes.entries()){
   const object={id:randomUUID(),projectId,documentId:canvas.id,kind:'text',position:{x:i*260,y:0},size:{width:180,height:100},content:{text:'visual'},references:[],source:{kind:'manual'},revision:1}
   boundObjectIds.push(object.id)
   assert.equal((await call('owner',root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:canvasRevision++,upsert:[object],deleteIds:[]})).status,200)
   assert.equal((await call('owner',root+'/canvases/'+canvas.id+'/workflow-bindings/'+object.id,'POST',{expectedRevision:canvasRevision++,workflowDefinitionId:d.id,definitionRevision:1,nodeId:node.id})).status,200)
  }
  const canvasPath=root+'/canvases/'+canvas.id,definitionPath=root+'/workflows/definitions/'+d.id
  const request=async(path,method='GET',body,key)=>{const r=await call('owner',path,method,body,key);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data}
  let lost=true,failCommit=true,savedCalls=0
  const port={scope:JSON.stringify(['server',actors.owner.user.id,projectId,canvas.id]),projectId,canvasId:canvas.id,canEdit:true,canvas:()=>request(canvasPath),definition:(id,rev)=>request(root+'/workflows/definitions/'+id+'?revision='+rev),save:async(definition,expectedRevision,key)=>{savedCalls++;const r=await request(definitionPath,'PATCH',{expectedRevision,schemaVersion:2,name:definition.name,nodes:definition.nodes,edges:definition.edges},key);if(lost){lost=false;throw Error('lost Definition response')}return r},preview:input=>request(canvasPath+'/workflow-binding-upgrades/preview','POST',input),commit:async(input,key)=>{if(failCommit){failCommit=false;throw Error('injected commit failure')}return request(canvasPath+'/workflow-binding-upgrades','POST',input,key)}}
  let pending=null;const journal={read:()=>pending,write:value=>{pending=structuredClone(value)},clear:()=>{pending=null}}
  const change={definitionId:d.id,before:null,after:{id:randomUUID(),from:{nodeId:d.nodes[0].id,portId:null},to:{nodeId:d.nodes[1].id,portId:null},relationType:'reference'}}
  await assert.rejects(()=>createConnectionCoordinator(port,journal).run(change),/lost/)
  await assert.rejects(()=>createConnectionCoordinator(port,journal).retry(),/commit/)
  assert.equal((await request(definitionPath)).revision,2);assert.equal(pending.targetRevision,2)
  assert.equal((await request(canvasPath)).objects[0].content.workflowBinding.definitionRevision,1)
  const committed=await createConnectionCoordinator(port,journal).retry();assert.equal(committed.after.id,change.after.id);assert.equal(savedCalls,2)
  const upgraded=(await request(canvasPath)).objects
  assert.deepEqual(upgraded.map(object=>object.id).sort(),boundObjectIds.sort())
  assert.ok(upgraded.every(object=>object.content.workflowBinding.workflowDefinitionId===d.id&&object.content.workflowBinding.definitionRevision===2))
  const c=createConnectionCoordinator(port,journal)
  await c.run({definitionId:d.id,before:committed.after,after:{...committed.after,relationType:'dependency'}})
  const updated=(await request(definitionPath)).edges[0];assert.equal(updated.id,change.after.id)
  await c.run({definitionId:d.id,before:updated,after:null})
  await c.run({definitionId:d.id,before:null,after:updated});assert.equal((await request(definitionPath)).edges[0].id,updated.id)
  assert.equal((await request(definitionPath+'?revision=1')).edges.length,0)
  for(const role of ['admin','viewer']){
   assert.equal((await call(role,definitionPath,'PATCH',{name:'forbidden',expectedRevision:5})).status,404)
   assert.equal((await call(role,definitionPath)).body.data.edges,undefined)
  }
  const payload={name:'idempotent',expectedRevision:5},key=randomUUID()
  const both=await Promise.all([call('editor',definitionPath,'PATCH',payload,key),call('editor',definitionPath,'PATCH',payload,key)])
  assert.deepEqual(both.map(r=>r.status),[200,200]);assert.equal(both[0].body.data.revision,6);assert.deepEqual(both[0].body.data,both[1].body.data)
  assert.equal((await call('owner',definitionPath,'PATCH',payload,key)).status,409,'actor cannot replay another actor receipt')
  assert.equal((await call('editor',definitionPath,'PATCH',{...payload,name:'different'},key)).status,409)
 })

})
