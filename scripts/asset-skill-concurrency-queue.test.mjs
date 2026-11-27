import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import test from 'node:test'
import sharp from 'sharp'
import {directions} from '../server/src/modules/asset-skills/contract.ts'
import {readBundle,validateViews} from '../server/src/modules/asset-skills/bundle.ts'
import {ModelSlots} from '../server/src/modules/asset-skills/concurrency.ts'

async function listen(server){
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return server.address().port
}

async function until(check){
  const deadline=Date.now()+25000
  while(Date.now()<deadline){
    const result=await check()
    if(result)return result
    await delay(20)
  }
  assert.fail('Worker state transition timed out')
}

async function fixture(t,limit){
  const sprite=index=>sharp(Buffer.from(`<svg width="128" height="128"><circle cx="64" cy="64" r="35" fill="rgb(${20+index*24},90,70)"/></svg>`)).png().toBuffer()
  const source=await sprite(0)
  const calls={edits:[],vision:[],peak:0,active:0,fail:null,hold:null,duplicate:null,repair:null}
  const upstream=createServer(async(req,res)=>{
    calls.peak=Math.max(++calls.active,calls.peak)
    res.on('finish',()=>calls.active--)
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    const body=Buffer.concat(chunks).toString()
    res.setHeader('content-type','application/json')
    await delay(15)
    if(req.url==='/v1/images/edits'){
      const index=Number(/view at (\d+) degrees/.exec(body)?.[1])/45
      calls.edits.push(index)
      if(index===calls.fail){res.writeHead(503);res.end('{}');return}
      res.end(JSON.stringify({data:[{b64_json:(await sprite(index===calls.duplicate?0:index)).toString('base64')}]}))
    }else{
      const prompt=JSON.parse(body).messages.at(-1).content[0].text
      const kind=prompt.startsWith('Analyze')?'analysis':prompt.startsWith('Separately')?'camera':'review'
      calls.vision.push(kind)
      if(calls.hold)await calls.hold
      const result=kind==='analysis'?{character:{type:'robot',structure:'round shell',identity_lock:['shell']},body_bounds:[100,100,900,900]}:
        kind==='camera'?{target_camera:{projection:'perspective',confidence:'high'}}:
        {views:directions.map(direction=>({direction,angle_ok:direction!==calls.repair,identity_ok:true,pose_ok:true,camera_scale_ok:true,asymmetry_ok:true,
          projected_alignment_ok:true,projection_review:{normalized_error:0,confidence:'high',method:'fixture'}})),findings:[]}
      if(kind==='review')calls.repair=null
      res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)},finish_reason:'stop'}]}))
    }
  })
  const port=await listen(upstream)
  const reservation=createServer()
  const workerPort=await listen(reservation)
  await new Promise(resolve=>reservation.close(resolve))
  const token=randomUUID()
  const transport=`const original=globalThis.fetch
    globalThis.fetch=(url,init)=>{
      const target=new URL(url)
      if(target.origin!=='https://fixture.invalid')throw Error('Unexpected fixture transport')
      return original('http://127.0.0.1:${port}'+target.pathname,init)
    }`
  const child=fork(new URL('../server/src/modules/asset-skills/worker.ts',import.meta.url),[],{
    execArgv:['--experimental-strip-types','--import','data:text/javascript,'+encodeURIComponent(transport)],stdio:'pipe',env:{PATH:process.env.PATH,FORGE_AI_ENABLED:'true',
      TOKENBOX_LLM_MODEL_ID:'fixture',TOKENBOX_IMAGE_MODEL_ID:'fixture',TOKENBOX_IMAGE_API_KEY:randomUUID(),TOKENBOX_LLM_API_KEY:randomUUID(),
      TOKENBOX_BASE_URL:'https://fixture.invalid',FORGE_ASSET_WORKER_PORT:String(workerPort),FORGE_ASSET_WORKER_TOKEN:token,
      FORGE_AI_MAX_CONCURRENT:String(limit),FORGE_ASSET_WORKER_MAX_QUEUE:'2'}})
  let logs=''
  child.stderr.on('data',chunk=>logs+=chunk)
  child.stdout.resume()
  t.after(async()=>{
    if(child.exitCode===null && !child.signalCode){const exit=once(child,'exit');child.kill();await exit}
    upstream.closeAllConnections()
    await new Promise(resolve=>upstream.close(resolve))
  })
  const request=(path,options)=>fetch(`http://127.0.0.1:${workerPort}${path}`,{...options,headers:{authorization:`Bearer ${token}`}})
  await until(async()=>{
    if(child.exitCode!==null)assert.fail(logs)
    return request('/health').then(r=>r.ok,()=>false)
  })
  const put=(key,intent='eight views',suffix='',sourceFields={source_asset_id:'fixture'})=>request('/jobs/'+key+suffix,{method:'PUT',body:JSON.stringify({
    skill:'character-multiview',...sourceFields,intent,image:source.toString('base64'),sha256:createHash('sha256').update(source).digest('hex')})})
  const finish=key=>until(async()=>{
    const state=await (await request('/jobs/'+key)).json()
    return ['passed','failed','blocked','needs_review','cancelled'].includes(state.status)&&state
  })
  return {calls,request,put,finish}
}

