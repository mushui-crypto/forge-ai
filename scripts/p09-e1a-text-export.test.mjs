import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {textExportFixture,originalText} from './lib/p09-e1a-fixture.mjs'

test('E1-A real PG / Worker / HTTP Text Export',{timeout:180000},async t=>{
 const f=await textExportFixture();t.after(()=>f.close())
 let record
 const assetBefore=await f.repos.assets.get(f.projectId,f.promoted.asset.id),versionBefore=await f.repos.assets.listVersions(f.projectId,f.promoted.asset.id)
 await t.test('01 committed Text Promotion exports original without Review or storage_key',async()=>{
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM reviews')).rows[0].n,0)
  assert.equal((await f.pool.query('SELECT storage_key FROM material_metadata WHERE material_id=$1',[f.promoted.material.materialId])).rows[0].storage_key,null)
  const p=await f.prepare();assert.equal(p.status,202,JSON.stringify(p.error));record=p.data
  assert.equal(record.status,'prepared');assert.deepEqual(record.sourceSnapshot[0].reviews,[])
  assert.equal((await f.download(record.id)).status,409)
  const generated=await f.generate(record.id);assert.equal(generated.status,200,JSON.stringify(generated.error));record=generated.data.record
  assert.equal(record.status,'ready');assert.equal(record.file.mediaType,'text/plain');assert.equal((await f.download(record.id)).status,200)
 })
 await t.test('02 UTF-8 bytes, CRLF/LF, emoji, size, SHA-256, MIME and safe attachment name match',async()=>{
  const r=await f.download(record.id),bytes=Buffer.from(await r.arrayBuffer()),expected=Buffer.from(originalText,'utf8')
  assert.deepEqual(bytes,expected);assert.equal(bytes.length,record.file.sizeBytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),record.file.sha256)
  assert.equal(r.headers.get('x-forge-sha256'),record.file.sha256);assert.equal(r.headers.get('content-length'),String(bytes.length));assert.equal(r.headers.get('content-type'),'text/plain; charset=utf-8');assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.match(r.headers.get('content-disposition'),/^attachment; filename="text-[\w-]+\.txt"; filename\*=UTF-8''/)
 })
 await t.test('03 Simulation and Workflow/Output/Promotion lineage survive without altering .txt',async()=>{
  const r=await f.download(record.id)
  assert.equal(record.sourceSnapshot[0].version.material.mock,true);assert.equal(record.sourceSnapshot[0].material.mock,true)
  assert.equal(record.sourceSnapshot[0].version.source.workflowExecutionId,f.promoted.executionId)
  assert.equal(r.headers.get('x-forge-simulation'),'true');assert.equal(r.headers.get('x-forge-asset-version'),f.promoted.version.id);assert.equal(r.headers.get('x-forge-output-id'),f.promoted.slot.outputId);assert.ok(r.headers.get('x-forge-promotion-id'));assert.equal(await r.text(),originalText)
 })
 await t.test('a ready Text download rejects mismatched material provenance',async()=>{
  const {rows:[reference]}=await f.pool.query(
    "SELECT id,payload FROM material_references WHERE project_id=$1 AND owner_type='asset_version' AND owner_id=$2",
    [f.projectId,f.promoted.version.id])
  try{
    await f.pool.query('UPDATE material_references SET payload=$2 WHERE id=$1',[reference.id,{...reference.payload,outputId:randomUUID()}])
    assert.equal((await f.download(record.id)).status,409)
  }finally{
    await f.pool.query('UPDATE material_references SET payload=$2 WHERE id=$1',[reference.id,reference.payload])
  }
  assert.equal((await f.download(record.id)).status,200)
 })
 await t.test('04 repeated and concurrent creates replay a single durable Export; conflicting payload rejects',async()=>{
  const key=randomUUID(),responses=await Promise.all(Array.from({length:8},()=>f.prepare(key)))
  responses.forEach(r=>assert.equal(r.status,202,JSON.stringify(r.error)));assert.equal(new Set(responses.map(r=>r.data.id)).size,1)
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM export_records WHERE project_id=$1 AND idempotency_key=$2',[f.projectId,key])).rows[0].n,1)
  const conflict=await f.call(f.actors.owner,f.root+'/exports','POST',{...f.exportBody(),format:'zip'},key);assert.equal(conflict.status,409)
  const id=responses[0].data.id,generated=await Promise.all(Array.from({length:6},()=>f.generate(id,key)))
  generated.forEach(r=>assert.equal(r.status,200,JSON.stringify(r.error)));assert.equal(new Set(generated.map(r=>r.data.record.file.id)).size,1)
  assert.equal((await f.repos.exports.listRevisions(f.projectId,id)).length,3)
 })
 await t.test('05 four roles retain existing create/generate/download/read policy',async()=>{
  for(const role of ['owner','editor','admin','viewer']){
   const actor=f.actors[role],allowed=['owner','editor'].includes(role)
   assert.equal((await f.prepare(randomUUID(),actor)).status,allowed?202:404,role+' create')
   assert.equal((await f.generate(record.id,randomUUID(),actor)).status,allowed?200:404,role+' generate')
   assert.equal((await f.download(record.id,actor)).status,allowed?200:404,role+' download')
   assert.equal((await f.call(actor,`${f.root}/exports/${record.id}`)).status,200,role+' record')
  }
  assert.equal((await f.download(record.id,null)).status,401)
 })
 await t.test('06 cross-project Export/source/version access is rejected',async()=>{
  const other=await f.call(f.actors.owner,'/api/v1/projects','POST',{name:'E1 Other'}),root=`/api/v1/projects/${other.data.project.id}`
  assert.equal((await f.download(record.id,f.actors.owner,root)).status,404)
  assert.equal((await f.call(f.actors.owner,root+`/exports/${record.id}/generate`,'POST',{})).status,404)
  assert.equal((await f.call(f.actors.owner,root+'/exports','POST',f.exportBody())).status,404)
  const mismatched={format:'original',sources:[{assetId:f.promoted.asset.id,assetVersionId:randomUUID()}]};assert.equal((await f.call(f.actors.owner,f.root+'/exports','POST',mismatched)).status,422)
 })
 await t.test('07 revoked membership and session cannot download a previously ready file',async()=>{
  const actor=f.actors.editor
  await f.pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[f.projectId,actor.user.id])
  try{assert.equal((await f.download(record.id,actor)).status,404);assert.equal((await f.generate(record.id,randomUUID(),actor)).status,404)}finally{await f.pool.query("UPDATE project_memberships SET status='active' WHERE project_id=$1 AND user_id=$2",[f.projectId,actor.user.id])}
  assert.equal((await f.call(f.actors.viewer,'/api/v1/auth/logout','POST',{})).status,200)
  assert.equal((await f.download(record.id,f.actors.viewer)).status,401)
 })
 await t.test('08 CSRF required for creation and generation',async()=>{
  for(const route of [f.root+'/exports',`${f.root}/exports/${record.id}/generate`]){
   const r=await fetch(f.base+route,{method:'POST',headers:{cookie:f.actors.owner.cookie,'content-type':'application/json','idempotency-key':randomUUID(),origin:'http://127.0.0.1:4173'},body:JSON.stringify(f.exportBody())});assert.equal(r.status,403)
  }
 })
 await t.test('09 Material corruption fails generation/download and leaves AssetVersion intact',async()=>{
  const p=await f.prepare(),id=p.data.id,materialId=f.promoted.material.materialId
  for(const change of [{content:'corrupted'},{sizeBytes:f.promoted.material.sizeBytes+1},{sha256:'0'.repeat(64)},{mock:false}]){
   await f.pool.query('UPDATE material_metadata SET payload=$2 WHERE material_id=$1',[materialId,{...f.promoted.material,...change}])
   try{
    assert.equal((await f.download(record.id)).status,409);assert.equal((await f.generate(id)).status,409)
    assert.notEqual((await f.repos.exports.get(f.projectId,id)).status,'ready')
    assert.deepEqual(await f.repos.assets.listVersions(f.projectId,f.promoted.asset.id),versionBefore)
   }finally{await f.pool.query('UPDATE material_metadata SET payload=$2 WHERE material_id=$1',[materialId,f.promoted.material])}
  }
  assert.equal((await f.generate(id)).data.record.status,'ready')
 })
 await t.test('10 transaction failure before ready rolls back state; retry is safe',async()=>{
  const p=await f.prepare(),id=p.data.id
  await f.pool.query(`CREATE FUNCTION e1_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='ready' THEN RAISE EXCEPTION 'injected E1 ready failure'; END IF; RETURN NEW; END $$`)
  await f.pool.query('CREATE TRIGGER e1_fail BEFORE UPDATE ON export_records FOR EACH ROW EXECUTE FUNCTION e1_fail()')
  try{assert.equal((await f.generate(id)).status,503);assert.equal((await f.repos.exports.get(f.projectId,id)).status,'prepared');assert.equal((await f.repos.exports.listRevisions(f.projectId,id)).length,1)}finally{await f.pool.query('DROP TRIGGER e1_fail ON export_records');await f.pool.query('DROP FUNCTION e1_fail()')}
  assert.equal((await f.generate(id)).data.record.status,'ready')
 })
 await t.test('11 lost create/generate HTTP responses recover original IDs and ready metadata',async()=>{
  const key=randomUUID();let upstream
  const proxy=createServer(async(req,res)=>{try{const chunks=[];for await(const chunk of req)chunks.push(chunk);const r=await fetch(f.base+req.url,{method:'POST',headers:{origin:'http://127.0.0.1:4173',cookie:f.actors.owner.cookie,'content-type':'application/json','x-csrf-token':f.actors.owner.csrfToken,'idempotency-key':key},body:Buffer.concat(chunks)});upstream={status:r.status,body:await r.json()};res.destroy()}catch{res.destroy()}})
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${proxy.address().port}`
  try{
   await assert.rejects(fetch(base+f.root+'/exports',{method:'POST',body:JSON.stringify(f.exportBody())}));assert.equal(upstream.status,202)
   const replay=await f.prepare(key);assert.equal(replay.data.id,upstream.body.data.id)
   await assert.rejects(fetch(base+f.root+`/exports/${replay.data.id}/generate`,{method:'POST',body:'{}'}));assert.equal(upstream.body.data.record.status,'ready')
   const recovered=await f.generate(replay.data.id,key);assert.equal(recovered.data.record.file.id,upstream.body.data.record.file.id)
   const file=await f.download(replay.data.id);assert.equal(await file.text(),originalText)
  }finally{proxy.closeAllConnections();await new Promise(resolve=>proxy.close(resolve))}
 })
 await t.test('12 generation/download never creates a version or mutates original Asset/Version',async()=>{
  assert.deepEqual(await f.repos.assets.get(f.projectId,f.promoted.asset.id),assetBefore);assert.deepEqual(await f.repos.assets.listVersions(f.projectId,f.promoted.asset.id),versionBefore)
 })
 await t.test('13 fixed historical version stays pinned when currentVersion changes',async()=>{
  const versions=await f.repos.assets.listVersions(f.projectId,f.promoted.asset.id),version=versions[0].payload
  const other=await f.produce({name:'较新版本素材',text:'更新后的文本，必须不能替换已固定的旧版。'})
  const next={...version,id:randomUUID(),versionNumber:2,parentVersionId:version.id,material:other.version.material,actualMetadata:other.version.actualMetadata,source:other.version.source,changeNote:'E1 fixed version fixture'}
  await f.repos.assets.saveVersion(f.projectId,next)
  const asset=(await f.repos.assets.get(f.projectId,f.promoted.asset.id)).payload;await f.repos.assets.save(f.projectId,{...asset,currentVersionId:next.id,revision:asset.revision+1},asset.revision)
  const r=await f.download(record.id);assert.equal(r.headers.get('x-forge-asset-version'),version.id);assert.equal(await r.text(),originalText)
  assert.equal((await f.generate(record.id)).data.record.sourceSnapshot[0].version.id,version.id)
 })
 for(const terminal of ['failed','cancelled'])await t.test(`14 ${terminal} Run committed and explicitly promoted Text still exports`,async()=>{
  const promoted=await f.produce({terminal,name:`E1 ${terminal}`}),p=await f.prepare(randomUUID(),f.actors.owner,promoted)
  assert.equal(p.status,202);assert.equal((await f.generate(p.data.id)).data.record.status,'ready');assert.equal(await (await f.download(p.data.id)).text(),originalText)
  const run=await f.call(f.actors.owner,`${f.root}/workflows/executions/${promoted.executionId}`);assert.equal(run.data.execution.status,terminal)
 })
 await t.test('15 ZIP downloads with matching digest; original export still rejects non-Promotion versions',async()=>{
  const zip=await f.call(f.actors.owner,f.root+'/exports','POST',{...f.exportBody(),format:'zip'});assert.equal(zip.status,202);assert.equal((await f.download(zip.data.id)).status,409)
  const result=await f.generate(zip.data.id);assert.equal(result.status,200)
  const download=await f.download(zip.data.id)
  assert.equal(download.headers.get('content-type'),'application/zip')
  const bytes=Buffer.from(await download.arrayBuffer())
  assert.equal(bytes.readUInt32LE(0),0x04034b50)
  assert.ok(bytes.includes('manifest.json'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'),result.data.record.file.sha256)
  const next=(await f.repos.assets.listVersions(f.projectId,f.promoted.asset.id)).find(v=>v.payload.versionNumber===2).payload
  const p=await f.call(f.actors.owner,f.root+'/exports','POST',{format:'original',sources:[{assetId:next.assetId,assetVersionId:next.id}]});assert.equal(p.status,202);assert.equal((await f.generate(p.data.id)).status,409)
 })
 await t.test('16 unsafe names are sanitized; download disconnect is safe to retry; source overrides reject',async()=>{
  const promoted=await f.produce({name:'../CON\r\n"unsafe?.txt'}),p=await f.prepare(randomUUID(),f.actors.owner,promoted),id=p.data.id
  const result=await f.generate(id);assert.equal(result.data.record.status,'ready');assert.doesNotMatch(result.data.record.file.fileName,/[<>:"/\\|?*\p{Cc}]/u);assert.match(result.data.record.file.fileName,/\.txt$/)
  const r=await f.download(id);await r.body.cancel();assert.equal(await (await f.download(id)).text(),originalText)
  assert.equal((await f.call(f.actors.owner,`${f.root}/exports/${id}/generate`,'POST',{content:'injected'})).status,400)
 })
 assert.ok(f.children.every(child=>!child.messages.some(message=>message.event==='outbound.blocked')),'No provider/network calls')
})
