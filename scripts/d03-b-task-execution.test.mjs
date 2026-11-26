import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import {CreateBucketCommand,DeleteBucketCommand,DeleteObjectsCommand,ListObjectsV2Command,S3Client} from '@aws-sdk/client-s3'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'

test('D03-B confirms one scoped zero-cost Fixture Run and preserves Runtime controls', {timeout:60000},async t=>{
  const bucket=`forge-b02-a-${randomUUID()}`
  const s3=new S3Client({region:'us-east-1',endpoint:'http://127.0.0.1:9000',forcePathStyle:true,
    credentials:{accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}})
  await s3.send(new CreateBucketCommand({Bucket:bucket}))
  t.after(async()=>{
    try{
      const {Contents=[]}=await s3.send(new ListObjectsV2Command({Bucket:bucket}))
      if(Contents.length)await s3.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:Contents.map(({Key})=>({Key}))}}))
      await s3.send(new DeleteBucketCommand({Bucket:bucket}))
    }finally{s3.destroy()}
  })
  const f=await executionFixture({productionTaskFixture:true,localStorage:true,storageBucket:bucket})
  t.after(f.close)
  const {owner,editor,viewer,admin}=f.actors
  const expect=async(status,actor,path,method='GET',body,key)=>{
    const r=await f.call(actor,path,method,body,key)
    assert.equal(r.status,status,JSON.stringify(r))
    return r.data
  }
  const workflow=await f.graph(['A'],[],{A:{label:'Fixture Output',delayMs:550}})
  const broken=await f.graph(['A'],[],{A:{fail:true}})
  const task=(definition,kind='workflow')=>({id:randomUUID(),phase:'production',title:'Production task',kind,instructions:'',required:true,
    dependsOn:[],workflowRef:kind==='manual'?null:{definitionId:definition.id,revision:1}})
  const primary=task(workflow),manual=task(workflow,'manual'),failure=task(broken)
  const plans=f.root+'/production-plans'
  const {id}=await expect(201,owner,plans,'POST',{title:'B02-A'})
  const plan=plans+'/'+id
  const draft={title:'B02-A',brief:{intentText:'Test',fields:{},materialIds:[]},tasks:[primary,manual,failure]}
  await expect(200,owner,plan+'/draft','PATCH',{...draft,expectedDraftVersion:1})
  await expect(200,owner,plan+'/brief','POST',{expectedDraftVersion:2})
  await expect(201,owner,plan+'/revisions','POST',{expectedDraftVersion:3})
  const path=(item=primary,revision=1)=>`${plan}/revisions/${revision}/tasks/${item.id}/runs`
  const upload=async(root,name)=>{
    const bytes=Buffer.from('Asset reference for Fixture\n')
    const session=await expect(201,owner,root+'/storage/uploads','POST',{fileName:name+'.txt',mediaType:'text/plain',sizeBytes:bytes.length})
    const put=await fetch(session.uploadUrl,{method:'PUT',headers:session.headers,body:bytes})
    assert.ok(put.ok)
    const {material}=await expect(201,owner,`${root}/storage/uploads/${session.uploadId}/complete`,'POST',{})
    return expect(201,owner,root+'/assets','POST',{name,materialId:material.materialId,specification:{
      usage:'Fixture',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[],
    }})
  }
  const reference=await upload(f.root,'B02 Input')
  const other=await expect(201,owner,'/api/v1/projects','POST',{name:'Other'})
  const otherRoot='/api/v1/projects/'+other.project.id
  const foreign=await upload(otherRoot,'Foreign Input')
  const bind=asset=>({nodeId:'A',portId:'asset',assetId:asset.asset.id,versionId:asset.version.id})
  const inputs=[bind(reference)]
  const prepare=(item=primary,actor=owner)=>expect(200,actor,path(item)+'/preflight','POST',{inputs})
  const start=(confirmation,item=primary,actor=owner)=>expect(202,actor,path(item),'POST',{confirmationId:confirmation.id})
  const history=(item=primary)=>expect(200,owner,path(item))
  const job=run=>f.root+'/workflows/executions/'+run.executionId

  const options=await expect(200,owner,path()+'/options')
  assert.equal(options.ports[0].required,false)
  assert.equal(options.compatible,true)
  assert.deepEqual(options.versions.map(item=>item.versionId),[reference.version.id])
  for(const actor of [viewer,admin]){
    await expect(404,actor,path()+'/options')
    await expect(404,actor,path()+'/preflight','POST',{inputs})
  }
  await expect(404,owner,path(primary,2)+'/options')
  await expect(404,owner,path().replace(f.projectId,other.project.id)+'/options')
  await expect(422,owner,path(manual)+'/options')
  await expect(422,owner,path()+'/preflight','POST',{inputs:[bind(foreign)]})
  await expect(422,owner,path()+'/preflight','POST',{inputs:[{...inputs[0],nodeId:'unknown'}]})
  await expect(422,owner,path()+'/preflight','POST',{inputs,model:'anything'})
  await expect(404,owner,path(),'POST',{confirmationId:randomUUID()})

  const token=await prepare()
  assert.equal(token.cost,0)
  await expect(404,editor,path(),'POST',{confirmationId:token.id})
  await expect(404,owner,path(failure),'POST',{confirmationId:token.id})
  const twin=await prepare()
  const startKey=randomUUID()
  const duplicate=await Promise.all([f.call(owner,path(),'POST',{confirmationId:token.id},startKey),f.call(owner,path(),'POST',{confirmationId:token.id},startKey)])
  assert.deepEqual(duplicate.map(r=>r.status).sort(),[200,202],JSON.stringify(duplicate))
  assert.deepEqual(duplicate[0].data,duplicate[1].data)
  const first=duplicate[0].data
  assert.equal((await f.call(owner,path(),'POST',{confirmationId:twin.id},startKey)).error.code,'IDEMPOTENCY_CONFLICT')
  await expect(409,owner,path(),'POST',{confirmationId:twin.id})
  await f.stop(f.children[0]);await f.launch('api')
  assert.deepEqual(await expect(200,owner,path(),'POST',{confirmationId:token.id},startKey),first)
  const queued=await expect(200,owner,job(first))
  await expect(200,owner,job(first)+'/cancel','POST',{expectedRevision:queued.revision})
  assert.equal((await history()).runs[0].jobState,'cancelled')
  assert.deepEqual(await expect(200,owner,path(),'POST',{confirmationId:token.id}),first)

  const stale=await prepare()
  await f.pool.query("UPDATE command_receipts SET result_snapshot=jsonb_set(result_snapshot,'{expiresAt}',to_jsonb((now()-interval '1 minute')::text)) WHERE id=$1",[stale.id])
  await expect(409,owner,path(),'POST',{confirmationId:stale.id})
  const staleInput=await prepare()
  await f.pool.query('UPDATE assets SET deleted_at=now() WHERE project_id=$1 AND id=$2',[f.projectId,reference.asset.id])
  await expect(422,owner,path(),'POST',{confirmationId:staleInput.id})
  await f.pool.query('UPDATE assets SET deleted_at=NULL WHERE project_id=$1 AND id=$2',[f.projectId,reference.asset.id])

  const second=await start(await prepare())
  assert.notEqual(second.taskRunId,first.taskRunId)
  const worker=await f.launch('worker')
  await until(async()=> (await history()).runs[0].jobState==='completed','Fixture completes')
  const list=await expect(200,owner,job(second)+'/outputs')
  const output=list.items[0].slots[0]
  assert.equal((await expect(200,owner,`${job(second)}/outputs/${output.outputId}/content`)).value,'Fixture Output')
  await expect(404,viewer,`${job(second)}/outputs/${output.outputId}/content`)
  const bad=await start(await prepare(failure),failure)
  await until(async()=> (await history(failure)).runs[0].jobState==='failed','failure is retained')
  assert.equal((await expect(200,owner,job(bad))).nodes[0].error,'definitive')

  const running=await start(await prepare())
  await until(()=>worker.messages.some(item=>item.event==='fake.start'&&item.executionId===running.executionId),'running cancel target starts')
  const detail=await expect(200,owner,job(running))
  await expect(202,owner,job(running)+'/cancel','POST',{expectedRevision:detail.revision})
  await until(async()=> (await history()).runs[0].jobState==='cancelled','Runtime acknowledges in-flight cancel')

  const uncertain=await start(await prepare())
  await until(()=>worker.messages.some(item=>item.event==='fake.start'&&item.executionId===uncertain.executionId),'Worker began the operation')
  const exit=once(worker,'exit')
  worker.kill('SIGKILL')
  await exit
  await f.pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE project_id=$1 AND execution_id=$2",[f.projectId,uncertain.executionId])
  const recovery=await f.launch('worker')
  await until(async()=> (await history()).runs[0].unresolved,'unknown result fenced')
  await expect(409,owner,path()+'/preflight','POST',{inputs})
  assert.equal(recovery.messages.filter(item=>item.event==='fake.start'&&item.executionId===uncertain.executionId).length,0)

  assert.equal((await expect(200,owner,`${job(second)}/outputs/${output.outputId}/content`)).value,'Fixture Output')
  const {rows:[counts]}=await f.pool.query(`SELECT
    (SELECT count(*)::int FROM production_task_executions) links,
    (SELECT count(*)::int FROM task_runs) runs,
    (SELECT count(*)::int FROM agent_invocations WHERE kind='model') models`)
  assert.deepEqual(counts,{links:5,runs:5,models:0})
  assert.ok(f.children.every(child=>!child.messages.some(item=>item.event==='outbound.blocked')))
})


