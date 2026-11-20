import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})
const port=await freePort(),debugPort=await freePort(),origin=`http://127.0.0.1:${port}`,f=await executionFixture({origin}),profile=await mkdtemp(path.join(os.tmpdir(),'forge-c0203-chrome-'))
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(p=>p&&existsSync(p));assert.ok(chrome,'Real Chrome is required')
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{env:{...process.env,FORGE_SERVER_PORT:new URL(f.base).port},stdio:['ignore','pipe','pipe']});let logs='',browser,socket;for(const stream of [vite.stdout,vite.stderr])stream.on('data',c=>{logs+=c})
const evidence=await mkdtemp(path.join(os.tmpdir(),'forge-c0203-evidence-'));await mkdir(evidence,{recursive:true});const checks=[],exceptions=[],consoleEvents=[],network=[];const probes=[],timeline=[];let targetId,navSerial=0;const epoch=performance.now();const trace=(event,data={})=>timeline.push({at:new Date().toISOString(),elapsedMs:Math.round(performance.now()-epoch),targetId,event,...data});let call,evaluate,chromeLog='',launchError,version,smoke,watchdog;const startedAt=new Date().toISOString();const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,`--user-data-dir=${profile}`,'about:blank'];const pass=name=>{checks.push({name,at:new Date().toISOString(),cdpReady:!!smoke});console.log('PASS',name)};console.log('Evidence:',evidence)
 if(process.platform==='darwin')args.unshift('--use-mock-keychain')
 watchdog=setTimeout(()=>{console.error('Global watchdog: run exceeded 15 minutes');process.exit(1)},900000);watchdog.unref?.()
