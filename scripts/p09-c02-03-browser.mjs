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
 const button=(text,disabled)=>`(()=>{const e=[...document.querySelectorAll('.canvas-execution button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});return !!e&&e.isConnected&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&e.disabled===${disabled}})()`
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
 async function click(text){await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`);const p=await evaluate(`(()=>{const e=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled);e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});await call('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1})}
 async function select(label,text){await evaluate(`document.querySelector('[aria-label="${label}"]').click()`);await wait(`[...document.querySelectorAll('[role=option]')].some(e=>e.textContent.includes(${JSON.stringify(text)}))`);await evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes(${JSON.stringify(text)})).click()`)}
 const browserApi=(route,method='GET',body)=>evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');const r=await fetch(${JSON.stringify(route)},{method:${JSON.stringify(method)},headers:{'content-type':'application/json','x-csrf-token':csrf,'Idempotency-Key':crypto.randomUUID()},${body===undefined?'':'body:'+JSON.stringify(JSON.stringify(body))}});return{status:r.status,body:await r.json()}})()`)
 async function enterProject(role='owner'){
  await actor(role);await navigate('server')
  if(!await evaluate("!!document.querySelector('#workspace-projects-title')"))await click('项目')
  await wait(`[...document.querySelectorAll('.workspace-project-tile strong')].some(e=>e.textContent==='Canvas Execution')`)
  await evaluate(`[...document.querySelectorAll('.workspace-project-tile')].find(e=>e.querySelector('strong')?.textContent==='Canvas Execution').click()`)
  await wait(`!!document.querySelector('.canvas-world')`)
 }
 if(process.env.FORGE_CANVAS_CONNECTION_RUN==='1'){
  const definition=await f.graph(['A','B','C'],[],{A:{delayMs:150},B:{delayMs:150},C:{delayMs:150}})
  const canvas=await f.canvas(definition)
  await enterProject()
  const mouse=(type,p,buttons=0)=>call('Input.dispatchMouseEvent',{type,...p,button:type==='mouseMoved'&&!buttons?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1})
  const center=selector=>evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  async function connect(from,to,type){
   const source=canvas.objects.find(object=>object.content.name===from)
   const target=canvas.objects.find(object=>object.content.name===to)
   const point=await center(`[data-canvas-object-id="${source.id}"]`)
   await mouse('mouseMoved',point)
   const anchor=`.connection-anchor[aria-label="从 ${from} 创建连接"]`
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
  await click('Workflow')
  await wait("document.querySelectorAll('.canvas-flow-list button').length===1&&document.querySelector('.canvas-flow-list button span').textContent==='A → B → C'")
  assert.equal(await evaluate("document.querySelectorAll('.workflow-edge').length"),0)
  const tabHeight=()=>evaluate("document.querySelector('.canvas-inspector-tabs').getBoundingClientRect().height")
  const workflowTabHeight=await tabHeight()
  await click('Agent 对话')
  assert.equal(await tabHeight(),workflowTabHeight)
  await click('属性')
  assert.equal(await tabHeight(),workflowTabHeight)
  assert.equal(await evaluate("!!document.querySelector('.canvas-workflow-binding')"),false)
  await click('Workflow')
  const beforeFit=await evaluate("document.querySelector('.canvas-world').style.transform")
  await evaluate("document.querySelector('.canvas-flow-list button').click()")
  await wait("document.querySelectorAll('.canvas-object.selected').length===3&&document.querySelectorAll('.workflow-edge.data').length===2")
  assert.notEqual(await evaluate("document.querySelector('.canvas-world').style.transform"),beforeFit)
  assert.equal(await evaluate("document.querySelectorAll('.canvas-flow-details li').length"),2)
  assert.equal(await evaluate("document.querySelector('.canvas-flow-list button').getAttribute('aria-pressed')"),'true')
  const selectLayer=name=>evaluate(`document.querySelector('[data-canvas-object-id="${canvas.objects.find(object=>object.content.name===name).id}"]').click()`)
  await selectLayer('A')
  await wait("!!document.querySelector('.canvas-workflow-binding')&&document.querySelector('.canvas-workflow-binding').textContent.includes('已绑定')")
  await wait("document.querySelectorAll('.workflow-edge.data').length===1&&document.querySelector('.workflow-edge.data').getAttribute('aria-label').endsWith('A → B')")
  await selectLayer('C')
  await wait("document.querySelectorAll('.workflow-edge.data').length===1&&document.querySelector('.workflow-edge.data').getAttribute('aria-label').endsWith('B → C')")
  await selectLayer('B')
  await wait("document.querySelectorAll('.workflow-edge.data').length===2")
  await click('属性')
  await wait("document.querySelectorAll('.workflow-edge').length===0")
  await click('Workflow')
  await wait("document.querySelectorAll('.workflow-edge.data').length===2")
  pass('Workflow 流程列表保留全部连线，画布仅显示选中图层的上下游')
  await f.launch('worker')
  async function run(){
   const previous=await f.call(f.actors.owner,f.root+'/workflows/executions?definitionId='+definition.id)
   assert.equal(previous.status,200)
   const known=new Set(previous.data.items.map(item=>item.id))
   await click('检查执行条件')
   await click('确认启动')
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
  await click('Workflow')
  await wait(`!!document.querySelector('#canvas-inspector .canvas-execution')`)
  await evaluate(`document.querySelector('.canvas-execution').open=true`)
  const before=await run()
  assert.deepEqual(before.nodes,{A:'A',B:'AB',C:'ABC'})
  assert.deepEqual(before.attempts.B.inputs.in,['A'])
  assert.deepEqual(before.attempts.C.inputs.in,['AB'])
  assert.ok(before.attempts.B.started_at>=before.attempts.A.completed_at)
  assert.ok(before.attempts.C.started_at>=before.attempts.B.completed_at)
  pass('Worker 按 A → B → C 执行，端口传入 A、AB')
  await evaluate(`[...document.querySelectorAll('.workflow-edge.data')].find(e=>e.getAttribute('aria-label').endsWith('B → C')).dispatchEvent(new MouseEvent('click',{bubbles:true}))`)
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
  console.log('Three-node canvas verification complete')
 }else{
 const d=await f.graph(['A','B','C'],[['A','B','data'],['B','C','dependency'],['C','A','reference']],{A:{delayMs:300},B:{delayMs:300},C:{delayMs:300}}),canvas=await f.canvas(d),empty=await f.canvas(d,[])
 async function openCanvas(id=canvas.document.id,role='owner'){
  await actor(role);await navigate('server');await click('画布');await wait(`!!document.querySelector('.server-canvas-actions')`)
  await evaluate(`(()=>{const record=[...document.querySelectorAll('.server-record')].find(e=>e.textContent.includes(${JSON.stringify(id)}));if(!record)throw Error('Canvas record missing');record.open=true;record.querySelector('.server-canvas-actions button').click()})()`)
  await click('Workflow');await wait(`!!document.querySelector('#canvas-inspector .canvas-execution').getClientRects().length`);await evaluate(`document.querySelector('.canvas-execution').open=true`);await wait(`!document.querySelector('.canvas-execution').textContent.includes('正在读取 Workflow')`)
 }
 await openCanvas(empty.document.id);await wait(`document.querySelector('.canvas-execution').textContent.includes('尚未绑定')`);pass('普通 Canvas 对象不产生 Workflow 执行入口')
 await openCanvas();await wait(`document.querySelector('.canvas-execution').textContent.includes('Simulation / Fake Execution')`);pass('Simulation / Fake Execution 与 JSON 非资产标记')
 await click('检查执行条件');await wait(`document.querySelector('.canvas-execution').textContent.includes('将执行 3 个节点')`);pass('固定 Revision v1 预检与 DAG 范围确认')
 await click('确认启动');await wait(`!!document.querySelector('[aria-label="当前 Workflow Run"]')`);await wait(`document.querySelector('.execution-current .run-status')?.textContent==='pending'`);pass('Canvas 鼠标启动真实 Server Run；Worker 离线保持 Pending')
 let id=(await f.call(f.actors.owner,f.root+'/workflows/executions?definitionId='+d.id)).data.items[0].id;assert.ok(id)
 const count=()=>f.pool.query('SELECT count(*)::int n FROM workflow_executions WHERE workflow_definition_id=$1',[d.id]).then(r=>r.rows[0].n)
 assert.equal(await count(),1);pass('启动后无重复提交，持久化一个 Run')
 await openCanvas();await wait(`document.querySelector('.execution-run-id')?.textContent.includes('${id}')`);assert.equal(await count(),1);pass('刷新恢复当前 Run 与历史，未重复创建')
 await f.launch('worker');await wait(`document.querySelector('.execution-current .run-status')?.textContent==='succeeded'`);pass('独立 Worker 调度后状态与进度传播到 Canvas')
 await wait(`document.querySelectorAll('.canvas-node-run').length===3`);assert.equal(await evaluate(`[...document.querySelectorAll('.canvas-node-run')].every(e=>e.textContent==='succeeded')`),true);pass('节点状态仅按 Run Definition Revision 与 Binding 映射')
 await evaluate(`[...document.querySelectorAll('.execution-nodes button')].find(e=>e.textContent.startsWith('B')).click()`);await wait(`document.querySelector('[aria-label="节点 JSON 测试输出"]')?.textContent.includes('AB')`);pass('节点详情读取正式成功 Attempt JSON，Data 传值可见')
 assert.equal(await evaluate(`[...document.querySelectorAll('.execution-actions button')].filter(e=>e.textContent.includes('Retry')).every(e=>e.disabled)`),true);pass('Run Retry / Node Retry 分开且安全禁用')
 await select('执行范围','所选节点及依赖');await select('执行目标节点','C');await click('检查执行条件');await wait(`document.querySelector('.canvas-execution').textContent.includes('将执行 3 个节点')`);pass('依赖范围使用 Server Definition DAG 闭包')
 await select('执行范围','仅所选节点');await select('执行目标节点','A');await click('检查执行条件');await wait(`document.querySelector('.canvas-execution').textContent.includes('将执行 1 个节点')`);pass('Single 范围只执行明确选择节点')
 await screenshot('server-desktop')
 // Fixed old revision remains valid after a newer Definition; no automatic Binding upgrade.
 await f.repos.workflows.saveDefinition(f.projectId,{...d,revision:2,name:'Newer revision'},1,{schemaVersion:2,registry:f.registry});await click('刷新');await wait(`document.querySelector('.canvas-execution').textContent.includes('有新版本')`);assert.equal(await evaluate(`document.querySelector('[aria-label="执行 Workflow"]').textContent.includes('v1')`),true);pass('新 Revision 出现，旧 Binding 仍可运行且不自动升级')
 const other=await f.canvas({...d,revision:2});await openCanvas(other.document.id);await wait(`document.querySelector('[aria-label="执行 Workflow"]').textContent.includes('v2')`);pass('另一 Canvas 独立固定 Revision v2')
 const slow=await f.graph(['Slow'],[],{Slow:{delayMs:6000}}),slowCanvas=await f.canvas(slow);await openCanvas(slowCanvas.document.id);await click('检查执行条件');await click('确认启动');await wait(`document.querySelector('.execution-current .run-status')?.textContent==='running'`);await click('取消运行');await wait(`document.querySelector('.execution-current .run-status')?.textContent==='cancelled'||document.querySelector('.canvas-execution').textContent.includes('等待 Worker 确认停止')`);await wait(`document.querySelector('.execution-current .run-status')?.textContent==='cancelled'`);pass('取消请求与 Worker Cancelled 终态分开，实际停止后更新')
 const bad=await f.graph(['Fail','Down'],[['Fail','Down','data']],{Fail:{fail:true}}),badCanvas=await f.canvas(bad);await openCanvas(badCanvas.document.id);await click('检查执行条件');await click('确认启动');await wait(`document.querySelector('.execution-current .run-status')?.textContent==='failed'`);assert.ok(await evaluate(`document.querySelector('.execution-nodes').textContent.includes('cancelled')`));pass('上游失败与下游阻断投影')
 await openCanvas(canvas.document.id,'admin');await wait(`document.querySelector('.canvas-execution').textContent.includes('当前无法执行')`);await wait(button('确认启动',true));assert.ok(await evaluate(button('确认启动',true)));assert.equal(await evaluate(`!!document.querySelector('[aria-label="节点 JSON 测试输出"]')`),false);pass('Admin 安全只读，无启动/取消与 JSON 明细')
 await openCanvas(canvas.document.id,'viewer');await wait(`document.querySelector('.canvas-execution').textContent.includes('当前无法执行')`);pass('Viewer 安全只读与历史查询')
 await openCanvas(canvas.document.id,'editor');await wait(button('检查执行条件',false));await writeFile(`${evidence}/editor-ready.json`,JSON.stringify({at:new Date().toISOString(),url:await evaluate('location.href'),buttonPresentVisibleEnabled:true}));await wait(button('取消运行',true));assert.equal(await evaluate(`[...document.querySelectorAll('.canvas-execution button')].find(e=>e.textContent.trim()==='取消运行').disabled`),true);pass('Editor 可执行，不能取消 Owner 的 Run')
 // Narrow screen, keyboard access and existing visual canvas controls.
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('.canvas-execution summary').focus()`);await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await evaluate(`document.querySelector('.canvas-execution').open=true;document.querySelector('.canvas-execution').scrollIntoView({block:'start'})`);assert.ok(await evaluate(`document.querySelector('.canvas-execution').getBoundingClientRect().width<=390`));await screenshot('server-narrow');pass('窄屏执行面板、键盘焦点与可读状态')
 await click('复位');await evaluate(`document.querySelector('[aria-label="放大画布"]').click()`);assert.ok((await evaluate(`document.querySelector('.canvas-world').style.transform`)).includes('1.25'));pass('既有画布缩放与复位保留')
 // Local mode real surface: no Server fallback or v1 execution.
 await navigate('local');await wait(`location.search==='?mode=local'&&[...document.querySelectorAll('button,a')].some(e=>e.textContent.trim()==='画布'&&e.isConnected&&e.getClientRects().length>0)`)
 // Use the existing navigation UI when present.
 const canvasNav=await evaluate(`(()=>{const b=[...document.querySelectorAll('button,a')].find(e=>e.textContent.trim()==='画布');if(b){b.click();return true}return false})()`)
 if(canvasNav){await wait(`!!document.querySelector('.local-execution-gate')`);if(await evaluate(`document.querySelector('#canvas-inspector').classList.contains('closed')`))await click('属性');await click('Workflow');await evaluate(`document.querySelector('.local-execution-gate').open=true`);assert.ok(await evaluate(`document.querySelector('.local-execution-gate').textContent.includes('Local Mode 不支持 Definition v2')`));pass('Local 画布明确 v2 执行门禁，不降级或调用 Server')}else throw Error('Local Canvas navigation missing')
 assert.deepEqual(exceptions,[]);pass('Chrome 无未捕获异常')
 assert.equal(checks.length,23);assert.ok(smoke);
 await writeFile(`${evidence}/browser-results.json`,JSON.stringify({startedAt,version,smoke,completedAt:new Date().toISOString(),browser:'Google Chrome headless / CDP',checks,pass:checks.length,fail:0,skipped:0,exceptions},null,2)+'\n')
 console.log('C02-03 Chrome checks:',checks.length)
 }
}catch(error){
 console.error(error)
 if(evaluate){try{await writeFile(`${evidence}/failure-dom.json`,JSON.stringify(await evaluate(`({url:location.href,body:document.body?.outerHTML.slice(0,100000),html:document.documentElement.outerHTML.slice(0,100000)})`),null,2))}catch(e){consoleEvents.push({diagnosticError:String(e)})}}
 if(call){try{const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(`${evidence}/failure.png`,Buffer.from(r.data,'base64'))}catch(e){consoleEvents.push({screenshotError:String(e)})}}
 await writeFile(`${evidence}/browser-results.json`,JSON.stringify({startedAt,failedAt:new Date().toISOString(),error:error.stack,version,smoke,checks,pass:checks.length,fail:1,skipped:0,exceptions},null,2));throw error
}finally{
 if(watchdog)clearTimeout(watchdog)
 await Promise.all([writeFile(`${evidence}/timeline.json`,JSON.stringify(timeline,null,2)),writeFile(`${evidence}/cdp-probes.json`,JSON.stringify(probes,null,2)),writeFile(`${evidence}/chrome.log`,chromeLog),writeFile(`${evidence}/vite.log`,logs),writeFile(`${evidence}/console.json`,JSON.stringify(consoleEvents,null,2)),writeFile(`${evidence}/network.json`,JSON.stringify(network,null,2))]);socket?.close();
 for(const child of[browser,vite]){if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');try{await until(()=>child.exitCode!==null||child.signalCode!==null,'child shutdown',5000)}catch{child.kill('SIGKILL')}}}
 await rm(profile,{recursive:true,force:true});await f.close()
}
