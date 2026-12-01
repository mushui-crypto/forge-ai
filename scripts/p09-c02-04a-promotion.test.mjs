import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {promotionFixture,emptyCounts,singleCounts} from './lib/p09-c02-04a-fixture.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

test('C02-04A Promotion targeted real PG/HTTP evidence',{timeout:180000},async t=>{
 const f=await promotionFixture();t.after(()=>f.close())
 const originalRun=await f.snapshot()
 await t.test('B disconnect backend after Receipt INSERT before COMMIT rolls back every Promotion row; same key safely retries',async()=>{
  assert.deepEqual(await f.counts(),emptyCounts)
  await f.pool.query(`CREATE FUNCTION promotion_pause() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.service='C02-04A-Promotion' THEN PERFORM pg_sleep(30); END IF; RETURN NEW; END $$`)
  await f.pool.query('CREATE TRIGGER promotion_pause AFTER INSERT ON command_receipts FOR EACH ROW EXECUTE FUNCTION promotion_pause()')
  const key=randomUUID(),pending=f.promote(key)
  const backend=await until(async()=>{const r=await f.pool.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event='PgSleep' AND query LIKE 'INSERT INTO command_receipts%'");return r.rows[0]},'Receipt inserted; transaction not committed')
  assert.equal((await f.pool.query('SELECT pg_terminate_backend($1) killed',[backend.pid])).rows[0].killed,true)
  const failed=await pending;assert.ok(failed.status>=500,JSON.stringify(failed))
  assert.deepEqual(await f.counts(),emptyCounts)
  await f.pool.query('DROP TRIGGER promotion_pause ON command_receipts');await f.pool.query('DROP FUNCTION promotion_pause()')
  const r=await f.promote(key);assert.equal(r.status,201,JSON.stringify(r.error));assert.equal((await f.promote(key)).data.version.id,r.data.version.id);assert.deepEqual(await f.counts(),singleCounts)
 })
 await t.test('C committed HTTP response is dropped; durable Receipt returns original Version without Promotion inserts',async()=>{
  const key=randomUUID();let captured
  const proxy=createServer(async(req,res)=>{try{const chunks=[];for await(const chunk of req)chunks.push(chunk);const upstream=await fetch(f.base+req.url,{method:'POST',headers:{origin:'http://127.0.0.1:4173',cookie:f.actors.owner.cookie,'content-type':'application/json','x-csrf-token':f.actors.owner.csrfToken,'idempotency-key':key},body:Buffer.concat(chunks)});captured={status:upstream.status,body:await upstream.json()};res.destroy()}catch(e){res.destroy(e)}})
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  try{await assert.rejects(fetch(`http://127.0.0.1:${proxy.address().port}${f.route}`,{method:'POST',body:JSON.stringify(f.promotionBody)}))}finally{await new Promise(resolve=>proxy.close(resolve))}
  assert.equal(captured.status,201);const saved=captured.body.data
  const {rows:[slot]}=await f.pool.query('SELECT * FROM workflow_output_slots WHERE project_id=$1 AND output_id=$2',[f.projectId,f.slot.outputId])
  const expectedSource={
    executionId:slot.execution_id,batchId:slot.batch_id,outputId:slot.output_id,
    nodeRunId:slot.node_run_id,attempt:slot.attempt,portId:slot.port_id,
    itemIndex:slot.item_index,simulation:slot.simulation,
  }
  assert.equal(JSON.stringify(saved.sourceOutput),JSON.stringify(expectedSource))
  const {rows:[reference]}=await f.pool.query(
    "SELECT payload FROM material_references WHERE project_id=$1 AND owner_type='asset_version' AND owner_id=$2",
    [f.projectId,saved.version.id])
  assert.deepEqual(reference.payload,{
    versionId:saved.version.id,executionId:slot.execution_id,batchId:slot.batch_id,outputId:slot.output_id,
    nodeRunId:slot.node_run_id,attempt:slot.attempt,simulation:slot.simulation,
  })
  const receipt=(await f.pool.query("SELECT result_snapshot FROM command_receipts WHERE service='C02-04A-Promotion' AND idempotency_key=$1",[key])).rows[0];assert.equal(receipt.result_snapshot.version.id,saved.version.id)
  const before=await f.counts();assert.deepEqual(before,Object.fromEntries(Object.keys(singleCounts).map(k=>[k,2])))
  // Replay must succeed even if any second Promotion write would fail.
  await f.pool.query(`CREATE FUNCTION promotion_forbid_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'unexpected repeated Promotion write'; END $$`)
  for(const table of Object.keys(emptyCounts).filter(k=>k!=='receipts'))await f.pool.query(`CREATE TRIGGER promotion_forbid_insert BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION promotion_forbid_insert()`)
  const retry=await f.promote(key);assert.equal(retry.status,201,JSON.stringify(retry.error));assert.deepEqual(retry.data,saved);assert.deepEqual(await f.counts(),before)
  for(const table of Object.keys(emptyCounts).filter(k=>k!=='receipts'))await f.pool.query(`DROP TRIGGER promotion_forbid_insert ON ${table}`)
  await f.pool.query('DROP FUNCTION promotion_forbid_insert()')
 })
 await t.test('D restart API OS process then same original key returns persisted Receipt/Version',async()=>{
  const key=randomUUID(),first=await f.promote(key),before=await f.counts();assert.equal(first.status,201)
  const old=f.children.filter(c=>c.messages.some(m=>m.mode==='api')).at(-1);await f.stop(old);const next=await f.launch('api');assert.notEqual(next.pid,old.pid)
  const replay=await f.promote(key);assert.equal(replay.status,201);assert.deepEqual(replay.data,first.data);assert.deepEqual(await f.counts(),before)
 })
 await t.test('same-key concurrent winner, payload conflict, trusted Simulation and unchanged source Run',async()=>{
  const key=randomUUID(),before=await f.counts(),rs=await Promise.all(Array.from({length:4},()=>f.promote(key)))
  for(const r of rs)assert.equal(r.status,201,JSON.stringify(r.error));assert.equal(new Set(rs.map(r=>r.data.version.id)).size,1)
  assert.deepEqual(await f.counts(),Object.fromEntries(Object.entries(before).map(([k,v])=>[k,v+1])))
  const r=rs[0].data;assert.equal(r.material.content,'叙事文本');assert.equal(r.material.mock,true);assert.equal(r.version.material.mock,true);assert.equal(r.sourceOutput.simulation,true);assert.equal(r.version.source.workflowExecutionId,f.executionId)
  assert.equal((await f.promote(key,undefined,{...f.promotionBody,name:'changed'})).status,409);assert.deepEqual(await f.snapshot(),originalRun)
  const read=await f.call(f.actors.owner,`${f.root}/assets/${r.asset.id}`);assert.equal(read.status,200);assert.equal(read.data.versions[0].id,r.version.id)
 })
 await t.test('AssetVersion INSERT failure preserves existing rows and rolls back the entire new Promotion',async()=>{
  const before=await f.counts(),key=randomUUID()
  await f.pool.query(`CREATE FUNCTION promotion_fail_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'controlled AssetVersion failure'; END $$`)
  await f.pool.query('CREATE TRIGGER promotion_fail_version AFTER INSERT ON asset_versions FOR EACH ROW EXECUTE FUNCTION promotion_fail_version()')
  assert.ok((await f.promote(key)).status>=500);assert.deepEqual(await f.counts(),before)
  await f.pool.query('DROP TRIGGER promotion_fail_version ON asset_versions');await f.pool.query('DROP FUNCTION promotion_fail_version()')
  assert.equal((await f.promote(key)).status,201);assert.deepEqual(await f.counts(),Object.fromEntries(Object.entries(before).map(([k,v])=>[k,v+1])))
 })
 await t.test('permissions precede Receipt replay; forged and cross-project Output are rejected',async()=>{
  const key=randomUUID();assert.equal((await f.promote(key)).status,201)
  for(const role of ['admin','viewer'])assert.equal((await f.promote(key,f.actors[role])).status,404)
  assert.equal((await f.promote(key,null)).status,401)
  assert.equal((await f.promote(randomUUID(),undefined,{...f.promotionBody,outputId:randomUUID()})).status,422)
  const other=await f.call(f.actors.owner,'/api/v1/projects','POST',{name:'Other project'});assert.equal(other.status,201)
  assert.equal((await f.call(f.actors.owner,f.route.replace(f.projectId,other.data.project.id),'POST',f.promotionBody)).status,404)
  const id=randomUUID();assert.equal((await f.call(f.actors.owner,f.route.replace(f.slot.outputId,id),'POST',{...f.promotionBody,outputId:id})).status,404)
 })
})
