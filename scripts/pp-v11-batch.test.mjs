import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {createForgeServer} from '../server/src/index.ts'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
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
  t.after(async()=>{if(server?.listening){await new Promise(resolve=>server.close(resolve))}await f.close()})
  const owner=f.actors.owner,config={environment:'test',corsOrigins:new Set(),maxBodyBytes:262144,apiOnly:false,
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
  let calls=0
  const provider={async structuredStreaming(input){
    await input.beforeDispatch()
    calls++
    return {requestId:'local-test',usage:{modelId:'fixture',totalTokens:2,inputTokens:1,outputTokens:1},
      result:{mode:'reply',intent:'design',message:'# 规格\n完成',artifact:{type:'production',title:'规格',summary:'规格正文'},steps:[]}}
  }}
  process.env.FORGE_PRODUCTION_BATCH_ENABLED='true'
  t.after(()=>delete process.env.FORGE_PRODUCTION_BATCH_ENABLED)
  server=createForgeServer(config,f.pool,undefined,provider)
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
    const key=crypto.randomUUID(),body={taskIds:[task.id],budget:{modelCalls:limit,images:0,outputTokens:20000}}
    const batch=await call(batchPath+'/prepare',body,key)
    assert.equal(batch.cost,null)
    assert.equal((await call(batchPath+'/prepare',body,key)).id,batch.id)
    await call(batchPath+'/'+batch.id+'/control',{action:'start'})
    return until(async()=>{const entry=(await call(batchPath)).batches.find(b=>b.id===batch.id)
      return ['waiting_review','succeeded','failed','unknown'].includes(entry.items[0].state)&&entry.items[0]},'batch run finished',35000)
  }
  const item=await run(1)
  assert.equal(item.state,'waiting_review')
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
  if(process.env.FORGE_V11_BROWSER==='true'){
    const browser=await openChrome()
    try{
      await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false})
      for(const cookie of owner.cookie.split('; ')){
        const sep=cookie.indexOf('=')
        await browser.call('Network.setCookie',{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:origin})
      }
      await browser.navigate(origin+'/?view=canvas&project='+f.projectId+'&canvas='+canvas.id)
      await browser.wait("!!document.querySelector('.pp-card-commands input')",'selectable published tasks')
      const checkbox='.pp-card-commands input'
      await browser.evaluate(`document.querySelector('${checkbox}').focus();true`)
      await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32})
      await browser.call('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32})
      await browser.activate('预检所选任务')
      await browser.wait("!!document.querySelector('.pp-batch-panel fieldset')",'production controls')
      assert.equal(await browser.evaluate("document.querySelectorAll('.pp-batch-panel input[type=checkbox]:checked').length"),1)
      await browser.capture('batch-desktop',process.env.FORGE_V11_EVIDENCE_DIR,'.pp-batch-panel')
      await browser.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
      await browser.capture('batch-390',process.env.FORGE_V11_EVIDENCE_DIR,'.pp-batch-panel')
      assert.equal(await browser.evaluate("document.querySelector('.pp-batch-panel').scrollWidth<=document.querySelector('.pp-batch-panel').clientWidth"),true)
      assert.deepEqual(browser.errors,[])
    }finally{await browser.close()}
  }

})
