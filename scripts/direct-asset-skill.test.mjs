import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readdir,readFile} from 'node:fs/promises'
import test from 'node:test'
import sharp from 'sharp'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {normalizeDirectSkill} from '../server/src/modules/asset-skills/contract.ts'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {renderDeliverySummary,fallbackDeliverySuggestedActions} from '../server/src/modules/agent-runtime/director-delivery-summary.ts'
import {ServerToolRegistry} from '../server/src/modules/agent-runtime/tool-registry.ts'
import {AuthorizationService} from '../server/src/modules/authorization/service.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {StorageService} from '../server/src/modules/storage/service.ts'
import {zip} from '../src/services/export/file-builder.ts'

test('frontend cannot embed technical Asset Skill prompts',async()=>{
  const root=new URL('../src/',import.meta.url)
  for(const name of await readdir(root,{recursive:true})){
    if(/\.[cm]?[jt]sx?$/.test(name))assert.doesNotMatch(await readFile(new URL(name,root),'utf8'),/请执行\s*FORGE AI Asset Skill|必须调用\s*asset_skill\.execute/,name)
  }
})

test('skill receipt and suggestions with no counted deliveries',()=>{
  const counts={image:0,text:0,candidates:0},assets={versions:0,candidates:0},label='游戏界面重建'
  assert.equal(renderDeliverySummary(counts,undefined,assets,label),'已完成「游戏界面重建」。')
  assert.ok(fallbackDeliverySuggestedActions(counts,[],assets,label).every(action=>action.prompt.includes(label)))
})

test('single direction repair labels and frozen parameters',()=>{
  const names={front:'正前',front_right:'右前',right:'正右',back_right:'右后',back:'正后',back_left:'左后',left:'正左',front_left:'左前'}
  for(const [direction,label] of Object.entries(names)){
    const request={skill:'character-multiview',source_asset_id:'source',source_asset_version_id:'v1',
      base_asset_id:'result',base_version_id:'v2',character_group_id:'group',direction,repair_notes:'校对肩线'}
    const frozen=normalizeDirectSkill(request,'canvas')
    assert.equal(frozen.label,'角色八方向修复（'+label+'）')
    assert.deepEqual(frozen.parameters,{...request,canvas_id:'canvas',intent:'执行「'+frozen.label+'」'})
  }
})

test('HTTP direct submissions validate options, hash normalized inputs and redact run details',async t=>{
  const f=await executionFixture()
  t.after(f.close)
  const post=(path,body,key)=>f.call(f.actors.owner,path,'POST',body,key)
  const canvas=(await post(f.root+'/canvases',{})).data
  const path=f.root+'/conversations',key=randomUUID(),source=randomUUID()
  const directSkill={skill:'game-ui-layer-reconstruction',source_canvas_object_id:source,sourceName:'  '+'灯'.repeat(122)+'  '}
  const created=await post(path,{canvasId:canvas.id,directSkill},key)
  assert.equal(created.status,202,JSON.stringify(created.error))
  const {runId,conversationId}=created.data,thread=path+'/'+conversationId
  const replay=await post(path,{canvasId:canvas.id,prompt:' ',imageCount:1,directSkill:{
    sourceName:'灯'.repeat(120),canvas_id:canvas.id,source_canvas_object_id:source,skill:directSkill.skill}},key)
  assert.deepEqual(replay.data,created.data)
  assert.equal((await post(path,{canvasId:canvas.id,directSkill:{...directSkill,source_canvas_object_id:randomUUID()}},key)).status,409)
  const detail=(await f.call(f.actors.owner,thread)).data
  assert.equal(detail.conversation.title,'游戏界面重建')
  assert.deepEqual(detail.messages.map(m=>m.content),['执行「游戏界面重建」'])
  assert.deepEqual(detail.runs[0].directSkill,{skill:directSkill.skill,label:'游戏界面重建',sourceName:'灯'.repeat(120)})
  assert.ok(!JSON.stringify(detail).includes(source))
  await post(f.root+'/runs/'+runId+'/control',{action:'cancel'})
  for(const route of [path,thread+'/messages']){
    const invalid=[{}, {prompt:' '}, {directSkill:null}, {directSkill:[]}, {directSkill:{skill:directSkill.skill}},
      ...[{canvas_id:'wrong'},{intent:'fake'},{label:'fake'},{extra:true},{sourceName:123},{repair_notes:'no direction'},
        {direction:'back'},{source_asset_id:source},{source_asset_version_id:source},{skill:'game-ui-layer-extraction'},
        {source_canvas_object_id:'invalid/id'}].map(p=>({directSkill:{...directSkill,...p}})),
      ...Object.entries({prompt:'混传',productionTask:{},productionSource:'text',output:{},generationType:'image',imageCount:2,
        continueFrom:runId,rerunId:runId,quotedReplyId:runId,referenceObjectId:source,referenceMaterialId:source,contextObjectId:source}).map(([k,v])=>({directSkill,[k]:v}))]
    for(const body of invalid)assert.equal((await post(route,{canvasId:canvas.id,...body})).status,422,JSON.stringify(body))
  }
  const appended=await post(thread+'/messages',{directSkill:{skill:'character-layer-separation',source_asset_id:source}})
  assert.equal(appended.status,202,JSON.stringify(appended.error))
  assert.deepEqual((await f.call(f.actors.owner,thread)).data.messages.map(m=>m.content),['执行「游戏界面重建」','执行「人物图层拆分」'])
  const stored=await f.pool.query("SELECT payload->'director' AS director FROM agent_run_details WHERE task_run_id=$1",[runId])
  assert.equal(stored.rows[0].director.generation,undefined)
  assert.equal(stored.rows[0].director.directSkill.parameters.canvas_id,canvas.id)
})

