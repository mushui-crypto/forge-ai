import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {AuthorizationService} from '../server/src/modules/authorization/service.ts'
import {ServerToolRegistry} from '../server/src/modules/agent-runtime/tool-registry.ts'
import {StorageService} from '../server/src/modules/storage/service.ts'
import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
const update = {description:null,visualStyle:null,constraints:null}
const env = {FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://fixture.invalid',TOKENBOX_LLM_API_KEY:'fixture-key',TOKENBOX_LLM_MODEL_ID:'fixture-model'}
const deltaFrame = delta => 'data: '+JSON.stringify({choices:[{delta}]})+'\r\n\r\n'
const frame = content => deltaFrame({content})
const done = 'data: [DONE]\r\n\r\n'
test('multi-image checkpoints retain committed provider facts across control and lease recovery',async t=>{
  const f=await executionFixture({localStorage:true})
  t.after(()=>f.close())
  const {owner}=f.actors
  const {pool,root,projectId,call}=f
  const identity=new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800})
  const canvas=(await call(owner,root+'/canvases','POST',{})).data
  const flag=process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
  process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='true'
  t.after(()=>{if(flag===undefined)delete process.env.FORGE_DIRECTOR_SEPARATE_CONTENT;else process.env.FORGE_DIRECTOR_SEPARATE_CONTENT=flag})
  const imageSteps=[
    {title:'读取项目',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'上下文',completionCriteria:'已读取'},
    {title:'生成盾牌图',tool:'canvas_object.generate_image',input:JSON.stringify({documentId:canvas.id,name:'盾牌图',prompt:'银边盾牌',aspectRatio:'16:9'}),dependsOn:[0],expectedOutput:'图片',completionCriteria:'已保存'},
  ]
  const sharp=(await import('sharp')).default
  const png=await sharp({create:{width:32,height:32,channels:3,background:'#555'}}).png().toBuffer()
  const objects=new Map()
  const storage=new StorageService({
    readObject:async key=>objects.get(key),
    putObject:async(key,bytes)=>{objects.set(key,Buffer.from(bytes))},
    inspect:async key=>{
      const bytes=objects.get(key)
      return {header:bytes,sizeBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
    },
  },pool)
 for(const scenario of ['positive','cancel','expire','unavailable','pause'])await t.test(scenario,async()=>{
  const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,generationType:'image',imageCount:4,prompt:'生成四张候选图'})
  assert.equal(submitted.status,202)
  const {runId,conversationId}=submitted.data
  let calls=0,firstCandidate
  const events=[]
  const provider=new TokenBoxAdapter({...env,FORGE_AI_MAX_CONCURRENT:'1',TOKENBOX_IMAGE_API_KEY:'fixture-image',TOKENBOX_IMAGE_MODEL_ID:'fixture-image'},async(url,{body})=>{
   if(url.endsWith('/images/generations')){
    calls++;events.push({call:calls})
    if(scenario==='unavailable'&&calls===2)return new Response(null,{status:503})
    const usage={prompt_tokens:calls,completion_tokens:2,total_tokens:calls+2}
    events.push({result:calls,usage})
    return Response.json({data:[{b64_json:png.toString('base64')}],usage},{headers:{'x-request-id':'image-'+calls}})
   }
   const summary=JSON.parse(body).response_format.json_schema.schema.required.includes('candidates')
   return new Response(frame(JSON.stringify(summary?{image:0,text:0,candidates:4,next:'compare'}:{answerMode:'execute',brief:'生成候选',contextUpdate:update,steps:imageSteps,intent:'image_generation',artifact:null}))+done)
  })
  class Interleave extends ServerToolRegistry{
   async markGeneratedCommitted(project,id){
    await super.markGeneratedCommitted(project,id)
    if(calls===1){
     firstCandidate=(await pool.query("SELECT payload->'output'->'candidates'->0 candidate FROM agent_invocations WHERE task_run_id=$1 AND payload->>'name'='canvas_object.generate_image'",[runId])).rows[0].candidate
     if(['pause','cancel'].includes(scenario))assert.equal((await call(owner,root+'/runs/'+runId+'/control','POST',{action:scenario})).status,202)
     if(scenario==='expire')await pool.query("UPDATE server_agent_jobs SET lease_expires_at=now()-interval '1 second' WHERE task_run_id=$1",[runId])
    }
   }
  }
  const runner=new ServerAgentRunner(pool,identity,{provider,tools:new Interleave(new AuthorizationService(),storage),environment:'test'})
  let claimed
  const claim=runner.queue.claim.bind(runner.queue)
  runner.queue.claim=async(...args)=>{claimed=await claim(...args);return claimed}
  await runner.runOnce(projectId)
  if(scenario==='expire'){
   assert.equal(await runner.queue.heartbeat(claimed.id,claimed.lease_owner,claimed.fencing_token),false)
   assert.equal(await runner.queue.finishExecution(claimed,claimed.lease_owner,'completed'),false)
  }
  const snapshots=async()=>(await pool.query('SELECT kind,status,payload FROM agent_invocations WHERE task_run_id=$1 ORDER BY started_at,id',[runId])).rows
  const before=await snapshots()
  const imageBefore=before.find(row=>row.payload.name==='image.generate')
  if(scenario!=='positive'){
   assert.deepEqual(imageBefore.payload.output.requestIds,['image-1'])
   assert.deepEqual(imageBefore.payload.output.usageByRequest,[{inputTokens:1,outputTokens:2,totalTokens:3}])
  }
  if(scenario==='pause'){
   assert.equal((await call(owner,root+'/runs/'+runId+'/control','POST',{action:'resume'})).status,202)
   await runner.runOnce(projectId)
  }else if(scenario==='expire'){
   await runner.queue.recoverExpired(projectId)
   assert.equal(await runner.runOnce(projectId),false)
  }
  const rows=await snapshots(),tool=rows.find(r=>r.payload.name==='canvas_object.generate_image')
  assert.deepEqual(tool.payload.output.candidates[0],firstCandidate)
  assert.equal(new Set(tool.payload.output.candidates.map(item=>item.materialId)).size,tool.payload.output.candidates.length)
  assert.ok(objects.size)
  assert.equal((await pool.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,firstCandidate.materialId])).rowCount,1)
  const job=(await pool.query('SELECT * FROM server_agent_jobs WHERE task_run_id=$1',[runId])).rows[0]
  assert.equal(job.state,scenario==='positive'||scenario==='pause'?'completed':scenario==='cancel'?'cancelled':'outcome_unknown')
  assert.equal(calls,scenario==='positive'||scenario==='pause'?4:scenario==='unavailable'?2:1)
  assert.equal(await runner.runOnce(projectId),false)
  const reopened=(await call(owner,root+'/conversations/'+conversationId)).data
  assert.ok(reopened.runs.length)
  assert.equal(rows.filter(row=>row.payload.name==='image.generate').length,scenario==='pause'?2:1)
  console.log(JSON.stringify({scenario,events,jobState:job.state,candidates:tool.payload.output.candidates,images:rows.filter(row=>row.payload.name==='image.generate').map(row=>({id:row.payload.id,status:row.status,usage:row.payload.usage,output:row.payload.output}))}))
 })
})
