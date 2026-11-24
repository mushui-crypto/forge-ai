import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* caller may inject an isolated test database */ }
const connectionString=process.env.DATABASE_URL_TEST
const origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const cookieJar=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0])

test('P08.5-C4 business APIs use C1 sessions, C3 scopes and PostgreSQL repositories', {skip:!connectionString}, async t=>{
  const pool=createPostgresPool(connectionString,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
  const server=createForgeServer(config,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(path,{method='GET',body,cookie,csrf,key}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const register=async(email)=>{const response=await request('/api/v1/auth/register',{method:'POST',body:{email,password:'Forge-C4-Integration-Password-42!',displayName:email.split('@')[0]}});assert.equal(response.status,201);const data=(await response.json()).data;return {id:data.user.id,email,cookie:cookieJar(response).join('; '),csrf:data.csrfToken}}
  const call=(actor,path,method='GET',body,key=randomUUID())=>request(path,{method,body,cookie:actor.cookie,csrf:method==='GET'?undefined:actor.csrf,key:method==='GET'?undefined:key})
  const suffix=randomUUID(),owner=await register(`c4-owner-${suffix}@forge.example`),other=await register(`c4-other-${suffix}@forge.example`)
  const unauth=await request('/api/v1/projects/not-a-project/canvases');assert.equal(unauth.status,401)
  const projectCreateKey=`project-create-${suffix}`,projectResponse=await call(owner,'/api/v1/projects','POST',{name:'C4 API Project'},projectCreateKey);assert.equal(projectResponse.status,201)
  const project=(await projectResponse.json()).data.project,projectId=project.id,projectPath=`/api/v1/projects/${projectId}`
  const projectReplay=await call(owner,'/api/v1/projects','POST',{name:'C4 API Project'},projectCreateKey);assert.equal(projectReplay.status,201);assert.equal((await projectReplay.json()).data.project.id,projectId)
  const otherResponse=await call(other,'/api/v1/projects','POST',{name:'C4 Other Project'});assert.equal(otherResponse.status,201)
  const otherProject=(await otherResponse.json()).data.project
  const otherPath=`/api/v1/projects/${otherProject.id}`
  assert.equal((await call(owner,'/api/v1/projects')).status,200)
  assert.equal((await call(owner,projectPath)).status,200)
  assert.equal((await call(owner,`${projectPath}/members`)).status,200)
  await t.test('engine starters return ZIPs to project members',async()=>{
    const starterPath=engine=>`${projectPath}/game-engines/${engine}/starter`
    assert.equal((await request(starterPath('phaser'))).status,401)
    assert.equal((await call(other,starterPath('phaser'))).status,404)
    assert.equal((await call(owner,starterPath('unknown-engine'))).status,404)
    for(const engine of ['godot','phaser','cocos']){
      const download=await call(owner,starterPath(engine))
      assert.equal(download.status,200)
      assert.equal(download.headers.get('content-type'),'application/zip')
      assert.equal(download.headers.get('content-disposition'),`attachment; filename*=UTF-8''forge-${engine}-starter.zip`)
      assert.equal(Buffer.from(await download.arrayBuffer()).readUInt32LE(0),0x04034b50)
    }
  })
  assert.equal((await call(owner,`/api/v1/projects/${otherProject.id}/canvases`)).status,404)
  const creations=await Promise.all(['first','second','first'].map(key=>call(owner,`${projectPath}/canvases`,'POST',{},`canvas-${key}-${suffix}`)))
  assert.ok(creations.every(response=>response.status===201))
  const documents=await Promise.all(creations.map(async response=>(await response.json()).data))
  const canvas=documents[0]
  assert.ok(documents.every(document=>document.id===canvas.id))
  const canvasList=await call(owner,`${projectPath}/canvases`)
  assert.deepEqual((await canvasList.json()).data.canvases.map(document=>document.id),[canvas.id])
  const canvasPath=`${projectPath}/canvases/${canvas.id}`
  const detail=await call(owner,canvasPath);assert.equal(detail.status,200);assert.equal((await detail.json()).data.document.revision,1)
  const object={id:randomUUID(),projectId,documentId:canvas.id,kind:'text',position:{x:16,y:24},size:{width:240,height:80},content:{text:'Server canvas object'},references:[],source:{kind:'manual'},revision:1}
  const patched=await call(owner,canvasPath,'PATCH',{expectedRevision:1,upsert:[object],deleteIds:[]});assert.equal(patched.status,200)
  assert.equal((await call(owner,canvasPath,'PATCH',{expectedRevision:1,upsert:[object],deleteIds:[]})).status,409)
  assert.equal((await call(owner,`/api/v1/projects/${otherProject.id}/canvases/${canvas.id}`)).status,404)
  const otherCanvasResponse=await call(other,`${otherPath}/canvases`,'POST',{},`canvas-b-${suffix}`);assert.equal(otherCanvasResponse.status,201)
  const canvasB=(await otherCanvasResponse.json()).data
  const objectB={...object,id:randomUUID(),projectId:otherProject.id,documentId:canvasB.id,content:{text:'User B private object'}}
  assert.equal((await call(other,`${otherPath}/canvases/${canvasB.id}`,'PATCH',{expectedRevision:1,upsert:[objectB],deleteIds:[]})).status,200)
  assert.equal((await call(owner,canvasPath,'PATCH',{expectedRevision:2,upsert:[objectB],deleteIds:[]})).status,404)
  assert.equal((await call(owner,canvasPath,'PATCH',{expectedRevision:2,upsert:[],deleteIds:[objectB.id]})).status,404)
  const objectBUntouched=await pool.query('SELECT payload FROM canvas_objects WHERE project_id=$1 AND id=$2',[otherProject.id,objectB.id])
  assert.equal(objectBUntouched.rows[0].payload.content.text,'User B private object')
  const invitation=await call(owner,`${projectPath}/members/invitations`,'POST',{email:`c4-viewer-${suffix}@forge.example`,role:'viewer'});assert.equal(invitation.status,201)
  const inviteData=(await invitation.json()).data,viewer=await register(`c4-viewer-${suffix}@forge.example`)
  assert.equal((await call(viewer,'/api/v1/invitations/accept','POST',{token:inviteData.token})).status,200)
  assert.equal((await call(viewer,`${projectPath}/canvases`)).status,200)
  assert.equal((await call(viewer,canvasPath,'PATCH',{expectedRevision:2,upsert:[object],deleteIds:[]})).status,404)
  assert.equal((await call(viewer,projectPath,'PATCH',{expectedRevision:project.revision,name:'forbidden',description:'',visualStyle:'',constraints:[]})).status,404)
  const inviteRole=async(role,label)=>{const email=`c4-${label}-${suffix}@forge.example`,created=await call(owner,`${projectPath}/members/invitations`,'POST',{email,role});assert.equal(created.status,201);const token=(await created.json()).data.token,member=await register(email);assert.equal((await call(member,'/api/v1/invitations/accept','POST',{token})).status,200);return member}
  const editor=await inviteRole('editor','editor'),admin=await inviteRole('admin','admin')
  assert.equal((await call(editor,`${projectPath}/canvases`)).status,200)
  const editorObject={...object,content:{text:'Editor edit'}}
  assert.equal((await call(editor,canvasPath,'PATCH',{expectedRevision:2,upsert:[editorObject],deleteIds:[]})).status,200)
  assert.equal((await call(admin,`${projectPath}/canvases`)).status,200)
  assert.equal((await call(admin,canvasPath,'PATCH',{expectedRevision:3,upsert:[editorObject],deleteIds:[]})).status,404)
  const projectDetail=(await (await call(admin,projectPath)).json()).data
  assert.equal((await call(admin,projectPath,'PATCH',{expectedRevision:projectDetail.project.revision,name:'Admin updated project',description:projectDetail.context.description,visualStyle:projectDetail.context.visualStyle,constraints:projectDetail.context.constraints})).status,200)
  const ownerMembers=(await (await call(owner,`${projectPath}/members`)).json()).data.members
  const editorMembership=ownerMembers.find(member=>member.email===editor.email)
  assert.ok(editorMembership)
  const membershipLock=await pool.connect()
  await membershipLock.query('BEGIN')
  await membershipLock.query('SELECT id FROM project_memberships WHERE id=$1 FOR SHARE',[editorMembership.id])
  const downgradeInFlight=call(owner,`${projectPath}/members/${editorMembership.id}/role`,'PATCH',{role:'viewer'})
  await new Promise(resolve=>setTimeout(resolve,50))
  assert.equal((await call(editor,canvasPath,'PATCH',{expectedRevision:3,upsert:[{...editorObject,content:{text:'write before downgrade commits'}}],deleteIds:[]})).status,200)
  await membershipLock.query('COMMIT');membershipLock.release()
  assert.equal((await downgradeInFlight).status,200)
  assert.equal((await call(editor,canvasPath,'PATCH',{expectedRevision:4,upsert:[{...editorObject,content:{text:'stale role write'}}],deleteIds:[]})).status,404)
  assert.equal((await call(viewer,canvasPath,'PATCH',{expectedRevision:3,role:'owner',userId:owner.id,upsert:[object],deleteIds:[]})).status,404)
  const workflowCreateBody={name:'Server Definition',nodes:[],edges:[]},workflowKey=`workflow-create-${suffix}`
  assert.equal((await call(owner,`${projectPath}/workflows/definitions`,'POST',workflowCreateBody,workflowKey)).status,201)
  assert.equal((await call(owner,`${projectPath}/workflows/definitions`,'POST',workflowCreateBody,workflowKey)).status,201)
  const definitions=(await (await call(owner,`${projectPath}/workflows/definitions`)).json()).data.definitions
  assert.equal(definitions.length,1)
  const definition=definitions[0]
  assert.equal((await call(owner,`${projectPath}/workflows/definitions/${definition.id}`,'PATCH',{expectedRevision:1,name:'Updated',nodes:[],edges:[]})).status,200)
  assert.equal((await call(owner,`${projectPath}/workflows/definitions/${definition.id}`,'PATCH',{expectedRevision:1,name:'Stale',nodes:[],edges:[]})).status,409)

  // Seed real PostgreSQL rows with valid project/parent foreign keys, then exercise the HTTP routes.
  const seedId=label=>`${label}-${suffix}`, stamp=new Date().toISOString()
  const seedDomainRows=async(project,userId,definitionId)=>{
    const assetId=seedId(`asset-${project.id}`),versionId=seedId(`version-${project.id}`),materialId=seedId(`material-${project.id}`),taskId=seedId(`task-${project.id}`),runId=seedId(`run-${project.id}`),invocationId=seedId(`invocation-${project.id}`),executionId=seedId(`execution-${project.id}`),nodeId=seedId(`node-${project.id}`),reviewId=seedId(`review-${project.id}`),exportId=seedId(`export-${project.id}`)
    const asset={id:assetId,projectId:project.id,name:'Route fixture',revision:1,currentVersionId:versionId,deletedAt:null,createdAt:stamp,updatedAt:stamp,description:'fixture',tags:[]}
    const metadata={projectId:project.id,materialId,uri:`fixture://${project.id}/${versionId}`,originalFileName:'route-fixture.bin',mediaType:'application/octet-stream',sizeBytes:5,sha256:'a'.repeat(64),actual:{},mock:true,state:'pinned',createdAt:stamp}
    const version={id:versionId,projectId:project.id,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,createdAt:stamp,specificationSnapshot:{},material:{...metadata,id:materialId},actualMetadata:{},sourceSnapshot:{},changeNote:'route fixture'}
    const context={projectId:project.id,assets:[]}
    const task={id:taskId,projectId:project.id,revision:1,createdAt:stamp,updatedAt:stamp,creationContextSnapshot:context}
    const run={id:runId,projectId:project.id,taskId,runNumber:1,status:'completed',createdAt:stamp,completedAt:stamp,planSnapshot:{},contextSnapshot:context}
    const workflowDef=(await pool.query('SELECT revision,payload FROM workflow_definitions WHERE project_id=$1 AND id=$2',[project.id,definitionId])).rows[0]
    const definitionPayload=workflowDef?.payload ?? {id:definitionId,projectId:project.id,revision:1,name:'Seed definition',nodes:[{id:'seed-node'}],edges:[],createdAt:stamp}
    if(!workflowDef) {
      await pool.query('INSERT INTO workflow_definitions(id,project_id,revision,created_at,payload) VALUES($1,$2,1,$3,$4)',[definitionId,project.id,stamp,definitionPayload])
      await pool.query('INSERT INTO workflow_definition_revisions(project_id,definition_id,revision,created_at,payload) VALUES($1,$2,1,$3,$4)',[project.id,definitionId,stamp,definitionPayload])
    }
    const workflowRevision=Number(workflowDef?.revision??1)
    const node={id:nodeId,projectId:project.id,executionId,nodeId:'seed-node',status:'pending',attempts:1,inputRefs:[],outputRefs:[]}
    const execution={id:executionId,projectId:project.id,taskRunId:runId,workflowDefinitionId:definitionId,workflowRevision,status:'pending',createdAt:stamp,completedAt:null,definitionSnapshot:definitionPayload,contextSnapshot:context,nodeRuns:[node]}
    const review={id:reviewId,projectId:project.id,taskRunId:runId,workflowExecutionId:null,nodeRunId:null,targetAssetId:null,targetVersionId:null,status:'pending',createdAt:stamp,revision:1}
    const reviewAction={id:seedId(`review-action-${project.id}`),projectId:project.id,reviewId,taskRunId:runId,decision:'request_changes',actorId:userId,createdAt:stamp,idempotencyKey:seedId(`review-action-key-${project.id}`)}
    const reviewOperation={id:seedId(`review-op-${project.id}`),projectId:project.id,reviewId,operationKind:'open',idempotencyKey:seedId(`review-op-key-${project.id}`),payloadHash:'review-fixture-hash',state:'completed',revision:1,createdAt:stamp}
    const exportRecord={id:exportId,projectId:project.id,actorId:userId,idempotencyKey:seedId(`key-${project.id}`),payloadHash:'fixture-hash',status:'prepared',sourceSnapshot:[],file:null,revision:1,createdAt:stamp,updatedAt:stamp}
    await pool.query('INSERT INTO assets(id,project_id,name,revision,current_version_id,created_at,updated_at,payload) VALUES($1,$2,$3,1,$4,$5,$5,$6)',[assetId,project.id,asset.name,versionId,stamp,asset])
    await pool.query('INSERT INTO asset_versions(id,project_id,asset_id,version_number,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload) VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9)',[versionId,project.id,assetId,stamp,{},version.material,{}, {},version])
    await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),project.id,materialId,metadata.uri,metadata.sha256,metadata.sizeBytes,metadata])
    await pool.query('INSERT INTO asset_version_materials(id,project_id,version_id,material_id,snapshot,created_at) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),project.id,versionId,materialId,metadata,stamp])
    await pool.query('INSERT INTO tasks(id,project_id,revision,created_at,updated_at,creation_context_snapshot,payload) VALUES($1,$2,1,$3,$3,$4,$5)',[taskId,project.id,stamp,context,task])
    await pool.query('INSERT INTO task_runs(id,project_id,task_id,run_number,status,created_at,completed_at,plan_snapshot,context_snapshot,payload) VALUES($1,$2,$3,1,$4,$5,$5,$6,$7,$8)',[runId,project.id,taskId,'completed',stamp,{},context,run])
    await pool.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,completed_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8)',[invocationId,project.id,taskId,runId,'model','succeeded',stamp,{id:invocationId,projectId:project.id,taskId,taskRunId:runId,kind:'model',status:'succeeded',startedAt:stamp,completedAt:stamp}])
    await pool.query('INSERT INTO workflow_executions(id,project_id,task_run_id,workflow_definition_id,workflow_revision,status,created_at,completed_at,definition_snapshot,context_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10)',[executionId,project.id,runId,definitionId,workflowRevision,'pending',stamp,definitionPayload,context,execution])
    await pool.query('INSERT INTO workflow_node_runs(id,project_id,execution_id,node_id,status,attempts,payload) VALUES($1,$2,$3,$4,$5,1,$6)',[nodeId,project.id,executionId,'seed-node','pending',node])
    await pool.query('INSERT INTO reviews(id,project_id,task_run_id,workflow_execution_id,node_run_id,target_asset_id,target_version_id,status,created_at,payload) VALUES($1,$2,$3,NULL,NULL,NULL,NULL,$4,$5,$6)',[reviewId,project.id,runId,'pending',stamp,review])
    await pool.query('INSERT INTO review_actions(id,project_id,review_id,idempotency_key,created_at,payload) VALUES($1,$2,$3,$4,$5,$6)',[reviewAction.id,project.id,reviewId,reviewAction.idempotencyKey,stamp,reviewAction])
    await pool.query('INSERT INTO review_operations(id,project_id,review_id,operation_kind,idempotency_key,payload_hash,state,revision,created_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8,$9)',[reviewOperation.id,project.id,reviewId,'open',reviewOperation.idempotencyKey,reviewOperation.payloadHash,'completed',stamp,reviewOperation])
    await pool.query('INSERT INTO export_records(id,project_id,revision,actor_id,idempotency_key,payload_hash,status,source_snapshot,created_at,updated_at,payload) VALUES($1,$2,1,$3,$4,$5,$6,$7,$8,$8,$9)',[exportId,project.id,userId,exportRecord.idempotencyKey,'fixture-hash','prepared',[],stamp,exportRecord])
    return {assetId,versionId,materialId,taskId,runId,invocationId,executionId,nodeId,reviewId,exportId}
  }
  const resourceA=await seedDomainRows(project,owner.id,definition.id),resourceB=await seedDomainRows(otherProject,other.id,seedId('wf-b'))
  const pageFixtures=Array.from({length:101},(_,index)=>{
    const id=randomUUID(),versionId=randomUUID(),createdAt=new Date(Date.now()+index).toISOString()
    const asset={id,projectId:project.id,name:`Paged asset ${String(index).padStart(3,'0')}`,revision:1,currentVersionId:versionId,deletedAt:null,createdAt,updatedAt:createdAt,description:'pagination fixture',tags:[]}
    const version={id:versionId,projectId:project.id,assetId:id,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,createdAt,specificationSnapshot:{},material:{id:`material-${id}`,uri:`fixture://${id}`,mediaType:null,mock:true},actualMetadata:{},sourceSnapshot:{},changeNote:'pagination fixture'}
    return {asset,version}
  })
  await pool.query(`INSERT INTO assets(id,project_id,name,revision,current_version_id,created_at,updated_at,payload)
    SELECT id,project_id,name,revision,current_version_id,created_at,updated_at,payload FROM jsonb_to_recordset($1::jsonb)
    AS x(id text,project_id text,name text,revision integer,current_version_id text,created_at timestamptz,updated_at timestamptz,payload jsonb)`,
    [JSON.stringify(pageFixtures.map(({asset})=>({id:asset.id,project_id:project.id,name:asset.name,revision:1,current_version_id:asset.currentVersionId,created_at:asset.createdAt,updated_at:asset.updatedAt,payload:asset})))])
  await pool.query(`INSERT INTO asset_versions(id,project_id,asset_id,version_number,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload)
    SELECT id,project_id,asset_id,version_number,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload FROM jsonb_to_recordset($1::jsonb)
    AS x(id text,project_id text,asset_id text,version_number integer,created_at timestamptz,specification_snapshot jsonb,material_ref jsonb,actual_metadata jsonb,source_snapshot jsonb,payload jsonb)`,
    [JSON.stringify(pageFixtures.map(({version})=>({id:version.id,project_id:project.id,asset_id:version.assetId,version_number:1,created_at:version.createdAt,specification_snapshot:version.specificationSnapshot,material_ref:version.material,actual_metadata:version.actualMetadata,source_snapshot:version.sourceSnapshot,payload:version})))])
  const readAllAssetPages=async(path,actor)=>{
    const items=[];let cursor=null
    do{
      const query=new URLSearchParams({limit:'37'});if(cursor)query.set('cursor',cursor)
      const response=await call(actor,`${path}?${query}`);assert.equal(response.status,200)
      const page=(await response.json()).data;items.push(...page.items);cursor=page.nextCursor
    }while(cursor)
    return items
  }
  const projectPageItems=await readAllAssetPages(`${projectPath}/assets`,owner)
  assert.equal(projectPageItems.length,102)
  assert.equal(new Set(projectPageItems.map(item=>item.id)).size,102)
  const firstProjectPage=(await (await call(owner,`${projectPath}/assets?limit=50`)).json()).data
  assert.equal(firstProjectPage.items.length,50);assert.ok(firstProjectPage.nextCursor)
  assert.equal((await call(owner,`${projectPath}/assets?limit=51`)).status,422)
  const globalItems=await readAllAssetPages('/api/v1/library/assets',owner)
  assert.equal(globalItems.length,102);assert.ok(globalItems.every(item=>item.projectId===project.id))
  assert.equal((await call(owner,`/api/v1/library/assets?projectId=${otherProject.id}`)).status,404)
  const otherGlobal=(await call(other,'/api/v1/library/assets')).json()
  assert.ok((await otherGlobal).data.items.every(item=>item.projectId===otherProject.id))
  assert.equal((await (await call(owner,'/api/v1/library/assets/recent')).json()).data.items.length,4)
  const summary=(await (await call(owner,`${projectPath}/assets/summary`)).json()).data
  assert.equal(summary.count,102);assert.equal(summary.items.length,4)
  assert.equal(summary.typeCounts.other,102)
  assert.equal((await call(owner,`${projectPath}/assets`)).status,200)
  const assetDetail=(await call(owner,`${projectPath}/assets/${resourceA.assetId}`));assert.equal(assetDetail.status,200)
  const assetDetailData=(await assetDetail.json()).data
  assert.equal(assetDetailData.versionMaterials[resourceA.versionId][0].materialId,resourceA.materialId)
  const assetVersionsResponse=await call(owner,`${projectPath}/assets/${resourceA.assetId}/versions`)
  assert.equal(assetVersionsResponse.status,200);assert.equal((await assetVersionsResponse.json()).data.versions.length,1)
  const assetEdited=await call(owner,`${projectPath}/assets/${resourceA.assetId}`,'PATCH',{expectedRevision:1,name:'Route fixture edited'})
  assert.equal(assetEdited.status,200)
  assert.equal((await call(owner,`${projectPath}/assets/${resourceA.assetId}`,'DELETE',{expectedRevision:2})).status,200)
  assert.equal((await call(owner,`${projectPath}/assets/${resourceA.assetId}/restore`,'POST',{expectedRevision:3})).status,200)
  assert.equal((await call(owner,`${projectPath}/tasks`)).status,200)
  assert.equal((await call(owner,`${projectPath}/tasks/${resourceA.taskId}`)).status,200)
  const invocationsResponse=await call(owner,`${projectPath}/tasks/${resourceA.taskId}/invocations`)
  assert.equal(invocationsResponse.status,200);assert.equal((await invocationsResponse.json()).data.invocations.length,1)
  assert.equal((await call(owner,`${projectPath}/runs/${resourceA.runId}`)).status,200)
  assert.equal((await call(owner,`${projectPath}/workflows/executions`)).status,200)
  const workflowExecutionResponse=await call(owner,`${projectPath}/workflows/executions/${resourceA.executionId}`)
  assert.equal(workflowExecutionResponse.status,200);assert.equal((await workflowExecutionResponse.json()).data.nodeRuns.length,1)
  assert.equal((await call(owner,`${projectPath}/reviews`)).status,200)
  const reviewDetail=await call(owner,`${projectPath}/reviews/${resourceA.reviewId}`)
  assert.equal(reviewDetail.status,200);assert.equal((await reviewDetail.json()).data.actions.length,1)
  assert.equal((await call(owner,`${projectPath}/exports`)).status,200)
  assert.equal((await call(owner,`${projectPath}/exports/${resourceA.exportId}`)).status,200)
  const preparedExport=await call(owner,`${projectPath}/exports`,'POST',{format:'original',sources:[{assetId:resourceA.assetId,assetVersionId:resourceA.versionId}]})
  assert.equal(preparedExport.status,202,await preparedExport.clone().text())
  const exportId=(await preparedExport.json()).data.id
  const exportSnapshot=(await (await call(owner,`${projectPath}/exports/${exportId}`)).json()).data.record
  assert.equal(exportSnapshot.sourceSnapshot[0].asset.id,resourceA.assetId)
  assert.equal(exportSnapshot.sourceSnapshot[0].version.id,resourceA.versionId)
  const exportDetail=(await (await call(owner,`${projectPath}/exports/${exportId}`)).json()).data
  assert.equal(exportDetail.history.length,1)
  const idorPaths=[`${otherPath}`,`${projectPath}/assets/${resourceB.assetId}`,`${projectPath}/assets/${resourceB.assetId}/versions`,`${projectPath}/tasks/${resourceB.taskId}`,`${projectPath}/tasks/${resourceB.taskId}/invocations`,`${projectPath}/runs/${resourceB.runId}`,`${projectPath}/workflows/definitions/${seedId('wf-b')}`,`${projectPath}/workflows/executions/${resourceB.executionId}`,`${projectPath}/reviews/${resourceB.reviewId}`,`${projectPath}/exports/${resourceB.exportId}`]
  for(const path of idorPaths) assert.equal((await call(owner,path)).status,404,`cross-project route must be hidden: ${path}`)
  const ownInvocationBody=JSON.stringify((await (await call(owner,`${projectPath}/tasks/${resourceA.taskId}/invocations`)).json()).data)
  const ownExecutionBody=JSON.stringify((await (await call(owner,`${projectPath}/workflows/executions/${resourceA.executionId}`)).json()).data)
  assert.equal(ownInvocationBody.includes(resourceB.invocationId),false)
  assert.equal(ownExecutionBody.includes(resourceB.nodeId),false)
  assert.equal((await call(owner,`${projectPath}/assets/${resourceB.assetId}`,'PATCH',{expectedRevision:1,name:'attack'})).status,404)
  assert.equal((await call(owner,`${projectPath}/assets/${resourceB.assetId}`,'DELETE',{expectedRevision:1})).status,404)
  assert.equal((await call(owner,`${projectPath}/exports`,'POST',{format:'original',sources:[{assetId:resourceB.assetId,assetVersionId:resourceB.versionId}]})).status,404)
  const referenceAttack={...object,id:randomUUID(),references:[{assetId:resourceB.assetId,versionId:resourceB.versionId}]}
  assert.equal((await call(owner,canvasPath,'PATCH',{expectedRevision:2,upsert:[referenceAttack],deleteIds:[]})).status,404)
  const referenceAttackRow=await pool.query('SELECT 1 FROM canvas_objects WHERE project_id=$1 AND id=$2',[projectId,referenceAttack.id])
  assert.equal(referenceAttackRow.rowCount,0)
  const untouchedAsset=await pool.query('SELECT payload,deleted_at FROM assets WHERE project_id=$1 AND id=$2',[otherProject.id,resourceB.assetId])
  assert.equal(untouchedAsset.rows[0].payload.name,'Route fixture');assert.equal(untouchedAsset.rows[0].deleted_at,null)
  const bAudit=await pool.query("SELECT count(*)::int AS count FROM security_audit_events WHERE project_id=$1 AND result='success' AND resource_id=$2",[otherProject.id,resourceB.assetId])
  assert.equal(bAudit.rows[0].count,0)
  const deniedAudit=await pool.query("SELECT count(*)::int AS count FROM security_audit_events WHERE project_id=$1 AND action='authorization.denied' AND result='denied'",[project.id])
  assert.ok(deniedAudit.rows[0].count>=idorPaths.length-1,`denial audit rows: ${deniedAudit.rows[0].count}`)
  const dTask=await call(owner,`${projectPath}/tasks`,'POST',{intent:'D runtime task creation'});assert.equal(dTask.status,201)
  const sessionLock=await pool.connect()
  await sessionLock.query('BEGIN')
  await sessionLock.query("SELECT id FROM identity_sessions WHERE user_id=$1 AND revoked_at IS NULL FOR SHARE",[owner.id])
  const writeDuringRevoke=call(owner,`${projectPath}/canvases`,'POST',{},`session-race-${suffix}`)
  await new Promise(resolve=>setTimeout(resolve,50))
  const logoutDuringWrite=call(owner,'/api/v1/auth/logout','POST',{})
  await new Promise(resolve=>setTimeout(resolve,50))
  await sessionLock.query('COMMIT');sessionLock.release()
  const [racingWrite,racingLogout]=await Promise.all([writeDuringRevoke,logoutDuringWrite])
  assert.ok([201,401].includes(racingWrite.status))
  assert.equal(racingLogout.status,200)
  assert.equal((await call(owner,`${projectPath}/canvases`,'POST',{},`after-logout-${suffix}`)).status,401)
  await pool.query("UPDATE identity_sessions SET created_at=now()-interval '1 hour',idle_expires_at=now()-interval '1 second',expires_at=now()-interval '1 second' WHERE user_id=$1",[viewer.id])
  assert.equal((await call(viewer,`${projectPath}/canvases`)).status,401)
})
