import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

try{process.loadEnvFile('.env.postgres')}catch{/* use injected test database */}
const connectionString=process.env.DATABASE_URL_TEST
if(!connectionString)throw Error('DATABASE_URL_TEST is required for the D4-R2 live browser test.')
const fixturePool=createPostgresPool(connectionString)
try{await migratePostgres(fixturePool)}finally{await fixturePool.end()}
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<850;i++){try{if(await fn())return}catch{}await sleep(100)}throw Error(`Timed out: ${label}`)}
const apiPort=await freePort(),vitePort=await freePort(),debugPort=await freePort(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-d4-r2-chrome-')),origin=`http://127.0.0.1:${vitePort}`
const api=spawn(process.execPath,['--experimental-strip-types','server/src/index.ts','--api-only'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',NODE_OPTIONS:'',FORGE_AGENT_RUNTIME_ENABLED:'true',FORGE_WORKFLOW_TEXT_ENABLED:'false',HOST:'127.0.0.1',PORT:String(apiPort),FORGE_API_PORT:String(apiPort),CORS_ORIGINS:origin,DATABASE_URL:connectionString,AUTH_REGISTRATION_ENABLED:'true'}})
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
  await call('Network.setExtraHTTPHeaders',{headers:{'x-forge-test-client-ip':`d4r2-chrome-${Date.now()}-${Math.random()}`}})
  const click=(selector)=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const fill=async(selector,text)=>{
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`)
    await call('Input.insertText',{text})
  }
  async function browserApi(route,method='GET',body,key){
    return evaluate(`(async()=>{
      const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'')
      const response=await fetch(${JSON.stringify(route)},{method:${JSON.stringify(method)},headers:{
        'content-type':'application/json','x-csrf-token':csrf,'Idempotency-Key':${JSON.stringify(key)}??crypto.randomUUID()
      },body:${JSON.stringify(body===undefined?undefined:JSON.stringify(body))}})
      return {status:response.status,...await response.json()}
    })()`)
  }
  const register=await browserApi('/api/v1/auth/register','POST',{
    email:`director-live-${randomUUID()}@forge.example`,displayName:'Director Live QA',password:'Director-Live-Chrome-Password-42!',
  })
  assert.equal(register.status,201)
  await call('Page.reload')
  await wait(()=>evaluate("document.querySelector('.server-context-trigger')?.textContent.includes('My First Project')"),'home and default project')
  const other=await browserApi('/api/v1/projects','POST',{name:'D4-R2 Chrome'})
  assert.equal(other.status,201)
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.server-global-nav button')].map(button=>button.textContent)"),['首页','Game Agent','项目','资产库','导出','创作者社区'])
  await click('button[aria-label="刷新"]')
  await click('.server-context-trigger')
  await wait(()=>evaluate("[...document.querySelectorAll('.server-context-options button')].some(button=>button.textContent==='D4-R2 Chrome')"),'new project in picker')
  await evaluate("[...document.querySelectorAll('.server-context-options button')].find(button=>button.textContent==='D4-R2 Chrome').click()")
  const prompt='Please reply with exactly: Forge ready. Do not call any tools.'
  await fill('textarea[aria-label="创作需求"]',prompt)
  await click('.server-composer button.primary')
  await wait(()=>evaluate("document.querySelector('.server-director-thread')?.textContent.includes('Forge ready')"),'right panel opens with persisted prompt')
  assert.equal(await evaluate("document.querySelector('.canvas-project-label')?.textContent"),'D4-R2 Chrome')
  await wait(()=>evaluate("!!document.querySelector('.canvas-workspace .canvas-world')&&!!document.querySelector('#canvas-inspector .server-director-thread')&&!!document.querySelector('.canvas-tools')"),'open existing Canvas and AI Chat panel')
  const destination=await evaluate(`JSON.parse(sessionStorage.getItem('forge-director-target:'+${JSON.stringify(register.data.user.id)}))`)
  assert.equal(destination.projectId,other.data.project.id)
  await call('Page.reload')
  await wait(()=>evaluate("document.querySelector('.server-director-thread')?.textContent.includes('Forge ready')"),'reload restores selected conversation')
  const route=`/api/v1/projects/${destination.projectId}/conversations/${destination.conversationId}`
  await wait(async()=>{
    const detail=(await browserApi(route)).data
    assert.ok(detail)
    return detail.runs.some(run=>['completed','failed','outcome_unknown'].includes(run.jobState))
  },'live Provider reaches a terminal state')
  const detail=(await browserApi(route)).data
  assert.equal(detail.runs[0].jobState,'completed',JSON.stringify(detail.invocations.map(call=>({status:call.status,model:call.model}))))
  assert.equal(detail.messages.filter(message=>message.role==='assistant').length,1)
  assert.equal(detail.invocations.length,1)
  assert.ok(detail.invocations[0].model)
  assert.ok(Number.isSafeInteger(detail.invocations[0].usage?.totalTokens))
  await wait(()=>evaluate("document.querySelector('.server-director-thread')?.textContent.includes('Forge ready.') && document.querySelector('.director-run-status [role=status]')?.textContent==='已完成'"),'Agent completion status rendered')
  const sendMenuKey=async(key,virtualKeyCode)=>{
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:virtualKeyCode,nativeVirtualKeyCode:virtualKeyCode})
  }
  const toggleAIChat=async()=>{
    await evaluate("document.querySelector('.canvas-topbar-ai-tools').focus()")
    await sendMenuKey('ArrowDown',40)
    await wait(()=>evaluate("document.activeElement?.textContent==='AI Chat'"),'AI Tools focuses AI Chat')
    await sendMenuKey('Enter',13)
  }
  await toggleAIChat()
  await wait(()=>evaluate("document.querySelector('.canvas-side').classList.contains('closed')"),'close existing AI Chat panel')
  await toggleAIChat()
  await wait(()=>evaluate("!!document.querySelector('#canvas-inspector .server-director-thread')"),'reopen AI Chat in the same inspector')
  await evaluate("document.querySelector('.canvas-topbar-jump').focus()")
  await sendMenuKey('ArrowDown',40)
  await wait(()=>evaluate("document.activeElement?.textContent==='工作台首页'"),'keyboard opens jump menu and focuses the first destination')
  await sendMenuKey('Enter',13)
  await wait(()=>evaluate("!!document.querySelector('.server-composer')&&!document.querySelector('.server-director-history')"),'home is separate from Game Agent')
  await evaluate("[...document.querySelectorAll('.server-global-nav button')].find(button=>button.textContent==='Game Agent').click()")
  await wait(()=>evaluate("document.querySelector('.server-director-history')?.textContent.includes('D4-R2 Chrome')"),'global history grouped by project')
  await evaluate("[...document.querySelectorAll('.server-director-history button')].find(button=>button.textContent.includes('Forge ready')).click()")
  await wait(()=>evaluate("document.querySelector('.server-director-panel')&&document.querySelector('.canvas-project-label')?.textContent==='D4-R2 Chrome'"),'history opens owning project')
  const secondPrompt='Add one standalone text object containing exactly Moon Forge to the current Canvas. Read project context first, then add the object.'
  await wait(()=>evaluate("!!document.querySelector('textarea[aria-label=\"继续对话\"]')"),'continue existing conversation')
  await fill('textarea[aria-label="继续对话"]',secondPrompt)
  await click('.server-director-thread form button')
  await wait(async()=>{
    const runs=(await browserApi(route)).data?.runs
    return runs?.length===2&&['completed','failed','outcome_unknown'].includes(runs[1].jobState)
  },'live tool turn reaches a terminal state')
  const updated=(await browserApi(route)).data
  assert.equal(updated.runs[1].jobState,'completed')
  assert.ok(updated.runs[1].steps.some(step=>step.status==='succeeded'))
  const canvas=(await browserApi(`/api/v1/projects/${destination.projectId}/canvases/${destination.canvasId}`)).data
  assert.equal(canvas.objects.filter(object=>object.content.text==='Moon Forge').length,1)
  await wait(()=>evaluate("document.querySelector('.canvas-workspace .canvas-world')?.textContent.includes('Moon Forge')"),'Canvas shows the committed tool result')
  assert.ok(updated.invocations.every(invocation=>Number.isSafeInteger(invocation.usage?.totalTokens)))
  assert.equal(new Set(updated.invocations.map(invocation=>invocation.id)).size,updated.invocations.length)
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true)
  console.log('PASS normal Chrome + PostgreSQL + TokenBox',JSON.stringify({model:detail.invocations[0].model,perInvocation:updated.invocations.map(call=>call.usage),total:updated.invocations.reduce((sum,call)=>sum+call.usage.totalTokens,0)}))
}catch(error){console.error(logs.slice(-1800));throw error}
finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(250);await rm(profile,{recursive:true,force:true})}
