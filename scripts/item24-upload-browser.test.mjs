import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

test('Chrome native XHR uploads bytes and controller excludes recovery double activation', {timeout:60000},async t=>{
  const requests=[],bytes=[]
  let release
  const vite=await createServer({server:{host:'127.0.0.1',port:0},plugins:[{
    name:'item24-owned-http-fixture',configureServer(server){
      server.middlewares.use('/item24',async(req,res)=>{
        if(req.url==='/page'){res.setHeader('content-type','text/html');res.end('<!doctype html><title>Upload controller fixture</title>');return}
        requests.push([req.method,req.url])
        if(req.method==='PUT'){
          for await(const chunk of req)bytes.push(chunk)
          res.statusCode=200;res.end();return
        }
        res.setHeader('content-type','application/json')
        if(req.url==='/held/complete'){release=()=>res.end('{}');return}
        res.end(JSON.stringify({uploadId:'fresh',uploadUrl:'/item24/object',headers:{'x-fixture':'signed'}}))
      })
    },
  }]})
  let browser
  t.after(async()=>{release?.();await browser?.close();await vite.close()})
  await vite.listen()
  browser=await openChrome()
  await browser.navigate(vite.resolvedUrls.local[0]+'item24/page')
  const result=await browser.evaluate(`(async()=>{
    const {createUploadController}=await import('/src/server-mode/upload-controller.ts')
    const events=[],controller=createUploadController()
    const options={file:new File(['real browser bytes'],'native.txt',{type:'text/plain'}),id:'',epoch:1,currentEpoch:()=>1,
      storage:'/item24/create',route:id=>'/item24/'+id,
      post:async(route,body)=>{const response=await fetch(route,{method:'POST',body:JSON.stringify(body)});return response.json()},
      remove:async route=>fetch(route,{method:'DELETE'}),clear:()=>events.push('clear'),reload:async()=>events.push('reload'),
      busy:value=>events.push(['busy',value]),error:value=>events.push(['error',value]),progress:value=>events.push(['progress',value]),
      phase:value=>events.push(['phase',value]),remember:id=>events.push(['id',id])}
    await controller.upload(options)
    window.__item24={controller,options,events}
    window.__item24.done=controller.complete(options,'held')
    await controller.complete(options,'duplicate')
    await controller.upload(options)
    return events
  })()`)
  assert.equal(Buffer.concat(bytes).toString(),'real browser bytes')
  assert.deepEqual(requests.slice(0,3),[['POST','/create'],['PUT','/object'],['POST','/fresh/complete']])
  assert.ok(result.includes('clear'));assert.ok(result.includes('reload'))
  await browser.wait(`window.__item24.events.some(event=>Array.isArray(event)&&event[0]==='phase'&&event[1]==='finishing')`,'completion finishing')
  // Wait for the server to receive the held request before releasing its response.
  const {until}=await import('./lib/p09-c02-03-fixture.mjs')
  await until(()=>release,'owned completion HTTP request')
  assert.equal(requests.filter(([,route])=>route==='/held/complete').length,1)
  assert.equal(requests.some(([,route])=>route==='/duplicate/complete'),false)
  release()
  await browser.evaluate('window.__item24.done.then(()=>true)')
  assert.deepEqual(await browser.evaluate('window.__item24.events.slice(-2)'),[['phase',null],['busy',false]])
  assert.deepEqual(browser.errors,[])
})
