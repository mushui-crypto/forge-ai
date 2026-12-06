// Chrome regression. Requires an empty, disposable loopback PostgreSQL database.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp, rm, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {instantCanvasHistory} from './lib/instant-canvas-history-browser.mjs'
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
  const viteBin='node_modules/vite/bin/vite.js',bundle=join(profile,'dist')
  execFileSync(process.execPath,[viteBin,'build','--outDir',bundle,'--logLevel','warn'],{stdio:'inherit'})
  vite=spawn(process.execPath,[viteBin,'preview','--outDir',bundle,'--host',local,'--port',String(webPort),'--strictPort'],
    {env:{PATH:process.env.PATH,FORGE_SERVER_PORT:String(apiPort)},stdio:'ignore'})
  await until(async()=>(await fetch(origin)).ok,'Vite')
  const chromeArgs=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,`--user-data-dir=${join(profile,'chrome')}`,origin]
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
  const pending=new Map(),errors=[],dialogs=[]
  socket.addEventListener('message',event=>{
    const response=JSON.parse(event.data), request=pending.get(response.id)
    if(response.method==='Page.javascriptDialogOpening'){
      dialogs.push(response.params.type)
      void call('Page.handleJavaScriptDialog',{accept:false})
    }
    if(response.method==='Runtime.exceptionThrown')errors.push(response.params.exceptionDetails.exception?.description??response.params.exceptionDetails.text)
    if(response.method==='Runtime.consoleAPICalled'&&response.params.type==='error')errors.push(response.params.args.map(arg=>arg.value??arg.description).join(' '))
    if(response.method==='Log.entryAdded'&&response.params.entry.level==='error')errors.push(response.params.entry.text+' '+response.params.entry.url)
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
  const key=async(key,code,modifiers=0,windowsVirtualKeyCode)=>{
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code,modifiers,windowsVirtualKeyCode})
  }
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const original=window.fetch.bind(window);window.fetch=(url,options)=>{if(window.failPlanUndo&&options?.method==='PATCH'&&JSON.parse(options.body??'{}').planEdit?.inverse){window.failPlanUndo=false;return Promise.resolve(Response.json({data:null,error:{code:'CONFLICT',message:'注入规划撤销失败，请重试'},meta:{}},{status:409}))}return original(url,options)}})()`})
  await call('Page.enable');await call('Runtime.enable');await call('Log.enable')
  await call('Page.reload')
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await wait(()=>document.querySelectorAll('button').length>0,'local startup')
  const api=(url,method='GET',body,requestKey)=>run(async(url,method,body,requestKey)=>{
    const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]??'')
    const response=await fetch(url,{method,headers:{'content-type':'application/json','idempotency-key':requestKey??crypto.randomUUID(),'x-csrf-token':csrf},
      ...(body==null?{}:{body:JSON.stringify(body)})})
    return {status:response.status,...await response.json()}
  },url,method,body,requestKey)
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
  const mouse=(type,point,modifiers=0)=>call('Input.dispatchMouseEvent',{type,...point,modifiers,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
  const gestureProject=(await api('/api/v1/projects','POST',{name:'Canvas gestures'})).data.project
  const gestureRoot=`/api/v1/projects/${gestureProject.id}/canvases`
  const gestureCanvas=(await api(gestureRoot,'POST',{})).data
  const gesturePath=gestureRoot+'/'+gestureCanvas.id
  const image={...layer('image','Gesture fixture',300,150),documentId:gestureCanvas.id,projectId:gestureProject.id,content:{name:'Gesture fixture'}}
  assert.equal((await api(gesturePath,'PATCH',{expectedRevision:gestureCanvas.revision,upsert:[image],deleteIds:[]})).status,200)
  const openGestureCanvas=async()=>{
    await call('Page.navigate',{url:`${origin}/?view=canvas&project=${gestureProject.id}&canvas=${gestureCanvas.id}`})
    await find(layerSelector(image.id))
  }
  await instantCanvasHistory({call,run,wait,key,mouse,path:gesturePath,id:image.id,api,open:openGestureCanvas,reload,errors,dialogs,until,button})
  await openServer()
  await find('.pp-stage')
  const focus=selector=>run(s=>document.querySelector(s).focus({preventScroll:true}),selector)
  const expectImpact=async(objects,plans,stages,tasks)=>{
    await find('[role=alertdialog]')
    const description=await run(()=>document.getElementById(document.querySelector('[role=alertdialog]').getAttribute('aria-describedby')).textContent)
    assert.equal(description,`将移除 ${objects} 个普通对象、${plans} 份规划、${stages} 个阶段和 ${tasks} 项任务。运行成果保留，删除后可以撤销。`)
  }
  const toolbar=label=>`.canvas-topbar button[aria-label="${label}"]`
  const clickToolbar=async label=>{
    await wait(s=>document.querySelector(s)?.disabled===false,label,toolbar(label))
    await run(s=>{const button=document.querySelector(s);button.focus();button.click()},toolbar(label))
  }
  const stage=plan.draft.board.groups.at(-1)
  const stageHandle=`[data-stage="${stage.id}"] .pp-handle`
  const object=layerSelector(old.id)
  const label=`[data-canvas-label-id="${old.id}"] > button`
  const layerItem=`[data-layer-id="${old.id}"] .canvas-layer-item`
  const expectStoredIds=(objectIds,removedStage)=>until(async()=>{
    assert.deepEqual((await api(path)).data.document.objectIds,objectIds)
    const plans=(await api(planPath)).data.plans
    assert.deepEqual(plans.map(p=>p.id),[plan.id])
    assert.deepEqual(plans[0].draft.board.groups.map(g=>g.id),plan.draft.board.groups.filter(g=>g.id!==removedStage).map(g=>g.id))
    assert.deepEqual(plans[0].draft.tasks.map(t=>t.id),plan.draft.tasks.filter(t=>!removedStage||t.groupId!==removedStage).map(t=>t.id))
    return true
  },'persisted object, plan, stage and task IDs')

  for(const target of [object,label,layerItem]){
    await focus(stageHandle)
    await find(`[data-stage="${stage.id}"].pp-selected`)
    if(target===object){
      for(let tabs=0;tabs<60&&!await run(s=>document.activeElement.matches(s),object);tabs++)await key('Tab','Tab',0,9)
    }else await focus(target)
    assert.equal(await run(s=>document.activeElement.matches(s),target),true,target)
    if(target===layerItem)await clickToolbar('删除')
    else await key('Delete','Delete',0,46)
    assert.equal(await run(()=>!!document.querySelector('[role=alertdialog]')),false,target)
    await expectStoredIds([])
    await clickToolbar('撤销')
    await expectStoredIds([old.id])
    await find(object)
  }
  await focus(stageHandle)
  const layerPoint=await run(s=>{
    const {left,top,width,height}=document.querySelector(s).getBoundingClientRect()
    return {x:left+width/2,y:top+height/2}
  },layerItem)
  await mouse('mousePressed',layerPoint,8)
  await mouse('mouseReleased',layerPoint,8)
  for(const target of [layerItem,label,object]){
    await focus(target)
    assert.equal(await run(s=>document.activeElement.matches(s),target),true)
    await find(object+'.selected')
    await find(`[data-stage="${stage.id}"].pp-selected`)
  }
  const taskCount=plan.draft.tasks.filter(t=>t.groupId===stage.id).length
  await key('Delete','Delete',0,46)
  await expectImpact(1,0,1,taskCount)
  await button('取消','[role=alertdialog]')
  await expectStoredIds([old.id])
  await clickToolbar('删除')
  await expectImpact(1,0,1,taskCount)
  await button('删除','[role=alertdialog]')
  await expectStoredIds([],stage.id)
  await clickToolbar('撤销')
  await expectStoredIds([old.id])
  console.log('PASS stage to text by native Tab, label and layer focus, mixed selection cancel/delete/undo with persisted IDs')
  await openServer()
  await find('.pp-stage')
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
  await focus('.pp-stage.pp-selected .pp-handle')
  await key('Delete','Delete')
  const selectedStages=await run(()=>[...document.querySelectorAll('.pp-stage.pp-selected')].map(el=>el.dataset.stage))
  await expectImpact(0,0,2,plan.draft.tasks.filter(task=>selectedStages.includes(task.groupId)).length)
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
  await focus('.pp-stage.pp-selected .pp-handle')
  await key('Delete','Delete')
  await expectImpact(1,1,plan.draft.board.groups.length,plan.draft.tasks.length)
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
  await run(()=>{window.failPlanUndo=true})
  await button('撤销','.undo-toast')
  await wait(()=>document.querySelector('.undo-toast')?.textContent.includes('注入规划撤销失败'),'failed inverse retains retry notice')
  if(process.env.FORGE_PP12_UNDO_FAILURE_SCREENSHOT){const {data}=await call('Page.captureScreenshot',{format:'png'});await writeFile(process.env.FORGE_PP12_UNDO_FAILURE_SCREENSHOT,Buffer.from(data,'base64'))}
  assert.equal(await run(()=>!!document.querySelector('.pp-stage')),false,'failed undo does not restore plan')
  assert.deepEqual((await api(planPath)).data.plans,[],'failed inverse keeps archived plan')
  await button('撤销','.undo-toast')
  await wait(()=>!!document.querySelector('.pp-stage')&&!!document.querySelector('.canvas-object')&&!document.querySelector('.undo-toast'),'undo retry succeeds')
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
    const clickNode=async(selector,modifiers=0)=>{
      const point=await wait(async selector=>{
        const target=document.querySelector(selector)
        if(!target)return false
        const before=target.getBoundingClientRect()
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const r=target.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
        return before.x===r.x&&before.y===r.y&&before.width===r.width&&target.contains(document.elementFromPoint(x,y))&&{x,y}
      },'unobstructed '+selector,selector)
      await mouse('mousePressed',point,modifiers)
      await mouse('mouseReleased',point,modifiers)
    }
    const storedPlan=async()=>{
      const {data}=await api(planPath)
      assert.deepEqual(data.plans.map(plan=>plan.id),[created.data.planId])
      return data.plans[0]
    }
    const original=await storedPlan()
    const [stage,...siblings]=original.draft.board.groups
    const stageHandle=`[data-stage="${stage.id}"] .pp-handle`
    const remainingTasks=original.draft.tasks.filter(task=>task.groupId!==stage.id)
    const removedCount=original.draft.tasks.length-remainingTasks.length
    await clickNode(stageHandle)
    await find('.pp-stage.pp-selected')
    await clickNode('.pp-overview-open',8)
    await find('.pp-overview.pp-selected')
    await clickNode('.pp-overview-open',8)
    assert.equal(await run(()=>!!document.querySelector('.pp-overview.pp-selected')),false)
    await find('.pp-stage.pp-selected')
    await clickNode('.pp-overview-open')
    await find('.pp-overview.pp-selected')
    await focus(stageHandle)
    await key('Delete','Delete')
    await expectImpact(0,0,1,removedCount)
    await button('取消','[role=alertdialog]')
    const cancelled=await storedPlan()
    assert.equal(cancelled.draft_version,original.draft_version)
    assert.deepEqual(cancelled.draft,original.draft)
    for(const control of ['.pp-stage [aria-label="重命名阶段"]',toolbar('删除')]){
      await focus(control)
      await key('Backspace','Backspace')
      assert.equal(await run(()=>!!document.querySelector('[role=alertdialog]')),false,control)
    }
    await run(()=>document.querySelector('.pp-stage [aria-label="重命名阶段"]').click())
    await wait(()=>document.activeElement.matches('input[aria-label="阶段名称"]'),'stage name editing')
    await run(()=>document.activeElement.select())
    await key('Backspace','Backspace',0,8)
    assert.equal(await run(()=>document.activeElement.value),'')
    assert.equal(await run(()=>!!document.querySelector('[role=alertdialog]')),false)
    await key('Escape','Escape')
    await clickNode('.pp-overview-open')
    await find('.pp-overview.pp-selected')
    await focus(stageHandle)
    if(width===950)await clickToolbar('删除')
    else if(width===390)await key('Delete','Delete')
    else await key('Backspace','Backspace')
    await expectImpact(0,0,1,removedCount)
    await button('删除','[role=alertdialog]')
    const expectStageDeleted=async()=>{
      await wait(n=>document.querySelectorAll('.pp-stage').length===n,'remaining stages',siblings.length)
      const stored=await storedPlan()
      assert.deepEqual(stored.draft.board.groups,siblings)
      assert.deepEqual(stored.draft.tasks.map(task=>task.id),remainingTasks.map(task=>task.id))
    }
    await expectStageDeleted()
    await clickToolbar('撤销')
    await find(stageHandle)
    assert.deepEqual((await storedPlan()).draft,original.draft)
    await clickToolbar('重做')
    await expectStageDeleted()
    await wait((projectId,canvasId)=>{
      const saved=JSON.parse(localStorage.getItem('forge.canvas.workspace.v1:'+JSON.stringify([projectId,canvasId])))
      const matrix=new DOMMatrix(getComputedStyle(document.querySelector('.canvas-world')).transform)
      const layout=document.querySelector('.canvas-layout')
      return saved&&Math.abs(saved.viewport.x-matrix.e)<0.01&&Math.abs(saved.viewport.y-matrix.f)<0.01&&
        Math.abs(saved.viewport.zoom/100-matrix.a)<0.001&&saved.inspectorOpen===!layout.classList.contains('inspector-closed')&&
        saved.layersOpen===!layout.classList.contains('layers-closed')
    },'framed viewport and panels saved before reload',project.id,canvas.id)
    await reload()
    await expectStageDeleted()
    await clickNode('.pp-overview-open')
    await find('.pp-overview.pp-selected')
    await clickToolbar('删除')
    await expectImpact(0,1,siblings.length,remainingTasks.length)
    await button('删除','[role=alertdialog]')
    await wait(()=>!document.querySelector('.pp-overview'),'plan removed')
    assert.deepEqual((await api(planPath)).data.plans,[])
    console.log('PASS focused stage and toolbar deletion, cancel, sibling IDs, undo, redo and reload at '+width+'x'+height)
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
