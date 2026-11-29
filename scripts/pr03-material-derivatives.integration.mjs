import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DeleteObjectsCommand, S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'

try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{}
process.env.FORGE_S3_ENDPOINT='http://127.0.0.1:9000'
process.env.FORGE_S3_REGION='us-east-1'
process.env.FORGE_S3_BUCKET=`forge-pr03-${randomUUID().replaceAll('-','').slice(0,12)}`
process.env.FORGE_S3_ACCESS_KEY_ID='forge-local-s3'
process.env.FORGE_S3_SECRET_ACCESS_KEY='forge-local-only-secret'
process.env.FORGE_S3_FORCE_PATH_STYLE='true'
process.env.FORGE_STORAGE_MAX_FILE_BYTES=String(50*1024*1024)
const connectionString=process.env.DATABASE_URL_TEST,origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const cookies=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0])
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const socket=net.createServer();socket.once('error',reject);socket.listen(0,'127.0.0.1',()=>{const port=socket.address().port;socket.close(()=>resolve(port))})})
const waitFor=async(fn,label,attempts=180)=>{for(let index=0;index<attempts;index++){try{if(await fn())return}catch{}await wait(100)}throw new Error(`Timed out waiting for ${label}.`)}
const terminateChild=child=>new Promise(resolve=>{
  if(child.exitCode!==null||child.signalCode!==null)return resolve()
  const timer=setTimeout(()=>child.kill('SIGKILL'),1500)
  child.once('exit',()=>{clearTimeout(timer);resolve()})
  child.kill('SIGTERM')
})
const svg=(w,h,contents)=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${contents}</svg>`)

test('PR-03 derivatives use private real objects, recover safely, and retain Original semantics',{skip:!connectionString,timeout:600000},async t=>{
  const {createPostgresPool,migratePostgres}=await import('../server/src/persistence/postgres.ts')
  const {S3StorageAdapter}=await import('../server/src/modules/storage/provider.ts')
  const {MaterialDerivativeRunner}=await import('../server/src/modules/storage/derivative-runner.ts')
  const {createForgeServer}=await import('../server/src/index.ts')
  const admin=createPostgresPool(connectionString,{max:3})
  const dbName=`forge_pr03_${randomUUID().replaceAll('-','')}`
  const parsed=new URL(connectionString)
  const s3config={endpoint:process.env.FORGE_S3_ENDPOINT,region:'us-east-1',bucket:process.env.FORGE_S3_BUCKET,accessKeyId:process.env.FORGE_S3_ACCESS_KEY_ID,secretAccessKey:process.env.FORGE_S3_SECRET_ACCESS_KEY,forcePathStyle:true,allowedOrigins:[origin]}
  let pool,provider,server
  const s3=new S3Client({region:'us-east-1',endpoint:s3config.endpoint,forcePathStyle:true,credentials:{accessKeyId:s3config.accessKeyId,secretAccessKey:s3config.secretAccessKey}})
  try{
    await admin.query(`CREATE DATABASE "${dbName}"`)
    parsed.pathname=`/${dbName}`;pool=createPostgresPool(parsed.toString(),{max:12});await migratePostgres(pool)
    provider=new S3StorageAdapter(s3config);await provider.ensureBucket()
    server=createForgeServer(config,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
    t.after(async()=>{
      if(server)await new Promise(resolve=>server.close(()=>resolve()))
      if(provider){
        const objects=(await pool.query(`SELECT storage_key key FROM material_metadata WHERE storage_key IS NOT NULL
          UNION SELECT storage_key FROM material_derivatives
          UNION SELECT unnest(derivative_storage_keys) FROM storage_deletion_jobs
          UNION SELECT staging_key FROM storage_upload_sessions
          UNION SELECT final_key FROM storage_upload_sessions WHERE final_key IS NOT NULL
          UNION SELECT storage_key FROM storage_orphan_objects WHERE storage_key IS NOT NULL`)).rows.map(row=>row.key).filter(Boolean)
        if(objects.length)await s3.send(new DeleteObjectsCommand({Bucket:s3config.bucket,Delete:{Objects:[...new Set(objects)].map(Key=>({Key})),Quiet:true}}))
        provider.close()
      }
      if(pool)await pool.end()
      s3.destroy();await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);await admin.end()
    })
  }catch(error){
    provider?.close?.();await pool?.end();s3.destroy()
    try{await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)}catch{};await admin.end();throw error
  }
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(path,{method='GET',body,actor,key=randomUUID()}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrf}:{}),...(method==='GET'?{}:{'idempotency-key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const register=async(label)=>{const response=await request('/api/v1/auth/register',{method:'POST',body:{email:`${label}-${randomUUID()}@forge.example`,password:'Forge-PR03-Integration-42!',displayName:label}});assert.equal(response.status,201,await response.clone().text());return{id:(await response.clone().json()).data.user.id,cookie:cookies(response).join('; '),csrf:(await response.json()).data.csrfToken}}
  const owner=await register('derivative-owner'),other=await register('derivative-other')
  const projectResponse=await request('/api/v1/projects',{method:'POST',actor:owner,body:{name:'PR-03 isolated image project'}});assert.equal(projectResponse.status,201)
  const project=(await projectResponse.json()).data.project,projectPath=`/api/v1/projects/${project.id}`
  const foreignResponse=await request('/api/v1/projects',{method:'POST',actor:other,body:{name:'PR-03 foreign project'}});assert.equal(foreignResponse.status,201)
  const images=[
    {name:'ordinary-rgb.jpg',mime:'image/jpeg',bytes:await sharp(svg(2400,1600,'<defs><linearGradient id="g"><stop stop-color="#e8a46f"/><stop offset="1" stop-color="#293d50"/></linearGradient></defs><rect width="2400" height="1600" fill="url(#g)"/><circle cx="1200" cy="800" r="430" fill="#d9e7ee"/>')).jpeg({quality:91}).toBuffer()},
    {name:'transparent-icon.png',mime:'image/png',bytes:await sharp(svg(24,18,'<circle cx="12" cy="9" r="8" fill="#75d7b1"/><path d="M6 9h12M12 3v12" stroke="#162329" stroke-width="2"/>')).png().toBuffer()},
    {name:'high-resolution.jpg',mime:'image/jpeg',bytes:await sharp(svg(6000,4000,'<defs><linearGradient id="g"><stop stop-color="#121e2b"/><stop offset=".5" stop-color="#c38c5e"/><stop offset="1" stop-color="#e6d2b8"/></linearGradient></defs><rect width="6000" height="4000" fill="url(#g)"/><path d="M0 3100 1800 700 3800 3400 4700 1600 6000 3400V4000H0Z" fill="#182b3d"/>')).jpeg({quality:89}).toBuffer()},
    {name:'character-portrait.png',mime:'image/png',bytes:await sharp(svg(1024,1600,'<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#eda66f"/><stop offset="1" stop-color="#543a4b"/></linearGradient></defs><path d="M260 150Q512 10 760 160L850 560 770 720 820 1500H200L240 720 160 560Z" fill="url(#g)"/><circle cx="512" cy="390" r="190" fill="#e6c4aa"/><path d="M315 370Q340 130 535 180Q720 205 716 390Q620 290 500 290Q420 330 315 370Z" fill="#3a292f"/><path d="M380 760h264v550H380z" fill="#294e54"/>')).png().toBuffer()},
    {name:'game-ui-hud.png',mime:'image/png',bytes:await sharp(svg(1920,1080,'<rect width="1920" height="1080" fill="#15212b"/><rect x="60" y="50" width="480" height="150" rx="24" fill="#111820" stroke="#b88959" stroke-width="8"/><circle cx="145" cy="125" r="48" fill="#e1b06e"/><rect x="215" y="95" width="260" height="22" rx="11" fill="#79c7a8"/><rect x="215" y="133" width="210" height="16" rx="8" fill="#526976"/><rect x="1510" y="70" width="340" height="920" rx="26" fill="#10171f" stroke="#71848b" stroke-width="6"/><path d="M1560 150h240M1560 230h180M1560 310h240M1560 390h150" stroke="#d8b078" stroke-width="18" stroke-linecap="round"/><circle cx="1690" cy="800" r="82" fill="#2a4952" stroke="#94c7b4" stroke-width="10"/>')).png().toBuffer()},
    {name:'application-empty-state.webp',mime:'image/webp',bytes:await import('node:fs/promises').then(({readFile})=>readFile(new URL('../src/assets/empty-state.webp',import.meta.url)))},
    {name:'exif-rotated.jpg',mime:'image/jpeg',bytes:await sharp(svg(1200,600,'<rect width="1200" height="600" fill="#bb8c5f"/><path d="M0 600 600 0 1200 600" fill="#273b4d"/>')).jpeg().withMetadata({orientation:6}).toBuffer()},
    {name:'preserved-vector.svg',mime:'image/svg+xml',bytes:svg(1200,800,'<rect width="1200" height="800" fill="#182635"/><circle cx="600" cy="400" r="240" fill="#b77d54"/>')},
  ]
  const materials=[]
  for(const image of images){
    const created=await request(`${projectPath}/storage/uploads`,{method:'POST',actor:owner,body:{fileName:image.name,mediaType:image.mime,sizeBytes:image.bytes.byteLength}});assert.equal(created.status,201,await created.clone().text())
    const ticket=(await created.json()).data,put=await fetch(ticket.uploadUrl,{method:'PUT',headers:ticket.headers,body:image.bytes});assert.ok(put.ok,`private storage upload failed: ${put.status}`)
    const completed=await request(`${projectPath}/storage/uploads/${ticket.uploadId}/complete`,{method:'POST',actor:owner,body:{}});assert.equal(completed.status,201,await completed.clone().text())
    const material=(await completed.json()).data.material;assert.equal(material.sha256,createHash('sha256').update(image.bytes).digest('hex'))
    materials.push({...material,input:image})
  }
  const queued=(await pool.query("SELECT count(*)::int n FROM material_derivative_jobs WHERE project_id=$1 AND state='queued'",[project.id])).rows[0].n
  const backfillCandidate=(await pool.query(`SELECT id,project_id,material_id FROM material_metadata WHERE project_id=$1
    AND payload->>'storageState' IN ('verified','referenced') AND lower(coalesce(payload->>'mediaType','')) LIKE 'image/%' ORDER BY id LIMIT 1`,[project.id])).rows[0]
  await pool.query('DELETE FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[backfillCandidate.project_id,backfillCandidate.material_id])
  const runBackfill=async(...args)=>{
    const child=spawn(process.execPath,['--experimental-strip-types','scripts/material-derivatives-backfill.mjs',...args],{cwd:process.cwd(),env:{...process.env,DATABASE_URL:parsed.toString()},stdio:['ignore','pipe','pipe']})
    let stdout='',stderr='';child.stdout.setEncoding('utf8').on('data',value=>{stdout+=value});child.stderr.setEncoding('utf8').on('data',value=>{stderr+=value})
    const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
    assert.equal(code,0,stderr);return JSON.parse(stdout.trim())
  }
  const backfillPreview=await runBackfill('--project',project.id,'--limit','1','--dry-run')
  assert.deepEqual({mode:backfillPreview.mode,scanned:backfillPreview.scanned,queued:backfillPreview.queued,hasMore:backfillPreview.hasMore},{mode:'dry-run',scanned:1,queued:0,hasMore:true})
  assert.equal((await pool.query('SELECT count(*)::int n FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[backfillCandidate.project_id,backfillCandidate.material_id])).rows[0].n,0,'backfill dry-run does not write jobs')
  const backfillResult=await runBackfill('--project',project.id,'--limit','1','--concurrency','2')
  assert.deepEqual({mode:backfillResult.mode,scanned:backfillResult.scanned,queued:backfillResult.queued,hasMore:backfillResult.hasMore},{mode:'enqueue',scanned:1,queued:1,hasMore:true})
  assert.equal((await pool.query('SELECT count(*)::int n FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[backfillCandidate.project_id,backfillCandidate.material_id])).rows[0].n,1,'backfill queues one resumable historical Material')
  const first=materials[0]
  const assetResponse=await request(`${projectPath}/assets`,{method:'POST',actor:owner,body:{name:'RGB artwork',type:'character',materialId:first.materialId,source:{kind:'manual'},changeNote:'PR-03 image fixture',specification:{usage:'test',visualStyle:'industrial',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}}});assert.equal(assetResponse.status,201,await assetResponse.clone().text())
  const assetCreated=(await assetResponse.json()).data,assetId=assetCreated.asset.id,version1=assetCreated.version.id
  const versionResponse=await request(`${projectPath}/assets/${assetId}/versions`,{method:'POST',actor:owner,body:{expectedRevision:assetCreated.asset.revision,materialId:first.materialId,source:{kind:'manual'},changeNote:'Same Material on a new version'}});assert.equal(versionResponse.status,201,await versionResponse.clone().text())
  const version2=(await versionResponse.json()).data.version.id
  await pool.query('SELECT enqueue_material_derivatives($1,$2,false)',[project.id,first.materialId]);await pool.query('SELECT enqueue_material_derivatives($1,$2,false)',[project.id,first.materialId])
  const sameJob=(await pool.query('SELECT count(*)::int jobs FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[project.id,first.materialId])).rows[0].jobs
  assert.equal(sameJob,1,'multiple AssetVersions keep one Material derivative job')
  const runner=new MaterialDerivativeRunner(pool,provider,{workerId:'pr03-worker-primary'})
  for(let index=0;index<images.length;index++)assert.equal(await runner.runOnce(),true,`worker should claim image ${index+1}`)
  const jobs=(await pool.query('SELECT material_id,state,attempts FROM material_derivative_jobs WHERE project_id=$1 ORDER BY created_at',[project.id])).rows
  assert.equal(jobs.length,images.length);assert.ok(jobs.filter(job=>job.state!=='unsupported').every(job=>job.state==='completed'));assert.equal(jobs.filter(job=>job.state==='unsupported').length,1)
  const perf=[]
  for(const material of materials){
    const rows=(await pool.query('SELECT variant,state,storage_key,width,height,size_bytes,source_width,source_height FROM material_derivatives WHERE project_id=$1 AND material_id=$2 ORDER BY variant',[project.id,material.materialId])).rows
    if(material.input.mime==='image/svg+xml'){
      assert.equal(rows.length,2);assert.ok(rows.every(row=>row.state==='unsupported'))
      const source=await provider.readObject((await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,material.materialId])).rows[0].storage_key,50*1024*1024)
      assert.deepEqual(Buffer.from(source),material.input.bytes,'unsupported originals retain their exact bytes')
      continue
    }
    assert.equal(rows.length,2);assert.ok(rows.every(row=>row.state==='ready'))
    const original=await provider.readObject((await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,material.materialId])).rows[0].storage_key,50*1024*1024)
    assert.equal(createHash('sha256').update(original).digest('hex'),material.sha256,'Original fingerprint stays unchanged')
    const generated=[]
    for(const row of rows){
      const bytes=await provider.readObject(row.storage_key,50*1024*1024),metadata=await sharp(bytes).metadata()
      assert.equal(metadata.format,'webp');assert.ok(row.width<= (row.variant==='thumbnail'?320:1600));assert.ok(row.height<= (row.variant==='thumbnail'?320:1600))
      const rawMeta=await sharp(original).metadata(),sourceWidth=rawMeta.orientation>=5&&rawMeta.orientation<=8?rawMeta.height:rawMeta.width,sourceHeight=rawMeta.orientation>=5&&rawMeta.orientation<=8?rawMeta.width:rawMeta.height
      assert.equal(row.source_width,sourceWidth);assert.equal(row.source_height,sourceHeight)
      generated.push({variant:row.variant,bytes:bytes.byteLength,width:row.width,height:row.height})
    }
    const inputMeta=await sharp(material.input.bytes).metadata()
    const thumb=generated.find(item=>item.variant==='thumbnail')
    const orientedWidth=inputMeta.orientation>=5&&inputMeta.orientation<=8?inputMeta.height:inputMeta.width
    const orientedHeight=inputMeta.orientation>=5&&inputMeta.orientation<=8?inputMeta.width:inputMeta.height
    assert.ok(Math.abs(thumb.width/thumb.height-orientedWidth/orientedHeight)<0.02,'aspect ratio and EXIF orientation are preserved')
    if(material.input.name==='transparent-icon.png'){const output=await sharp(await provider.readObject(rows[0].storage_key,50*1024*1024)).metadata();assert.equal(output.width,24);assert.equal(output.height,18);assert.equal(output.hasAlpha,true)}
    if(material.input.name==='character-portrait.png'){const output=await sharp(await provider.readObject(rows[0].storage_key,50*1024*1024)).metadata();assert.equal(output.hasAlpha,true)}
    const totalDerived=generated.reduce((sum,item)=>sum+item.bytes,0)
    perf.push({name:material.input.name,width:inputMeta.width,height:inputMeta.height,originalBytes:material.input.bytes.byteLength,thumbnailBytes:generated.find(item=>item.variant==='thumbnail').bytes,previewBytes:generated.find(item=>item.variant==='preview').bytes,totalDerivedBytes:totalDerived})
  }
  assert.equal((await pool.query('SELECT count(*)::int n FROM material_derivatives WHERE project_id=$1 AND material_id=$2',[project.id,first.materialId])).rows[0].n,2)
  const versionRead1=(await request(`${projectPath}/assets/${assetId}/versions/${version1}`,{actor:owner})).status
  const versionRead2=(await request(`${projectPath}/assets/${assetId}/versions/${version2}`,{actor:owner})).status
  assert.equal(versionRead1,200);assert.equal(versionRead2,200)
  const legacy=await request(`${projectPath}/storage/materials/${first.materialId}/preview`,{actor:owner}),legacyData=(await legacy.json()).data
  assert.equal(legacy.status,200);assert.equal(legacyData.material.sha256,first.sha256)
  const originalResponse=await fetch(legacyData.url);assert.equal(originalResponse.status,200);assert.equal(originalResponse.headers.get('content-type'),'image/jpeg')
  const thumbResponse=await request(`${projectPath}/storage/materials/${first.materialId}/preview?variant=thumbnail`,{actor:owner}),thumbData=(await thumbResponse.json()).data
  assert.equal(thumbResponse.status,200);assert.equal(thumbData.state,'ready');assert.equal(thumbData.variant,'thumbnail')
  const browserBytes=await fetch(thumbData.url);assert.equal(browserBytes.status,200);assert.match(browserBytes.headers.get('content-type'),/image\/webp/)
  const foreign=await request(`${projectPath}/storage/materials/${first.materialId}/preview?variant=thumbnail`,{actor:other});assert.equal(foreign.status,404)
  const sourceKey=(await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,first.materialId])).rows[0].storage_key
  const publicAddress=`${s3config.endpoint}/${s3config.bucket}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`
  assert.notEqual((await fetch(publicAddress)).status,200,'storage bucket does not expose public object reads')
  const sharedDelete=await request(`${projectPath}/storage/materials/${first.materialId}`,{method:'DELETE',actor:owner});assert.equal(sharedDelete.status,409,'shared Material remains referenced and cannot be deleted')
  const sourceRows=(await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',[project.id,materials[1].materialId])).rows
  const derivativeRows=(await pool.query('SELECT storage_key FROM material_derivatives WHERE project_id=$1 AND material_id=$2',[project.id,materials[1].materialId])).rows
  const deletable=materials[1]
  const deleteResult=await request(`${projectPath}/storage/materials/${deletable.materialId}`,{method:'DELETE',actor:owner});assert.equal(deleteResult.status,200)
  const cleaned=await pool.query('SELECT count(*)::int n FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[project.id,deletable.materialId]);assert.equal(cleaned.rows[0].n,0)
  for(const row of [...sourceRows,...derivativeRows])await assert.rejects(()=>provider.readObject(row.storage_key,50*1024*1024))
  const retryMaterial=materials[2]
  const retryKeys=(await pool.query('SELECT storage_key FROM material_derivatives WHERE project_id=$1 AND material_id=$2',[project.id,retryMaterial.materialId])).rows
  for(const row of retryKeys)await provider.delete(row.storage_key)
  await pool.query("UPDATE material_derivative_jobs SET state='failed',attempts=max_attempts WHERE project_id=$1 AND material_id=$2",[project.id,retryMaterial.materialId])
  await pool.query("UPDATE material_derivatives SET state='failed' WHERE project_id=$1 AND material_id=$2",[project.id,retryMaterial.materialId])
  await pool.query('SELECT enqueue_material_derivatives($1,$2,true)',[project.id,retryMaterial.materialId])
  assert.equal((await pool.query("SELECT state FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2",[project.id,retryMaterial.materialId])).rows[0].state,'queued')
  let injectedFailure=false
  const failingProvider={readObject:(...args)=>provider.readObject(...args),putObject:async(...args)=>{if(!injectedFailure){injectedFailure=true;throw new Error('injected storage write interruption')}return provider.putObject(...args)}}
  const retryRunner=new MaterialDerivativeRunner(pool,failingProvider,{workerId:'pr03-worker-retry'})
  assert.equal(await retryRunner.runOnce(),true)
  assert.equal((await pool.query("SELECT state,attempts FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2",[project.id,retryMaterial.materialId])).rows[0].state,'retry')
  await pool.query("UPDATE material_derivative_jobs SET next_attempt_at=now() WHERE project_id=$1 AND material_id=$2",[project.id,retryMaterial.materialId])
  assert.equal(await runner.runOnce(),true)
  assert.equal((await pool.query("SELECT state,attempts FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2",[project.id,retryMaterial.materialId])).rows[0].state,'completed')
  const raceMaterial=materials[4]
  const raceRows=(await pool.query('SELECT storage_key FROM material_derivatives WHERE project_id=$1 AND material_id=$2',[project.id,raceMaterial.materialId])).rows
  for(const row of raceRows)await provider.delete(row.storage_key)
  await pool.query("UPDATE material_derivative_jobs SET state='queued',attempts=0 WHERE project_id=$1 AND material_id=$2",[project.id,raceMaterial.materialId])
  await pool.query("UPDATE material_derivatives SET state='queued' WHERE project_id=$1 AND material_id=$2",[project.id,raceMaterial.materialId])
  let releaseUpload,signalStarted
  const uploadStarted=new Promise(resolve=>{signalStarted=resolve}),uploadGate=new Promise(resolve=>{releaseUpload=resolve})
  let firstWrite=true
  const blockingProvider={readObject:(...args)=>provider.readObject(...args),putObject:async(...args)=>{if(firstWrite){firstWrite=false;signalStarted();await uploadGate}return provider.putObject(...args)}}
  const raceRunner=new MaterialDerivativeRunner(pool,blockingProvider,{workerId:'pr03-worker-delete-race'})
  const processing=raceRunner.runOnce()
  await Promise.race([uploadStarted,wait(10_000).then(()=>{throw new Error('worker did not reach derivative publication')})])
  const deletion=request(`${projectPath}/storage/materials/${raceMaterial.materialId}`,{method:'DELETE',actor:owner})
  await wait(100);releaseUpload()
  assert.equal(await processing,true)
  assert.equal((await deletion).status,200,'delete waits for derivative publication, then cleans both objects')
  assert.equal((await pool.query('SELECT count(*)::int n FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[project.id,raceMaterial.materialId])).rows[0].n,0)
  await pool.query("UPDATE material_derivative_jobs SET state='running',lease_owner='crashed-worker',lease_expires_at=now()-interval '1 second' WHERE project_id=$1 AND material_id=$2",[project.id,materials[3].materialId])
  const recovery=new MaterialDerivativeRunner(pool,provider,{workerId:'pr03-worker-recovery'})
  assert.equal(await recovery.runOnce(),true,'expired lease is recovered after a worker restart')
  const recoveryState=(await pool.query("SELECT state FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2",[project.id,materials[3].materialId])).rows[0].state
  assert.equal(recoveryState,'completed')
  for(const index of [2,3,5,6]){
    const material=materials[index]
    const created=await request(`${projectPath}/assets`,{method:'POST',actor:owner,body:{name:material.input.name,type:'image',materialId:material.materialId,source:{kind:'manual'},changeNote:'PR-03 browser fixture',specification:{usage:'browser performance',visualStyle:'industrial',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}}})
    assert.equal(created.status,201,await created.clone().text())
  }
  const chrome=['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium','/usr/bin/google-chrome','/usr/bin/chromium'].find(item=>existsSync(item))
  assert.ok(chrome,'Chrome is required for the real-image browser acceptance run.')
  const vitePort=await freePort(),debugPort=await freePort(),viteOrigin=`http://127.0.0.1:${vitePort}`,profile=await mkdtemp(path.join(os.tmpdir(),'forge-pr03-chrome-')),evidence=await mkdtemp(path.join(os.tmpdir(),'forge-pr03-browser-evidence-'))
  config.corsOrigins.add(viteOrigin)
  const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort'],{cwd:process.cwd(),env:{...process.env,FORGE_SERVER_PORT:String(server.address().port)},stdio:'ignore'})
  const browser=spawn(chrome,['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'})
  let socket
  try{
    await waitFor(async()=>{try{return(await fetch(`${viteOrigin}/?mode=server`)).ok}catch{return false}},'Vite frontend')
    await waitFor(async()=>{try{return(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok}catch{return false}},'Chrome DevTools')
    const targets=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),target=targets.find(item=>item.type==='page'&&item.url==='about:blank');assert.ok(target)
    socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
    const pending=new Map(),requests=new Map();let commandId=0
    const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data)
      if(message.method==='Network.requestWillBeSent')requests.set(message.params.requestId,{url:message.params.request.url,method:message.params.request.method,start:message.params.timestamp})
      else if(message.method==='Network.responseReceived'){const current=requests.get(message.params.requestId);if(current)Object.assign(current,{status:message.params.response.status,mimeType:message.params.response.mimeType})}
      else if(message.method==='Network.loadingFinished'){const current=requests.get(message.params.requestId);if(current)Object.assign(current,{end:message.params.timestamp,bytes:message.params.encodedDataLength})}
      else if(message.method==='Network.loadingFailed'){const current=requests.get(message.params.requestId);if(current)current.failed=message.params.errorText}
      if(message.id&&pending.has(message.id)){const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)}
    })
    const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);return result.result.value}
    await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Network.setCacheDisabled',{cacheDisabled:true});await call('Performance.enable');await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
    for(const pair of owner.cookie.split('; ')){const split=pair.indexOf('=');assert.ok(split>0);const name=pair.slice(0,split),value=pair.slice(split+1);await call('Network.setCookie',{name,value,url:viteOrigin,httpOnly:name==='forge_session'})}
    await call('Page.navigate',{url:`${viteOrigin}/?mode=server`})
    await waitFor(()=>evaluate("document.readyState==='complete'&&!!document.querySelector('.server-global-nav')"),'authenticated FORGE workspace')
    await evaluate("window.__assetListStart=performance.now();document.querySelectorAll('.server-global-nav button')[2].click()")
    await waitFor(()=>evaluate("document.querySelectorAll('.server-global-assets .server-library-card').length>=5"),'global asset library first page')
    await evaluate("(async()=>{for(const card of document.querySelectorAll('.server-global-assets .server-library-card')){card.scrollIntoView({block:'center'});await new Promise(resolve=>setTimeout(resolve,120))}window.scrollTo(0,0);return true})()")
    await waitFor(()=>evaluate("Promise.all([...document.querySelectorAll('.server-global-assets img')].map(image=>image.decode().then(()=>true).catch(()=>false))).then(items=>items.every(Boolean))"),'thumbnail image decode')
    const isDerivativeTransfer=item=>{try{const url=new URL(item.url);return url.pathname.includes('/derivatives/')&&url.pathname.endsWith('.webp')&&item.end!==undefined}catch{return false}}
    await waitFor(()=>[...requests.values()].filter(isDerivativeTransfer).length>=5,'private derivative image transfers')
    const browserDecoded=await evaluate("(async()=>Promise.all([...document.querySelectorAll('.server-global-assets img')].map(async image=>{const start=performance.now();await image.decode();return {width:image.naturalWidth,height:image.naturalHeight,decodeMs:performance.now()-start}})))()")
    const thumbnailRows=[...requests.values()].filter(isDerivativeTransfer)
    assert.equal(thumbnailRows.length,5,'five real Thumbnail WebP resources are loaded in the asset library')
    const thumbApiRows=[...requests.values()].filter(item=>item.url.includes('/storage/materials/')&&item.url.includes('variant=thumbnail'))
    const libraryApiRows=[...requests.values()].filter(item=>item.url.includes('/api/v1/library/assets?'))
    assert.ok(libraryApiRows.length>=1)
    const thumbnailMetric={imageRequests:thumbnailRows.length,imageTransferBytes:thumbnailRows.reduce((sum,item)=>sum+(item.bytes??0),0),thumbnailApiRequests:thumbApiRows.length,assetListApiRequests:libraryApiRows.length,listLoadAndDecodeMs:await evaluate('performance.now()-window.__assetListStart'),decode:browserDecoded}
    const benchmarkIds=[materials[0].materialId,materials[2].materialId,materials[3].materialId,materials[5].materialId,materials[6].materialId]
    // Force fresh second-granularity S3 signatures so the browser's decoded image cache cannot make this comparison a warm-memory hit.
    await wait(1100)
    const thumbnailProbeStart=requests.size
    const thumbnailProbe=await evaluate(`(async()=>{const started=performance.now(),ids=${JSON.stringify(benchmarkIds)},images=await Promise.all(ids.map(async id=>{const response=await fetch('/api/v1/projects/${project.id}/storage/materials/'+encodeURIComponent(id)+'/preview?variant=thumbnail'),data=(await response.json()).data,image=new Image();image.src=data.url;await image.decode();return {width:image.naturalWidth,height:image.naturalHeight}}));return {images,elapsedMs:performance.now()-started}})()`)
    await waitFor(()=>[...requests.values()].slice(thumbnailProbeStart).filter(isDerivativeTransfer).length>=5,'parallel Thumbnail comparison transfers')
    const thumbnailProbeRows=[...requests.values()].slice(thumbnailProbeStart).filter(isDerivativeTransfer)
    const originalStart=requests.size
    const baseline=await evaluate(`(async()=>{const started=performance.now(),ids=${JSON.stringify(benchmarkIds)},images=await Promise.all(ids.map(async id=>{const response=await fetch('/api/v1/projects/${project.id}/storage/materials/'+encodeURIComponent(id)+'/preview'),data=(await response.json()).data,image=new Image();image.src=data.url;await image.decode();return {width:image.naturalWidth,height:image.naturalHeight}}));return {images,elapsedMs:performance.now()-started}})()`)
    const isOriginalTransfer=item=>{try{const url=new URL(item.url);return url.origin===new URL(s3config.endpoint).origin&&!url.pathname.includes('/derivatives/')&&item.end!==undefined&&item.mimeType?.startsWith('image/')}catch{return false}}
    await waitFor(()=>[...requests.values()].filter(isOriginalTransfer).length>=5,'Original browser image transfers')
    const originals=[...requests.values()].slice(originalStart).filter(isOriginalTransfer)
    assert.equal(originals.length,5)
    const baselineMetric={imageRequests:originals.length,imageTransferBytes:originals.reduce((sum,item)=>sum+(item.bytes??0),0),apiRequests:[...requests.values()].slice(originalStart).filter(item=>item.url.includes('/storage/materials/')&&!item.url.includes('variant=thumbnail')).length,loadAndDecodeMs:baseline.elapsedMs,decode:baseline.images}
    const comparisonMetric={thumbnail:{apiRequests:5,imageTransferBytes:thumbnailProbeRows.reduce((sum,item)=>sum+(item.bytes??0),0),parallelLoadAndDecodeMs:thumbnailProbe.elapsedMs},original:{apiRequests:baselineMetric.apiRequests,imageTransferBytes:baselineMetric.imageTransferBytes,parallelLoadAndDecodeMs:baselineMetric.loadAndDecodeMs}}
    const metricValues=(await call('Performance.getMetrics')).metrics,jsHeapUsedSize=metricValues.find(item=>item.name==='JSHeapUsedSize')?.value??null,domCounters=await call('Memory.getDOMCounters')
    const decodedPixelMemory={thumbnailBytes:browserDecoded.reduce((sum,item)=>sum+item.width*item.height*4,0),originalBytes:baseline.images.reduce((sum,item)=>sum+item.width*item.height*4,0)}
    const screenshot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path.join(evidence,'asset-library-thumbnails.png'),Buffer.from(screenshot.data,'base64'))
    const assetDetailRequestStart=requests.size,firstCard=await evaluate("window.__assetDetailStart=performance.now();document.querySelector('.server-global-assets .server-library-card')?.click();true")
    assert.equal(firstCard,true)
    await waitFor(()=>evaluate("!!document.querySelector('.server-asset-detail')"),'asset detail after library selection')
    const assetDetailMs=await evaluate('performance.now()-window.__assetDetailStart')
    const assetDetailApiRequests=[...requests.values()].slice(assetDetailRequestStart).filter(item=>item.url.includes('/api/v1/')).length
    const homeNav="document.querySelector('.server-global-nav .nav-item')?.click()"
    await evaluate(homeNav);await waitFor(()=>evaluate("!!document.querySelector('#home-tools-tab')"),'home tools selector')
    await evaluate("document.querySelector('#home-tools-tab').click()")
    await waitFor(()=>evaluate("!!document.querySelector('.home-tool-grid button')"),'canvas tool card')
    await evaluate("document.querySelector('.home-tool-grid button').click()")
    await waitFor(()=>evaluate("!!document.querySelector('.canvas-topbar-group')"),'project canvas')
    const pickerStart=requests.size
    await evaluate('window.__pickerStart=performance.now()')
    await evaluate("[...document.querySelectorAll('.canvas-topbar-group button')].find(button=>button.textContent.includes('资源'))?.click()")
    await waitFor(()=>evaluate("document.querySelectorAll('#canvas-resources .canvas-resource-item').length>=5"),'canvas resource picker rows')
    const resourceItems=await evaluate("document.querySelectorAll('#canvas-resources .canvas-resource-item').length")
    const pickerElapsedMs=await evaluate('performance.now()-window.__pickerStart')
    const pickerThumbnailApiRequests=[...requests.values()].slice(pickerStart).filter(item=>item.url.includes('/storage/materials/')&&item.url.includes('variant=thumbnail')).length
    assert.equal(resourceItems,5);assert.equal(pickerThumbnailApiRequests,0,'canvas selector reuses valid thumbnail signatures from the shared cache')
    await evaluate("document.querySelector('#canvas-resources .canvas-resource-item')?.click()")
    await evaluate("[...document.querySelectorAll('.canvas-resource-footer button')].find(button=>button.textContent.includes('添加到画布'))?.click()")
    await waitFor(()=>evaluate("document.querySelectorAll('.canvas-object[data-canvas-object-id]').length>0"),'resource added to canvas')
    const canvasOriginalRequest=[...requests.values()].some(item=>item.url.includes('/storage/materials/')&&item.url.includes('variant=original'))
    assert.ok(canvasOriginalRequest,'canvas addition resolves the fixed Material as Original')
    const canvasMetric={pickerRows:resourceItems,openElapsedMs:pickerElapsedMs,duplicateThumbnailApiRequests:pickerThumbnailApiRequests,addedObjects:await evaluate("document.querySelectorAll('.canvas-object[data-canvas-object-id]').length"),originalUsedForAddition:canvasOriginalRequest}
    console.log(JSON.stringify({event:'pr03.browser.real-images',evidence:path.join(evidence,'asset-library-thumbnails.png'),thumbnail:thumbnailMetric,original:baselineMetric,parallelImageComparison:comparisonMetric,assetDetailOpenElapsedMs:assetDetailMs,assetDetailApiRequests,canvas:canvasMetric,jsHeapUsedSize,domCounters,estimatedDecodedPixelMemory:decodedPixelMemory,requestCount:requests.size}))
    t.diagnostic('Chrome loaded private RustFS originals and WebP derivatives through the real asset library and Canvas resource picker; screenshot and byte/decode metrics were captured.')
  }finally{
    socket?.close();await Promise.all([terminateChild(browser),terminateChild(vite)])
    // Chrome helpers may finish profile writes just after the main process exits.
    // Retry transient directory races, but keep a persistent cleanup failure fatal.
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }
  console.log(JSON.stringify({event:'pr03.derivative.performance.fixture',images:perf,queueCreated:queued,sharedMaterialVersions:2,sourceBytes:perf.reduce((sum,item)=>sum+item.originalBytes,0),derivativeBytes:perf.reduce((sum,item)=>sum+item.totalDerivedBytes,0)}))
  t.diagnostic('Real RustFS image bytes, isolated PostgreSQL migration, source SHA-256 preservation, WebP sizes, ACL denial, retry/recovery and reference-aware deletion were exercised.')
})
