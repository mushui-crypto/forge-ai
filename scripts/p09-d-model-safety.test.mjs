import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import sharp from 'sharp'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool, createPostgresRepositories, migratePostgres, withTransaction} from '../server/src/persistence/postgres.ts'
import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {createStorageProviderFromEnvironment} from '../server/src/modules/storage/provider.ts'
import {StorageService} from '../server/src/modules/storage/service.ts'
import {createD2TextRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'

import {WorkflowLeaseLost,WorkflowStateRepository} from '../server/src/modules/workflow-runtime/state.ts'

const connectionString = process.env.FORGE_P09D_FIXTURE_DATABASE
const origin = 'http://127.0.0.1:4173'
const config = {environment:'test', corsOrigins:new Set([origin]), maxBodyBytes:65536, registrationEnabled:true,
  sessionTtlSeconds:3600, sessionIdleSeconds:1800, loginFailureLimit:5, loginFailureWindowSeconds:60, apiOnly:true}
const textModel = 'gpt-6.1-sol'
const imageModel = 'fixture-image'
const usage = {prompt_tokens:3, completion_tokens:2, total_tokens:5}
const step = (title, tool, input, dependsOn) => ({title, tool, input:JSON.stringify(input), dependsOn, expectedOutput:'Ready', completionCriteria:'Verified'})
const plan = {goal:'Fixture plan', steps:[step('Read context','project_context.get',{},[]),step('List canvases','canvas.list',{},[0])]}
const assetInput={name:'Fixture concept',usage:'Game concept',visualStyle:'Industrial illustration',engine:null,constraints:[]}
const imagePlan={...plan,steps:[plan.steps[0],step('Generate asset','asset_specification.create',assetInput,[0])]}
const listen = server => new Promise(resolve => server.listen(0,'127.0.0.1',() => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = server => new Promise((resolve,reject) => server.close(error => error ? reject(error) : resolve()))
async function until(read, label) {
  for (let i=0;i<250;i++) {
    const value=await read()
    if(value)return value
    await delay(20)
  }
  assert.fail(`Timed out: ${label}`)
}

test('P09-D normal HTTP and Worker entry points with an isolated PostgreSQL and Provider fixture', {skip:!connectionString, timeout:45000}, async t => {
  const url=new URL(connectionString)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_p09d_fixture_[a-f0-9]{16}$/)
  const pool=createPostgresPool(connectionString,{max:14})
  t.after(()=>pool.end())
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects,null,'Requires an empty disposable database')
  await migratePostgres(pool)
  const objectStore=new Map()
  const objectServer=createServer(async(req,res)=>{
    const key=new URL(req.url,'http://127.0.0.1').pathname
    if(req.method==='PUT'&&key!=='/fixture-bucket'){
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      objectStore.set(key,Buffer.concat(chunks))
    }
    if(req.method==='GET'){
      const bytes=objectStore.get(key)
      if(!bytes){res.writeHead(404).end();return}
      res.setHeader('content-length',bytes.length)
      res.end(bytes);return
    }
    res.end()
  })
  const objectEndpoint=await listen(objectServer)
  t.after(()=>close(objectServer))
  Object.assign(process.env,{FORGE_WORKFLOW_TEXT_ENABLED:'true', FORGE_S3_ENDPOINT:objectEndpoint, FORGE_S3_BUCKET:'fixture-bucket',
    FORGE_OUTPUT_RUN_MEDIA_BYTES:'1048576',FORGE_OUTPUT_PROJECT_MEDIA_BYTES:'4194304',FORGE_OUTPUT_PROJECT_STAGING_BYTES:'1048576',
    FORGE_S3_ACCESS_KEY_ID:'fixture',FORGE_S3_SECRET_ACCESS_KEY:'fixture-only-secret',FORGE_S3_FORCE_PATH_STYLE:'true'})
  delete process.env.FORGE_PROMOTION_WORKER_SOCKET

  const png=await sharp(Buffer.from([255,100,40,255,0,0,0,0,255,100,40,255,0,0,0,0]),{raw:{width:2,height:2,channels:4}}).png().toBuffer()
  const env={FORGE_AI_ENABLED:'true',FORGE_AI_MAX_CONCURRENT:'1',TOKENBOX_BASE_URL:'https://provider.invalid',
    TOKENBOX_LLM_API_KEY:'fixture-only-key',TOKENBOX_LLM_MODEL_ID:textModel,TOKENBOX_IMAGE_API_KEY:'fixture-only-key',TOKENBOX_IMAGE_MODEL_ID:imageModel}
  let inFlight=0,peak=0, canvasId, block, failure, workflowFailure, generationBlock, generationFailure, directorCreatesImage=false, agentCreatesImage=false, losePlanStream=false
  const calls=[],logs=[]
  let lastImagePrompt
  const blankContextUpdate={description:null,visualStyle:null,constraints:null}
  const info=console.info
  console.info=value=>{const row=JSON.parse(value);if(row.event==='model.invocation') logs.push(row);else info(value)}
  t.after(()=>{console.info=info})
  const stub=async(url,req)=>{
    assert.ok(url.startsWith('https://provider.invalid/'))
    const measuredGeneration=Boolean(generationBlock)
    calls.push(url)
    peak=Math.max(peak,++inFlight)
    try{
      if(url.endsWith('/edits')){
        block?.entered.resolve()
        await block?.release.promise
        if(failure)throw failure
      }
      if(url.endsWith('/generations')){
        lastImagePrompt=JSON.parse(req.body).prompt
        if(generationFailure)return new Response('fixture error',{status:502})
        if(generationBlock){
          await generationBlock.release.promise
        }
      }
      if(url.includes('/images/'))return Response.json({data:[{b64_json:png.toString('base64')}],...(url.endsWith('/edits')||measuredGeneration?{usage}:{})},{headers:{'x-request-id':'fixture-image-request'}})
      const body=JSON.parse(req.body)
      if(!body.stream){
        if(workflowFailure)return new Response('fixture error',{status:502,headers:{'x-request-id':'fixture-unknown-request'}})
        return Response.json({choices:[{message:{content:'Fixture text'},finish_reason:'stop'}],usage})
      }
      if(losePlanStream)return new Response('data: {"choices":[]}\n\n',{headers:{'x-request-id':'fixture-truncated'}})
      const prompt=body.messages.at(-1).content
      const reply=prompt.includes('Summarize the completed work')?{message:'Fixture finished'}:
        prompt.includes('Latest user request:')?(directorCreatesImage?{answerMode:'execute',answerText:'Fixture image',contextUpdate:blankContextUpdate,steps:[
          step('Read context','project_context.get',{},[]),step('Generate','canvas_object.generate_image',{documentId:canvasId,name:'Fixture',prompt:'Fixture image'},[0]),
        ]}:{answerMode:'reply',answerText:'Fixture reply',contextUpdate:blankContextUpdate,steps:[]}):
        prompt.includes('nextStepIndex')?{nextStepIndex:1,input:agentCreatesImage?assetInput:{},reason:'Fixture next step'}:agentCreatesImage?imagePlan:plan
      return new Response(`data: ${JSON.stringify({choices:[{delta:{content:JSON.stringify(reply)}}],usage})}\n\ndata: [DONE]\n\n`,{headers:{'x-request-id':'fixture-stream-request'}})
    }finally{inFlight--}
  }
  const adapter=new TokenBoxAdapter(env,stub)
  const modelImage={model:imageModel,dispatchLimit:1,referenceImages:true,generate: input=>adapter.image({...input,source:'workflow.image',invocationId:input.taskId})}
  const workflow={provider:adapter,projectId:null,dispatchLimit:2,image:modelImage,multiImageFixture:true}
  let loseCanvasCommitAck=false
  const httpPool=new Proxy(pool,{get(target,key){
    if(key==='connect')return async()=>{
      const client=await target.connect()
      let committingCanvas=false
      return new Proxy(client,{get(connection,property){
        if(property==='query')return async(sql,args)=>{
          const result=await connection.query(sql,args)
          if(loseCanvasCommitAck&&sql.includes('UPDATE operation_journal')&&args?.[4]==='succeeded')committingCanvas=true
          if(committingCanvas&&sql==='COMMIT'){
            loseCanvasCommitAck=false
            committingCanvas=false
            throw Error('Fixture lost a successful COMMIT acknowledgment')
          }
          return result
        }
        const value=Reflect.get(connection,property,connection)
        return typeof value==='function'?value.bind(connection):value
      }})
    }
    const value=Reflect.get(target,key,target)
    return typeof value==='function'?value.bind(target):value
  }})
  let server,base
  async function start(){
    server=createForgeServer(config,httpPool,workflow,adapter)
    base=await listen(server)
  }
  await start()
  t.after(()=>close(server))
  const identity=new IdentityService(pool,config)
  const worker=()=>new ServerAgentRunner(pool,identity,{provider:adapter})
  const storage=new StorageService(createStorageProviderFromEnvironment(), pool)
  const repos=createPostgresRepositories(pool)
  async function request(path,{actor,body,key=randomUUID(),method=body===undefined?'GET':'POST'}={}){
    const res=await fetch(base+path,{method,headers:{origin,'content-type':'application/json',
      ...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrfToken}:{}),'idempotency-key':key},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)})
    return {status:res.status,headers:res.headers,...await res.json()}
  }
  async function expect(path,status,options){
    const response=await request(path,options)
    assert.equal(response.status,status,JSON.stringify(response.error))
    return response.data
  }
  async function register(){
    const {data,headers,status}=await request('/api/v1/auth/register',{body:{email:`fixture-${randomUUID()}@example.test`,password:'Fixture-Safety-Password-42!',displayName:'Fixture'}})
    assert.equal(status,201)
    return {...data,cookie:headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ')}
  }
  const owner=await register(), editor=await register(), outsider=await register()
  const {project}=await expect('/api/v1/projects',201,{actor:owner,body:{name:'P09-D fixture'}})
  const projectId=project.id,root=`/api/v1/projects/${projectId}`
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'editor','active')",[randomUUID(),projectId,editor.user.id])
  const canvas=await expect(`${root}/canvases`,201,{actor:owner,body:{}})
  canvasId=canvas.id
  const canvasPath=`${root}/canvases/${canvasId}`
  const objectId=randomUUID()
  const material=await withTransaction(pool,({client})=>storage.saveGenerated(client,{projectId,fileName:'fixture.png',mediaType:'image/png',bytes:png,source:{fixture:true},owner:{type:'canvas_object',id:objectId}}))
  let document
  async function setLayer(revision){
    const patched=await expect(canvasPath,200,{actor:owner,method:'PATCH',body:{expectedRevision:revision,deleteIds:[],upsert:[{
      id:objectId,projectId,documentId:canvasId,kind:'image',position:{x:10,y:10},size:{width:20,height:20},references:[],source:{kind:'manual'},
      content:{material:{id:material.materialId,uri:material.uri,mediaType:'image/png',mock:false}}
    }]}})
    document=patched.document
  }
  await setLayer(canvas.revision)
  const removePath=`${canvasPath}/objects/${objectId}/remove-background`
  const remove=(key,actor=owner,revision=document.revision)=>request(removePath,{actor,key,body:{expectedRevision:revision}})
  const task=async (actor=owner)=>(await expect(`${root}/tasks`,201,{actor,body:{intent:'Fixture plan'}})).task
  const planTask=(id,actor=owner,key)=>request(`${root}/tasks/${id}/plan`,{actor,key,body:{runtimeMode:'tokenbox'}})
  const submitDirector=actor=>expect(`${root}/conversations`,202,{actor,body:{canvasId,prompt:'Fixture director'}})
  const directorState=async id=>(await pool.query('SELECT state FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,id])).rows[0].state

  async function workflowDefinition(kind, fromCanvas=false,count=1){
    const {registry}=createD2TextRuntime(adapter,{projectId:null,model:textModel,dispatchLimit:30,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000},'stub',modelImage)
    const node=(id,type,parameters)=>{
      const manifest=registry.manifests.find(item=>item.typeId===type&&item.executable&&item.nodeSchemaVersion===1)
      return {id,type,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,parameters,inputs:manifest.inputs,outputs:manifest.outputs}
    }
    const definition={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'Fixture workflow',createdAt:new Date().toISOString(),
      nodes:[node('prompt','asset.text@1',{text:'Fixture prompt'}),node('generate',`ai.${kind}.generate@1`,{model:kind==='text'?textModel:imageModel})],
      edges:[{id:'e',relationType:'data',from:{nodeId:'prompt',portId:'text'},to:{nodeId:'generate',portId:'prompt'}}]}
    for(let i=2;i<=count;i++){
      const id='generate-'+i
      definition.nodes.push(node(id,`ai.${kind}.generate@1`,{model:kind==='text'?textModel:imageModel}))
      definition.edges.push({id:'e'+i,relationType:'data',from:{nodeId:'prompt',portId:'text'},to:{nodeId:id,portId:'prompt'}})
    }
    await repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
    if(fromCanvas){
      const current=await expect(canvasPath,200,{actor:owner})
      const bindings=definition.nodes.map((node,index)=>({id:randomUUID(),projectId,documentId:canvasId,kind:'text',position:{x:50+index*200,y:100},
        size:{width:100,height:60},references:[],source:{kind:'manual'},content:{text:node.id,workflowBinding:{workflowDefinitionId:definition.id,definitionRevision:1,nodeId:node.id,bindingVersion:1}}}))
      const saved=await expect(canvasPath,200,{actor:owner,method:'PATCH',body:{expectedRevision:current.document.revision,deleteIds:[],upsert:bindings}})
      document=saved.document
    }
    return {definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
  }
  async function enqueue(kind,{fromCanvas=false,actor=owner,key=randomUUID()}={}){
    const command=await workflowDefinition(kind,fromCanvas)
    const path=fromCanvas?`${canvasPath}/workflow-executions`:`${root}/workflows/executions`
    const body=fromCanvas?{...command,expectedCanvasRevision:document.revision}:command
    const result=await expect(path,202,{actor,key,body})
    return {id:result.executionId,path,body,key}
  }
  const workflowState=id=>until(async()=>{
    const r=(await pool.query('SELECT state FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2',[projectId,id])).rows[0]
    return ['queued','running'].includes(r?.state)?null:r?.state
  },'Workflow terminal state')

  await t.test('P09-D-01 disabled and invalid configuration stop HTTP and queued Worker requests',async()=>{
    const pending=await submitDirector(owner)
    env.FORGE_AI_ENABLED='false'
    assert.equal((await remove(randomUUID())).error.code,'MODEL_CALLS_DISABLED')
    assert.equal((await planTask((await task()).id)).status,503)
    await worker().runOnce(projectId)
    assert.equal(await directorState(pending.runId),'failed')
    for(const kind of ['text','image'])assert.equal(await workflowState((await enqueue(kind)).id),'failed')
    env.FORGE_AI_ENABLED='true'
    env.FORGE_AI_MAX_CONCURRENT='invalid'
    assert.equal((await remove(randomUUID())).error.code,'MODEL_CALLS_DISABLED')
    env.FORGE_AI_MAX_CONCURRENT='1'
    for(const route of ['/api/ai/chat','/api/ai/structured','/api/ai/image','/api/ai/models','/api/ai/tokenbox/chat']){
      const old=await fetch(base+route,{method:'POST'})
      assert.equal(old.status,404)
    }
    assert.equal(calls.length,0)
  })

  await t.test('P09-D-02 Canvas HTTP claims once, replays success and fences unknown across server restart',async()=>{
    const key=randomUUID(),revision=document.revision
    block={entered:Promise.withResolvers(),release:Promise.withResolvers()}
    const first=remove(key)
    try{
      await block.entered.promise
      assert.equal((await remove(key)).error.code,'MODEL_OPERATION_FINAL')
      assert.equal((await remove(randomUUID())).error.code,'MODEL_OPERATION_FINAL')
      assert.equal((await remove(key,owner,revision+1)).error.code,'IDEMPOTENCY_CONFLICT')
      assert.equal(calls.length,1)
    }finally{block.release.resolve();block=undefined}
    const saved=await first
    assert.equal(saved.status,200,JSON.stringify(saved.error))
    assert.deepEqual((await remove(key,owner,revision)).data,saved.data)
    await setLayer(saved.data.document.revision)
    const unknownKey=randomUUID()
    failure=new DOMException('fixture response lost','TimeoutError')
    assert.equal((await remove(unknownKey)).error.code,'MODEL_OUTCOME_UNKNOWN')
    failure=undefined
    await close(server)
    await start()
    assert.equal((await remove(unknownKey)).error.code,'MODEL_OPERATION_FINAL')
    assert.equal((await remove(randomUUID())).error.code,'MODEL_OPERATION_FINAL')
    assert.equal(calls.length,2)

    await setLayer(document.revision)
    await pool.query(`CREATE FUNCTION fixture_fail_canvas_save() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.state='succeeded' AND NEW.operation_name='canvas.removeBackground' THEN RAISE EXCEPTION 'fixture rollback after response'; END IF; RETURN NEW; END $$`)
    await pool.query('CREATE TRIGGER fixture_fail_canvas_save BEFORE UPDATE ON operation_journal FOR EACH ROW EXECUTE FUNCTION fixture_fail_canvas_save()')
    const failedCommitKey=randomUUID()
    assert.equal((await remove(failedCommitKey)).error.code,'MODEL_OUTCOME_UNKNOWN')
    await pool.query('DROP TRIGGER fixture_fail_canvas_save ON operation_journal')
    assert.equal((await remove(failedCommitKey)).error.code,'MODEL_OPERATION_FINAL')
    assert.equal((await expect(canvasPath,200,{actor:owner})).document.revision,document.revision)
    assert.equal(calls.length,3)

    await setLayer(document.revision)
    const lostAckKey=randomUUID(),lostAckRevision=document.revision
    loseCanvasCommitAck=true
    assert.equal((await remove(lostAckKey)).error.code,'MODEL_OUTCOME_UNKNOWN')
    const recovered=await remove(lostAckKey,owner,lostAckRevision)
    assert.equal(recovered.status,200,JSON.stringify(recovered.error))
    assert.equal(recovered.data.document.revision,lostAckRevision+1)
    document=recovered.data.document
    assert.equal(calls.length,4)

    const planId=(await task()).id,planKey=randomUUID()
    losePlanStream=true
    assert.equal((await planTask(planId,owner,planKey)).error.code,'MODEL_PLAN_FAILED')
    losePlanStream=false
    for(const retryKey of [planKey,randomUUID()])assert.equal((await planTask(planId,owner,retryKey)).error.code,'MODEL_OPERATION_FINAL')
    assert.equal(calls.length,5)
    const uncertain=(await pool.query('SELECT status,payload FROM agent_invocations WHERE project_id=$1 AND task_id=$2',[projectId,planId])).rows[0]
    assert.equal(uncertain.status,'outcome_unknown')
    assert.equal(uncertain.payload.requestId,'fixture-truncated')
  })

  await t.test('P09-D-03 Canvas HTTP and both queues share in-flight capacity and release it',async()=>{
    await setLayer(document.revision)
    const pending=await submitDirector(owner)
    const taskId=(await task()).id
    block={entered:Promise.withResolvers(),release:Promise.withResolvers()}
    const before=calls.length
    const first=remove(randomUUID())
    try {
      await block.entered.promise
      assert.equal((await planTask(taskId)).error.code,'MODEL_CONCURRENCY_LIMIT')
      await worker().runOnce(projectId)
      assert.equal(await directorState(pending.runId),'failed')
      assert.equal(await workflowState((await enqueue('text')).id),'failed')
      assert.equal(calls.length,before+1)
      assert.equal(peak,1)
    }finally{block.release.resolve();block=undefined}
    const saved=await first
    assert.equal(saved.status,200,JSON.stringify(saved.error))
    document=saved.data.document
    const succeeded=await planTask(taskId)
    assert.equal(succeeded.status,201,JSON.stringify(succeeded.error))
    assert.equal(calls.length,before+2)

    // Simulate a transport that has sent the request and is awaiting an abort while holding the slot.
    const abort=new AbortController(), entered=Promise.withResolvers()
    const cancelAdapter=new TokenBoxAdapter(env,async(_url,req)=>{
      entered.resolve()
      await delay(8000,undefined,{signal:req.signal})
      assert.fail('Expected fixture transport cancellation')
    })
    const cancelled=assert.rejects(cancelAdapter.structuredStreaming({projectId,taskId,source:'agent.cancel.fixture',
      prompt:'Fixture cancellation',context:'',schema:{},signal:abort.signal}),{kind:'unavailable'})
    await entered.promise
    await assert.rejects(adapter.generateText({projectId,model:textModel,prompt:'Fixture prompt',maxOutputTokens:10,
      signal:AbortSignal.timeout(1000)}),{kind:'overloaded'})
    abort.abort()
    await cancelled
    const next=await planTask((await task()).id)
    assert.equal(next.status,201,JSON.stringify(next.error))

  })

  await t.test('text-to-image replaces the same layer and accepts undo/redo snapshots without dispatching again',async()=>{
    env.FORGE_AI_ENABLED='true'
    const fresh=await expect(root+'/canvases',201,{actor:owner,body:{}})
    const path=root+'/canvases/'+fresh.id
    const prompt='A small orange light on a blue workbench'
    const text={id:randomUUID(),projectId,documentId:fresh.id,kind:'text',position:{x:28,y:61},size:{width:217,height:91},
      references:[],source:{kind:'manual'},content:{name:'Fixture text',text:prompt,textMode:'canvas',textFontSize:14}}
    const patch=(revision,layer,objectIds)=>expect(path,200,{actor:owner,method:'PATCH',body:{expectedRevision:revision,upsert:[layer],deleteIds:[],objectIds}})
    const initial=await patch(fresh.revision,text)
    const target=path+'/objects/'+text.id+'/text-to-image'
    const body={expectedRevision:initial.document.revision},key=randomUUID()
    const before=calls.length
    await expect(target,404,{actor:outsider,body})
    await expect(target,409,{actor:owner,body:{expectedRevision:fresh.revision}})
    assert.equal(calls.length,before)
    const replaced=await expect(target,200,{actor:owner,body,key})
    assert.equal(lastImagePrompt,prompt)
    assert.equal(calls.length,before+1)
    assert.deepEqual(replaced.document.objectIds,initial.document.objectIds)
    const image=replaced.objects.find(layer=>layer.id===text.id)
    assert.ok(image)
    assert.equal(image.id,text.id)
    assert.equal(image.kind,'image')
    assert.deepEqual(image.position,text.position)
    assert.deepEqual(image.size,text.size)
    assert.equal(image.content.text,undefined)
    assert.equal(image.content.textMode,undefined)
    assert.equal(image.content.material.mediaType,'image/png')
    assert.deepEqual(await expect(target,200,{actor:owner,body,key}),replaced)
    const undone=await patch(replaced.document.revision,initial.objects.find(layer=>layer.id===text.id),initial.document.objectIds)
    const restored=undone.objects.find(layer=>layer.id===text.id)
    assert.equal(restored.kind,'text')
    assert.equal(restored.content.text,prompt)
    const redone=await patch(undone.document.revision,image,initial.document.objectIds)
    const reused=redone.objects.find(layer=>layer.id===text.id)
    assert.equal(reused.kind,'image')
    assert.equal(reused.content.material.id,image.content.material.id)
    assert.equal(calls.length,before+1)
  })

  await t.test('P09-D-04 all source logs, null usage and durable Invocation records',async()=>{
    for(const kind of ['text','image']){
      const {id,path,key,body}=await enqueue(kind,{fromCanvas:kind==='text'})
      assert.equal(await workflowState(id),'completed',JSON.stringify(await request(`${root}/workflows/executions/${id}/nodes`,{actor:owner})))
      assert.equal((await request(path,{actor:owner,key,body})).data?.executionId,id)
      if(kind==='image'){
        const {output_id:outputId}=(await pool.query("SELECT output_id FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND data_type='material.image@1'",[projectId,id])).rows[0]
        const result=await request(`${root}/workflows/executions/${id}/outputs/${outputId}/promote`,{actor:owner,body:{name:'Fixture blocked image',outputId}})
        assert.equal(result.error?.code,'MEDIA_WORKER_UNAVAILABLE',JSON.stringify(result))
        assert.equal((await pool.query('SELECT 1 FROM asset_versions WHERE project_id=$1',[projectId])).rowCount,0)
      }
    }
    workflowFailure=true
    const uncertain=await enqueue('text')
    assert.equal(await workflowState(uncertain.id),'outcome_unknown')
    const afterUnknown=calls.length
    assert.equal((await request(uncertain.path,{actor:owner,key:uncertain.key,body:uncertain.body})).data?.executionId,uncertain.id)
    workflowFailure=false

    const plannedTask=await task()
    const key=randomUUID(), planned=await planTask(plannedTask.id,owner,key)
    assert.equal(planned.status,201,JSON.stringify(planned.error))
    assert.deepEqual((await planTask(plannedTask.id,owner,key)).data,planned.data)
    assert.equal(calls.length,afterUnknown+1)
    const started=await expect(`${root}/tasks/${plannedTask.id}/confirm`,202,{actor:owner,body:{expectedRevision:planned.data.plan.revision}})
    await worker().runOnce(projectId)
    const next=logs.find(log=>log.source==='agent.next_step')
    assert.equal(await directorState(started.run.id),'completed',JSON.stringify(await request(`${root}/runs/${started.run.id}`,{actor:owner})))
    assert.ok(next, JSON.stringify({started,logs}))

    agentCreatesImage=true
    const imageTask=await task()
    const imagePlanResponse=await planTask(imageTask.id)
    assert.equal(imagePlanResponse.status,201,JSON.stringify(imagePlanResponse.error))
    const imageRun=await expect(`${root}/tasks/${imageTask.id}/confirm`,202,{actor:owner,body:{expectedRevision:imagePlanResponse.data.plan.revision}})
    await worker().runOnce(projectId)
    assert.equal(await directorState(imageRun.run.id),'completed')
    agentCreatesImage=false
    directorCreatesImage=true
    const pending=await submitDirector(owner)
    await worker().runOnce(projectId)
    assert.equal(await directorState(pending.runId),'completed')
    for(const source of ['canvas.removeBackground','agent.plan','agent.next_step','agent.tool.image','director.plan','director.image','director.reply','workflow.text','workflow.image']){
      const log=logs.find(item=>item.source===source&&item.status==='succeeded')
      assert.ok(log,`Missing successful log for ${source}`)
      assert.equal(log.projectId,projectId)
      assert.ok(log.invocationId&&log.model)
    }
    assert.deepEqual(logs.find(log=>log.source==='workflow.image').usage,{inputTokens:null,outputTokens:null,totalTokens:null})
    assert.equal(logs.find(log=>log.source==='workflow.text'&&log.status==='outcome_unknown').requestId,'fixture-unknown-request')
    assert.doesNotMatch(JSON.stringify(logs),/fixture-only-key|Fixture prompt|authorization|revisedPrompt/)
    const journal=await pool.query("SELECT state,payload FROM operation_journal WHERE project_id=$1 AND operation_name='canvas.removeBackground'",[projectId])
    assert.equal(journal.rows.filter(row=>row.state==='succeeded').length,3)
    assert.equal(journal.rows.filter(row=>row.state==='outcome_unknown').length,2)
    assert.equal(journal.rows.find(row=>row.state==='succeeded').payload.usage.totalTokens,5)
    assert.ok(journal.rows.every(row=>!row.payload.resultSnapshot))
    assert.ok((await pool.query("SELECT 1 FROM agent_invocations WHERE project_id=$1 AND model=$2 AND usage->>'totalTokens'='5'",[projectId,textModel])).rowCount)
  })

  await t.test('P09-D-05 existing authentication, project isolation, history and queued revocation',async()=>{
    const before=calls.length
    const turn=await submitDirector(editor)
    assert.equal((await request(removePath,{body:{expectedRevision:document.revision}})).status,401)
    assert.equal((await remove(randomUUID(),outsider)).status,404)
    await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,editor.user.id])
    assert.equal((await remove(randomUUID(),editor)).status,404)
    await worker().runOnce(projectId)
    assert.equal(await directorState(turn.runId),'failed')
    assert.equal((await request(canvasPath,{actor:editor})).status,404)

    await expect(canvasPath,200,{actor:owner})
    assert.equal(calls.length,before)
  })
  const imageInvocations=async id=>(await pool.query(
    "SELECT id,status,model,usage,payload FROM agent_invocations WHERE project_id=$1 AND payload->'input'->>'executionId'=$2 AND payload->>'name'='workflow.d2.image.tokenbox'",[projectId,id])).rows
  await t.test('D01-A scoped sibling images dispatch once each through Canvas preflight, HTTP and the Worker',async()=>{
    modelImage.dispatchLimit=10
    env.FORGE_AI_MAX_CONCURRENT='2'
    const command=await workflowDefinition('image',true,2)
    const path=canvasPath+'/workflow-executions',body={...command,expectedCanvasRevision:document.revision}
    const fields={actor:owner,body,key:randomUUID()}
    const startCalls=calls.length
    await expect(path+'/preflight',200,{actor:owner,body})
    const foreign=(await expect('/api/v1/projects',201,{actor:outsider,body:{name:'Other D01 fixture'}})).project
    const foreignRoot='/api/v1/projects/'+foreign.id
    const foreignCanvas=await expect(foreignRoot+'/canvases',201,{actor:outsider,body:{}})
    assert.equal((await request(foreignRoot+'/canvases/'+foreignCanvas.id+'/workflow-executions',
      {actor:outsider,body:{...command,expectedCanvasRevision:foreignCanvas.revision}})).status,404)
    assert.equal((await request(path,{...fields,actor:outsider})).status,404)
    assert.equal(calls.length,startCalls)
    generationBlock={release:Promise.withResolvers()}
    let id
    try{
      id=(await expect(path,202,fields)).executionId
      await until(()=>calls.length===startCalls+2,'both Image fixture requests entered')
      const job=(await pool.query('SELECT * FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2',[projectId,id])).rows[0]
      const op=(await pool.query("SELECT i.id,i.payload->'input'->>'nodeRunId' AS node_run_id FROM agent_invocations i WHERE i.project_id=$1 AND i.payload->'input'->>'executionId'=$2",[projectId,id])).rows[0]
      await assert.rejects(new WorkflowStateRepository(pool).reserveModelDispatch(job,job.lease_owner,op.node_run_id,op.id,10,'tokenbox','image'),
        {classification:'outcome_unknown'})
      assert.equal((await request(path,fields)).data.executionId,id)
    }finally{generationBlock.release.resolve();generationBlock=undefined}
    assert.equal(await workflowState(id),'completed',JSON.stringify(await request(root+'/workflows/executions/'+id+'/nodes',{actor:owner})))
    assert.equal(calls.length-startCalls,2)
    const rows=await imageInvocations(id)
    assert.equal(rows.length,2)
    assert.deepEqual(rows.map(row=>row.payload.input.nodeId).sort(),['generate','generate-2'])
    assert.ok(rows.every(row=>row.status==='succeeded'&&row.model===imageModel&&row.usage.totalTokens===5&&row.id===row.payload.input.operationId))
    assert.equal(new Set(rows.map(row=>row.payload.input.nodeRunId)).size,2)
    assert.equal((await pool.query("SELECT 1 FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND data_type='material.image@1'",[projectId,id])).rowCount,2)
    const genericPath=root+'/workflows/executions'
    assert.equal((await request(genericPath,{actor:outsider,body:command})).status,404)
    const general=(await expect(genericPath,202,{actor:owner,body:command})).executionId
    assert.equal(await workflowState(general),'completed')
    assert.equal(calls.length-startCalls,4)
    assert.equal((await imageInvocations(general)).length,2)
  })

  await t.test('D01-A disabled, saturated and uncertain Image runs retain existing accounting and replay rules',async()=>{
    const before=calls.length
    const chargedCount=async()=>(await pool.query(`
      SELECT count(*)::int total FROM agent_invocations WHERE project_id=$1 AND payload->>'name'='workflow.d2.image.tokenbox'
        AND coalesce(payload->>'error','') NOT IN ('model_calls_disabled','model_concurrency_limit')
    `,[projectId])).rows[0].total
    const chargedBefore=await chargedCount()
    modelImage.dispatchLimit=chargedBefore+1
    env.FORGE_AI_ENABLED='false'
    const disabled=await enqueue('image',{fromCanvas:true})
    assert.equal(await workflowState(disabled.id),'failed')
    assert.equal(calls.length,before)
    assert.equal((await imageInvocations(disabled.id))[0].payload.error,'model_calls_disabled')
    env.FORGE_AI_ENABLED='true'
    env.FORGE_AI_MAX_CONCURRENT='1'
    block={entered:Promise.withResolvers(),release:Promise.withResolvers()}
    const held=adapter.image({projectId,taskId:randomUUID(),prompt:'Hold D01 fixture transport',
      reference:{bytes:png,mediaType:'image/png'}})
    try{
      await block.entered.promise
      const limited=await enqueue('image',{fromCanvas:true})
      assert.equal(await workflowState(limited.id),'failed')
      const rows=await imageInvocations(limited.id)
      assert.equal(rows.length,1)
      assert.equal(rows[0].payload.error,'model_concurrency_limit')
      assert.equal(calls.length,before+1)
    }finally{block.release.resolve();block=undefined}
    await held
    generationFailure=true
    const uncertain=await enqueue('image',{fromCanvas:true})
    assert.equal(await workflowState(uncertain.id),'outcome_unknown')
    generationFailure=false
    await close(server)
    await start()
    assert.equal((await request(uncertain.path,{actor:owner,key:uncertain.key,body:uncertain.body})).data.executionId,uncertain.id)
    const retry=await request(root+'/workflows/executions/'+uncertain.id+'/retry',
      {actor:owner,body:{expectedRevision:1,reuseSuccessfulOutputs:false}})
    assert.equal(retry.error?.code,'OUTCOME_UNKNOWN')
    const rows=await imageInvocations(uncertain.id)
    assert.equal(rows.length,1)
    assert.equal(rows[0].status,'outcome_unknown')
    assert.equal(calls.length,before+2)
  })

  await t.test('D01-B Canvas Authoring stores v2 graph and fixes text and image sources',async()=>{
    modelImage.dispatchLimit=12
    const authoring=canvasPath+'/workflow-authoring'
    const cap=await expect(authoring,200,{actor:owner})
    assert.equal(cap.enabled,true)
    assert.equal((await request(authoring,{actor:outsider})).status,404)
    const current=await expect(canvasPath,200,{actor:owner})
    const sourceId=randomUUID()
    const source={id:sourceId,projectId,documentId:canvasId,kind:'text',position:{x:20,y:40},size:{width:150,height:60},
      references:[],source:{kind:'manual'},content:{text:'Frozen authoring text',textFont:'serif',textLetterSpacing:2}}
    const seeded=await expect(canvasPath,200,{actor:owner,method:'PATCH',
      body:{expectedRevision:current.document.revision,deleteIds:[],upsert:[source]}})
    const node=(type,version,parameters)=>{
      const manifest=cap.manifests.find(m=>m.typeId===type&&m.nodeSchemaVersion===version)
      assert.ok(manifest,type)
      return {id:randomUUID(),type,nodeSchemaVersion:version,registryVersion:manifest.registryVersion,parameters}
    }
    const nodes=[node('asset.text@1',2,{}),node('asset.image@1',2,{}),
      node('ai.image.generate@1',2,{model:imageModel}),node('output.canvas@1',1,{canvasId,strategy:'history'})]
    const edge=(from,out,to,input)=>({id:randomUUID(),relationType:'data',from:{nodeId:nodes[from].id,portId:out},to:{nodeId:nodes[to].id,portId:input}})
    const edges=[edge(0,'text',2,'prompt'),edge(1,'image',2,'reference'),edge(2,'image',3,'image')]
    const draft={name:'D01 authoring fixture',nodes,edges,textObjectId:sourceId,imageObjectId:objectId,expectedCanvasRevision:seeded.document.revision}
    assert.equal((await request(authoring,{actor:owner,body:{...draft,imageObjectId:randomUUID()}})).status,422)
    const first=await expect(authoring,200,{actor:owner,body:draft,key:'d01-authoring-v1'})
    assert.equal(first.definition.revision,1)
    assert.ok(first.canvas.objects.some(object=>object.id===sourceId&&object.content.textFont==='serif'&&
      object.references.some(reference=>reference.workflowInput?.nodeId===nodes[0].id)))
    assert.deepEqual(await expect(authoring,200,{actor:owner,body:draft,key:'d01-authoring-v1'}),first)
    const next={...draft,definitionId:first.definition.id,expectedRevision:1,expectedCanvasRevision:first.canvas.document.revision}
    assert.equal((await request(authoring,{actor:owner,body:{...next,
      edges:[{...edges[0],from:{nodeId:nodes[1].id,portId:'image'}},...edges.slice(1)]}})).status,422)
    const disconnected=await expect(authoring,200,{actor:owner,body:{...next,edges:edges.filter((_,i)=>i!==1)}})
    assert.equal(disconnected.definition.revision,2)
    const promptOnly={definitionId:first.definition.id,definitionRevision:2,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[],
      expectedCanvasRevision:disconnected.canvas.document.revision}
    const beforePreflight=calls.length
    const preflight=await expect(canvasPath+'/workflow-executions/preflight',200,{actor:owner,body:promptOnly})
    assert.equal(preflight.definitionRevision,2)
    assert.equal(preflight.dispatch.generatorCount,1)
    assert.equal(calls.length,beforePreflight)
    const {expectedCanvasRevision:_,...unbound}=promptOnly
    assert.equal((await request(root+'/workflows/executions',{actor:owner,body:unbound})).status,422)
    const second=await expect(authoring,200,{actor:owner,body:{...next,name:'D01 v3',expectedRevision:2,
      expectedCanvasRevision:disconnected.canvas.document.revision}})
    assert.equal(second.definition.revision,3)
    const command={definitionId:first.definition.id,definitionRevision:3,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[],
      expectedCanvasRevision:second.canvas.document.revision}
    assert.equal((await request(canvasPath+'/workflow-executions/preflight',{actor:owner,body:{...command,expectedCanvasRevision:first.canvas.document.revision}})).status,409)
    await expect(canvasPath+'/workflow-executions/preflight',200,{actor:owner,body:command})
    const id=(await expect(canvasPath+'/workflow-executions',202,{actor:owner,body:command})).executionId
    assert.equal(await workflowState(id),'completed')
    const snap=(await pool.query('SELECT payload FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[projectId,id])).rows[0].payload
    const textInput=snap.canvasInputs.find(input=>input.nodeId===nodes[0].id)
    const imageInput=snap.canvasInputs.find(input=>input.nodeId===nodes[1].id)
    assert.equal(textInput.value,'Frozen authoring text')
    assert.equal(imageInput.value.materialId,seeded.objects.find(object=>object.id===objectId).content.material.id)
    assert.equal((await imageInvocations(id)).length,1)
    const savedCanvas=await expect(canvasPath,200,{actor:owner})
    const savedSource=savedCanvas.objects.find(object=>object.id===sourceId)
    assert.equal(savedSource.content.textLetterSpacing,2)
    await expect(canvasPath,200,{actor:owner,method:'PATCH',body:{expectedRevision:savedCanvas.document.revision,deleteIds:[],
      upsert:[{...savedSource,content:{...savedSource.content,text:'Edited after the Run'}}]}})
    const frozen=(await pool.query('SELECT payload FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[projectId,id])).rows[0].payload
    assert.deepEqual(frozen,snap)
  })

  await t.test('D01-C independent sinks recover committed outputs after interrupted projection and detect a changed target',async t=>{
    env.FORGE_AI_MAX_CONCURRENT='2'
    const authoring=canvasPath+'/workflow-authoring'
    const cap=await expect(authoring,200,{actor:owner})
    const current=await expect(canvasPath,200,{actor:owner})
    const targetId=randomUUID()
    const target={...current.objects.find(o=>o.id===objectId),id:targetId,references:[]}
    const seeded=await expect(canvasPath,200,{actor:owner,method:'PATCH',
      body:{expectedRevision:current.document.revision,deleteIds:[],upsert:[target]}})
    const node=(type,version,parameters)=>{
      const manifest=cap.manifests.find(m=>m.typeId===type&&m.nodeSchemaVersion===version)
      assert.ok(manifest,type)
      return {id:randomUUID(),type,nodeSchemaVersion:version,registryVersion:manifest.registryVersion,parameters}
    }
    const bound=seeded.objects.find(o=>o.id===targetId)
    const nodes=[node('asset.text@1',1,{text:'D01 C fixture'}),node('asset.image@1',2,{}),
      node('ai.image.generate@1',2,{model:imageModel}),node('ai.image.generate@1',2,{model:imageModel}),
      node('output.canvas@1',1,{canvasId,strategy:'auto'}),
      node('output.canvas@1',1,{canvasId,strategy:'history'}),
      node('output.canvas@1',1,{canvasId,strategy:'target',targetId,targetRevision:bound.revision})]
    const edge=(from,out,to,input)=>({id:randomUUID(),relationType:'data',from:{nodeId:nodes[from].id,portId:out},to:{nodeId:nodes[to].id,portId:input}})
    const edges=[edge(0,'text',2,'prompt'),edge(1,'image',2,'reference'),edge(0,'text',3,'prompt'),
      edge(2,'image',3,'reference'),edge(2,'image',4,'image'),edge(3,'image',5,'image'),edge(3,'image',6,'image')]
    const saved=await expect(authoring,200,{actor:owner,body:{
      name:'D01 two generators and three sinks',nodes,edges,imageObjectId:objectId,expectedCanvasRevision:seeded.document.revision}})
    const body={definitionId:saved.definition.id,definitionRevision:saved.definition.revision,scope:{kind:'all',nodeIds:[]},inputs:[],
      modelOverrides:[],expectedCanvasRevision:saved.canvas.document.revision}
    const gate=Promise.withResolvers(), release=Promise.withResolvers()
    const finalize=WorkflowStateRepository.prototype.finalize
    const before=calls.length
    let id
    WorkflowStateRepository.prototype.finalize=async function(job,workerId,status){
      await finalize.call(this,job,workerId,status)
      if(status==='succeeded'&&job.project_id===projectId){
        gate.resolve(job.execution_id)
        await release.promise
        throw new WorkflowLeaseLost()
      }
    }
    try{
      id=(await expect(canvasPath+'/workflow-executions',202,{actor:owner,body})).executionId
      assert.equal(await Promise.race([gate.promise,delay(5000).then(()=>null)]),id)
      const pending=await expect(canvasPath+'/workflow-executions/'+id+'/projection',200,{actor:owner})
      assert.ok(pending.items.every(item=>item.status==='pending'&&item.outputId))
      const after=await expect(canvasPath,200,{actor:owner})
      const edited=after.objects.find(o=>o.id===targetId)
      const deleted=await expect(canvasPath,200,{actor:owner,method:'PATCH',body:{expectedRevision:after.document.revision,
        deleteIds:[targetId],upsert:[]}})
      const restored=await expect(canvasPath,200,{actor:owner,method:'PATCH',body:{expectedRevision:deleted.document.revision,
        deleteIds:[],upsert:[{...edited,position:{...edited.position,x:edited.position.x+50}}]}})
      const recreated=restored.objects.find(o=>o.id===targetId)
      assert.equal(recreated.revision,bound.revision)
      assert.equal(recreated.content.projectionLifetime,undefined)
    }finally{
      WorkflowStateRepository.prototype.finalize=finalize
      release.resolve()
    }
    const path=canvasPath+'/workflow-executions/'+id+'/projection'
    const recovered=await until(async()=>{
      const state=await expect(path,200,{actor:owner})
      return state.items.every(item=>item.status!=='pending')?state:null
    },'all sink recovery decisions')
    const [auto,history,conflict]=nodes.slice(4).map(node=>recovered.items.find(item=>item.sinkNodeId===node.id))
    assert.deepEqual([auto.status,history.status,conflict.status],['projected','history','conflict'])
    assert.notEqual(auto.outputId,history.outputId)
    assert.equal(history.outputId,conflict.outputId)
    const images=await imageInvocations(id)
    assert.equal(images.length,2)
    assert.equal(auto.sourceNodeRunId,images.find(row=>row.payload.input.nodeId===nodes[2].id).payload.input.nodeRunId)
    assert.equal(history.sourceNodeRunId,images.find(row=>row.payload.input.nodeId===nodes[3].id).payload.input.nodeRunId)
    const refreshed=await expect(canvasPath,200,{actor:owner})
    assert.ok(refreshed.objects.some(o=>o.id===auto.objectId&&o.source.workflowExecutionId===id))
    assert.equal(refreshed.objects.find(o=>o.id===targetId).position.x,bound.position.x+50)
    const replay=await expect(path,200,{actor:owner,body:{sinkNodeId:auto.sinkNodeId}})
    assert.equal(replay.objectId,auto.objectId)
    assert.equal((await request(path,{actor:owner,body:{sinkNodeId:conflict.sinkNodeId}})).status,409)
    assert.equal((await request(path,{actor:outsider})).status,404)
    assert.equal(calls.length-before,2)
    assert.equal((await imageInvocations(id)).length,2)
    const currentTarget=refreshed.objects.find(o=>o.id===targetId)
    const nextNodes=nodes.map(node=>node.id===nodes[6].id
      ?{...node,parameters:{...node.parameters,targetRevision:currentTarget.revision}}:node)
    const next=await expect(authoring,200,{actor:owner,body:{name:saved.definition.name,nodes:nextNodes,edges,imageObjectId:objectId,
      definitionId:saved.definition.id,expectedRevision:saved.definition.revision,expectedCanvasRevision:refreshed.document.revision}})
    const nextCommand={...body,definitionRevision:next.definition.revision,expectedCanvasRevision:next.canvas.document.revision}
    const nextId=(await expect(canvasPath+'/workflow-executions',202,{actor:owner,body:nextCommand})).executionId
    assert.equal(await workflowState(nextId),'completed')
    const written=await until(async()=>{
      const state=await expect(canvasPath,200,{actor:owner})
      return state.objects.find(object=>object.id===targetId&&object.source.workflowExecutionId===nextId)
    },'new run updated the same target')
    assert.notEqual(written.content.workflowOutput.outputId,history.outputId)
    const oldSlots=(await pool.query('SELECT output_id FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2',[projectId,id])).rows
    assert.ok(oldSlots.some(slot=>slot.output_id===history.outputId))
    assert.ok(oldSlots.some(slot=>slot.output_id===auto.outputId))
    assert.equal((await imageInvocations(nextId)).length,2)
    assert.equal(calls.length-before,4)
    await t.test('D03-D selects an existing verified image and retains its Material reference',async()=>{
      const {id:planId}=await expect(root+'/production-plans',201,{actor:owner,body:{title:'Image result Fixture'}})
      const plan=root+'/production-plans/'+planId
      const taskId=randomUUID()
      const task={id:taskId,kind:'workflow',phase:'production',title:'Select image',instructions:'',required:true,dependsOn:[],
        workflowRef:{definitionId:saved.definition.id,revision:saved.definition.revision}}
      await expect(plan+'/draft',200,{actor:owner,method:'PATCH',body:{
        expectedDraftVersion:1,title:'Image result Fixture',brief:{intentText:'Select the existing image',fields:{},materialIds:[]},tasks:[task],
      }})
      await expect(plan+'/brief',200,{actor:owner,body:{expectedDraftVersion:2}})
      await expect(plan+'/revisions',201,{actor:owner,body:{expectedDraftVersion:3}})
      // Fixture-only provenance setup for a completed D01 Canvas Run. No production route associates free Runs.
      await pool.query(`INSERT INTO production_task_executions
        (project_id,plan_id,plan_revision,task_id,execution_id,task_run_id,workflow_definition_id,workflow_revision,actor_id,created_at)
        SELECT project_id,$2,1,$3,id,task_run_id,workflow_definition_id,workflow_revision,$4,created_at
        FROM workflow_executions WHERE project_id=$1 AND id=$5`,[projectId,planId,taskId,owner.user.id,id])
      const scope=plan+'/revisions/1/tasks/'+taskId+'/results'
      const candidates=await expect(scope,200,{actor:owner})
      const candidate=candidates.items.find(item=>item.outputId===auto.outputId)
      assert.ok(candidate?.preview.image&&candidate.materialId)
      assert.equal((await sharp(Buffer.from(candidate.preview.image,'base64')).metadata()).format,'webp')
      const {rows:[medium]}=await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',
        [projectId,candidate.materialId])
      const blobKey='/fixture-bucket/'+medium.storage_key
      const bytes=objectStore.get(blobKey)
      assert.ok(bytes)
      const input={expectedRevision:0,choices:[{outputId:candidate.outputId,role:'primary'}]}
      objectStore.delete(blobKey)
      try{await expect(scope+'/selection',422,{actor:owner,body:input})}
      finally{objectStore.set(blobKey,bytes)}
      const countBefore=(await pool.query('SELECT count(*)::int n FROM asset_versions WHERE project_id=$1',[projectId])).rows[0].n
      await expect(scope+'/selection',200,{actor:owner,body:input})
      await expect(scope+'/selection',200,{actor:owner,body:{expectedRevision:1,choices:[]}})
      const {rows:[pin]}=await pool.query(`SELECT payload FROM material_references WHERE project_id=$1 AND material_id=$2
        AND owner_type='production_task_result_selection' AND owner_id=$3`,[projectId,candidate.materialId,planId])
      assert.equal(pin.payload.selectionRevision,1)
      await pool.query(`DELETE FROM material_references WHERE project_id=$1 AND material_id=$2
        AND owner_type='production_task_result_selection' AND owner_id=$3 AND payload->>'outputId'=$4`,
      [projectId,candidate.materialId,planId,candidate.outputId])
      const referenceMigration=await readFile(new URL('../server/src/persistence/migrations/048_production_task_review_material_references.sql',import.meta.url),'utf8')
      await pool.query(referenceMigration)
      await pool.query(referenceMigration)
      const backfilled=await pool.query(`SELECT payload FROM material_references WHERE project_id=$1 AND material_id=$2
        AND owner_type='production_task_result_selection' AND owner_id=$3 AND payload->>'outputId'=$4`,
      [projectId,candidate.materialId,planId,candidate.outputId])
      assert.equal(backfilled.rowCount,1)
      assert.equal(backfilled.rows[0].payload.selectionRevision,1)
      await expect(root+'/storage/materials/'+candidate.materialId,409,{actor:owner,method:'DELETE',body:{}})
      assert.equal((await pool.query('SELECT count(*)::int n FROM asset_versions WHERE project_id=$1',[projectId])).rows[0].n,countBefore)
      assert.equal(calls.length-before,4)
      assert.deepEqual(objectStore.get(blobKey),bytes)
    })

  })


  await t.test('Canvas image variants are placed and replace their own placeholders',async()=>{
    modelImage.dispatchLimit=100
    env.FORGE_AI_MAX_CONCURRENT='2'
    const {manifests}=await expect(root+'/workflows/node-manifests',200,{actor:owner})
    const node=(id,type,schema,parameters)=>{
      const manifest=manifests.find(item=>item.typeId===type&&item.nodeSchemaVersion===schema&&item.executable)
      assert.ok(manifest)
      return {id,type,nodeSchemaVersion:schema,registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs,parameters}
    }
    const edge=(source,output,target,input)=>({id:randomUUID(),relationType:'data',from:{nodeId:source,portId:output},to:{nodeId:target,portId:input}})
    const prompt=(id,text)=>node(id,'asset.text@1',1,{text})
    const image=(id,version)=>node(id,'ai.image.generate@1',version,{model:imageModel})
    const definitions=root+'/workflows/definitions'
    const input={schemaVersion:2,name:'Canvas image variants',nodes:[prompt('prompt','Base image'),image('base',1)],
      edges:[edge('prompt','text','base','prompt')],placeOnCanvas:true}
    const create={actor:owner,body:input,key:randomUUID()}
    const created=await expect(definitions,201,create)
    assert.equal(created.canvasId,canvasId)
    assert.equal((await expect(definitions,201,create)).id,created.id)
    const variants=['water','fire','wind']
    const updated=await expect(definitions+'/'+created.id,200,{actor:owner,method:'PATCH',body:{...input,expectedRevision:created.revision,
      nodes:[...created.nodes,...variants.flatMap(id=>[prompt(id+'-prompt','Make a '+id+' variant'),image(id,2)])],
      edges:[...created.edges,...variants.flatMap(id=>[edge(id+'-prompt','text',id,'prompt'),edge('base','image',id,'reference')])],placeOnCanvas:canvasId}})
    assert.equal(updated.canvasId,canvasId)
    const before=await expect(canvasPath,200,{actor:owner})
    const find=(canvas,id)=>canvas.objects.find(object=>object.content?.workflowBinding?.workflowDefinitionId===created.id&&
      object.content.workflowBinding.nodeId===id)
    const base=find(before,'base'),water=find(before,'water')
    assert.equal(base.kind,'text')
    assert.equal(water.kind,'text')
    assert.equal(water.content.workflowBinding.definitionRevision,updated.revision)
    assert.ok(water.position.x>base.position.x)
    const callCount=calls.length
    const body={definitionId:created.id,definitionRevision:updated.revision,scope:{kind:'all',nodeIds:[]},
      inputs:[],modelOverrides:[],expectedCanvasRevision:before.document.revision}
    await expect(canvasPath+'/workflow-executions/preflight',200,{actor:owner,body})
    const {executionId}=await expect(canvasPath+'/workflow-executions',202,{actor:owner,body})
    const terminal=await workflowState(executionId)
    assert.equal(terminal,'completed',terminal==='completed'?undefined:
      JSON.stringify(await request(root+'/workflows/executions/'+executionId+'/nodes',{actor:owner})))
    assert.deepEqual(calls.slice(callCount).map(url=>url.split('/').at(-1)),['generations','edits','edits','edits'])
    const after=await expect(canvasPath,200,{actor:owner})
    for(const id of ['base',...variants]){
      const old=find(before,id)
      const object=find(after,id)
      assert.equal(object.kind,'image')
      assert.equal(object.id,old.id)
      assert.deepEqual(object.position,old.position)
      assert.equal(object.size.width,old.size.width)
      assert.equal(object.size.height,old.size.width)
      assert.ok(object.content.material.id)
      assert.equal(object.content.text,undefined)
      assert.equal(object.source.workflowExecutionId,executionId)
      await expect(root+'/storage/materials/'+object.content.material.id+'/preview',200,{actor:owner})
    }
    assert.equal(find(after,'water-prompt').kind,'text')
  })

})
