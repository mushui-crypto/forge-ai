import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import sharp from 'sharp'
import {S3Client,GetObjectCommand,PutObjectCommand,DeleteObjectCommand,ListObjectsV2Command,DeleteObjectsCommand,DeleteBucketCommand} from '@aws-sdk/client-s3'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {S3StorageAdapter} from '../server/src/modules/storage/provider.ts'
import {MaterialDerivativeRunner} from '../server/src/modules/storage/derivative-runner.ts'
import {createMaterialFixture} from './lib/item35-browser-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

// Requires an isolated local PG/RustFS namespace. No response interception or model provider.
test('real signed thumbnail object loss, bounded recovery, authorization and default TTL',{timeout:260000},async t=>{
 assert.ok(process.env.DATABASE_URL_TEST,'DATABASE_URL_TEST required; this integration must not silently skip')
 const db=new URL(process.env.DATABASE_URL_TEST)
 assert.ok(['localhost','127.0.0.1'].includes(db.hostname)&&db.port==='54330')
 const name=`forge_item35_${randomUUID().replaceAll('-','')}`,bucket=`forge-item35-${randomUUID().replaceAll('-','')}`
 const admin=createPostgresPool(db.href),originSet=new Set(),http=[],objects=[],objectRequests=new Map()
 const storage={endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket,accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:originSet}
 const s3=new S3Client({region:storage.region,endpoint:storage.endpoint,forcePathStyle:true,credentials:{accessKeyId:storage.accessKeyId,secretAccessKey:storage.secretAccessKey}})
 let pool,provider,server,vite,browser,owned=false
 t.after(async()=>{
  try{
   await browser?.close();await vite?.close()
   if(server)await new Promise(resolve=>server.close(resolve))
   if(provider){
    const listed=await s3.send(new ListObjectsV2Command({Bucket:bucket}))
    assert.ok(!listed.IsTruncated,'fixture bucket is bounded')
    if(listed.Contents?.length)await s3.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:listed.Contents.map(({Key})=>({Key}))}}))
    await s3.send(new DeleteBucketCommand({Bucket:bucket}));provider.close()
   }
  }finally{
   s3.destroy();await pool?.end()
   try{if(owned)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`)}finally{await admin.end()}
   console.log(JSON.stringify({cleanup:{database:name,bucket,owned},http,objects}))
  }
 })
 await admin.query(`CREATE DATABASE "${name}"`);owned=true;db.pathname=`/${name}`
 pool=createPostgresPool(db.href);await migratePostgres(pool)
 Object.assign(process.env,{FORGE_S3_ENDPOINT:storage.endpoint,FORGE_S3_REGION:storage.region,FORGE_S3_BUCKET:bucket,FORGE_S3_ACCESS_KEY_ID:storage.accessKeyId,FORGE_S3_SECRET_ACCESS_KEY:storage.secretAccessKey,FORGE_S3_FORCE_PATH_STYLE:'true'})
 assert.equal(process.env.FORGE_STORAGE_DOWNLOAD_TTL_SECONDS,undefined,'exercise unchanged default TTL')
 vite=await createMaterialFixture({server:{host:'127.0.0.1',port:0},plugins:[{name:'item35-real-document',configureServer(v){v.middlewares.use((req,res,next)=>{if(req.url!=='/item35-real')return next();res.setHeader('content-type','text/html');res.end('<div id="root"></div>')})}}]})
 await vite.listen();const origin=vite.resolvedUrls.local[0].replace(/\/$/,'');originSet.add(origin)
 provider=new S3StorageAdapter(storage);await provider.ensureBucket()
 const {createForgeServer}=await import('../server/src/index.ts')
 server=createForgeServer({host:'127.0.0.1',port:0,environment:'test',corsOrigins:originSet,maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true},pool)
 server.on('request',(req,res)=>{if(req.url?.includes('/storage/materials/')&&req.url.includes('/preview'))res.once('finish',()=>http.push({time:Date.now(),path:req.url,status:res.statusCode}))})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 vite.config.server.proxy['/api/v1'].target=`http://127.0.0.1:${server.address().port}`
 browser=await openChrome();await browser.call('Network.setCacheDisabled',{cacheDisabled:true})
 browser.onEvent('Network.requestWillBeSent',({requestId,request})=>{
  if(request.method==='GET'&&request.url.startsWith(`${storage.endpoint}/${bucket}/`)){
   const record={time:Date.now(),path:new URL(request.url).pathname};objects.push(record);objectRequests.set(requestId,record)
  }
 })
 // Chromium may suppress responseReceived for an opaque blocked 404 image.
 // ExtraInfo is the actual HTTP status, not a synthetic onError interpretation.
 browser.onEvent('Network.responseReceivedExtraInfo',({requestId,statusCode})=>{const record=objectRequests.get(requestId);if(record)record.status=statusCode})
 browser.onEvent('Network.loadingFailed',({requestId,errorText,blockedReason})=>{const record=objectRequests.get(requestId);if(record)Object.assign(record,{errorText,blockedReason})})
 await browser.navigate(origin+'/item35-real')
 const png=(await sharp({create:{width:24,height:24,channels:4,background:'#f08a3c'}}).png().toBuffer()).toString('base64')
 const fixture=await browser.evaluate(`(async()=>{
 const {apiClient:api}=await import('/src/api/client.ts');window.api=api;
 const owner=await api.post('/api/v1/auth/register',{email:'item35-${randomUUID()}@forge.example',password:'Fixture-Item35-42!',displayName:'Item35 synthetic'});
 const {project}=await api.post('/api/v1/projects',{name:'Item35 unique'});const {project:otherProject}=await api.post('/api/v1/projects',{name:'Item35 wrong project'});
 const {uploadProjectMaterial}=await import('/src/app/service-access/project-material-upload.ts');
 const file=new Blob([Uint8Array.from(atob('${png}'),c=>c.charCodeAt(0))],{type:'image/png'});
 const material=await uploadProjectMaterial('/api/v1/projects/'+project.id,file,'item35.png','item35-real-upload');
 return {project:project.id,otherProject:otherProject.id,material:material.materialId,user:owner.user.id}
 })()`)
 const previewPath=`/api/v1/projects/${fixture.project}/storage/materials/${fixture.material}/preview?variant=thumbnail`
 const request=(path,cookie)=>fetch(origin+path,{headers:{origin,...(cookie?{cookie}:{})}})
 const ownerCookies=(await browser.call('Network.getCookies',{urls:[origin]})).cookies
 const ownerCookie=ownerCookies.map(c=>`${c.name}=${c.value}`).join('; ')
 const pending=await request(previewPath,ownerCookie);assert.equal(pending.status,200);assert.equal((await pending.json()).data.state,'pending')
 assert.equal(await new MaterialDerivativeRunner(pool,provider,{workerId:'item35-real-owned'}).runOnce(),true)
 const {rows:[derivative]}=await pool.query("SELECT storage_key FROM material_derivatives WHERE project_id=$1 AND material_id=$2 AND variant='thumbnail'",[fixture.project,fixture.material])
 const saved=await s3.send(new GetObjectCommand({Bucket:bucket,Key:derivative.storage_key})),bytes=await saved.Body.transformToByteArray()
 const mount=async()=>browser.evaluate(`(async()=>{
 const refresh=await import('/@react-refresh');refresh.default.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
 const {React,createRoot,MaterialThumbnail}=await import('/__item35/runtime.mjs');const cache=await import('/src/app/service-access/material-preview.ts');window.cache=cache;
 window.item35Root?.unmount();cache.invalidateMaterialResource('${fixture.project}','${fixture.material}');cache.setMaterialPreviewAccessScope('${fixture.user}:real');
 window.item35Root=createRoot(document.querySelector('#root'));window.item35Root.render(React.createElement(MaterialThumbnail,{projectId:'${fixture.project}',materialId:'${fixture.material}'}));return true
 })()`)
 const signCount=()=>http.filter(r=>r.path===previewPath).length
 const loaded=()=>browser.wait('document.querySelector("img")?.naturalWidth===24','real signed image decoded')
 let before=signCount();await mount();await loaded();assert.equal(signCount(),before+1)
 const signed=await browser.evaluate('document.querySelector("img").src'),signedUrl=new URL(signed)
 assert.equal(signedUrl.searchParams.get('X-Amz-Expires'), '180')
 assert.equal((await fetch(signed)).status,200)
 const noSignature=new URL(signed);noSignature.search='';assert.equal((await fetch(noSignature)).status,403,'bucket is private')
 // Real storage loss; no mocked endpoint/status and no metadata state change.
 const nextSigningSecond=async()=>{const second=Math.floor(Date.now()/1000);await until(()=>Math.floor(Date.now()/1000)>second,'next real SigV4 signing second')}
 // Same-second SigV4 URLs are identical. A decoded image can survive HTTP-cache
 // disablement in the same document, so request a legitimately new signature.
 const missing=async()=>{await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:derivative.storage_key}));assert.equal((await fetch(signed)).status,404);await nextSigningSecond()}
 await missing();before=signCount();let objectBefore=objects.length;await mount()
 await browser.wait('Boolean(document.querySelector("[data-image-failed]"))','real 404 bounded terminal')
 assert.equal(signCount(),before+2);await until(()=>objects.slice(objectBefore).length===2&&objects.slice(objectBefore).every(r=>r.status===404),'two real HTTP 404 object reads');assert.deepEqual(objects.slice(objectBefore).map(r=>r.status),[404,404])
 await new Promise(resolve=>setTimeout(resolve,1300));assert.equal(signCount(),before+2)
 const restore=async()=>{await s3.send(new PutObjectCommand({Bucket:bucket,Key:derivative.storage_key,Body:bytes,ContentType:'image/webp'}));await nextSigningSecond()}
 await restore();await browser.clickSelector('[data-image-retry]');await loaded();assert.equal(signCount(),before+3)
 // A second real object loss on the same key/version gets a fresh one-auto budget after onLoad.
 await missing();before=signCount();objectBefore=objects.length;await mount()
 await browser.wait('Boolean(document.querySelector("[data-image-failed]"))','second real 404 terminal after recovered onLoad')
 assert.equal(signCount(),before+2);await until(()=>objects.slice(objectBefore).length===2&&objects.slice(objectBefore).every(r=>r.status===404),'second two real HTTP 404 object reads');assert.deepEqual(objects.slice(objectBefore).map(r=>r.status),[404,404])
 await restore();await browser.clickSelector('[data-image-retry]');await loaded();assert.equal(signCount(),before+3)
 const mismatch=await request(previewPath.replace(fixture.project,fixture.otherProject),ownerCookie);assert.equal(mismatch.status,404)
 assert.equal((await request(previewPath)).status,401)
 const registered=await fetch(origin+'/api/v1/auth/register',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:`item35-other-${randomUUID()}@forge.example`,password:'Fixture-Item35-42!',displayName:'Item35 other'})})
 assert.equal(registered.status,201);const other=await registered.json(),otherCookies=registered.headers.getSetCookie().map(c=>c.split(';')[0].split('='))
 const otherCookie=otherCookies.map(([k,v])=>`${k}=${v}`).join('; ')
 const denied=await request(previewPath,otherCookie);assert.equal(denied.status,404);assert.equal((await denied.json()).data,null)
 await browser.call('Network.clearBrowserCookies')
 for(const [name,value] of otherCookies)await browser.call('Network.setCookie',{name,value,url:origin})
 before=signCount();objectBefore=objects.length
 await browser.evaluate(`cache.setMaterialPreviewAccessScope('${other.data.user.id}:real')`)
 await browser.wait('!document.querySelector("img")','scope clears private thumbnail')
 await until(()=>signCount()===before+1,'foreign scope makes one real denied API read')
 await new Promise(resolve=>setTimeout(resolve,1300));assert.equal(signCount(),before+1);assert.equal(objects.length,objectBefore);assert.equal(http.at(-1).status,404)
 // Signed links are bearer capabilities until TTL, not revoked by a cache scope change.
 assert.equal((await fetch(signed)).status,200)
 await browser.call('Network.clearBrowserCookies');for(const cookie of ownerCookies)await browser.call('Network.setCookie',{...cookie,url:origin})
 await browser.evaluate(`cache.setMaterialPreviewAccessScope('${fixture.user}:restored')`);await loaded()
 const ttlStart=Date.now(),ttlBefore=signCount(),ttlSigned=await browser.evaluate('document.querySelector("img").src')
 const ttlResponse=await request(previewPath,ownerCookie),ttlBody=(await ttlResponse.json()).data
 assert.equal(ttlBody.expiresIn,180);assert.ok(Math.abs(Date.parse(ttlBody.expiresAt)-Date.now()-180000)<2000)
 // Wait real wall time under the existing default, without time-travel or TTL product overrides.
 await until(()=>signCount()>=ttlBefore+2,'normal mounted TTL refresh',175000)
 assert.equal(signCount(),ttlBefore+2,'one direct metadata read plus one scheduled refresh')
 assert.ok(Date.now()-ttlStart>=160000,'refresh honors real 15-second margin')
 await loaded()
 const issued=new URL(ttlSigned).searchParams.get('X-Amz-Date')
 const expiry=Date.parse(issued.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,'$1-$2-$3T$4:$5:$6Z'))+180000
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,expiry-Date.now()+1500)))
 const expired=await fetch(ttlSigned);assert.equal(expired.status,403);assert.match(await expired.text(),/expir/i)
 assert.equal((await fetch(await browser.evaluate('document.querySelector("img").src'))).status,200)
 console.log(JSON.stringify({fixture,bucket,derivative:derivative.storage_key,restoredSha256:createHash('sha256').update(bytes).digest('hex'),http,objects,ttl:{seconds:180,refreshMarginSeconds:15,expiredStatus:expired.status,elapsed:Date.now()-ttlStart},coverage:'real PG/API/SigV4/private RustFS/Chrome; no model; no mocked API or object response'}))
})
