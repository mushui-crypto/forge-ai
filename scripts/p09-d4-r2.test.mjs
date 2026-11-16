import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { ConversationRepository } from '../server/src/modules/agent-runtime/conversation-repository.ts'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'

try { process.loadEnvFile('.env.postgres') } catch {}
const url=process.env.DATABASE_URL_TEST
const origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,
  sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}

test('D4-R2 HTTP, PostgreSQL, real worker and Invocation persistence', {skip:!url}, async t=>{
  const pool=createPostgresPool(url)
  t.after(()=>pool.end())
  await migratePostgres(pool)
  await migratePostgres(pool)
  const server=createForgeServer(config,pool)
  await new Promise(resolve=>server.listen(0,config.host,resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://${config.host}:${server.address().port}/api/v1`
  async function request(path,actor,body,key=randomUUID()) {
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',
      headers:{origin,'content-type':'application/json','idempotency-key':key,...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrf}:{})},
      body:body===undefined?undefined:JSON.stringify(body)})
    return {status:response.status,response,...await response.json()}
  }
  async function register(){
    const email=`d4r2-${randomUUID()}@forge.example`
    const result=await request('/auth/register',null,{email,displayName:'Director Test',password:'Director-Test-Password-42!'})
    assert.equal(result.status,201)
    return {email,id:result.data.user.id,csrf:result.data.csrfToken,cookie:result.response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')}
  }
  const owner=await register(),viewer=await register()
  const defaultProject=(await request('/projects/default',owner,{})).data.projects[0]
  const route=`/projects/${defaultProject.id}`
  const other=(await request('/projects',owner,{name:'Other Project'})).data.project
  const otherRoute=`/projects/${other.id}`
  const invite=(await request(route+'/members/invitations',owner,{email:viewer.email,role:'viewer'})).data
  assert.equal((await request('/invitations/accept',viewer,{token:invite.token})).status,200)
  assert.equal((await request(route+'/conversations',viewer,{prompt:'Write a note'})).status,404)
  assert.equal((await request(otherRoute+'/conversations',viewer)).status,404)

  // Isolated project-scoped fault injection verifies atomic rollback without changing other test jobs.
  const faultId=randomUUID().replaceAll('-','')
  const faultName=`d4_queue_fault_${faultId}`
  const faultKey=randomUUID()
  await pool.query(`CREATE FUNCTION ${faultName}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.project_id='${other.id}' THEN RAISE EXCEPTION 'D4 isolated queue fault'; END IF; RETURN NEW; END $$`)
  await pool.query(`CREATE TRIGGER ${faultName} BEFORE INSERT ON server_agent_jobs FOR EACH ROW EXECUTE FUNCTION ${faultName}()`)
  try{
    assert.equal((await request(otherRoute+'/conversations',owner,{prompt:'Persist after retry'},faultKey)).status,503)
    assert.equal((await request(otherRoute+'/conversations',owner)).data.conversations.length,0)
    assert.equal((await request(otherRoute+'/tasks',owner)).data.tasks.length,0)
  }finally{
    await pool.query(`DROP TRIGGER ${faultName} ON server_agent_jobs`)
    await pool.query(`DROP FUNCTION ${faultName}()`)
  }
  const faultRetry=await request(otherRoute+'/conversations',owner,{prompt:'Persist after retry'},faultKey)
  assert.equal(faultRetry.status,202)
  assert.equal((await request(otherRoute+'/runs/'+faultRetry.data.runId+'/control',owner,{action:'cancel'})).status,202)

  const key=randomUUID(),prompt='Create a Canvas note. Ask me for the exact title first.'
  const responses=await Promise.all(Array.from({length:4},()=>request(route+'/conversations',owner,{prompt},key)))
  const first=responses[0].data
  for(const result of responses){assert.equal(result.status,202);assert.deepEqual(result.data,first)}
  assert.equal((await request(route+'/conversations',owner,{prompt:'Different prompt'},key)).status,409)
  const thread=route+'/conversations/'+first.conversationId
  assert.equal((await request(otherRoute+'/conversations/'+first.conversationId,owner)).status,404)
  assert.equal((await request(thread+'/messages',owner,{prompt:'Too early'})).status,409)
  const repo=new ConversationRepository(pool)
  await repo.messages(defaultProject.id,first.conversationId)
  await repo.runs(defaultProject.id,first.conversationId)
  await repo.modelUsage(defaultProject.id,first.conversationId)
  const viewerRead=await request(thread,viewer)
  assert.equal(viewerRead.status,200,JSON.stringify(viewerRead.error))
  assert.equal(viewerRead.data.runs[0].jobState,'queued')

  const calls=[]
  const step=(title,tool,input,dependsOn)=>({title,tool,input:JSON.stringify(input),dependsOn,expectedOutput:'Result',completionCriteria:'Done'})
  const responsesFromProvider=[
    {result:{mode:'clarify',message:'Which title?',steps:[]},usage:{prompt_tokens:10,completion_tokens:4,total_tokens:14}},
    {result:{mode:'execute',message:'I will add the note.',steps:[
      step('Read context','project_context.get',{},[]),
      step('Add note','canvas_object.create_text',{documentId:first.canvasId,text:'Moon Forge',x:30,y:30,width:220,height:100},[0]),
    ]},usage:{prompt_tokens:20,completion_tokens:6,total_tokens:26}},
    {result:{message:'Added Moon Forge.'},usage:null},
    {result:{mode:'execute',message:'Unsafe write',steps:[
      step('Read context','project_context.get',{},[]),
      step('Wrong Canvas','canvas_object.create_text',{documentId:'foreign',text:'unsafe',x:0,y:0,width:20,height:20},[0]),
    ]},usage:{prompt_tokens:9,completion_tokens:2,total_tokens:11}},
  ]
  const provider=new TokenBoxAdapter({FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://provider.invalid',TOKENBOX_LLM_API_KEY:'fixture-key',TOKENBOX_LLM_MODEL_ID:'fixture-model'},async (_url,init)=>{
    calls.push(JSON.parse(init.body))
    const next=responsesFromProvider.shift()
    assert.ok(next,'unexpected extra Provider call')
    return new Response(`data: ${JSON.stringify({id:randomUUID(),choices:[{delta:{content:JSON.stringify(next.result)}}],usage:next.usage})}\n\ndata: [DONE]\n\n`)
  })
  const worker=new ServerAgentRunner(pool,new IdentityService(pool,config),{provider})
  assert.equal(await worker.drain(10,defaultProject.id),1)
  let detail=(await request(thread,owner)).data
  assert.equal(detail.messages.at(-1).kind,'clarification')
  assert.equal(detail.invocations[0].usage.totalTokens,14)
  const second=await request(thread+'/messages',owner,{prompt:'Use Moon Forge'})
  assert.equal(second.status,202)
  assert.equal(second.data.conversationId,first.conversationId)
  assert.notEqual(second.data.runId,first.runId)
  assert.equal(await worker.drain(10,defaultProject.id),1)
  detail=(await request(thread,owner)).data
  assert.equal(detail.runs.length,2)
  assert.ok(detail.runs.every(run=>run.jobState==='completed'))
  assert.equal(detail.messages.at(-1).content,'Added Moon Forge.')
  assert.equal(detail.invocations.length,3)
  assert.equal(detail.invocations[2].usage.totalTokens,null)
  assert.match(JSON.stringify(calls[1]),/Which title/)
  assert.equal((await request(route+'/canvases/'+first.canvasId,owner)).data.objects[0].content.text,'Moon Forge')
  assert.equal((await request(route+'/conversations',owner,{prompt},key)).data.runId,first.runId)
  assert.equal(await worker.drain(10,defaultProject.id),0)
  assert.equal(calls.length,3)

  const rejected=await request(thread+'/messages',owner,{prompt:'Unsafe proposal'})
  assert.equal(rejected.status,202)
  await worker.drain(10,defaultProject.id)
  detail=(await request(thread,owner)).data
  assert.equal(detail.runs.at(-1).jobState,'failed')
  assert.equal(detail.invocations.at(-1).usage.totalTokens,11)
  const cancelled=await request(thread+'/messages',owner,{prompt:'Cancel queued turn'})
  assert.equal((await request(route+'/runs/'+cancelled.data.runId+'/control',owner,{action:'cancel'})).status,202)
  assert.equal(await worker.drain(10,defaultProject.id),0)
  assert.equal((await request(thread,owner)).data.runs.at(-1).jobState,'cancelled')
  assert.deepEqual((await request(otherRoute+'/conversations',owner)).data.conversations.map(row=>row.id),[faultRetry.data.conversationId])

  // Simulate a lease lost after the Provider result committed and before publishing the assistant message.
  const recovery=await request(thread+'/messages',owner,{prompt:'Recover published result'})
  assert.equal(recovery.status,202)
  const crashed=await worker.queue.claim('expired-director-worker',defaultProject.id)
  assert.ok(crashed)
  const committed={id:randomUUID(),projectId:defaultProject.id,taskId:recovery.data.taskId,taskRunId:recovery.data.runId,
    kind:'model',name:'director.plan',status:'succeeded',startedAt:new Date().toISOString(),completedAt:new Date().toISOString(),
    provider:'tokenbox',model:'fixture-model',usage:{inputTokens:3,outputTokens:2,totalTokens:5},
    output:{mode:'reply',message:'Recovered reply',steps:[]}}
  await pool.query(`INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,completed_at,provider,model,usage,payload)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [committed.id,committed.projectId,committed.taskId,committed.taskRunId,committed.kind,committed.status,committed.startedAt,
      committed.completedAt,committed.provider,committed.model,committed.usage,committed])
  await pool.query("UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1",[crashed.id])
  assert.equal(await worker.drain(10,defaultProject.id),1)
  detail=(await request(thread,owner)).data
  assert.equal(detail.messages.filter(message=>message.content==='Recovered reply').length,1)
  assert.equal(detail.invocations.filter(call=>call.runId===recovery.data.runId).length,1)
  assert.equal(calls.length,4)

  const interruption=await request(thread+'/messages',owner,{prompt:'Uncertain remote execution'})
  const interrupted=await worker.queue.claim('expired-director-worker',defaultProject.id)
  const pending={...committed,id:randomUUID(),taskId:interruption.data.taskId,taskRunId:interruption.data.runId,status:'pending',completedAt:null,output:null}
  await pool.query(`INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,provider,payload)
    VALUES ($1,$2,$3,$4,'model','pending',now(),'tokenbox',$5)`,[pending.id,pending.projectId,pending.taskId,pending.taskRunId,pending])
  await pool.query("UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1",[interrupted.id])
  assert.equal(await worker.drain(10,defaultProject.id),0)
  detail=(await request(thread,owner)).data
  assert.equal(detail.runs.at(-1).jobState,'outcome_unknown')
  assert.equal(detail.invocations.at(-1).status,'outcome_unknown')
  assert.equal(calls.length,4)
})