async function skillExecution(t,onWorkerRequest){
  const f=await executionFixture()
  t.after(f.close)
  const {pool,projectId,actors:{owner}}=f
  const post=async(path,body,status)=>{
    const result=await f.call(owner,f.root+path,'POST',body)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  const canvas=await post('/canvases',{},201),objectId=randomUUID()
  const png=await sharp({create:{width:32,height:32,channels:4,background:'#286499'}}).png().toBuffer()
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
  const objects=new Map()
  const storage=new StorageService({
    putObject:async(key,bytes)=>objects.set(key,bytes),
    inspect:async key=>{const bytes=objects.get(key);return {sizeBytes:bytes.length,sha256:hash(bytes),header:bytes}},
    readObject:async key=>objects.get(key),
  })
  const material=await storage.saveGenerated(pool,{projectId,fileName:'source.png',mediaType:'image/png',bytes:png,source:{taskRunId:objectId}})
  await f.repos.canvases.apply(projectId,{...canvas,revision:canvas.revision+1,objectIds:[objectId]},[{
    id:objectId,projectId,documentId:canvas.id,kind:'image',position:{x:0,y:0},size:{width:32,height:32},revision:1,
    content:{name:'参考',material:{id:material.materialId,mediaType:'image/png',uri:material.uri,mock:false}},references:[],source:{kind:'manual'},
  }],[],canvas.revision)
  const request={skill:'character-layer-separation',source_canvas_object_id:objectId,sourceName:'参考'}
  const original=await post('/conversations',{canvasId:canvas.id,directSkill:request},202)
  const route='/conversations/'+original.conversationId
  const detail=async()=>(await f.call(owner,f.root+route)).data
  const tools=new ServerToolRegistry(new AuthorizationService(),storage)
  const runner=new ServerAgentRunner(pool,new IdentityService(pool,{environment:'test'}),{tools,provider:{
    structuredStreaming(){assert.fail('Unexpected Director model request')},
  }})

  // Only the remote worker transport and object bytes are simulated. The queue, tool writes and projections use PostgreSQL.
  const fetchReal=globalThis.fetch,endpoint='http://127.0.0.1:1'
  const previousURL=process.env.FORGE_ASSET_WORKER_URL,previousToken=process.env.FORGE_ASSET_WORKER_TOKEN
  process.env.FORGE_ASSET_WORKER_URL=endpoint
  process.env.FORGE_ASSET_WORKER_TOKEN=randomUUID()
  t.after(()=>{
    for(const [name,value] of [['FORGE_ASSET_WORKER_URL',previousURL],['FORGE_ASSET_WORKER_TOKEN',previousToken]]){
      if(value===undefined)delete process.env[name]
      else process.env[name]=value
    }
  })
  const hierarchy={width:32,height:32,layers:[{id:'body',name:'主体',z_index:0,pivot_px:{x:16,y:16},source_bounds:{x:0,y:0,width:32,height:32}}]}
  const bundle=await zip([{path:'hierarchy.json',bytes:new Blob([JSON.stringify(hierarchy)])},{path:'parts/body.png',bytes:new Blob([png])},
    {path:'manifest.json',bytes:new Blob([JSON.stringify({artifacts:[{path:'parts/body.png',sha256:hash(png)}]})])}])
  const calls=[],manifests=new Map()
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(new URL(url).origin!==endpoint)return fetchReal(url,options)
    const [, ,key,part='status']=new URL(url).pathname.split('/')
    const call={method:options.method??'GET',key,part}
    calls.push(call)
    if(call.method==='PUT'){
      const job=JSON.parse(options.body)
      manifests.set(key,{schema_version:'0.3',run_id:key,skill:job.skill,source_asset_id:job.source_asset_id,source_sha256:job.sha256,status:'passed'})
    }
    const response=await onWorkerRequest(call,options)
    if(response)return response
    if(!manifests.has(key))return new Response(null,{status:404})
    if(call.method==='PUT')return new Response(null,{status:202})
    if(part==='preview')return new Response(png)
    if(part==='bundle')return new Response(bundle)
    if(part==='manifest')return Response.json(manifests.get(key))
    return Response.json({status:'passed'})
  })
  const counts=async()=>(await pool.query(`SELECT
    (SELECT count(*)::int FROM asset_versions WHERE project_id=$1) AS versions,
    (SELECT count(*)::int FROM canvas_objects WHERE project_id=$1 AND payload#>>'{content,container}'='group') AS groups`,[projectId])).rows[0]
  const control=(runId,action,status=202)=>post('/runs/'+runId+'/control',{action},status)
  const runOnce=()=>runner.runOnce(projectId)
  return {pool,projectId,post,control,original,route,detail,request,canvas,calls,counts,runOnce}
}

