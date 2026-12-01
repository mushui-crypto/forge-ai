import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {DirectorService} from '../server/src/modules/agent-runtime/director.ts'
import {createForgeServer} from '../server/src/index.ts'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {fork,execFileSync} from 'node:child_process'
import {createServer} from 'node:net'
import sharp from 'sharp'
import {once} from 'node:events'
import {SkillModelAuthorizations} from '../server/src/modules/asset-skills/model-authorizations.ts'

test('Skill reserves each call before provider access and waits for an outcome receipt',async()=>{
  const gate=new SkillModelAuthorizations(),signal=new AbortController(),calls=[]
  const result=gate.call('vision','fixture',6000,signal.signal,async()=>{calls.push(1);return {requestId:'fixture',usage:null}})
  const [event]=gate.events
  assert.equal(event.status,'pending')
  gate.acknowledge(event.id,'succeeded')
  assert.deepEqual(calls,[])
  gate.acknowledge(event.id,'pending')
  await until(()=>gate.events[0]?.status==='succeeded','result published')
  assert.deepEqual(calls,[1])
  gate.acknowledge(event.id,'succeeded')
  assert.equal((await result).requestId,'fixture')
  const abandoned=gate.call('image','fixture',0,signal.signal,()=>assert.fail('unapproved dispatch'))
  signal.abort()
  await assert.rejects(abandoned)
  assert.deepEqual(gate.events,[])
})

