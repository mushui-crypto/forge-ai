// D1 prerequisites only. Existing storage fixtures are NOT Text Promotion evidence.
import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID,createHash} from 'node:crypto'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {config} from './lib/p09-b05-r1-fixture.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {createFakeExecutor,NodeExecutorRegistry} from '../server/src/modules/workflow-runtime/executor.ts'
import {outputDigest,readCommittedInlineOutputs} from '../server/src/modules/workflow-runtime/outputs.ts'
import {cleanupRetainedOutput} from '../server/src/modules/workflow-runtime/output-cleanup.ts'
import {queueKnownOutputRecovery} from '../server/src/modules/workflow-runtime/output-recovery.ts'
import {StorageService} from '../server/src/modules/storage/service.ts'
import {S3StorageAdapter} from '../server/src/modules/storage/provider.ts'
import {withTransaction} from '../server/src/persistence/postgres.ts'

test('D1 A prerequisites: trusted Text lineage and existing reference protection',{timeout:180000},async t=>{
 const f=await executionFixture();t.after(()=>f.close())
 const {pool,projectId,actors,root,call,repos}=f
 const identity=new IdentityService(pool,config),session=await identity.authenticate(decodeURIComponent(actors.owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1]))
 const storage=new S3StorageAdapter({endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket:`forge-a-gate-${randomUUID()}`,accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost']})
 const ownedKeys=new Set();t.after(async()=>{try{for(const key of ownedKeys)await storage.delete(key)}finally{storage.close()}})
 async function create({ids=['A'],edges=[],capability='local-mock',inputs=[],bindings=[],behaviors={}}={}){
  const manifest={...f.manifest,capability,inputs,outputs:[{id:'text',name:'text',direction:'output',dataType:'text@1',required:true}]}
  const registryResult=createNodeRegistry([manifest]);assert.equal(registryResult.ok,true)
  const registry=registryResult.value,definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'Narrative prerequisite',createdAt:new Date().toISOString(),nodes:ids.map(id=>({id,type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,parameters:{label:id},inputs,outputs:manifest.outputs})),edges:edges.map(([a,b],i)=>({id:`d${i}`,relationType:'dependency',from:{nodeId:a,portId:null},to:{nodeId:b,portId:null}}))}
  await repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
  const api=new WorkflowExecutionApi(pool,identity,{registry,maxStarts:1000}),body={definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:bindings,modelOverrides:[]}
  const fake=createFakeExecutor(manifest,{transform:ctx=>({text:`叙事：${ctx.parameters.label}`})}),execute=fake.executor.execute
  fake.executor.execute=async ctx=>{if(behaviors[ctx.parameters.label])return behaviors[ctx.parameters.label](ctx,execute);return execute(ctx)}
  const executors=new NodeExecutorRegistry(registry,[fake.executor]),workerId=`a-gate-${randomUUID()}`
  const created=await api.create(projectId,actors.owner.user.id,session,randomUUID(),body,randomUUID())
  return{api,body,definition,registry,fake,executors,workerId,worker:new WorkflowScheduler(pool,{workerId,executors}),created,executionId:created.result.execution.id,node:created.result.execution.nodeRuns[0]}
 }
 async function dispatch(p,node=p.node){
  const job=p.job??await p.worker.queue.claim(p.workerId,projectId);p.job=job
  const binding=(await p.worker.queue.getSnapshot(projectId,p.executionId)).snapshot.executionPlan.bindings.find(b=>b.nodeId===node.nodeId)
  await p.worker.state.begin(job,p.workerId,node.id,binding,{})
  return job
 }
 const slots=p=>pool.query('SELECT * FROM workflow_output_slots WHERE execution_id=$1 ORDER BY node_run_id,item_index',[p.executionId]).then(r=>r.rows)
 const path=(p,id)=>`${root}/workflows/executions/${p.executionId}/outputs${id?`/${id}/content`:''}`
 async function seedAsset({mock=false,materialId=randomUUID(),project=projectId}={}){
  const at=new Date().toISOString(),assetId=randomUUID(),versionId=randomUUID(),spec={id:randomUUID(),projectId:project,assetId,revision:1,usage:'existing fixture',visualStyle:'',target:{width:null,height:null,format:'txt',engine:null},constraints:[],referenceAssetIds:[],createdAt:at,updatedAt:at}
  const material={id:materialId,uri:`forge-material:///fixture/${materialId}`,mediaType:'text/plain',mock},source={kind:'manual'}
  const asset={id:assetId,projectId:project,name:'Existing domain fixture, not Promotion',type:'text',specificationId:spec.id,currentVersionId:versionId,source,revision:1,createdAt:at,updatedAt:at}
  const version={id:versionId,projectId:project,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,specificationSnapshot:spec,material,actualMetadata:{width:null,height:null,format:'txt',sizeBytes:5},source,changeNote:'isolated prerequisite fixture',createdAt:at}
  await repos.assets.save(project,asset,null);await repos.assetSpecifications.save(project,spec);await repos.assets.saveVersion(project,version)
  return{asset,version,material}
 }
 await t.test('fixed Text identity and full ledger lineage survive Definition revision and API process restart',async()=>{
  const p=await create();await p.worker.runOnce(projectId)
  const [s]=await slots(p),batch=(await pool.query('SELECT * FROM workflow_output_batches WHERE batch_id=$1',[s.batch_id])).rows[0],snap=(await pool.query('SELECT content_hash,payload FROM workflow_execution_snapshots WHERE execution_id=$1',[p.executionId])).rows[0]
  assert.equal(s.project_id,projectId);assert.equal(s.node_run_id,p.node.id);assert.equal(s.operation_id,batch.operation_id);assert.equal(s.attempt,1);assert.equal(s.value_digest,outputDigest('叙事：A'));assert.equal(batch.snapshot_digest,snap.content_hash);assert.equal(batch.definition_revision,1);assert.equal(batch.definition_id,p.definition.id);assert.equal(batch.simulation,true);assert.equal(s.simulation,true);assert.equal(s.material_id,null)
  const task=(await pool.query('SELECT payload FROM task_runs WHERE id=$1',[p.created.result.execution.taskRunId])).rows[0].payload
  assert.deepEqual(task.workflowExecutionIds,[p.executionId]);assert.equal(task.contextSnapshot.projectId,projectId)
  await repos.workflows.saveDefinition(projectId,{...p.definition,revision:2,name:'New head'},1,{schemaVersion:2,registry:p.registry})
  const before=(await call(actors.owner,path(p,s.output_id))).data
  await f.stop(f.children.find(c=>c.messages.some(m=>m.event==='ready'&&m.mode==='api')));await f.launch('api')
  assert.deepEqual((await call(actors.owner,path(p,s.output_id))).data,before);assert.deepEqual(await slots(p),[s]);assert.equal(p.fake.calls.length,1)
  for(const command of ["DELETE FROM workflow_output_batches WHERE batch_id=$1","UPDATE workflow_output_batches SET simulation=false WHERE batch_id=$1"])await assert.rejects(pool.query(command,[batch.batch_id]))
  await assert.rejects(pool.query('DELETE FROM workflow_output_slots WHERE output_id=$1',[s.output_id]))
  assert.equal(await cleanupRetainedOutput(pool,storage,batch.operation_id),false)
 })
 for(const terminal of ['failed','cancelled'])await t.test(`${terminal} Run preserves only the already committed successful node as a readable candidate`,async()=>{
  const p=await create({ids:['A','B'],edges:[['A','B']]});const job=await dispatch(p)
  await p.worker.state.commit(job,p.workerId,p.node.id,{text:'已提交的叙事'},null)
  const second=p.created.result.execution.nodeRuns.find(n=>n.nodeId==='B');await dispatch(p,second)
  await p.worker.state.commit(job,p.workerId,second.id,null,terminal==='failed'?'definitive':'cancelled');await p.worker.state.finalize(job,p.workerId,terminal)
  const before=(await pool.query('SELECT payload FROM workflow_executions WHERE id=$1',[p.executionId])).rows[0].payload
  const rows=await readCommittedInlineOutputs(pool,projectId,p.executionId);assert.equal(rows.length,1);assert.equal(rows[0].nodeRunId,p.node.id)
  const [s]=await slots(p);assert.equal((await call(actors.owner,path(p,s.output_id))).data.value,'已提交的叙事')
  assert.deepEqual((await pool.query('SELECT payload FROM workflow_executions WHERE id=$1',[p.executionId])).rows[0].payload,before);assert.equal(before.status,terminal)
  await assert.rejects(p.worker.state.commit(job,p.workerId,p.node.id,null,'definitive'));assert.equal((await slots(p)).length,1)
 })
 await t.test('staging, absent IDs, cross-Project IDs and old references after revocation cannot read Text',async()=>{
  const p=await create(),job=await dispatch(p);await p.worker.state.stageInline(job,p.workerId,p.node.id,{text:'unpublished'})
  const manifest=(await pool.query('SELECT manifest FROM workflow_output_operations WHERE node_run_id=$1',[p.node.id])).rows[0].manifest
  const id=manifest.entries[0].outputId
  assert.equal((await call(actors.owner,path(p,id))).status,404);assert.equal((await call(actors.owner,path(p,randomUUID()))).status,404)
  await p.worker.state.commit(job,p.workerId,p.node.id,{text:'unpublished'},null);await p.worker.state.finalize(job,p.workerId,'succeeded')
  const other=await call(actors.owner,'/api/v1/projects','POST',{name:'Other Project'});assert.equal(other.status,201)
  assert.equal((await call(actors.owner,path(p,id).replace(projectId,other.data.project.id))).status,404)
  assert.equal((await call(actors.editor,path(p,id))).status,200)
  await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])
  try{assert.equal((await call(actors.editor,path(p,id))).status,404)}finally{await pool.query("UPDATE project_memberships SET status='active' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])}
  for(const role of ['admin','viewer'])assert.equal((await call(actors[role],path(p,id))).status,404)
 })
 await t.test('unknown dispatch remains immutable, has no published candidate and is never executed again',async()=>{
  const p=await create(),job=await dispatch(p);await p.worker.state.commit(job,p.workerId,p.node.id,null,'outcome_unknown');await p.worker.state.finalize(job,p.workerId,'paused')
  assert.deepEqual(await slots(p),[]);assert.deepEqual(await readCommittedInlineOutputs(pool,projectId,p.executionId),[])
  assert.equal(await queueKnownOutputRecovery(pool,projectId,p.executionId,actors.owner.user.id),false)
  assert.equal(await p.worker.runOnce(projectId),false);assert.equal(p.fake.calls.length,0)
  await assert.rejects(pool.query("UPDATE workflow_node_attempts SET state='failed',completed_at=now() WHERE node_run_id=$1",[p.node.id]))
  assert.equal((await pool.query('SELECT state FROM workflow_node_attempts WHERE node_run_id=$1',[p.node.id])).rows[0].state,'outcome_unknown')
 })
 await t.test('definitive no-output failure publishes nothing and preserves failure evidence without model replay',async()=>{
  const p=await create(),job=await dispatch(p);await p.worker.state.commit(job,p.workerId,p.node.id,null,'output_validation');await p.worker.state.finalize(job,p.workerId,'failed')
  assert.deepEqual(await slots(p),[]);assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_batches WHERE execution_id=$1',[p.executionId])).rows[0].n,0)
  const op=(await pool.query('SELECT state,staging_payload FROM workflow_output_operations WHERE node_run_id=$1',[p.node.id])).rows[0];assert.equal(op.state,'retained');assert.equal(op.staging_payload,null)
  assert.equal(await p.worker.runOnce(projectId),false);assert.equal(p.fake.calls.length,0)
 })
 // Optional fixed input is supplied explicitly; graph validation rejects unconnected required ports.
 for(const mock of [false,true])await t.test(`fixed AssetVersion input mock=${mock} must propagate Simulation into Text operation/batch/slot`,async()=>{
  const a=await seedAsset({mock}),inputs=[{id:'asset',name:'asset',direction:'input',dataType:'asset-version@1',required:false}]
  const p=await create({capability:'server-tool',inputs,bindings:[{nodeId:'A',portId:'asset',assetId:a.asset.id,versionId:a.version.id}]});await p.worker.runOnce(projectId)
  const snap=(await pool.query('SELECT payload FROM workflow_execution_snapshots WHERE execution_id=$1',[p.executionId])).rows[0].payload
  assert.equal(p.fake.calls[0].inputs.asset,a.version.id);assert.equal(snap.inputBindings[0].versionId,a.version.id)
  const captured=(await pool.query('SELECT payload FROM workflow_executions WHERE id=$1',[p.executionId])).rows[0].payload.contextSnapshot.assets
  assert.equal(captured.find(item=>item.version.id===a.version.id).version.material.mock,mock)
  const recorded=(await pool.query('SELECT o.simulation operation,b.simulation batch,s.simulation slot FROM workflow_output_operations o JOIN workflow_output_batches b USING(operation_id) JOIN workflow_output_slots s USING(operation_id) WHERE o.execution_id=$1',[p.executionId])).rows[0]
  assert.deepEqual(recorded,{operation:mock,batch:mock,slot:mock},'A trusted simulated fixed input must never be promoted to real provenance')
 })
 for(const mocks of [[false,false],[true,false],[false,true]])await t.test(`fixed inputs ${mocks.join('/')} merge Simulation with OR, independent of input order`,async()=>{
  const assets=await Promise.all(mocks.map(mock=>seedAsset({mock}))),inputs=assets.map((_,i)=>({id:`asset${i}`,name:`asset${i}`,direction:'input',dataType:'asset-version@1',required:false}))
  const p=await create({capability:'server-tool',inputs,bindings:assets.map((a,i)=>({nodeId:'A',portId:inputs[i].id,assetId:a.asset.id,versionId:a.version.id}))});await p.worker.runOnce(projectId)
  for(const [i,a]of assets.entries())assert.equal(p.fake.calls[0].inputs[inputs[i].id],a.version.id)
  const expected=mocks.some(Boolean),recorded=(await pool.query('SELECT o.simulation operation,b.simulation batch,s.simulation slot FROM workflow_output_operations o JOIN workflow_output_batches b USING(operation_id) JOIN workflow_output_slots s USING(operation_id) WHERE o.execution_id=$1',[p.executionId])).rows
  assert.deepEqual(recorded,[{operation:expected,batch:expected,slot:expected}])
 })
 await t.test('fixed provenance uses only this node and captured version despite later Asset head changes',async()=>{
  const assets=[await seedAsset({mock:false}),await seedAsset({mock:true})],ids=['A','B'],inputs=[{id:'asset',name:'asset',direction:'input',dataType:'asset-version@1',required:false}]
  const p=await create({ids,edges:[['A','B']],capability:'server-tool',inputs,bindings:assets.map((a,i)=>({nodeId:ids[i],portId:'asset',assetId:a.asset.id,versionId:a.version.id}))})
  for(const a of assets){
   const next={...a.version,id:randomUUID(),versionNumber:2,parentVersionId:a.version.id,material:{...a.version.material,mock:!a.material.mock}}
   await repos.assets.saveVersion(projectId,next);await repos.assets.save(projectId,{...a.asset,revision:2,currentVersionId:next.id},1)
  }
  await p.worker.runOnce(projectId)
  const recorded=(await pool.query('SELECT n.node_id,o.simulation operation,b.simulation batch,s.simulation slot FROM workflow_output_operations o JOIN workflow_node_runs n ON n.id=o.node_run_id JOIN workflow_output_batches b USING(operation_id) JOIN workflow_output_slots s USING(operation_id) WHERE o.execution_id=$1 ORDER BY n.node_id',[p.executionId])).rows
  assert.deepEqual(recorded,[{node_id:'A',operation:false,batch:false,slot:false},{node_id:'B',operation:true,batch:true,slot:true}])
  for(const [i,a]of assets.entries())assert.equal(p.fake.calls.find(c=>c.parameters.label===ids[i]).inputs.asset,a.version.id)
 })
 await t.test('fixed input bindings reject nonexistent, deleted and cross-Project Asset/Version identities',async()=>{
  const a=await seedAsset(),inputs=[{id:'asset',name:'asset',direction:'input',dataType:'asset-version@1',required:false}],binding={nodeId:'A',portId:'asset',assetId:a.asset.id,versionId:a.version.id}
  const p=await create({inputs,bindings:[binding]});await p.worker.runOnce(projectId)
  const other=await call(actors.owner,'/api/v1/projects','POST',{name:'Foreign fixed source'}),foreign=await seedAsset({project:other.data.project.id})
  for(const replacement of [{...binding,versionId:randomUUID()},{...binding,assetId:foreign.asset.id,versionId:foreign.version.id}])await assert.rejects(p.api.create(projectId,actors.owner.user.id,session,randomUUID(),{...p.body,inputs:[replacement]},randomUUID()),e=>e.code==='INVALID_ASSET_REFERENCE')
  await repos.assets.save(projectId,{...a.asset,revision:2,deletedAt:new Date().toISOString()},1)
  await assert.rejects(p.api.create(projectId,actors.owner.user.id,session,randomUUID(),p.body,randomUUID()),e=>e.code==='INVALID_ASSET_REFERENCE')
 })
 async function retainedMaterial(){
  const p=await create(),job=await dispatch(p),materialId=randomUUID(),key=`projects/${projectId}/existing-fixture/${materialId}`,bytes=Buffer.from('existing text reference fixture'),sha=createHash('sha256').update(bytes).digest('hex'),at=new Date().toISOString()
  const payload={projectId,materialId,uri:`forge-material:///fixture/${materialId}`,originalFileName:'existing.txt',mediaType:'text/plain',sizeBytes:bytes.length,sha256:sha,actual:{width:null,height:null,format:'txt',sizeBytes:bytes.length},mock:false,state:'pinned',storageState:'verified',createdAt:at}
  await storage.putObject(key,bytes,'text/plain');ownedKeys.add(key)
  await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6,$7)',[materialId,projectId,payload.uri,key,sha,bytes.length,payload])
  // Existing cleanup locator fixture only; does not publish a media/Text Material output.
  await pool.query("UPDATE workflow_output_operations SET staging_payload=$2 WHERE node_run_id=$1",[p.node.id,{outputs:{},media:[{materialId,key,byteLength:bytes.length}]}])
  await p.worker.state.commit(job,p.workerId,p.node.id,null,'cancelled');await p.worker.state.finalize(job,p.workerId,'cancelled')
  const op=(await pool.query("UPDATE workflow_output_operations SET updated_at=now()-interval '8 days' WHERE node_run_id=$1 RETURNING operation_id",[p.node.id])).rows[0].operation_id
  return{p,materialId,key,bytes,payload,op}
 }
 for(const rootType of ['material-reference','version-material','version-snapshot','tombstone','export-snapshot','pending-operation'])await t.test(`existing ${rootType} root prevents retained cleanup of a real private Text object`,async()=>{
  const m=await retainedMaterial(),a=await seedAsset({materialId:rootType==='version-snapshot'?m.materialId:undefined})
  if(rootType==='material-reference')await pool.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'workflow_input',$4,'{}')",[randomUUID(),projectId,m.materialId,a.version.id])
  if(rootType==='version-material')await withTransaction(pool,({client})=>new StorageService(storage).linkVersion(client,projectId,a.asset.id,a.version.id,m.materialId))
  if(rootType==='tombstone')await pool.query('INSERT INTO asset_history_tombstones(id,project_id,asset_id,deleted_at,version_snapshots,payload) VALUES($1,$2,$3,now(),$4,$5)',[randomUUID(),projectId,a.asset.id,JSON.stringify([{material:{id:m.materialId}}]),{}])
  if(rootType==='export-snapshot')await pool.query("INSERT INTO export_records(id,project_id,revision,actor_id,idempotency_key,payload_hash,status,source_snapshot,payload,created_at,updated_at) VALUES($1,$2,1,$3,$4,$5,'completed',$6,'{}',now(),now())",[randomUUID(),projectId,actors.owner.user.id,randomUUID(),'a'.repeat(64),JSON.stringify([{material:{materialId:m.materialId}}])])
  if(rootType==='pending-operation'){
   const p=await create(),job=await dispatch(p);await pool.query('UPDATE workflow_output_operations SET staging_payload=$2 WHERE node_run_id=$1',[p.node.id,{outputs:{},media:[{materialId:m.materialId,key:m.key}]}]);await p.worker.state.finalize(job,p.workerId,'paused')
  }
  assert.equal(await cleanupRetainedOutput(pool,storage,m.op),false)
  assert.deepEqual(Buffer.from(await storage.readObject(m.key,1024)),m.bytes)
  assert.equal((await pool.query("SELECT payload->>'storageState' state FROM material_metadata WHERE material_id=$1",[m.materialId])).rows[0].state,rootType==='version-material'?'referenced':'verified')
 })
 await t.test('concurrent pin/read wins before cleanup; replay creates exactly one existing association',async()=>{
  const m=await retainedMaterial(),a=await seedAsset(),service=new StorageService(storage),client=await pool.connect()
  await client.query('BEGIN');await service.linkVersion(client,projectId,a.asset.id,a.version.id,m.materialId)
  let cleanup
  try{
   cleanup=cleanupRetainedOutput(pool,storage,m.op)
   await until(async()=>Number((await pool.query("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT 1 FROM material_metadata%FOR UPDATE%'")).rows[0].n)>0,'cleanup waits for pin lock')
   assert.deepEqual(Buffer.from(await storage.readObject(m.key,1024)),m.bytes)
   await client.query('COMMIT');assert.equal(await cleanup,false)
  }finally{await client.query('ROLLBACK');client.release()}
  await Promise.all(Array.from({length:3},()=>withTransaction(pool,({client:c})=>service.linkVersion(c,projectId,a.asset.id,a.version.id,m.materialId))))
  assert.equal((await pool.query('SELECT count(*)::int n FROM asset_version_materials WHERE version_id=$1 AND material_id=$2',[a.version.id,m.materialId])).rows[0].n,1)
  assert.equal((await pool.query("SELECT count(*)::int n FROM material_references WHERE material_id=$1 AND owner_type='asset_version'",[m.materialId])).rows[0].n,1)
 })
 await t.test('cleanup wins first: deletion_pending rejects new pin and content handle; no dangling reference',async()=>{
  const m=await retainedMaterial(),a=await seedAsset(),service=new StorageService(storage)
  let entered,release;const barrier=new Promise(r=>{entered=r}),gate=new Promise(r=>{release=r})
  const cleanup=cleanupRetainedOutput(pool,{delete:async key=>{entered();await gate;await storage.delete(key)}},m.op)
  try{
   await barrier
   await assert.rejects(withTransaction(pool,({client})=>service.linkVersion(client,projectId,a.asset.id,a.version.id,m.materialId)),e=>(e.cause??e).code==='NOT_FOUND')
   await assert.rejects(withTransaction(pool,({client})=>service.get(client,projectId,m.materialId)),e=>(e.cause??e).code==='NOT_FOUND')
  }finally{release();await cleanup}
  assert.equal((await pool.query('SELECT count(*)::int n FROM asset_version_materials WHERE material_id=$1',[m.materialId])).rows[0].n,0)
  await assert.rejects(storage.readObject(m.key,1024));ownedKeys.delete(m.key)
 })
 t.diagnostic('All Material/AssetVersion rows above are explicit existing-storage fixtures. No Promotion service/API, decoder, paid model or new migration was used.')
})
