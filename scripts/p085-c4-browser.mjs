import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createPostgresPool, createPostgresRepositories } from '../server/src/persistence/postgres.ts'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

try{process.loadEnvFile('.env.postgres')}catch{/* use injected test database */}
const connectionString=process.env.DATABASE_URL_TEST
if(!connectionString)throw Error('DATABASE_URL_TEST is required for the C4 browser test.')
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<120;i++){try{if(await fn())return}catch{}await sleep(100)}throw Error(`Timed out: ${label}`)}
const apiPort=await freePort(),vitePort=await freePort(),debugPort=await freePort(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-p085-c4-chrome-')),origin=`http://127.0.0.1:${vitePort}`
const api=spawn(process.execPath,['--experimental-strip-types','server/src/index.ts','--api-only'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',NODE_OPTIONS:'',HOST:'127.0.0.1',PORT:String(apiPort),FORGE_API_PORT:String(apiPort),CORS_ORIGINS:origin,DATABASE_URL:connectionString,AUTH_REGISTRATION_ENABLED:'true'}})
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,FORGE_SERVER_PORT:String(apiPort)}})
let logs='',browser,socket
for(const child of [api,vite])for(const stream of [child.stdout,child.stderr])stream.setEncoding('utf8').on('data',chunk=>{logs+=chunk})
try{
  await wait(async()=>(await fetch(`${origin}/api/v1/health`)).ok,'API and Vite')
  browser=spawn(chrome,['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,`${origin}/?mode=server`],{stdio:'ignore'})
  await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome DevTools')
  const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(item=>item.type==='page'&&item.url.startsWith(origin));assert.ok(tab)
  socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
  const pending=new Map();let commandId=0
  socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(!message.id||!pending.has(message.id))return;const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
  const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
  await call('Page.enable');await call('Runtime.enable');await call('Network.enable')
  await call('Network.setExtraHTTPHeaders',{headers:{'x-forge-test-client-ip':`c4-chrome-${Date.now()}-${Math.random()}`}})
  await wait(()=>evaluate("!!document.querySelector('.server-auth-card input[type=email]')"),'Server Mode sign-in form')
  await wait(()=>evaluate("!document.querySelector('.server-auth-card form button')?.disabled"),'session check')
  await evaluate("document.querySelector('.server-text-button').click()")
  await wait(()=>evaluate("document.querySelectorAll('.server-auth-card input').length===3"),'registration form')
  const email=`c4-browser-${Date.now()}@forge.example`
  await evaluate("document.querySelector('.server-auth-card input').focus()")
  await call('Input.insertText',{text:email});await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab'});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab'});await call('Input.insertText',{text:'C4 Browser'});await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab'});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab'});await call('Input.insertText',{text:'Forge-C4-Browser-Password-42!'})
  await evaluate("document.querySelector('.server-auth-card form button').click()")
  await wait(()=>evaluate("document.querySelector('.server-context-trigger')?.innerText.includes('My First Project')"),'registration and default project')
  assert.equal(await evaluate("!!document.querySelector('.server-tabbar')"),false)
  const defaultId=await evaluate("fetch('/api/v1/projects').then(r=>r.json()).then(r=>r.data.projects[0].id)")
  const createProject=async(name,fromPicker=false)=>{
    if(fromPicker)await evaluate("document.querySelector('.server-context-trigger').click()")
    await evaluate(`[...document.querySelectorAll(${JSON.stringify(fromPicker?'.server-context-popover button':'.server-creation-home button')})].find(button=>button.innerText==='新建项目').click()`)
    await wait(()=>evaluate("!!document.querySelector('.server-project-dialog input')"),'project creation dialog')
    await evaluate("document.querySelector('.server-project-dialog input').focus()")
    await call('Input.insertText',{text:name})
    await evaluate("document.querySelector('.server-project-dialog form button').click()")
    await wait(()=>evaluate(`document.querySelector('.server-context-trigger')?.innerText===${JSON.stringify(name)}`),'new project selected on home')
  }
  await createProject('C4 Browser Cloud Project')
  await createProject('C4 Browser Second Project',true)
  await evaluate("document.querySelector('.server-context-trigger').click()")
  await wait(()=>evaluate("!!document.querySelector('.server-context-popover input')"),'searchable project picker')
  await call('Input.insertText',{text:'Cloud Project'})
  assert.equal(await evaluate("document.querySelectorAll('.server-context-options button').length"),1)
  await evaluate("document.querySelector('.server-context-options button').click()")
  await wait(()=>evaluate("document.querySelector('.server-context-trigger')?.innerText==='C4 Browser Cloud Project'"),'project switch')
  const projectId=await evaluate("fetch('/api/v1/projects').then(r=>r.json()).then(r=>r.data.projects.find(p=>p.name==='C4 Browser Cloud Project').id)")
  assert.notEqual(projectId,defaultId)
  await evaluate("[...document.querySelectorAll('.server-creation-item')].find(button=>button.querySelector('strong').innerText==='C4 Browser Cloud Project').click()")
  await wait(()=>evaluate("!!document.querySelector('.server-tabbar')"),'enter project')
  await evaluate("[...document.querySelectorAll('.server-tabbar button')].find(button=>button.innerText==='画布').click()")
  await wait(()=>evaluate("document.querySelector('.server-section-head')?.innerText.includes('画布')"),'Canvas panel')
  await evaluate("[...document.querySelectorAll('.server-section-head button')].find(button=>button.innerText.includes('新建画布')).click()")
  await wait(()=>evaluate("[...document.querySelectorAll('.server-record summary')].length>0"),'server canvas record')
  await evaluate("document.querySelector('.server-record').open=true;document.querySelector('.server-record button').click()")
  await wait(()=>evaluate("!!document.querySelector('textarea[aria-label=\"文本对象内容\"]')"),'canvas editor')
  await evaluate("document.querySelector('textarea[aria-label=\"文本对象内容\"]').focus()")
  await call('Input.insertText',{text:'Persisted in PostgreSQL'})
  await wait(()=>evaluate("!document.querySelector('.server-canvas-editor > form button')?.disabled"),'canvas save enabled')
  await evaluate("document.querySelector('.server-canvas-editor > form button').click()")
  await wait(()=>evaluate("document.body.innerText.includes('Persisted in PostgreSQL')"),'Canvas save')
  const browserApi=async(path,method='GET',body)=>evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');const response=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},credentials:'include',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':csrf}:{}),'Idempotency-Key':crypto.randomUUID()},${body===undefined?'':'body:'+JSON.stringify(JSON.stringify(body))}});return {status:response.status,body:await response.json()}})()`)
  const assetId=randomUUID(),stamp=new Date().toISOString()
  const fixturePool=createPostgresPool(connectionString)
  try{
    await createPostgresRepositories(fixturePool).assets.save(defaultId,{
      id:assetId,projectId:defaultId,name:'C4 Browser Asset',type:'concept',currentVersionId:null,
      revision:1,createdAt:stamp,updatedAt:stamp,
    })
  }finally{await fixturePool.end()}
  await evaluate("[...document.querySelectorAll('.server-global-nav button')].find(button=>button.innerText==='首页').click()")
  await wait(()=>evaluate("[...document.querySelectorAll('.server-creation-item strong')].some(item=>item.innerText==='C4 Browser Asset')"),'recent creations includes a real project asset')
  await evaluate("[...document.querySelectorAll('.server-global-nav button')].find(button=>button.innerText==='资产库').click()")
  await wait(()=>evaluate("document.querySelector('.server-global-assets .server-creation-item')?.innerText.includes('My First Project')"),'global asset library shows source project')
  await evaluate("document.querySelector('.server-global-assets .server-creation-item').click()")
  await wait(()=>evaluate("document.querySelector('.server-canvas-editor h3')?.innerText==='C4 Browser Asset'&&document.querySelector('.server-top h1')?.innerText==='My First Project'"),'open asset in source project')
  await evaluate("[...document.querySelectorAll('.server-global-nav button')].find(button=>button.innerText==='首页').click()")
  await evaluate("[...document.querySelectorAll('.server-creation-item')].find(button=>button.querySelector('strong').innerText==='C4 Browser Cloud Project').click()")
  const userBEmail=`c4-browser-b-${Date.now()}@forge.example`,userCEmail=`c4-browser-viewer-${Date.now()}@forge.example`,password='Forge-C4-Browser-Password-42!'
  assert.equal((await browserApi('/api/v1/auth/register','POST',{email:userBEmail,password,displayName:'Browser B'})).status,201)
  const projectBResult=await browserApi('/api/v1/projects','POST',{name:'C4 Browser Project B'});assert.equal(projectBResult.status,201)
  const projectBId=projectBResult.body.data.project.id,projectBPath=`/api/v1/projects/${projectBId}`
  const canvasBResult=await browserApi(`${projectBPath}/canvases`,'POST',{});assert.equal(canvasBResult.status,201)
  const canvasBId=canvasBResult.body.data.id
  const inviteResult=await browserApi(`${projectBPath}/members/invitations`,'POST',{email:userCEmail,role:'viewer'});assert.equal(inviteResult.status,201)
  assert.equal((await browserApi('/api/v1/auth/register','POST',{email:userCEmail,password,displayName:'Browser Viewer'})).status,201)
  assert.equal((await browserApi('/api/v1/invitations/accept','POST',{token:inviteResult.body.data.token})).status,200)
  assert.equal((await browserApi(`${projectBPath}/canvases/${canvasBId}`)).status,200)
  assert.equal((await browserApi(`${projectBPath}/canvases/${canvasBId}`,'PATCH',{expectedRevision:1,role:'owner',userId:projectBResult.body.data.project.ownerId,upsert:[],deleteIds:[]})).status,404)
  assert.equal((await browserApi('/api/v1/auth/login','POST',{email:userBEmail,password})).status,200)
  const viewerMember=(await browserApi(`${projectBPath}/members`)).body.data.members.find(member=>member.email===userCEmail);assert.ok(viewerMember)
  assert.equal((await browserApi(`${projectBPath}/members/${viewerMember.id}/role`,'PATCH',{role:'editor'})).status,200)
  assert.equal((await browserApi('/api/v1/auth/login','POST',{email:userCEmail,password})).status,200)
  const browserObject={id:await evaluate('crypto.randomUUID()'),projectId:projectBId,documentId:canvasBId,kind:'text',position:{x:0,y:0},size:{width:80,height:30},content:{text:'Editor update'},references:[],source:{kind:'manual'},revision:1}
  assert.equal((await browserApi(`${projectBPath}/canvases/${canvasBId}`,'PATCH',{expectedRevision:1,upsert:[browserObject],deleteIds:[]})).status,200)
  assert.equal((await browserApi('/api/v1/auth/login','POST',{email:userBEmail,password})).status,200)
  assert.equal((await browserApi(`${projectBPath}/members/${viewerMember.id}/role`,'PATCH',{role:'viewer'})).status,200)
  assert.equal((await browserApi('/api/v1/auth/login','POST',{email:userCEmail,password})).status,200)
  assert.equal((await browserApi(`${projectBPath}/canvases/${canvasBId}`,'PATCH',{expectedRevision:2,upsert:[{...browserObject,content:{text:'stale editor access'}}],deleteIds:[]})).status,404)
  assert.equal((await browserApi('/api/v1/auth/login','POST',{email,password:'Forge-C4-Browser-Password-42!'})).status,200)
  assert.equal((await browserApi(`/api/v1/projects/${projectBId}`)).status,404)
  assert.equal((await browserApi(`${projectBPath}/canvases/${canvasBId}`)).status,404)
  const serverMode=await evaluate("location.search.includes('mode=server')&&!!document.querySelector('.server-shell')")
  await evaluate("[...document.querySelectorAll('.server-switch')][0].click()")
  await wait(()=>evaluate("location.search.includes('mode=local')&&!!document.querySelector('.app-shell')"),'switch back to Local Mode')
  await call('Page.navigate',{url:`${origin}/?mode=server`})
  await wait(()=>evaluate(`document.querySelector('.server-context-trigger')?.innerText==='C4 Browser Cloud Project'`),'Server Mode reload restores the project session')
  assert.equal(serverMode,true)
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true)
  assert.equal(await evaluate("document.querySelector('.server-composer button.primary').disabled"),true)
  await evaluate("document.querySelector('.server-context-trigger').focus()")
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13})
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await wait(()=>evaluate("document.activeElement?.getAttribute('aria-label')==='搜索项目'"),'keyboard opens and focuses the project picker')
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await wait(()=>evaluate("document.activeElement?.matches('.server-context-trigger')"),'Escape restores picker focus')
  await call('Emulation.clearDeviceMetricsOverride')
  await evaluate("[...document.querySelectorAll('.server-actions button')].find(button=>button.innerText.includes('退出')).click()")
  await wait(()=>evaluate("!!document.querySelector('.server-auth-card input[type=email]')"),'logout clears the server session')
  await wait(()=>evaluate("!document.querySelector('.server-auth-card form button')?.disabled"),'logout cleanup')
  await evaluate("document.querySelector('.server-auth-card input').focus()")
  await call('Input.insertText',{text:email});await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab'});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab'});await call('Input.insertText',{text:'Forge-C4-Browser-Password-42!'})
  await evaluate("document.querySelector('.server-auth-card form button').click()")
  await wait(()=>evaluate("document.querySelector('.server-context-trigger')?.innerText==='C4 Browser Cloud Project'"),'password login restores the server project')
  console.log('PASS independent Chrome: registration/login/logout, default project, both creation entrances, searchable keyboard picker, narrow layout, mixed recent creations, global assets and source navigation, Canvas write, Viewer boundary, cross-project isolation, refresh restore, and Local Mode switch.')
}catch(error){console.error('C4 browser server output:',logs.slice(-3000));throw error}finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(250);await rm(profile,{recursive:true,force:true});if(logs.includes('Forge-C4-Browser-Password-42!'))throw Error('Browser server logs contain the test password.')}
