// Chrome regression. Requires a fresh loopback PostgreSQL database and a disposable loopback S3 bucket.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp, rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {canvasHistoryCommand,drawCanvasText} from './lib/canvas-browser-controls.mjs'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres,createPostgresRepositories} from '../server/src/persistence/postgres.ts'

const connection=new URL(process.env.FORGE_CANVAS_HISTORY_FIXTURE_DATABASE)
assert.equal(connection.hostname,'127.0.0.1')
assert.match(connection.pathname,/^\/forge_canvas_history_[a-f0-9]+$/)
const storage=new URL(process.env.FORGE_S3_ENDPOINT)
assert.equal(storage.hostname,'127.0.0.1')
assert.equal(storage.protocol,'http:')
assert.match(process.env.FORGE_S3_BUCKET??'',/^forge-canvas-history-[a-f0-9]+$/)
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
assert.ok(chrome,'Chrome is required')
const local='127.0.0.1'
const freePort=()=>new Promise((resolve,reject)=>{
  const server=createServer().once('error',reject).listen(0,local,()=>{const port=server.address().port;server.close(()=>resolve(port))})
})
async function until(read,label) {
  let error
  for(let i=0;i<100;i++){
    try{const result=await read();if(result)return result}catch(cause){error=cause}
    await delay(100)
  }
  throw new Error(`Timed out: ${label}`,{cause:error})
}
const webPort=await freePort(),debugPort=await freePort(),origin=`http://${local}:${webPort}`
const pool=createPostgresPool(connection.toString(),{max:8})
const profile=await mkdtemp(join(tmpdir(),'forge-canvas-history-'))
let server,vite,browser,socket
try {
  assert.equal((await pool.query("SELECT to_regclass('public.projects') as projects")).rows[0].projects,null,'Requires an empty disposable database')
  await migratePostgres(pool)
  process.env.CORS_ORIGINS=origin
  server=createForgeServer({environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true},pool)
  await new Promise(resolve=>server.listen(0,local,resolve))
  vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host',local,'--port',String(webPort),'--strictPort'],
    {env:{PATH:process.env.PATH,FORGE_SERVER_PORT:String(server.address().port)},stdio:'ignore'})
  await until(async()=>(await fetch(origin)).ok,'Vite')
  const chromeArgs=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,`--user-data-dir=${profile}`,origin]
  if(process.platform==='darwin')chromeArgs.unshift('--use-mock-keychain')
  if(process.platform==='linux'&&process.getuid()===0)chromeArgs.unshift('--no-sandbox')
  browser=spawn(chrome,chromeArgs,{stdio:'ignore'})
  const tab=await until(async()=>(await(await fetch(`http://${local}:${debugPort}/json`)).json()).find(item=>item.type==='page'),'Chrome')
  socket=new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{
    socket.addEventListener('open',resolve,{once:true})
    socket.addEventListener('error',reject,{once:true})
  })
  let sequence=0
  const pending=new Map()
  socket.addEventListener('message',event=>{
    const response=JSON.parse(event.data), request=pending.get(response.id)
    if(response.method==='Runtime.exceptionThrown')console.error(response.params.exceptionDetails.exception?.description)
    if(!request)return
    pending.delete(response.id)
    if(response.error)request.reject(Error(response.error.message))
    else request.resolve(response.result)
  })
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++sequence
    pending.set(id,{resolve,reject})
    socket.send(JSON.stringify({id,method,params}))
  })
  const run=async(fn,...args)=>{
    const result=await call('Runtime.evaluate',{expression:`(${fn})(...${JSON.stringify(args)})`,returnByValue:true,awaitPromise:true})
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
    return result.result.value
  }
  const wait=(fn,label,...args)=>until(()=>run(fn,...args),label)
  const find=selector=>wait(s=>!!document.querySelector(s),selector,selector)
  const click=async selector=>{await find(selector);await run(s=>document.querySelector(s).click(),selector)}
  const button=async(label,scope='body')=>{
    await wait((label,scope)=>[...document.querySelectorAll(`${scope} button`)].some(b=>b.innerText.trim()===label&&!b.disabled),label,label,scope)
    await run((label,scope)=>[...document.querySelectorAll(`${scope} button`)].find(b=>b.innerText.trim()===label&&!b.disabled).click(),label,scope)
  }

  const evaluate=async expression=>{
    const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
    return result.result.value
  }
  const controls={call,evaluate,until:expression=>until(()=>evaluate(expression),expression)}
  const reload=async()=>{
    await run(()=>{window.historyFixtureBeforeReload=true})
    await call('Page.reload')
    await wait(()=>!window.historyFixtureBeforeReload&&document.readyState==='complete','page reload')
  }
  const layerSelector=id=>`[data-canvas-object-id="${id}"]`
  const uiIds=()=>run(()=>[...document.querySelectorAll('[data-canvas-object-id]')].map(node=>node.dataset.canvasObjectId))
  const key=async(key,code,modifiers=0)=>{
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code,modifiers})
  }
  const selectLayer=async id=>{
    await find(layerSelector(id))
    await run(selector=>{
      document.querySelector(selector).click()
      document.querySelector('.canvas-stage-scroll').focus()
    },layerSelector(id))
    await wait(selector=>document.querySelector(selector)?.getAttribute('aria-pressed')==='true','layer selected',layerSelector(id))
  }
  const move=async id=>{
    await selectLayer(id)
    await key('ArrowRight','ArrowRight')
  }
  const remove=async id=>{
    await selectLayer(id)
    await key('Delete','Delete')
  }
  const history=label=>canvasHistoryCommand(controls,label)
  const snapshot=async(read,predicate,label)=>{
    const result=await until(async()=>{
      const data=await read()
      if(!predicate(data))return
      const ids=await uiIds()
      if(JSON.stringify(ids)!==JSON.stringify(data.document.objectIds))return
      assert.equal(new Set(ids).size,ids.length)
      assert.deepEqual([...data.objects.map(object=>object.id)].sort(),[...ids].sort())
      return data
    },label)
    console.log(label,JSON.stringify({revision:result.document.revision,ids:result.document.objectIds}))
    return result
  }
  await call('Page.enable');await call('Runtime.enable')
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await wait(()=>document.querySelectorAll('button').length>0,'local startup')
  const seeded=await run(async()=>{
    const {appRuntime}=await import('/src/app/bootstrap/runtime.ts')
    const runtime=await appRuntime.initializeFresh()
    const result=await runtime.value.development.seed('SoulPact')
    localStorage.setItem('forge-ui-current-project-v1',result.value.projectId)
    return result.value
  })
  const mountLocal=()=>run(async id=>{
    const {mountLocalCanvas}=await import('/scripts/lib/local-canvas-history-fixture.tsx')
    mountLocalCanvas(id)
  },seeded.projectId)
  await mountLocal()
  await find('[aria-label="添加画布文本"]').catch(async error=>{
    console.error(await run(()=>({url:location.href,body:document.body.innerText.slice(0,600),current:localStorage.getItem('forge-ui-current-project-v1')})))
    throw error
  })
  const readLocal=()=>run(async({projectId,documentId})=>{
    const {appRuntime}=await import('/src/app/bootstrap/runtime.ts')
    const runtime=await appRuntime.connectExisting()
    const result=await runtime.value.canvas.getDocument({projectId,documentId})
    if(!result.ok)throw Error(result.error.message)
    return result.value
  },seeded)
  const original=await snapshot(readLocal,data=>data.objects.length===0,'Local initial')
  await drawCanvasText(controls,'History local text')
  const first=await snapshot(readLocal,data=>data.objects.length===1,'Local create')
  const text=first.objects[0]
  assert.equal(text.content.text,'History local text')
  assert.ok(first.document.revision>original.document.revision)
  await run(async()=>{
    const {appRuntime}=await import('/src/app/bootstrap/runtime.ts')
    const {canvas}=(await appRuntime.connectExisting()).value
    const apply=canvas.apply.bind(canvas)
    window.localHistoryWrites=0
    canvas.apply=async input=>{
      window.localHistoryWrites++
      if(window.localHistoryWrites===1)await new Promise(resolve=>{window.releaseLocalSave=resolve})
      return apply(input)
    }
  })
  await move(text.id)
  await wait(()=>!!window.releaseLocalSave,'first local save in flight')
  await key('z','KeyZ',2)
  assert.equal(await run(s=>parseFloat(document.querySelector(s).style.left),layerSelector(text.id)),text.position.x+50)
  await key('y','KeyY',2)
  assert.equal(await run(s=>parseFloat(document.querySelector(s).style.left),layerSelector(text.id)),text.position.x+51)
  await run(()=>window.releaseLocalSave())
  await wait(()=>document.querySelector('.canvas-workspace').dataset.saveState==='Saved','local undo/redo saved')
  assert.equal(await run(()=>window.localHistoryWrites),1)
  const moved=await snapshot(readLocal,data=>data.objects[0]?.position.x===text.position.x+1,'Local move')
  await history('撤销')
  await snapshot(readLocal,data=>data.objects[0]?.position.x===text.position.x,'Local undo move')
  await history('撤销')
  await snapshot(readLocal,data=>data.objects.length===0,'Local undo creation')
  await history('重做')
  const restored=await snapshot(readLocal,data=>data.objects.length===1,'Local redo creation')
  assert.equal(restored.objects[0].id,text.id)
  assert.deepEqual(restored.objects[0].content,text.content)
  await history('重做')
  await snapshot(readLocal,data=>data.objects[0]?.position.x===moved.objects[0].position.x,'Local redo move')
  await history('撤销')
  await snapshot(readLocal,data=>data.objects[0]?.position.x===text.position.x,'Local undo before new operation')
  await drawCanvasText(controls,'History local branch',{x:500,y:360})
  const branch=await snapshot(readLocal,data=>data.objects.length===2,'Local new operation')
  await run(()=>document.querySelector('.canvas-stage-scroll').focus())
  await key('Z','KeyZ',10)
  assert.deepEqual(await readLocal(),branch)
  await reload()
  await mountLocal()
  await find(layerSelector(text.id))
  const localReload=await snapshot(readLocal,data=>data.objects.length===2,'Local refresh')
  assert.deepEqual(localReload,branch)
  console.log('PASS Local consecutive history, stable text ID and redo invalidation')

  const marquee=await run(()=>{
    const board=document.querySelector('.canvas-stage-scroll')
    const layers=[...board.querySelectorAll('[data-canvas-object-id]')].map(layer=>layer.getBoundingClientRect())
    const start={x:Math.floor(Math.min(...layers.map(layer=>layer.left)))-24,
      y:Math.floor(Math.min(...layers.map(layer=>layer.top)))-40}
    const end={x:Math.ceil(Math.max(...layers.map(layer=>layer.right)))+24,
      y:Math.ceil(Math.max(...layers.map(layer=>layer.bottom)))+24}
    if(!document.elementFromPoint(start.x,start.y)?.matches('.canvas-stage-scroll,.canvas-world-space,.canvas-world')){
      throw Error('Marquee fixture must start on a blank part of the canvas')
    }
    board.addEventListener('pointerdown',event=>{window.marqueeFixturePointer=event.pointerId},true)
    return {start,end}
  })
  const marqueeMouse=(type,point,buttons)=>call('Input.dispatchMouseEvent',{type,...point,button:'left',buttons,clickCount:1})
  const startMarquee=async()=>{
    await marqueeMouse('mousePressed',marquee.start,1)
    await marqueeMouse('mouseMoved',marquee.end,1)
    await wait(()=>document.querySelector('.canvas-marquee')&&
      document.querySelectorAll('[data-canvas-object-id].selected').length===2,'Both layers selected during marquee')
  }
  await startMarquee()
  const camera=await run(()=>document.querySelector('.canvas-world').style.transform)
  await call('Input.dispatchMouseEvent',{type:'mouseWheel',...marquee.end,deltaX:700,deltaY:0,buttons:1})
  const afterWheel=await run(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    resolve(document.querySelector('.canvas-world').style.transform)
  }))))
  assert.equal(afterWheel,camera,'Trackpad scrolling must not move the canvas during marquee selection')
  await marqueeMouse('mouseReleased',marquee.end,0)
  assert.equal(await run(()=>document.querySelectorAll('[data-canvas-object-id].selected').length),2)
  await key('Escape','Escape')
  await wait(()=>!document.querySelector('[data-canvas-object-id].selected'),'Blank selection before testing capture loss')
  await startMarquee()
  await run(()=>{
    const board=document.querySelector('.canvas-stage-scroll')
    if(!board.hasPointerCapture(window.marqueeFixturePointer))throw Error('Expected canvas pointer capture')
    board.releasePointerCapture(window.marqueeFixturePointer)
  })
  await marqueeMouse('mouseMoved',{...marquee.end,x:marquee.end.x+1},1)
  await marqueeMouse('mouseReleased',marquee.end,0)
  await wait(()=>!document.querySelector('.canvas-marquee')&&
    document.querySelectorAll('[data-canvas-object-id].selected').length===2,'Marquee selection survives capture loss')
  await key('Delete','Delete')
  await snapshot(readLocal,data=>data.objects.length===0,'Local marquee delete')
  await history('撤销')
  await snapshot(readLocal,data=>JSON.stringify(data.document.objectIds)===JSON.stringify(localReload.document.objectIds),'Local undo marquee delete')

  const api=(url,method='GET',body)=>run(async(url,method,body)=>{
    const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]??'')
    const response=await fetch(url,{method,headers:{'content-type':'application/json','idempotency-key':crypto.randomUUID(),'x-csrf-token':csrf},
      ...(body==null?{}:{body:JSON.stringify(body)})})
    return {status:response.status,...await response.json()}
  },url,method,body)
  const register=async()=>{
    const response=await api('/api/v1/auth/register','POST',{email:`canvas-${randomUUID()}@example.test`,
      password:randomUUID(),displayName:'Canvas Fixture'})
    assert.equal(response.status,201,JSON.stringify(response.error))
    return response.data.user
  }
  await register()
  const project=(await api('/api/v1/projects','POST',{name:'Canvas history fixture'})).data.project
  const root=`/api/v1/projects/${project.id}/canvases`
  const canvas=(await api(root,'POST',{})).data
  const path=`${root}/${canvas.id}`
  const layer=(kind,name,x,y)=>({id:randomUUID(),projectId:project.id,documentId:canvas.id,kind,position:{x,y},
    size:{width:175,height:60},content:{name,text:name,...(kind==='text'?{textMode:'canvas',textSizing:'auto-height'}:{})},references:[],source:{kind:'manual'}})

  const projectPath=`/api/v1/projects/${project.id}`
  const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XWf8AAAAASUVORK5CYII=','base64')
  const upload=await api(`${projectPath}/storage/uploads`,'POST',{fileName:'history-fixture.png',mediaType:'image/png',sizeBytes:imageBytes.length})
  assert.equal(upload.status,201,JSON.stringify(upload.error))
  const uploadUrl=new URL(upload.data.uploadUrl)
  assert.equal(uploadUrl.origin,storage.origin)
  assert.ok((await fetch(uploadUrl,{method:'PUT',headers:upload.data.headers,body:imageBytes})).ok)
  const complete=await api(`${projectPath}/storage/uploads/${upload.data.uploadId}/complete`,'POST',{})
  assert.equal(complete.status,201,JSON.stringify(complete.error))
  const material=complete.data.material
  const asset=await api(`${projectPath}/assets`,'POST',{name:'History fixture image',type:'image',materialId:material.materialId,source:{kind:'manual'},
    specification:{usage:'fixture',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}})
  assert.equal(asset.status,201,JSON.stringify(asset.error))
  const old=layer('text','Existing Workflow source',30,50)
  const image={...layer('reference','Existing linked image',275,60),
    content:{name:'Existing linked image',caption:'',result:false,opacity:100,
      material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:material.mock}},
    references:[{objectId:old.id},{assetId:asset.data.asset.id,versionId:asset.data.version.id}]}
  const seedResponse=await api(path,'PATCH',{expectedRevision:canvas.revision,upsert:[old,image],deleteIds:[]})
  assert.equal(seedResponse.status,200,JSON.stringify(seedResponse))
  const definition={id:randomUUID(),projectId:project.id,revision:1,name:'History binding fixture',createdAt:new Date().toISOString(),
    nodes:[{id:'image',type:'asset.image@1',parameters:{}}],edges:[]}
  await createPostgresRepositories(pool).workflows.saveDefinition(project.id,definition,null)
  const bound=await api(`${path}/workflow-bindings/${image.id}`,'POST',{expectedRevision:seedResponse.data.document.revision,
    workflowDefinitionId:definition.id,definitionRevision:1,nodeId:'image'})
  assert.equal(bound.status,200,JSON.stringify(bound.error))
  const boundImage=bound.data.objects.find(object=>object.id===image.id)
  const openServer=async()=>{
    await call('Page.navigate',{url:`${origin}/?view=canvas&project=${project.id}&canvas=${canvas.id}`})
    await find(layerSelector(old.id))
  }
  const readServer=async()=>{
    const response=await api(path)
    assert.equal(response.status,200,JSON.stringify(response))
    return response.data
  }
  // Install before the API client captures fetch when the Server Mode page loads.
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    const original = window.fetch.bind(window)
    window.historyFixtureWrites = []
    window.fetch = async (resource, options) => {
      if (window.historyFixtureArm && String(resource) === ${JSON.stringify(path)} && options?.method === 'PATCH') {
        window.historyFixtureWrites.push(JSON.parse(options.body))
        if (!window.historyFixtureRelease) await new Promise(resolve => { window.historyFixtureRelease = resolve })
      }
      return original(resource, options)
    }
  })()`})
  await openServer()
  await snapshot(readServer,data=>data.objects.length===2,'Server initial')
  await drawCanvasText(controls,'History server text',{x:440,y:275})
  const stored=await snapshot(readServer,data=>data.objects.length===3,'Server create')
  const newText=stored.objects.find(object=>object.content.text==='History server text')
  assert.ok(newText)
  await history('撤销')
  await snapshot(readServer,data=>data.objects.length===2,'Server undo creation')
  await history('重做')
  const serverRestored=await snapshot(readServer,data=>data.objects.length===3,'Server redo creation')
  assert.equal(serverRestored.objects.find(object=>object.content.text==='History server text').id,newText.id)
  assert.deepEqual(serverRestored.objects.find(object=>object.id===newText.id).content,newText.content)

  await run(()=>{window.historyFixtureArm=true})
  await move(old.id)
  await wait(()=>!!window.historyFixtureRelease,'pending Server PATCH')
  await run(()=>document.querySelector('.canvas-stage-scroll').focus())
  await key('z','KeyZ',2)
  assert.equal(await run(()=>window.historyFixtureWrites.length),1)
  assert.equal((await readServer()).document.revision,serverRestored.document.revision)
  await run(()=>{window.historyFixtureArm=false;window.historyFixtureRelease()})
  const serverMove=await snapshot(readServer,data=>data.document.revision===serverRestored.document.revision+2&&
    data.objects.find(object=>object.id===old.id)?.position.x===old.position.x,'Server undo during pending move')
  await history('重做')
  await snapshot(readServer,data=>data.document.revision>serverMove.document.revision&&data.objects.find(object=>object.id===old.id)?.position.x===old.position.x+1,'Server redo move')
  await remove(image.id)
  await snapshot(readServer,data=>!data.document.objectIds.includes(image.id),'Server delete image')
  await history('撤销')
  const restoredImage=await snapshot(readServer,data=>data.document.objectIds.includes(image.id),'Server restore image')
  const persistedImage=restoredImage.objects.find(object=>object.id===image.id)
  assert.deepEqual(persistedImage.references,image.references)
  assert.deepEqual(persistedImage.content,boundImage.content)
  await wait(selector=>{const img=document.querySelector(selector+' img');return img?.complete&&img.naturalWidth>0},'restored image bytes render',layerSelector(image.id))
  const bindings=await api(`${path}/workflow-bindings`)
  assert.ok(bindings.data.bindings.some(binding=>binding.objectId===image.id&&binding.workflowDefinitionId===definition.id&&binding.status==='valid'))

  const remoteLayer={...restoredImage.objects.find(object=>object.id===old.id),position:{x:old.position.x+37,y:old.position.y}}
  const remote=await api(path,'PATCH',{expectedRevision:restoredImage.document.revision,upsert:[remoteLayer],deleteIds:[],objectIds:restoredImage.document.objectIds})
  assert.equal(remote.status,200)
  await history('重做')
  await wait(()=>[...document.querySelectorAll('button')].some(b=>b.innerText==='放弃修改并重新读取'),'Server history conflict')
  assert.deepEqual(await readServer(),remote.data,'History conflict must not write over remote changes')
  await button('放弃修改并重新读取')
  await wait(selector=>Number.parseFloat(document.querySelector(selector)?.style.left)===117,'Server read latest coordinates',layerSelector(old.id))
  const afterConflict=await snapshot(readServer,data=>data.document.revision===remote.data.document.revision,'Server conflict reload')
  assert.deepEqual(afterConflict,remote.data)
  await openServer()
  const serverReload=await snapshot(readServer,data=>data.document.revision===remote.data.document.revision,'Server refresh')
  assert.deepEqual(serverReload,remote.data)
  assert.deepEqual(serverReload.objects.find(object=>object.id===image.id).references,image.references)
  assert.ok(serverReload.document.objectIds.includes(newText.id))

  const foreign=await api('/api/v1/projects','POST',{name:'History isolation fixture'})
  assert.equal(foreign.status,201)
  const foreignProject=foreign.data.project.id
  const foreignRoot=`/api/v1/projects/${foreignProject}/canvases`
  const foreignCanvas=await api(foreignRoot,'POST',{})
  assert.equal(foreignCanvas.status,201)
  const foreignRoute=`${foreignRoot}/${foreignCanvas.data.id}`
  const outside=await api(foreignRoute,'PATCH',{expectedRevision:foreignCanvas.data.revision,deleteIds:[],
    upsert:[{...old,projectId:foreignProject,documentId:foreignCanvas.data.id}]})
  assert.equal(outside.status,404,'An existing ID cannot be moved outside its project and document')
  assert.deepEqual((await api(foreignRoute)).data.document.objectIds,[])
  assert.deepEqual(await readServer(),serverReload)
  const viewer=await register()
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'viewer','active')",[randomUUID(),project.id,viewer.id])
  await openServer()
  assert.equal(await run(()=>document.querySelector('[aria-label="添加画布文本"]').disabled),true)
  const refused=await api(path,'PATCH',{expectedRevision:serverReload.document.revision,upsert:[old],deleteIds:[]})
  assert.equal(refused.status,404,'The business route hides write-protected Canvas resources')
  assert.deepEqual(await readServer(),serverReload)
  console.log('PASS Server identity, pending-save undo, image reference, conflict recovery and viewer write denial')
} finally {
  socket?.close()
  browser?.kill()
  vite?.kill()
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  await pool.end()
  await delay(300)
  await rm(profile,{recursive:true,force:true})
}
