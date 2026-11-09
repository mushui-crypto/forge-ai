// Optional browser regression suite. It uses an isolated temporary Chrome profile.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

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
 const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,`--user-data-dir=${profile}`,`http://127.0.0.1:${webPort}/`]
 if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
 browser=spawn(chrome,args,{stdio:'ignore'})
 const tab=await waitFor(async()=>(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(t=>t.type==='page'),'Chrome')
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
 let next=0;const pending=new Map()
 ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Runtime.exceptionThrown')console.error('CHROME EXCEPTION:',message.params.exceptionDetails?.text,message.params.exceptionDetails?.exception?.description);if(message.method==='Runtime.consoleAPICalled'&&message.params.type==='error')console.error('CHROME CONSOLE:',message.params.args?.map(arg=>arg.value??arg.description).join(' '));if(!message.id||!pending.has(message.id))return;const {resolve,reject}=pending.get(message.id);pending.delete(message.id);message.error?reject(Error(message.error.message)):resolve(message.result)})
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
 await call('Runtime.enable')
 const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value}
 const screenshot=async name=>{const result=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const fs=await import('node:fs/promises');const directory='docs/audits/phase-04.5-B06-01-R1-Canvas-C3';await fs.mkdir(directory,{recursive:true});await fs.writeFile(`${directory}/${name}.png`,Buffer.from(result.data,'base64'))}
 const until=expression=>waitFor(()=>evaluate(expression),expression)
 const click=async text=>assert.ok(await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)}&&!x.disabled);if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const label=async text=>assert.ok(await evaluate(`(()=>{const b=document.querySelector('button[aria-label=${JSON.stringify(text)}]');if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const prompt=async text=>evaluate(`(()=>{const e=document.querySelector('.agent-conversation textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 await until(`document.querySelectorAll('button').length>0`);const seed=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.initializeFresh()).value;return a.development.seed('SoulPact')})()`);assert.equal(seed.ok,true,JSON.stringify(seed));const p=seed.value.projectId,d=seed.value.documentId;await evaluate(`localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(p)});location.hash='canvas';location.reload()`);await until(`!!document.querySelector('button[aria-label="添加文本"]')`);await label('添加文本');await until(`!!document.querySelector('[data-canvas-object-id]:not([data-canvas-object-id^="draft:"])')&&document.querySelector('.canvas-saved')?.innerText==='已保存'`);await evaluate(`document.querySelector('.canvas-layer-item').click()`);const updated=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value,p=${JSON.stringify(p)},documentId=${JSON.stringify(d)},c=await a.canvas.getDocument({projectId:p,documentId}),o=c.value.objects[0];return a.canvas.apply({projectId:p,documentId,expectedRevision:c.value.document.revision,actorId:'other-tab',idempotencyKey:'external-edit',change:{upsert:[{...o,position:{...o.position,x:999}}],removeObjectIds:[]}})})()`);assert.equal(updated.ok,true,JSON.stringify(updated));await evaluate(`(()=>{const e=document.querySelector('input[aria-label="位置 X"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'444');e.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.body.innerText.includes('画布文档已变化')`);assert.ok(await evaluate(`document.querySelector('.canvas-saved').innerText.includes('未保存')`));await screenshot('08-revision-conflict');const result=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.canvas.getDocument({projectId:${JSON.stringify(p)},documentId:${JSON.stringify(d)}})})()`);assert.equal(result.value.objects[0].position.x,999);await click('重新读取画布');await until(`!!document.querySelector('button[aria-label="添加文本"]')&&document.querySelector('.canvas-saved')?.innerText==='已保存'`);const restored=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),a=(await appRuntime.connectExisting()).value;return a.canvas.getDocument({projectId:${JSON.stringify(p)},documentId:${JSON.stringify(d)}})})()`);assert.equal(restored.value.objects[0].position.x,999);console.log('PASS Chrome Canvas revision conflict retains authoritative data and exposes reload')
}finally{ws?.close();browser?.kill();vite?.kill();await sleep(250);await rm(profile,{recursive:true,force:true})}
