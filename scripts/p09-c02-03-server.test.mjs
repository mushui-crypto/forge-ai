import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {WorkflowPersistence} from '../server/src/modules/workflow-runtime/persistence.ts'

test('C02-03 Canvas → existing HTTP Runtime → independent Worker → PG', {timeout:180000},async t=>{
 const f=await executionFixture();t.after(()=>f.close());const {actors,call,root,pool}=f
 const d=await f.graph(),c=await f.canvas(d),body=f.body(d,c)
 const start=(b=body,key=randomUUID(),actor=actors.owner)=>call(actor,c.path,'POST',b,key)
 const detail=async(id,actor=actors.owner)=>{const r=await call(actor,root+'/workflows/executions/'+id);assert.equal(r.status,200,JSON.stringify(r.error));return r.data}
 const finished=(id,status)=>until(async()=>{const x=await detail(id);if(['succeeded','failed','cancelled','paused'].includes(x.execution.status)){assert.equal(x.execution.status,status);return x}return false},'Run '+status)
 let run
 await t.test('EX server preflight is read-only, selects v2 fixed graph and marks Simulation',async()=>{const before=(await pool.query('SELECT count(*) n FROM server_workflow_jobs')).rows[0].n;const r=await call(actors.owner,c.path+'/preflight','POST',body);assert.equal(r.status,200,JSON.stringify(r.error));assert.equal(r.data.mode,'simulation');assert.deepEqual(r.data.selectedNodeIds,['A','B','C']);assert.equal((await pool.query('SELECT count(*) n FROM server_workflow_jobs')).rows[0].n,before)})
 await t.test('EX four roles: Owner/Editor start, Admin/Viewer read but cannot execute',async()=>{for(const role of ['owner','editor','admin','viewer']){const caps=await call(actors[role],root+'/workflows/execution-capabilities');assert.equal(caps.status,200);assert.equal(caps.data.canExecute,['owner','editor'].includes(role));assert.equal(caps.data.runRetry,false);assert.equal(caps.data.nodeRetry,false);const p=await call(actors[role],c.path+'/preflight','POST',body);assert.equal(p.status,['owner','editor'].includes(role)?200:404)}for(const role of ['admin','viewer'])assert.equal((await start(body,randomUUID(),actors[role])).status,404)})
 await t.test('EX same-key concurrent start and response replay return exactly one correlated Run',async()=>{const key=randomUUID(),r=await Promise.all(Array.from({length:4},()=>start(body,key)));for(const x of r)assert.ok([200,202].includes(x.status),JSON.stringify(x.error));run=r[0].data.executionId;assert.equal(new Set(r.map(x=>x.data.executionId)).size,1);assert.equal((await start(body,key)).data.executionId,run);assert.equal((await start({...body,scope:{kind:'single',nodeIds:['A']}},key)).status,409);assert.equal((await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE execution_id=$1',[run])).rows[0].n,1)})
 await t.test('EX pending with Worker offline is not frontend success; history queries preserve revision',async()=>{const x=await detail(run);assert.equal(x.execution.status,'pending');assert.equal(x.workerActive,false);assert.equal(x.execution.definitionRevision,1);const h=await call(actors.owner,root+'/workflows/executions?definitionId='+d.id);assert.equal(h.status,200);assert.ok(h.data.items.some(x=>x.id===run));assert.equal((await detail(run)).execution.id,run)})
 await t.test('EX ordinary objects, missing nodes, mixed revisions and stale Canvas are rejected',async()=>{assert.equal((await start({...body,expectedCanvasRevision:1})).error.code,'CANVAS_REVISION_CONFLICT');const empty=await f.canvas(d,[]);assert.equal((await call(actors.owner,empty.path,'POST',f.body(d,empty))).error.code,'INVALID_WORKFLOW_BINDING');const missing=await f.canvas(d,['missing']);assert.equal((await call(actors.owner,missing.path+'/preflight','POST',f.body(d,missing))).error.code,'INVALID_WORKFLOW_BINDING');assert.equal((await start({...body,definitionRevision:99})).status,409)})
 await t.test('EX mixed binding revisions and preflight-to-start Canvas changes block atomically',async()=>{const mixed=await f.canvas(d);const object=mixed.objects[1];await f.repos.canvases.apply(f.projectId,{...mixed.document,revision:3},mixed.objects.map(o=>o.id===object.id?{...object,content:{...object.content,workflowBinding:{...object.content.workflowBinding,definitionRevision:2}}}:o),[],2);mixed.document.revision=3;const r=await call(actors.owner,mixed.path,'POST',f.body(d,mixed));assert.equal(r.error.code,'INVALID_WORKFLOW_BINDING');const fresh=await f.canvas(d);assert.equal((await call(actors.owner,fresh.path+'/preflight','POST',f.body(d,fresh))).status,200);await f.repos.canvases.apply(f.projectId,{...fresh.document,revision:3},fresh.objects,[],2);const before=(await pool.query('SELECT count(*) n FROM server_workflow_jobs')).rows[0].n;assert.equal((await call(actors.owner,fresh.path,'POST',f.body(d,fresh))).error.code,'CANVAS_REVISION_CONFLICT');assert.equal((await pool.query('SELECT count(*) n FROM server_workflow_jobs')).rows[0].n,before)})
 await t.test('EX cross-project/foreign Canvas access is rejected',async()=>{assert.equal((await call(actors.owner,`/api/v1/projects/${randomUUID()}/canvases/${c.document.id}/workflow-executions`,'POST',body)).status,404);assert.equal((await call(actors.owner,root+`/canvases/${randomUUID()}/workflow-executions`,'POST',body)).status,404)})
 const worker=await f.launch('worker')
 await t.test('EX Reference cycle adds no dependency; Data passes values; Dependency orders without values',async()=>{const x=await finished(run,'succeeded');assert.equal(x.nodes.length,3);const out=await call(actors.owner,root+`/workflows/executions/${run}/nodes`);assert.equal(out.data.items.find(n=>n.nodeId==='B').outputs.text,'AB');assert.equal(out.data.items.find(n=>n.nodeId==='C').outputs.text,'C');const attempts=(await pool.query('SELECT n.node_id,a.inputs,a.started_at,a.completed_at FROM workflow_node_attempts a JOIN workflow_node_runs n ON n.id=a.node_run_id WHERE a.execution_id=$1 ORDER BY a.started_at',[run])).rows;assert.equal(attempts[0].node_id,'A');assert.ok(new Date(attempts[2].started_at)>=new Date(attempts[1].completed_at))})
 await t.test('EX Admin/Viewer receive no sensitive output or Definition details',async()=>{for(const role of ['admin','viewer']){const x=await detail(run,actors[role]);assert.equal(x.definition,undefined);assert.equal(x.canCancel,false);const n=await call(actors[role],root+`/workflows/executions/${run}/nodes`);assert.ok(n.data.items.every(n=>!Object.hasOwn(n,'outputs')))}})
 await t.test('EX failure blocks downstream; no unsafe Run Retry or Node Retry',async()=>{const bad=await f.graph(['X','Y'],[['X','Y','data']],{X:{fail:true}}),canvas=await f.canvas(bad),r=await call(actors.owner,canvas.path,'POST',f.body(bad,canvas));assert.equal(r.status,202,JSON.stringify(r.error));const x=await finished(r.data.executionId,'failed');assert.equal(x.nodes.find(n=>n.nodeId==='X').status,'failed');assert.equal(x.nodes.find(n=>n.nodeId==='Y').status,'cancelled');const retry=await call(actors.owner,root+`/workflows/executions/${x.execution.id}/retry`,'POST',{expectedRevision:x.revision,reuseSuccessfulOutputs:false});assert.equal(retry.status,503);assert.equal((await call(actors.owner,root+`/workflows/executions/${x.execution.id}/nodes/${x.nodes[0].id}/retry`,'POST',{})).status,404)})
 await t.test('EX fixed old Binding still runs after new revision; other Canvas unchanged and old snapshot immutable',async()=>{const newer={...d,revision:2,name:'New revision',nodes:d.nodes.map(n=>({...n,parameters:{label:'NEW'}}))};await f.repos.workflows.saveDefinition(f.projectId,newer,1,{schemaVersion:2,registry:f.registry});const r=await start();assert.equal(r.status,202,JSON.stringify(r.error));await finished(r.data.executionId,'succeeded');const snap=(await pool.query('SELECT definition_snapshot FROM workflow_executions WHERE id=$1',[run])).rows[0].definition_snapshot;assert.equal(snap.revision,1);assert.equal(snap.nodes[0].parameters.label,'A');const bindings=await call(actors.owner,root+`/canvases/${c.document.id}/workflow-bindings`);assert.ok(bindings.data.bindings.every(b=>b.definitionRevision===1&&b.updateAvailable));const other=await f.canvas(newer);assert.equal((await call(actors.owner,other.path+'/preflight','POST',f.body(newer,other))).data.definitionRevision,2)})
 await t.test('EX owner/editor cancel boundaries and Worker acknowledgement',async()=>{const slow=await f.graph(['slow'],[],{slow:{delayMs:2000}}),canvas=await f.canvas(slow),r=await call(actors.owner,canvas.path,'POST',f.body(slow,canvas)),id=r.data.executionId;let x=await until(async()=>{const x=await detail(id);return x.execution.status==='running'?x:false},'running');assert.equal((await detail(id,actors.editor)).canCancel,false);assert.equal((await call(actors.editor,root+`/workflows/executions/${id}/cancel`,'POST',{expectedRevision:x.revision})).status,404);for(const role of ['admin','viewer'])assert.equal((await call(actors[role],root+`/workflows/executions/${id}/cancel`,'POST',{expectedRevision:x.revision})).status,404);const cancelled=await call(actors.owner,root+`/workflows/executions/${id}/cancel`,'POST',{expectedRevision:x.revision});assert.equal(cancelled.status,202);assert.equal(cancelled.data.cancelRequested,true);await finished(id,'cancelled');const editor=await call(actors.editor,canvas.path,'POST',f.body(slow,canvas));x=await until(async()=>{const current=await detail(editor.data.executionId,actors.editor);return current.execution.status==='running'?current:false},'editor running');assert.equal(x.canCancel,true);assert.ok([200,202].includes((await call(actors.editor,root+`/workflows/executions/${editor.data.executionId}/cancel`,'POST',{expectedRevision:x.revision})).status));await finished(editor.data.executionId,'cancelled')})
 await t.test('EX Worker interruption blocks uncertain dispatch without automatic replay',async()=>{await f.stop(worker);const slow=await f.graph(['wait'],[],{wait:{delayMs:3000}}),canvas=await f.canvas(slow),r=await call(actors.owner,canvas.path,'POST',f.body(slow,canvas)),id=r.data.executionId;const w=await f.launch('worker');await until(()=>w.messages.find(m=>m.event==='fake.start'&&m.executionId===id),'dispatch');w.kill('SIGKILL');await until(()=>w.signalCode==='SIGKILL','worker killed');await new Promise(r=>setTimeout(r,5200));await new WorkflowPersistence(pool).recoverExpired(f.projectId);const recovered=await detail(id);assert.equal(recovered.execution.status,'paused');assert.equal(recovered.recoveryState,'outcome_unknown');const next=await f.launch('worker');await new Promise(r=>setTimeout(r,200));assert.equal(next.messages.filter(m=>m.event==='fake.start'&&m.executionId===id).length,0);const retry=await call(actors.owner,root+`/workflows/executions/${id}/retry`,'POST',{expectedRevision:recovered.revision,reuseSuccessfulOutputs:false});assert.equal(retry.error.code,'OUTCOME_UNKNOWN');await f.stop(next)})
 await t.test('EX production composition keeps Fake capability disabled',async()=>{const prod=await f.launch('production-api'),port=prod.messages.find(m=>m.event==='ready').port;const response=await fetch(`http://127.0.0.1:${port}${c.path}/preflight`,{method:'POST',headers:{origin:'http://127.0.0.1:4173',cookie:actors.owner.cookie,'content-type':'application/json','x-csrf-token':actors.owner.csrfToken,'idempotency-key':randomUUID()},body:JSON.stringify(body)});assert.ok([422,503].includes(response.status));await f.stop(prod)})
 await t.test('EX no real outbound model calls; no asset commits or second execution system',async()=>{assert.equal(f.children.flatMap(c=>c.messages).filter(m=>m.event==='outbound.blocked').length,0);assert.equal((await pool.query('SELECT count(*)::int n FROM asset_versions')).rows[0].n,0)})
})

 test('Canvas input survives source deletion and executes without an AssetVersion', {timeout:30000},async t=>{
 const f=await executionFixture();t.after(()=>f.close());const {actors,call,root,pool}=f
 let canvasInputRun
 {
   const definition=await f.graph(['Input'],[])
   const canvas=await f.canvas(definition)
   const [target,source]=canvas.objects
   const canvasPath=root+'/canvases/'+canvas.document.id
   const linked={...source,content:{text:'original text'},references:[{objectId:target.id,
     workflowInput:{definitionId:definition.id,nodeId:'Input',portId:'in'}}]}
   const saved=await call(actors.owner,canvasPath,'PATCH',{expectedRevision:canvas.document.revision,upsert:[linked],deleteIds:[]})
   assert.equal(saved.status,200,JSON.stringify(saved.error))
   const command={...f.body(definition,canvas),expectedCanvasRevision:saved.data.document.revision}
   const preflight=await call(actors.owner,canvas.path+'/preflight','POST',command)
   assert.equal(preflight.status,200,JSON.stringify(preflight.error))
   const started=await call(actors.owner,canvas.path,'POST',command)
   assert.equal(started.status,202,JSON.stringify(started.error))
   canvasInputRun=started.data.executionId
   const frozen=await new WorkflowPersistence(pool).getSnapshot(f.projectId,canvasInputRun)
   assert.deepEqual(frozen.snapshot.canvasInputs,[{nodeId:'Input',portId:'in',objectId:source.id,value:'original text'}])
   const changed=await call(actors.owner,canvasPath,'PATCH',{expectedRevision:saved.data.document.revision,upsert:[],deleteIds:[source.id]})
   assert.equal(changed.status,200,JSON.stringify(changed.error))
 }
 await f.launch('worker')
 {
   assert.ok(canvasInputRun)
   await until(async()=>{const run=await call(actors.owner,root+'/workflows/executions/'+canvasInputRun);return run.data?.execution.status==='succeeded'},'frozen input run')
   const {rows}=await pool.query('SELECT inputs FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2',[f.projectId,canvasInputRun])
   assert.deepEqual(rows[0].inputs.in,['original text'])
 }
})

test('Canvas image is pinned at start and retained after deleting the source layer', {timeout:30000},async t=>{
 const {fakeRuntime}=await import('./lib/p09-b05-r1-fixture.mjs')
 const {createNodeRegistry}=await import('../src/infrastructure/repository/workflow-node-registry.ts')
 const base=fakeRuntime('test').manifest
 const manifest={...base,inputs:[{id:'image',name:'Image',direction:'input',dataType:'material.image@1',required:true}]}
 const registry=createNodeRegistry([manifest]).value
 const f=await executionFixture({apiManifests:[manifest]});t.after(()=>f.close())
 const {actors,call,root,pool,projectId}=f
 const definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'Image input',createdAt:new Date().toISOString(),
   nodes:[{id:'Image',type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,parameters:{label:'Image'},inputs:manifest.inputs,outputs:manifest.outputs}],edges:[]}
 await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
 const canvas=await f.canvas(definition)
 const [target,source]=canvas.objects
 const materialId=randomUUID(),uri='forge-material:///'+materialId,sha256='a'.repeat(64)
 await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,80,$6)',
   [materialId,projectId,uri,'test/'+materialId,sha256,{materialId,projectId,mediaType:'image/png',storageState:'verified'}])
 const canvasPath=root+'/canvases/'+canvas.document.id
 const linked={...source,kind:'image',content:{name:'Image source',material:{id:materialId,uri,mediaType:'image/png',mock:false}},
   references:[{objectId:target.id,workflowInput:{definitionId:definition.id,nodeId:'Image',portId:'image'}}]}
 const saved=await call(actors.owner,canvasPath,'PATCH',{expectedRevision:canvas.document.revision,upsert:[linked],deleteIds:[]})
 assert.equal(saved.status,200,JSON.stringify(saved.error))
 const command={...f.body(definition,canvas),expectedCanvasRevision:saved.data.document.revision}
 const started=await call(actors.owner,canvas.path,'POST',command)
 assert.equal(started.status,202,JSON.stringify(started.error))
 const removed=await call(actors.owner,canvasPath,'PATCH',{expectedRevision:saved.data.document.revision,upsert:[],deleteIds:[source.id]})
 assert.equal(removed.status,200,JSON.stringify(removed.error))
 const frozen=await new WorkflowPersistence(pool).getSnapshot(projectId,started.data.executionId)
 assert.deepEqual(frozen.snapshot.canvasInputs,[{nodeId:'Image',portId:'image',objectId:source.id,
   value:{kind:'material',materialId,sha256,byteLength:80,mediaType:'image/png',simulation:false}}])
 const pin=await pool.query("SELECT material_id FROM material_references WHERE project_id=$1 AND owner_type='workflow_execution' AND owner_id=$2",[projectId,started.data.executionId])
 assert.deepEqual(pin.rows,[{material_id:materialId}])
})
