import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {createUploadController} from '../src/server-mode/upload-controller.ts'
import {createUploadController as baseline} from './fixtures/item24-upload-baseline.ts'

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const originalXHR=globalThis.XMLHttpRequest
test.after(()=>{if(originalXHR===undefined)delete globalThis.XMLHttpRequest;else globalThis.XMLHttpRequest=originalXHR})
function fixture(){
  let epoch=1
  const events=[],puts=[],pending=[]
  class Request {
    upload={};status=200
    open(...args){events.push(['open',...args])}
    setRequestHeader(...args){events.push(['header',...args])}
    send(file){puts.push(this);events.push(['send',file.name])}
    abort(){events.push(['abort']);this.onabort()}
  }
  globalThis.XMLHttpRequest=Request
  const options={file:{name:'a.txt',type:'text/plain',size:3},id:'',epoch,currentEpoch:()=>epoch,
    storage:'/api/v1/projects/p/storage/uploads',route:id=>`/api/v1/projects/p/storage/uploads/${encodeURIComponent(id)}`,
    post:async(route,body)=>{events.push(['post',route,body]);if(pending.length)return pending.shift().promise;return {uploadId:'u /?',uploadUrl:'https://object.invalid',headers:{test:'signed'}}},
    remove:async(route,body)=>{events.push(['delete',route,body])},
    clear:()=>events.push(['clear']),reload:async()=>{events.push(['reload'])},busy:v=>events.push(['busy',v]),
    error:v=>events.push(['error',v]),progress:v=>events.push(['progress',v]),phase:v=>events.push(['phase',v]),remember:v=>events.push(['remember',v]),
  }
  return {events,puts,pending,options,switch:()=>++epoch}
}
test('frozen ordinary upload, completion-first recovery, retry and cancellation traces remain identical',async()=>{
  for(const scenario of ['new','complete','retry','cancel']){
    const traces=[]
    for(const factory of [baseline,createUploadController]){
      const f=fixture(),controller=factory()
      if(scenario==='complete'||scenario==='retry')f.options.id='existing'
      if(scenario==='retry'){const failure=deferred();failure.promise.catch(()=>{});failure.reject(Error('not uploaded'));f.pending.push(failure)}
      const run=controller.upload(f.options)
      await new Promise(resolve=>setImmediate(resolve))
      if(f.puts.length){
        f.puts[0].upload.onprogress({lengthComputable:true,loaded:1,total:3})
        if(scenario==='cancel')await controller.cancel(f.options,'')
        else f.puts[0].onload()
      }
      await run;traces.push(f.events)
    }
    assert.deepEqual(traces[1],traces[0],scenario)
  }
})
test('one synchronous owner excludes double upload and check-complete while sending',async()=>{
  const f=fixture(),controller=createUploadController(),ticket=deferred();f.pending.push(ticket)
  const run=controller.upload(f.options)
  await controller.upload(f.options);await controller.complete(f.options,'other')
  assert.equal(f.events.filter(e=>e[0]==='post').length,1)
  await controller.cancel(f.options,'');ticket.resolve({uploadId:'late',uploadUrl:'unused',headers:{}});await run
  assert.equal(f.puts.length,0)
  assert.deepEqual(f.events.find(e=>e[0]==='delete'),['delete',f.options.route('late'),{}])
})
test('completion recovery ignores stale success/error and unlocks for a later request',async()=>{
  for(const fail of [false,true]){
    const f=fixture(),controller=createUploadController(),request=deferred();f.pending.push(request)
    const run=controller.complete(f.options,'id /?')
    await controller.complete(f.options,'duplicate');await controller.upload(f.options)
    f.switch();if(fail)request.reject(Error('old project'));else request.resolve({})
    await run
    assert.equal(f.events.filter(e=>e[0]==='post').length,1)
    assert.equal(f.events.some(e=>e[0]==='reload'),false)
    assert.deepEqual(f.events.filter(e=>e[0]==='error'),[['error','']])
    assert.deepEqual(f.events.at(-1),['phase',null])
    await controller.complete({...f.options,epoch:2},'next')
    assert.equal(f.events.filter(e=>e[0]==='reload').length,1)
  }
})
test('completion error retains message and permits retry; finishing cannot be cancelled',async()=>{
  const f=fixture(),controller=createUploadController(),request=deferred();f.pending.push(request)
  const run=controller.complete(f.options,'id');await controller.cancel(f.options,'id')
  request.reject(Error('preserved'));await run
  assert.ok(f.events.some(e=>e[0]==='error'&&e[1]==='preserved'))
  assert.equal(f.events.some(e=>e[0]==='delete'),false)
  await controller.complete(f.options,'id')
  assert.equal(f.events.filter(e=>e[0]==='reload').length,1)
})
test('standalone cancellation is mutually exclusive and keeps selected file when deleting another session',async()=>{
  const f=fixture(),controller=createUploadController(),request=deferred();f.options.id='selected'
  f.options.remove=async route=>{f.events.push(['delete',route]);await request.promise}
  const run=controller.cancel(f.options,'other')
  await controller.cancel(f.options,'other');await controller.complete(f.options,'other');await controller.upload(f.options)
  assert.equal(f.events.filter(e=>e[0]==='delete').length,1)
  request.resolve();await run
  assert.equal(f.events.some(e=>e[0]==='clear'),false)
  assert.deepEqual(f.events.at(-1),['busy',false])
})
test('stale upload ticket never sends bytes, reloads or reports old errors',async()=>{
  for(const fail of [false,true]){
    const f=fixture(),controller=createUploadController(),ticket=deferred();f.pending.push(ticket)
    const run=controller.upload(f.options);f.switch()
    if(fail)ticket.reject(Error('old'));else ticket.resolve({uploadId:'old',uploadUrl:'unused',headers:{}})
    await run
    assert.equal(f.puts.length,0)
    assert.equal(f.events.some(e=>e[0]==='reload'||e[0]==='remember'),false)
    assert.deepEqual(f.events.filter(e=>e[0]==='error'),[['error','']])
    assert.deepEqual(f.events.at(-1),['phase',null])
  }
})
test('native upload failure preserves recovery id and allows retry after unlock',async()=>{
  const f=fixture(),controller=createUploadController()
  const run=controller.upload(f.options);await new Promise(resolve=>setImmediate(resolve))
  f.puts[0].onerror();await run
  assert.ok(f.events.some(e=>e[0]==='remember'&&e[1]==='u /?'))
  assert.ok(f.events.some(e=>e[0]==='error'&&e[1]==='网络中断，上传未完成。'))
  await controller.upload({...f.options,id:'u /?'})
  assert.equal(f.events.filter(e=>e[0]==='clear').length,1)
})
test('cancel failure retains session for recovery and stale delete cannot clear new route',async()=>{
  for(const stale of [false,true]){
    const f=fixture(),controller=createUploadController(),request=deferred()
    f.options.id='selected';f.options.remove=()=>request.promise
    const run=controller.cancel(f.options,'selected')
    if(stale)f.switch()
    request.reject(Error('delete failed'));await run
    assert.equal(f.events.some(e=>e[0]==='clear'||e[0]==='reload'),false)
    assert.equal(f.events.some(e=>e[0]==='error'&&e[1]==='取消请求未完成，可从未完成上传列表重试。'),!stale)
    await controller.complete({...f.options,epoch:stale?2:1},'selected')
    assert.equal(f.events.filter(e=>e[0]==='reload').length,1)
  }
})
test('Workspace delegates all three actions and removes the previous XHR owner',async()=>{
  const source=await readFile(new URL('../src/server-mode/ServerModeWorkspace.tsx',import.meta.url),'utf8')
  for(const method of ['upload','cancel','complete'])assert.match(source,new RegExp('uploadController\\.current\\.'+method+'\\('))
  assert.doesNotMatch(source,/activeUpload|new XMLHttpRequest|const operation:ActiveUpload/)
  const frozen=await readFile(new URL('./fixtures/item24-upload-baseline.ts',import.meta.url))
  assert.equal(createHash('sha256').update(frozen).digest('hex'),'92a6dce5a2cfba4eff8c16760f93878a1d83a1f95b35995f19036f7377124681')
})
