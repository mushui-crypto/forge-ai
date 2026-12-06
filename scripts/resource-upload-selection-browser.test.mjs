import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createServer} from 'vite'
import sharp from 'sharp'
import {DeleteBucketCommand,DeleteObjectsCommand,S3Client} from '@aws-sdk/client-s3'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {ServerModeService} from '../server/src/modules/server-mode/service.ts'
import {StorageError} from '../server/src/modules/storage/service.ts'
import {createBusinessApiHandler} from '../server/src/api/business-router.ts'
import {loadFrozenBusinessApiHandler} from './lib/frozen-business-router.mjs'

const createFrozenBusinessApiHandler=await loadFrozenBusinessApiHandler('resource')

test('real Chrome uploads, previews and adopts one direction through the extracted HTTP handler',{timeout:120000},async t=>{
  if(!process.env.DATABASE_URL_TEST)return t.skip('DATABASE_URL_TEST and local RustFS are required for browser resource integration')
  const url=new URL(process.env.DATABASE_URL_TEST)
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54330')
  const admin=createPostgresPool(url.href),name=`forge_resource_browser_${randomUUID().replaceAll('-','')}`
  const bucket=`forge-resource-${randomUUID().replaceAll('-','')}`
  let owned=false,pool,server,vite,browser
  const s3=new S3Client({region:'us-east-1',endpoint:'http://127.0.0.1:9000',forcePathStyle:true,credentials:{accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret'}})
  t.after(async()=>{
    try{
      await browser?.close();await vite?.close()
      if(server)await new Promise(resolve=>server.close(resolve))
      if(pool){
        const keys=(await pool.query(`SELECT storage_key key FROM material_metadata WHERE storage_key IS NOT NULL
          UNION SELECT staging_key FROM storage_upload_sessions
          UNION SELECT final_key FROM storage_upload_sessions WHERE final_key IS NOT NULL`)).rows.map(row=>row.key)
        if(keys.length)await s3.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:[...new Set(keys)].map(Key=>({Key})),Quiet:true}}))
        try{await s3.send(new DeleteBucketCommand({Bucket:bucket}))}catch(error){if(error.name!=='NoSuchBucket')throw error}
      }
    }finally{
      s3.destroy();await pool?.end()
      try{if(owned)await admin.query(`DROP DATABASE "${name}"`)}finally{await admin.end()}
    }
  })
  await admin.query(`CREATE DATABASE "${name}"`);owned=true;url.pathname=`/${name}`
  pool=createPostgresPool(url.href);await migratePostgres(pool)
  Object.assign(process.env,{FORGE_S3_ENDPOINT:'http://127.0.0.1:9000',FORGE_S3_REGION:'us-east-1',FORGE_S3_BUCKET:bucket,FORGE_S3_ACCESS_KEY_ID:'forge-local-s3',FORGE_S3_SECRET_ACCESS_KEY:'forge-local-only-secret',FORGE_S3_FORCE_PATH_STYLE:'true'})
  const origins=new Set(),config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:origins,maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
  // Configure the real storage origin before the server assembles its provider.
  vite=await createServer({server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
  await vite.listen();const origin=vite.resolvedUrls.local[0].replace(/\/$/,'')
  origins.add(origin);process.env.CORS_ORIGINS=origin
  const {createForgeServer}=await import('../server/src/index.ts')
  server=createForgeServer(config,pool)
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  // Update the resolved proxy options before the first request.
  vite.config.server.proxy['/api/v1'].target=`http://127.0.0.1:${server.address().port}`
  browser=await openChrome();await browser.navigate(origin)
  const png=(await sharp({create:{width:64,height:64,channels:4,background:'#F08A3C'}}).png().toBuffer()).toString('base64')
  const fixture=await browser.evaluate(`(async()=>{
    const {apiClient:api}=await import('/src/api/client.ts');window.resourceApi=api;
    await api.post('/api/v1/auth/register',{email:'resource-${randomUUID()}@forge.example',password:'Resource-Browser-42!',displayName:'Resource browser'});
    const {project}=await api.post('/api/v1/projects',{name:'Resource browser'}),root='/api/v1/projects/'+project.id;
    const {uploadProjectMaterial}=await import('/src/app/service-access/project-material-upload.ts');
    const file=new Blob([Uint8Array.from(atob('${png}'),c=>c.charCodeAt(0))],{type:'image/png'});
    const original=await uploadProjectMaterial(root,file,'original.png','browser-original');
    const pending=await api.post(root+'/storage/uploads',{fileName:'candidate.png',mediaType:file.type,sizeBytes:file.size},'browser-candidate');
    const put=await fetch(pending.uploadUrl,{method:'PUT',headers:pending.headers,body:file});
    const putReplay=await fetch(pending.uploadUrl,{method:'PUT',headers:pending.headers,body:file});
    const candidate=await uploadProjectMaterial(root,file,'candidate.png','browser-candidate');
    const replay=await uploadProjectMaterial(root,file,'candidate.png','browser-candidate');
    const preview=await api.get(root+'/storage/materials/'+candidate.materialId+'/preview?variant=original');
    const image=new Image();image.src=preview.url;await image.decode();
    const created=await api.post(root+'/assets',{name:'Character',materialId:original.materialId,specification:{usage:'game',visualStyle:'ink',target:{width:null,height:null,format:'png',engine:null},constraints:[],referenceAssetIds:[]}});
    const appended=await api.post(root+'/assets/'+created.asset.id+'/versions',{expectedRevision:created.asset.revision,materialId:candidate.materialId,changeNote:'direction candidate'});
    const later=await api.post(root+'/assets/'+created.asset.id+'/versions',{expectedRevision:appended.asset.revision,materialId:original.materialId,changeNote:'later current version'});
    const canvas=await api.post(root+'/canvases',{}),groupId=crypto.randomUUID();
    const directions=['front','front_right','right','back_right','back','back_left','left','front_left'];
    const group={id:groupId,projectId:project.id,documentId:canvas.id,kind:'result',position:{x:40,y:60},size:{width:600,height:300},source:{kind:'manual'},revision:1,references:[],content:{name:'Eight directions',container:'group',characterPreview:{schema_version:'0.5',output_asset_id:created.asset.id,output_version_id:later.version.id,candidates:{front:[{direction:'front',version_id:appended.version.id,direction_material_id:candidate.materialId,status:'passed',adopted:false,created_at:new Date().toISOString()}]}}}};
    const children=directions.map((direction,index)=>({id:crypto.randomUUID(),projectId:project.id,documentId:canvas.id,kind:'image',position:{x:60+index%4*140,y:90+Math.floor(index/4)*140},size:{width:100,height:100},source:{kind:'manual'},revision:1,references:[{assetId:created.asset.id,versionId:later.version.id}],content:{name:direction,parentId:groupId,characterDirection:direction,characterReviewStatus:'passed',material:{id:original.materialId,uri:original.uri,mediaType:original.mediaType,mock:false}}}));
    await api.patch(root+'/canvases/'+canvas.id,{expectedRevision:canvas.revision,upsert:[group,...children],deleteIds:[]});
    return {projectId:project.id,canvasId:canvas.id,groupId,children:children.map(child=>child.id),assetId:created.asset.id,candidate:appended.version.id,later:later.version.id,original:original.materialId,candidateMaterial:candidate.materialId,replayMaterial:replay.materialId,put:put.status,putReplay:putReplay.status,width:image.naturalWidth,height:image.naturalHeight};
  })()`)
  assert.equal(fixture.put,200);assert.equal(fixture.putReplay,412)
  assert.equal(fixture.candidateMaterial,fixture.replayMaterial);assert.equal(fixture.width,64);assert.equal(fixture.height,64)
  await browser.navigate(`${origin}/?view=canvas&project=${fixture.projectId}&canvas=${fixture.canvasId}`)
  const layer=`[data-canvas-object-id="${fixture.children[0]}"]`
  await browser.wait(`Boolean(document.querySelector(${JSON.stringify(layer)}))`,'real saved direction layer')
  await browser.evaluate(`document.querySelector(${JSON.stringify(layer)}).click()`)
  await browser.clickSelector('button[aria-label="AI 工具"]')
  assert.equal(await browser.evaluate('!!document.querySelector(".character-preview-modal")'),false,'AI trigger only opens menu')
  await browser.click('角色八方向预览','[role=menuitem]')
  await browser.wait('document.querySelectorAll(".character-view-cell").length===8','eight real direction previews')
  await browser.click('修复历史 · 1','.character-preview-summary button')
  await browser.click('采用此版本','.character-preview-candidate button')
  await browser.wait(`(async()=>{const {apiClient:api}=await import('/src/api/client.ts');const {asset}=await api.get('/api/v1/projects/${fixture.projectId}/assets/${fixture.assetId}');return asset.currentVersionId===${JSON.stringify(fixture.candidate)}})()`,'adopted asset version committed')
  const {rows:[asset]}=await pool.query('SELECT current_version_id FROM assets WHERE id=$1',[fixture.assetId])
  assert.equal(asset.current_version_id,fixture.candidate)
  const objects=(await pool.query('SELECT id,payload FROM canvas_objects WHERE document_id=$1',[fixture.canvasId])).rows
  assert.equal(objects.find(row=>row.id===fixture.children[0]).payload.references[0].versionId,fixture.candidate)
  for(const id of fixture.children.slice(1))assert.equal(objects.find(row=>row.id===id).payload.references[0].versionId,fixture.later)
  assert.equal(objects.find(row=>row.id===fixture.groupId).payload.content.characterPreview.candidates.front[0].adopted,true)
  assert.deepEqual(browser.errors,[])
  await t.test('old and new handlers roll back a real selected AssetVersion when Canvas persistence fails',async sub=>{
    // Simulate a later current Asset version while the immutable candidate remains available.
    await pool.query("UPDATE assets SET current_version_id=$2,payload=jsonb_set(payload,'{currentVersionId}',to_jsonb($2::text)) WHERE id=$1",[fixture.assetId,fixture.later])
    const before=(await pool.query('SELECT * FROM assets WHERE id=$1',[fixture.assetId])).rows[0]
    const cookies=(await browser.call('Network.getCookies',{urls:[origin]})).cookies
    const token=cookies.find(cookie=>cookie.name==='forge_session').value,csrf=cookies.find(cookie=>cookie.name==='forge_csrf').value
    let persistedSelections=0
    sub.mock.method(ServerModeService.prototype,'applyCanvas',async function(){
      const state=await this.asset(fixture.projectId,fixture.assetId)
      assert.equal(state.asset.currentVersionId,fixture.candidate,'the real Asset write is visible inside its transaction before the failing Canvas step')
      persistedSelections++
      throw new StorageError(409,'CONFLICT','fixture canvas persistence conflict')
    })
    for(const [index,factory] of [createFrozenBusinessApiHandler,createBusinessApiHandler].entries()){
      const handler=factory(pool,new IdentityService(pool,config),config)
      const path=`/api/v1/projects/${fixture.projectId}/assets/${fixture.assetId}/versions/${fixture.candidate}/select`,requestId=`rollback-${index}`
      const response=await handler({method:'POST',url:path,headers:{origin,cookie:`forge_session=${token}; forge_csrf=${csrf}`,'x-csrf-token':csrf,'idempotency-key':'rollback-selection'}},path,
        {expectedRevision:before.revision,canvasId:fixture.canvasId,groupId:fixture.groupId,direction:'front'},requestId)
      assert.equal(response.status,409);assert.equal(response.error.code,'CONFLICT')
      assert.deepEqual((await pool.query('SELECT * FROM assets WHERE id=$1',[fixture.assetId])).rows[0],before,'Asset mutation rolls back with Canvas failure')
      assert.deepEqual((await pool.query('SELECT id,payload FROM canvas_objects WHERE document_id=$1',[fixture.canvasId])).rows,objects)
      assert.equal((await pool.query('SELECT 1 FROM security_audit_events WHERE request_id=$1',[requestId])).rowCount,0,'failed transaction cannot commit success audit')
    }
    assert.equal(persistedSelections,2)
  })
  t.diagnostic('Real production upload client handles PUT 412 and completion replay; private image decodes in Chrome; UI adoption commits only the selected direction and AssetVersion.')
})
