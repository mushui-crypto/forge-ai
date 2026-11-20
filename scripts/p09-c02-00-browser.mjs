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
  const browserApi=async(path,method='GET',body,idempotencyKey=crypto.randomUUID())=>evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');const response=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},credentials:'include',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':csrf}:{}),'Idempotency-Key':${JSON.stringify(idempotencyKey)}},${body===undefined?'':'body:'+JSON.stringify(JSON.stringify(body))}});return {status:response.status,body:await response.json()}})()`)
  const password='Forge-C02-Browser-Password-42!',pool=createPostgresPool(connectionString,{max:2})
  try{
    assert.equal((await browserApi('/api/v1/auth/register','POST',{email:`c02-owner-${Date.now()}@forge.example`,password,displayName:'C02 owner'})).status,201)
    const created=await browserApi('/api/v1/projects','POST',{name:'C02 Canvas'});assert.equal(created.status,201)
    const projectId=created.body.data.project.id,root=`/api/v1/projects/${projectId}`
    const definition=await browserApi(root+'/workflows/definitions','POST',{name:'Canvas Definition',nodes:[{id:'node-a',type:'asset.text@1',parameters:{text:'fixture'}}],edges:[]});assert.equal(definition.status,201)
    const definitionId=definition.body.data.id,nodeId=definition.body.data.nodes[0].id
    const canvas=await browserApi(root+'/canvases','POST',{});assert.equal(canvas.status,201)
    const canvasId=canvas.body.data.id
    const object={id:crypto.randomUUID(),projectId,documentId:canvasId,kind:'text',position:{x:80,y:90},size:{width:320,height:120},content:{text:'Canvas smoke'},references:[],source:{kind:'manual'},revision:1}
    const updated=await browserApi(root+'/canvases/'+canvasId,'PATCH',{expectedRevision:1,upsert:[object],deleteIds:[]});assert.equal(updated.status,200)
    const open=async()=>{
      const loaded=new Promise(resolve=>{const listener=event=>{if(JSON.parse(event.data).method==='Page.loadEventFired'){socket.removeEventListener('message',listener);resolve()}};socket.addEventListener('message',listener)})
      await call('Page.reload');await loaded;await wait(()=>evaluate("!!document.querySelector('.server-tabbar')"),'workspace')
      await evaluate("[...document.querySelectorAll('.server-tabbar button')].find(b=>b.innerText==='画布').click()")
      await wait(()=>evaluate("!!document.querySelector('.server-canvas-actions button')"),'canvas list')
      await evaluate("document.querySelector('.server-record').open=true;document.querySelector('.server-canvas-actions button').click()")
      await wait(()=>evaluate("!!document.querySelector('.server-canvas-bindings')"),'binding panel')
    }
    const choose=async(label,value)=>evaluate(`(()=>{const s=document.querySelector('select[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(value)});s.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await open()
    await wait(()=>evaluate(`document.querySelector('select[aria-label="绑定 Definition"]').options.length>1`),'definition options')
    await choose('绑定画布对象',object.id);await choose('绑定 Definition',definitionId);await choose('绑定节点',nodeId)
    await evaluate("document.querySelector('.server-canvas-bindings form button').click()")
    await wait(()=>evaluate("document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'owner bind')
    await open();await wait(()=>evaluate("document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'binding after refresh')
    assert.equal((await browserApi(root+'/workflows/definitions/'+definitionId,'PATCH',{name:'Revision two',expectedRevision:1})).status,200)
    await open();await wait(()=>evaluate("document.querySelector('.server-canvas-bindings').textContent.includes('update_available')"),'fixed binding update hint')
    const stored=await browserApi(root+'/canvases/'+canvasId)
    assert.equal(stored.body.data.objects[0].content.workflowBinding.definitionRevision,1)
    assert.deepEqual(stored.body.data.objects[0].position,object.position)
    const upgradePath=root+`/canvases/${canvasId}/workflow-binding-upgrades`,previewPath=upgradePath+'/preview',upgrade={definitionId,sourceRevision:1,targetRevision:2,expectedCanvasRevision:stored.body.data.document.revision}
    const preview=await browserApi(previewPath,'POST',upgrade);assert.equal(preview.status,200);assert.equal(preview.body.data.allowed,true)
    assert.deepEqual((await browserApi(root+'/canvases/'+canvasId)).body.data,stored.body.data,'Preview must not mutate Canvas')
    const upgradeKey=`g02-owner-${crypto.randomUUID()}`,ownerCommit=await browserApi(upgradePath,'POST',upgrade,upgradeKey);assert.equal(ownerCommit.status,200,JSON.stringify(ownerCommit.body))
    const refreshedUpgrade=await browserApi(root+'/canvases/'+canvasId);assert.equal(refreshedUpgrade.body.data.document.revision,upgrade.expectedCanvasRevision+1);assert.equal(refreshedUpgrade.body.data.objects[0].content.workflowBinding.definitionRevision,2)
    const ownerReplay=await browserApi(upgradePath,'POST',upgrade,upgradeKey);assert.equal(ownerReplay.status,200);assert.deepEqual(ownerReplay.body.data,ownerCommit.body.data)
    assert.equal((await browserApi(upgradePath,'POST',{...upgrade,targetRevision:1},upgradeKey)).status,409,'same key with different content conflicts')
    assert.equal((await browserApi(upgradePath,'POST',upgrade)).status,409,'stale Canvas revision conflicts')
    await open();await wait(()=>evaluate("document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'binding after G02 commit refresh')
    await evaluate("[...document.querySelectorAll('.server-canvas-bindings button')].find(b=>b.innerText==='解除绑定').click()")
    await wait(()=>evaluate("!document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'unbind')
    await open();assert.equal((await browserApi(root+'/canvases/'+canvasId)).body.data.objects[0].content.workflowBinding,undefined)
    const editorEmail=`c02-editor-${Date.now()}@forge.example`,member=await browserApi('/api/v1/auth/register','POST',{email:editorEmail,password,displayName:'C02 editor'});assert.equal(member.status,201)
    const userId=member.body.data.user.id
    await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'editor','active')",[crypto.randomUUID(),projectId,userId])
    await open();await wait(()=>evaluate(`document.querySelector('select[aria-label="绑定 Definition"]').options.length>1`),'editor options')
    await choose('绑定画布对象',object.id);await choose('绑定 Definition',definitionId);await choose('绑定节点',nodeId)
    await evaluate("document.querySelector('.server-canvas-bindings form button').click()")
    await wait(()=>evaluate("document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'editor bind')
    for(const role of ['admin','viewer']){
      await pool.query('UPDATE project_memberships SET role=$3 WHERE project_id=$1 AND user_id=$2',[projectId,userId,role])
      await open();await wait(()=>evaluate("document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'readonly binding')
      assert.equal(await evaluate("[...document.querySelectorAll('.server-canvas-bindings button')].some(b=>b.innerText==='解除绑定')"),false)
      const current=(await browserApi(root+'/canvases/'+canvasId)).body.data
      assert.equal((await browserApi(root+'/canvases/'+canvasId+'/workflow-bindings/'+object.id,'DELETE',{expectedRevision:current.document.revision})).status,404)
      assert.equal((await browserApi(root+`/canvases/${canvasId}/workflow-binding-upgrades`,'POST',{definitionId,sourceRevision:1,targetRevision:2,expectedCanvasRevision:current.document.revision})).status,404,`${role} cannot commit G02`)
    }
    await pool.query("UPDATE project_memberships SET role='editor' WHERE project_id=$1 AND user_id=$2",[projectId,userId])
    await open();await wait(()=>evaluate("[...document.querySelectorAll('.server-canvas-bindings button')].some(b=>b.innerText==='解除绑定')"),'editor restored')
    const current=(await browserApi(root+'/canvases/'+canvasId)).body.data
    const second={...object,id:crypto.randomUUID()}
    assert.equal((await browserApi(root+'/canvases/'+canvasId,'PATCH',{expectedRevision:current.document.revision,upsert:[second],deleteIds:[]})).status,200)
    const next=(await browserApi(root+'/canvases/'+canvasId)).body.data
    for(const revision of [1,2])assert.equal((await browserApi(root+'/canvases/'+canvasId+'/workflow-bindings/'+second.id,'POST',{expectedRevision:next.document.revision,workflowDefinitionId:definitionId,definitionRevision:revision,nodeId})).status,409)
    assert.equal((await browserApi(`/api/v1/projects/${crypto.randomUUID()}/canvases/${canvasId}`)).status,404)
    await open();await wait(()=>evaluate("[...document.querySelectorAll('.server-canvas-bindings button')].some(b=>b.innerText==='解除绑定')"),'editor unbind ready')
    await evaluate("[...document.querySelectorAll('.server-canvas-bindings button')].find(b=>b.innerText==='解除绑定').click()")
    await wait(()=>evaluate("!document.querySelector('.server-canvas-bindings').textContent.includes('有效')"),'editor unbind')
    for(const [revision,node,expected] of [[999,nodeId,'固定版本不可用'],[1,'missing-node','固定版本中节点缺失']]){
      const binding={workflowDefinitionId:definitionId,definitionRevision:revision,nodeId:node,bindingVersion:1}
      await pool.query("UPDATE canvas_objects SET payload=jsonb_set(payload,'{content,workflowBinding}',$3::jsonb) WHERE project_id=$1 AND id=$2",[projectId,object.id,JSON.stringify(binding)])
      await open();await wait(()=>evaluate(`document.querySelector('.server-canvas-bindings').textContent.includes(${JSON.stringify(expected)})`),'invalid fixed revision projection')
    }
    await pool.query("UPDATE canvas_objects SET payload=payload #- '{content,workflowBinding}' WHERE project_id=$1 AND id=$2",[projectId,object.id])
    await call('Page.navigate',{url:origin+'/?mode=local'})
    await wait(()=>evaluate("!!document.querySelector('.mode-switch')"),'local mode')
    const isolated=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts');let r=await appRuntime.connectExisting();if(!r.ok)r=await appRuntime.initializeFresh();if(!r.ok)throw Error(r.error.message);const p=await r.value.project.list();return JSON.stringify(p)})()`)
    assert.equal(isolated.includes(projectId),false)
    await call('Page.navigate',{url:origin+'/?mode=server'})
    await wait(()=>evaluate("!!document.querySelector('.server-tabbar')"),'return to server')
    assert.equal((await browserApi(root+'/canvases/'+canvasId)).status,200)
    await open()
    let held=null
    const pause=event=>{const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;if(!held)held=message.params.requestId;else void call('Fetch.continueResponse',{requestId:message.params.requestId})}
    socket.addEventListener('message',pause)
    await call('Fetch.enable',{patterns:[{urlPattern:'*/canvases/'+canvasId,requestStage:'Response'}]})
    await evaluate("document.querySelector('.server-canvas-actions button').click()")
    await wait(()=>held,'delayed Canvas response')
    const outsider=await browserApi('/api/v1/auth/register','POST',{email:`c02-outsider-${Date.now()}@forge.example`,password,displayName:'C02 outsider'});assert.equal(outsider.status,201)
    await evaluate("document.querySelector('.server-actions button[aria-label=刷新]').click()")
    await wait(()=>evaluate("!document.querySelector('.server-canvas-bindings')"),'account switch clears canvas')
    await call('Fetch.continueResponse',{requestId:held});await call('Fetch.disable');socket.removeEventListener('message',pause);await sleep(200)
    assert.equal(await evaluate("!!document.querySelector('.server-canvas-bindings')"),false)
    assert.equal((await browserApi(root+'/canvases/'+canvasId)).status,404)
    const editorLogin=await browserApi('/api/v1/auth/login','POST',{email:editorEmail,password});assert.equal(editorLogin.status,200,JSON.stringify(editorLogin.body))
    const editorCanvas=await browserApi(root+'/canvases','POST',{});assert.equal(editorCanvas.status,201);const editorCanvasId=editorCanvas.body.data.id
    const editorObject={...object,id:crypto.randomUUID(),documentId:editorCanvasId,content:{text:'G02 editor API'}}
    assert.equal((await browserApi(root+'/canvases/'+editorCanvasId,'PATCH',{expectedRevision:1,upsert:[editorObject],deleteIds:[]})).status,200)
    const editorBind=await browserApi(root+`/canvases/${editorCanvasId}/workflow-bindings/${editorObject.id}`,'POST',{expectedRevision:2,workflowDefinitionId:definitionId,definitionRevision:1,nodeId});assert.equal(editorBind.status,200)
    const editorUpgradePath=root+`/canvases/${editorCanvasId}/workflow-binding-upgrades`,editorUpgrade={definitionId,sourceRevision:1,targetRevision:2,expectedCanvasRevision:3}
    assert.equal((await browserApi(editorUpgradePath+'/preview','POST',editorUpgrade)).status,200)
    const editorUpgradeResult=await browserApi(editorUpgradePath,'POST',editorUpgrade);assert.equal(editorUpgradeResult.status,200,JSON.stringify(editorUpgradeResult.body));assert.equal((await browserApi(root+`/canvases/${editorCanvasId}`)).body.data.objects[0].content.workflowBinding.definitionRevision,2)
    console.log('PASS C02 Canvas Chrome: roles, binding/reload, fixed revision anomalies, duplicate/mixed revision rejection, cross-project, Local/Server isolation and late account response isolation.')
  }finally{await pool.end()}
}catch(error){console.error('G01 browser server output:',logs.slice(-2000));throw error}finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(250);await rm(profile,{recursive:true,force:true})}
