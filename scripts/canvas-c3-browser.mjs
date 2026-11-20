// Optional browser regression suite. It uses an isolated temporary Chrome profile.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {canvasFileInputSelector, canvasHistoryCommand, drawCanvasText, openCanvasFilePicker, textToolSelector} from './lib/canvas-browser-controls.mjs'

const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(x=>x&&existsSync(x))
if(!chrome)throw Error('Chrome not found. Set CHROME_BIN to a Chrome or Chromium executable.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const port=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const address=server.address();server.close(()=>resolve(address.port))})})
const waitFor=async(fn,label)=>{for(let i=0;i<120;i++){try{const value=await fn();if(value)return value}catch{}await sleep(150)}throw Error(`Timed out: ${label}`)}
const webPort=await port(),debugPort=await port(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-browser-'))
let vite,browser,ws
try{
 vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(webPort),'--strictPort'],{stdio:'ignore'})
 await waitFor(async()=>(await fetch(`http://127.0.0.1:${webPort}/`)).ok,'Vite')
 const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,`http://127.0.0.1:${webPort}/`]
 if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
 browser=spawn(chrome,args,{stdio:'ignore'})
 const tab=await waitFor(async()=>(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(t=>t.type==='page'),'Chrome')
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
 let next=0;const pending=new Map()
 ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Runtime.exceptionThrown')console.error('CHROME EXCEPTION:',message.params.exceptionDetails?.text,message.params.exceptionDetails?.exception?.description);if(message.method==='Runtime.consoleAPICalled'&&message.params.type==='error')console.error('CHROME CONSOLE:',message.params.args?.map(arg=>arg.value??arg.description).join(' '));if(!message.id||!pending.has(message.id))return;const {resolve,reject}=pending.get(message.id);pending.delete(message.id);message.error?reject(Error(message.error.message)):resolve(message.result)})
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
 await call('Runtime.enable')
 const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value}
 const screenshot=async name=>{const directory=process.env.FORGE_CANVAS_CHROME_EVIDENCE_DIR;if(!directory)return;const result=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const fs=await import('node:fs/promises');await fs.mkdir(directory,{recursive:true});await fs.writeFile(`${directory}/${name}.png`,Buffer.from(result.data,'base64'))}
 const until=expression=>waitFor(()=>evaluate(expression),expression)
 const click=async text=>assert.ok(await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)}&&!x.disabled);if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const label=async text=>assert.ok(await evaluate(`(()=>{const b=document.querySelector('button[aria-label=${JSON.stringify(text)}]');if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const prompt=async text=>evaluate(`(()=>{const e=document.querySelector('.agent-conversation textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 await until(`document.querySelectorAll('button').length>0`)
 const seed=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.initializeFresh(),soul=await r.value.development.seed('SoulPact'),ash=await r.value.development.seed('Ashfall');return{soul,ash}})()`);assert.ok(seed.soul.ok&&seed.ash.ok);const soul=seed.soul.value,ash=seed.ash.value
 const legacyKey='forge-canvas-v1-'+soul.projectId,legacyValue='[{"id":"forbidden-legacy","name":"FORBIDDEN LEGACY","x":10}]';await evaluate(`localStorage.setItem(${JSON.stringify(legacyKey)},${JSON.stringify(legacyValue)});localStorage.setItem('other-app','preserve');localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(soul.projectId)});location.hash='canvas'`)
 await call('Page.enable');await call('Page.addScriptToEvaluateOnNewDocument',{source:`window.__canvasKeyAccess=[];for(const method of ['getItem','setItem','removeItem']){const original=Storage.prototype[method];Storage.prototype[method]=function(k,...args){if(String(k).startsWith('forge-canvas-v1-'))window.__canvasKeyAccess.push([method,k]);return original.call(this,k,...args)}}`})
 await evaluate('location.reload()');await until(`!!document.querySelector(${JSON.stringify(textToolSelector)})`);assert.equal(await evaluate(`document.body.innerText.includes('FORBIDDEN LEGACY')`),false);assert.deepEqual(await evaluate('window.__canvasKeyAccess'),[])
 await drawCanvasText({call,evaluate,until},'C3 文字');await evaluate(`document.querySelector('.canvas-layer-item').click()`)
 const before=Number(await evaluate(`document.querySelector('input[aria-label="位置 X"]').value`));await evaluate(`(()=>{const field=document.querySelector('input[aria-label="位置 X"]');field.focus();field.select()})()`);await call('Input.insertText',{text:String(before+42)});await evaluate('document.activeElement.blur()');await until(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,r=await a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}});return r.ok&&r.value.objects[0]?.position.x===${before+42}})()` );await canvasHistoryCommand({call,evaluate,until},'撤销');await until(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,r=await a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}});return r.ok&&r.value.objects[0]?.position.x===${before}})()`);let state=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}})})()`);assert.equal(state.value.objects.length,1);assert.equal(state.value.objects[0].position.x,before);await canvasHistoryCommand({call,evaluate,until},'重做');await until(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,r=await a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}});return r.ok&&r.value.objects[0]?.position.x===${before+42}})()`);state=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}})})()`);assert.equal(state.value.objects.length,1);assert.equal(state.value.objects[0].position.x,before+42);await screenshot('01-undo-redo')
 await evaluate('location.reload()');await until(`document.querySelectorAll('[data-canvas-object-id]').length===1`);assert.deepEqual(await evaluate('window.__canvasKeyAccess'),[]);assert.equal(await evaluate(`localStorage.getItem('other-app')`),'preserve');await screenshot('02-reload')
 await evaluate(`document.querySelector('.canvas-layer-item').click()`);await click('AI Chat');await until(`!!document.querySelector('.canvas-agent-local-tools summary')`);await evaluate(`document.querySelector('.canvas-agent-local-tools summary').click()`);await until(`!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='创建关联任务'&&!b.disabled)`);await click('创建关联任务');await until(`document.body.innerText.includes('来源对象')&&document.body.innerText.includes('已完成')`);await screenshot('03-agent')
 const saved=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(soul.projectId)},d=await a.canvas.getDocument({projectId:p,documentId:${JSON.stringify(soul.documentId)}}),tasks=await a.task.list({projectId:p});return{d,tasks}})()`);assert.equal(saved.d.value.objects.length,1);assert.equal(saved.tasks.value.items.filter(x=>x.source.canvasObjectId===saved.d.value.objects[0].id).length,1)
 await openCanvasFilePicker({call,evaluate,until});const fs=await import('node:fs/promises'),fixture=path.join(profile,'c3.png');await fs.writeFile(fixture,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XWf8AAAAASUVORK5CYII=','base64'));await call('DOM.enable');const root=await call('DOM.getDocument'),input=await call('DOM.querySelector',{nodeId:root.root.nodeId,selector:canvasFileInputSelector});await call('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[fixture]});await until(`document.querySelectorAll('.canvas-object img').length===1`);await until(`!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='保存为资产')`);await click('保存为资产');await until(`!!document.querySelector('[role=dialog] .canvas-save-content')`);await click('保存资产');await until(`document.body.innerText.includes('正式资产已保存')`);const formal=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(soul.projectId)},d=await a.canvas.getDocument({projectId:p,documentId:${JSON.stringify(soul.documentId)}}),list=await a.asset.list(p),details=await Promise.all(list.value.map(x=>a.asset.details({projectId:p,assetId:x.id})));return{d,assets:details.filter(x=>x.ok).map(x=>x.value)}})()`);const img=formal.d.value.objects.find(x=>x.content.material);assert.ok(img);assert.ok(formal.assets.some(x=>x.asset.source.canvasObjectId===img.id&&x.versions.some(v=>v.material.id===img.content.material.id)));await screenshot('04-material-asset');assert.deepEqual(await evaluate('window.__canvasKeyAccess'),[]);assert.equal(await evaluate(`localStorage.getItem(${JSON.stringify(legacyKey)})`),legacyValue)
 await evaluate(`localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(ash.projectId)});location.reload()`);await until(`document.body.innerText.includes('Ashfall')&&!!document.querySelector(${JSON.stringify(textToolSelector)})`);assert.equal(await evaluate(`document.querySelectorAll('[data-canvas-object-id]').length`),0);await screenshot('05-isolation')
 await evaluate(`localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(soul.projectId)});location.reload()`);await until(`document.querySelector(${JSON.stringify('[data-canvas-object-id="'+img.id+'"] img')})?.complete`);const exited=new Promise(resolve=>browser.once('exit',resolve));await call('Browser.close');await exited;ws.close();browser=spawn(chrome,[...args.slice(0,-1),`http://127.0.0.1:${webPort}/#canvas`],{stdio:'ignore'});const tab2=await waitFor(async()=>(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(t=>t.type==='page'),'Chrome restart');ws=new WebSocket(tab2.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(!message.id||!pending.has(message.id))return;const {resolve,reject}=pending.get(message.id);pending.delete(message.id);message.error?reject(Error(message.error.message)):resolve(message.result)});await call('Runtime.enable');try{await until(`document.querySelector(${JSON.stringify('[data-canvas-object-id="'+img.id+'"] img')})?.complete`)}catch(error){console.error('RESTART DEBUG',await evaluate(`({href:location.href,text:document.body.innerText.slice(0,1800),images:document.querySelectorAll('.canvas-object img').length,project:localStorage.getItem('forge-ui-current-project-v1')})`));await screenshot('restart-failure');throw error}const restored=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(soul.projectId)};return{d:await a.canvas.getDocument({projectId:p,documentId:${JSON.stringify(soul.documentId)}}),tasks:await a.task.list({projectId:p})}})()`);assert.equal(restored.d.value.document.id,soul.documentId);assert.ok(restored.d.value.objects.some(x=>x.content.material?.id===img.content.material.id));assert.ok(restored.tasks.value.items.some(x=>x.source.canvasObjectId===saved.d.value.objects[0].id));await screenshot('06-browser-restart');console.log('PASS Chrome restart restores Document, MaterialRef and Agent task')
 await drawCanvasText({call,evaluate,until},'C3 生成来源',{x:455,y:365});await label('AI 生成');await evaluate(`(()=>{const e=document.querySelector('.canvas-prompt textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'创作正式 Mock 输出');e.dispatchEvent(new Event('input',{bubbles:true}))})()`);await click('生成');try{await until(`document.body.innerText.includes('Mock 结果已添加到画布')`)}catch(error){console.error('GENERATION DEBUG',await evaluate(`document.body.innerText`));await screenshot('generation-failure');throw error}const generated=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}})})()`);const output=generated.value.objects.find(o=>o.source.kind==='task'&&o.content.caption==='Agent Mock 结果');assert.ok(output,JSON.stringify(generated));assert.ok(output.source.taskRunId&&output.references[0]?.assetId);await screenshot('07-formal-agent-output');console.log('PASS Chrome Canvas generation uses formal TaskRun and CanvasObject source')
 await label('AI 生成');await until(`!document.querySelector('#canvas-ai-composer')`)
 const readDocument=()=>evaluate(`(async()=>{
  const {appRuntime}=await import('/src/app/bootstrap/runtime.ts')
  const runtime=(await appRuntime.connectExisting()).value
  const result=await runtime.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}})
  if(!result.ok)throw Error(result.error.message)
  return result.value
 })()`)
 const idsInUI=()=>evaluate(`[...document.querySelectorAll('[data-canvas-object-id]')].map(node=>node.dataset.canvasObjectId)`)
 const preHistory=await readDocument()
 const beforeCount=(await idsInUI()).length
 await drawCanvasText({call,evaluate,until},'C3 创建历史',{x:510,y:185})
 const created=await waitFor(async()=>{
  const state=await readDocument()
  return state.objects.find(object=>object.content.text==='C3 创建历史')
 },'new text saved')
 await canvasHistoryCommand({call,evaluate,until},'撤销')
 await until(`document.querySelectorAll('[data-canvas-object-id]').length===${beforeCount}`)
 await waitFor(async()=>!(await readDocument()).document.objectIds.includes(created.id),'undo saved')
 await canvasHistoryCommand({call,evaluate,until},'重做')
 await until(`document.querySelectorAll('[data-canvas-object-id]:not([data-canvas-object-id^="draft:"])').length===${beforeCount+1}`).catch(async error=>{
  console.error('REDO DEBUG',await evaluate(`({objects:[...document.querySelectorAll('[data-canvas-object-id]')].map(e=>({id:e.dataset.canvasObjectId,text:e.innerText.slice(0,80)})),alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.innerText)})`))
  await screenshot('redo-failure')
  throw error
 })
 const redone=await readDocument()
 assert.deepEqual(redone.document.objectIds,[...preHistory.document.objectIds,created.id])
 assert.deepEqual(redone.objects.find(object=>object.id===created.id)?.content,created.content)
 assert.deepEqual(redone.objects.find(object=>object.id===img.id)?.content.material,img.content.material)
 assert.deepEqual(redone.objects.find(object=>object.id===output.id)?.source,output.source)
 assert.deepEqual(redone.objects.find(object=>object.id===output.id)?.references,output.references)
 await evaluate('location.reload()')
 await until(`document.querySelectorAll('[data-canvas-object-id]').length===${beforeCount+1}`)
 const ids=await idsInUI()
 assert.equal(new Set(ids).size,ids.length)
 assert.deepEqual(ids,redone.document.objectIds)
 assert.deepEqual(await readDocument(),redone)
 console.log('PASS Chrome undo/redo creation preserves original object ID, material and TaskRun source after refresh')
 console.log('PASS Chrome legacy-key isolation, Canvas edits, undo/redo persistence, refresh, Agent task and project isolation')
}finally{ws?.close();browser?.kill();vite?.kill();await sleep(250);await rm(profile,{recursive:true,force:true})}
