// Chrome regression. Requires an empty, disposable loopback PostgreSQL database.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp, rm, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'

const connection=new URL(process.env.FORGE_CANVAS_HISTORY_FIXTURE_DATABASE)
assert.equal(connection.hostname,'127.0.0.1')
assert.match(connection.pathname,/^\/forge_canvas_history_[a-f0-9]+$/)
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
  const legacyRoot=process.env.FORGE_V11_LEGACY_ROOT
  const legacy=legacyRoot?(await import(legacyRoot+'/server/src/index.ts')).createForgeServer:null
  if(legacyRoot){
    const oldPersistence=await import(legacyRoot+'/server/src/persistence/postgres.ts')
    await oldPersistence.migratePostgres(pool)
  }else await migratePostgres(pool)
  process.env.CORS_ORIGINS=origin
  const compat=process.env.FORGE_V11_COMPAT_SERVER
    ? (await import(process.env.FORGE_V11_COMPAT_SERVER)).createForgeServer : null
  const config={environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
  const apiPort=await freePort()
  async function switchServer(factory){
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await server.waitForWorkerShutdown()}
    server=factory(config,pool)
    await new Promise(resolve=>server.listen(apiPort,local,resolve))
  }
  await switchServer(legacy??compat??createForgeServer)
  vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host',local,'--port',String(webPort),'--strictPort'],
    {env:{PATH:process.env.PATH,FORGE_SERVER_PORT:String(apiPort)},stdio:'ignore'})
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
  const button=async(label,scope='body')=>{
    await wait((label,scope)=>[...document.querySelectorAll(`${scope} button`)].some(b=>b.innerText.trim()===label&&!b.disabled),label,label,scope)
    await run((label,scope)=>[...document.querySelectorAll(`${scope} button`)].find(b=>b.innerText.trim()===label&&!b.disabled).click(),label,scope)
  }

  const reload=async()=>{
    await run(()=>{window.historyFixtureBeforeReload=true})
    await call('Page.reload')
    await wait(()=>!window.historyFixtureBeforeReload&&document.readyState==='complete','page reload')
  }
  const layerSelector=id=>`[data-canvas-object-id="${id}"]`
  const key=async(key,code,modifiers=0)=>{
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code,modifiers})
  }
  await call('Page.enable');await call('Runtime.enable')
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await wait(()=>document.querySelectorAll('button').length>0,'local startup')
  const api=(url,method='GET',body)=>run(async(url,method,body)=>{
    const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]??'')
    const response=await fetch(url,{method,headers:{'content-type':'application/json','idempotency-key':crypto.randomUUID(),'x-csrf-token':csrf},
      ...(body==null?{}:{body:JSON.stringify(body)})})
    return {status:response.status,...await response.json()}
  },url,method,body)
  const register=async()=>{
    const response=await api('/api/v1/auth/register','POST',{email:`canvas-${randomUUID()}@example.test`,
      password:'Fixture-Canvas-History-42!',displayName:'Canvas Fixture'})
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


  const old=layer('text','Existing text',-230,0)
  const canvasState=(await api(path,'PATCH',{expectedRevision:canvas.revision,upsert:[old],deleteIds:[]})).data
  const planPath=`/api/v1/projects/${project.id}/production-plans/canvas/${canvas.id}`
  const fixture=JSON.parse(await readFile(new URL('../docs/architecture/pp-01/cases.json',import.meta.url),'utf8')).A
  assert.equal((await api(planPath,'POST',{action:'create',plan:fixture,source:'Browser fixture'})).status,200)
  const [draft]=(await api(planPath)).data.plans
  const historyPath=`/api/v1/projects/${project.id}/production-plans/${draft.id}`
  const brief=await api(historyPath+'/brief','POST',{expectedDraftVersion:draft.draft_version})
  assert.equal(brief.status,200)
  assert.equal((await api(historyPath+'/revisions','POST',{expectedDraftVersion:brief.data.draftVersion})).status,201)
  const revision=(await api(historyPath+'/revisions/1')).data
  assert.ok(revision)
  const [plan]=(await api(planPath)).data.plans
  assert.ok(plan.draft.board.groups.length>=2)
  for(const [i,group] of plan.draft.board.groups.entries()){group.x=120+i*350;group.y=210;group.collapsed=i%2===0}
  plan.draft.board.x=120;plan.draft.board.y=0
  await pool.query('UPDATE production_plans SET draft=$2 WHERE id=$1',[plan.id,plan.draft])
  if(legacy){
    await migratePostgres(pool)
    const archiveField=await pool.query('SELECT archived_at FROM production_plans WHERE id=$1',[plan.id])
    assert.equal(archiveField.rows[0].archived_at,null)
    await switchServer(compat)
  }
  if(compat){
    assert.equal((await api(planPath)).data.plans.length,1)
    await switchServer(createForgeServer)
  }
  const edit={plans:[{id:plan.id,version:plan.draft_version,remove:true,groups:[plan.draft.board.groups[0].id]}]}
  const broken=await api(path,'PATCH',{expectedRevision:canvasState.document.revision,upsert:[],deleteIds:[old.id],objectIds:[old.id],planEdit:edit})
  assert.equal(broken.status,422)
  assert.equal((await api(planPath)).data.plans.length,1)
  assert.deepEqual((await api(path)).data.document.objectIds,[old.id])
  const openServer=async()=>{
    await call('Page.navigate',{url:`${origin}/?view=canvas&project=${project.id}&canvas=${canvas.id}`})
    await find(layerSelector(old.id))
  }

  await openServer()
  await find('.pp-stage')
  const modifiers=process.platform==='darwin'?4:2
  const mouse=(type,point)=>call('Input.dispatchMouseEvent',{type,...point,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
  const taskButton=await run(()=>{
    const rect=document.querySelector('.pp-task-overflow button').getBoundingClientRect()
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2}
  })
  await mouse('mouseMoved',taskButton)
  await mouse('mousePressed',taskButton)
  await mouse('mouseReleased',taskButton)
  await find('[role=menuitem]')
  await run(()=>document.querySelector('[role=menuitem]').click())
  const visibleTasks=await run(()=>document.querySelectorAll('[data-task]').length)
  await button('删除','[role=alertdialog]')
  await wait(count=>document.querySelectorAll('[data-task]').length===count-1,'single task removed',visibleTasks)
  assert.equal((await api(planPath)).data.plans[0].draft.tasks.length,plan.draft.tasks.length-1)
  await key('z','KeyZ',modifiers)
  await wait(count=>document.querySelectorAll('[data-task]').length===count,'single task restored',visibleTasks)
  await run(selector=>{
    const layer=document.querySelector(selector)
    layer.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))
  },layerSelector(old.id))
  await wait(()=>document.activeElement?.isContentEditable,'text editor focused')
  await key('Delete','Delete')
  assert.deepEqual((await api(path)).data.document.objectIds,[old.id])
  await run(()=>document.activeElement.blur())
  const stagePoints=await run(()=>{
    const [a,b]=[...document.querySelectorAll('.pp-stage')].map(el=>el.getBoundingClientRect())
    return [{x:a.left-10,y:a.top-10},{x:b.left+20,y:b.top+18}]
  })
  await mouse('mousePressed',stagePoints[0])
  await mouse('mouseMoved',stagePoints[1])
  await wait(()=>document.querySelectorAll('.pp-stage.pp-selected').length===2,'two stages selected')
  await mouse('mouseReleased',stagePoints[1])
  await key('Delete','Delete')
  await button('取消','[role=alertdialog]')
  assert.equal((await api(planPath)).data.plans[0].draft.board.groups.length,plan.draft.board.groups.length)
  await key('Delete','Delete')
  await button('删除','[role=alertdialog]')
  await wait(count=>document.querySelectorAll('.pp-stage').length===count-2,'two stages deleted',plan.draft.board.groups.length)
  const afterStages=(await api(planPath)).data.plans[0]
  assert.equal(afterStages.draft.board.groups.length,plan.draft.board.groups.length-2)
  assert.equal((await api(planPath,'POST',{action:'patch',planId:plan.id,expectedDraftVersion:plan.draft_version,ops:[]})).status,409)
  await key('z','KeyZ',modifiers)
  await wait(count=>document.querySelectorAll('.pp-stage').length===count,'two stages restored',plan.draft.board.groups.length)
  const points=await run(()=>{
    const a=document.querySelector('.pp-overview').getBoundingClientRect()
    const b=[...document.querySelectorAll('.pp-stage')][1].getBoundingClientRect()
    const c=document.querySelector('.canvas-object').getBoundingClientRect()
    return [{x:Math.min(a.left,c.left)-12,y:Math.min(a.top,c.top)-12},{x:b.left+20,y:b.top+18}]
  })
  await mouse('mousePressed',points[0])
  await mouse('mouseMoved',points[1])
  await wait(()=>document.querySelectorAll('.pp-selected').length>=3&&!!document.querySelector('.canvas-object.selected'),'mixed marquee')
  await mouse('mouseReleased',points[1])
  if(process.env.FORGE_PP12_BROWSER_SCREENSHOT){
    const {data}=await call('Page.captureScreenshot',{format:'png'})
    await writeFile(process.env.FORGE_PP12_BROWSER_SCREENSHOT,Buffer.from(data,'base64'))
  }
  await key('Delete','Delete')
  await button('删除','[role=alertdialog]')
  await wait(()=>!document.querySelector('.pp-stage')&&!document.querySelector('.canvas-object'),'mixed deletion')
  const retained=(await api(`/api/v1/projects/${project.id}/production-plans/${plan.id}`))
  assert.equal(retained.status,200)
  assert.deepEqual((await api(historyPath+'/revisions/1')).data,revision)
  assert.equal((await api(planPath,'POST',{action:'patch',planId:plan.id,expectedDraftVersion:plan.draft_version,ops:[]})).status,404)
  if(compat){
    const beforeRollback=(await api(path)).data
    await switchServer(compat)
    assert.deepEqual((await api(planPath)).data.plans,[])
    assert.deepEqual((await api(historyPath+'/revisions/1')).data,revision)
    assert.equal((await api(planPath,'POST',{action:'patch',planId:plan.id,expectedDraftVersion:plan.draft_version,ops:[]})).status,404)
    assert.deepEqual((await api(path)).data,beforeRollback)
    await switchServer(createForgeServer)
    assert.deepEqual((await api(path)).data,beforeRollback)
    assert.deepEqual((await api(planPath)).data.plans,[])
    console.log('PASS migrated V1.1 compatible server, V1.2 archive, rollback and re-upgrade')
  }
  const inverse=(await pool.query("SELECT idempotency_key FROM command_receipts WHERE service='CanvasPlanEdit' ORDER BY committed_at DESC LIMIT 1")).rows[0].idempotency_key
  const archivedCanvas=(await api(path)).data
  const failedUndo=await api(path,'PATCH',{expectedRevision:archivedCanvas.document.revision,upsert:[old],deleteIds:[],objectIds:[],planEdit:{inverse}})
  assert.equal(failedUndo.status,422)
  assert.deepEqual((await api(planPath)).data.plans,[])
  assert.deepEqual((await api(path)).data.document.objectIds,[])
  await key('z','KeyZ',modifiers)
  await wait(()=>!!document.querySelector('.pp-stage')&&!!document.querySelector('.canvas-object'),'undo all')
  assert.deepEqual((await api(planPath)).data.plans[0].draft,plan.draft)
  assert.deepEqual((await api(path)).data.document.objectIds,[old.id])
  await key('z','KeyZ',modifiers|8)
  await wait(()=>!document.querySelector('.pp-stage')&&!document.querySelector('.canvas-object'),'redo all')
  await reload()
  await wait(()=>!!document.querySelector('.canvas-stage-scroll'),'canvas reloaded')
  assert.deepEqual((await api(path)).data.document.objectIds,[])
  assert.deepEqual((await api(planPath)).data.plans,[])
  console.log('PASS mixed marquee, deduplicated deletion, transaction rollback, undo, redo and refresh')

  for(const [width,height] of [[1440,900],[950,760],[390,844]]){
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<=640})
    const created=await api(planPath,'POST',{action:'create',plan:fixture,source:'Focused deletion regression'})
    assert.equal(created.status,200)
    // The explicit link frames this new plan inside the active viewport.
    await call('Page.navigate',{url:`${origin}/?view=canvas&project=${project.id}&canvas=${canvas.id}#plan-${created.data.planId}`})
    await find('.pp-overview-open')
    await wait(()=>!location.hash,'plan link consumed')
    for(const [selector,useToolbar] of [['.pp-stage .pp-handle',false],['.pp-overview-open',true]]){
      const point=await wait(async selector=>{
        const target=document.querySelector(selector)
        if(!target)return false
        const before=target.getBoundingClientRect()
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const r=target.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
        return before.x===r.x&&before.y===r.y&&before.width===r.width&&target.contains(document.elementFromPoint(x,y))&&{x,y}
      },'unobstructed '+selector,selector)
      await mouse('mousePressed',point)
      await mouse('mouseReleased',point)
      await wait(()=>!document.querySelector('.canvas-topbar [aria-label="删除"]').disabled,'toolbar delete enabled after '+selector+' at '+width)
      if(useToolbar)await run(()=>document.querySelector('.canvas-topbar [aria-label="删除"]').click())
      else{
        await run(selector=>document.querySelector(selector).focus({preventScroll:true}),selector)
        await key('Backspace','Backspace')
      }
      await button('删除','[role=alertdialog]')
      await wait(remaining=>document.querySelectorAll('.pp-stage').length===remaining,'confirmed deletion',useToolbar?0:fixture.groups.length-1)
      const stored=(await api(planPath)).data.plans
      if(useToolbar)assert.deepEqual(stored,[])
      else assert.equal(stored[0].draft.board.groups.length,fixture.groups.length-1)
    }
    console.log('PASS persisted stage Backspace and toolbar plan deletion at '+width+'x'+height)
  }
} finally {
  socket?.close()
  browser?.kill()
  vite?.kill()
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  await pool.end()
  await delay(300)
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})
}