test('pause followed by a definite 503 offers rerun; a committed pause resumes with one delivery',async t=>{
  let attempts=0,activeRun
  const {pool,projectId,post,control,original,route,detail,request,canvas,counts,runOnce}=await skillExecution(t,async(call,options)=>{
    if(call.method!=='PUT')return
    attempts++
    await control(activeRun,'pause')
    if(attempts===1)return Response.json({code:'ASSET_WORKER_BUSY'},{status:503})
    // A heartbeat must defer pause until the indivisible worker step commits.
    await new Promise(resolve=>setTimeout(resolve,1200))
    assert.equal(options.signal.aborted,false)
  })
  await post('/runs/'+original.runId+'/control',{action:'cancel'},202)
  assert.deepEqual((await detail()).runs[0].recovery.actions,['rerun'])
  await post(route+'/rerun/'+original.runId,{directSkill:request},422)
  const second=await post(route+'/rerun/'+original.runId,{},202)
  activeRun=second.runId
  await runOnce()
  const failed=(await detail()).runs.find(run=>run.id===second.runId)
  assert.equal(failed.jobState,'failed')
  assert.equal(failed.steps[0].status,'failed')
  await control(failed.id,'resume',409)
  assert.deepEqual(await counts(),{versions:0,groups:0})
  assert.deepEqual(failed.recovery.actions,['rerun'])
  const third=await post(route+'/rerun/'+second.runId,{},202)
  activeRun=third.runId
  await runOnce()
  let last=(await detail()).runs.find(run=>run.id===activeRun)
  assert.equal(last.jobState,'paused')
  assert.deepEqual(last.recovery.actions,['resume'])
  await post('/runs/'+activeRun+'/control',{action:'resume'},202)
  await runOnce()
  const ended=await detail()
  last=ended.runs.find(run=>run.id===activeRun)
  assert.equal(last.jobState,'completed')
  assert.equal(attempts,2)
  assert.deepEqual(await counts(),{versions:1,groups:1})
  assert.deepEqual(ended.messages.map(m=>m.content),['执行「人物图层拆分」','已保存1 个资产版本。'])
  assert.ok(ended.messages.at(-1).suggestedActions.length>=2)
  assert.ok(ended.runs.every(run=>run.messageId===original.messageId&&run.directSkill?.label==='人物图层拆分'))
  assert.deepEqual(last.deliveries.map(d=>d.kind),['asset-version'])
  assert.ok(last.deliveries[0].canvasObjectId)
  const events=ended.progress.runs.flatMap(run=>run.events.map(e=>e.type))
  assert.ok(!events.some(name=>/director[._](context|knowledge|plan|reply|content)/.test(name)))
  const invocations=await pool.query("SELECT payload->>'name' AS name,status FROM agent_invocations WHERE project_id=$1 ORDER BY started_at",[projectId])
  assert.deepEqual(invocations.rows,[{name:'asset_skill.execute',status:'failed'},{name:'asset_skill.execute',status:'succeeded'}])
  const snapshots=(await pool.query("SELECT payload FROM agent_run_details WHERE project_id=$1",[projectId])).rows.map(r=>r.payload)
  const frozen=normalizeDirectSkill(request,canvas.id)
  for(const snapshot of snapshots){
    assert.deepEqual(snapshot.director.directSkill,frozen)
    assert.equal(snapshot.director.generation,undefined)
    if(!snapshot.planDetail)continue
    const [step]=snapshot.planDetail.steps
    assert.equal(snapshot.planDetail.steps.length,1)
    assert.deepEqual(step,{id:step.id,title:'执行 人物图层拆分',tool:'asset_skill.execute',input:frozen.parameters,dependsOn:[],
      expectedOutput:frozen.label,completionCriteria:'完成人物图层拆分并写入画布'})
  }
})