test('worker completes eight directions under a single TokenBox slot',async t=>{
  const {calls,put,finish}=await fixture(t,1)
  assert.equal((await put('single')).status,202)
  assert.deepEqual(await finish('single'),{status:'passed'})
  assert.deepEqual(calls.edits,[0,2,6,4,1,3,5,7])
  assert.deepEqual(calls.vision,['analysis','camera','review'])
  assert.equal(calls.peak,1)
})

test('interrupted multiview restores only normalized directions and clears the completed checkpoint',async t=>{
  const {calls,request,put,finish}=await fixture(t,2)
  calls.fail=4
  await put('first')
  assert.equal((await finish('first')).status,'failed')
  assert.equal(calls.edits[0],0)
  assert.deepEqual(calls.edits.slice(1,3).sort(),[2,6])
  assert.equal(calls.edits.at(-1),4)
  calls.fail=null
  calls.edits.length=calls.vision.length=0
  await put('retry')
  assert.equal((await finish('retry')).status,'passed')
  assert.equal(calls.edits[0],4)
  assert.deepEqual(calls.edits.slice(1).sort(),[1,3,5,7])
  assert.deepEqual(calls.vision,['review'])
  const bundle=Buffer.from(await (await request('/jobs/retry/bundle')).arrayBuffer())
  await validateViews(bundle)
  const views=JSON.parse(readBundle(bundle).get('views.json'))
  for(const index of [2,6])assert.equal(views[index].normalization.reference_direction,'front')
  const {provenance}=await (await request('/jobs/retry/manifest')).json()
  assert.deepEqual(provenance.reused_directions,['front','right','left'])
  assert.equal(provenance.reused_reference_spec,true)
  calls.edits.length=calls.vision.length=0
  await put('fresh')
  assert.equal((await finish('fresh')).status,'passed')
  assert.deepEqual(calls.vision,['analysis','camera','review'])
  assert.equal(calls.edits.length,8)
})

test('bounded worker FIFO preserves idempotency and cancels queued work before model dispatch',async t=>{
  const {calls,request,put,finish}=await fixture(t,1)
  let release
  calls.hold=new Promise(resolve=>{release=resolve})
  await put('job1')
  await until(()=>calls.vision.length===1)
  for(const key of ['job2','job3']){
    const receipt=await put(key,'eight views',key==='job3'?'/metered':'')
    assert.equal(receipt.status,202)
    assert.deepEqual(await receipt.json(),{status:'queued'})
  }
  assert.equal((await put('job2')).status,200)
  assert.equal((await put('job2','different intent')).status,409)
  const full=await put('job4')
  assert.equal(full.status,503)
  assert.deepEqual(await full.json(),{code:'ASSET_WORKER_BUSY'})
  assert.deepEqual(await (await request('/jobs/job3')).json(),{status:'queued',events:[]})
  await request('/jobs/job3',{method:'DELETE'})
  assert.deepEqual(await finish('job3'),{status:'cancelled',code:'ASSET_WORKER_CANCELLED',events:[]})
  release()
  for(const key of ['job1','job2'])assert.equal((await finish(key)).status,'passed')
  assert.equal(calls.edits.length,16)
  assert.equal(calls.vision.length,6)
})

