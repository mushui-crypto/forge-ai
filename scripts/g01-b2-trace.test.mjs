import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { createForgeServer } from '../server/src/index.ts'
import { seedTrace, sentinel } from './g01-b2-trace-fixture.mjs'

const origin='http://127.0.0.1:4173'
const config={environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}

test('Trace HTTP projects scoped evidence and rejects unauthorized access', {skip:!process.env.DATABASE_URL_TEST}, async t=>{
  const requestLogs=[]
  const info=console.info
  console.info=(value,...args)=>{requestLogs.push(String(value));info(value,...args)}
  t.after(()=>{console.info=info})
  const pool=createPostgresPool(process.env.DATABASE_URL_TEST,{max:1,connectionTimeoutMillis:1000})
  const server=createForgeServer(config,pool)
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await pool.end();delete process.env.FORGE_AGENT_TRACE_ENABLED})
  await migratePostgres(pool)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(path,cookie='',body)=>fetch(base+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined})
  const register=async()=>{
    const response=await request('/api/v1/auth/register','',{email:`trace-${randomUUID()}@forge.example`,password:'Forge-Trace-Fixture-Password-42!',displayName:'Trace fixture'})
    assert.equal(response.status,201)
    const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
    const {user}= (await response.json()).data
    const {projects}=(await (await request('/api/v1/projects',cookie)).json()).data
    return {cookie,user,project:projects[0]}
  }
  const owner=await register(),other=await register(), path=`/api/v1/projects/${owner.project.id}/agent-traces`
  process.env.FORGE_AGENT_TRACE_ENABLED='false'
  assert.equal((await request(path,owner.cookie)).status,404)
  delete process.env.FORGE_AGENT_TRACE_ENABLED
  const fixture=await seedTrace(pool,owner.project,owner.user)
  const foreign=await seedTrace(pool,other.project,other.user)
  assert.equal((await request(path)).status,401)
  assert.equal((await request(path,other.cookie)).status,404)
  assert.equal((await request(`${path}/runs/${foreign.direct.run}`,owner.cookie)).status,404)
  assert.equal((await request(`${path}/tasks/${foreign.plan.task}`,owner.cookie)).status,404)
  await pool.query("UPDATE project_memberships SET role='editor' WHERE project_id=$1 AND user_id=$2",[owner.project.id,owner.user.id])
  assert.equal((await request(path,owner.cookie)).status,404)
  await pool.query("UPDATE project_memberships SET role='admin' WHERE project_id=$1 AND user_id=$2",[owner.project.id,owner.user.id])
  const get=async suffix=>{
    const response=await request(path+suffix,owner.cookie)
    const text=await response.text()
    assert.equal(response.status,200,text)
    assert.equal(response.headers.get('cache-control'),'no-store')
    for(const marker of [sentinel,'SENSITIVE_FIXTURE','private.example','signature=','Authorization','creator','storage_key'])assert.ok(!text.includes(marker),marker)
    return JSON.parse(text).data
  }
  assert.deepEqual(await get('/access'),{enabled:true})
  for(const suffix of ['?from=2026-02-30','?until=0000-01-01','?limit=0x10','?limit=1&limit=2','?unexpected=x','/access?limit=1']){
    assert.equal((await request(path+suffix,owner.cookie)).status,422,suffix)
  }
  const details={}
  for(const [kind,ids] of Object.entries(fixture))details[kind]=await get(ids.run?`/runs/${ids.run}`:`/tasks/${ids.task}`)
  assert.equal(details.direct.execution.toolCalls,0)
  assert.ok(details.direct.nodes.some(n=>n.name==='director_message'&&n.phase==='authorization'))
  assert.ok(details.direct.nodes.some(n=>n.name==='reply_committed'))
  assert.equal(details.plan.execution.runId,null)
  assert.equal(details.plan.execution.planStatus,'awaiting_confirmation')
  assert.equal(details.plan.nodes.find(n=>n.phase==='plan').revision,1)
  assert.equal(details.formal.nodes.find(n=>n.phase==='authorization').revision,1)
  assert.equal(details.formal.nodes.filter(n=>n.phase==='tool'&&n.stepId).length,2)
  assert.equal(details.toolFailed.nodes.find(n=>n.phase==='tool').errorCode,'invalid_response')
  assert.equal(details.replyFailed.nodes.find(n=>n.phase==='reply').status,'failed')
  const artifact=details.replyFailed.nodes.find(n=>n.phase==='result'&&n.resources).resources[0]
  assert.match(artifact.href,/view=canvas/)
  const canvasApi=`/api/v1/projects/${owner.project.id}/canvases/${fixture.replyFailed.canvas}`
  assert.equal((await request(canvasApi,owner.cookie)).status,200)
  assert.equal((await request(canvasApi,other.cookie)).status,404)
  await pool.query('DELETE FROM canvas_objects WHERE project_id=$1 AND id=$2',[owner.project.id,fixture.replyFailed.object])
  assert.equal((await get(`/runs/${fixture.replyFailed.run}`)).nodes.find(n=>n.phase==='result'&&n.resources).resources[0].href,null)
  await pool.query('INSERT INTO canvas_objects(id,project_id,document_id,revision,source_snapshot,payload) VALUES ($1,$2,$3,1,$4,$4)',[
    fixture.replyFailed.object,other.project.id,fixture.replyFailed.canvas,{}]).then(()=>assert.fail('foreign canvas accepted'),error=>assert.equal(error.code,'23503'))
  assert.equal(details.unknown.execution.runStatus,'paused')
  assert.equal(details.unknown.execution.jobStatus,'outcome_unknown')
  assert.equal(details.pending.nodes.find(n=>n.status==='pending').completedAt,null)
  assert.deepEqual(details.history.execution.usage,{knownTotal:null,recorded:0,modelCalls:1})
  assert.equal(details.history.nodes.find(n=>n.phase==='tool').association,'unconfirmed')
  assert.equal(details.multiple.nodes.find(n=>n.name==='image.generate').parentId,fixture.multiple.tool)
  assert.deepEqual(details.multiple.nodes.find(n=>n.phase==='result'&&n.resources).resources.map(r=>r.slot),[0,2])
  assert.deepEqual(details.control.nodes.filter(n=>n.phase==='job').map(n=>n.name),['claimed','pause','paused','resume','requeued','cancel','cancelled'])
  assert.equal(details.direct.execution.billing,'unreconciled')
  for(let index=0;index<51;index++)await pool.query('INSERT INTO tasks VALUES ($1,$2,0,$3,$3,$4,$4)',[randomUUID(),owner.project.id,'2026-11-23T03:01:00.222222Z',{}])
  const first=await get('?limit=50'),next=await get('?limit=50&cursor='+first.nextCursor)
  assert.equal(first.rows.length,50)
  assert.equal(new Set([...first.rows,...next.rows].map(r=>r.runId??r.taskId)).size,62)
  assert.deepEqual((await get('?status=outcome_unknown')).rows.map(r=>r.runId),[fixture.unknown.run])
  assert.equal((await get('?id='+fixture.plan.task)).rows[0].runId,null)
  assert.equal((await get('?from=2026-11-24')).rows.length,0)
  assert.equal((await request(path+'?limit=51',owner.cookie)).status,422)
  await pool.query(`INSERT INTO agent_invocations
    SELECT gen_random_uuid()::text,$1,$2,$3,'tool','succeeded',now(),now(),NULL,NULL,NULL,$4
    FROM generate_series(1,205)`,[owner.project.id,fixture.direct.task,fixture.direct.run,
    {name:'canvas_object.create_text',output:{kind:'canvas_object',id:foreign.success.object,documentId:foreign.success.canvas},error:sentinel}])
  const bounded=await get('/runs/'+fixture.direct.run)
  assert.equal(bounded.truncated,true)
  assert.equal(bounded.nodes.filter(n=>n.phase==='tool').length,199)
  assert.ok(bounded.nodes.filter(n=>n.resources?.length).every(n=>n.resources[0].href===null))
  assert.ok(!JSON.stringify(bounded).includes(foreign.success.object))
  const forgedId='SENSITIVE_FIXTURE'
  assert.equal((await request(path+'/runs/'+forgedId,owner.cookie)).status,404)
  assert.ok(requestLogs.some(line=>line.includes('/api/v1/projects/:projectId/agent-traces')))
  assert.ok(requestLogs.every(line=>!line.includes(forgedId)&&!line.includes('private.example')))
  // SET LOCAL must leave no timeout behind when the router returns its sole client.
  assert.equal((await pool.query('SHOW statement_timeout')).rows[0].statement_timeout,'0')
  assert.equal(pool.waitingCount,0)
})
