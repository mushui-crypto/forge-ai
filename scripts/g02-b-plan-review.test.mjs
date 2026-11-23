import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createPostgresPool, migratePostgres, createPostgresRepositories, withTransaction } from '../server/src/persistence/postgres.ts'
import { createForgeServer } from '../server/src/index.ts'
import { ServerModeService } from '../server/src/modules/server-mode/service.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { reviewSteps,seedBrief,seedWorkflow } from './g02-b-plan-review-fixture.mjs'

test('G02-B revision CAS, validation, authority and fixed parameters through HTTP and Runner',{skip:!process.env.DATABASE_URL_TEST},async t=>{
  const origin='http://127.0.0.1:4173'
  const config={environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
  const pool=createPostgresPool(process.env.DATABASE_URL_TEST)
  await migratePostgres(pool)
  let planningCalls=0
  const server=createForgeServer(config,pool,undefined,{structuredStreaming:async()=>{
    planningCalls++
    return{result:{goal:'Original stub plan',steps:['project_context.get','canvas.list'].map(tool=>({
      tool,title:tool,input:'{}',dependsOn:[],expectedOutput:'Context',completionCriteria:'Read'}))},
      usage:{modelId:'fixture'},requestId:'fixture-plan'}
  }})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await pool.end()})
  const base=`http://127.0.0.1:${server.address().port}`
  const register=async()=>{
    const response=await fetch(base+'/api/v1/auth/register',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({email:`review-${randomUUID()}@forge.example`,password:'Forge-Review-Fixture-Password-42!',displayName:'Review fixture'})})
    assert.equal(response.status,201)
    const {user,csrfToken}= (await response.json()).data
    const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
    const request=async(path,body,key=randomUUID())=>{
      const response=await fetch(base+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json','x-csrf-token':csrfToken,'idempotency-key':key},body:body?JSON.stringify(body):undefined})
      return {status:response.status,...await response.json()}
    }
    const project=(await request('/api/v1/projects')).data.projects[0]
    return {request,project,user}
  }
  const actor=await register(),foreign=await register(),{request,project,user}=actor
  const brief=await seedBrief(pool,project.id,user.id),otherBrief=await seedBrief(pool,foreign.project.id,foreign.user.id)
  const root=`/api/v1/projects/${project.id}/tasks`
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'editor','active')",[randomUUID(),project.id,foreign.user.id])
  const created=await request(root,{intent:'Read the original production brief',createdByUserId:foreign.user.id})
  assert.equal(created.status,201)
  assert.equal(created.data.task.createdByUserId,user.id)
  const task=created.data.task.id,path=`${root}/${task}`
  assert.equal((await request(path+'/plan',{runtimeMode:'tokenbox'})).status,201)
  assert.equal(planningCalls,1)
  const original=(await request(path)).data
  const workflow=await seedWorkflow(pool,project.id)
  assert.equal(original.task.createdByUserId,user.id)
  await assert.rejects(pool.query("UPDATE tasks SET payload=jsonb_set(payload,'{createdByUserId}',to_jsonb($2::text)) WHERE id=$1",[task,foreign.user.id]),error=>error.code==='23514')
  await assert.rejects(pool.query("UPDATE tasks SET payload=payload-'createdByUserId' WHERE id=$1",[task]),error=>error.code==='23514')
  const baseRevision=original.plan.revision, steps=reviewSteps(brief)
  steps.push({...steps[0],tool:'production_plan.get',input:{planId:brief,revision:1},dependsOn:[1]})
  steps.push({...steps[0],tool:'production_workflow.list',input:{mode:'revision',definitionId:workflow,revision:1},dependsOn:[2]})
  const edit={expectedRevision:baseRevision,goal:'Compare the two confirmed briefs',steps}
  for(const invalidSteps of [
    [{...steps[0],tool:'canvas_object.create_text'},steps[1]],
    [{...steps[0],input:{planId:brief,revision:0}},steps[1]],
    [{...steps[0],dependsOn:[1]},steps[1]],
    reviewSteps(otherBrief),
    [steps[0],{...steps[3],dependsOn:[0],input:{mode:'catalog',archived:false,after:null}}],
  ]){
    const failed=await request(path+'/revise',{...edit,steps:invalidSteps})
    assert.equal(failed.status,422,JSON.stringify(failed))
    assert.match(failed.error.message,/步骤 [12]/)
  }
  const editKey=randomUUID()
  assert.equal((await foreign.request(path+'/revise',{...edit,createdByUserId:user.id,actorId:user.id},editKey)).status,403)
  assert.equal((await foreign.request(path)).status,200)
  const edits=await Promise.all([request(path+'/revise',edit),request(path+'/revise',edit)])
  assert.deepEqual(edits.map(result=>result.status).sort(),[200,409])
  const revision=baseRevision+1
  assert.equal((await foreign.request(path+'/validate',{expectedRevision:revision})).status,403)
  for(const expectedRevision of [baseRevision,revision]){
    assert.equal((await foreign.request(path+'/confirm',{expectedRevision,createdByUserId:user.id,actorId:user.id})).status,403)
  }
  assert.equal((await request(path+'/confirm',{expectedRevision:baseRevision})).status,409)
  assert.equal((await request(path+'/confirm',{expectedRevision:revision})).error.code,'PLAN_REVIEW_REQUIRED')
  const reloaded=(await request(path)).data
  assert.equal(reloaded.task.intent,original.task.intent)
  assert.equal(reloaded.planDetail.goal,edit.goal)
  assert.deepEqual(reloaded.planDetail.steps.map(step=>step.input),steps.map(step=>step.input))
  const history=await pool.query('SELECT payload FROM agent_plan_details WHERE project_id=$1 AND task_id=$2 ORDER BY plan_revision',[project.id,task])
  assert.equal(history.rowCount,2)
  assert.deepEqual(history.rows[0].payload,original.planDetail)
  assert.equal(history.rows[1].payload.review.parentRevision,baseRevision)
  await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[project.id,user.id])
  assert.equal((await request(path+'/validate',{expectedRevision:revision})).status,404)
  await pool.query("UPDATE project_memberships SET role='owner' WHERE project_id=$1 AND user_id=$2",[project.id,user.id])
  assert.equal((await request(path+'/validate',{expectedRevision:revision})).status,200)
  const validated=(await request(path)).data
  assert.deepEqual(validated.reviewValidation,{current:true})
  await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[project.id,user.id])
  const revoked=await request(path)
  assert.equal(revoked.status,200)
  assert.equal(revoked.data.reviewValidation,undefined)
  assert.equal(revoked.data.planDetail,null)
  assert.equal((await request(path+'/confirm',{expectedRevision:revision})).status,404)
  await pool.query("UPDATE project_memberships SET role='owner' WHERE project_id=$1 AND user_id=$2",[project.id,user.id])
  assert.equal((await foreign.request(path+'/confirm',{expectedRevision:revision})).status,403)
  await pool.query('DELETE FROM production_brief_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=1',[project.id,brief])
  const invalidated=(await request(path)).data
  assert.equal(invalidated.reviewValidation.current,false)
  assert.match(invalidated.reviewValidation.message,/步骤 1/)
  assert.equal(invalidated.planDetail.review.validatedAt,validated.planDetail.review.validatedAt)
  const confirmKey=randomUUID(),confirmation={expectedRevision:revision}
  assert.equal((await request(path+'/confirm',confirmation,confirmKey)).status,422)
  await pool.query('INSERT INTO production_brief_revisions(project_id,plan_id,revision,snapshot) VALUES ($1,$2,1,$3)',[
    project.id,brief,{brief:{intentText:'Fixture brief revision 1',fields:{},materialIds:[]}}])
  const confirmed=await Promise.all([request(path+'/confirm',confirmation,confirmKey),request(path+'/confirm',confirmation,confirmKey)])
  assert.deepEqual(confirmed.map(result=>result.status),[202,202])
  const runId=confirmed[0].data.run.id
  assert.equal(confirmed[1].data.run.id,runId)
  assert.equal((await foreign.request(path+'/confirm',confirmation,confirmKey)).status,403)
  assert.equal((await request(path+'/confirm',confirmation)).status,409)
  assert.equal((await request(path+'/revise',{...edit,expectedRevision:revision+1})).status,409)
  const snapshot=(await pool.query('SELECT payload FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2',[project.id,runId])).rows[0].payload.planDetail
  assert.equal(snapshot.planRevision,revision)
  assert.equal(snapshot.goal,edit.goal)
  assert.equal(confirmed[0].data.run.planSnapshot.confirmation.planRevision,revision)
  assert.equal((await pool.query('SELECT 1 FROM server_agent_jobs WHERE project_id=$1 AND task_id=$2',[project.id,task])).rowCount,1)
  let providerCalls=0
  const forbidden=async()=>{providerCalls++;throw new Error('Provider must never be called')}
  // Exercise the production-shaped mode with a provider that fails if any model is called.
  const api=new ServerAgentRunner(pool,new IdentityService(pool,config),{provider:{structuredStreaming:forbidden,image:forbidden}})
  assert.equal(await api.runOnce(project.id),true)
  assert.equal(providerCalls,0)
  assert.equal(planningCalls,1)
  const executed=(await request(path)).data
  assert.equal(executed.runs[0].status,'succeeded')
  const calls=(await request(path+'/invocations')).data.invocations.filter(call=>call.taskRunId===runId)
  assert.equal(calls.length,4)
  assert.deepEqual(calls.map(call=>call.input.parameters),steps.map(step=>step.input))
  assert.ok(calls.every(call=>call.input.planRevision===revision))
  assert.equal(calls[1].output.intentText,'Fixture brief revision 2')
  assert.equal(calls[2].output.title,'Fixture production plan')
  assert.equal(calls[3].output.item.id,workflow)
  const untouched=await request(root,{intent:'Unrevised task'})
  const historical=await withTransaction(pool,({client})=>new ServerModeService(createPostgresRepositories(pool,{client})).createAgentTask(project.id,{intent:'Historical fixture'}))
  assert.equal(historical.task.createdByUserId,undefined)
  for (const [entry,isHistorical] of [[untouched.data.task,false],[historical.task,true]]) {
    const target=root+'/'+entry.id
    const planned=await request(target+'/plan',{runtimeMode:'mock'})
    assert.equal(planned.status,201)
    const expectedRevision=planned.data.plan.revision
    if(isHistorical){
      assert.equal((await request(target+'/revise',{...edit,expectedRevision})).status,403)
      assert.equal((await request(target+'/validate',{expectedRevision})).status,403)
    }
    assert.equal((await foreign.request(target+'/confirm',{expectedRevision})).status,202)
  }

})