test('model slots remove aborted waiters and hand off in FIFO order after rejection',async()=>{
  const slots=new ModelSlots(1), signal=new AbortController().signal, cancel=new AbortController(), order=[]
  let release
  const first=slots.run(signal,()=>new Promise(resolve=>{release=resolve}))
  const queued=(index,signal)=>slots.run(signal,async()=>{order.push(index);if(index===1)throw Error('fixture')})
  const second=queued(1,signal), cancelled=queued(2,cancel.signal), last=queued(3,signal)
  cancel.abort()
  await assert.rejects(cancelled,{name:'AbortError'})
  release()
  await first
  await assert.rejects(second,/fixture/)
  await last
  assert.deepEqual(order,[1,3])
})


test('identical bytes and intent cannot share a checkpoint across assets, versions or canvas sources',async t=>{
  const {calls,put,finish}=await fixture(t,1)
  const sources=[
    {source_asset_id:'a',source_asset_version_id:'v1'},
    {source_asset_id:'b',source_asset_version_id:'v1'},
    {source_asset_id:'b',source_asset_version_id:'v2'},
    {canvas_id:'x',source_canvas_object_id:'first'},
    {canvas_id:'y',source_canvas_object_id:'first'},
    {canvas_id:'y',source_canvas_object_id:'second'},
  ]
  calls.fail=2
  for(const [index,source] of sources.entries()){
    calls.edits.length=calls.vision.length=0
    await put('scope'+index,'eight views','',source)
    assert.equal((await finish('scope'+index)).status,'failed')
    assert.deepEqual(calls.vision,['analysis','camera'])
    assert.deepEqual(calls.edits,[0,2])
  }
})

test('duplicate images invalidate the checkpoint so a retry can deliver eight unique views',async t=>{
  const {calls,request,put,finish}=await fixture(t,1)
  calls.duplicate=2
  await put('collision')
  assert.deepEqual(await finish('collision'),{status:'failed',code:'ASSET_DUPLICATE_DIRECTIONS'})
  calls.duplicate=null
  calls.edits.length=0
  await put('retry')
  assert.equal((await finish('retry')).status,'passed')
  assert.deepEqual(calls.edits,[0,2,6,4,1,3,5,7])
  await validateViews(Buffer.from(await (await request('/jobs/retry/bundle')).arrayBuffer()))
})

test('a repaired checkpoint direction is excluded from final reuse provenance and observations',async t=>{
  const {calls,request,put,finish}=await fixture(t,1)
  calls.fail=4
  await put('interrupted')
  assert.equal((await finish('interrupted')).status,'failed')
  calls.fail=null
  calls.repair='right'
  calls.edits.length=0
  await put('repair')
  assert.equal((await finish('repair')).status,'passed')
  assert.deepEqual(calls.edits,[4,1,3,5,7,2])
  const manifest=await (await request('/jobs/repair/manifest')).json()
  for(const audit of [manifest.profile.observations,manifest.provenance]){
    assert.equal(audit.reused_reference_spec,true)
    assert.deepEqual(audit.reused_directions,['front','left'])
  }
})

test('31 completed jobs leave room to queue behind an active job',async t=>{
  const {calls,request,put,finish}=await fixture(t,2)
  for(let index=0;index<31;index++){
    const key='history'+index
    assert.equal((await put(key)).status,202)
    assert.equal((await finish(key)).status,'passed')
  }
  let release
  calls.hold=new Promise(resolve=>{release=resolve})
  calls.vision.length=0
  await put('active')
  await until(()=>calls.vision.length)
  const queued=await put('queued')
  assert.equal(queued.status,202)
  assert.deepEqual(await queued.json(),{status:'queued'})
  assert.equal((await request('/jobs/history0')).status,404)
  assert.equal((await request('/jobs/history30/bundle')).status,200)
  release()
  for(const key of ['active','queued'])assert.equal((await finish(key)).status,'passed')
})
