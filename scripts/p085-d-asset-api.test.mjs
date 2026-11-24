import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{/* explicit integration env */}
process.env.FORGE_S3_ENDPOINT='http://127.0.0.1:9000';process.env.FORGE_S3_REGION='us-east-1';process.env.FORGE_S3_BUCKET='forge-p085d-assets';process.env.FORGE_S3_ACCESS_KEY_ID='forge-local-s3';process.env.FORGE_S3_SECRET_ACCESS_KEY='forge-local-only-secret';process.env.FORGE_S3_FORCE_PATH_STYLE='true'
const connectionString=process.env.DATABASE_URL_TEST,origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const jar=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ')

test('P08.5-D Asset create/version/history APIs use real PostgreSQL and RustFS with role and project scope',{skip:!connectionString},async t=>{
  const {createPostgresPool,migratePostgres}=await import('../server/src/persistence/postgres.ts'),{createForgeServer}=await import('../server/src/index.ts')
  const pool=createPostgresPool(connectionString,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
  const server=createForgeServer(config,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(path,{method='GET',body,cookie,csrf,key=randomUUID()}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method==='GET'?{}:{'Idempotency-Key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const register=async email=>{const response=await request('/api/v1/auth/register',{method:'POST',body:{email,password:'Forge-D-Asset-Integration-Password-42!',displayName:'D Asset'}});assert.equal(response.status,201);return{email,cookie:jar(response),csrf:(await response.json()).data.csrfToken}}
  const call=(actor,path,method='GET',body,key)=>request(path,{method,body,cookie:actor?.cookie,csrf:actor?.csrf,...(key?{key}:{})})
  const suffix=randomUUID(),owner=await register(`p085d-asset-owner-${suffix}@forge.example`),projectResponse=await call(owner,'/api/v1/projects','POST',{name:'D Asset Production'});assert.equal(projectResponse.status,201)
  const project=(await projectResponse.json()).data.project,path=`/api/v1/projects/${project.id}`
  const uploadResponse=await call(owner,`${path}/storage/uploads`,'POST',{fileName:'agent-concept.png',mediaType:'image/png',sizeBytes:8});assert.equal(uploadResponse.status,201)
  const upload=(await uploadResponse.json()).data,png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])
  assert.equal((await fetch(upload.uploadUrl,{method:'PUT',headers:upload.headers,body:png})).status,200)
  const completed=await call(owner,`${path}/storage/uploads/${upload.uploadId}/complete`,'POST',{});assert.equal(completed.status,201)
  const material=(await completed.json()).data.material
  const body={name:'Concept image',type:'generated',description:'D integration result',tags:['concept'],materialId:material.materialId,specification:{usage:'Game concept art',visualStyle:'Industrial concept',target:{width:null,height:null,format:'png',engine:null},constraints:['single image'],referenceAssetIds:[]},source:{kind:'manual'},changeNote:'Initial generated concept'}
  const idempotency=`asset-create:${suffix}`,created=await call(owner,`${path}/assets`,'POST',body,idempotency);assert.equal(created.status,201,await created.clone().text())
  const output=(await created.json()).data;assert.equal(output.asset.currentVersionId,output.version.id);assert.equal(output.version.material.id,material.materialId)
  assert.equal((await call(owner,`${path}/assets`,'POST',body,idempotency)).status,201)
  const detail=await call(owner,`${path}/assets/${output.asset.id}/versions/${output.version.id}`);assert.equal(detail.status,200);assert.equal((await detail.json()).data.version.id,output.version.id)
  const metadataEdit=await call(owner,`${path}/assets/${output.asset.id}`,'PATCH',{expectedRevision:output.asset.revision,name:'Concept image approved',description:'Metadata updated without creating a version',tags:['concept','approved']});assert.equal(metadataEdit.status,200,await metadataEdit.clone().text())
  const updatedAsset=(await metadataEdit.json()).data;assert.equal(updatedAsset.revision,output.asset.revision+1);assert.equal(updatedAsset.name,'Concept image approved')
  const staleMetadata=await call(owner,`${path}/assets/${output.asset.id}`,'PATCH',{expectedRevision:output.asset.revision,name:'Stale overwrite'});assert.equal(staleMetadata.status,409,'stale Asset metadata revision must conflict')
  const nextUploadResponse=await call(owner,`${path}/storage/uploads`,'POST',{fileName:'agent-concept-v2.png',mediaType:'image/png',sizeBytes:8});assert.equal(nextUploadResponse.status,201)
  const nextUpload=(await nextUploadResponse.json()).data;assert.equal((await fetch(nextUpload.uploadUrl,{method:'PUT',headers:nextUpload.headers,body:png})).status,200)
  const nextCompleted=await call(owner,`${path}/storage/uploads/${nextUpload.uploadId}/complete`,'POST',{});assert.equal(nextCompleted.status,201);const nextMaterial=(await nextCompleted.json()).data.material
  const referenceCreated=await call(owner,`${path}/assets/${output.asset.id}/versions/${output.version.id}/materials`,'POST',{materialId:nextMaterial.materialId});assert.equal(referenceCreated.status,201,await referenceCreated.clone().text())
  const reference=(await referenceCreated.json()).data;assert.equal(reference.material.materialId,nextMaterial.materialId)
  const initialReferences=await call(owner,`${path}/assets/${output.asset.id}/versions/${output.version.id}/materials`);assert.equal(initialReferences.status,200);assert.equal((await initialReferences.json()).data.materials.length,2)
  const nextBody={expectedRevision:updatedAsset.revision,materialId:nextMaterial.materialId,source:{kind:'manual'},changeNote:'Second approved iteration'},nextKey=`asset-version:${suffix}`
  const appended=await call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',nextBody,nextKey);assert.equal(appended.status,201,await appended.clone().text())
  const nextOutput=(await appended.json()).data;assert.equal(nextOutput.version.versionNumber,2);assert.equal(nextOutput.version.parentVersionId,output.version.id);assert.equal(nextOutput.asset.currentVersionId,nextOutput.version.id)
  const replay=await call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',nextBody,nextKey);assert.equal(replay.status,201);assert.equal((await replay.json()).data.version.id,nextOutput.version.id)
  const collision=await call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',{...nextBody,changeNote:'Different content for same key'},nextKey);assert.equal(collision.status,409)
  const nextDetail=await call(owner,`${path}/assets/${output.asset.id}/versions/${nextOutput.version.id}`);assert.equal(nextDetail.status,200);assert.equal((await nextDetail.json()).data.version.specificationSnapshot.revision,output.version.specificationSnapshot.revision)
  const materialRefs=await call(owner,`${path}/assets/${output.asset.id}/versions/${nextOutput.version.id}/materials`);assert.equal(materialRefs.status,200);assert.equal((await materialRefs.json()).data.materials.length,1)
  const racingBody={expectedRevision:nextOutput.asset.revision,materialId:nextMaterial.materialId,source:{kind:'manual'},changeNote:'Concurrent version candidate'}
  const racing=await Promise.all([call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',racingBody,`asset-version-race-a:${suffix}`),call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',{...racingBody,changeNote:'Concurrent version candidate B'},`asset-version-race-b:${suffix}`)])
  assert.deepEqual(racing.map(response=>response.status).sort(),[201,409],'concurrent stale-revision requests must create one immutable version')
  const history=await call(owner,`${path}/assets/${output.asset.id}/history`);assert.equal((await history.json()).data.versions.length,3)
  const latest=await call(owner,`${path}/assets/${output.asset.id}`),latestData=(await latest.json()).data
  const candidateResponse=await call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',{expectedRevision:latestData.asset.revision,materialId:nextMaterial.materialId,source:{kind:'manual'},changeNote:'Character direction candidate'},`asset-candidate:${suffix}`)
  assert.equal(candidateResponse.status,201,await candidateResponse.clone().text());const candidate=(await candidateResponse.json()).data
  const laterResponse=await call(owner,`${path}/assets/${output.asset.id}/versions`,'POST',{expectedRevision:candidate.asset.revision,materialId:material.materialId,source:{kind:'manual'},changeNote:'Later current version'},`asset-later:${suffix}`)
  assert.equal(laterResponse.status,201,await laterResponse.clone().text());const later=(await laterResponse.json()).data
  const canvasResponse=await call(owner,`${path}/canvases`,'POST',{},`canvas-select:${suffix}`);assert.equal(canvasResponse.status,201,await canvasResponse.clone().text())
  const canvas=(await canvasResponse.json()).data,groupId=randomUUID(),childId=randomUUID()
  const group={id:groupId,projectId:project.id,documentId:canvas.id,kind:'result',position:{x:0,y:0},size:{width:64,height:64},source:{kind:'manual'},revision:1,references:[],content:{name:'Robot directions',container:'group',characterPreview:{schema_version:'0.5',output_asset_id:output.asset.id,output_version_id:later.version.id,candidates:{front_right:[{direction:'front_right',version_id:candidate.version.id,direction_material_id:nextMaterial.materialId,status:'passed',adopted:false}]}}}}
  const child={id:childId,projectId:project.id,documentId:canvas.id,kind:'image',position:{x:0,y:0},size:{width:64,height:64},source:{kind:'manual'},revision:1,references:[{assetId:output.asset.id,versionId:later.version.id}],content:{parentId:groupId,characterDirection:'front_right',material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false}}}
  const canvasEdit=await call(owner,`${path}/canvases/${canvas.id}`,'PATCH',{expectedRevision:canvas.revision,upsert:[group,child],deleteIds:[]});assert.equal(canvasEdit.status,200,await canvasEdit.clone().text())
  const selection=await call(owner,`${path}/assets/${output.asset.id}/versions/${candidate.version.id}/select`,'POST',{expectedRevision:later.asset.revision,canvasId:canvas.id,groupId,direction:'front_right'},`candidate-select:${suffix}`)
  assert.equal(selection.status,200,await selection.clone().text())
  const selectedAsset=(await (await call(owner,`${path}/assets/${output.asset.id}`)).json()).data.asset
  const selectedCanvas=(await (await call(owner,`${path}/canvases/${canvas.id}`)).json()).data
  assert.equal(selectedAsset.currentVersionId,candidate.version.id,'explicit candidate adoption updates the current AssetVersion')
  assert.equal(selectedCanvas.objects.find(item=>item.id===childId).references[0].versionId,candidate.version.id,'adoption changes only the selected direction layer reference')
  const selectedPreview=selectedCanvas.objects.find(item=>item.id===groupId).content.characterPreview
  assert.equal(selectedPreview.output_version_id,candidate.version.id)
  assert.equal(selectedPreview.candidates.front_right[0].adopted,true)
  const siblingCreated=await call(owner,`${path}/assets`,'POST',{...body,name:'Sibling asset with shared material',changeNote:'Shared material reference'});assert.equal(siblingCreated.status,201,await siblingCreated.clone().text());const sibling=(await siblingCreated.json()).data
  assert.equal((await call(owner,`${path}/assets/${output.asset.id}/versions/${sibling.version.id}`)).status,404,'valid Asset parent with another AssetVersion ID must be rejected')
  const snapshot=await pool.query('SELECT snapshot FROM asset_version_materials WHERE project_id=$1 AND version_id=$2',[project.id,output.version.id]);assert.equal(snapshot.rows[0].snapshot.sha256,material.sha256)
  const beforeDeniedAsset=await pool.query('SELECT payload FROM assets WHERE project_id=$1 AND id=$2',[project.id,output.asset.id])
  const viewerEmail=`p085d-asset-viewer-${suffix}@forge.example`,inviteResponse=await call(owner,`${path}/members/invitations`,'POST',{email:viewerEmail,role:'viewer'});assert.equal(inviteResponse.status,201)
  const invitation=(await inviteResponse.json()).data,viewer=await register(viewerEmail),accept=await call(viewer,'/api/v1/invitations/accept','POST',{token:invitation.token});assert.equal(accept.status,200)
  assert.equal((await call(viewer,`${path}/assets`,'POST',{...body,name:'Viewer forbidden'})).status,404)
  assert.equal((await call(viewer,`${path}/assets/${output.asset.id}/versions`,'POST',{expectedRevision:output.asset.revision,materialId:nextMaterial.materialId,source:{kind:'manual'},changeNote:'Viewer forbidden'})).status,404,'Viewer cannot append an AssetVersion')
  assert.equal((await call(viewer,`${path}/assets/${output.asset.id}`,'PATCH',{expectedRevision:updatedAsset.revision,name:'Viewer forbidden'})).status,404,'Viewer cannot edit Asset metadata')
  assert.equal((await call(viewer,`${path}/assets/${output.asset.id}/versions/${output.version.id}/materials`,'POST',{materialId:nextMaterial.materialId})).status,404,'Viewer cannot create a Material reference')
  const other=await register(`p085d-asset-other-${suffix}@forge.example`),otherProjectResponse=await call(other,'/api/v1/projects','POST',{name:'Foreign D project'}),otherProject=(await otherProjectResponse.json()).data.project
  assert.equal((await call(other,`/api/v1/projects/${otherProject.id}/assets`,'POST',{...body,name:'Cross project denied'})).status,404)
  assert.equal((await call(other,`/api/v1/projects/${otherProject.id}/assets/${output.asset.id}`)).status,404,'Project B must not read Project A Asset by ID')
  assert.equal((await call(other,`/api/v1/projects/${otherProject.id}/assets/${output.asset.id}/versions/${output.version.id}`)).status,404,'Project B must not read nested Project A AssetVersion by ID')
  assert.equal((await call(other,`/api/v1/projects/${otherProject.id}/assets/${output.asset.id}/versions`,'POST',{expectedRevision:output.asset.revision,materialId:nextMaterial.materialId,source:{kind:'manual'},changeNote:'Cross project denied'})).status,404,'Project B cannot append using Project A Asset and Material IDs')
  assert.equal((await call(other,`/api/v1/projects/${otherProject.id}/assets/${output.asset.id}`,'PATCH',{expectedRevision:updatedAsset.revision,name:'Cross project edit'})).status,404,'Project B cannot edit Project A Asset metadata')
  assert.equal((await call(other,`/api/v1/projects/${otherProject.id}/assets/${output.asset.id}/versions/${output.version.id}/materials`,'POST',{materialId:nextMaterial.materialId})).status,404,'Project B cannot create a reference to Project A AssetVersion or Material')
  const unchangedAsset=await pool.query('SELECT payload FROM assets WHERE project_id=$1 AND id=$2',[project.id,output.asset.id]);assert.deepEqual(unchangedAsset.rows[0].payload,beforeDeniedAsset.rows[0].payload,'denied cross-project metadata edits must not mutate User A Asset')
  const unchangedReferences=await pool.query('SELECT count(*)::int count FROM asset_version_materials WHERE project_id=$1 AND version_id=$2',[project.id,output.version.id]);assert.equal(unchangedReferences.rows[0].count,2,'denied cross-project reference attempts must not mutate User A references')
  assert.equal((await pool.query('SELECT count(*)::int count FROM asset_versions WHERE project_id=$1',[otherProject.id])).rows[0].count,0)
})
