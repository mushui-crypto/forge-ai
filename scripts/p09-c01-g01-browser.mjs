import {createPostgresPool} from '../server/src/persistence/postgres.ts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
const api=spawn(process.execPath,['--experimental-strip-types','server/src/index.ts','--api-only'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',NODE_OPTIONS:'',HOST:'127.0.0.1',PORT:String(apiPort),FORGE_API_PORT:String(apiPort),FORGE_AGENT_RUNTIME_ENABLED:'false',CORS_ORIGINS:origin,DATABASE_URL:connectionString,AUTH_REGISTRATION_ENABLED:'true'}})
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
  await wait(()=>evaluate(`location.origin===${JSON.stringify(origin)}&&document.readyState==='complete'&&!!document.querySelector('.server-auth-card')`),'server login page ready')
  const browserApi=async(path,method='GET',body)=>evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');const response=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},credentials:'include',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':csrf}:{}),'Idempotency-Key':crypto.randomUUID()},${body===undefined?'':'body:'+JSON.stringify(JSON.stringify(body))}});return {status:response.status,body:await response.json()}})()`)
  const password='Forge-G01-Browser-Password-42!',sentinel='TEST_SECRET_DO_NOT_EXPOSE',pool=createPostgresPool(connectionString,{max:2})
  try{
    assert.equal((await browserApi('/api/v1/auth/register','POST',{email:`g01-browser-${Date.now()}@forge.example`,password,displayName:'G01 owner'})).status,201)
    const created=await browserApi('/api/v1/projects','POST',{name:'G01 Browser'});assert.equal(created.status,201)
    const projectId=created.body.data.project.id,root=`/api/v1/projects/${projectId}`
    const definition=await browserApi(root+'/workflows/definitions','POST',{name:'G01 Definition',nodes:[{id:'browser-node',type:'asset.text@1',parameters:{text:sentinel}}],edges:[]});assert.equal(definition.status,201)
    const definitionId=definition.body.data.id
    await call('Page.reload');await wait(()=>evaluate("!!document.querySelector('.server-tabbar')"),'owner workspace')
    const openWorkflow=()=>evaluate("[...document.querySelectorAll('.server-tabbar button')].find(b=>b.innerText==='Workflow').click()")
    const refreshUI=()=>evaluate("document.querySelector('.server-actions button[aria-label=刷新]').click()")
    await openWorkflow();await wait(()=>evaluate("!!document.querySelector('.server-workflow-edit input')"),'owner Definition detail')
    assert.ok(await evaluate(`document.body.textContent.includes(${JSON.stringify(sentinel)})`))
    let heldResponse=null
    const pauseResponse=event=>{const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;if(!heldResponse)heldResponse=message.params.requestId;else void call('Fetch.continueResponse',{requestId:message.params.requestId})}
    socket.addEventListener('message',pauseResponse)
    await call('Fetch.enable',{patterns:[{urlPattern:'*/workflows/definitions',requestStage:'Response'}]})
    await refreshUI();await wait(()=>heldResponse,'delayed owner response')
    const member=await browserApi('/api/v1/auth/register','POST',{email:`g01-member-${Date.now()}@forge.example`,password,displayName:'G01 member'});assert.equal(member.status,201)
    const userId=member.body.data.user.id
    await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'viewer','active')",[crypto.randomUUID(),projectId,userId])
    await refreshUI();await wait(()=>evaluate("document.querySelector('.server-role')?.innerText==='Viewer'&&document.body.textContent.includes('只读摘要')"),'viewer summary after account switch')
    assert.equal(await evaluate(`document.body.textContent.includes(${JSON.stringify(sentinel)})`),false)
    assert.equal(await evaluate("!!document.querySelector('.server-workflow-edit input')"),false)
    await call('Fetch.continueResponse',{requestId:heldResponse})
    await call('Fetch.disable');socket.removeEventListener('message',pauseResponse)
    await sleep(150)
    assert.equal(await evaluate(`document.body.textContent.includes(${JSON.stringify(sentinel)})`),false,'late owner response must not repopulate Viewer cache')

    for(const role of ['admin','editor','viewer']){
      await pool.query('UPDATE project_memberships SET role=$3 WHERE project_id=$1 AND user_id=$2',[projectId,userId,role])
      await refreshUI();await wait(()=>evaluate(`document.querySelector('.server-role')?.innerText===${JSON.stringify(role[0].toUpperCase()+role.slice(1))}&&${role==='editor'?"!!document.querySelector('.server-workflow-edit input')":"document.body.textContent.includes('只读摘要')"}`),'role '+role)
      assert.equal(await evaluate(`document.body.textContent.includes(${JSON.stringify(sentinel)})`),role==='editor')
      if(role==='editor'){
        await evaluate("document.querySelector('.server-record').open=true;const field=document.querySelector('.server-workflow-edit input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'G01 Renamed');field.dispatchEvent(new Event('input',{bubbles:true}))")
        await evaluate("document.querySelector('.server-workflow-edit button').click()")
        await wait(()=>evaluate("document.querySelector('.server-record summary')?.innerText.includes('G01 Renamed')"),'editor rename')
        const stored=(await pool.query('SELECT payload FROM workflow_definitions WHERE project_id=$1 AND id=$2',[projectId,definitionId])).rows[0].payload
        assert.equal(stored.nodes[0].parameters.text,sentinel);assert.equal(stored.revision,2)
      }
    }
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
    await evaluate("document.querySelector('.server-record').open=true")
    assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"),'narrow viewport must not overflow')
    const screenshot=await call('Page.captureScreenshot',{format:'png'});await writeFile('/tmp/forge-g01-viewer-narrow.png',Buffer.from(screenshot.data,'base64'))
    assert.equal(await evaluate("!!document.querySelector('.server-workflow-edit button')"),false)
    await evaluate("[...document.querySelectorAll('.server-actions button')].find(b=>b.innerText.includes('退出')).click()")
    await wait(()=>evaluate("!!document.querySelector('.server-auth-card')"),'logout clears all data')
    assert.equal(await evaluate(`document.body.textContent.includes(${JSON.stringify(sentinel)})`),false)
    console.log('PASS G01 Chrome: owner detail, delayed owner response after account switch, Viewer/Admin summaries, Editor rename preserves graph, downgrade cache clearing, narrow screen, logout.')
  }finally{await pool.end()}
}catch(error){console.error('G01 browser server output:',logs.slice(-2000));throw error}finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(250);await rm(profile,{recursive:true,force:true})}