try{
 await until(async()=>{try{return(await fetch(origin+'/api/v1/health',{signal:AbortSignal.timeout(2000)})).ok}catch{return false}},'Vite proxy')
 const portBefore=await new Promise(resolve=>{const c=net.connect(debugPort,'127.0.0.1');c.setTimeout(1000);c.once('connect',()=>{c.destroy();resolve('occupied')});c.once('error',()=>resolve('free'));c.once('timeout',()=>{c.destroy();resolve('timeout')})});assert.equal(portBefore,'free')
 const binaryVersion=execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim()
 await writeFile(`${evidence}/launch.json`,JSON.stringify({startedAt,chrome,binaryVersion,args,debugPort,profile,portBefore},null,2))
 browser=spawn(chrome,args,{stdio:['ignore','pipe','pipe']});browser.on('error',e=>{launchError=e});for(const stream of[browser.stdout,browser.stderr])stream.on('data',c=>{chromeLog+=c})
 await until(async()=>{if(launchError)throw launchError;if(browser.exitCode!==null||browser.signalCode!==null)throw Error(`Chrome exited: ${browser.exitCode}/${browser.signalCode}`);try{const r=await fetch(`http://127.0.0.1:${debugPort}/json/version`,{signal:AbortSignal.timeout(1000)});if(!r.ok){probes.push({at:new Date().toISOString(),status:r.status});return false}version=await r.json();return !!version.webSocketDebuggerUrl}catch(e){probes.push({at:new Date().toISOString(),error:String(e),cause:String(e.cause??'')});return false}},'Chrome CDP ready',15000)
 await writeFile(`${evidence}/cdp-ready.json`,JSON.stringify({at:new Date().toISOString(),debugPort,version},null,2))
 const tab=(await(await fetch(`http://127.0.0.1:${debugPort}/json`,{signal:AbortSignal.timeout(1000)})).json()).find(t=>t.type==='page'&&t.url==='about:blank');assert.ok(tab,'Explicit smoke page required');targetId=tab.id;trace('smoke.target',{url:tab.url});socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('CDP handshake timeout')),15000);socket.addEventListener('open',()=>{clearTimeout(timer);resolve()},{once:true});socket.addEventListener('error',e=>{clearTimeout(timer);reject(e)},{once:true})})
 let serial=0;const pending=new Map();const onMessage=e=>{const m=JSON.parse(e.data);if(m.method?.startsWith('Page.'))trace(m.method,m.params);if(m.method==='Network.loadingFailed')trace(m.method,{requestId:m.params.requestId,error:m.params.errorText});if(m.method==='Runtime.consoleAPICalled')consoleEvents.push(m.params);if(['Network.requestWillBeSent','Network.responseReceived','Network.loadingFailed'].includes(m.method))network.push({at:new Date().toISOString(),elapsedMs:Math.round(performance.now()-epoch),targetId,method:m.method,requestId:m.params.requestId,url:m.params.request?.url??m.params.response?.url,status:m.params.response?.status,error:m.params.errorText});if(m.method==='Runtime.exceptionThrown')exceptions.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);if(m.id&&pending.has(m.id)){const item=pending.get(m.id);pending.delete(m.id);clearTimeout(item.timer);m.error?item.reject(Error(m.error.message)):item.resolve(m.result)}};socket.addEventListener('message',onMessage)
 call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;const timer=setTimeout(()=>{pending.delete(id);reject(Error(`CDP command timeout: ${method}`))},30000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}))})
 evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
 const wait=expression=>until(()=>evaluate(expression),expression,20000)
 await call('Page.enable');await call('Network.enable');await call('Runtime.enable');await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
 const screenshot=async name=>{const r=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(`${evidence}/${name}.png`,Buffer.from(r.data,'base64'))}
 smoke={at:new Date().toISOString(),version:await call('Browser.getVersion'),url:await evaluate('location.href')};assert.equal(smoke.url,'about:blank');await writeFile(`${evidence}/cdp-smoke.json`,JSON.stringify(smoke,null,2))
 // Keep smoke on its own target; all product commands use this explicit new target.
 const appTab=await(await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`,{method:'PUT',signal:AbortSignal.timeout(1000)})).json();assert.ok(appTab.id&&appTab.webSocketDebuggerUrl);assert.notEqual(appTab.id,tab.id)
 socket.close();targetId=appTab.id;socket=new WebSocket(appTab.webSocketDebuggerUrl)
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('App CDP handshake timeout')),15000);socket.addEventListener('open',()=>{clearTimeout(timer);resolve()},{once:true});socket.addEventListener('error',e=>{clearTimeout(timer);reject(e)},{once:true})})
 socket.addEventListener('message',onMessage);trace('app.target',{url:appTab.url,smokeTargetId:tab.id})
 await call('Page.enable');await call('Network.enable');await call('Runtime.enable');await call('Page.setLifecycleEventsEnabled',{enabled:true});await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
 async function navigate(mode){
  const navigationId=++navSerial,url=origin+'/?mode='+mode,start=performance.now(),deadline=start+30000
  trace('navigation.start',{navigationId,url})
  // Register before navigate, so even a fast commit is captured and bound to its loader.
  const commits=[];const listener=e=>{const m=JSON.parse(e.data);if(m.method==='Page.frameNavigated'&&!m.params.frame.parentId)commits.push(m.params.frame)};socket.addEventListener('message',listener)
  try{
   const result=await call('Page.navigate',{url});assert.ok(!result.errorText,result.errorText);trace('navigation.accepted',{navigationId,...result})
   async function stage(name,expression){
    const stageStart=performance.now();trace('stage.start',{navigationId,name,url})
    try{await until(async()=>{if(!commits.some(frame=>frame.id===result.frameId&&frame.loaderId===result.loaderId&&frame.url===url))return false;return evaluate(`location.href===${JSON.stringify(url)}&&(${expression})`)},name,Math.max(0,deadline-performance.now()));if(performance.now()>deadline)throw Error(`Navigation budget exceeded (30000ms): ${name}`);trace('stage.ready',{navigationId,name,url:await evaluate('location.href'),durationMs:Math.round(performance.now()-stageStart),navigationMs:Math.round(performance.now()-start),frameId:result.frameId,loaderId:result.loaderId})}
    catch(error){trace('stage.failed',{navigationId,name,durationMs:Math.round(performance.now()-stageStart),commits});throw error}
   }
   await stage('target-url','true')
   await stage('app-ready',mode==='server'?`!!document.querySelector('.app-shell')`:`!!document.querySelector('#root')?.children.length`)
  }finally{socket.removeEventListener('message',listener)}
 }
 async function actor(role){const a=f.actors[role];const cookies=a.cookie.split('; ').map(pair=>{const i=pair.indexOf('=');return{name:pair.slice(0,i),value:pair.slice(i+1),url:origin}});await call('Network.setCookies',{cookies})}
 async function press(lookup){
  const point=await until(()=>evaluate(`(()=>{const e=${lookup};if(!e||e.disabled||!e.getClientRects().length)return null;e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`),lookup)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1})
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1})
 }
 const click=(text,scope='button')=>press(`[...document.querySelectorAll(${JSON.stringify(scope)})].find(e=>e.textContent.trim()===${JSON.stringify(text)}&&e.getClientRects().length&&!e.disabled)`)
 const clickSelector=selector=>press(`document.querySelector(${JSON.stringify(selector)})`)
 async function openWorkflow(){
  if(await evaluate("document.querySelector('#canvas-inspector').classList.contains('closed')"))await clickSelector('[title="展开属性"]')
  await click('Workflow','.canvas-inspector-tabs button')
  await wait("document.querySelector('#canvas-inspector').dataset.panel==='workflow'")
 }
 async function hoverWorkflow(name){
  const selector=`.canvas-workflow-name[aria-label="选择 ${name}"]`
  const point=await until(()=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e?.getClientRects().length)return null;e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const r=e.getBoundingClientRect();return{x:r.x+Math.min(16,r.width/4),y:r.y+r.height/2}})()`),'visible Workflow row')
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...point,button:'none'})
  return selector
 }
 async function selectWorkflow(name){
  const selector=await hoverWorkflow(name)
  await clickSelector(selector)
  await wait(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed')==='true'`)
 }
 async function startWorkflow(name){
  await hoverWorkflow(name)
  await clickSelector(`.canvas-workflow-library-actions button[aria-label="开始 ${name}"]`)
 }
 async function select(label,text){await evaluate(`document.querySelector('[aria-label="${label}"]').click()`);await wait(`[...document.querySelectorAll('[role=option]')].some(e=>e.textContent.includes(${JSON.stringify(text)}))`);await evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes(${JSON.stringify(text)})).click()`)}
 async function enterProject(role='owner'){
  await actor(role);await navigate('server')
  if(!await evaluate("!!document.querySelector('#workspace-projects-title')")){
   await wait("[...document.querySelectorAll('.home-project-card strong')].some(e=>e.textContent==='Canvas Execution')")
   await click('项目','.server-global-nav button')
  }
  await wait(`[...document.querySelectorAll('.workspace-project-tile strong')].some(e=>e.textContent==='Canvas Execution')`)
  await press(`[...document.querySelectorAll('.workspace-project-tile')].find(e=>e.querySelector('strong')?.textContent==='Canvas Execution')`)
  await wait(`!!document.querySelector('.canvas-world')`)
 }
 if(process.env.FORGE_CANVAS_CONNECTION_RUN==='1'){
  const definition=await f.graph(['A','B','C'],[],{A:{delayMs:150},B:{delayMs:150},C:{delayMs:150}})
  const canvas=await f.canvas(definition)
  await enterProject()
  await openWorkflow()
  const mouse=(type,p,buttons=0)=>call('Input.dispatchMouseEvent',{type,...p,button:type==='mouseMoved'&&!buttons?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1})
  const center=selector=>evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  async function connect(from,to,type){
   const source=canvas.objects.find(object=>object.content.name===from)
   const target=canvas.objects.find(object=>object.content.name===to)
   const point=await center(`[data-canvas-object-id="${source.id}"]`)
   await mouse('mouseMoved',point)
   const anchor=`button[data-connection-anchor-id="${source.id}"][data-connection-anchor-side="right"]`
   await wait(`document.querySelector(${JSON.stringify(anchor)})?.disabled===false`)
   const start=await center(anchor),end=await center(`[data-canvas-object-id="${target.id}"]`)
   await mouse('mouseMoved',start);await mouse('mousePressed',start,1)
   for(let i=1;i<=8;i++)await mouse('mouseMoved',{x:start.x+(end.x-start.x)*i/8,y:start.y+(end.y-start.y)*i/8},1)
   await mouse('mouseReleased',end)
   await wait(`!!document.querySelector('[aria-label="连接属性"]')`)
   await select('连接类型',type)
   if(type==='Data'){await select('输出端口','text@1');await select('输入端口','text@1')}
   await click('保存连接并升级当前画布')
   await wait(`!document.querySelector('[aria-label="连接属性"]')`)
  }
  await connect('A','B','Data')
  await connect('B','C','Data')
  assert.equal(await evaluate("document.querySelectorAll('.workflow-edge').length"),0)
  const tabHeight=()=>evaluate("document.querySelector('.canvas-inspector-tabs').getBoundingClientRect().height")
  const workflowTabHeight=await tabHeight()
  await click('Agent 对话','.canvas-inspector-tabs button')
  assert.equal(await tabHeight(),workflowTabHeight)
  await click('属性','.canvas-inspector-tabs button')
  assert.equal(await tabHeight(),workflowTabHeight)
  assert.equal(await evaluate("!!document.querySelector('.canvas-workflow-binding')"),false)
  await openWorkflow()
  const selectLayer=name=>clickSelector(`.canvas-layer-row[data-layer-id="${canvas.objects.find(object=>object.content.name===name).id}"] .canvas-layer-item`)
  await selectLayer('A')
  await wait("!!document.querySelector('.canvas-workflow-binding')&&document.querySelector('.canvas-workflow-binding').textContent.includes('已绑定')")
  await wait("document.querySelectorAll('.workflow-edge.data').length===1&&document.querySelector('.workflow-edge.data').getAttribute('aria-label').includes('A → B')")
  await selectLayer('C')
  await wait("document.querySelectorAll('.workflow-edge.data').length===1&&document.querySelector('.workflow-edge.data').getAttribute('aria-label').includes('B → C')")
  await selectLayer('B')
  await wait("document.querySelectorAll('.workflow-edge.data').length===2")
  await click('属性','.canvas-inspector-tabs button')
  await wait("document.querySelectorAll('.workflow-edge').length===0")
  await openWorkflow()
  await wait("document.querySelectorAll('.workflow-edge.data').length===2")
  pass('Workflow 面板只显示选中图层的上下游连线，切换到属性时隐藏')
  await f.launch('worker')
  async function run(){
   const previous=await f.call(f.actors.owner,f.root+'/workflows/executions?definitionId='+definition.id)
   assert.equal(previous.status,200)
   const known=new Set(previous.data.items.map(item=>item.id))
   await startWorkflow(definition.name)
   const id=await until(async()=>{
    const runs=await f.call(f.actors.owner,f.root+'/workflows/executions?definitionId='+definition.id)
    return runs.data?.items.find(item=>!known.has(item.id))?.id
   },'new Workflow run')
   await until(async()=>{
    const result=await f.call(f.actors.owner,f.root+'/workflows/executions/'+id)
    const status=result.data?.execution?.status
    if(['failed','cancelled'].includes(status))throw Error(JSON.stringify(result.data))
    return status==='succeeded'
   },'Workflow finished')
   const result=await f.call(f.actors.owner,f.root+'/workflows/executions/'+id+'/nodes')
   assert.equal(result.status,200)
   const {rows}=await f.pool.query('SELECT n.node_id,a.inputs,a.started_at,a.completed_at FROM workflow_node_attempts a JOIN workflow_node_runs n ON n.id=a.node_run_id WHERE a.execution_id=$1 ORDER BY a.started_at',[id])
   const nodes=Object.fromEntries(result.data.items.map(node=>[node.nodeId,node.outputs?.text]))
   assert.equal(rows.length,3)
   return {id,nodes,attempts:Object.fromEntries(rows.map(row=>[row.node_id,row]))}
  }
  await openWorkflow()
  await wait(`!!document.querySelector('#canvas-inspector .canvas-execution')`)
  const before=await run()
  assert.deepEqual(before.nodes,{A:'A',B:'AB',C:'ABC'})
  assert.deepEqual(before.attempts.B.inputs.in,['A'])
  assert.deepEqual(before.attempts.C.inputs.in,['AB'])
  assert.ok(before.attempts.B.started_at>=before.attempts.A.completed_at)
  assert.ok(before.attempts.C.started_at>=before.attempts.B.completed_at)
  pass('Worker 按 A → B → C 执行，端口传入 A、AB')
  await selectLayer('B')
  await wait("document.querySelectorAll('.workflow-edge.data').length===2")
  await evaluate(`[...document.querySelectorAll('.workflow-edge.data')].find(e=>e.getAttribute('aria-label').includes('B → C')).dispatchEvent(new MouseEvent('click',{bubbles:true}))`)
  await click('删除连接')
  await wait(`document.querySelectorAll('.workflow-edge.data').length===1`)
  const after=await run()
  assert.deepEqual(after.nodes,{A:'A',B:'AB',C:'C'})
  assert.deepEqual(after.attempts.B.inputs.in,['A'])
  assert.deepEqual(after.attempts.C.inputs.in??[],[])
  assert.ok(after.attempts.B.started_at>=after.attempts.A.completed_at)
  assert.notEqual(after.id,before.id)
  pass('删掉 B → C 后重新执行，C 输出 C，A → B 仍传值')
  await writeFile(`${evidence}/canvas-connection-runs.json`,JSON.stringify({before,after},null,2))
  await writeFile(`${evidence}/browser-results.json`,JSON.stringify({startedAt,version,smoke,completedAt:new Date().toISOString(),checks,pass:checks.length,fail:0,skipped:0,notApplicable:['旧服务端流程列表和整组定位'],exceptions},null,2)+'\n')
  console.log('Three-node canvas verification complete')
 }else{
 const d=await f.graph(['A','B','C'],[['A','B','data'],['B','C','dependency'],['C','A','reference']],{A:{delayMs:300},B:{delayMs:300},C:{delayMs:300}})
 const canvas=await f.canvas(d),empty=await f.canvas(d,[])
 const currentRun='.execution-current'
 const state=status=>`!!document.querySelector('${currentRun} .run-${status}')`
 async function openCanvas(item=canvas,role='owner'){
  // The current project entry opens its primary document. Set the fixture
  // document's order before navigating through the same project tile.
  const updated=await f.pool.query("UPDATE canvas_documents SET created_at=(SELECT min(created_at)-interval '1 second' FROM canvas_documents WHERE project_id=$1) WHERE project_id=$1 AND id=$2",[f.projectId,item.document.id])
  assert.equal(updated.rowCount,1)
  await enterProject(role)
  await wait(`!!document.querySelector('[data-canvas-object-id="${item.objects[0].id}"]')`)
  await openWorkflow()
 }
 await openCanvas(empty)
 await selectWorkflow(d.name)
 await wait("!document.querySelector('.canvas-workflow-binding .canvas-binding-status')")
 assert.equal(await evaluate(`!!document.querySelector('${currentRun}')`),false)
 pass('未绑定画布没有运行记录')
 await openCanvas()
 await startWorkflow(d.name)
 await wait(state('pending'))
 const id=(await f.call(f.actors.owner,f.root+'/workflows/executions?definitionId='+d.id)).data.items[0].id
 assert.ok(id)
 const count=async()=>(await f.pool.query('SELECT count(*)::int n FROM workflow_executions WHERE workflow_definition_id=$1',[d.id])).rows[0].n
 assert.equal(await count(),1)
 pass('用 Workflow 列表启动一次，Worker 离线时保持等待')
 await openCanvas()
 await selectWorkflow(d.name)
 await wait(`document.querySelector('${currentRun}')?.dataset.runId===${JSON.stringify(id)}`)
 assert.equal(await count(),1)
 pass('刷新恢复同一 Run，没有重复创建')
 await f.launch('worker')
 await wait(state('succeeded'))
 await wait("document.querySelectorAll('.canvas-node-run.run-succeeded').length===3")
 pass('独立 Worker 完成后，三个绑定节点显示成功')
 await clickSelector('.execution-nodes .execution-node:nth-child(2) button')
 await wait(`document.querySelector('[aria-label="节点 JSON 测试输出"]')?.textContent.includes('AB')`)
 pass('运行详情读取提交的节点 JSON')
 await screenshot('server-desktop')

 const next={...d,revision:2,name:'Newer revision'}
 await f.repos.workflows.saveDefinition(f.projectId,next,1,{schemaVersion:2,registry:f.registry})
 await openCanvas()
 await selectWorkflow(next.name)
 await wait(`document.querySelector('.execution-run-details p')?.textContent.includes('v1')`)
 assert.equal(await count(),1)
 const other=await f.canvas(next)
 await openCanvas(other)
 await clickSelector(`[data-canvas-object-id="${other.objects[0].id}"]`)
 await wait("document.querySelector('.canvas-binding-status')?.textContent.includes('v2')")
 pass('原画布历史保留 v1，其他画布固定 v2')

 const slow=await f.graph(['Slow'],[],{Slow:{delayMs:6000}})
 const slowCanvas=await f.canvas(slow)
 await openCanvas(slowCanvas)
 await startWorkflow(slow.name)
 await wait(state('running'))
 await click('取消运行','[aria-label="当前 Workflow Run"] button')
 await wait(state('cancelled'))
 pass('实际取消执行并达到终态')
 const bad=await f.graph(['Fail','Down'],[['Fail','Down','data']],{Fail:{fail:true},Down:{}})
 const badCanvas=await f.canvas(bad)
 await openCanvas(badCanvas)
 await startWorkflow(bad.name)
 await wait(state('failed'))
 await wait("!!document.querySelector('.execution-nodes .run-skipped')")
 const failedId=await evaluate(`document.querySelector('${currentRun}').dataset.runId`)
 const failedNodes=await f.call(f.actors.owner,f.root+'/workflows/executions/'+failedId+'/nodes')
 assert.equal(failedNodes.status,200)
 assert.equal(failedNodes.data.items.find(node=>node.nodeId==='Down')?.status,'cancelled')
 pass('上游失败时下游显示未执行，运行记录为取消')

 for(const role of ['admin','viewer']){
  await openCanvas(canvas,role)
  assert.equal(await evaluate("document.querySelectorAll('.canvas-workflow-library-actions button[aria-label^=开始]').length"),0)
  assert.equal(await evaluate("!!document.querySelector('[aria-label=\"节点 JSON 测试输出\"]')"),false)
  pass(role+' 无启动入口与敏感 JSON')
 }
 await openCanvas(canvas,'editor')
 await selectWorkflow(next.name)
 await wait(`document.querySelector('${currentRun}')?.dataset.runId===${JSON.stringify(id)}`)
 assert.equal(await evaluate("[...document.querySelectorAll('.execution-current button')].some(b=>b.textContent.trim()==='取消运行')"),false)
 assert.ok(await evaluate(`!document.querySelector('.canvas-workflow-library-actions button[aria-label="开始 ${next.name}"]').disabled`))
 pass('Editor 可启动，Owner 的既有 Run 没有取消入口')

 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
 await click('属性','.canvas-inspector-tabs button')
 await wait("document.querySelector('#canvas-inspector').dataset.panel==='properties'")
 await openWorkflow()
 const upgradeButton="[...document.querySelectorAll('#canvas-inspector .workflow-connection-panel button')].find(e=>e.textContent.trim()==='升级当前画布至 v2')"
 await wait(`(()=>{const button=${upgradeButton};if(!button||button.disabled)return false;const r=button.getBoundingClientRect();return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`)
 await wait("document.querySelector('.execution-run-details p')?.textContent.includes('v1')")
 const pinned=await f.call(f.actors.owner,f.root+'/canvases/'+canvas.document.id+'/workflow-bindings')
 assert.equal(pinned.status,200)
 assert.equal(pinned.data.bindings.length,3)
 assert.ok(pinned.data.bindings.every(item=>item.definitionRevision===1&&item.latestDefinitionRevision===2))
 assert.ok(await evaluate(`(()=>{const r=document.querySelector('.canvas-execution').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()`))
 await screenshot('server-narrow')
 pass('390px 属性和 Workflow 可切换，升级按钮可操作，未升级仍固定 v1')
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
 await clickSelector('.canvas-zoom button[aria-label="重置缩放"]')
 await clickSelector('.canvas-zoom button[aria-label="放大"]')
 await wait("document.querySelector('.canvas-world').style.transform.includes('1.25')")
 pass('画布重置和放大控件可用')

 await navigate('local')
 await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts');const access=await appRuntime.initializeFresh();if(!access.ok)throw Error(access.error.message);const seeded=await access.value.development.seed('SoulPact');if(!seeded.ok)throw Error(seeded.error.message);localStorage.setItem('forge-ui-current-project-v1',seeded.value.projectId)})()`)
 await evaluate("window.__c0203Reload=true;location.hash='canvas'")
 await call('Page.reload')
 await wait("!window.__c0203Reload&&!!document.querySelector('.canvas-world')")
 await openWorkflow()
 await click('Workflow 执行','.local-execution-gate summary')
 assert.ok(await evaluate("document.querySelector('.local-execution-gate[open]').innerText.includes('本地模式不支持执行 Workflow。')"))
 pass('Local 画布显示执行门禁')
 assert.deepEqual(exceptions,[])
 pass('Chrome 无未捕获异常')
 assert.ok(smoke)
 const notApplicable=['旧独立预检按钮','浏览器单节点/依赖执行范围','旧 Run/Node Retry 占位控件','旧画布列表']
 await writeFile(`${evidence}/browser-results.json`,JSON.stringify({startedAt,version,smoke,completedAt:new Date().toISOString(),browser:'Google Chrome headless / CDP',checks,pass:checks.length,fail:0,skipped:0,notApplicable,exceptions},null,2)+'\n')
 console.log('C02-03 Chrome checks:',checks.length,'N/A:',notApplicable.join('、'))

 }
}catch(error){
 console.error(error)
 await writeFile(`${evidence}/fixture.log`,f.children.map(child=>child.logs).join('\n'))
 if(evaluate){try{await writeFile(`${evidence}/failure-dom.json`,JSON.stringify(await evaluate(`({url:location.href,body:document.body?.outerHTML.slice(0,100000),html:document.documentElement.outerHTML.slice(0,100000)})`),null,2))}catch(e){consoleEvents.push({diagnosticError:String(e)})}}
 if(call){try{const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(`${evidence}/failure.png`,Buffer.from(r.data,'base64'))}catch(e){consoleEvents.push({screenshotError:String(e)})}}
 await writeFile(`${evidence}/browser-results.json`,JSON.stringify({startedAt,failedAt:new Date().toISOString(),error:error.stack,version,smoke,checks,pass:checks.length,fail:1,skipped:0,exceptions},null,2));throw error
}finally{
 if(watchdog)clearTimeout(watchdog)
 await Promise.all([writeFile(`${evidence}/timeline.json`,JSON.stringify(timeline,null,2)),writeFile(`${evidence}/cdp-probes.json`,JSON.stringify(probes,null,2)),writeFile(`${evidence}/chrome.log`,chromeLog),writeFile(`${evidence}/vite.log`,logs),writeFile(`${evidence}/console.json`,JSON.stringify(consoleEvents,null,2)),writeFile(`${evidence}/network.json`,JSON.stringify(network,null,2))]);socket?.close();
 for(const child of[browser,vite]){if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');try{await until(()=>child.exitCode!==null||child.signalCode!==null,'child shutdown',5000)}catch{child.kill('SIGKILL')}}}
 await rm(profile,{recursive:true,force:true});await f.close()
}
