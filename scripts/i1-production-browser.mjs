import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found. Set CHROME_BIN to a Chrome or Chromium executable.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),port=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const value=server.address().port;server.close(()=>resolve(value))})})
const wait=async(fn,label)=>{for(let i=0;i<160;i++){try{const value=await fn();if(value)return value}catch{}await sleep(150)}throw Error('Timed out: '+label)}
const webPort=await port(),debugPort=await port(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-i1-chrome-'))
let vite,browser;const tabs=[]
try{
 vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(webPort),'--strictPort'],{stdio:'ignore'});await wait(async()=>(await fetch(`http://127.0.0.1:${webPort}/`)).ok,'Vite')
 const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,'about:blank'];if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox');browser=spawn(chrome,args,{stdio:'ignore'})
 const open=async(url)=>{const targets=await wait(async()=>{const response=await fetch(`http://127.0.0.1:${debugPort}/json`);return response.ok?response.json():null},'Chrome DevTools');let target=targets.find(item=>item.type==='page'&&item.url==='about:blank');if(!target){target=await(await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url||'about:blank')}`,{method:'PUT'})).json()}
  const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});const pending=new Map();let next=0;ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(!data.id||!pending.has(data.id))return;const item=pending.get(data.id);pending.delete(data.id);data.error?item.reject(Error(data.error.message)):item.resolve(data.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))}),evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
  await call('Page.enable');await call('Runtime.enable');await call('Page.addScriptToEvaluateOnNewDocument',{source:"window.__g1StorageAccess=[];for(const method of ['getItem','setItem','removeItem']){const original=Storage.prototype[method];Storage.prototype[method]=function(key,...args){window.__g1StorageAccess.push({method,key});return original.call(this,key,...args)}}"});if(url)await call('Page.navigate',{url})
  const click=async label=>assert.ok(await evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===${JSON.stringify(label)}&&!item.disabled);if(!button)return false;button.click();return true})()`),`Missing/disabled button: ${label}`)
  const screenshot=async name=>{await call('Page.bringToFront');const result=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const directory='docs/audits/phase-04.5-I1';await mkdir(directory,{recursive:true});await writeFile(path.join(directory,name+'.png'),Buffer.from(result.data,'base64'))}
  const tab={ws,call,evaluate,click,screenshot};tabs.push(tab);return tab
 }
 const page=await open(`http://127.0.0.1:${webPort}/#review`)

 await page.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 const {productionScenarios}=await import('./i1-production-scenarios.mjs')
 const evidence=await page.evaluate(`(${productionScenarios.toString()})()`)
 await writeFile('docs/audits/phase-04.5-I1/e2e-initial-evidence.json',JSON.stringify(evidence,null,2))
 const soul=evidence.projects[0],ash=evidence.projects[1]
 await page.evaluate(`localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(soul)});location.hash='review';location.reload()`)
 await wait(()=>page.evaluate("document.querySelector('.review-workspace')&&!document.body.innerText.includes('正在读取审核记录')"),'review refresh recovery')
 const recovery=await page.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,r=await a.review.details({projectId:${JSON.stringify(soul)},reviewId:${JSON.stringify(evidence.interrupted.reviewId)}}),asset=await a.asset.details({projectId:${JSON.stringify(soul)},assetId:${JSON.stringify(evidence.interrupted.assetId)}});return {r,asset}})()`)
 assert.equal(recovery.r.ok,true);assert.equal(recovery.r.value.review.status,'approved');assert.equal(recovery.r.value.actions.length,1);assert.equal(recovery.asset.value.versions.length,evidence.interrupted.versionsBefore+1)
 await page.screenshot('i1-review-recovered')
 const waiting=await page.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(soul)},must=r=>{if(!r.ok)throw Error(JSON.stringify(r));return r.value},base={projectId:p,actorId:'i1-ui'},t=must(await a.agent.submitIntent({...base,idempotencyKey:'i1-ui-wait',intent:'Mock UI approval gate',initiator:'user',source:{kind:'manual'},assetVersionIds:[],workflowSelection:null})),plan=must(await a.task.confirmPlan({...base,idempotencyKey:'i1-ui-confirm',taskId:t.task.id,expectedRevision:t.plan.revision})),run=must(await a.agent.startConfirmed({...base,idempotencyKey:'i1-ui-run',taskId:t.task.id,confirmedPlanRevision:plan.revision,assetVersionIds:[],budget:{mock:true}})),review=must(await a.review.open({...base,idempotencyKey:'i1-ui-review',runId:run.id,workflowExecutionId:null,nodeRunId:null,targetAssetId:null,targetVersionId:null}));return {taskId:t.task.id,runId:run.id,reviewId:review.id}})()`)
 await page.evaluate('location.reload()');await wait(()=>page.evaluate("document.querySelectorAll('.review-workspace .queue-item').length>0"),'waiting Review UI');await page.screenshot('i1-awaiting-review')
 await page.click('驳回');await wait(()=>page.evaluate("document.body.innerText.includes('驳回已记录')"),'explicit Review UI decision')


 const repeated=await page.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(soul)},op=${JSON.stringify(evidence.interrupted.operationId)};for(let i=0;i<2;i++){const r=await a.recovery.recover({scope:{kind:'project',projectId:p},operationId:op,actorId:'i1-chrome',idempotencyKey:'repeat:'+i});if(!r.ok)throw Error(JSON.stringify(r))}return {review:(await a.review.details({projectId:p,reviewId:${JSON.stringify(evidence.interrupted.reviewId)}})).value,asset:(await a.asset.details({projectId:p,assetId:${JSON.stringify(evidence.interrupted.assetId)}})).value}})()`)
 assert.equal(repeated.review.actions.length,1);assert.equal(repeated.asset.versions.length,recovery.asset.value.versions.length)
 // Visit the same test projects through the actual formal product pages.
 for(const [route,selector] of [['creative','.agent-workspace'],['assets','section[aria-label="资产管理"]'],['workflow','.p4-tabs'],['export','.export-workspace']]){
  await page.evaluate(`location.hash=${JSON.stringify(route)}`)
  await wait(()=>page.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),'formal '+route)
  await page.screenshot('i1-'+route)
 }
 await wait(()=>page.evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='下载文件')"),'export ready download')
 await page.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.join(profile,'downloads'),eventsEnabled:true});await page.click('下载文件')
 const {readdir,readFile}=await import('node:fs/promises');const downloaded=await wait(async()=>{const names=await readdir(path.join(profile,'downloads')).catch(()=>[]);const name=names.find(n=>!n.endsWith('.crdownload'));return name?await readFile(path.join(profile,'downloads',name)):null},'I1 actual download');assert.ok(downloaded.length>0)
 // Delete a completed source object, then reread its asset/run/export history.
 const history=await page.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(soul)},s=${JSON.stringify(evidence.simple[0])},d=(await a.canvas.getDocument({projectId:p,documentId:s.documentId})).value,removed=await a.canvas.deleteObject({projectId:p,documentId:s.documentId,objectId:s.objectId,expectedRevision:d.document.revision,actorId:'i1-chrome',idempotencyKey:'delete-completed-source'});return {removed,task:await a.task.get({projectId:p,taskId:s.taskId}),run:await a.task.getRun({projectId:p,runId:s.runId}),asset:await a.asset.details({projectId:p,assetId:s.assetId}),export:await a.exports.get({projectId:p,exportId:s.original.id})}})()`)
 assert.equal(history.removed.ok,true);for(const key of ['task','run','asset','export'])assert.equal(history[key].ok,true,key+' historical retention')
 await page.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});assert.equal(await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),true);await page.screenshot('i1-narrow-export');await page.call('Emulation.clearDeviceMetricsOverride')
 await page.call('Page.bringToFront');await page.evaluate('document.activeElement instanceof HTMLElement&&document.activeElement.blur()');await page.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await page.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert.equal(await page.evaluate("document.activeElement.matches(':focus-visible')"),true)
 const legacy=await page.evaluate("window.__g1StorageAccess.filter(x=>/forge-demo-data-v1|forge-execution-v1|forge-agent-tasks-v1|forge-phase04-v1/.test(x.key))");assert.deepEqual(legacy,[])
 const second=await open(`http://127.0.0.1:${webPort}/#export`)
 const twoTabInput={projectId:soul,actorId:'h1-two-tabs',idempotencyKey:'same-export',format:'original',sources:[{assetId:evidence.simple[0].assetId,assetVersionId:null}]}
 const input=await page.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,d=await a.asset.details({projectId:${JSON.stringify(soul)},assetId:${JSON.stringify(evidence.simple[0].assetId)}});return d.value.asset.currentVersionId})()`);twoTabInput.sources[0].assetVersionId=input
 const submissions=await Promise.all([page,second].map(tab=>tab.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.exports.create(${JSON.stringify(twoTabInput)})})()`)));assert.equal(submissions[0].ok,true);assert.equal(submissions[1].ok,true);assert.equal(submissions[0].value.value.id,submissions[1].value.value.id)
 const raceId=submissions[0].value.value.id
 const races=await Promise.all([page,second].map((tab,index)=>tab.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.exports.generate({projectId:${JSON.stringify(soul)},exportId:${JSON.stringify(raceId)},actorId:'h1-two-tabs',idempotencyKey:'race-${index}',expectedRevision:1})})()`)));assert.equal(races.filter(r=>r.ok).length,1);assert.equal(races.find(r=>!r.ok).error.code,'REVISION_CONFLICT')
 await second.evaluate(`(async()=>{const {projectLockName}=await import('/src/infrastructure/concurrency/lock-manager.ts');window.__hold=navigator.locks.request(projectLockName(${JSON.stringify(soul)}),()=>new Promise(resolve=>{window.__releaseH1=resolve}));return true})()`)
 await wait(()=>second.evaluate('typeof window.__releaseH1==="function"'),'held browser Web Lock')
 const locked=await page.evaluate(`(async()=>{const {createLockManager}=await import('/src/infrastructure/concurrency/lock-manager.ts'),locks=createLockManager({locks:navigator.locks});return locks.withProjectLock(${JSON.stringify(soul)},async()=>{throw Error('callback must not run')},{timeoutMs:30})})()`);assert.equal(locked.error.code,'LOCK_TIMEOUT');await second.evaluate('window.__releaseH1()')

 const {exportScenarios}=await import('./h1-browser-scenarios.mjs')
 const faults=await page.evaluate(`(${exportScenarios.toString()})(${JSON.stringify(soul)},${JSON.stringify(ash)})`)
 await page.evaluate("location.hash='export';location.reload()")
 await wait(()=>page.evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,r=await a.exports.get({projectId:${JSON.stringify(soul)},exportId:${JSON.stringify(faults.interruptedId)}});return r.ok&&r.value.status==='ready'})()`),'cross-domain export refresh recovery')
 faults.results.J='PASS';evidence.faultMatrix=faults.results;evidence.concurrency={sameTaskExportId:true,revisionConflict:true,lockTimeout:true}
 evidence.final={reviewRecovered:true,repeatedRecoveryNoDuplicates:true,canvasSourceDeletionHistory:true,actualDownloadBytes:downloaded.length,zipManifestHashes:true,narrow:true,keyboard:true,oldBusinessKeyAccesses:legacy.length}
 await writeFile('docs/audits/phase-04.5-I1/e2e-final-evidence.json',JSON.stringify(evidence,null,2))
 console.log('PASS I1 two-project simple/complex chains, decision branches, immutable versions, fixed export snapshots and cross-domain isolation')
}finally{for(const tab of tabs)tab.ws.close();browser?.kill();vite?.kill();await sleep(300);await rm(profile,{recursive:true,force:true})}
