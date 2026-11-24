import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID, createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* DATABASE_URL_TEST may be supplied by the caller */ }
process.env.FORGE_S3_ENDPOINT='http://127.0.0.1:9000'
process.env.FORGE_S3_REGION='us-east-1'
process.env.FORGE_S3_BUCKET='forge-p085e-integrations'
process.env.FORGE_S3_ACCESS_KEY_ID='forge-local-s3'
process.env.FORGE_S3_SECRET_ACCESS_KEY='forge-local-only-secret'
process.env.FORGE_S3_FORCE_PATH_STYLE='true'
process.env.FORGE_STORAGE_MAX_FILE_BYTES=String(50*1024*1024)
const connectionString=process.env.DATABASE_URL_TEST, origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const cookieJar=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0])
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

test('P08.5-E storage routes use PostgreSQL and real S3-compatible object bytes', {skip:!connectionString}, async t=>{
  const {createPostgresPool,migratePostgres}=await import('../server/src/persistence/postgres.ts')
  const {createForgeServer}=await import('../server/src/index.ts')
  const {getSignedUrl}=await import('@aws-sdk/s3-request-presigner')
  const s3=new S3Client({region:'us-east-1',endpoint:process.env.FORGE_S3_ENDPOINT,forcePathStyle:true,credentials:{accessKeyId:process.env.FORGE_S3_ACCESS_KEY_ID,secretAccessKey:process.env.FORGE_S3_SECRET_ACCESS_KEY}})
  const bucket=process.env.FORGE_S3_BUCKET
  const pool=createPostgresPool(connectionString,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
  const server=createForgeServer(config,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(path,{method='GET',body,cookie,csrf,key=randomUUID()}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method==='GET'?{}:{'Idempotency-Key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const register=async(email)=>{const response=await request('/api/v1/auth/register',{method:'POST',body:{email,password:'Forge-E-Integration-Password-42!',displayName:email.split('@')[0]}});assert.equal(response.status,201);const data=(await response.json()).data;return {id:data.user.id,email,cookie:cookieJar(response).join('; '),csrf:data.csrfToken}}
  const call=(actor,path,method='GET',body)=>request(path,{method,body,cookie:actor?.cookie,csrf:actor?.csrf})
  const suffix=randomUUID(),owner=await register(`p085e-owner-${suffix}@forge.example`),other=await register(`p085e-other-${suffix}@forge.example`)
  const projectRes=await call(owner,'/api/v1/projects','POST',{name:'Object storage test'});assert.equal(projectRes.status,201)
  const project=(await projectRes.json()).data.project,projectPath=`/api/v1/projects/${project.id}`
  const otherRes=await call(other,'/api/v1/projects','POST',{name:'Other storage test'});assert.equal(otherRes.status,201)
  const otherProject=(await otherRes.json()).data.project,otherPath=`/api/v1/projects/${otherProject.id}`
  assert.equal((await call(null,`${projectPath}/storage/materials`)).status,401)
  assert.equal((await call(other,`${projectPath}/storage/uploads`,'POST',{fileName:'foreign.txt',mediaType:'text/plain',sizeBytes:5})).status,404)

  const bytes=Buffer.alloc(5*1024*1024,0x5a);bytes.set([0x89,0x50,0x4e,0x47],0)
  const created=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'large art.png',mediaType:'image/png',sizeBytes:bytes.byteLength});assert.equal(created.status,201,await created.clone().text())
  const upload=(await created.json()).data
  const put=await fetch(upload.uploadUrl,{method:'PUT',headers:upload.headers,body:bytes});assert.ok(put.ok,`RustFS upload failed: ${put.status} ${await put.text()}`)
  const completed=await call(owner,`${projectPath}/storage/uploads/${upload.uploadId}/complete`,'POST',{});assert.equal(completed.status,201)
  const material=(await completed.json()).data.material,expectedHash=createHash('sha256').update(bytes).digest('hex')
  assert.equal(material.sha256,expectedHash);assert.equal(material.sizeBytes,bytes.byteLength);assert.equal(material.originalFileName,'large art.png');assert.equal(material.storageState,'verified')
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${upload.uploadId}/complete`,'POST',{})).status,200)
  const seededMaterials=Array.from({length:101},(_,index)=>{
    const materialId=randomUUID(),createdAt=new Date(Date.now()+index).toISOString()
    const payload={projectId:project.id,materialId,uri:`fixture://${project.id}/${materialId}`,originalFileName:`paged-${String(index).padStart(3,'0')}.txt`,mediaType:'text/plain',sizeBytes:1,sha256:'b'.repeat(64),actual:{},mock:false,state:'pinned',storageState:'verified',createdAt}
    return {id:randomUUID(),project_id:project.id,material_id:materialId,uri:payload.uri,sha256:payload.sha256,size_bytes:1,payload}
  })
  await pool.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,payload)
    SELECT id,project_id,material_id,uri,sha256,size_bytes,payload FROM jsonb_to_recordset($1::jsonb)
    AS x(id text,project_id text,material_id text,uri text,sha256 text,size_bytes bigint,payload jsonb)`,[JSON.stringify(seededMaterials)])
  const pageOne=(await (await call(owner,`${projectPath}/storage/materials?limit=50`)).json()).data
  assert.equal(pageOne.items.length,50);assert.ok(pageOne.nextCursor)
  const allMaterialIds=[];let materialCursor=null
  do{
    const query=new URLSearchParams({limit:'37'});if(materialCursor)query.set('cursor',materialCursor)
    const response=await call(owner,`${projectPath}/storage/materials?${query}`);assert.equal(response.status,200)
    const page=(await response.json()).data;allMaterialIds.push(...page.items.map(item=>item.materialId));materialCursor=page.nextCursor
  }while(materialCursor)
  assert.equal(allMaterialIds.length,102);assert.equal(new Set(allMaterialIds).size,102);assert.ok(allMaterialIds.includes(material.materialId))
  const list=(await call(owner,`${projectPath}/storage/materials`)).json();assert.equal((await list).data.materials.length,50)
  assert.equal((await call(other,`${projectPath}/storage/materials/${material.materialId}`)).status,404)
  assert.equal((await call(owner,`${otherPath}/storage/materials/${material.materialId}/download`)).status,404)
  const detail=(await call(owner,`${projectPath}/storage/materials/${material.materialId}`)).json();assert.equal((await detail).data.material.sha256,expectedHash)
  const preview=(await call(owner,`${projectPath}/storage/materials/${material.materialId}/preview`)).json(),previewData=(await preview).data
  assert.ok(previewData.url.includes('X-Amz-Expires='));const downloaded=await fetch(previewData.url);assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),bytes)

  const formats=[
    ['sample.jpg','image/jpeg',Buffer.from([0xff,0xd8,0xff,0x00])],['sample.webp','image/webp',Buffer.from('RIFF0000WEBP')],['sample.svg','image/svg+xml',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['sample.psd','image/vnd.adobe.photoshop',Buffer.from('8BPS')],['sample.glb','model/gltf-binary',Buffer.from('glTF')],['sample.gltf','model/gltf+json',Buffer.from('{"asset":{"version":"2.0"}}')],
    ['sample.fbx','application/octet-stream',Buffer.from('Kaydara FBX Binary  \0\x1a\0')],['sample.obj','application/octet-stream',Buffer.from('v 0 0 0\n')],['sample.mp3','audio/mpeg',Buffer.from('ID3\x04\0\0')],
    ['sample.wav','audio/wav',Buffer.from('RIFF0000WAVE')],['sample.ogg','audio/ogg',Buffer.from('OggS')],['sample.mp4','video/mp4',Buffer.from('\0\0\0\x18ftypisom')],
    ['sample.mov','video/quicktime',Buffer.from('\0\0\0\x18ftypqt  ')],['sample.zip','application/zip',Buffer.from('PK\x03\x04')],['sample.json','application/json',Buffer.from('{"ok":true}')],['sample.txt','text/plain',Buffer.from('file bytes')],
  ]
  const formatMaterials=[]
  for(const [fileName,mediaType,content] of formats){const started=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName,mediaType,sizeBytes:content.length});assert.equal(started.status,201,`${fileName} session`);const session=(await started.json()).data;assert.ok((await fetch(session.uploadUrl,{method:'PUT',headers:session.headers,body:content})).ok,`${fileName} PUT`);const finished=await call(owner,`${projectPath}/storage/uploads/${session.uploadId}/complete`,'POST',{});assert.equal(finished.status,201,`${fileName} content verification`);formatMaterials.push((await finished.json()).data.material)}

  assert.equal((await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'rename.svg',mediaType:'image/png',sizeBytes:16})).status,422)
  const spoof=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'spoof.png',mediaType:'image/png',sizeBytes:12});assert.equal(spoof.status,201)
  const spoofUpload=(await spoof.json()).data,spoofBytes=Buffer.from('not an image')
  assert.equal((await fetch(spoofUpload.uploadUrl,{method:'PUT',headers:spoofUpload.headers,body:spoofBytes})).status,200)
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${spoofUpload.uploadId}/complete`,'POST',{})).status,422)
  assert.equal((await pool.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,spoofUpload.uploadId])).rowCount,0)
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${spoofUpload.uploadId}/cleanup`,'POST',{})).status,200)
  assert.equal((await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'oversized.png',mediaType:'image/png',sizeBytes:51*1024*1024})).status,422)

  const resumeResponse=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'resume.txt',mediaType:'text/plain',sizeBytes:6}),resume=(await resumeResponse.json()).data
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${resume.uploadId}/complete`,'POST',{})).status,503)
  const retry=await call(owner,`${projectPath}/storage/uploads/${resume.uploadId}/retry`,'POST',{}),retryData=(await retry.json()).data
  assert.ok(retryData.uploadUrl)
  assert.equal((await fetch(retryData.uploadUrl,{method:'PUT',headers:retryData.headers,body:Buffer.from('resume')})).status,200)
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${resume.uploadId}/complete`,'POST',{})).status,201)
  const cancelResponse=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'cancel.txt',mediaType:'text/plain',sizeBytes:6}),cancelSession=(await cancelResponse.json()).data
  const keepResponse=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'keep.txt',mediaType:'text/plain',sizeBytes:6}),keepSession=(await keepResponse.json()).data
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${cancelSession.uploadId}`,'DELETE',{})).status,200)
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${cancelSession.uploadId}/retry`,'POST',{})).status,409)
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${keepSession.uploadId}/retry`,'POST',{})).status,200)
  assert.equal((await call(owner,`${projectPath}/storage/uploads/${keepSession.uploadId}`,'DELETE',{})).status,200)

  // A real AssetVersion is seeded in the test database so the API can exercise its project/parent checks.
  const assetId=randomUUID(),versionA=randomUUID(),versionB=randomUUID(),stamp=new Date().toISOString()
  const asset={id:assetId,projectId:project.id,name:'Storage linked asset',revision:1,currentVersionId:versionA,deletedAt:null,createdAt:stamp,updatedAt:stamp,description:'',tags:[]}
  await pool.query('INSERT INTO assets(id,project_id,name,revision,current_version_id,created_at,updated_at,payload) VALUES($1,$2,$3,1,$4,$5,$5,$6)',[assetId,project.id,asset.name,versionA,stamp,asset])
  for(const [id,number] of [[versionA,1],[versionB,2]]){const version={id,projectId:project.id,assetId,versionNumber:number,parentVersionId:number===1?null:versionA,restoredFromVersionId:null,createdAt:stamp,specificationSnapshot:{},material:{id:'another-material',uri:'forge-material:///elsewhere'},actualMetadata:{},sourceSnapshot:{},changeNote:'fixture'};await pool.query('INSERT INTO asset_versions(id,project_id,asset_id,version_number,parent_version_id,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,project.id,assetId,number,version.parentVersionId,stamp,{},version.material,{}, {},version])}
  for(const versionId of [versionA,versionB])assert.equal((await call(owner,`${projectPath}/assets/${assetId}/versions/${versionId}/materials`,'POST',{materialId:material.materialId})).status,201)
  const attached=await call(owner,`${projectPath}/assets/${assetId}/versions/${versionB}/materials`);assert.equal((await attached.json()).data.materials.length,1)
  assert.equal((await call(owner,`${projectPath}/storage/materials/${material.materialId}`,'DELETE',{})).status,409)
  assert.equal((await call(owner,`${otherPath}/assets/${assetId}/versions/${versionA}/materials`,'POST',{materialId:material.materialId})).status,404)
  const storedRefs=await pool.query('SELECT count(*)::int count FROM asset_version_materials WHERE project_id=$1 AND material_id=$2',[project.id,material.materialId]);assert.equal(storedRefs.rows[0].count,2)

  const specification={usage:'UI',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}
  const originalAsset=await call(owner,`${projectPath}/assets`,'POST',{name:'Material set fixture',materialId:material.materialId,specification})
  assert.equal(originalAsset.status,201)
  const original=(await originalAsset.json()).data
  const savePath=`${projectPath}/assets/${original.asset.id}/versions/material-set`
  const secondFile=formatMaterials[0].materialId
  const draft={expectedRevision:original.asset.revision,materialId:secondFile,materialIds:[secondFile,material.materialId],changeNote:'Update linked files'}
  assert.equal((await call(owner,savePath,'POST',{...draft,materialIds:[secondFile,randomUUID()]})).status,404)
  const saved=await call(owner,savePath,'POST',draft)
  assert.equal(saved.status,201)
  const savedVersion=(await saved.json()).data.version
  assert.equal(savedVersion.versionNumber,2)
  const materialIdsFor=async versionId=>(await (await call(owner,`${projectPath}/assets/${original.asset.id}/versions/${versionId}/materials`)).json()).data.materials.map(file=>file.material_id)
  assert.deepEqual(await materialIdsFor(original.version.id),[material.materialId])
  assert.deepEqual(new Set(await materialIdsFor(savedVersion.id)),new Set(draft.materialIds))
  const removed=await call(owner,savePath,'POST',{...draft,expectedRevision:original.asset.revision+1,materialIds:[secondFile]})
  assert.equal(removed.status,201)
  assert.deepEqual(await materialIdsFor((await removed.json()).data.version.id),[secondFile])

  const adminInvite=await call(owner,`${projectPath}/members/invitations`,'POST',{email:`p085e-admin-${suffix}@forge.example`,role:'admin'}),adminToken=(await adminInvite.json()).data.token,admin=await register(`p085e-admin-${suffix}@forge.example`)
  assert.equal((await call(admin,'/api/v1/invitations/accept','POST',{token:adminToken})).status,200)
  assert.equal((await call(admin,`${projectPath}/storage/materials`)).status,200)
  assert.equal((await call(admin,`${projectPath}/storage/uploads`,'POST',{fileName:'admin.txt',mediaType:'text/plain',sizeBytes:5})).status,404)

  const editorInvite=await call(owner,`${projectPath}/members/invitations`,'POST',{email:`p085e-editor-${suffix}@forge.example`,role:'editor'}),editorToken=(await editorInvite.json()).data.token,editor=await register(`p085e-editor-${suffix}@forge.example`)
  assert.equal((await call(editor,'/api/v1/invitations/accept','POST',{token:editorToken})).status,200)
  const editorUpload=await call(editor,`${projectPath}/storage/uploads`,'POST',{fileName:'editor.txt',mediaType:'text/plain',sizeBytes:6});assert.equal(editorUpload.status,201)
  const editorUploadData=(await editorUpload.json()).data;assert.ok(editorUploadData.uploadUrl)
  const invite=await call(owner,`${projectPath}/members/invitations`,'POST',{email:`p085e-viewer-${suffix}@forge.example`,role:'viewer'}),inviteData=(await invite.json()).data,viewer=await register(`p085e-viewer-${suffix}@forge.example`)
  assert.equal((await call(viewer,'/api/v1/invitations/accept','POST',{token:inviteData.token})).status,200)
  assert.equal((await call(viewer,`${projectPath}/storage/materials`)).status,200)
  assert.equal((await call(viewer,`${projectPath}/storage/uploads`)).status,404)
  assert.equal((await call(viewer,`${projectPath}/storage/materials`,'POST',{fileName:'denied.txt',mediaType:'text/plain',sizeBytes:4})).status,404)
  assert.equal((await call(viewer,`${projectPath}/storage/materials/${material.materialId}`,'DELETE',{})).status,404)

  const otherMaterialUpload=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'remove.txt',mediaType:'text/plain',sizeBytes:9}),deleteUpload=(await otherMaterialUpload.json()).data,deleteBytes=Buffer.from('remove me')
  assert.equal((await fetch(deleteUpload.uploadUrl,{method:'PUT',headers:deleteUpload.headers,body:deleteBytes})).status,200)
  const deleteComplete=await call(owner,`${projectPath}/storage/uploads/${deleteUpload.uploadId}/complete`,'POST',{}),deleteMaterial=(await deleteComplete.json()).data.material
  assert.equal((await call(owner,`${projectPath}/storage/materials/${deleteMaterial.materialId}`,'DELETE',{})).status,200)
  assert.equal((await call(owner,`${projectPath}/storage/materials/${deleteMaterial.materialId}`)).status,404)
  for(const item of formatMaterials.filter(file=>file.materialId!==secondFile))assert.equal((await call(owner,`${projectPath}/storage/materials/${item.materialId}`,'DELETE',{})).status,200,`${item.originalFileName} cleanup`)
  const recoveryStart=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'delete-recovery.txt',mediaType:'text/plain',sizeBytes:14}),recoverySession=(await recoveryStart.json()).data,recoveryBytes=Buffer.from('retry deletion')
  assert.equal((await fetch(recoverySession.uploadUrl,{method:'PUT',headers:recoverySession.headers,body:recoveryBytes})).status,200)
  const recoveryComplete=await call(owner,`${projectPath}/storage/uploads/${recoverySession.uploadId}/complete`,'POST',{}),recoveryMaterial=(await recoveryComplete.json()).data.material
  const compose=args=>{const result=spawnSync('docker',['compose','-f','docker-compose.storage-test.yml',...args],{encoding:'utf8'});if(result.status!==0)throw Error(result.stderr||`docker compose ${args.join(' ')} failed`)}
  // RustFS is shared by the complete integration suite. Run the outage injection only
  // when this file is explicitly invoked alone, so parallel files never lose the service.
  if(process.env.P085_E_ISOLATED==='1') {
    compose(['stop','rustfs-storage-test'])
    try {
      assert.equal((await call(owner,`${projectPath}/storage/materials/${recoveryMaterial.materialId}`,'DELETE',{})).status,503)
      const pendingDelete=await pool.query("SELECT state FROM storage_deletion_jobs WHERE project_id=$1 AND material_id=$2 ORDER BY created_at DESC LIMIT 1",[project.id,recoveryMaterial.materialId]);assert.equal(pendingDelete.rows[0].state,'retry')
    } finally {compose(['up','-d','rustfs-storage-test'])}
    let storageReady=false
    for(let attempt=0;attempt<60;attempt++){try{if((await fetch('http://127.0.0.1:9000/health')).ok){storageReady=true;break}}catch{}await wait(250)}
    assert.ok(storageReady,'RustFS restarted after the injected deletion outage')
    await s3.send(new HeadBucketCommand({Bucket:bucket}))
    assert.equal((await call(owner,`${projectPath}/storage/materials/${recoveryMaterial.materialId}`,'DELETE',{})).status,200)
    const completeDelete=await pool.query("SELECT state FROM storage_deletion_jobs WHERE project_id=$1 AND material_id=$2 ORDER BY created_at DESC LIMIT 1",[project.id,recoveryMaterial.materialId]);assert.equal(completeDelete.rows[0].state,'completed')
  }
  const ownKey=(await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,material.materialId])).rows[0].storage_key
  await pool.query("UPDATE storage_upload_sessions SET expires_at=now()-interval '2 minutes' WHERE project_id=$1",[project.id])
  assert.equal((await call(other,projectPath,'DELETE',{})).status,404)
  assert.equal((await call(owner,projectPath,'DELETE',{})).status,202)
  const blocked=await call(owner,`${projectPath}/storage/uploads`,'POST',{fileName:'blocked.txt',mediaType:'text/plain',sizeBytes:1})
  assert.ok([404,409].includes(blocked.status))
  for(let attempt=0;attempt<35&&(await pool.query('SELECT 1 FROM projects WHERE id=$1',[project.id])).rowCount;attempt++)await wait(200)
  assert.equal((await pool.query('SELECT 1 FROM projects WHERE id=$1',[project.id])).rowCount,0)
  assert.equal((await pool.query('SELECT 1 FROM projects WHERE id=$1',[otherProject.id])).rowCount,1)
  await assert.rejects(s3.send(new GetObjectCommand({Bucket:bucket,Key:ownKey})),error=>error.$metadata?.httpStatusCode===404)
  assert.equal((await call(other,otherPath,'DELETE',{})).status,202)

  await s3.send(new HeadBucketCommand({Bucket:bucket}))
  const expiredUrl=await getSignedUrl(s3,new GetObjectCommand({Bucket:bucket,Key:'projects/nope/objects/nope'}),{expiresIn:1});await wait(2100)
  assert.ok((await fetch(expiredUrl)).status>=400)
  s3.destroy()
  console.log('PASS real PostgreSQL + RustFS: presigned direct PUT, server byte/hash verification, idempotent completion, scoped metadata/download, AssetVersion multi-reference protection, role denial and expiry')
})
