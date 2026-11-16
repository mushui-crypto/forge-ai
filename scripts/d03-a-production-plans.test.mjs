import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import {CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client} from '@aws-sdk/client-s3'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'

test('D03-A project planning, references, roles, restart and immutable history without dispatch', {timeout:60000}, async t=>{
  const bucket = `forge-d03-${randomUUID()}`
  const s3 = new S3Client({region:'us-east-1',endpoint:'http://127.0.0.1:9000',forcePathStyle:true,
    credentials:{accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}})
  await s3.send(new CreateBucketCommand({Bucket:bucket}))
  t.after(async()=>{
    try {
      const {Contents=[]} = await s3.send(new ListObjectsV2Command({Bucket:bucket}))
      if(Contents.length)await s3.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:Contents.map(({Key})=>({Key}))}}))
      await s3.send(new DeleteBucketCommand({Bucket:bucket}))
    } finally { s3.destroy() }
  })
  const f = await executionFixture({localStorage:true,storageBucket:bucket})
  t.after(f.close)
  const {owner,editor,admin,viewer} = f.actors
  const root = f.root+'/production-plans'
  async function expect(status,actor,url,method='GET',body,key) {
    const r = await f.call(actor,url,method,body,key)
    assert.equal(r.status,status,JSON.stringify(r))
    return r.data
  }
  const counts = async()=> (await f.pool.query(`SELECT
    (SELECT count(*) FROM task_runs) task_runs,
    (SELECT count(*) FROM tasks) tasks,
    (SELECT count(*) FROM server_agent_jobs) agent_jobs,
    (SELECT count(*) FROM agent_invocations) invocations,
    (SELECT count(*) FROM workflow_executions) executions,
    (SELECT count(*) FROM server_workflow_jobs) workflow_jobs`)).rows[0]
  const initialCounts = await counts()
  const workflow = await f.graph(['A'],[])
  const upload = async(path, name)=>{
    const bytes = Buffer.from('D03-A reference fixture\n')
    const session = await expect(201,owner,path+'/storage/uploads','POST',{fileName:name,mediaType:'text/plain',sizeBytes:bytes.length})
    const put = await fetch(session.uploadUrl,{method:'PUT',headers:session.headers,body:bytes})
    assert.ok(put.ok,await put.text())
    const {material} = await expect(201,owner,path+'/storage/uploads/'+session.uploadId+'/complete','POST',{})
    return material
  }
  const material = await upload(f.root,'reference.txt')
  const other = await expect(201,owner,'/api/v1/projects','POST',{name:'Second project'})
  const otherRoot = '/api/v1/projects/'+other.project.id
  const foreign = await upload(otherRoot,'foreign.txt')
  await expect(401,null,root)
  await expect(404,admin,root,'POST',{title:'Denied'})
  await expect(404,viewer,root,'POST',{title:'Denied'})

  const key = randomUUID(), create = {title:'Game production'}
  const writes = await Promise.all([expect(201,owner,root,'POST',create,key),expect(201,owner,root,'POST',create,key)])
  assert.deepEqual(writes[0],writes[1])
  const {id,draftVersion} = writes[0]
  const path = root+'/'+id
  await expect(409,owner,root,'POST',{title:'Conflicting key reuse'},key)
  assert.equal((await expect(200,owner,root)).plans.length,1)
  assert.equal((await expect(200,owner,otherRoot+'/production-plans')).plans.length,0)
  await expect(404,owner,otherRoot+'/production-plans/'+id)
  await expect(404,viewer,otherRoot+'/production-plans')
  await expect(404,viewer,otherRoot+'/production-plans/'+id)
  assert.equal((await expect(200,viewer,path)).draft,undefined)
  assert.equal((await expect(200,admin,path)).proposals,undefined)

  const brief={intentText:'Build a playable prototype',fields:{style:'Industrial',deliverables:'Design notes'},materialIds:[material.materialId]}
  const draft={title:create.title,brief,tasks:[],expectedDraftVersion:draftVersion}
  await expect(404,editor,path+'/draft','PATCH',{...draft,brief:{...brief,materialIds:[foreign.materialId]}})
  const update = await expect(200,editor,path+'/draft','PATCH',draft)
  assert.deepEqual((await expect(200,owner,path)).draft.brief,brief)
  const race = await Promise.all(['Concurrent A','Concurrent B'].map(title=>
    f.call(owner,path+'/draft','PATCH',{...draft,title,expectedDraftVersion:update.draftVersion})))
  assert.deepEqual(race.map(item=>item.status).sort(),[200,409])
  const version = race.find(item=>item.status===200).data.draftVersion
  await expect(409,owner,path+'/draft','PATCH',draft)
  await expect(404,owner,path+'/proposals','POST',{expectedDraftVersion:version})
  const confirmed=await expect(200,owner,path+'/brief','POST',{expectedDraftVersion:version})
  assert.equal((await expect(200,owner,path)).briefConfirmed,true)
  const blocked = await f.call(owner,f.root+'/storage/materials/'+material.materialId,'DELETE',{})
  assert.equal(blocked.status,409)
  assert.equal(blocked.error.code,'MATERIAL_REFERENCED')

  const task=(title,phase='planning',workflowRef=null,dependsOn=[])=>({
    id:randomUUID(),title,phase,instructions:'Fixture task',kind:workflowRef?'workflow':'manual',
    required:true,dependsOn,workflowRef,
  })
  const first=task('First'), parallel=task('Parallel')
  const production=task('Produce','production',{definitionId:workflow.id,revision:1},[first.id,parallel.id])
  const edited=[first,parallel,production]
  const save=(tasks,expectedDraftVersion=confirmed.draftVersion)=>({ ...draft,tasks,expectedDraftVersion })
  for(const dependsOn of [[first.id],[production.id],[randomUUID()],[parallel.id,parallel.id]]){
    await expect(422,owner,path+'/draft','PATCH',save([{...first,dependsOn},parallel,production]))
  }
  await expect(422,owner,path+'/draft','PATCH',save([first,first]))
  const otherWorkflow=(await expect(201,owner,otherRoot+'/workflows/definitions','POST',{
    schemaVersion:2,name:'Second project',nodes:workflow.nodes,edges:[],
  })).id
  for(const workflowRef of [{definitionId:otherWorkflow,revision:1},{definitionId:workflow.id,revision:999}]){
    await expect(404,owner,path+'/draft','PATCH',save([first,parallel,{...production,workflowRef}]))
  }
  const edit = await expect(200,editor,path+'/draft','PATCH',save(edited))
  assert.deepEqual((await expect(200,owner,path)).draft.tasks,edited)
  assert.equal((await expect(200,owner,path)).creator_user_id,owner.user.id)
  await expect(404,owner,path+'/proposal-decision','POST',{expectedDraftVersion:edit.draftVersion})
  for(const suffix of [
    '/revisions/1/tasks/'+production.id+'/results/selection', '/revisions/1/batches', '/revisions/1/batches/preflight',
    '/revisions/1/batches/batch/control',
  ]){
    await expect(404,owner,path+suffix,'POST',{})
  }
  await expect(503,owner,path+'/revisions/1/tasks/'+production.id+'/runs','POST',{})
  await expect(503,owner,path+'/revisions/1/tasks/'+production.id+'/runs/preflight','POST',{})
  await expect(422,owner,path+'/revisions','POST',{expectedDraftVersion:edit.draftVersion,proposalId:randomUUID()})
  const commitKey = randomUUID()
  const commit = await expect(201,owner,path+'/revisions','POST',{expectedDraftVersion:edit.draftVersion},commitKey)
  assert.deepEqual(await expect(201,owner,path+'/revisions','POST',{expectedDraftVersion:edit.draftVersion},commitKey),commit)
  const history = await expect(200,owner,path+'/revisions/1')
  assert.deepEqual(history.snapshot.tasks,edited)
  assert.equal(history.brief_revision,1)
  assert.equal((await expect(200,viewer,path+'/revisions/1')).snapshot,undefined)
  const workflowPath=f.root+'/workflows/definitions/'+workflow.id
  assert.equal((await expect(200,owner,workflowPath,'PATCH',{name:'Workflow v2',expectedRevision:1})).revision,2)
  const revisedBrief={...brief,fields:{deliverables:'New deliverable'}}
  const replacement=task('Replacement')
  const changes=[replacement,first,{...production,title:'Second revision',dependsOn:[replacement.id,first.id]}]
  const next=await expect(200,owner,path+'/draft','PATCH',{...draft,brief:revisedBrief,tasks:changes,expectedDraftVersion:commit.draftVersion})
  await expect(409,owner,path+'/revisions','POST',{expectedDraftVersion:next.draftVersion})
  const originalApi=f.children[0]
  await f.stop(originalApi)
  await f.launch('api')
  const recovered=await expect(200,owner,path)
  assert.deepEqual(recovered.draft,{brief:revisedBrief,tasks:changes})
  const revised=await expect(200,owner,path+'/brief','POST',{expectedDraftVersion:recovered.draft_version})
  const latest=await expect(201,owner,path+'/revisions','POST',{expectedDraftVersion:revised.draftVersion})
  assert.deepEqual(await expect(200,owner,path+'/revisions/1'),history)
  const history2=await expect(200,owner,path+'/revisions/2')
  assert.equal(history2.brief_revision,2)
  assert.deepEqual(history2.snapshot.tasks,changes)
  assert.equal(history2.snapshot.tasks[2].workflowRef.revision,1)
  const evidence=(await f.pool.query(`SELECT
    (SELECT count(*)::int FROM production_plan_proposals) proposals,
    (SELECT count(*)::int FROM production_plan_revisions WHERE proposal_id IS NULL) manual,
    (SELECT count(*)::int FROM schema_migrations WHERE version LIKE '025_%') migration,
    (SELECT count(*)::int FROM schema_migrations WHERE version ~ '^02[7-9]_|^030_') forbidden`)).rows[0]
  assert.deepEqual(evidence,{proposals:0,manual:2,migration:1,forbidden:0})
  await expect(200,owner,workflowPath+'/archive','POST',{expectedRevision:2})
  await expect(404,owner,path+'/draft','PATCH',{...draft,brief:revisedBrief,tasks:changes,expectedDraftVersion:latest.draftVersion})
  await expect(404,owner,path+'/revisions','POST',{expectedDraftVersion:latest.draftVersion})
  assert.deepEqual(await expect(200,owner,path+'/revisions/2'),history2)
  await f.pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[f.projectId,editor.user.id])
  await expect(404,editor,path)
  const disposable = await expect(201,owner,'/api/v1/projects','POST',{name:'Disposable planning project'})
  const disposableRoot = '/api/v1/projects/'+disposable.project.id
  const disposablePlan = await expect(201,owner,disposableRoot+'/production-plans','POST',{title:'Disposable'})
  const disposablePath = disposableRoot+'/production-plans/'+disposablePlan.id
  const saved = await expect(200,owner,disposablePath+'/draft','PATCH',{
    title:'Disposable',brief:{intentText:'Use no attachments',fields:{},materialIds:[]},tasks:[edited[0]],expectedDraftVersion:1,
  })
  const frozen = await expect(200,owner,disposablePath+'/brief','POST',{expectedDraftVersion:saved.draftVersion})
  await expect(201,owner,disposablePath+'/revisions','POST',{expectedDraftVersion:frozen.draftVersion})
  await expect(200,owner,disposableRoot,'DELETE')
  await expect(404,owner,disposablePath)
  assert.deepEqual(await counts(),initialCounts)
  assert.ok(f.children.every(child=>!child.messages.some(item=>item.event==='outbound.blocked')))
})
