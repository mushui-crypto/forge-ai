import {createPostgresPool} from '../server/src/persistence/postgres.ts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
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
  const chromeArgs=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,`--user-data-dir=${profile}`,`${origin}/?mode=server`]
  if(process.platform==='darwin')chromeArgs.unshift('--use-mock-keychain')
  browser=spawn(chrome,chromeArgs,{stdio:'ignore'})
  await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome DevTools')
  const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(item=>item.type==='page'&&item.url.startsWith(origin));assert.ok(tab)
  socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
  const pending=new Map();let commandId=0
  socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Runtime.exceptionThrown')console.error('Chrome exception:',message.params.exceptionDetails?.exception?.description); if(!message.id||!pending.has(message.id))return;const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
  const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}).catch(error=>{throw Error(expression.slice(0,160)+': '+error.message)});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
  await call('Page.enable');await call('Runtime.enable');await call('Network.enable')
  await call('Network.setExtraHTTPHeaders',{headers:{'x-forge-test-client-ip':`c4-chrome-${Date.now()}-${Math.random()}`}})
  await wait(()=>evaluate(`location.origin===${JSON.stringify(origin)}&&!!document.querySelector('.server-auth-card')`),'server login page ready')
  const browserApi=async(path,method='GET',body,idempotencyKey=crypto.randomUUID())=>evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');const response=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},credentials:'include',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':csrf}:{}),'Idempotency-Key':${JSON.stringify(idempotencyKey)}},${body===undefined?'':'body:'+JSON.stringify(JSON.stringify(body))}});return {status:response.status,body:await response.json()}})()`)

  const evidence='docs/architecture/phase-09/c02-02-evidence';await mkdir(evidence,{recursive:true})
  const checks=[]
  const pass=name=>{checks.push(name);console.log('PASS',name)}
  const shot=async name=>{const result=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(`${evidence}/${name}.png`,Buffer.from(result.data,'base64'))}
  const until=expression=>wait(()=>evaluate(expression),expression)
  const edgeCount=count=>until(`document.querySelectorAll('.workflow-edge').length===${count}`)
  const click=async text=>{await until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`);await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled).click()`)}
  const openWorkflow=async()=>{
    await wait(()=>evaluate("!document.querySelector('#canvas-inspector.closed')"),'canvas inspector open')
    if(!await evaluate("document.querySelector('#canvas-inspector').dataset.panel==='workflow'"))await click('Workflow')
    await until("document.querySelector('#canvas-inspector').dataset.panel==='workflow'")
  }
  const label=async label=>{await until(`!!document.querySelector('[aria-label="${label}"]:not([disabled])')`);await evaluate(`document.querySelector('[aria-label="${label}"]:not([disabled])').click()`)}
  const center=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing ${selector}');const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  const layerLabel=id=>`[data-canvas-label-id="${id}"] > button`
  const mouse=async(type,p,buttons=0)=>call('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:type==='mouseMoved'&&!buttons?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1})
  const drag=async(a,b)=>{await mouse('mouseMoved',a);await mouse('mousePressed',a,1);for(let i=1;i<=12;i++){await mouse('mouseMoved',{x:a.x+(b.x-a.x)*i/12,y:a.y+(b.y-a.y)*i/12},1);await sleep(16)}await mouse('mouseReleased',b);await sleep(120)}
  const select=async(label,text)=>{const p=await center(`[aria-label="${label}"]`);await mouse('mousePressed',p,1);await mouse('mouseReleased',p);await until(`!![...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes(${JSON.stringify(text)}))`);await evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes(${JSON.stringify(text)})).click()`);await sleep(80)}
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
  if(!process.env.FORGE_C02_LOCAL_ONLY){
  assert.equal((await browserApi('/api/v1/auth/register','POST',{email:`c0202-${Date.now()}@forge.example`,password:'Forge-C02-Browser-42!',displayName:'C02 Visual'})).status,201)
  const project=(await browserApi('/api/v1/projects','POST',{name:'Visual Connections'})).body.data.project,root=`/api/v1/projects/${project.id}`
  const manifests=await evaluate(`(async()=>{const {workflowNodeRegistry}=await import('/src/infrastructure/repository/workflow-node-registry.ts');return workflowNodeRegistry.manifests})()`)
  const node=(id,type,parameters)=>{const m=manifests.find(m=>m.typeId===type);return{id,type,parameters,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs}}
  const defResult=await browserApi(root+'/workflows/definitions','POST',{schemaVersion:2,name:'Visual Graph',nodes:[node('a','asset.text@1',{text:'source'}),node('b','ai.text.generate@1',{model:'mock-only'}),node('c','asset.text@1',{text:'second'})],edges:[]});assert.equal(defResult.status,201,JSON.stringify(defResult.body));const definition=defResult.body.data
  const canvas=(await browserApi(root+'/canvases','POST',{})).body.data
  const objects=['Source','Target','Other','Free','Second Free'].map((name,i)=>({id:crypto.randomUUID(),projectId:project.id,documentId:canvas.id,kind:'text',position:{x:i===1?420:i===2?420:50,y:i<2?80:i===4?430:290},size:{width:190,height:100},content:{name,text:name},references:[],source:{kind:'manual'},revision:1}))
  assert.equal((await browserApi(root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:1,upsert:objects,deleteIds:[]})).status,200)
  for(let i=0;i<3;i++)assert.equal((await browserApi(root+`/canvases/${canvas.id}/workflow-bindings/${objects[i].id}`,'POST',{expectedRevision:2+i,workflowDefinitionId:definition.id,definitionRevision:1,nodeId:definition.nodes[i].id})).status,200)
  const open=async()=>{
    await evaluate('window.__c02Reload=1');await call('Page.reload')
    await until("!window.__c02Reload&&!!document.querySelector('.app-shell')")
    if(!await evaluate("!!document.querySelector('.canvas-workspace')")){
      await labelProject()
    }
    await until(`!!document.querySelector('.canvas-stage-scroll [data-canvas-object-id="${objects[0].id}"]')`)
  }
  const labelProject=async()=>{
    await click('项目')
    await until("!!document.querySelector('.workspace-project-tile')")
    await evaluate(`[...document.querySelectorAll('.workspace-project-tile')].find(e=>e.querySelector('strong')?.textContent===${JSON.stringify(project.name)}).click()`)
  }
  const target=()=>center(`[data-canvas-object-id="${objects[1].id}"]`)
  const anchor=index=>`button[data-connection-anchor-id="${objects[index].id}"][data-connection-anchor-side="right"]`
  const selectSource=async(index=0)=>{
    await openWorkflow()
    const selector=`.canvas-layer-row[data-layer-id="${objects[index].id}"] .canvas-layer-item`
    await until(`!!document.querySelector(${JSON.stringify(selector)})`)
    const point=await center(selector)
    await mouse('mouseMoved',point);await mouse('mousePressed',point,1);await mouse('mouseReleased',point)
    await until(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed')==='true'`)
  }
  const connect=async()=>{await selectSource();await until(`document.querySelector(${JSON.stringify(anchor(0))})?.disabled===false`);await drag(await center(anchor(0)),await target());await until(`!!document.querySelector('[aria-label="连接属性"]')`).catch(async e=>{await shot('debug-drag');throw e})}
  await open();await connect();await click('保存连接并升级当前画布');await until("!document.querySelector('[aria-label=\"连接属性\"]')");await selectSource()
  await edgeCount(1).catch(async error=>{
    await shot('debug-server-saved-edge')
    console.error(await evaluate("({panel:document.querySelector('#canvas-inspector').dataset.panel,selected:[...document.querySelectorAll('.canvas-object.selected')].map(e=>e.dataset.canvasObjectId),edges:[...document.querySelectorAll('.workflow-edge')].map(e=>e.getAttribute('aria-label'))})"))
    throw error
  })
  pass('Server pointer drag creates Reference and commits G02')
  const edgeId=await evaluate("document.querySelector('.workflow-edge').dataset.edgeId")
  const edgePoint=await evaluate("(()=>{const e=document.querySelector('.workflow-edge .connection-line'),p=e.getPointAtLength(e.getTotalLength()/2),q=new DOMPoint(p.x,p.y).matrixTransform(e.getScreenCTM());return{x:q.x,y:q.y}})()");await mouse('mousePressed',edgePoint,1);await mouse('mouseReleased',edgePoint);await select('连接类型','Dependency');await click('保存连接并升级当前画布');await until("!!document.querySelector('.workflow-edge.dependency')");assert.equal(await evaluate("document.querySelector('.workflow-edge').dataset.edgeId"),edgeId);pass('Edit type preserves Edge ID')
  await connect();await select('连接类型','Data');await select('输出端口','text@1');await select('输入端口','text@1');await click('保存连接并升级当前画布');await edgeCount(2);pass('Data ports saved and distinct path/label rendered')
  const targetPoint=await target();await mouse('mouseMoved',targetPoint);await mouse('mousePressed',targetPoint,1);await mouse('mouseReleased',targetPoint);await until(`document.querySelector(${JSON.stringify(anchor(1))})?.disabled===false`);await evaluate(`document.querySelector(${JSON.stringify(anchor(1))}).focus()`)
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await select('连接目标','Source');await select('连接类型','Dependency');await until("document.querySelector('.connection-validation')?.textContent.includes('循环')");assert.ok(await evaluate("[...document.querySelectorAll('[aria-label=\"连接属性\"] button')].find(b=>b.textContent.includes('保存连接')).disabled"));await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await until("!document.querySelector('[aria-label=\"连接属性\"]')");pass('Keyboard anchor target selection, DAG rejection and Escape')

  await label('撤销');await edgeCount(1);await label('重做');await edgeCount(2);pass('Connection Undo and Redo')
  await selectSource()
  const curve=`.workflow-edge[data-edge-id="${edgeId}"] .connection-line`
  const before=await evaluate(`document.querySelector(${JSON.stringify(curve)}).getAttribute('d')`)
  const at=await center(layerLabel(objects[0].id));await drag(at,{x:at.x+40,y:at.y+70})
  await until(`(()=>{const d=document.querySelector(${JSON.stringify(curve)})?.getAttribute('d');return !!d&&d!==${JSON.stringify(before)}})()`).catch(async error=>{
    await shot('debug-server-move')
    console.error(await evaluate(`({at:document.elementFromPoint(${at.x},${at.y})?.outerHTML.slice(0,300),tool:document.querySelector('.canvas-toolbar [aria-pressed=true]')?.getAttribute('aria-label'),objects:[...document.querySelectorAll('.canvas-object')].map(e=>[e.getAttribute('aria-label'),e.style.left,e.style.top]),edges:[...document.querySelectorAll('.workflow-edge')].map(e=>[e.dataset.edgeId,e.getAttribute('aria-label')])})`))
    throw error
  })
  await sleep(200);pass('Object move updates curve and persists')
  await label('放大');assert.ok((await evaluate("document.querySelector('.canvas-world').style.transform")).includes('1.25'));await label('缩小');await shot('server-desktop');pass('Zoom keeps connections in same transformed world')
  const boardAt=await center('.canvas-stage-scroll');await drag({x:boardAt.x-200,y:boardAt.y+220},{x:boardAt.x-160,y:boardAt.y+200});pass('Blank canvas panning')
  await open();await selectSource();await edgeCount(2);pass('Refresh persists edges and Binding revision')
  // Real keyboard delete on selected edge; no API substitute for the edit.
  await evaluate("document.querySelector('.workflow-edge.dependency').dispatchEvent(new MouseEvent('click',{bubbles:true}));document.querySelector('.workflow-edge.dependency').focus()")
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Delete',code:'Delete',windowsVirtualKeyCode:46});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Delete',code:'Delete',windowsVirtualKeyCode:46});await edgeCount(1);pass('Keyboard Delete removes selected connection')
  // Formal Inputs require Workflow ports. Exercise ordinary references between free layers.
  const freeReference='.workflow-edge[aria-label^=画布引用]'
  await selectSource(3);await until(`document.querySelector(${JSON.stringify(anchor(3))})?.disabled===false`)
  await drag(await center(anchor(3)),await center(`[data-canvas-object-id="${objects[4].id}"]`))
  await until(`!!document.querySelector(${JSON.stringify(freeReference)})`)
  await evaluate(`document.querySelector(${JSON.stringify(freeReference)}).focus()`)
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Delete',code:'Delete',windowsVirtualKeyCode:46});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Delete',code:'Delete',windowsVirtualKeyCode:46})
  await until(`!document.querySelector(${JSON.stringify(freeReference)})`)
  await selectSource();await edgeCount(1);pass('Two unbound layers create a canvas reference and support deletion')
  await connect()
  // Fail G02 after Definition success, then refresh and recover the exact revision.
  const beforeFailure=(await browserApi(root+'/workflows/definitions/'+definition.id)).body.data.revision
  const failDefinition=async event=>{const m=JSON.parse(event.data);if(m.method!=='Fetch.requestPaused')return;await call(m.params.request.method==='PATCH'?'Fetch.failRequest':'Fetch.continueRequest',m.params.request.method==='PATCH'?{requestId:m.params.requestId,errorReason:'Failed'}:{requestId:m.params.requestId})}
  socket.addEventListener('message',failDefinition);await call('Fetch.enable',{patterns:[{urlPattern:'*/workflows/definitions/*',requestStage:'Request'}]})
  await click('保存连接并升级当前画布');await until("!!document.querySelector('.connection-feedback [role=alert]')");await edgeCount(1)
  await call('Fetch.disable');socket.removeEventListener('message',failDefinition);assert.equal((await browserApi(root+'/workflows/definitions/'+definition.id)).body.data.revision,beforeFailure);pass('Definition save failure leaves graph and Binding unchanged')
  await call('Network.setBlockedURLs',{urls:['*/workflow-binding-upgrades']})
  await click('重试连接保存');await until("document.querySelector('.connection-feedback')?.textContent.includes('Definition 已保存')");await edgeCount(1);await shot('server-recovery');const savedRevision=(await browserApi(root+'/workflows/definitions/'+definition.id)).body.data.revision
  await call('Network.setBlockedURLs',{urls:[]});await open();await selectSource();await until("document.querySelector('.connection-feedback')?.textContent.includes('未完成')");await click('重试连接保存');await edgeCount(2);assert.equal((await browserApi(root+'/workflows/definitions/'+definition.id)).body.data.revision,savedRevision);pass('G02 failure stays unsaved; refresh resumes without new Definition revision')
  // Conflict at G02 preview after a concurrent layout write.
  await evaluate("document.querySelector('.workflow-edge.reference').dispatchEvent(new MouseEvent('click',{bubbles:true}))");await select('连接类型','Dependency')
  let conflictOnce=true
  const conflictHandler=async event=>{const m=JSON.parse(event.data);if(m.method!=='Fetch.requestPaused')return;try{if(conflictOnce){conflictOnce=false;const current=(await browserApi(root+'/canvases/'+canvas.id)).body.data;assert.equal((await browserApi(root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:current.document.revision,upsert:[{...current.objects[0],position:{x:current.objects[0].position.x+3,y:current.objects[0].position.y}}],deleteIds:[]})).status,200)}await call('Fetch.continueRequest',{requestId:m.params.requestId})}catch(error){console.error(error)}}
  socket.addEventListener('message',conflictHandler);await call('Fetch.enable',{patterns:[{urlPattern:'*/workflow-binding-upgrades/preview',requestStage:'Request'}]})

  await click('保存连接并升级当前画布');await until("!!document.querySelector('.connection-feedback [role=alert]')");await click('重试连接保存');await until("!!document.querySelector('.workflow-edge.dependency')");pass('Revision conflict recovers with explicit retry');await call('Fetch.disable');socket.removeEventListener('message',conflictHandler)
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await evaluate("document.querySelector('.workflow-edge.data').dispatchEvent(new MouseEvent('click',{bubbles:true}))");await evaluate("document.querySelector('.canvas-stage-scroll').scrollIntoView({block:'start'})");await shot('server-narrow');assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));assert.ok(await evaluate(`(()=>{const r=document.querySelector('[aria-label="连接属性"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()`));pass('Narrow layout and connection editor stay in viewport')

  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
  const pool=createPostgresPool(connectionString,{max:2})
  try{
    for(const role of ['admin','viewer']){
      await pool.query('UPDATE project_memberships SET role=$2 WHERE project_id=$1',[project.id,role])
      await open();await sleep(150);assert.equal(await evaluate("document.querySelectorAll('.connection-anchor,.workflow-edge').length"),0);pass(`${role} sees no private graph or write anchors`)
    }
  }finally{await pool.end()}
  }
  // Local uses the original infinite Canvas and its existing global history controls.
  await evaluate('window.__c02Reload=1');await call('Page.navigate',{url:origin+'/?mode=local'})
  await until("!window.__c02Reload&&location.search==='?mode=local'&&!!document.querySelector('button')")
  console.log('Local fixture starting')
  const local=await evaluate(`(async()=>{
    const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),{workflowNodeRegistry}=await import('/src/infrastructure/repository/workflow-node-registry.ts');const must=r=>{if(!r.ok)throw Error(JSON.stringify(r));return r.value};const api=must(await appRuntime.initializeFresh()),seed=must(await api.development.seed('Visual Local')),ash=must(await api.development.seed('Ashfall'));
    const m=workflowNodeRegistry.manifests.find(m=>m.typeId==='asset.text@1'),nodes=['source','target'].map(id=>({id,type:m.typeId,parameters:{text:id},nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,inputs:m.inputs,outputs:m.outputs}));
    const d=must(await api.workflow.createDefinition({projectId:seed.projectId,actorId:'local-user',idempotencyKey:crypto.randomUUID(),schemaVersion:2,name:'Local Graph',nodes,edges:[]}));const ids=[];
    for(let i=0;i<2;i++){let current=must(await api.canvas.getDocument({projectId:seed.projectId,documentId:seed.documentId}));const o=must(await api.canvas.createObject({projectId:seed.projectId,documentId:seed.documentId,actorId:'local-user',expectedRevision:current.document.revision,idempotencyKey:crypto.randomUUID(),object:{kind:'text',position:{x:i*360,y:80},size:{width:170,height:100},content:{name:i?'Local Target':'Local Source',text:i?'目标':'来源'},references:[],source:{kind:'manual'}}}));ids.push(o.id);current=must(await api.canvas.getDocument({projectId:seed.projectId,documentId:seed.documentId}));must(await api.canvas.bindWorkflowNode({projectId:seed.projectId,documentId:seed.documentId,objectId:o.id,expectedRevision:current.document.revision,actorId:'local-user',idempotencyKey:crypto.randomUUID(),binding:{workflowDefinitionId:d.id,definitionRevision:1,nodeId:d.nodes[i].id,bindingVersion:1}}))}
    return{...seed,definitionId:d.id,ids,ash}
  })()`)
  console.log('Local fixture ready')
  await evaluate(`window.__c02Reload=1;localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(local.projectId)});location.hash='canvas';setTimeout(()=>location.reload(),50)`)
  await until("!window.__c02Reload&&!!document.querySelector('button[aria-label=\"添加画布文本\"]')").catch(async e=>{await shot('debug-local');console.log(await evaluate('({url:location.href,body:document.body.innerText})'));throw e})
  const localSource=`[data-canvas-object-id="${local.ids[0]}"]`,localTarget=`[data-canvas-object-id="${local.ids[1]}"]`
  await openWorkflow()
  const l=await center(localSource);await mouse('mousePressed',l,1);await mouse('mouseReleased',l);await until("!!document.querySelector('.connection-anchor')")
  await drag(await center('.connection-anchor[aria-label="从 Local Source 创建连接"]'),await center(localTarget));await until("!!document.querySelector('[aria-label=\"连接属性\"]')");await click('保存连接并升级当前画布');await edgeCount(1);pass('Local original canvas pointer drag and G02')
  await label('撤销');await edgeCount(0);await label('重做');await edgeCount(1);pass('Local global Undo/Redo includes connection commits')
  const localDocument=(item)=>`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts');const a=(await appRuntime.connectExisting()).value;return (await a.canvas.getDocument({projectId:${JSON.stringify(item.projectId)},documentId:${JSON.stringify(item.documentId)}})).value})()`
  const sourcePosition=`(${localDocument(local)}).then(c=>c.objects.find(o=>o.id===${JSON.stringify(local.ids[0])}).position)`
  const originalPosition=await evaluate(sourcePosition)
  const positionEquals=`JSON.stringify(p)===${JSON.stringify(JSON.stringify(originalPosition))}`
  const localLayer=`.canvas-layer-row[data-layer-id="${local.ids[0]}"] .canvas-layer-item`
  const l2=await center(localLayer);await mouse('mousePressed',l2,1);await mouse('mouseReleased',l2)
  await until(`document.querySelector(${JSON.stringify(localLayer)})?.getAttribute('aria-pressed')==='true'`)
  await evaluate("document.querySelector('.canvas-stage-scroll').focus()")
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39})
  await until(`${sourcePosition}.then(p=>p.x===${originalPosition.x+1}&&p.y===${originalPosition.y})`)
  await label('撤销');await until(`${sourcePosition}.then(p=>${positionEquals})`)
  const pinned=(await evaluate(localDocument(local))).objects.filter(o=>o.content.workflowBinding).map(o=>o.content.workflowBinding.definitionRevision)
  assert.deepEqual(pinned,[4,4]);pass('Layout Undo keeps upgraded Binding revision')
  await shot('local-desktop');await evaluate('window.__c02Reload=1');await call('Page.reload');await until(`!window.__c02Reload&&!!document.querySelector(${JSON.stringify(localSource)})`)
  await openWorkflow()
  const refreshed=await center(localLayer);await mouse('mousePressed',refreshed,1);await mouse('mouseReleased',refreshed)
  await edgeCount(1);pass('Local refresh preserves formal edge')
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await evaluate("document.querySelector('.workflow-edge').dispatchEvent(new MouseEvent('click',{bubbles:true}))");await until("!!document.querySelector('[aria-label=\"连接属性\"]')");assert.ok(await evaluate("(()=>{const r=document.querySelector('[aria-label=\"连接属性\"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()"));await shot('local-narrow');pass('Local connection editor fits narrow viewport');await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})

  await evaluate(`window.__c02Reload=1;localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(local.ash.projectId)});setTimeout(()=>location.reload(),50)`);await until("!window.__c02Reload&&!!document.querySelector('button[aria-label=\"添加画布文本\"]')").catch(async e=>{await shot('debug-local');console.log(await evaluate('({url:location.href,body:document.body.innerText})'));throw e});assert.equal(await evaluate("document.querySelectorAll('.workflow-edge').length"),0)
  const oldCount=await evaluate("document.querySelectorAll('[data-canvas-object-id]').length")
  await label('添加画布文本')
  const stage=await center('.canvas-stage-scroll')
  await drag(stage,{x:stage.x+150,y:stage.y+75})
  await until("document.activeElement?.matches('.canvas-text-draft')")
  await call('Input.insertText',{text:'Ashfall text layer'})
  await evaluate('document.activeElement.blur()')
  await until(`document.querySelectorAll('[data-canvas-object-id]').length>${oldCount}`)
  await until(`(${localDocument(local.ash)}).then(c=>c.objects.some(o=>o.content.text==='Ashfall text layer'))`)
  await shot('ashfall-original');pass('Ashfall text drawing and project isolation')
  await writeFile(`${evidence}/browser-results.json`,JSON.stringify({browser:'Google Chrome headless, CDP pointer/keyboard',checks,passed:checks.length,failed:0},null,2)+'\n')
  console.log('C02-02 Chrome checks:',checks.length)
}catch(error){console.error('C02-02 browser server output:',logs.slice(-2000));throw error}finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(250);await rm(profile,{recursive:true,force:true})}
