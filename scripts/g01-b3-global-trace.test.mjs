import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { seedTrace, sentinel } from './g01-b2-trace-fixture.mjs'

const origin = 'http://127.0.0.1:4173'
const config = {environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}

test('Global Agent Trace reauthorizes detail, isolates project access and fails closed on audit failure', {skip:!process.env.DATABASE_URL_TEST}, async t=>{
  const pool = createPostgresPool(process.env.DATABASE_URL_TEST)
  await migratePostgres(pool)
  const server = createForgeServer(config,pool)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const initial = {FORGE_SITE_ADMIN_USER_IDS:process.env.FORGE_SITE_ADMIN_USER_IDS,FORGE_AGENT_TRACE_ENABLED:process.env.FORGE_AGENT_TRACE_ENABLED}
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve))
    await pool.end()
    for(const [key,value] of Object.entries(initial))if(value===undefined)delete process.env[key];else process.env[key]=value
  })
  const base = 'http://127.0.0.1:'+server.address().port+'/api/v1'
  async function request(path, cookie='', body, requestId=randomUUID()){
    return fetch(base+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json','x-request-id':requestId},body:body?JSON.stringify(body):undefined})
  }
  async function register(){
    const response = await request('/auth/register','',{email:randomUUID()+'@fixture.invalid',password:'Isolated-Global-Trace-42!',displayName:'Trace Fixture'})
    assert.equal(response.status,201)
    const {user} = (await response.json()).data
    const cookie = response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
    const {projects} = (await (await request('/projects',cookie)).json()).data
    return {user,cookie,project:projects[0]}
  }
  const site = await register(), owner = await register(), admin = await register(), ordinary = await register()
  await pool.query("UPDATE project_memberships SET role='admin' WHERE project_id=$1 AND user_id=$2",[admin.project.id,admin.user.id])
  await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[ordinary.project.id,ordinary.user.id])
  const first = await seedTrace(pool,owner.project,owner.user)
  const second = await seedTrace(pool,admin.project,admin.user)
  process.env.FORGE_SITE_ADMIN_USER_IDS = site.user.id
  const path = '/auth/site-admin/agent-traces'
  const target = `${path}/${owner.project.id}/runs/${first.replyFailed.run}`
  const audit = async id=>(await pool.query('SELECT actor_id,project_id,action,resource_id,result FROM security_audit_events WHERE request_id=$1',[id])).rows
  const get = async (url, cookie, status, actorId, result)=>{
    const id = randomUUID()
    const response = await request(url,cookie,undefined,id)
    const raw = await response.text()
    assert.equal(response.status,status,raw)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.ok(!/SENSITIVE_FIXTURE|fixture\.invalid|signature=|Authorization|storage_key/.test(raw))
    assert.ok(!raw.includes(sentinel))
    if(result){
      const events = await audit(id)
      assert.equal(events.length,1)
      assert.equal(events[0].actor_id,actorId)
      assert.equal(events[0].result,result)
    }
    return JSON.parse(raw).data
  }
  const badScopeId = randomUUID()
  const badScope = await request(path+'?project=sk-fixture-secret',ordinary.cookie,undefined,badScopeId)
  assert.equal(badScope.status,403)
  assert.deepEqual(await audit(badScopeId),[{actor_id:ordinary.user.id,project_id:null,action:'site.agent-trace.list',resource_id:null,result:'denied'}])
  process.env.FORGE_AGENT_TRACE_ENABLED = 'false'
  await get(path,site.cookie,404,site.user.id,'denied')
  delete process.env.FORGE_AGENT_TRACE_ENABLED
  await get(path,'',401,null,'denied')
  for(const actor of [owner,admin,ordinary]){
    await get(path,actor.cookie,403,actor.user.id,'denied')
    await get(target,actor.cookie,403,actor.user.id,'denied')
  }
  const all = await get(path,site.cookie,200,site.user.id,'allowed')
  for (const actor of [owner,admin]) assert.ok(all.rows.some(row=>row.projectId===actor.project.id))
  assert.ok(all.rows.find(row=>row.runId===second.direct.run&&row.actorId===admin.user.id))
  assert.equal(all.rows.find(row=>row.taskId===first.plan.task).actorId,null)
  const projectPath = path+'?project='+owner.project.id
  const filtered = await get(projectPath+'&status=outcome_unknown',site.cookie,200,site.user.id,'allowed')
  assert.deepEqual(filtered.rows.map(row=>row.runId),[first.unknown.run])
  const page1 = await get(path+'?limit=2',site.cookie,200,site.user.id,'allowed')
  const page2 = await get(path+'?limit=2&cursor='+page1.nextCursor,site.cookie,200,site.user.id,'allowed')
  assert.equal(new Set([...page1.rows,...page2.rows].map(row=>row.runId??row.taskId)).size,4)
  const detail = await get(target,site.cookie,200,site.user.id,'allowed')
  assert.equal(detail.execution.runId,first.replyFailed.run)
  assert.equal(detail.conversationId,null)
  const id = randomUUID()
  assert.equal((await request(target,site.cookie,undefined,id)).status,200)
  assert.deepEqual(await audit(id),[{actor_id:site.user.id,project_id:owner.project.id,action:'site.agent-trace.detail',resource_id:first.replyFailed.run,result:'allowed'}])
  assert.ok(detail.nodes.every(node=>!node.resources))
  await get(`${path}/${admin.project.id}/runs/${first.replyFailed.run}`,site.cookie,404,site.user.id,'allowed')
  const planning = await get(`${path}/${owner.project.id}/tasks/${first.plan.task}`,site.cookie,200,site.user.id,'allowed')
  assert.equal(planning.execution.planStatus,'awaiting_confirmation')
  await get(path+'?project='+owner.project.id+'&project='+admin.project.id,site.cookie,422,site.user.id,'denied')
  const scoped = `/projects/${owner.project.id}/agent-traces/runs/${first.replyFailed.run}`
  assert.ok((await get(scoped,owner.cookie,200)).nodes.some(node=>node.resources?.some(resource=>resource.href)))
  await get(scoped,site.cookie,404)
  delete process.env.FORGE_SITE_ADMIN_USER_IDS
  await get(target,site.cookie,403,site.user.id,'denied')
  process.env.FORGE_SITE_ADMIN_USER_IDS = site.user.id

  // Inject an audit failure by request ID inside the disposable database.
  const failId = randomUUID()
  await pool.query(`CREATE FUNCTION reject_trace_fixture_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.request_id = '${failId}' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER reject_trace_fixture_audit BEFORE INSERT ON security_audit_events
    FOR EACH ROW EXECUTE FUNCTION reject_trace_fixture_audit();`)
  t.after(async()=>{
    const cleanup = createPostgresPool(process.env.DATABASE_URL_TEST)
    try { await cleanup.query('DROP TRIGGER reject_trace_fixture_audit ON security_audit_events; DROP FUNCTION reject_trace_fixture_audit()') }
    finally { await cleanup.end() }
  })
  for(const url of [path,target]){
    const response = await request(url,site.cookie,undefined,failId)
    assert.equal(response.status,503)
    const body = await response.text()
    assert.ok(!body.includes(owner.project.id) && !body.includes(first.replyFailed.run))
  }
  assert.deepEqual(await audit(failId),[])
})
