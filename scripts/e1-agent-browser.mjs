import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found. Set CHROME_BIN to a Chrome or Chromium executable.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const port=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const value=server.address().port;server.close(()=>resolve(value))})})
const wait=async(fn,label)=>{for(let i=0;i<150;i++){try{const value=await fn();if(value)return value}catch{}await sleep(150)}throw Error('Timed out: '+label)}
const webPort=await port(),debugPort=await port(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-e1-chrome-'))
let vite,browser;const tabs=[]
try{
 vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(webPort),'--strictPort'],{stdio:'ignore'})
 await wait(async()=>(await fetch('http://127.0.0.1:'+webPort+'/')).ok,'Vite')
 const args=['--headless=new','--disable-gpu','--remote-debugging-port='+debugPort,...(process.platform==='darwin'?['--use-mock-keychain']:[]),'--user-data-dir='+profile,'about:blank'];if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
 browser=spawn(chrome,args,{stdio:'ignore'})
 const openTab=async(url)=>{
  let target;const values=await wait(async()=>{const response=await fetch('http://127.0.0.1:'+debugPort+'/json');return response.ok?response.json():null},'Chrome DevTools');target=values.find(value=>value.type==='page'&&value.url==='about:blank');if(!target){const response=await fetch('http://127.0.0.1:'+debugPort+'/json/new?'+encodeURIComponent(url||'about:blank'),{method:'PUT'});target=await response.json()}
  const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
  const pending=new Map();let next=0
  ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Runtime.exceptionThrown')console.error('CHROME EXCEPTION:',message.params.exceptionDetails?.text);if(!message.id||!pending.has(message.id))return;const entry=pending.get(message.id);pending.delete(message.id);message.error?entry.reject(Error(message.error.message)):entry.resolve(message.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
  await call('Page.enable');await call('Runtime.enable')
  await call('Page.addScriptToEvaluateOnNewDocument',{source:"window.__e1LegacyTaskStorage=[];for(const method of ['getItem','setItem','removeItem']){const original=Storage.prototype[method];Storage.prototype[method]=function(key,...args){if(key==='forge-agent-tasks-v1'||key==='forge-execution-v1')window.__e1LegacyTaskStorage.push({method,key});return original.call(this,key,...args)}}"})
  const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value}
  if(url)await call('Page.navigate',{url})
  const screenshot=async name=>{const result=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const directory='docs/audits/phase-04.5-E1';await mkdir(directory,{recursive:true});await writeFile(directory+'/'+name+'.png',Buffer.from(result.data,'base64'))}
  const click=async text=>assert.ok(await evaluate("(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==="+JSON.stringify(text)+"&&!item.disabled);if(!button)return false;button.click();return true})()"),'Missing or disabled button: '+text)
  const tab={ws,call,evaluate,screenshot,click};tabs.push(tab);return tab
 }
 const page=await openTab('http://127.0.0.1:'+webPort+'/#creative')
 const seeded=await wait(()=>page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts');let ready=await appRuntime.connectExisting();if(!ready.ok)ready=await appRuntime.initializeFresh();if(!ready.ok)return {error:ready.error.message};return ready.value.development.seed('SoulPact')})()"),'runtime connection')
 assert.ok(seeded?.value?.projectId,JSON.stringify(seeded))
 await page.evaluate("localStorage.setItem('forge-ui-current-project-v1',"+JSON.stringify(seeded.value.projectId)+");location.reload()")
 await wait(()=>page.evaluate("!!document.querySelector('.agent-conversation textarea')&&document.body.innerText.includes('SoulPact')"),'Agent workspace')
 await page.screenshot('agent-workspace-before-task')
 const intent='Create a browser test guardian'
 await page.evaluate("(()=>{const field=document.querySelector('.agent-conversation textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,"+JSON.stringify(intent)+");field.dispatchEvent(new Event('input',{bubbles:true}))})()")
 await page.click('生成 Mock 计划');await page.click('生成 Mock 计划').catch(()=>{})
 const created=await wait(()=>page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,projectId=localStorage.getItem('forge-ui-current-project-v1'),page=await access.task.list({projectId});if(!page.ok)return null;const task=page.value.items.filter(item=>item.intent==="+JSON.stringify(intent)+").sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];if(!task)return null;const record=await access.task.get({projectId,taskId:task.id});return record.ok&&record.value.plan.status==='awaiting_confirmation'?{id:task.id,plan:record.value.plan.status,runs:record.value.runs.length}:null})()"),'formal Task creation')
 assert.equal(created.plan,'awaiting_confirmation');assert.equal(created.runs,0);const taskCount=await page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,listed=await access.task.list({projectId:localStorage.getItem('forge-ui-current-project-v1')});return listed.value.items.filter(item=>item.intent==="+JSON.stringify('Create a browser test guardian')+").length})()");assert.equal(taskCount,1)
 await page.click('确认并执行')
 const finished=await wait(()=>page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,projectId=localStorage.getItem('forge-ui-current-project-v1'),record=await access.task.get({projectId,taskId:"+JSON.stringify(created.id)+"});return record.ok&&record.value.runs.at(-1)?.status==='succeeded'?{runId:record.value.runs.at(-1).id,runNumber:record.value.runs.at(-1).runNumber,artifactRefs:record.value.runs.at(-1).artifactRefs}:null})()"),'successful TaskRun')
 assert.equal(finished.runNumber,1);assert.ok(finished.artifactRefs.some(item=>item.kind==='asset_version'))
 const relation=await page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,projectId=localStorage.getItem('forge-ui-current-project-v1'),assets=await access.asset.list(projectId);if(!assets.ok)return null;const details=await Promise.all(assets.value.map(item=>access.asset.details({projectId,assetId:item.id})));return details.filter(item=>item.ok&&item.value.asset.source.taskRunId==="+JSON.stringify(finished.runId)+").map(item=>({assetId:item.value.asset.id,versions:item.value.versions.length,taskId:item.value.asset.source.taskId}))})()")
 assert.equal(relation.length,1);assert.equal(relation[0].versions,1);assert.equal(relation[0].taskId,created.id)
 await page.evaluate("window.scrollTo(0,document.querySelector('.agent-task-list')?.getBoundingClientRect().top+window.scrollY||0)")
 await page.screenshot('agent-task-succeeded')
 await page.evaluate('location.reload()');await wait(()=>page.evaluate("document.body.innerText.includes("+JSON.stringify(intent)+")&&document.body.innerText.includes('已完成')"),'Task history after reload')
 await page.evaluate("window.scrollTo(0,document.querySelector('.agent-task-list')?.getBoundingClientRect().top+window.scrollY||0)")
 await page.screenshot('agent-task-restored-after-refresh')
 const interrupted=await page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,projectId=localStorage.getItem('forge-ui-current-project-v1'),actorId='local-user',created=await access.agent.submitIntent({projectId,actorId,idempotencyKey:'e1-interrupted-submit',intent:'Resume after browser refresh',initiator:'user',source:{kind:'manual'},assetVersionIds:[]});if(!created.ok)throw Error(created.error.message);const confirmed=await access.task.confirmPlan({projectId,actorId,idempotencyKey:'e1-interrupted-confirm',expectedRevision:created.value.plan.revision,taskId:created.value.task.id});if(!confirmed.ok)throw Error(confirmed.error.message);const executionKey='agent-execute:'+created.value.task.id+':run:1',run=await access.agent.startConfirmed({projectId,actorId,idempotencyKey:executionKey+':run',taskId:created.value.task.id,confirmedPlanRevision:confirmed.value.revision,assetVersionIds:[],budget:{amount:0,currency:'CNY',simulated:true}});if(!run.ok)throw Error(run.error.message);return {taskId:created.value.task.id,runId:run.value.id}})()")
 assert.ok(interrupted.taskId&&interrupted.runId)
 await page.evaluate('location.reload()')
 const resumed=await wait(()=>page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,projectId=localStorage.getItem('forge-ui-current-project-v1'),record=await access.task.get({projectId,taskId:"+JSON.stringify(interrupted.taskId)+"});return record.ok&&record.value.runs.at(-1)?.status==='succeeded'&&record.value.runs.length===1?{runId:record.value.runs.at(-1).id,assets:record.value.runs.at(-1).artifactRefs}:null})()"),'Agent resume after refresh')
 assert.equal(resumed.runId,interrupted.runId);assert.ok(resumed.assets.some(item=>item.kind==='asset_version'));await page.evaluate("window.scrollTo(0,document.querySelector('.agent-task-list')?.getBoundingClientRect().top+window.scrollY||0)");await page.screenshot('agent-task-resumed-after-refresh')
 const ashfall=await page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value;return access.development.seed('Ashfall')})()");assert.ok(ashfall.value?.projectId)
 await page.evaluate("localStorage.setItem('forge-ui-current-project-v1',"+JSON.stringify(ashfall.value.projectId)+");location.reload()")
 await wait(()=>page.evaluate("!!document.querySelector('.agent-task-list')"),'Ashfall task workspace')
 const isolated=await page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value;const listed=await access.task.list({projectId:localStorage.getItem('forge-ui-current-project-v1')});return listed.ok?listed.value.items.length:-1})()");assert.equal(isolated,0)
 assert.deepEqual(await page.evaluate('window.__e1LegacyTaskStorage'),[])
 await page.screenshot('agent-ashfall-isolated')
 const second=await openTab('http://127.0.0.1:'+webPort+'/#creative')
 await wait(()=>second.evaluate("!!document.querySelector('.agent-conversation textarea')"),'second Chrome tab')
 const request="(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value;return access.agent.submitIntent({projectId:"+JSON.stringify(seeded.value.projectId)+",actorId:'e1-browser',idempotencyKey:'e1-two-tab-same-command',intent:'Two-tab idempotency probe',initiator:'user',source:{kind:'manual'},assetVersionIds:[]})})()"
 const results=await Promise.all([page.evaluate(request),second.evaluate(request)]);assert.ok(results.every(result=>result.ok),JSON.stringify(results));assert.equal(results[0].value.task.id,results[1].value.task.id)
 const count=await page.evaluate("(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),access=(await appRuntime.connectExisting()).value,listed=await access.task.list({projectId:"+JSON.stringify(seeded.value.projectId)+"});return listed.value.items.filter(item=>item.intent==='Two-tab idempotency probe').length})()");assert.equal(count,1)
 console.log('PASS: Agent Service lifecycle, output provenance, refresh, project isolation, legacy storage retirement, two-tab idempotency')
}finally{for(const tab of tabs)tab.ws.close();browser?.kill();vite?.kill();await sleep(300);await rm(profile,{recursive:true,force:true})}