test('lost PUT receipt, status response and bundle stream recover with the same Worker key',async t=>{
  let statusReads=0,bundleReads=0
  const f=await skillExecution(t,async({method,part})=>{
    if(method==='PUT')throw new TypeError('receipt lost after acceptance')
    if(part==='status'&&++statusReads===1)throw new TypeError('connection reset')
    if(part==='bundle'&&++bundleReads===1)return new Response(new ReadableStream({start(c){c.error(new TypeError('truncated stream'))}}))
  })
  await f.runOnce()
  const run=(await f.detail()).runs[0]
  assert.equal(run.jobState,'completed')
  assert.deepEqual(run.deliveries.map(d=>d.kind),['asset-version'])
  assert.equal(f.calls.filter(call=>call.method==='PUT').length,1)
  assert.equal(new Set(f.calls.map(call=>call.key)).size,1)
  assert.equal(statusReads,2)
  assert.equal(bundleReads,2)
  assert.deepEqual(await f.counts(),{versions:1,groups:1})
})

test('permanent loss after acceptance leaves an unknown invocation and rejects replay',async t=>{
  const f=await skillExecution(t,async({method})=>{
    if(method==='GET')throw new TypeError('Worker unavailable')
  })
  await f.runOnce()
  const run=(await f.detail()).runs[0]
  assert.equal(run.jobState,'outcome_unknown')
  assert.deepEqual(run.recovery.actions,[])
  await f.post(f.route+'/rerun/'+run.id,{},409)
  await f.control(run.id,'resume',409)
  const invocations=await f.pool.query('SELECT status FROM agent_invocations WHERE task_run_id=$1',[run.id])
  assert.deepEqual(invocations.rows,[{status:'outcome_unknown'}])
  assert.equal(await f.runOnce(),false)
  assert.equal(f.calls.filter(call=>call.method==='PUT').length,1)
  assert.equal(new Set(f.calls.map(call=>call.key)).size,1)
  assert.deepEqual(await f.counts(),{versions:0,groups:0})
})

test('cancel with an unconfirmed Worker outcome never permits another dispatch',async t=>{
  let stopped=false
  const f=await skillExecution(t,async({method,part},options)=>{
    if(method==='DELETE'){
      stopped=true
      return Response.json({status:'processing'},{status:202})
    }
    if(part==='status'&&method==='GET'){
      if(stopped)throw new TypeError('Worker status unavailable')
      await f.control(f.original.runId,'cancel')
      await new Promise(resolve=>{
        if(options.signal.aborted)resolve()
        else options.signal.addEventListener('abort',resolve,{once:true})
      })
      throw new TypeError('poll interrupted')
    }
  })
  await f.runOnce()
  const run=(await f.detail()).runs[0]
  assert.equal(run.jobState,'outcome_unknown')
  assert.equal(run.controlRequested,null)
  assert.deepEqual(run.recovery.actions,[])
  await f.post(f.route+'/rerun/'+run.id,{},409)
  assert.equal(f.calls.filter(call=>call.method==='PUT').length,1)
  assert.equal(f.calls.filter(call=>call.method==='DELETE').length,1)
  assert.equal(new Set(f.calls.map(call=>call.key)).size,1)
  assert.deepEqual(await f.counts(),{versions:0,groups:0})
})

test('cancel accepted before Worker result prevents publication and settles the step',async t=>{
  const f=await skillExecution(t,async({method,part})=>{
    if(method==='GET'&&part==='manifest'){
      await f.control(f.original.runId,'cancel')
      await f.control(f.original.runId,'pause',409)
    }
  })
  await f.runOnce()
  const detail=await f.detail(),run=detail.runs[0]
  assert.equal(run.jobState,'cancelled')
  assert.equal(run.steps[0].status,'cancelled')
  assert.deepEqual(run.deliveries,[])
  assert.equal(detail.messages.length,1)
  assert.deepEqual(await f.counts(),{versions:0,groups:0})
  const invocations=await f.pool.query("SELECT status,payload->>'error' AS error FROM agent_invocations WHERE task_run_id=$1",[run.id])
  assert.deepEqual(invocations.rows,[{status:'failed',error:'ASSET_PUBLICATION_CANCELLED'}])
})

test('cancel after the publication checkpoint preserves its version and canvas group',async t=>{
  const f=await skillExecution(t,async({method})=>{
    if(method==='PUT')await f.control(f.original.runId,'pause')
  })
  await f.runOnce()
  assert.equal((await f.detail()).runs[0].jobState,'paused')
  assert.deepEqual(await f.counts(),{versions:1,groups:1})
  await f.control(f.original.runId,'cancel')
  const run=(await f.detail()).runs[0]
  assert.equal(run.jobState,'cancelled')
  assert.equal(run.steps[0].status,'succeeded')
  assert.deepEqual(run.deliveries.map(d=>d.kind),['asset-version'])
  assert.deepEqual(await f.counts(),{versions:1,groups:1})
})
