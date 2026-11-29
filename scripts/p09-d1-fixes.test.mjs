import assert from 'node:assert/strict'
import test from 'node:test'
import {fork} from 'node:child_process'
import {S3Client,DeleteBucketCommand} from '@aws-sdk/client-s3'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {MediaAdmission} from '../server/src/modules/workflow-runtime/media-admission.ts'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {decodeOutputImage} from '../server/src/modules/workflow-runtime/media.ts'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {config,fakeRuntime} from './lib/p09-b05-r1-fixture.mjs'
import {withTransaction} from '../server/src/persistence/postgres.ts'
import {reserveOutputQuota} from '../server/src/modules/workflow-runtime/output-quota.ts'
import {readCommittedInlineOutputs,outputDigest} from '../server/src/modules/workflow-runtime/outputs.ts'
import {queueKnownOutputRecovery} from '../server/src/modules/workflow-runtime/output-recovery.ts'
import {S3StorageAdapter} from '../server/src/modules/storage/provider.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {createFakeExecutor,NodeExecutorRegistry} from '../server/src/modules/workflow-runtime/executor.ts'
import {createOutputManifest} from '../server/src/modules/workflow-runtime/outputs.ts'
import {mediaSha} from '../server/src/modules/workflow-runtime/output-staging.ts'
import {cleanupRetainedOutput} from '../server/src/modules/workflow-runtime/output-cleanup.ts'

for(const count of [3,10])test(`FIX-02 ${count} admissions queue without invalidating content`,async()=>{
 const admission=new MediaAdmission();let active=0,peak=0
 await Promise.all(Array.from({length:count},async()=>{const release=await admission.acquire();active++;peak=Math.max(peak,active);await delay(5);active--;release()}))
 assert.equal(peak,2)
})
test('FIX-02 overflow, cancellation and timeout are bounded and release permits',async()=>{
 const a=new MediaAdmission(1,1,20),release=await a.acquire(),c=new AbortController(),waiting=a.acquire(c.signal)
 await assert.rejects(a.acquire(),e=>e.classification==='transient');c.abort();await assert.rejects(waiting,e=>e.classification==='cancelled')
 await assert.rejects(a.acquire(),e=>e.classification==='transient');release();const next=await a.acquire();next();next()
})
test('Workflow media dispatch stays queued until a permit or job cancellation',async()=>{
 const admission=new MediaAdmission(2,2,null),job=new AbortController(),cancelled=new AbortController()
 const first=await admission.acquire(job.signal),second=await admission.acquire(job.signal)
 let admitted=false
 const queued=admission.acquire(job.signal).then(release=>{admitted=true;return release})
 const cancelledRequest=admission.acquire(cancelled.signal)
 cancelled.abort()
 await assert.rejects(cancelledRequest,e=>e.classification==='cancelled')
 assert.equal(admitted,false)
 first()
 const third=await queued
 assert.equal(admitted,true)
 third();second()
})

test('FIX-03 unsupported isolation fails closed before decoding, including missing monitor',async()=>{
 if(process.platform==='linux'&&process.env.FORGE_OUTPUT_CGROUP_ROOT){await assertMediaIsolation();return}
 await assert.rejects(assertMediaIsolation(),e=>e.classification==='executor_unavailable')
 const previous=process.env.PATH;process.env.PATH=''
 try{await assert.rejects(decodeOutputImage(Buffer.from([137,80,78,71,0])),e=>e.classification==='executor_unavailable')}finally{process.env.PATH=previous}
})