test('D03-B dependencies require reviewed output and compatible Plan task contract', {timeout:60000},async t=>{
  const f=await executionFixture({productionTaskFixture:true})
  t.after(f.close)
  const {actors:{owner,viewer},call,root,pool}=f
  const graph=await f.graph(['A'],[],{A:{label:'dependency result'}})
  const ref={definitionId:graph.id,revision:1}
  const task=(kind,dependsOn=[])=>({id:randomUUID(),kind,dependsOn,reviewRequired:true,workflowRef:kind==='workflow'?ref:null,
    phase:'production',title:kind,instructions:'',required:true})
  const manual=task('manual'),upstream=task('workflow',[manual.id]),downstream=task('workflow',[upstream.id])
  const draft={title:'Dependency plan',brief:{intentText:'Test',fields:{},materialIds:[]},tasks:[manual,upstream,downstream]}
  const expect=async(status,path,method='GET',body,actor=owner)=>{
    const result=await call(actor,path,method,body)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  const {id}=await expect(201,root+'/production-plans','POST',{title:draft.title})
  const plan=root+'/production-plans/'+id
  await expect(200,plan+'/draft','PATCH',{...draft,expectedDraftVersion:1})
  await expect(200,plan+'/brief','POST',{expectedDraftVersion:2})
  await expect(201,plan+'/revisions','POST',{expectedDraftVersion:3})
  const path=(task,version=1)=>plan+'/revisions/'+version+'/tasks/'+task.id
  const check=task=>path(task)+'/runs/preflight'
  await expect(409,check(upstream),'POST',{})
  await expect(409,check(downstream),'POST',{})
  await expect(404,path(manual)+'/completion','POST',{},viewer)
  const done=await expect(200,path(manual)+'/completion','POST',{})
  assert.equal(done.completion.actorId,owner.user.id)
  assert.deepEqual(await expect(200,path(manual)+'/completion','POST',{}),done)
  await expect(422,path(upstream)+'/completion','POST',{})
  assert.equal((await pool.query('SELECT 1 FROM workflow_executions')).rowCount,0)
  const confirmation=await expect(200,check(upstream),'POST',{})
  const competing=await expect(200,check(upstream),'POST',{})
  const launches=await Promise.all([confirmation,competing].map(item=>call(owner,path(upstream)+'/runs','POST',{confirmationId:item.id})))
  assert.deepEqual(launches.map(item=>item.status).sort(),[202,409])
  const run=launches.find(item=>item.status===202).data
  await expect(409,check(downstream),'POST',{})
  const original=await expect(200,root+'/workflows/definitions/'+graph.id+'?revision=1')
  await expect(200,root+'/workflows/definitions/'+graph.id,'PATCH',{name:'Updated Workflow',expectedRevision:1})
  await f.launch('worker')
  await until(async()=> (await expect(200,path(upstream)+'/runs')).runs[0].status==='succeeded','upstream succeeds')
  const detail=await expect(200,root+'/workflows/executions/'+run.executionId)
  assert.equal(detail.execution.definitionRevision,1)
  assert.deepEqual(detail.definition,original)
  await expect(409,check(downstream),'POST',{})
  const candidates=await expect(200,path(upstream)+'/results')
  assert.ok(candidates.items.length)
  await expect(200,path(upstream)+'/results/selection','POST',{expectedRevision:0,choices:[{outputId:candidates.items[0].outputId,role:'primary'}]})
  await expect(200,check(downstream),'POST',{})
  assert.deepEqual((await expect(200,path(downstream)+'/runs')).runs,[])
  await expect(201,plan+'/revisions','POST',{expectedDraftVersion:4})
  await expect(409,path(upstream,2)+'/runs/preflight','POST',{})
  await expect(200,path(downstream,2)+'/runs/preflight','POST',{})
  assert.deepEqual((await expect(200,path(manual,2)+'/completion')).completion,null)
  assert.equal((await expect(200,path(upstream)+'/runs')).runs[0].executionId,run.executionId)
  assert.equal((await pool.query('SELECT 1 FROM workflow_executions')).rowCount,1)
  assert.equal((await pool.query('SELECT 1 FROM asset_versions')).rowCount,0)
})
