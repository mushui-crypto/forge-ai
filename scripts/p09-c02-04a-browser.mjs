import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {until} from './lib/p09-c02-03-fixture.mjs'
import {promotionFixture,singleCounts} from './lib/p09-c02-04a-fixture.mjs'
const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})
const port=await freePort(),debugPort=await freePort(),origin=`http://127.0.0.1:${port}`,f=await promotionFixture({origin}),profile=await mkdtemp(path.join(os.tmpdir(),'forge-c0204a-chrome-'))
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(p=>p&&existsSync(p));assert.ok(chrome,'Real Chrome is required')
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{env:{...process.env,FORGE_SERVER_PORT:new URL(f.base).port},stdio:['ignore','pipe','pipe']});let logs='',browser,socket;for(const stream of [vite.stdout,vite.stderr])stream.on('data',c=>{logs+=c})
const evidence=await mkdtemp(path.join(os.tmpdir(),'forge-c0204a-evidence-'));await mkdir(evidence,{recursive:true});const checks=[],exceptions=[],consoleEvents=[],network=[];const probes=[],timeline=[];let targetId,navSerial=0;const epoch=performance.now();const trace=(event,data={})=>timeline.push({at:new Date().toISOString(),elapsedMs:Math.round(performance.now()-epoch),targetId,event,...data});let call,evaluate,chromeLog='',launchError,version,smoke,watchdog;const startedAt=new Date().toISOString();const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,'about:blank'];const pass=name=>{checks.push({name,at:new Date().toISOString(),cdpReady:!!smoke});console.log('PASS',name)};console.log('Evidence:',evidence)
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
 let serial=0;const pending=new Map();const onMessage=e=>{const m=JSON.parse(e.data);if(m.method?.startsWith('Page.'))trace(m.method,m.params);if(m.method==='Network.loadingFailed')trace(m.method,{requestId:m.params.requestId,error:m.params.errorText});if(m.method==='Runtime.consoleAPICalled')consoleEvents.push(m.params);if(['Network.requestWillBeSent','Network.responseReceived','Network.loadingFailed'].includes(m.method))network.push({at:new Date().toISOString(),elapsedMs:Math.round(performance.now()-epoch),targetId,method:m.method,requestId:m.params.requestId,url:m.params.request?.url??m.params.response?.url,status:m.params.response?.status,headers:m.params.request?.headers,postData:m.params.request?.postData,error:m.params.errorText});if(m.method==='Runtime.exceptionThrown')exceptions.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);if(m.id&&pending.has(m.id)){const item=pending.get(m.id);pending.delete(m.id);clearTimeout(item.timer);m.error?item.reject(Error(m.error.message)):item.resolve(m.result)}};socket.addEventListener('message',onMessage)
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
   await stage('app-ready',mode==='server'?`!!document.querySelector('.server-shell')`:`!!document.querySelector('#root')?.children.length`)
   if(mode==='server')await stage('server-tabbar-visible',`(()=>{const e=document.querySelector('.server-tabbar');return !!e&&e.isConnected&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'})()`)
  }finally{socket.removeEventListener('message',listener)}
 }
 async function actor(role){const a=f.actors[role];const cookies=a.cookie.split('; ').map(pair=>{const i=pair.indexOf('=');return{name:pair.slice(0,i),value:pair.slice(i+1),url:origin}});await call('Network.setCookies',{cookies})}
 async function click(text){await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`);const p=await evaluate(`(()=>{const e=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled);e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});await call('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1})}
 async function select(label,text){await evaluate(`document.querySelector('[aria-label="${label}"]').click()`);await wait(`[...document.querySelectorAll('[role=option]')].some(e=>e.textContent.includes(${JSON.stringify(text)}))`);await evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes(${JSON.stringify(text)})).click()`)}
 const browserApi=(route,method='GET',body)=>evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');const r=await fetch(${JSON.stringify(route)},{method:${JSON.stringify(method)},headers:{'content-type':'application/json','x-csrf-token':csrf,'Idempotency-Key':crypto.randomUUID()},${body===undefined?'':'body:'+JSON.stringify(JSON.stringify(body))}});return{status:r.status,body:await r.json()}})()`)
 // Inject transport failures around the real browser client. The server still commits the first POST.
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
   const fetchReal=window.fetch.bind(window)
   let allowOutputs=false
   document.addEventListener('click',event=>{
     if(event.target.closest('button')?.textContent.trim()==='重试读取')allowOutputs=true
   },true)
   window.fetch=async (url,options)=>{
     const route=String(url)
     if(route===${JSON.stringify(f.route)}&&options?.method==='POST'&&!sessionStorage.getItem('g03-response-dropped')){
       sessionStorage.setItem('g03-response-dropped','1')
       await fetchReal(url,options)
       throw new DOMException('Response lost after commit','TimeoutError')
     }
     if(route.startsWith(${JSON.stringify(f.route.split('/outputs/')[0]+'/outputs')})&&options?.method==='GET'&&!route.endsWith('/promote')){
       if(!allowOutputs)throw new TypeError('Fixture output read failed')
       if(!route.includes('cursor='))return new Response(JSON.stringify({data:{items:[],nextCursor:'fixture-page-2'},error:null,meta:{}}),{headers:{'content-type':'application/json'}})
       return fetchReal(route.split('?')[0],options)
     }
     return fetchReal(url,options)
   }
 })()`})
 await actor('owner');await navigate('server');await click('Workflow')
 await wait(`!!document.querySelector('.server-output-promotion details')`)
 await evaluate(`document.querySelector('.server-output-promotion details').open=true`)
 await wait(`document.querySelector('.server-output-list [role=alert]')?.textContent.includes('读取输出失败')`)
 assert.equal(await evaluate(`document.querySelector('.server-output-list').textContent.includes('暂无可资产化输出')`),false)
 await click('重试读取')
 await click('加载更多输出')
 await wait(`!!document.querySelector('.server-output-row input')`)
 assert.equal(await evaluate(`document.querySelectorAll('.server-output-row').length`),1)
 pass('G03 failed read is retryable and a Text slot on the next page is accessible')
 assert.equal(await evaluate(`document.querySelector('.server-output-row small').textContent.includes('Simulation')`),true)
 pass('A1 open committed real Server Run, select Text Output and verify Simulation label')
 await evaluate(`document.querySelector('.server-output-row input').focus()`)
 await call('Input.insertText',{text:f.promotionBody.name})
 await wait(`document.querySelector('.server-output-row input')?.value===${JSON.stringify(f.promotionBody.name)}`)
 await click('另存为资产')
 const receipt=await until(async()=>{const r=await f.pool.query("SELECT result_snapshot,idempotency_key FROM command_receipts WHERE service='C02-04A-Promotion'");return r.rows[0]},'real Promotion Receipt')
 await until(()=>network.some(n=>n.method==='Network.responseReceived'&&n.url.endsWith('/promote')&&n.status===201),'real HTTP 201')
 const saved=receipt.result_snapshot
 assert.deepEqual(await f.counts(),singleCounts);assert.equal(saved.version.material.mock,true);assert.equal(saved.sourceOutput.simulation,true)
 await wait(`document.querySelector('.server-output-row [role=alert]')?.textContent.includes('暂未确认')`)
 await navigate('server')
 await click('Workflow')
 await wait(`!!document.querySelector('.server-output-promotion details')`)
 await evaluate(`document.querySelector('.server-output-promotion details').open=true`)
 await click('重试读取')
 await click('加载更多输出')
 await wait(`document.querySelector('.server-output-row')?.textContent.includes('结果待确认')`)
 assert.equal(network.filter(n=>n.method==='Network.requestWillBeSent'&&n.url.endsWith('/promote')).length,1)
 await click('恢复保存')
 await wait(`document.querySelector('.server-output-row [role=status]')?.textContent==='已保存'`)
 const posts=network.filter(n=>n.method==='Network.requestWillBeSent'&&n.url.endsWith('/promote'))
 assert.equal(posts.length,2)
 assert.equal(posts[1].headers['Idempotency-Key']??posts[1].headers['idempotency-key'],receipt.idempotency_key)
 assert.equal(posts[1].postData,posts[0].postData)
 assert.deepEqual(await f.counts(),singleCounts)
 pass('G03 response lost after real commit, reload issues no POST, recovery replays original key and returns the same asset')
 await click('资产');await wait(`[...document.querySelectorAll('.server-record')].some(e=>e.textContent.includes(${JSON.stringify(f.promotionBody.name)}))`)
 await evaluate(`[...document.querySelectorAll('.server-record')].find(e=>e.textContent.includes(${JSON.stringify(f.promotionBody.name)})).open=true`)
 await click('查看资产');await wait(`document.querySelector('.server-version-materials')?.textContent.includes(${JSON.stringify(saved.version.id)})`)
 await wait(`document.querySelector('.server-version-materials')?.textContent.includes('text/plain')&&!document.querySelector('[role=alert]')`);await evaluate(`document.querySelector('.server-version-materials').open=true`);await screenshot('promotion-asset')
 pass('A3 Asset module opens the actual persisted AssetVersion and Text Material association')
 await navigate('server');await click('资产');await wait(`[...document.querySelectorAll('.server-record')].some(e=>e.textContent.includes(${JSON.stringify(f.promotionBody.name)}))`)
 await evaluate(`[...document.querySelectorAll('.server-record')].find(e=>e.textContent.includes(${JSON.stringify(f.promotionBody.name)})).open=true`)
 await click('查看资产');await wait(`document.querySelector('.server-version-materials')?.textContent.includes(${JSON.stringify(saved.version.id)})`)
 pass('A4 full page reload reads the same persisted AssetVersion')
 const request=network.find(n=>n.method==='Network.requestWillBeSent'&&n.url.endsWith('/promote'));assert.ok(request?.postData)
 assert.equal(request.headers['Idempotency-Key']??request.headers['idempotency-key'],receipt.idempotency_key)
 const replay=await evaluate(`(async()=>{const r=await fetch(${JSON.stringify(f.route)},{method:'POST',headers:{'content-type':'application/json','x-csrf-token':decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)[1]),'Idempotency-Key':${JSON.stringify(receipt.idempotency_key)}},body:${JSON.stringify(request.postData)}});return {status:r.status,body:await r.json()}})()`)
 assert.equal(replay.status,201);assert.equal(replay.body.data.version.id,saved.version.id);assert.deepEqual(await f.counts(),singleCounts)
 pass('A5 browser repeats original HTTP idempotency operation; no duplicate Asset or Version')
 // Existing Canvas reference contract only; no new UI or automatic linking.
 const d=await f.graph(['Reference'],[]),canvas=await f.canvas(d)
 const object={...canvas.objects[0],revision:2,references:[{assetId:saved.asset.id,versionId:saved.version.id}]}
 const linked=await browserApi(canvas.path.replace('/workflow-executions',''),'PATCH',{expectedRevision:canvas.document.revision,upsert:[object],deleteIds:[]})
 assert.equal(linked.status,200,JSON.stringify(linked.body))
 const reread=await browserApi(canvas.path.replace('/workflow-executions',''));assert.equal(reread.status,200);assert.ok(JSON.stringify(reread.body).includes(saved.version.id))
 pass('A6 existing Canvas reference API persists fixed AssetVersion')
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
 await screenshot('promotion-narrow')
 await click('Workflow')
 await wait(`!!document.querySelector('.server-output-promotion details')`)
 await evaluate(`document.querySelector('.server-output-promotion details').open=true`)
 await click('重试读取')
 await click('加载更多输出')
 await wait(`document.querySelector('.server-output-row [role=status]')?.textContent==='已保存'`)
 await click('新建资产')
 await evaluate(`document.querySelector('.server-output-row input').focus()`)
 await call('Input.insertText',{text:'G03 显式新资产'})
 await click('另存为资产')
 await wait(`document.querySelector('.server-output-row [role=status]')?.textContent==='已保存'`)
 const receipts=(await f.pool.query("SELECT idempotency_key,result_snapshot FROM command_receipts WHERE service='C02-04A-Promotion'")).rows
 assert.equal(receipts.length,2)
 assert.equal(new Set(receipts.map(row=>row.idempotency_key)).size,2)
 assert.equal(new Set(receipts.map(row=>row.result_snapshot.version.id)).size,2)
 pass('G03 explicit new submission creates a distinct key and version at narrow width')
 assert.deepEqual(exceptions,[]);pass('A7 no uncaught Chrome exceptions')
 await writeFile(`${evidence}/browser-results.json`,JSON.stringify({startedAt,completedAt:new Date().toISOString(),version,smoke,checks,pass:checks.length,fail:0,skipped:0,exceptions,assetId:saved.asset.id,versionId:saved.version.id,simulation:saved.sourceOutput.simulation},null,2))
 console.log('C02-04A Promotion Chrome checks:',checks.length)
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
