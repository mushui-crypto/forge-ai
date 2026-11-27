import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp, rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {canvasHistoryCommand} from './lib/canvas-browser-controls.mjs'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'

const typography=process.argv.includes('--typography')
const connection=new URL(process.env.FORGE_CANVAS_TEXT_FIXTURE_DATABASE)
assert.equal(connection.hostname,'127.0.0.1')
assert.match(connection.pathname,/^\/forge_canvas_text_[a-f0-9]+$/)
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
const profile=await mkdtemp(join(tmpdir(),'forge-canvas-text-'))
let server,vite,browser,socket
try {
  assert.equal((await pool.query("SELECT to_regclass('public.projects') as projects")).rows[0].projects,null,'Requires an empty disposable database')
  await migratePostgres(pool)
  server=createForgeServer({environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true},pool)
  await new Promise(resolve=>server.listen(0,local,resolve))
  vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host',local,'--port',String(webPort),'--strictPort'],
    {env:{PATH:process.env.PATH,FORGE_SERVER_PORT:String(server.address().port)},stdio:'ignore'})
  await until(async()=>(await fetch(origin)).ok,'Vite')
  const chromeArgs=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,origin]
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
  const key=async(value,modifiers=0)=>{
    const virtualKey={Backspace:8,Enter:13,Escape:27,ArrowDown:40}[value]
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key:value,code:value,modifiers,windowsVirtualKeyCode:virtualKey})
  }
  const type=async(selector,value)=>{
    await run(s=>{const input=document.querySelector(s);input.focus();input.select()},selector)
    if(value==='')await key('Backspace')
    else await call('Input.insertText',{text:value})
    await key('Enter')
  }
  const select=async(label,option)=>{
    const trigger=`[aria-label="${label}"]`
    await run(s=>document.querySelector(s).focus(),trigger)
    await key('ArrowDown')
    await wait(option=>[...document.querySelectorAll('[role=option]')].some(e=>e.innerText.trim()===option),option,option)
    await run(option=>[...document.querySelectorAll('[role=option]')].find(e=>e.innerText.trim()===option).click(),option)
    await wait(s=>document.activeElement===document.querySelector(s),'Select restores keyboard focus',trigger)
  }
  const pointer=(type,x,y,extra={})=>call('Input.dispatchMouseEvent',{type,x,y,...extra})
  const navigate=url=>call('Page.navigate',{url})
  const reload=async()=>{
    await run(()=>{window.canvasFixtureBeforeReload=true})
    await call('Page.reload')
    await wait(()=>!window.canvasFixtureBeforeReload&&document.readyState==='complete','page reload')
  }
  const dimensions=(width,height)=>call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
  const selector=id=>`[data-canvas-object-id="${id}"]`
  const styles=id=>until(()=>run(s=>{
    const node=document.querySelector(s),text=node?.querySelector('.canvas-text-edit')
    if(!text)return null
    const style=getComputedStyle(text)
    const r=node.getBoundingClientRect(),t=text.getBoundingClientRect()
    return {size:style.fontSize,weight:style.fontWeight,align:style.textAlign,height:node.offsetHeight,
      screenHeight:r.height,screenWidth:r.width,textWidth:t.width,editable:text.isContentEditable,text:text.innerText}
  },selector(id)),'canvas text is rendered')
  async function properties(id){
    await click(selector(id))
    await find('.canvas-text-controls')
  }
  const control=label=>'[aria-label="'+label+'"]'
  const doubleClickText=async id=>{
    const box=await run(s=>{
      const node=document.querySelector(s+' .canvas-text-edit')
      const {left,top,width,height}=node.getBoundingClientRect()
      return {x:left+width/2,y:top+Math.min(height/2,12)}
    },selector(id))
    for(const clickCount of [1,2]){
      await pointer('mousePressed',box.x,box.y,{button:'left',buttons:1,clickCount})
      await pointer('mouseReleased',box.x,box.y,{button:'left',clickCount})
    }
  }
  const evaluate=expression=>run(source=>eval(source),expression)
  const history=label=>canvasHistoryCommand({call,evaluate,until:expression=>until(()=>evaluate(expression),expression)},label)
  const layout=id=>run(s=>{
    const object=document.querySelector(s),editor=object.querySelector('.canvas-text-edit')
    const style=getComputedStyle(editor),box=object.getBoundingClientRect(),text=editor.getBoundingClientRect()
    return {family:style.fontFamily,line:style.lineHeight,spacing:style.letterSpacing,
      offset:text.top-box.top,remaining:box.bottom-text.bottom,width:box.width,textWidth:text.width}
  },selector(id))
  async function checkTypography(id,saved){
    await properties(id)
    assert.equal(await run(()=>document.querySelector('.canvas-text-controls legend').textContent),'字体排印')
    assert.ok(await run(()=>document.querySelector('[aria-label="字体"]').parentElement.matches('.canvas-text-controls')))
    assert.ok(await run(()=>['字重','行高'].every((label,index)=>
      document.querySelector('[aria-label="'+label+'"]').closest('.canvas-text-control-row')===
      document.querySelector(index===0?'[aria-label="字号"]':'[aria-label="字距"]').closest('.canvas-text-control-row'))))
    const bottom=control('文字底对齐')
    assert.deepEqual(await run(s=>{
      const button=document.querySelector(s)
      return [button.disabled,button.title]
    },bottom),[true,'固定尺寸文本框可调整垂直对齐'])
    await select('字体','Georgia')
    await saved('textFont','serif')
    await select('字重','600')
    await saved('textFontWeight','600')
    await type(control('行高'),'32')
    await saved('textLineHeight',32)
    await type(control('字距'),'2.5')
    await saved('textLetterSpacing',2.5)
    const formatted=await layout(id)
    assert.match(formatted.family,/Georgia/)
    assert.deepEqual([formatted.line,formatted.spacing],['32px','2.5px'])
    await history('撤销')
    await saved('textLetterSpacing',undefined)
    await history('重做')
    await saved('textLetterSpacing',2.5)
    await properties(id)
    await type(control('行高'),'')
    await saved('textLineHeight',undefined)
    await wait(()=>document.querySelector('[aria-label="行高"]')?.value==='','automatic line height field')
    assert.notEqual((await layout(id)).line,'32px')
    await type(control('字号'),'24')
    await saved('textFontSize',24)
    await select('文本框尺寸','固定尺寸')
    await saved('textSizing','fixed')
    await type(control('高度'),'240')
    await wait(s=>document.querySelector(s).offsetHeight===240,'fixed height',selector(id))
    await run(s=>document.querySelector(s).scrollIntoView({block:'center'}),bottom)
    const hover=await run(s=>{const b=document.querySelector(s),r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,title:b.title,bg:getComputedStyle(b).backgroundColor}},bottom)
    assert.equal(hover.title,'文字底对齐')
    await pointer('mouseMoved',hover.x,hover.y)
    await wait((s,bg)=>document.querySelector(s).matches(':hover')&&getComputedStyle(document.querySelector(s)).backgroundColor!==bg,'alignment hover feedback',bottom,hover.bg)
    await run(s=>document.querySelector(s).focus(),bottom)
    assert.ok(await run(s=>document.activeElement===document.querySelector(s),bottom))
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32})
    await saved('textVerticalAlign','bottom')
    assert.equal(await run(s=>document.querySelector(s).getAttribute('aria-pressed'),bottom),'true')
    const placed=await layout(id)
    assert.ok(placed.offset>40&&placed.remaining<3,JSON.stringify(placed))
    await history('撤销')
    await saved('textVerticalAlign',undefined)
    assert.ok((await layout(id)).offset<3)
    await history('重做')
    await saved('textVerticalAlign','bottom')
    await properties(id)
    await select('文本框尺寸','自动高度')
    await saved('textSizing','auto-height')
    assert.equal(await run(s=>document.querySelector(s).disabled,bottom),true)
    assert.ok((await layout(id)).offset<3)
    await select('文本框尺寸','固定尺寸')
    await saved('textSizing','fixed')
    assert.equal(await run(s=>document.querySelector(s).getAttribute('aria-pressed'),bottom),'true')
  }
  await call('Page.enable');await call('Runtime.enable')
  await dimensions(1440,900)
  await wait(()=>document.querySelectorAll('button').length>0,'local startup')
  const seeded=await run(async()=>{
    const {appRuntime}=await import('/src/app/bootstrap/runtime.ts')
    const runtime=await appRuntime.initializeFresh()
    const seeded=await runtime.value.development.seed('SoulPact')
    localStorage.setItem('forge-ui-current-project-v1',seeded.value.projectId)
    return seeded.value
  })
  await navigate(`${origin}/#canvas`)
  await reload()
  await find('[aria-label="添加画布文本"]')
  const localCount=await run(()=>document.querySelectorAll('[data-canvas-object-id]').length)
  await type('[aria-label="画布缩放百分比"]','150')
  const board=await run(()=>{
    const {left,top}=document.querySelector('.canvas-stage-scroll').getBoundingClientRect()
    return {x:left+395,y:top+195}
  })
  await click('[aria-label="添加画布文本"]')
  await pointer('mousePressed',board.x,board.y,{button:'left',clickCount:1})
  await pointer('mouseMoved',board.x+245,board.y+110,{button:'left',buttons:1})
  await pointer('mouseReleased',board.x+245,board.y+110,{button:'left',clickCount:1})
  await find('.canvas-text-draft')
  const draft=()=>run(()=>{
    const node=document.querySelector('.canvas-text-draft'),r=node.getBoundingClientRect(),world=node.parentElement.getBoundingClientRect()
    const scale=new DOMMatrix(getComputedStyle(node.parentElement).transform).a
    return {x:r.x,y:r.y,worldX:world.x,worldY:world.y,width:r.width,height:r.height,left:node.offsetLeft,top:node.offsetTop,
      cssWidth:node.offsetWidth,cssHeight:node.offsetHeight,scale,value:node.value,focused:document.activeElement===node}
  })
  const rect=await draft()
  const closeTo=(a,b)=>assert.ok(Math.abs(a-b)<2,`${a} should be close to ${b}`)
  closeTo(rect.x,board.x);closeTo(rect.y,board.y);closeTo(rect.width,245);closeTo(rect.height,110)
  assert.equal(rect.scale,1.5)
  await call('Input.insertText',{text:'文本缩放校验：第一行\n第二行'})
  await key('Backspace')
  await call('Input.insertText',{text:'行'})
  await pointer('mouseWheel',board.x+50,board.y+35,{deltaY:-25,deltaX:0,modifiers:2})
  await wait(()=>new DOMMatrix(getComputedStyle(document.querySelector('.canvas-world')).transform).a>1.5,'zoom with editor focused')
  await pointer('mouseWheel',board.x+50,board.y+35,{deltaY:12,deltaX:27})
  await wait(x=>Math.abs(document.querySelector('.canvas-text-draft').getBoundingClientRect().x-x)>2,'pan with editor focused',rect.x)
  const moved=await draft()
  assert.equal(moved.value,'文本缩放校验：第一行\n第二行');assert.ok(moved.focused)
  for(const [actual,expected] of [[moved.x,moved.worldX+moved.left*moved.scale],[moved.y,moved.worldY+moved.top*moved.scale],[moved.width,moved.cssWidth*moved.scale],[moved.height,moved.cssHeight*moved.scale]])closeTo(actual,expected)
  await run(()=>document.activeElement.blur())
  const localId=await wait(()=>{
    const editor=[...document.querySelectorAll('.canvas-object .canvas-text-edit')].find(e=>e.innerText.includes('文本缩放校验'))
    const id=editor?.closest('[data-canvas-object-id]').dataset.canvasObjectId
    return id&&!id.startsWith('draft:')&&id
  },'local text committed after blur').catch(async error=>{
    console.error(await run(()=>({body:document.body.innerText.slice(-1200),objects:[...document.querySelectorAll('[data-canvas-object-id]')].map(e=>[e.dataset.canvasObjectId,e.innerText]),draft:document.querySelector('.canvas-text-draft')?.value})))
    throw error
  })
  assert.equal(await run(()=>document.querySelectorAll('[data-canvas-object-id]').length),localCount+1)
  const localObject=()=>run(async ({projectId,documentId},id)=>{
    const {appRuntime}=await import('/src/app/bootstrap/runtime.ts')
    const runtime=await appRuntime.connectExisting()
    const doc=await runtime.value.canvas.getDocument({projectId,documentId})
    return doc.value.objects.find(object=>object.id===id)
  },seeded,localId)
  const savedLocal=(field,value)=>until(async()=>(await localObject()).content[field]===value,`local ${field} persisted`)
  const initial=await styles(localId)
  assert.equal(initial.size,'16px');assert.equal(initial.weight,'400')
  await find('.canvas-text-controls')
  await type('[aria-label="字号"]','34');await select('字重','700');await click(control('文字水平居中'))
  await savedLocal('textAlign','center')
  const styled=await styles(localId)
  assert.equal(styled.size,'34px');assert.equal(styled.weight,'700');assert.equal(styled.align,'center')
  assert.ok(styled.height>initial.height)
  closeTo(styled.screenWidth,styled.textWidth)
  await select('文本框尺寸','固定尺寸')
  await savedLocal('textSizing','fixed')
  const fixed=(await styles(localId)).height
  await type('[aria-label="字号"]','46')
  await savedLocal('textFontSize',46)
  assert.equal((await styles(localId)).height,fixed)
  await select('文本框尺寸','自动高度')
  await savedLocal('textSizing','auto-height')
  assert.ok((await styles(localId)).height>fixed)
  await reload();await find(selector(localId)+' .canvas-text-edit')
  assert.deepEqual(Object.values(await styles(localId)).slice(0,3),['46px','700','center'])
  assert.equal(await run(()=>localStorage.getItem('forge-ui-current-project-v1')),seeded.projectId)
  await dimensions(390,844)
  await wait(()=>document.querySelector('.canvas-workspace').getBoundingClientRect().width<=390,'narrow canvas')
  await properties(localId)
  assert.equal(await run(()=>{
    const {left,right}=document.querySelector('.canvas-text-controls').getBoundingClientRect()
    return left>=0&&right<=innerWidth
  }),true)
  await dimensions(1440,900)
  console.log('PASS Chrome local text, focus, zoom/pan geometry, sizing and persistence')

  if(typography){
    await checkTypography(localId,savedLocal)
    await reload();await find(selector(localId))
    assert.equal((await localObject()).id,localId)
    assert.equal((await localObject()).content.textFont,'serif')
    assert.equal((await localObject()).content.textLetterSpacing,2.5)
    assert.equal((await localObject()).content.textVerticalAlign,'bottom')
    assert.equal((await localObject()).content.textLineHeight,undefined)
    await type(control('画布缩放百分比'),'150')
    await doubleClickText(localId)
    await wait(()=>document.activeElement?.matches('.canvas-text-edit[contenteditable]'),'zoomed double-click editor focused')
    const editing=await layout(localId)
    closeTo(editing.width,editing.textWidth)
    const camera=await run(()=>document.querySelector('.canvas-world').style.transform)
    await pointer('mouseWheel',board.x,board.y,{deltaX:22,deltaY:16})
    await wait(transform=>document.querySelector('.canvas-world').style.transform!==transform,'pan existing text editor',camera)
    assert.ok(await run(()=>document.activeElement?.matches('.canvas-text-edit[contenteditable]')))
    await call('Input.insertText',{text:' 已编辑'})
    await run(()=>document.activeElement.blur())
    await until(async()=>(await localObject()).content.text.includes('已编辑'),'double-click edit persisted')
    await dimensions(390,844)
    await wait(()=>innerWidth===390,'390px viewport')
    await properties(localId)
    assert.ok(await run(()=>[...document.querySelectorAll('.canvas-text-controls input,.canvas-text-controls button')].every(control=>{
      const r=control.getBoundingClientRect()
      return r.width>0&&r.left>=0&&r.right<=innerWidth
    })))
    await dimensions(1440,900)
    console.log('PASS Chrome Local typography, history, reload, 390px and zoomed text editing')
  }

  const api=(url,method='GET',body)=>run(async(url,method,body)=>{
    const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]??'')
    const response=await fetch(url,{method,headers:{'content-type':'application/json','idempotency-key':crypto.randomUUID(),'x-csrf-token':csrf},
      ...(body==null?{}:{body:JSON.stringify(body)})})
    return {status:response.status,...await response.json()}
  },url,method,body)
  const register=async()=>{
    const response=await api('/api/v1/auth/register','POST',{email:`canvas-${randomUUID()}@example.test`,
      password:'Fixture-Canvas-Typography-42!',displayName:'Canvas Fixture'})
    assert.equal(response.status,201,JSON.stringify(response.error))
    return response.data.user
  }
  await register()
  const project=(await api('/api/v1/projects','POST',{name:'Canvas typography fixture'})).data.project
  const root=`/api/v1/projects/${project.id}/canvases`
  const canvas=(await api(root,'POST',{})).data
  const path=`${root}/${canvas.id}`
  const layer=(kind,name,x,y)=>({id:randomUUID(),projectId:project.id,documentId:canvas.id,kind,position:{x,y},
    size:{width:175,height:60},content:{name,text:'旧文本\n兼容校验',...(kind==='text'?{textMode:'canvas',textSizing:'auto-height'}:{})},references:[],source:{kind:'manual'}})
  const old=layer('text','旧文本',40,80),other=layer('reference','原有对象',300,80)
  const seededServer=await api(path,'PATCH',{expectedRevision:canvas.revision,upsert:[old,other],deleteIds:[]})
  assert.equal(seededServer.status,200,JSON.stringify(seededServer.error))
  async function openServer(){
    await navigate(`${origin}/?mode=server&fixture=${randomUUID()}`)
    await wait(name=>[...document.querySelectorAll('.workspace-project-tile strong')].some(item=>item.innerText===name),'project tile',project.name)
    await run(name=>[...document.querySelectorAll('.workspace-project-tile')].find(item=>item.querySelector('strong').innerText===name).click(),project.name)
    await button('画布','.server-tabbar')
    await find(selector(old.id)+' .canvas-text-edit')
  }
  const savedServer=(field,value)=>until(async()=>(await api(path)).data.objects.find(o=>o.id===old.id)?.content[field]===value,`server ${field} persisted`)
  await openServer()
  const order=await run(()=>[...document.querySelectorAll('[data-canvas-object-id]')].map(e=>e.dataset.canvasObjectId))
  assert.deepEqual(order,[old.id,other.id])
  const original=await styles(old.id)
  assert.deepEqual([original.size,original.weight,original.align],['16px','400','start'])
  await properties(old.id)
  await button('Workflow','.canvas-inspector-tabs')
  await wait(()=>document.querySelector('.canvas-workflow-binding')?.innerText.includes('Workflow 节点'),'existing Workflow entry')
  await button('属性','.canvas-inspector-tabs')
  await type('[aria-label="字号"]','28');await select('字重','700');await click(control('文字右对齐'))
  await savedServer('textAlign','right')
  const stored=await api(path)
  const persisted=stored.data.objects.find(o=>o.id===old.id)
  assert.equal(persisted.content.textFontSize,28)
  assert.equal(persisted.content.textFontWeight,'bold')
  assert.equal(persisted.content.textAlign,'right')
  assert.deepEqual(stored.data.document.objectIds,order)
  await openServer()
  assert.deepEqual(Object.values(await styles(old.id)).slice(0,3),['28px','700','right'])
  await properties(old.id)
  await click('[aria-label="锁定 旧文本"]')
  await savedServer('locked',true)
  await doubleClickText(old.id)
  assert.equal((await styles(old.id)).editable,false)
  await wait(()=>document.querySelector('[aria-label="字号"]')?.matches(':disabled'),'font size is disabled')
  await click('[aria-label="解锁 旧文本"]')
  await savedServer('locked',false)
  await doubleClickText(old.id)
  await wait(()=>document.activeElement?.matches('.canvas-text-edit[contenteditable]'),'unlocked text can be edited')
  await key('Escape')
  const last=(await api(path)).data
  const concurrent=last.objects.find(o=>o.id===old.id)
  concurrent.content.textFontSize=32
  assert.equal((await api(path,'PATCH',{expectedRevision:last.document.revision,upsert:[concurrent],deleteIds:[],objectIds:order})).status,200)
  await type('[aria-label="字号"]','40')
  await wait(()=>[...document.querySelectorAll('button')].some(b=>b.innerText==='放弃修改并重新读取'),'save conflict')
  await button('放弃修改并重新读取')
  await wait(s=>getComputedStyle(document.querySelector(s+' .canvas-text-edit')).fontSize==='32px','restore remote style',selector(old.id))
  await openServer()
  assert.equal((await styles(old.id)).size,'32px')
  assert.deepEqual((await api(path)).data.document.objectIds,order)
  if(typography){
    await openServer()
    await checkTypography(old.id,savedServer)
    const reloaded=(await api(path)).data.objects.find(object=>object.id===old.id)
    assert.ok(reloaded)
    await openServer()
    const chromeStyles=await layout(old.id)
    assert.match(chromeStyles.family,/Georgia/)
    assert.equal(chromeStyles.spacing,'2.5px')
    assert.equal((await styles(old.id)).weight,'600')
    assert.equal(reloaded.content.textLineHeight,undefined)
    assert.equal(reloaded.content.textVerticalAlign,'bottom')
    const revision=(await api(path)).data
    const external=revision.objects.find(object=>object.id===old.id)
    external.content.textLetterSpacing=4
    assert.equal((await api(path,'PATCH',{expectedRevision:revision.document.revision,upsert:[external],deleteIds:[],objectIds:order})).status,200)
    await properties(old.id)
    await type(control('字距'),'8')
    await button('放弃修改并重新读取')
    await wait(s=>getComputedStyle(document.querySelector(s+' .canvas-text-edit')).letterSpacing==='4px','typography conflict restored authoritative value',selector(old.id))
    assert.equal((await api(path)).data.objects.find(object=>object.id===old.id).content.textLetterSpacing,4)
    console.log('PASS Chrome Server typography, history, reload and revision conflict')
  }
  const viewer=await register()
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'viewer','active')",[randomUUID(),project.id,viewer.id])
  await openServer()
  await doubleClickText(old.id)
  assert.equal((await styles(old.id)).editable,false)
  assert.equal(await run(()=>document.querySelector('[aria-label="添加画布文本"]').disabled),true)
  await properties(old.id)
  await wait(()=>document.querySelector('[aria-label="字号"]')?.matches(':disabled'),'font size is disabled')
  console.log('PASS Chrome Server Mode legacy style, save/reload, order, locking, conflict recovery and viewer')
} finally {
  socket?.close()
  browser?.kill()
  vite?.kill()
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  await pool.end()
  await delay(300)
  await rm(profile,{recursive:true,force:true})
}
