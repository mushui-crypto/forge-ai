import {getCanvasOutputNodes,projectCanvasOutput} from '../../server/src/modules/workflow-runtime/canvas-projection.ts'
// Dedicated fixture process. Connects only to a prepared local test clone and never runs migrations.
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {setTimeout as delay} from 'node:timers/promises'
import {createForgeServer} from '../../server/src/index.ts'
import {createPostgresPool,withTransaction} from '../../server/src/persistence/postgres.ts'
import {WorkflowStateRepository} from '../../server/src/modules/workflow-runtime/state.ts'
import {TokenBoxAdapter} from '../../server/src/modules/agent-runtime/tokenbox-adapter.ts'

const url=new URL(process.env.FORGE_D01_FIXTURE_DATABASE)
assert.ok(['localhost','127.0.0.1','host.docker.internal'].includes(url.hostname))
assert.equal(url.port,'54330')
assert.match(url.pathname,/^\/forge_d01_fixture_[a-f0-9]+$/)
assert.equal(process.env.NODE_ENV,'test')
assert.equal(process.env.FORGE_WORKFLOW_TEXT_ENABLED,'true')
assert.equal(process.env.FORGE_AGENT_RUNTIME_ENABLED,'false')
assert.ok(!process.env.TOKENBOX_LLM_API_KEY&&!process.env.TOKENBOX_IMAGE_API_KEY)
const storage=new URL(process.env.FORGE_S3_ENDPOINT)
assert.equal(storage.origin,'http://host.docker.internal:49220')
assert.match(process.env.FORGE_S3_BUCKET??'',/^forge-d01-fixture-[a-f0-9]+$/)
const pool=createPostgresPool(url.toString(),{max:24})
const migrations=new URL('../../server/src/persistence/migrations/',import.meta.url)
const applied=new Map((await pool.query('SELECT version,checksum FROM schema_migrations')).rows.map(row=>[row.version,row.checksum]))
const files=(await readdir(migrations)).filter(name=>name.endsWith('.sql'))
assert.equal(applied.size,files.length)
for(const name of files)assert.equal(applied.get(name),createHash('sha256').update(await readFile(new URL(name,migrations))).digest('hex'),`Prepared fixture schema mismatch: ${name}`)
const png=await sharp({create:{width:32,height:32,channels:3,background:'#39c6d6'}}).png().toBuffer()
const model='d01-fixture-image'
const fixtureDelay=Number(process.env.FORGE_D01_FIXTURE_MODEL_DELAY??700)
const imageDispatchLimit=Number(process.env.FORGE_D01_FIXTURE_IMAGE_LIMIT??20)
assert.ok(Number.isSafeInteger(imageDispatchLimit)&&imageDispatchLimit>0)
assert.ok(Number.isSafeInteger(fixtureDelay)&&fixtureDelay>=0&&fixtureDelay<=12000)
const provider=new TokenBoxAdapter({FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://provider.invalid',TOKENBOX_IMAGE_API_KEY:'fixture',TOKENBOX_IMAGE_MODEL_ID:model},async (url,init)=>{
  assert.equal(url,'https://provider.invalid/v1/images/edits')
  const source=init.body.get('image')
  assert.equal(source.type,'image/png')
  const bytes=Buffer.from(await source.arrayBuffer())
  assert.equal((await sharp(bytes).metadata()).format,'png')
  console.log(JSON.stringify({event:'d01.fixture.edit',referenceSha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length}))
  await delay(fixtureDelay,undefined,{signal:init.signal})
  if(init.body.get('prompt')==='D01 P1 fixture rejects this request.')return Response.json({error:'fixture rejected'},{status:400})
  return Response.json({data:[{b64_json:png.toString('base64')}]})
})
const origin=process.env.FORGE_D01_FIXTURE_ORIGIN
assert.equal(origin,'http://127.0.0.1:4179')
const port=Number(process.env.PORT??4187)
const crashMode=process.env.FORGE_D01_FIXTURE_CRASH
if(crashMode==='after-finalize'||crashMode==='after-first-sink'){
  const finalize=WorkflowStateRepository.prototype.finalize
  WorkflowStateRepository.prototype.finalize=async function(job,workerId,status){
    await finalize.call(this,job,workerId,status)
    if(status==='succeeded'){
      const {rows:[slot]}=await pool.query("SELECT output_id FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND data_type='material.image@1'",[job.project_id,job.execution_id])
      assert.ok(slot?.output_id)
      let prewrittenSink
      if(crashMode==='after-first-sink'){
        const {rows:[row]}=await pool.query('SELECT definition_snapshot FROM workflow_executions WHERE project_id=$1 AND id=$2',[job.project_id,job.execution_id])
        const sinks=getCanvasOutputNodes(row.definition_snapshot)
        assert.equal(sinks.length,3)
        prewrittenSink=await withTransaction(pool,({client})=>projectCanvasOutput(pool,client,job.project_id,job.execution_id,job.actor_id,undefined,sinks[0].id))
      }
      console.log(JSON.stringify({event:'d01.fixture.before-projection',executionId:job.execution_id,outputId:slot.output_id,prewrittenSink}))
      await new Promise(()=>{})
    }
  }
}
const server=createForgeServer({host:'0.0.0.0',port,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:262144,apiOnly:true,
  sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60},pool,{
  provider:{generateText:async()=>{throw Error('Text provider is unexpected for this Workflow')}},
  projectId:null,
  multiImageFixture:true,
  image:{model,dispatchLimit:imageDispatchLimit,referenceImages:true,fixtureOrderedReferences:process.env.FORGE_D01_MULTI_REFERENCE==='true',generate:async input=>{
    if(!input.references)return provider.image(input)
    assert.equal(input.reference,undefined)
    const images=await Promise.all(input.references.map(async item=>{
      const decoded=await sharp(item.bytes).metadata()
      assert.equal(item.mediaType,decoded.format==='png'?'image/png':'image/jpeg')
      return {sha256:createHash('sha256').update(item.bytes).digest('hex'),mime:item.mediaType,bytes:item.bytes.byteLength}
    }))
    console.log(JSON.stringify({event:'d01.fixture.ordered-reference',images}))
    await delay(700)
    return {bytes:png,modelId:model,requestId:'ordered-reference-fixture',usage:{inputTokens:null,outputTokens:null,totalTokens:null}}
  }},
})
server.listen(port,'0.0.0.0',()=>console.log(JSON.stringify({event:'d01.fixture.ready',port,migrated:false})))
process.once('SIGTERM',()=>server.close(()=>void pool.end()))
