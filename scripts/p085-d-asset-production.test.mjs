import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash,randomUUID} from 'node:crypto'
try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{}
process.env.FORGE_S3_ENDPOINT='http://127.0.0.1:9000';process.env.FORGE_S3_REGION='us-east-1';process.env.FORGE_S3_BUCKET='forge-p085d-generated-assets';process.env.FORGE_S3_ACCESS_KEY_ID='forge-local-s3';process.env.FORGE_S3_SECRET_ACCESS_KEY='forge-local-only-secret';process.env.FORGE_S3_FORCE_PATH_STYLE='true'
const connectionString=process.env.DATABASE_URL_TEST,origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const jar=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ')

test('P08.5-D generated-asset pipeline persists verified RustFS bytes and formal AssetVersion (deterministic provider; not live TokenBox)',{skip:!connectionString},async t=>{
  const {createPostgresPool,migratePostgres}=await import('../server/src/persistence/postgres.ts'),{createForgeServer}=await import('../server/src/index.ts'),{ServerAgentRunner}=await import('../server/src/modules/agent-runtime/runner.ts'),{IdentityService}=await import('../server/src/modules/identity/service.ts'),{createStorageProviderFromEnvironment}=await import('../server/src/modules/storage/provider.ts')
  const pool=createPostgresPool(connectionString,{max:10});t.after(()=>pool.end());await migratePostgres(pool)
  const server=createForgeServer(config,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://127.0.0.1:${server.address().port}`,request=(path,{method='GET',body,cookie,csrf,key=randomUUID()}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method==='GET'?{}:{'Idempotency-Key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const suffix=randomUUID(),registered=await request('/api/v1/auth/register',{method:'POST',body:{email:`p085d-prod-${suffix}@forge.example`,password:'Forge-D-Production-Password-42!',displayName:'D Asset'}});assert.equal(registered.status,201)
  const auth=(await registered.json()).data,actor={cookie:jar(registered),csrf:auth.csrfToken},projectResponse=await request('/api/v1/projects',{method:'POST',body:{name:'D generated asset integration'},cookie:actor.cookie,csrf:actor.csrf});assert.equal(projectResponse.status,201)
  const project=(await projectResponse.json()).data.project,path=`/api/v1/projects/${project.id}`,taskResponse=await request(`${path}/tasks`,{method:'POST',body:{intent:'Generate a small game concept image.'},cookie:actor.cookie,csrf:actor.csrf});assert.equal(taskResponse.status,201)
  const task=(await taskResponse.json()).data.task,planResponse=await request(`${path}/tasks/${task.id}/plan`,{method:'POST',body:{runtimeMode:'mock'},cookie:actor.cookie,csrf:actor.csrf});assert.equal(planResponse.status,201)
  const plan=(await planResponse.json()).data,toolInput={name:'Generated concept',usage:'Game concept art',visualStyle:'industrial concept painting',engine:null,constraints:['single image','no text']}
  const step={id:'generated-image',title:'Create concept image',tool:'asset_specification.create',input:toolInput,dependsOn:[],expectedOutput:'Verified PNG and formal AssetVersion',completionCriteria:'AssetVersion has a verified Material'}
  await pool.query("UPDATE agent_plan_details SET payload=jsonb_set(jsonb_set(payload,'{runtimeMode}','\"tokenbox\"'::jsonb),'{steps}',$4::jsonb) WHERE project_id=$1 AND task_id=$2 AND plan_revision=$3",[project.id,task.id,plan.plan.revision,JSON.stringify([step])])
  const started=await request(`${path}/tasks/${task.id}/confirm`,{method:'POST',body:{expectedRevision:plan.plan.revision},cookie:actor.cookie,csrf:actor.csrf});assert.equal(started.status,202);const run=(await started.json()).data.run
  const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x00,0x00,0x00,0x00]),digest=createHash('sha256').update(png).digest('hex');let calls=0,lastImageRequest
  const fakeProvider={image:async input=>{calls++;lastImageRequest=input;return{bytes:png,revisedPrompt:'deterministic integration fixture',requestId:'fake-provider-request',usage:{inputTokens:null,outputTokens:null,totalTokens:null},modelId:'test-only-image'}}}
  const runner=new ServerAgentRunner(pool,new IdentityService(pool,config),{provider:fakeProvider})
  for(let i=0;i<50;i++){const state=await pool.query('SELECT state FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[project.id,run.id]);if(state.rows[0]?.state==='completed')break;await runner.runOnce(project.id)}
  const job=await pool.query('SELECT state FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[project.id,run.id]);assert.equal(job.rows[0]?.state,'completed');assert.equal(calls,1)
  const imageInvocation=await pool.query("SELECT payload FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 AND kind='model' AND payload->>'name'='image.generate'",[project.id,run.id]);assert.equal(imageInvocation.rowCount,1);assert.equal(imageInvocation.rows[0].payload.input.prompt,lastImageRequest.prompt);assert.equal(lastImageRequest.size,imageInvocation.rows[0].payload.input.generationParameters.size);assert.deepEqual(imageInvocation.rows[0].payload.input.generationParameters,{size:'1024x1024',n:1,response_format:'b64_json'});assert.equal(imageInvocation.rows[0].payload.input.parameters.visualStyle,toolInput.visualStyle)
  const asset=await pool.query("SELECT a.id asset_id,a.current_version_id,v.payload version_payload,m.material_id,m.storage_key,m.sha256,m.size_bytes,m.payload material_payload FROM assets a JOIN asset_versions v ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id JOIN material_metadata m ON m.project_id=a.project_id AND m.material_id=v.material_ref->>'id' WHERE a.project_id=$1 AND v.source_snapshot->>'taskRunId'=$2",[project.id,run.id])
  assert.equal(asset.rowCount,1);assert.equal(asset.rows[0].sha256,digest);assert.equal(Number(asset.rows[0].size_bytes),png.length);assert.equal(asset.rows[0].material_payload.storageState,'referenced');assert.equal(asset.rows[0].version_payload.source.taskRunId,run.id)
  const provider=createStorageProviderFromEnvironment(),inspection=await provider.inspect(asset.rows[0].storage_key,1024);assert.equal(inspection.sha256,digest);assert.deepEqual(Buffer.from(inspection.header),png)
  const links=await pool.query('SELECT count(*)::int count FROM asset_version_materials WHERE project_id=$1 AND version_id=$2 AND material_id=$3',[project.id,asset.rows[0].current_version_id,asset.rows[0].material_id]);assert.equal(links.rows[0].count,1)
  const orphan=await pool.query('SELECT count(*)::int count FROM storage_orphan_objects WHERE project_id=$1 AND state IN (\'pending\',\'retry\')',[project.id]);assert.equal(orphan.rows[0].count,0)

  const submitted=await request(`${path}/conversations`,{method:'POST',body:{prompt:'Generate a cave landscape on the canvas',imageCount:4},...actor})
  assert.equal(submitted.status,202)
  const turn=(await submitted.json()).data
  const canvasStep=(title,tool,input,dependsOn)=>({title,tool,input:JSON.stringify(input),dependsOn,expectedOutput:'Ready',completionCriteria:'Saved'})
  const {TokenBoxAdapter}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  let planned=false,receivedReference=false,imageCalls=0
  const remainingImages=Promise.withResolvers()
  const sharp=(await import('sharp')).default
  const validPng=await sharp({create:{width:64,height:64,channels:3,background:'#f08a3c'}}).png().toBuffer()
  const directorProvider=new TokenBoxAdapter({FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://provider.invalid',TOKENBOX_LLM_API_KEY:'fixture',TOKENBOX_LLM_MODEL_ID:'fixture',TOKENBOX_IMAGE_API_KEY:'fixture',TOKENBOX_IMAGE_MODEL_ID:'fixture'},async (url,init)=>{
    if(url.endsWith('/images/generations')){
      if(imageCalls++!==2)await remainingImages.promise
      return Response.json({data:[{b64_json:validPng.toString('base64')}]})
    }
    if(url.endsWith('/images/edits')){
      const reference=init.body.get('image')
      assert.deepEqual(Buffer.from(await reference.arrayBuffer()),validPng)
      receivedReference=true
      return Response.json({data:[{b64_json:validPng.toString('base64')}]})
    }
    const result=planned?{message:'Image placed on the canvas'}:{
      answerMode:'execute',answerText:'I will generate an image',contextUpdate:{description:null,visualStyle:null,constraints:null},steps:[
      canvasStep('Read context','project_context.get',{},[]),canvasStep('Generate image','canvas_object.generate_image',{documentId:turn.canvasId,name:'Cave landscape',prompt:'Cave landscape'},[0]),
    ]}
    planned=true
    return new Response(`data: ${JSON.stringify({choices:[{delta:{content:JSON.stringify(result)}}]})}\n\ndata: [DONE]\n\n`)
  })
  const directorWorker=new ServerAgentRunner(pool,new IdentityService(pool,config),{provider:directorProvider})
  const canvasRoute=`${path}/canvases/${turn.canvasId}`
  const pending=(await (await request(`${canvasRoute}/generations`,actor)).json()).data.runs[0]
  assert.equal(pending.generation.slots.length,4)
  assert.equal(pending.generation.slots[0].x,pending.generation.slots[2].x)
  assert.equal(pending.generation.slots[0].y,pending.generation.slots[1].y)
  assert.equal(pending.ready,false)
  assert.equal(pending.candidates,null)
  const batch=directorWorker.drain(10,project.id)
  let firstCandidate
  try {
    for(let attempt=0;attempt<100&&!firstCandidate;attempt++){
      const progress=(await (await request(`${canvasRoute}/generations`,actor)).json()).data.runs[0]
      if(progress?.candidates?.length){
        assert.equal(progress.candidates.length,1)
        assert.equal(progress.ready,false)
        firstCandidate=progress.candidates[0]
        break
      }
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.ok(firstCandidate)
    assert.ok(pending.generation.slots.some((_,index)=>index===firstCandidate.slotIndex))
    const interimPreview=await request(`${path}/storage/materials/${firstCandidate.materialId}/preview`,actor)
    assert.equal(interimPreview.status,200)
    const premature=await request(`${canvasRoute}/generations/${turn.runId}`,{method:'POST',body:{ids:[firstCandidate.id]},...actor})
    assert.equal(premature.status,409)
  } finally {
    remainingImages.resolve()
    assert.equal(await batch,1)
  }
  const conversation=(await (await request(`${path}/conversations/${turn.conversationId}`,actor)).json()).data
  assert.equal(conversation.runs.at(-1).jobState,'completed')
  const beforeConfirmation=(await (await request(canvasRoute,actor)).json()).data
  assert.equal(beforeConfirmation.objects.filter(object=>object.source.taskRunId===turn.runId).length,0)
  const review=(await (await request(`${canvasRoute}/generations`,actor)).json()).data.runs[0]
  assert.equal(review.ready,true)
  assert.equal(review.candidates.length,4)
  assert.deepEqual(review.candidates.map(candidate=>candidate.slotIndex),[0,1,2,3])
  assert.deepEqual(review.candidates[firstCandidate.slotIndex],firstCandidate)
  const ids=[review.candidates[0].id,review.candidates[2].id]
  const confirmation=await request(`${canvasRoute}/generations/${turn.runId}`,{method:'POST',body:{ids},...actor})
  assert.equal(confirmation.status,200,JSON.stringify(confirmation.status===200?{}:await confirmation.json()))
  const images=(await confirmation.json()).data.objects.filter(object=>object.source.taskRunId===turn.runId)
  assert.deepEqual(images.map(object=>object.id),ids)
  assert.equal((await (await request(`${canvasRoute}/generations`,actor)).json()).data.runs.length,0)
  const [image]=images
  assert.equal(image.kind,'image')
  const materialId=image.content.material.id
  const preview=await request(`${path}/storage/materials/${materialId}/preview`,actor)
  assert.equal(preview.status,200)
  assert.equal((await pool.query("SELECT 1 FROM asset_versions WHERE project_id=$1 AND material_ref->>'id'=$2",[project.id,materialId])).rowCount,0)
  const promoted=await request(`${path}/assets`,{method:'POST',body:{name:'Cave landscape',type:'场景',materialId,source:image.source,specification:{usage:'画布素材',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}},...actor})
  assert.equal(promoted.status,201)
  assert.equal((await promoted.json()).data.version.material.id,materialId)

  planned=false
  const editResponse=await request(`${path}/conversations/${turn.conversationId}/messages`,{method:'POST',body:{
    prompt:'Add a blue glow',generationType:'image',aspectRatio:'16:9',referenceObjectId:image.id,
  },...actor})
  assert.equal(editResponse.status,202)
  const edit=(await editResponse.json()).data
  assert.equal(await directorWorker.drain(10,project.id),1)
  assert.equal(receivedReference,true)
  const editedCanvas=(await (await request(canvasRoute,actor)).json()).data
  const edited=editedCanvas.objects.find(object=>object.source.taskRunId===edit.runId)
  assert.deepEqual(edited.size,{width:320,height:180})
  const editedPreview=(await (await request(`${path}/storage/materials/${edited.content.material.id}/preview`,actor)).json()).data
  const rendered=await sharp(Buffer.from(await (await fetch(editedPreview.url)).arrayBuffer())).metadata()
  assert.equal(rendered.width/rendered.height,16/9)
  assert.ok(editedCanvas.objects.some(object=>object.id===image.id))

  const {withTransaction,createPostgresRepositories}=await import('../server/src/persistence/postgres.ts'),{StorageService}=await import('../server/src/modules/storage/service.ts'),{ServerModeService}=await import('../server/src/modules/server-mode/service.ts')
  const pngHeader=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),cleanOrphan=async storageKey=>{await provider.delete(storageKey);await pool.query('DELETE FROM storage_orphan_objects WHERE project_id=$1 AND storage_key=$2',[project.id,storageKey])}

  let putBeforeInspectKey='',failInspect=true
  const inspectFailureProvider={ensureBucket:()=>provider.ensureBucket(),createUploadUrl:(...args)=>provider.createUploadUrl(...args),createDownloadUrl:(...args)=>provider.createDownloadUrl(...args),inspect:async(key,maxBytes)=>{if(failInspect){failInspect=false;throw Error('injected inspection failure after object PUT')}return provider.inspect(key,maxBytes)},putObject:async(key,bytes,type)=>{putBeforeInspectKey=key;await provider.putObject(key,bytes,type)},promote:(...args)=>provider.promote(...args),delete:(...args)=>provider.delete(...args)}
  const inspectFailureStorage=new StorageService(inspectFailureProvider,pool)
  await assert.rejects(withTransaction(pool,({client})=>inspectFailureStorage.saveGenerated(client,{projectId:project.id,fileName:'inspect-failure.png',mediaType:'image/png',bytes:pngHeader,source:{taskId:task.id,taskRunId:run.id}})),error=>error.cause?.message==='injected inspection failure after object PUT')
  const inspectOrphan=await pool.query('SELECT state FROM storage_orphan_objects WHERE project_id=$1 AND storage_key=$2',[project.id,putBeforeInspectKey]);assert.equal(inspectOrphan.rows[0]?.state,'pending')
  assert.equal((await provider.inspect(putBeforeInspectKey,1024)).sha256,createHash('sha256').update(pngHeader).digest('hex'))
  assert.equal((await pool.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND storage_key=$2',[project.id,putBeforeInspectKey])).rowCount,0)
  await cleanOrphan(putBeforeInspectKey)

  let metadataRollbackKey='',metadataMaterialId=''
  const trackingProvider={ensureBucket:()=>provider.ensureBucket(),createUploadUrl:(...args)=>provider.createUploadUrl(...args),createDownloadUrl:(...args)=>provider.createDownloadUrl(...args),inspect:(...args)=>provider.inspect(...args),putObject:async(key,bytes,type)=>{metadataRollbackKey=key;await provider.putObject(key,bytes,type)},promote:(...args)=>provider.promote(...args),delete:(...args)=>provider.delete(...args)}
  const trackedStorage=new StorageService(trackingProvider,pool)
  await assert.rejects(withTransaction(pool,async({client})=>{const saved=await trackedStorage.saveGenerated(client,{projectId:project.id,fileName:'metadata-rollback.png',mediaType:'image/png',bytes:pngHeader,source:{taskId:task.id,taskRunId:run.id}});metadataMaterialId=saved.materialId;throw Error('injected failure after metadata write')}),error=>error.cause?.message==='injected failure after metadata write')
  assert.equal((await pool.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,metadataMaterialId])).rowCount,0)
  assert.equal((await pool.query('SELECT state FROM storage_orphan_objects WHERE project_id=$1 AND storage_key=$2',[project.id,metadataRollbackKey])).rows[0]?.state,'pending')
  assert.equal((await provider.inspect(metadataRollbackKey,1024)).sha256,createHash('sha256').update(pngHeader).digest('hex'))
  await cleanOrphan(metadataRollbackKey)

  let linkRollbackKey='',rollbackAssetId='',rollbackVersionId=''
  const linkTrackingProvider={...trackingProvider,putObject:async(key,bytes,type)=>{linkRollbackKey=key;await provider.putObject(key,bytes,type)}}
  const linkStorage=new StorageService(linkTrackingProvider,pool)
  await assert.rejects(withTransaction(pool,async({client})=>{
    const material=await linkStorage.saveGenerated(client,{projectId:project.id,fileName:'version-link-rollback.png',mediaType:'image/png',bytes:pngHeader,source:{taskId:task.id,taskRunId:run.id}})
    const service=new ServerModeService(createPostgresRepositories(pool,{client})),created=await service.createAsset(project.id,{name:'Rolled back generated asset',type:'generated',description:'',tags:[],material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:{kind:'task',taskId:task.id,taskRunId:run.id},specification:{usage:'Game concept art',visualStyle:'Integration fixture',target:{width:null,height:null,format:'png',engine:null},constraints:['single image'],referenceAssetIds:[]},changeNote:'fault injection'})
    rollbackAssetId=created.asset.id;rollbackVersionId=created.version.id;await linkStorage.linkVersion(client,project.id,rollbackAssetId,rollbackVersionId,material.materialId);throw Error('injected failure after AssetVersion material link')
  }),error=>error.cause?.message==='injected failure after AssetVersion material link')
  assert.equal((await pool.query('SELECT 1 FROM assets WHERE project_id=$1 AND id=$2',[project.id,rollbackAssetId])).rowCount,0)
  assert.equal((await pool.query('SELECT 1 FROM asset_version_materials WHERE project_id=$1 AND version_id=$2',[project.id,rollbackVersionId])).rowCount,0)
  assert.equal((await pool.query('SELECT state FROM storage_orphan_objects WHERE project_id=$1 AND storage_key=$2',[project.id,linkRollbackKey])).rows[0]?.state,'pending')
  assert.equal((await provider.inspect(linkRollbackKey,1024)).sha256,createHash('sha256').update(pngHeader).digest('hex'))
  await cleanOrphan(linkRollbackKey)

  const cleanupTaskResponse=await request(`${path}/tasks`,{method:'POST',body:{intent:'Preserve the generated asset if orphan bookkeeping cleanup fails'},cookie:actor.cookie,csrf:actor.csrf});assert.equal(cleanupTaskResponse.status,201);const cleanupTask=(await cleanupTaskResponse.json()).data.task
  const cleanupPlanResponse=await request(`${path}/tasks/${cleanupTask.id}/plan`,{method:'POST',body:{runtimeMode:'mock'},cookie:actor.cookie,csrf:actor.csrf});assert.equal(cleanupPlanResponse.status,201);const cleanupPlan=(await cleanupPlanResponse.json()).data
  const cleanupInput={name:'Cleanup failure asset',usage:'Game concept art',visualStyle:'industrial concept painting',engine:null,constraints:['single image','no text']},cleanupStep={id:'cleanup-image',title:'Create concept image',tool:'asset_specification.create',input:cleanupInput,dependsOn:[],expectedOutput:'Verified image',completionCriteria:'AssetVersion is stored'}
  await pool.query("UPDATE agent_plan_details SET payload=jsonb_set(jsonb_set(payload,'{runtimeMode}','\"tokenbox\"'::jsonb),'{steps}',$4::jsonb) WHERE project_id=$1 AND task_id=$2 AND plan_revision=$3",[project.id,cleanupTask.id,cleanupPlan.plan.revision,JSON.stringify([cleanupStep])])
  const cleanupStart=await request(`${path}/tasks/${cleanupTask.id}/confirm`,{method:'POST',body:{expectedRevision:cleanupPlan.plan.revision},cookie:actor.cookie,csrf:actor.csrf});assert.equal(cleanupStart.status,202);const cleanupRun=(await cleanupStart.json()).data.run
  const {AuthorizationService}=await import('../server/src/modules/authorization/service.ts'),{ServerToolRegistry}=await import('../server/src/modules/agent-runtime/tool-registry.ts'),cleanupStorage=new StorageService(provider,pool),registry=new ServerToolRegistry(new AuthorizationService(),cleanupStorage),cleanupFailureTools=new Proxy(registry,{get(target,key){if(key==='markGeneratedCommitted')return async()=>{throw Error('injected orphan cleanup failure')};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}}),cleanupRunner=new ServerAgentRunner(pool,new IdentityService(pool,config),{provider:fakeProvider,tools:cleanupFailureTools})
  for(let i=0;i<50;i++){const state=await pool.query('SELECT state FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[project.id,cleanupRun.id]);if(state.rows[0]?.state==='completed')break;await cleanupRunner.runOnce(project.id)}
  const cleanupAsset=await pool.query("SELECT m.storage_key,m.sha256 FROM assets a JOIN asset_versions v ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id JOIN material_metadata m ON m.project_id=a.project_id AND m.material_id=v.material_ref->>'id' WHERE a.project_id=$1 AND v.source_snapshot->>'taskRunId'=$2",[project.id,cleanupRun.id]);assert.equal(cleanupAsset.rowCount,1)
  const cleanupMarker=await pool.query("SELECT state FROM storage_orphan_objects WHERE project_id=$1 AND storage_key=$2",[project.id,cleanupAsset.rows[0].storage_key]);assert.equal(cleanupMarker.rows[0]?.state,'pending')
  assert.equal((await provider.inspect(cleanupAsset.rows[0].storage_key,1024)).sha256,cleanupAsset.rows[0].sha256)
  const cleanupState=await pool.query('SELECT state FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[project.id,cleanupRun.id]);assert.equal(cleanupState.rows[0]?.state,'completed')
  await cleanOrphan(cleanupAsset.rows[0].storage_key)
})