test('D1 fixes real PostgreSQL, HTTP and private object-store evidence',{timeout:120000},async t=>{
 const f=await executionFixture();t.after(()=>f.close())
 const {pool,projectId,actors,root,call}=f
 let calls=0
 const runtime=fakeRuntime('test',event=>{if(event.event==='fake.start')calls++})
 const worker=new WorkflowScheduler(pool,{workerId:'fix-old',executors:runtime.executors})
 async function create(){const d=await f.graph(['A'],[]),c=await f.canvas(d),r=await call(actors.owner,c.path,'POST',f.body(d,c));assert.equal(r.status,202,JSON.stringify(r.error));return r.data}
 async function dispatched(){const created=await create(),job=await worker.queue.claim('fix-old',projectId),snapshot=await worker.queue.getSnapshot(projectId,job.execution_id),binding=snapshot.snapshot.executionPlan.bindings[0],run=(await worker.state.read(job)).execution.nodeRuns[0];await worker.state.begin(job,'fix-old',run.id,binding,{});return{created,job,run,binding}}
 async function staged(){const p=await dispatched();const result=await runtime.executors.resolve(p.binding).execute({parameters:{label:'A'},inputs:{},signal:new AbortController().signal});await worker.state.stageInline(p.job,'fix-old',p.run.id,result.outputs);return{...p,outputs:result.outputs}}
 async function custom(manifests,edges=[]){
   const registry=createNodeRegistry(manifests).value,definition={id:randomUUID(),projectId,revision:1,name:'D1 custom fixture',schemaVersion:2,createdAt:new Date().toISOString(),nodes:manifests.map((m,i)=>({id:String(i),type:m.typeId,parameters:{label:String(i)},nodeSchemaVersion:1,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs})),edges:edges.map(([a,b],i)=>({id:`data-${i}`,relationType:'data',from:{nodeId:String(a),portId:'text'},to:{nodeId:String(b),portId:'in'}}))}
   await f.repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
   const identity=new IdentityService(pool,config),token=decodeURIComponent(actors.owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1]),session=await identity.authenticate(token)
   const api=new WorkflowExecutionApi(pool,identity,{registry,maxStarts:100}),created=await api.create(projectId,actors.owner.user.id,session,randomUUID(),{definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},randomUUID())
   return{registry,created,api,session}
 }
 const expire=job=>pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[job.id])
 await t.test('FIX-01 pre-fix frozen terminalization reproduced in rollback-only PG transaction',async()=>{
   const p=await staged();await pool.query("UPDATE workflow_output_operations SET state='frozen' WHERE node_run_id=$1",[p.run.id])
   const client=await pool.connect();try{await client.query('BEGIN');await client.query("UPDATE workflow_node_attempts a SET state='outcome_unknown' WHERE node_run_id=$1 AND state='running' AND NOT EXISTS(SELECT 1 FROM workflow_output_operations o WHERE o.node_run_id=a.node_run_id AND o.state IN ('staged','recovery_blocked'))",[p.run.id]);assert.equal((await client.query('SELECT state FROM workflow_node_attempts WHERE node_run_id=$1',[p.run.id])).rows[0].state,'outcome_unknown')}finally{await client.query('ROLLBACK');client.release()}
   await worker.state.finalize(p.job,'fix-old','paused')
   const state=(await pool.query('SELECT a.state,o.state operation FROM workflow_node_attempts a JOIN workflow_output_operations o USING(project_id,node_run_id,attempt) WHERE a.node_run_id=$1',[p.run.id])).rows[0]
   assert.deepEqual(state,{state:'running',operation:'recovery_blocked'})
   assert.equal(await queueKnownOutputRecovery(pool,projectId,p.job.execution_id,actors.owner.user.id),true)
   const before=calls;await Promise.all([worker.runOnce(projectId),new WorkflowScheduler(pool,{workerId:'fix-new',executors:runtime.executors}).runOnce(projectId)])
   const after=await worker.state.read(p.job);assert.equal(after.execution.status,'succeeded');assert.equal(after.attempts[0].fencing_token,p.job.fencing_token);assert.equal(calls,before)
   await assert.rejects(worker.state.commit(p.job,'fix-old',p.run.id,{text:'late replacement'},null))
 })
 await t.test('FIX-01 recovery ownership precedes verification; old Worker and cancel race are fenced',async()=>{
   const p=await staged();await expire(p.job);await worker.queue.recoverExpired(projectId)
   const winner=await worker.queue.claim('fix-winner',projectId);assert.ok(winner)
   const claim=await worker.state.claimOutputRecovery(winner,'fix-winner',p.run.id);assert.ok(claim.recovery_epoch>0)
   await assert.rejects(worker.state.claimOutputRecovery(p.job,'fix-old',p.run.id))
   const detail=await f.call(actors.owner,`${root}/workflows/executions/${p.job.execution_id}`);assert.equal(detail.status,200)
   const cancel=await call(actors.owner,`${root}/workflows/executions/${p.job.execution_id}/cancel`,'POST',{expectedRevision:detail.data.revision});assert.equal(cancel.status,202,JSON.stringify(cancel.error))
   await worker.state.commit(winner,'fix-winner',p.run.id,p.outputs,null,true)
   assert.equal((await worker.state.read(winner)).attempts[0].state,'cancelled');await worker.state.finalize(winner,'fix-winner','cancelled')
 })
 await t.test('DP-01/03 same-key different content conflicts and Reader sees empty or whole batch',async()=>{
   const p=await staged(),before=await readCommittedInlineOutputs(pool,projectId,p.job.execution_id);assert.equal(before.length,0)
   const client=await pool.connect();await client.query('BEGIN');await client.query('LOCK TABLE workflow_output_slots IN ACCESS EXCLUSIVE MODE')
   const commit=worker.state.commit(p.job,'fix-old',p.run.id,p.outputs,null)
   const competing=Promise.allSettled([worker.state.commit(p.job,'fix-old',p.run.id,p.outputs,null),worker.state.commit(p.job,'fix-old',p.run.id,{text:'different'},null)])
   await delay(30)
   // Attempts remain invisible as succeeded while publication is blocked.
   assert.equal((await pool.query("SELECT count(*)::int n FROM workflow_node_attempts WHERE execution_id=$1 AND state='succeeded'",[p.job.execution_id])).rows[0].n,0)
   await client.query('COMMIT');client.release();await commit
   const concurrent=await competing
   assert.equal(concurrent[0].status,'fulfilled');assert.equal(concurrent[1].status,'rejected')
   const after=await readCommittedInlineOutputs(pool,projectId,p.job.execution_id);assert.equal(after.length,1);assert.equal(after[0].slots.length,1)
   assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_batches WHERE node_run_id=$1',[p.run.id])).rows[0].n,1)
   await worker.state.finalize(p.job,'fix-old','succeeded')
 })
 await t.test('DP-01 Legacy Reader preserves immutable historical Attempt',async()=>{
   const p=await dispatched();await pool.query("UPDATE workflow_node_attempts SET state='succeeded',outputs=$2,completed_at=now() WHERE node_run_id=$1",[p.run.id,{text:'legacy'}])
   const before=(await pool.query('SELECT row_to_json(a) value FROM workflow_node_attempts a WHERE node_run_id=$1',[p.run.id])).rows[0].value
   const rows=await readCommittedInlineOutputs(pool,projectId,p.job.execution_id);assert.equal(rows[0].legacy,true);assert.deepEqual(rows[0].outputs,{text:'legacy'})
   assert.deepEqual((await pool.query('SELECT row_to_json(a) value FROM workflow_node_attempts a WHERE node_run_id=$1',[p.run.id])).rows[0].value,before)
   await worker.state.finalize(p.job,'fix-old','cancelled')
 })
 await t.test('FIX-04 per-Run reservations, project boundaries, concurrency and cancel release',async()=>{
   const a=await staged(),b=await staged();const policy={run:500,project:5000,staged:500}
   await pool.query("UPDATE workflow_output_operations SET staging_payload=jsonb_set(staging_payload,'{media}',$2) WHERE node_run_id=$1",[a.run.id,JSON.stringify([{byteLength:250}])])
   await withTransaction(pool,({client})=>reserveOutputQuota(client,projectId,b.job.execution_id,300,policy)).then(()=>assert.fail('Project staging cap must apply'),()=>{})
   await withTransaction(pool,({client})=>reserveOutputQuota(client,projectId,b.job.execution_id,250,policy))
   // Reproduce the old cross-Run expression on real stored reservations, then check the fix.
   const oldRun=Number((await pool.query("SELECT sum((e->>'byteLength')::int) n FROM workflow_output_operations o CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.staging_payload->'media','[]')) e WHERE project_id=$1 AND state<>'published'",[projectId])).rows[0].n)+300
   assert.equal(oldRun,550)
   await withTransaction(pool,({client})=>reserveOutputQuota(client,projectId,b.job.execution_id,300,{...policy,staged:1000}))
   await assert.rejects(withTransaction(pool,({client})=>reserveOutputQuota(client,projectId,a.job.execution_id,251,policy)))
   await withTransaction(pool,({client})=>reserveOutputQuota(client,randomUUID(),b.job.execution_id,500,policy))
   const outcomes=await Promise.allSettled([a,b].map(p=>withTransaction(pool,async({client})=>{await reserveOutputQuota(client,projectId,p.job.execution_id,200,policy);await client.query("UPDATE workflow_output_operations SET staging_payload=jsonb_set(staging_payload,'{media}',$2) WHERE node_run_id=$1",[p.run.id,JSON.stringify([{byteLength:p===a?450:200}])])})))
   assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1)
   await worker.state.commit(a.job,'fix-old',a.run.id,null,'cancelled');await worker.state.finalize(a.job,'fix-old','cancelled')
   await withTransaction(pool,({client})=>reserveOutputQuota(client,projectId,a.job.execution_id,500,{...policy,staged:5000}))
   await worker.state.commit(b.job,'fix-old',b.run.id,null,'cancelled');await worker.state.finalize(b.job,'fix-old','cancelled')
 })
 await t.test('DP-05 HTTP role matrix, forged cursor, staging isolation and revoked Session',async()=>{
   const p=await staged(),path=`${root}/workflows/executions/${p.job.execution_id}/outputs`
   assert.deepEqual((await call(actors.owner,path)).data.items,[])
   await worker.state.commit(p.job,'fix-old',p.run.id,p.outputs,null);await worker.state.finalize(p.job,'fix-old','succeeded')
   const summary=await call(actors.owner,path),slot=summary.data.items[0].slots[0]
   for(const role of ['owner','editor','admin','viewer']){
     const list=await call(actors[role],path);assert.equal(list.status,200);assert.equal('outputs' in list.data.items[0],false)
     const content=await call(actors[role],`${path}/${slot.outputId}/content`);assert.equal(content.status,role==='owner'||role==='editor'?200:404)
   }
   const cursor=Buffer.from(JSON.stringify({projectId:randomUUID(),executionId:p.job.execution_id,nodeRunId:''})).toString('base64url')
   assert.equal((await call(actors.owner,`${path}?cursor=${cursor}`)).status,400)
   assert.equal((await call(actors.owner,`${path}/${randomUUID()}/content`)).status,404)
   const other=await call(actors.owner,'/api/v1/projects','POST',{name:'Other output scope'});assert.equal(other.status,201)
   const otherPath=path.replace(projectId,other.data.project.id)
   assert.equal((await call(actors.owner,otherPath)).status,404);assert.equal((await call(actors.owner,`${otherPath}/${slot.outputId}/content`)).status,404)
   await pool.query("UPDATE identity_users SET status='disabled' WHERE id=$1",[actors.admin.user.id]);assert.equal((await call(actors.admin,path)).status,401)
   await pool.query("UPDATE identity_users SET status='active' WHERE id=$1",[actors.admin.user.id])
   const logout=await call(actors.viewer,'/api/v1/auth/logout','POST',{});assert.equal(logout.status,200)
   assert.equal((await call(actors.viewer,path)).status,401)
 })
 await t.test('DP-03 concurrent Reader cannot see the first of two uncommitted ports',async()=>{
   const m={...f.manifest,typeId:'test.d1.atomic@1',outputs:['a','b'].map(id=>({id,name:id,direction:'output',dataType:'text@1',required:true}))},c=await custom([m]),job=await worker.queue.claim('fix-old',projectId),node=c.created.result.execution.nodeRuns[0],binding=(await worker.queue.getSnapshot(projectId,job.execution_id)).snapshot.executionPlan.bindings[0]
   await worker.state.begin(job,'fix-old',node.id,binding,{});await worker.state.stageInline(job,'fix-old',node.id,{a:'one',b:'two'})
   await pool.query(`CREATE FUNCTION d1_hold_slot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.node_run_id='${node.id}' AND NEW.port_id='a' THEN PERFORM pg_advisory_xact_lock(21421,9876); END IF; RETURN NEW; END; $$`)
   await pool.query('CREATE TRIGGER d1_hold_slot AFTER INSERT ON workflow_output_slots FOR EACH ROW EXECUTE FUNCTION d1_hold_slot()')
   const lock=await pool.connect();await lock.query('BEGIN');await lock.query('SELECT pg_advisory_xact_lock(21421,9876)')
   try{
     const commit=worker.state.commit(job,'fix-old',node.id,{a:'one',b:'two'},null)
     await until(async()=>Number((await pool.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event='advisory' AND query LIKE 'INSERT INTO workflow_output_slots%'")).rows[0].n)>0,'first slot inserted inside publication transaction')
     for(let i=0;i<3;i++){assert.deepEqual(await readCommittedInlineOutputs(pool,projectId,job.execution_id),[]);assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_slots WHERE node_run_id=$1',[node.id])).rows[0].n,0)}
     await lock.query('COMMIT');await commit
     assert.equal((await readCommittedInlineOutputs(pool,projectId,job.execution_id))[0].slots.length,2)
   }finally{await lock.query('ROLLBACK');lock.release();await pool.query('DROP TRIGGER d1_hold_slot ON workflow_output_slots');await pool.query('DROP FUNCTION d1_hold_slot()')}
   await worker.state.finalize(job,'fix-old','succeeded')
 })
 await t.test('DP-06 mixed Simulation input remains Simulation through server-tool output and safe HTTP DTO',async()=>{
   const a={...f.manifest,typeId:'test.d1.simulation@1'},b={...f.manifest,typeId:'test.d1.tool@1',capability:'server-tool'},c=await custom([a,b],[[0,1]])
   const executors=new NodeExecutorRegistry(c.registry,[createFakeExecutor(a,{outputs:{text:'simulated'}}).executor,createFakeExecutor(b,{transform:ctx=>({text:ctx.inputs.in.join('+')})}).executor])
   await new WorkflowScheduler(pool,{executors}).runOnce(projectId)
   const batches=(await pool.query('SELECT simulation FROM workflow_output_batches WHERE execution_id=$1',[c.created.result.execution.id])).rows;assert.equal(batches.length,2);assert.ok(batches.every(b=>b.simulation))
   const dto=await call(actors.owner,`${root}/workflows/executions/${c.created.result.execution.id}/outputs`);assert.equal(dto.status,200);assert.ok(dto.data.items.every(i=>i.slots.every(s=>s.simulation)))
   assert.equal(/storage_key|staging_payload|original_attempt_token|Invocation/.test(JSON.stringify(dto.data)),false)
   const d=await f.graph(['fake-dto'],[]),canvas=await f.canvas(d)
   const forged=await call(actors.owner,canvas.path,'POST',{...f.body(d,canvas),simulation:false,source:{kind:'invocation',invocationId:'forged'}})
   assert.equal(forged.status,400,JSON.stringify(forged.error))
 })
 await t.test('FIX-01 frozen real object survives injected GET timeout; cancellation does not execute again',async t=>{
   const bucket=`forge-frozen-${randomUUID()}`
   const endpoint='http://127.0.0.1:9000'
   const credentials={accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}
   const mediaEnvironment={
     FORGE_S3_ENDPOINT:endpoint,FORGE_S3_BUCKET:bucket,FORGE_S3_ACCESS_KEY_ID:credentials.accessKeyId,
     FORGE_S3_SECRET_ACCESS_KEY:credentials.secretAccessKey,FORGE_S3_FORCE_PATH_STYLE:'true',
     FORGE_OUTPUT_RUN_MEDIA_BYTES:'1048576',FORGE_OUTPUT_PROJECT_MEDIA_BYTES:'4194304',FORGE_OUTPUT_PROJECT_STAGING_BYTES:'1048576',
     ...(process.platform==='darwin'&&{FORGE_OUTPUT_LOCAL_DEV_MEDIA:'true'}),
   }
   const previous=new Map(Object.keys(mediaEnvironment).map(key=>[key,process.env[key]]))
   Object.assign(process.env,mediaEnvironment)
   t.after(()=>{for(const [key,value] of previous){if(value===undefined)delete process.env[key];else process.env[key]=value}})

   const m={...f.manifest,typeId:'test.d1.frozen-image@1',outputs:[{id:'image',name:'image',direction:'output',dataType:'material.image@1',required:true}]},c=await custom([m]),job=await worker.queue.claim('fix-old',projectId),node=c.created.result.execution.nodeRuns[0],binding=(await worker.queue.getSnapshot(projectId,job.execution_id)).snapshot.executionPlan.bindings[0]
   await worker.state.begin(job,'fix-old',node.id,binding,{})
   const sharp=(await import('sharp')).default,bytes=await sharp({create:{width:2,height:3,channels:3,background:'red'}}).png().toBuffer(),materialId=randomUUID(),key=`projects/${projectId}/${materialId}`,outputs={image:{kind:'material',materialId,sha256:mediaSha(bytes)}},manifest=createOutputManifest(m.outputs,outputs)
   const provider=new S3StorageAdapter({endpoint,region:'us-east-1',bucket,...credentials,forcePathStyle:true,allowedOrigins:['http://localhost']})
   const s3=new S3Client({endpoint,region:'us-east-1',credentials,forcePathStyle:true})
   t.after(async()=>{
     try{
       await provider.delete(key)
       await s3.send(new DeleteBucketCommand({Bucket:bucket}))
     }catch(error){if(error.name!=='NoSuchBucket')throw error}
     finally{provider.close();s3.destroy()}
   })
   await provider.putObject(key,bytes,'image/png')
   await pool.query("UPDATE workflow_output_operations SET state='frozen',manifest_state='frozen',manifest=$2,manifest_digest=$3,staging_payload=$4 WHERE node_run_id=$1",[node.id,manifest,outputDigest(manifest),{outputs,media:[{materialId,key,sha256:mediaSha(bytes),byteLength:bytes.length,mediaType:'image/png',portId:'image',itemIndex:0,width:0,height:0}]}])
   let invoked=0;const injected={...createFakeExecutor(m).executor,execute:async()=>{invoked++;throw Error('Executor replay is forbidden')}}
   await expire(job)
   const recovery=new WorkflowScheduler(pool,{executors:new NodeExecutorRegistry(c.registry,[injected]),outputStorage:{readObject:async()=>{throw Error('Injected GET timeout; object store itself remains real')}}})
   await recovery.runOnce(projectId)
   assert.equal((await recovery.state.read(job)).attempts[0].state,'running')
   assert.equal((await pool.query('SELECT state FROM workflow_output_operations WHERE node_run_id=$1',[node.id])).rows[0].state,'recovery_blocked')
   assert.deepEqual(Buffer.from(await provider.readObject(key,1024)),bytes)
   assert.equal(await queueKnownOutputRecovery(pool,projectId,job.execution_id,actors.owner.user.id),true)
   const cancelling=await recovery.queue.claim('cancel-after-repair',projectId)
   const detail=await c.api.detail(projectId,job.execution_id,actors.owner.user.id);await c.api.cancel(projectId,job.execution_id,actors.owner.user.id,c.session,detail.revision,randomUUID())
   const claim=await recovery.state.claimOutputRecovery(cancelling,'cancel-after-repair',node.id);assert.equal(claim.cancelled,true)
   await recovery.state.commit(cancelling,'cancel-after-repair',node.id,null,'cancelled',true);await recovery.state.finalize(cancelling,'cancel-after-repair','cancelled')
   assert.equal((await recovery.state.read(job)).attempts[0].state,'cancelled');assert.equal(invoked,0)
 })
 await t.test('DP-05 concurrent membership revocation linearizes with HTTP read',async()=>{
   const p=await staged();await worker.state.commit(p.job,'fix-old',p.run.id,p.outputs,null);await worker.state.finalize(p.job,'fix-old','succeeded')
   const slot=(await pool.query('SELECT output_id FROM workflow_output_slots WHERE node_run_id=$1',[p.run.id])).rows[0].output_id
   const path=`${root}/workflows/executions/${p.job.execution_id}/outputs/${slot}/content`
   const lock=await pool.connect();await lock.query('BEGIN');await lock.query('LOCK TABLE workflow_output_slots IN ACCESS EXCLUSIVE MODE')
   try{
     const request=call(actors.editor,path)
     await until(async()=>Number((await pool.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT s.*,a.outputs%'")).rows[0].n)>0,'Reader blocked after authorization')
     let revoked=false
     const revoke=pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id]).then(()=>{revoked=true})
     await delay(30);assert.equal(revoked,false,'Membership SHARE lock prevents in-flight revoke overtaking read')
     await lock.query('COMMIT');assert.equal((await request).status,200);await revoke
     assert.equal((await call(actors.editor,path)).status,404)
   }finally{await lock.query('ROLLBACK');lock.release();await pool.query("UPDATE project_memberships SET status='active' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])}
 })
 await t.test('DP-07 deletion_pending forbids pin; crash before/after DELETE is resumable',async()=>{
   const {StorageService}=await import('../server/src/modules/storage/service.ts')
   const cleanupBucket=`forge-cleanup-${randomUUID()}`
   const provider=new S3StorageAdapter({endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket:cleanupBucket,accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost']});t.after(()=>provider.close())
   const p=await staged(),materialId=randomUUID(),key=`projects/${projectId}/${materialId}`,at=new Date().toISOString(),assetId=randomUUID(),versionId=randomUUID()
   const material={projectId,materialId,uri:`forge-material:///p/${projectId}/${materialId}`,originalFileName:'orphan.txt',mediaType:'text/plain',sizeBytes:5,sha256:'a'.repeat(64),actual:{width:null,height:null,format:null,sizeBytes:5},mock:false,state:'pinned',storageState:'verified',createdAt:at}
   await provider.putObject(key,Buffer.from('bytes'),'text/plain')
   await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,5,$6)',[materialId,projectId,material.uri,key,material.sha256,material])
   await pool.query("UPDATE workflow_output_operations SET staging_payload=jsonb_set(staging_payload,'{media}',$2) WHERE node_run_id=$1",[p.run.id,JSON.stringify([{materialId,key,byteLength:5}])])
   await worker.state.commit(p.job,'fix-old',p.run.id,null,'cancelled');await worker.state.finalize(p.job,'fix-old','cancelled')
   const op=(await pool.query('SELECT operation_id FROM workflow_output_operations WHERE node_run_id=$1',[p.run.id])).rows[0].operation_id
   assert.equal(await cleanupRetainedOutput(pool,provider,op),false)
   await pool.query("UPDATE workflow_output_operations SET updated_at=now()-interval '8 days' WHERE operation_id=$1",[op])
   await pool.query('INSERT INTO assets(id,project_id,name,revision,current_version_id,created_at,updated_at,payload) VALUES($1,$2,$3,1,$4,$5,$5,$6)',[assetId,projectId,'Existing fixture asset',versionId,at,{id:assetId,projectId,name:'Existing fixture asset',revision:1,currentVersionId:versionId,createdAt:at,updatedAt:at}])
   await pool.query('INSERT INTO asset_versions(id,project_id,asset_id,version_number,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload) VALUES($1,$2,$3,1,$4,$5,$6,$5,$5,$7)',[versionId,projectId,assetId,at,{}, {id:'other',uri:'forge-material:///other'},{id:versionId,projectId,assetId,versionNumber:1,createdAt:at}])
   const storage=new StorageService(provider)
   const pending=await staged()
   await pool.query("UPDATE workflow_output_operations SET staging_payload=jsonb_set(staging_payload,'{media}',$2) WHERE node_run_id=$1",[pending.run.id,JSON.stringify([{materialId,key,byteLength:5}])])
   await worker.state.finalize(pending.job,'fix-old','paused')
   assert.equal(await cleanupRetainedOutput(pool,provider,op),false,'Unknown/blocked operation referencing the object protects it')
   const pendingOp=(await pool.query('SELECT operation_id FROM workflow_output_operations WHERE node_run_id=$1',[pending.run.id])).rows[0].operation_id
   assert.equal(await cleanupRetainedOutput(pool,provider,pendingOp),false,'Recovery-blocked operation is never a cleanup candidate')
   // Resolve the known result by authorized cancellation before testing the orphan deletion window.
   await queueKnownOutputRecovery(pool,projectId,pending.job.execution_id,actors.owner.user.id)
   const pendingJob=await worker.queue.claim('cleanup-resolution',projectId);await worker.state.claimOutputRecovery(pendingJob,'cleanup-resolution',pending.run.id);await worker.state.commit(pendingJob,'cleanup-resolution',pending.run.id,null,'cancelled',true);await worker.state.finalize(pendingJob,'cleanup-resolution','cancelled')
   async function killAt(point){
     const child=fork(new URL('./lib/p09-d1-cleanup-process.mjs',import.meta.url),[],{env:{PATH:process.env.PATH,NODE_ENV:'test'},execArgv:['--experimental-strip-types'],stdio:['ignore','ignore','pipe','ipc']})
     const messages=[];let stderr='';child.on('message',m=>messages.push(m));child.stderr.on('data',c=>{stderr+=c})
     try{
       child.send({databaseUrl:pool.options.connectionString,operationId:op,point,storage:{endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket:cleanupBucket,accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost']}})
       await until(()=>{if(messages.some(m=>['failure','unexpected-completion'].includes(m.event))||child.exitCode!==null||child.signalCode!==null)throw Error(stderr||JSON.stringify(messages));return messages.some(m=>m.event==='checkpoint')},`cleanup ${point}`)
       child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve));assert.equal(child.signalCode,'SIGKILL');t.diagnostic(`cleanup ${point}: real SIGKILL pid=${child.pid}`)
     }finally{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve))}}
   }
   // Failure before physical DELETE leaves the durable staging list and pending mark intact.
   await killAt('before-delete')
   assert.equal((await pool.query("SELECT payload->>'storageState' state FROM material_metadata WHERE material_id=$1",[materialId])).rows[0].state,'deletion_pending')
   await assert.rejects(withTransaction(pool,({client})=>storage.linkVersion(client,projectId,assetId,versionId,materialId)),e=>(e.cause??e).code==='NOT_FOUND')
   assert.equal(Buffer.from(await provider.readObject(key,100)).toString(),'bytes')
   // DELETE succeeds but its acknowledgement is lost; the operation remains retryable.
   await killAt('after-delete')
   assert.ok((await pool.query('SELECT staging_payload FROM workflow_output_operations WHERE operation_id=$1',[op])).rows[0].staging_payload)
   assert.equal(await cleanupRetainedOutput(pool,provider,op),true)
   assert.equal((await pool.query("SELECT payload->>'storageState' state FROM material_metadata WHERE material_id=$1",[materialId])).rows[0].state,'deleted')
   assert.equal((await pool.query('SELECT staging_payload FROM workflow_output_operations WHERE operation_id=$1',[op])).rows[0].staging_payload,null)
   await assert.rejects(provider.readObject(key,100))
   const p2=await staged(),material2=randomUUID(),key2=`projects/${projectId}/${material2}`,payload2={...material,materialId:material2,uri:`forge-material:///p/${projectId}/${material2}`}
   await provider.putObject(key2,Buffer.from('bytes'),'text/plain')
   await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,5,$6)',[material2,projectId,payload2.uri,key2,payload2.sha256,payload2])
   await pool.query("UPDATE workflow_output_operations SET staging_payload=jsonb_set(staging_payload,'{media}',$2) WHERE node_run_id=$1",[p2.run.id,JSON.stringify([{materialId:material2,key:key2,byteLength:5}])])
   await worker.state.commit(p2.job,'fix-old',p2.run.id,null,'cancelled');await worker.state.finalize(p2.job,'fix-old','cancelled')
   const op2=(await pool.query('SELECT operation_id FROM workflow_output_operations WHERE node_run_id=$1',[p2.run.id])).rows[0].operation_id
   await pool.query("UPDATE workflow_output_operations SET updated_at=now()-interval '8 days' WHERE operation_id=$1",[op2])
   await withTransaction(pool,({client})=>storage.linkVersion(client,projectId,assetId,versionId,material2))
   assert.equal(await cleanupRetainedOutput(pool,provider,op2),false,'Pin wins first: reference root prevents DELETE')
   assert.equal(Buffer.from(await provider.readObject(key2,100)).toString(),'bytes')
   await provider.delete(key2) // Owned test fixture teardown, not a production cleanup operation.

 })
 await t.test('DP-03 actual S3 create-only object competition',async()=>{
   const provider=new S3StorageAdapter({endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket:`forge-fixes-${randomUUID()}`,accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost']});t.after(()=>provider.close())
   const key=`projects/${projectId}/${randomUUID()}`,values=[Buffer.from('first'),Buffer.from('second')]
   const results=await Promise.allSettled(values.map(v=>provider.putObject(key,v,'text/plain')))
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
   const bytes=await provider.readObject(key,100);assert.ok(values.some(v=>v.equals(Buffer.from(bytes))));await provider.delete(key)
 })
})
