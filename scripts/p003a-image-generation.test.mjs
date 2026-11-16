import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {createServer as createSocket} from 'node:net'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import test from 'node:test'
import sharp from 'sharp'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'

const database = process.env.FORGE_P003A_FIXTURE_DATABASE
const origin = 'http://127.0.0.1:4173'
const config = {environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,registrationEnabled:true,
  sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,apiOnly:true}
const model = 'fixture-image'
const prompt = 'Industrial concept art for an iron gate'
const listen = async server => {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return `http://127.0.0.1:${server.address().port}`
}
const close = server => new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

test('P0-03A image template, direct draft, result recovery and explicit Image Promotion', {skip:!database,timeout:45000}, async t=>{
  const url = new URL(database)
  assert.ok(['127.0.0.1','forge-p003a-db'].includes(url.hostname))
  assert.equal(url.pathname,'/forge_p003a_test')
  await assertMediaIsolation()
  const pool=createPostgresPool(database)
  t.after(()=>pool.end())
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects,null)
  await migratePostgres(pool)

  const png=await sharp({create:{width:8,height:6,channels:3,background:'#af591f'}}).png().toBuffer()
  const objects = new Map()
  let rejectStorage=false
  const store = createServer(async(req,res)=>{
    const key=new URL(req.url,'http://127.0.0.1').pathname
    if(req.method==='PUT'&&key!=='/p003a-fixture'){
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      if(rejectStorage){res.writeHead(403).end();return}
      objects.set(key,Buffer.concat(chunks))
      res.end()
    }else if(req.method==='GET'){
      const bytes=objects.get(key)
      if(bytes)res.writeHead(200,{'content-length':bytes.length}).end(bytes)
      else res.writeHead(404).end()
    }else res.end()
  })
  const storageEndpoint=await listen(store)
  t.after(()=>close(store))

  const directory=await mkdtemp(join(tmpdir(),'forge-p003a-'))
  const socket=join(directory,'promotion.sock')
  let promoted=0
  const peer=createSocket(connection=>{
    let received=Buffer.alloc(0)
    connection.on('error',()=>{})
    connection.on('data',chunk=>{
      received=Buffer.concat([received,chunk])
      const newline=received.indexOf(10)
      if(newline<0)return
      const identity=JSON.parse(received.subarray(0,newline))
      const bytes=received.subarray(newline+1)
      if(bytes.length<identity.byteLength)return
      assert.equal(sha(bytes),identity.sha256)
      assert.deepEqual(bytes,png)
      promoted++
      connection.end(JSON.stringify({...identity,status:'verified',width:8,height:6})+'\n')
    })
  })
  peer.listen(socket)
  await once(peer,'listening')
  t.after(async()=>{await close(peer);await rm(directory,{recursive:true,force:true})})
  Object.assign(process.env,{FORGE_WORKFLOW_TEXT_ENABLED:'true',FORGE_PROMOTION_WORKER_SOCKET:socket,
    FORGE_S3_ENDPOINT:storageEndpoint,FORGE_S3_BUCKET:'p003a-fixture',FORGE_S3_ACCESS_KEY_ID:'fixture',
    FORGE_S3_SECRET_ACCESS_KEY:'fixture-only',FORGE_S3_FORCE_PATH_STYLE:'true',
    FORGE_OUTPUT_RUN_MEDIA_BYTES:'1048576',FORGE_OUTPUT_PROJECT_MEDIA_BYTES:'4194304',FORGE_OUTPUT_PROJECT_STAGING_BYTES:'1048576'})

  const calls=[]
  const adapter=new TokenBoxAdapter({FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://p003a.invalid',
    TOKENBOX_IMAGE_API_KEY:'fixture-key',TOKENBOX_IMAGE_MODEL_ID:model},async(url,request)=>{
      assert.equal(url,'https://p003a.invalid/v1/images/generations')
      assert.equal(request.headers.authorization,'Bearer fixture-key')
      const input=JSON.parse(request.body)
      assert.deepEqual(input,{model,prompt:input.prompt,n:1,size:'1024x1024',response_format:'b64_json'})
      calls.push(input.prompt)
      if(input.prompt==='reject')return new Response('provider error',{status:400})
      if(input.prompt==='timeout')throw new DOMException('Provider timed out','TimeoutError')
      return Response.json({data:[{b64_json:png.toString('base64')}]},{headers:{'x-request-id':'p003a-fixture'}})
    })
  const runtime={projectId:null,provider:{generateText:()=>assert.fail('Image-only must not dispatch text')},
    image:{model,dispatchLimit:12,generate:input=>adapter.image({...input,source:'workflow.image',invocationId:input.taskId})}}
  let api, base
  async function start(){
    if(api)await close(api)
    api=createForgeServer(config,pool,runtime)
    base=await listen(api)
  }
  t.after(()=>api&&close(api))
  await start()

  async function request(path,actor,body,key=randomUUID()){
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{origin,
      ...(actor?{cookie:actor.cookie}:{}),...(body===undefined?{}:{'content-type':'application/json','idempotency-key':key,
        ...(actor?{'x-csrf-token':actor.csrfToken}:{})})},body:body===undefined?undefined:JSON.stringify(body)})
    return {status:response.status,cookies:response.headers.getSetCookie(),...await response.json()}
  }
  async function expect(status,path,actor,body,key){
    const result=await request(path,actor,body,key)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  async function register(){
    const result=await request('/api/v1/auth/register',null,{email:`p003a-${randomUUID()}@example.test`,
      password:'P003a-Fixture-Password!',displayName:'Fixture'})
    assert.equal(result.status,201)
    return {csrfToken:result.data.csrfToken,cookie:result.cookies.map(cookie=>cookie.split(';')[0]).join('; ')}
  }
  async function settled(path){
    for(let i=0;i<200;i++){
      const run=await expect(200,path,owner)
      if(['succeeded','failed','paused'].includes(run.execution.status))return run
      await delay(50)
    }
    assert.fail('Run did not settle')
  }
  async function output(path){
    const slots=(await expect(200,path+'/outputs',owner)).items.flatMap(row=>row.slots).filter(slot=>slot.dataType==='material.image@1')
    assert.equal(slots.length,1)
    assert.equal(slots[0].dataType,'material.image@1')
    return slots[0]
  }

  const owner=await register(), outsider=await register()
  const project=(await expect(201,'/api/v1/projects',owner,{name:'Image workflow fixture'})).project
  const root=`/api/v1/projects/${project.id}`
  const template=root+'/workflows/text-runs'
  const input={templateId:'image.generate.v1',prompt,model}
  assert.ok((await expect(200,template,owner)).templates.some(item=>item.id===input.templateId&&item.model===model))
  await expect(404,template,outsider,input)
  await expect(422,template,owner,{...input,model:'unavailable'})
  const key=randomUUID()
  const workflow=await expect(202,template,owner,input,key)
  assert.equal((await expect(200,template,owner,input,key)).executionId,workflow.executionId)
  await expect(409,template,owner,{...input,prompt:'different'},key)
  assert.equal((await settled(workflow.pollUrl)).execution.status,'succeeded')
  const workflowOutput=await output(workflow.pollUrl)
  assert.deepEqual(calls,[prompt])

  const draftId=randomUUID()
  const draft=`/api/v1/canvas-drafts/${draftId}`
  assert.equal((await expect(200,draft+'/capabilities',owner)).imageModel,model)
  const bound=await expect(201,draft,owner,{expectedRevision:0,prompt,model})
  assert.equal(bound.canvas.objects.length,2)
  assert.notEqual(bound.definitionId,workflow.definitionId)
  assert.equal(calls.length,1)
  await expect(404,draft,outsider)
  await expect(404,draft+'/capabilities',outsider)
  const canvasRoot=`/api/v1/projects/${draftId}`
  const execution=await expect(202,`${canvasRoot}/canvases/${draftId}/workflow-executions`,owner,{
    definitionId:bound.definitionId,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[],
    expectedCanvasRevision:bound.canvas.document.revision,
  })
  const runPath=`${canvasRoot}/workflows/executions/${execution.executionId}`
  const run=await settled(runPath)
  assert.equal(run.execution.status,'succeeded')
  const canvasOutput=await output(runPath)
  const imageNode=run.nodes.find(node=>node.nodeId==='generate')
  assert.equal(imageNode.status,'succeeded')
  const {rows:[attempt]}=await pool.query(
    "SELECT outputs FROM workflow_node_attempts WHERE project_id=$1 AND node_run_id=$2 AND state='succeeded'",
    [draftId,imageNode.id],
  )
  assert.equal(attempt.outputs.image.kind,'material')
  const {rows:[reference]}=await pool.query(
    "SELECT material_id,payload FROM material_references WHERE project_id=$1 AND owner_type='workflow_output'",
    [draftId],
  )
  assert.equal(reference.material_id,attempt.outputs.image.materialId)
  assert.equal(reference.payload.nodeRunId,imageNode.id)
  assert.equal(reference.payload.executionId,execution.executionId)
  const source=runPath+'/outputs/'+canvasOutput.outputId
  const material=(await expect(200,source+'/content',owner))
  assert.equal(sha(Buffer.from(material.content,'base64')),sha(png))
  assert.equal((await expect(200,source+'/content?preview=true',owner)).mediaType,'image/webp')
  await expect(404,source+'/content',outsider)
  assert.equal((await pool.query('SELECT count(*)::int n FROM asset_versions')).rows[0].n,0)
  assert.equal(promoted,0)

  await start()
  assert.equal((await expect(200,draft,owner)).objects.length,2)
  assert.equal((await output(runPath)).outputId,canvasOutput.outputId)
  assert.equal((await output(workflow.pollUrl)).outputId,workflowOutput.outputId)
  const promotionBody={name:'Iron gate',outputId:canvasOutput.outputId}
  const promote=source+'/promote'
  const promotionKey=randomUUID()
  assert.deepEqual(await expect(200,promote,owner),{assetId:null})
  await expect(404,promote,outsider,promotionBody)
  const asset=await expect(201,promote,owner,promotionBody,promotionKey)
  assert.equal(asset.version.material.id,asset.material.materialId)
  assert.equal(asset.sourceOutput.outputId,canvasOutput.outputId)
  assert.equal(asset.version.versionNumber,1)
  await expect(422,promote,owner,{outputId:canvasOutput.outputId,assetId:asset.asset.id,expectedRevision:asset.asset.revision})
  assert.equal((await expect(201,promote,owner,promotionBody,promotionKey)).version.id,asset.version.id)
  assert.equal((await expect(201,promote,owner,promotionBody)).version.id,asset.version.id)
  const conflict=await request(promote,owner,{...promotionBody,name:'Different asset'},promotionKey)
  assert.equal(conflict.status,409)
  assert.equal(conflict.error.code,'IDEMPOTENCY_CONFLICT')
  assert.equal(promoted,1)

  await start()
  assert.deepEqual(await expect(200,promote,owner),{assetId:asset.asset.id})
  const historicalOutput=await output(runPath)
  assert.equal(historicalOutput.outputId,canvasOutput.outputId)
  assert.equal(historicalOutput.promotedAssetId,asset.asset.id)
  const history=await expect(200,`${canvasRoot}/assets/${asset.asset.id}/history`,owner)
  assert.deepEqual(history.versions.map(version=>version.id),[asset.version.id])
  assert.equal((await expect(201,promote,owner,promotionBody,promotionKey)).version.id,asset.version.id)
  assert.equal(promoted,1)
  assert.equal((await pool.query('SELECT count(*)::int n FROM asset_versions')).rows[0].n,1)
  assert.equal((await pool.query("SELECT count(*)::int n FROM agent_invocations WHERE payload->>'name'='workflow.d2.image.tokenbox'")).rows[0].n,2)

  for(const [text,status] of [['reject','failed'],['timeout','paused'],['storage-failure','paused']]){
    rejectStorage=text==='storage-failure'
    const requestKey=randomUUID()
    const failed=await expect(202,template,owner,{...input,prompt:text},requestKey)
    const detail=await settled(failed.pollUrl)
    if(rejectStorage)assert.notEqual(detail.execution.status,'succeeded')
    else assert.equal(detail.execution.status,status)
    if(text==='timeout')assert.equal(detail.recoveryState,'outcome_unknown')
    assert.equal((await expect(200,failed.pollUrl+'/outputs',owner)).items.flatMap(item=>item.slots).filter(slot=>slot.dataType==='material.image@1').length,0)
    assert.equal((await expect(200,template,owner,{...input,prompt:text},requestKey)).executionId,failed.executionId)
    assert.equal(calls.filter(value=>value===text).length,1)
  }
})