test('production single-item batch records one authorized attempt, honors zero budget and protects approved output',{timeout:120000},async t=>{
  const f=await executionFixture()
  let server
  t.after(async()=>{if(server?.listening){await new Promise(resolve=>server.close(resolve));await server.waitForWorkerShutdown()}await f.close()})
  const owner=f.actors.owner,config={environment:'test',corsOrigins:new Set(["http://localhost:5173"]),maxBodyBytes:262144,apiOnly:false,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
  const canvas=(await f.call(owner,f.root+'/canvases','POST',{})).data
  const creation=JSON.parse(await readFile(new URL('../docs/architecture/pp-01/cases.json',import.meta.url),'utf8')).A
  const path=f.root+'/production-plans/canvas/'+canvas.id
  const response=await f.call(owner,path,'POST',{action:'create',plan:creation,source:'隔离的制作任务'})
  assert.equal(response.status,200,JSON.stringify(response.error))
  const [plan]=(await f.call(owner,path)).data.plans
  const task=plan.draft.tasks.find(task=>!task.dependsOn.length)
  const root=f.root+'/production-plans/'+plan.id
  const brief=await f.call(owner,root+'/brief','POST',{expectedDraftVersion:plan.draft_version})
  assert.equal(brief.status,200)
  assert.equal((await f.call(owner,root+'/revisions','POST',{expectedDraftVersion:brief.data.draftVersion})).status,201)
  const batchPath=root+'/revisions/1/batches'
  let calls=0,mode='artifact',pinned,holdProvider
  const bytes=await sharp({create:{width:32,height:32,channels:4,background:'red'}}).png().toBuffer()
  Object.assign(process.env,{FORGE_S3_ENDPOINT:'http://127.0.0.1:9000',FORGE_S3_REGION:'us-east-1',FORGE_S3_BUCKET:'forge-pp-v11-test',
    FORGE_S3_ACCESS_KEY_ID:'forge-local-s3',FORGE_S3_SECRET_ACCESS_KEY:'forge-local-only-secret',FORGE_S3_FORCE_PATH_STYLE:'true'})
  function step(tool,input,dependsOn){return {title:tool,tool,input:JSON.stringify(input),dependsOn,expectedOutput:'已保存',completionCriteria:'可读取'}}

  const provider={async image(input){
    await input.beforeDispatch()
    calls++
    return {bytes,modelId:'fixture-image',usage:{totalTokens:null},requestId:'local-image',revisedPrompt:null}
  },async structuredStreaming(input){
    await input.beforeDispatch()
    calls++
    if(holdProvider)await holdProvider()
    if(input.source==='director.reply')return {requestId:'receipt',usage:{modelId:'fixture'},result:{image:mode==='image'?1:0,text:mode==='text'?1:0,candidates:0,next:'none'}}
    if(mode!=='artifact'){
      const [tool,args]=mode==='text'?['canvas_object.create_text',{documentId:canvas.id,text:'下游说明',x:10,y:10,width:200,height:90}]:
        mode==='image'?['canvas_object.generate_image',{documentId:canvas.id,prompt:'角色立绘',name:'立绘'}]:
        ['asset_skill.execute',{skill:'character-layer-separation',source_asset_id:pinned.asset.id,source_asset_version_id:pinned.version.id,canvas_id:canvas.id,intent:'分层'}]
      return {requestId:'plan',usage:{modelId:'fixture'},result:{mode:'execute',message:'执行制作',steps:[step('project_context.get',{},[]),step(tool,args,[0])]}}
    }
    return {requestId:'local-test',usage:{modelId:'fixture',totalTokens:2,inputTokens:1,outputTokens:1},
      result:{mode:'reply',intent:'design',message:'# 规格\n完成',artifact:{type:'production',title:'规格',summary:'规格正文'},steps:[]}}
  }}
  process.env.FORGE_PRODUCTION_BATCH_ENABLED='true'
  t.after(()=>delete process.env.FORGE_PRODUCTION_BATCH_ENABLED)
  const workflowCalls=[]
  process.env.FORGE_WORKFLOW_TEXT_ENABLED='true'
  const textProvider={async generateText(args){workflowCalls.push(args);return {text:'固定版本生成的上游正文',requestId:'workflow-fixture',model:args.model,usage:{inputTokens:3,outputTokens:5,totalTokens:8}}}}
  server=createForgeServer(config,f.pool,{projectId:f.projectId,provider:textProvider},provider)
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  config.corsOrigins.add(origin)
  async function call(path,body,key=crypto.randomUUID()){
    const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{origin,cookie:owner.cookie,'x-csrf-token':owner.csrfToken,'idempotency-key':key,'content-type':'application/json'},body:body&&JSON.stringify(body)})
    const envelope=await response.json()
    assert.ok(response.ok,JSON.stringify(envelope.error))
    return envelope.data
  }
  async function run(limit){
    const key=crypto.randomUUID(),body={taskIds:[task.id],budget:{modelCalls:limit,images:mode==='image'?1:0,outputTokens:64000}}
    const batch=await call(batchPath+'/prepare',body,key)
    assert.equal(batch.cost,null)
    assert.equal((await call(batchPath+'/prepare',body,key)).id,batch.id)
    await call(batchPath+'/'+batch.id+'/control',{action:'start'})
    return until(async()=>{const entry=(await call(batchPath)).batches.find(b=>b.id===batch.id)
      return ['waiting_review','succeeded','failed','unknown'].includes(entry.items[0].state)&&entry.items[0]},'batch run finished',35000)
  }
  const batchSessions=[]
  const submit=DirectorService.prototype.submit
  t.mock.method(DirectorService.prototype,'submit',function(input){
    if(input.productionBatch)batchSessions.push(input.session)
    return submit.call(this,input)
  })
  const item=await run(1)
  assert.equal(item.state,'waiting_review')
  assert.ok(batchSessions.length>0)
  for(const session of batchSessions){
    assert.deepEqual(Object.keys(session).sort(),['id','tokenHash','userId'])
    assert.equal(session.userId,owner.user.id)
  }
  assert.equal(calls,1)
  const scope=root+'/revisions/1/tasks/'+task.id+'/results'
  const [output]=(await call(scope)).items
  await call(scope+'/review',{decision:'approve',expectedRevision:0,choices:[{outputId:output.outputId,role:'primary'}]})
  await run(0)
  assert.equal(calls,1)
  const state=(await call(path)).plans[0].results[task.id]
  assert.equal(state.primary.outputId,output.outputId)
  assert.equal(state.attempts.length,2)
  const denied=state.attempts.find(attempt=>attempt.runId!==item.taskRunId)
  assert.equal(denied.state,'failed')
  for(mode of ['text','image','skill']){
    if(mode==='skill'){
      const socket=createServer()
      socket.listen(0,'127.0.0.1');await once(socket,'listening')
      const port=socket.address().port
      await new Promise(resolve=>socket.close(resolve))
      const token=crypto.randomUUID()
      process.env.FORGE_ASSET_WORKER_URL='http://127.0.0.1:'+port
      process.env.FORGE_ASSET_WORKER_TOKEN=token
      const child=fork(new URL('./lib/pp-v11-skill-worker.mjs',import.meta.url),[],{stdio:'pipe',env:{
        PATH:process.env.PATH,NODE_ENV:'test',FORGE_ASSET_WORKER_PORT:String(port),FORGE_ASSET_WORKER_TOKEN:token,
        FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://skill-fixture.invalid',TOKENBOX_LLM_MODEL_ID:'fixture',TOKENBOX_LLM_API_KEY:'local-test'}})
      t.after(()=>{child.kill()})
      await until(async()=>fetch(process.env.FORGE_ASSET_WORKER_URL+'/health',{headers:{authorization:'Bearer '+token}}).then(r=>r.ok).catch(()=>false),'skill worker online')
    }
    const executed=await run(8)
    assert.ok(['succeeded','waiting_review'].includes(executed.state),JSON.stringify(executed))
    const candidates=(await call(scope)).items
    const candidate=candidates.find(c=>c.taskRunId===executed.taskRunId)
    assert.equal(candidate?.sourceKind,{text:'canvas_text',image:'canvas_image',skill:'asset_version'}[mode],JSON.stringify(candidates))
    if(mode==='image'){
      pinned=await call(f.root+'/assets',{name:'角色参考',type:'角色',materialId:candidate.materialId,source:{kind:'task',
        taskId:(await f.pool.query('SELECT task_id FROM task_runs WHERE project_id=$1 AND id=$2',[f.projectId,executed.taskRunId])).rows[0].task_id,taskRunId:executed.taskRunId},
        specification:{usage:'分层',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}})
      const current=(await call(path)).plans[0]
      await call(path,{action:'patch',planId:plan.id,expectedDraftVersion:current.draft_version,pin:{taskId:task.id,assetId:pinned.asset.id,versionId:pinned.version.id}})
    }
    const previous=(await call(path)).plans[0].results[task.id]
    assert.equal(previous.primary.outputId,output.outputId)
    await call(scope+'/review',{decision:'reject',expectedRevision:previous.reviewRevision,outputId:candidate.outputId})
    assert.equal((await call(path)).plans[0].results[task.id].primary.outputId,output.outputId)
    if(mode==='skill'){
      const invocations=await f.pool.query(`SELECT status,payload FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 AND payload->>'name'='asset.skill.vision'`,[f.projectId,executed.taskRunId])
      assert.equal(invocations.rowCount,2)
      assert.ok(invocations.rows.every(i=>i.status==='succeeded'&&i.payload.usage.totalTokens===40))
    }
  }
  if(process.env.FORGE_V11_BROWSER==='true'){
    const browser=await openChrome()
    try{
      await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false})
      for(const cookie of owner.cookie.split('; ')){
        const sep=cookie.indexOf('=')
        await browser.call('Network.setCookie',{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:origin})
      }
      await browser.navigate(origin+'/?view=canvas&project='+f.projectId+'&canvas='+canvas.id)
      await browser.wait("!!document.querySelector('.pp-card-commands .pp-task-toggle')",'selectable published tasks')
      const checkbox='.pp-card-commands .pp-task-toggle'
      await browser.evaluate(`document.querySelector('${checkbox}').focus();true`)
      await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32})
      await browser.call('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32})
      await browser.activate('预检所选任务')
      await browser.wait("!!document.querySelector('.pp-batch-panel fieldset')",'production controls')
      assert.equal(await browser.evaluate("document.querySelectorAll('.pp-batch-panel .pp-task-toggle[aria-pressed=true]').length"),1)
      await browser.evaluate("document.querySelector('.pp-batch-panel [role=combobox]').focus();true")
      for(const key of ['Enter','End','Enter']){
        const code={Enter:13,End:35}[key]
        await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:code})
        await browser.call('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code})
        if(key==='Enter' && !await browser.evaluate("document.querySelector('.pp-batch-panel [role=combobox]').textContent.trim()==='2'"))
          await browser.wait("document.activeElement?.getAttribute('role')==='option'",'keyboard menu open')
        if(key==='End')await browser.wait("document.activeElement?.textContent.trim()==='2'",'keyboard last option focus')
      }
      await browser.wait("document.querySelector('.pp-batch-panel [role=combobox]').textContent.trim()==='2'",'keyboard concurrency change')
      await browser.capture('batch-desktop',process.env.FORGE_V11_EVIDENCE_DIR,'.pp-batch-panel')
      await browser.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
      await browser.capture('batch-390',process.env.FORGE_V11_EVIDENCE_DIR,'.pp-batch-panel')
      assert.equal(await browser.evaluate("document.querySelector('.pp-batch-panel').scrollWidth<=document.querySelector('.pp-batch-panel').clientWidth"),true)
      assert.deepEqual(browser.errors,[])
    }catch(error){console.error(error.message,await browser.evaluate("document.activeElement?.outerHTML?.slice(0,600)"));throw error}finally{await browser.close()}
  }

  const canvasRoute=f.root+'/canvases/'+canvas.id
  const planBeforeArchive=(await call(path)).plans.find(entry=>entry.id===plan.id)
  const versionRoute=f.root+'/assets/'+pinned.asset.id+'/versions/'+pinned.version.id
  const [historicalResults,historicalVersion,historicalMaterials]=await Promise.all([
    call(scope),call(versionRoute),call(versionRoute+'/materials'),
  ])
  const patchCanvas=async planEdit=>{
    const before=await call(canvasRoute)
    const response=await fetch(origin+canvasRoute,{method:'PATCH',
      headers:{origin,cookie:owner.cookie,'x-csrf-token':owner.csrfToken,'idempotency-key':crypto.randomUUID(),'content-type':'application/json'},
      body:JSON.stringify({expectedRevision:before.document.revision,upsert:[],deleteIds:[],planEdit})})
    const envelope=await response.json()
    assert.equal(response.status,200,JSON.stringify(envelope.error))
    return envelope.data.planInverse
  }
  const assertHistory=async()=>{
    assert.deepEqual(await call(scope),historicalResults)
    assert.deepEqual(await call(versionRoute),historicalVersion)
    assert.deepEqual(await call(versionRoute+'/materials'),historicalMaterials)
  }
  const inverse=await patchCanvas({plans:[{id:plan.id,version:planBeforeArchive.draft_version,remove:true}]})
  assert.ok(!(await call(path)).plans.some(entry=>entry.id===plan.id))
  await assertHistory()
  const redo=await patchCanvas({inverse})
  const restored=(await call(path)).plans.find(entry=>entry.id===plan.id)
  assert.deepEqual(restored.draft,planBeforeArchive.draft)
  await assertHistory()
  const afterRedo=await patchCanvas({inverse:redo})
  await assertHistory()
  if(process.env.FORGE_PP12F_COMPAT_IMAGE){
    const image='forge-ai:1fe0b2a1fa51-archive-compat'
    const name='forge-pp12f-compat-'+crypto.randomUUID()
    const db=new URL(process.env.DATABASE_URL_TEST)
    assert.equal(db.hostname,'127.0.0.1')
    db.hostname='host.docker.internal'
    db.pathname='/'+f.database
    const environment={NODE_ENV:'test',HOST:'0.0.0.0',PORT:'4173',
      FORGE_AGENT_RUNTIME_ENABLED:'false',FORGE_AI_ENABLED:'false',DATABASE_URL:db.toString(),
      FORGE_S3_ENDPOINT:'http://host.docker.internal:9000',FORGE_S3_REGION:'us-east-1',
      FORGE_S3_BUCKET:'forge-pp-v11-test',FORGE_S3_ACCESS_KEY_ID:'forge-local-s3',
      FORGE_S3_SECRET_ACCESS_KEY:'forge-local-only-secret',FORGE_S3_FORCE_PATH_STYLE:'true'}
    execFileSync('docker',['run','--detach','--platform','linux/amd64','--name',name,
      '--publish','127.0.0.1::4173',...Object.keys(environment).flatMap(key=>['--env',key]),
      '--entrypoint','node',image,'--experimental-strip-types','server/src/index.ts'],
      {env:{...process.env,...environment},stdio:['ignore','pipe','pipe']})
    const browser=await openChrome()
    try{
      const address=execFileSync('docker',['port',name,'4173/tcp'],{encoding:'utf8'}).trim()
      assert.match(address,/^127\.0\.0\.1:\d+$/)
      const compatOrigin='http://'+address
      await until(async()=>fetch(compatOrigin+'/api/v1/health').then(r=>r.ok).catch(()=>false),'compatible image startup',60000)
      for(const cookie of owner.cookie.split('; ')){
        const sep=cookie.indexOf('=')
        await browser.call('Network.setCookie',{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:compatOrigin})
      }
      await browser.navigate(compatOrigin+'/?view=canvas&project='+f.projectId+'&canvas='+canvas.id)
      await browser.wait("!!document.querySelector('.canvas-stage-scroll')&&!document.querySelector('.pp-stage')",'archived plan hidden in compatible image')
      const api=async(route,body)=>browser.evaluate(`(async()=>{const response=await fetch(${JSON.stringify(route)},${JSON.stringify(body?{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':owner.csrfToken,'idempotency-key':crypto.randomUUID()},body:JSON.stringify(body),
      }:undefined)});return {status:response.status,data:(await response.json()).data}})()`)
      assert.deepEqual((await api(path)).data.plans,[])
      assert.deepEqual((await api(scope)).data,historicalResults)
      assert.deepEqual((await api(versionRoute)).data,historicalVersion)
      assert.deepEqual((await api(versionRoute+'/materials')).data,historicalMaterials)
      assert.equal((await api(path,{action:'patch',planId:plan.id,expectedDraftVersion:planBeforeArchive.draft_version,ops:[]})).status,404)
      console.log('PASS exact compatible image: archived Canvas, historical results, AssetVersion and Material')
    }finally{await browser.close();execFileSync('docker',['rm','-f',name],{stdio:'ignore'})}
    await assertHistory()
  }
  await patchCanvas({inverse:afterRedo})
  mode='artifact'
  let releaseProvider, entered=false
  const hold=new Promise(resolve=>{releaseProvider=resolve})
  holdProvider=async()=>{entered=true;await hold}
  const running=run(1)
  try{
    await until(()=>entered,'fixture attempt entered provider')
    const current=(await call(path)).plans.find(entry=>entry.id===plan.id)
    await patchCanvas({plans:[{id:plan.id,version:current.draft_version,remove:true}]})
  }finally{holdProvider=undefined;releaseProvider()}
  await running
  assert.ok(!(await call(path)).plans.some(entry=>entry.id===plan.id))
  const afterRun=await call(scope)
  for(const output of historicalResults.items)assert.deepEqual(afterRun.items.find(item=>item.outputId===output.outputId),output)
  const archived=(await f.pool.query('SELECT archived_at FROM production_plans WHERE project_id=$1 AND id=$2',[f.projectId,plan.id])).rows[0]
  assert.ok(archived.archived_at)


  mode='artifact'
  const {createD2TextRuntime}=await import('../server/src/modules/workflow-runtime/d2-text.ts')
  const {textTemplateDefinition}=await import('../server/src/modules/workflow-runtime/text-template.ts')
  const policy={projectId:f.projectId,model:'gpt-6.1-sol',dispatchLimit:4,maxPromptBytes:8192,maxOutputTokens:256,timeoutMs:5000}
  const runtime=createD2TextRuntime(textProvider,policy,'stub')
  const definition=await call(f.root+'/workflows/definitions',textTemplateDefinition({...policy,registry:runtime.registry,simulation:true},'生成规格'))
  const second=await call(path,{action:'create',plan:{...creation,title:'跨阶段计划',tasks:creation.tasks.slice(0,2).map((t,i)=>({...t,groupKey:'g'+(i+1)}))},source:'固定 Workflow 与下游 Agent'})
  const secondPlan=(await call(path)).plans.find(p=>p.id===second.planId)
  const [parent,child]=secondPlan.draft.tasks
  const updated=await call(path,{action:'patch',planId:second.planId,expectedDraftVersion:secondPlan.draft_version,
    workflow:{taskId:parent.id,reference:{definitionId:definition.id,revision:1}}})
  const secondRoot=f.root+'/production-plans/'+second.planId
  const revision=await call(secondRoot+'/brief',{expectedDraftVersion:updated.draftVersion})
  await call(secondRoot+'/revisions',{expectedDraftVersion:revision.draftVersion})
  const scope2=secondRoot+'/revisions/1',path2=scope2+'/batches'
  const outside=await call(path2+'/prepare',{taskIds:[child.id],budget:{modelCalls:1,images:0,outputTokens:64000}})
  await call(path2+'/'+outside.id+'/control',{action:'start'})
  const waiting=(await call(path2)).batches.find(b=>b.id===outside.id)
  assert.deepEqual(waiting.items.map(i=>[i.taskId,i.state,i.taskRunId]),[[child.id,'waiting',null]])
  await call(path2+'/'+outside.id+'/control',{action:'cancel'})
  const selected=await call(path2+'/prepare',{taskIds:[parent.id,child.id],concurrency:2,budget:{modelCalls:4,images:0,outputTokens:64000}})
  const control=action=>call(path2+'/'+selected.id+'/control',{action})
  await control('start')
  const get=async()=>(await call(path2)).batches.find(b=>b.id===selected.id)
  const review=await until(async()=>{const row=await get();assert.notEqual(row.items[0].state,'failed',JSON.stringify(row.items));return row.items[0].state==='waiting_review'&&row},'fixed workflow review',35000)
  assert.equal(review.items[1].taskRunId,null)
  assert.equal(workflowCalls.length,1)
  const parentScope=scope2+'/tasks/'+parent.id+'/results'
  const candidate=(await call(parentScope)).items.find(i=>i.nodeRunId&&i.preview?.text==='固定版本生成的上游正文')
  assert.ok(candidate)
  await control('pause')
  await call(parentScope+'/review',{expectedRevision:0,decision:'approve',choices:[{outputId:candidate.outputId,role:'primary'}]})
  assert.equal((await get()).items[1].taskRunId,null)
  await control('resume')
  const downstream=await until(async()=>{const entry=(await get()).items[1];return entry.state==='waiting_review'&&entry},'authorized downstream',35000)
  const frozen=(await f.pool.query('SELECT payload FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2',[f.projectId,downstream.taskRunId])).rows[0].payload.director.productionTask
  assert.equal(frozen.upstream[0].outputId,candidate.outputId)
  assert.equal(frozen.upstream[0].text,'固定版本生成的上游正文')
  const downstreamScope=scope2+'/tasks/'+child.id+'/results'
  const childCandidate=(await call(downstreamScope)).items.find(i=>i.taskRunId===downstream.taskRunId)
  await call(downstreamScope+'/review',{decision:'approve',expectedRevision:0,choices:[{outputId:childCandidate.outputId,role:'primary'}]})
  const replacement=await call(path2+'/prepare',{taskIds:[parent.id],budget:{modelCalls:1,images:0,outputTokens:64000}})
  await call(path2+'/'+replacement.id+'/control',{action:'start'})
  const nextCandidate=await until(async()=>(await call(parentScope)).items.find(i=>i.outputId!==candidate.outputId),'replacement Workflow output')
  const before=(await call(path)).plans.find(p=>p.id===second.planId).results
  assert.equal(before[parent.id].primary.outputId,candidate.outputId)
  assert.equal(before[child.id].status,'已完成')
  await call(parentScope+'/review',{expectedRevision:1,decision:'approve',choices:[{outputId:nextCandidate.outputId,role:'primary'}]})
  const after=(await call(path)).plans.find(p=>p.id===second.planId).results
  assert.equal(after[parent.id].primary.outputId,nextCandidate.outputId)
  assert.equal(after[child.id].status,'待复核')
  assert.equal(after[child.id].primary.outputId,childCandidate.outputId)
  const cancelled=await call(path2+'/prepare',{taskIds:[child.id],budget:{modelCalls:1,images:0,outputTokens:64000}})
  await call(path2+'/'+cancelled.id+'/control',{action:'cancel'})
  const cancelledBatch=(await call(path2)).batches.find(b=>b.id===cancelled.id)
  assert.equal(cancelledBatch.commandState,'cancelled')
  assert.equal(cancelledBatch.items[0].taskRunId,null)

})
