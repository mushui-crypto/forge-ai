import assert from 'node:assert/strict'
import { openAcceptanceLedger } from './lib/ani01e-ledger.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { S3Client, CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { executionFixture } from './lib/p09-c02-03-fixture.mjs'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { readTrace } from '../server/src/modules/agent-runtime/trace-read.ts'

const {rows:history,append:record}=await openAcceptanceLedger()
const reserved=history.filter(row=>row.event==='reserved')
assert.ok(reserved.length<=13&&reserved.every(row=>row.purpose==='director.plan'),'Execution already attempted or budget invalid.')
const pending=new Set(reserved.map(row=>row.sample))
for(const row of history)if(row.event==='result')pending.delete(row.sample)
assert.equal(pending.size,0,'Read-only validation still has unsettled calls.')
const provesImage=sample=>history.some(row=>row.event==='result'&&row.sample===sample&&row.actual==='image')
assert.ok(provesImage('image-generation')||provesImage('mixed'),'Read-only image routing must pass first.')
const endpoint='http://127.0.0.1:9000'
const bucket=`ani01e-${randomUUID()}`
const accessKeyId='forge-local-s3',secretAccessKey='forge-local-only-secret'
const storage=new S3Client({endpoint,region:'us-east-1',forcePathStyle:true,credentials:{accessKeyId,secretAccessKey}})
let fixture,bucketReady=false,calls=reserved.length
try{
 await storage.send(new CreateBucketCommand({Bucket:bucket}));bucketReady=true
 fixture=await executionFixture({localStorage:true,storageBucket:bucket})
 Object.assign(process.env,{FORGE_S3_ENDPOINT:endpoint,FORGE_S3_BUCKET:bucket,FORGE_S3_ACCESS_KEY_ID:accessKeyId,FORGE_S3_SECRET_ACCESS_KEY:secretAccessKey,FORGE_S3_FORCE_PATH_STYLE:'true'})
 const {pool,call,root,projectId,actors:{owner},repos}=fixture
 const context=(await call(owner,root+'/context')).data
 if(context?.context){
  const previous=context.context
  await repos.contexts.save(projectId,{...previous,description:'合成项目魂契：暗黑奇幻动作游戏。',visualStyle:'精致 Q 版，三头身',constraints:['单图、无文字标识']})
 }
 const canvas=(await call(owner,root+'/canvases','POST',{})).data
 const identity=new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800})
 const adapter=new TokenBoxAdapter()
 let sample,allowedCalls,counter
 const provider=new TokenBoxAdapter(process.env,async(url,options)=>{
  const target=new URL(url)
  const isReplySchema=()=>{
   const {required}=JSON.parse(options.body).response_format.json_schema.schema
   return required.includes('message')||required.includes('candidates')
  }
  const purpose=target.pathname.endsWith('/images/edits')?'image.edit':target.pathname.endsWith('/images/generations')?'image.generate':
   isReplySchema()?'director.reply':'director.plan'
  assert.ok(allowedCalls.includes(purpose)&&!counter.has(purpose)&&counter.size<3&&calls<22,'Unapproved or duplicate dispatch.')
  const fields=options.body instanceof FormData?options.body:JSON.parse(options.body)
  const attachment=fields instanceof FormData?fields.get('image'):null
  if(purpose==='image.edit')assert.ok(attachment instanceof Blob&&attachment.size>0,'Reference bytes are required.')
  counter.add(purpose);calls++
  const isImage=purpose.startsWith('image.')
  await record({event:'reserved',sample,purpose,model:isImage?adapter.availableModels.image:adapter.availableModels.text,
   ...(isImage?{size:fields instanceof FormData?fields.get('size'):fields.size,referenceBytes:attachment?.size??0,
    referenceSha256:attachment?createHash('sha256').update(Buffer.from(await attachment.arrayBuffer())).digest('hex'):null}:{}),
  })
  try{
   const response=await fetch(url,options)
   await record({event:'transport',sample,purpose,status:response.status,fee:null})
   return response
  }catch(error){
   await record({event:'transport',sample,purpose,error:error.cause?.code??error.name,fee:null})
   throw error
  }
 })
 async function run(id,prompt,settings={},conversationId){
  sample=id
  allowedCalls=['director.plan','director.reply',id==='canvas-edit'?'image.edit':'image.generate']
  counter=new Set()
  const response=await call(owner,conversationId?root+'/conversations/'+conversationId+'/messages':root+'/conversations','POST',{canvasId:canvas.id,prompt,...settings})
  assert.equal(response.status,202,JSON.stringify(response.error))
  const {conversationId:thread,runId}=response.data
  const worker=new ServerAgentRunner(pool,identity,{provider,environment:'test'})
  await worker.runOnce(projectId)
  const route=root+'/conversations/'+thread
  const detail=(await call(owner,route)).data
  const trace=await readTrace(pool,projectId,'runs',runId,true)
  const run=detail.runs.find(item=>item.id===runId)
  const reply=detail.messages.find(message=>message.runId===runId)
  const {rows:invocations}=await pool.query(
   "SELECT payload->>'name' AS purpose, payload->>'model' AS model, status, payload->>'requestId' AS \"requestId\", round(extract(epoch FROM completed_at-started_at)*1000) AS \"elapsedMs\", usage, payload->>'error' AS error, payload->>'errorCode' AS \"errorCode\" FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 AND kind='model' ORDER BY started_at",
   [projectId,runId])
  for(const invocation of invocations)await record({event:'result',sample:id,...invocation,fee:null})
  const refreshed=(await call(owner,root+'/canvases/'+canvas.id)).data
  const images=refreshed.objects.filter(object=>object.source.taskRunId===runId&&object.kind==='image')
  const media=await Promise.all(images.map(async object=>{
   const materialId=object.content.material.id
   const stored=await pool.query('SELECT sha256,size_bytes FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,materialId])
   return {objectId:object.id,materialId,sha256:stored.rows[0]?.sha256,bytes:Number(stored.rows[0]?.size_bytes)}
  }))
  await record({event:'turn',sample:id,prompt,state:run.jobState,reply:reply?.content,trace:trace.diagnostics?.map(item=>item.evidence),
   deliveries:run.deliveries,media,originalPreserved:settings.referenceObjectId?refreshed.objects.some(object=>object.id===settings.referenceObjectId):undefined})
  return {state:run.jobState,media,thread}
 }
 const generated=provesImage('image-generation')?await run('canvas-generate','现在生成一张原创废土盾牌概念图，冷灰金属、正视、黑色背景，不要文字。'):null
 if(generated?.state==='completed'&&generated.media.length===1){
  await run('canvas-edit','把参考图主体改成钴蓝色金属，保留构图、轮廓和背景，生成新的画布结果。',{
   generationType:'image',referenceObjectId:generated.media[0].objectId,
  })
 }else{await record({event:'blocked',sample:'canvas-edit',reason:'No verified generated reference. No provider dispatch.'})}
 if(provesImage('mixed'))await run('canvas-mixed','为魂契设计暗黑奇幻、精致 Q 版、三头身的原创战士。先构思轮廓、玩法和配色，按该设计生成一张角色概念图；在聊天中用文字交付设计。不要额外创建画布文本。')
}finally{
 try{await fixture?.close()}finally{
  try{
   if(bucketReady){
    const {Contents=[]}=await storage.send(new ListObjectsV2Command({Bucket:bucket}))
    if(Contents.length)await storage.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:Contents.map(({Key})=>({Key}))}}))
    await storage.send(new DeleteBucketCommand({Bucket:bucket}))
   }
  }finally{storage.destroy()}
 }
}
