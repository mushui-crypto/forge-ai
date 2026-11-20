// Optional browser regression suite. It uses an isolated temporary Chrome profile.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import {canvasFileInputSelector, openCanvasFilePicker} from './lib/canvas-browser-controls.mjs'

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
 let next=0,fileChooser=null;const pending=new Map()
 ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Page.fileChooserOpened')fileChooser=message.params;if(message.method==='Runtime.exceptionThrown')console.error('CHROME EXCEPTION:',message.params.exceptionDetails?.text,message.params.exceptionDetails?.exception?.description);if(message.method==='Runtime.consoleAPICalled'&&message.params.type==='error')console.error('CHROME CONSOLE:',message.params.args?.map(arg=>arg.value??arg.description).join(' '));if(!message.id||!pending.has(message.id))return;const {resolve,reject}=pending.get(message.id);pending.delete(message.id);message.error?reject(Error(message.error.message)):resolve(message.result)})
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
 await call('Runtime.enable')
 const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value}
 const screenshot=async name=>{const result=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const fs=await import('node:fs/promises');const directory=process.env.FORGE_CANVAS_CHROME_EVIDENCE_DIR||'docs/audits/phase-04.5-B06-01-R1-Canvas-C2';await fs.mkdir(directory,{recursive:true});await fs.writeFile(`${directory}/${name}.png`,Buffer.from(result.data,'base64'))}
 const until=expression=>waitFor(()=>evaluate(expression),expression)
 const click=async text=>assert.ok(await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)}&&!x.disabled);if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const label=async text=>assert.ok(await evaluate(`(()=>{const b=document.querySelector('button[aria-label=${JSON.stringify(text)}]');if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const prompt=async text=>evaluate(`(()=>{const e=document.querySelector('.agent-conversation textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 await until(`document.querySelectorAll('button').length>0`)
 const seeded=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.initializeFresh();if(!r.ok)return r;const soul=await r.value.development.seed('SoulPact'),ash=await r.value.development.seed('Ashfall');return {soul,ash}})()`)
 assert.equal(seeded.soul.ok,true,JSON.stringify(seeded));assert.equal(seeded.ash.ok,true,JSON.stringify(seeded))
 const soul=seeded.soul.value,ash=seeded.ash.value
 await evaluate(`localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(soul.projectId)});location.hash='canvas';location.reload()`)
 await until(`!!document.querySelector(${JSON.stringify(canvasFileInputSelector)})`)
 assert.equal(await evaluate(`!!document.querySelector('button[aria-label="添加图片"]')`),false)
 await openCanvasFilePicker({call,evaluate,until})
 assert.equal((await waitFor(()=>fileChooser,'native system file chooser')).mode,'selectMultiple')
 const tmp=await import('node:fs/promises'),fixture=path.join(profile,'one.png');await tmp.writeFile(fixture,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XWf8AAAAASUVORK5CYII=','base64'))
 await call('DOM.enable');let root=await call('DOM.getDocument');let input=await call('DOM.querySelector',{nodeId:root.root.nodeId,selector:canvasFileInputSelector});await call('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[fixture]})
 await until(`document.querySelectorAll('.canvas-object img').length===1`);await screenshot('01-upload')
 const first=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.connectExisting();return r.value.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}})})()`);assert.equal(first.ok,true,JSON.stringify(first));assert.equal(first.value.objects.length,1);const ref=first.value.objects[0].content.material;assert.ok(ref.uri.startsWith('forge-material:///'))
 await evaluate('location.reload()');await until(`document.querySelectorAll('.canvas-object img').length===1`);await screenshot('02-reload')
 await evaluate(`document.querySelector('.canvas-layer-item').click()`);await label('复制对象');await until(`document.querySelectorAll('.canvas-object img').length===2`);await until(`!!document.querySelector('button[aria-label="撤销"]:not(:disabled)')`)
 await evaluate('location.reload()');await until(`document.querySelectorAll('.canvas-object img').length===2`);const shared=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.connectExisting();return r.value.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}})})()`);assert.equal(shared.value.objects.length,2);assert.ok(shared.value.objects.every(x=>x.content.material.id===ref.id));await screenshot('03-shared')
 await evaluate(`document.querySelector('.canvas-layer-item').click()`);await click('替换图片');await until(`!!document.querySelector('input[aria-label="上传本地图片"]')`);const fixture2=path.join(profile,'two.svg');await tmp.writeFile(fixture2,'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>');root=await call('DOM.getDocument');input=await call('DOM.querySelector',{nodeId:root.root.nodeId,selector:'input[aria-label="上传本地图片"]'});await call('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[fixture2]});await until(`!document.querySelector('input[aria-label="上传本地图片"]')`);await evaluate('location.reload()');await until(`document.querySelectorAll('.canvas-object img').length===2`)
 const replaced=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.connectExisting(),a=r.value;return {doc:await a.canvas.getDocument({projectId:${JSON.stringify(soul.projectId)},documentId:${JSON.stringify(soul.documentId)}}),old:await a.asset.getMaterial({projectId:${JSON.stringify(soul.projectId)},ref:${JSON.stringify(ref)}})}})()`);assert.equal(replaced.old.ok,true);assert.equal(new Set(replaced.doc.value.objects.map(x=>x.content.material.id)).size,2);await screenshot('04-replaced')
 await evaluate(`document.querySelector('.canvas-layer-item').click()`);await label('删除对象');await until(`document.querySelectorAll('.canvas-object').length===1`);await until(`!!document.querySelector('button[aria-label="撤销"]:not(:disabled)')`);const preserved=await evaluate(`(async()=>{const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.connectExisting();return r.value.asset.getMaterial({projectId:${JSON.stringify(soul.projectId)},ref:${JSON.stringify(ref)}})})()`);assert.equal(preserved.ok,true)
 await evaluate(`localStorage.setItem('forge-ui-current-project-v1',${JSON.stringify(ash.projectId)});location.reload()`);await until(`document.body.innerText.includes('Ashfall')&&!!document.querySelector(${JSON.stringify(canvasFileInputSelector)})`);assert.equal(await evaluate(`document.querySelectorAll('.canvas-object').length`),0);await screenshot('05-project-isolation')
 await label('放大')
 const dropPoint={x:690,y:310}
 const beforeDropUrl=await evaluate('location.href')
 const expectedDropPosition=await evaluate(`(()=>{
   const rect=document.querySelector('.canvas-stage-scroll').getBoundingClientRect()
   const transform=new DOMMatrix(getComputedStyle(document.querySelector('.canvas-world')).transform)
   return {x:Math.round((${dropPoint.x}-rect.left-transform.e)/transform.a-50),y:Math.round((${dropPoint.y}-rect.top-transform.f)/transform.d-68)}
 })()`)
 const jpeg=path.join(profile,'drop.jpg'),webp=path.join(profile,'drop.webp')
 const dropImage=sharp({create:{width:16,height:10,channels:3,background:'#24685f'}})
 await Promise.all([dropImage.clone().jpeg().toFile(jpeg),dropImage.clone().webp().toFile(webp)])
 const drag={...dropPoint,data:{items:[],files:[fixture,jpeg,webp],dragOperationsMask:1}}
 await call('Input.dispatchDragEvent',{type:'dragEnter',...drag})
 await call('Input.dispatchDragEvent',{type:'dragOver',...drag})
 await until(`!!document.querySelector('.is-file-drop-target')`)
 await call('Input.dispatchDragEvent',{type:'drop',...drag})
 await until(`document.querySelectorAll('.canvas-object img').length===3 &&
   [...document.querySelectorAll('.canvas-object img')].every(image=>image.complete&&image.naturalWidth>0)`)
 const dropped=await evaluate(`(async()=>{
   const {appRuntime}=await import('/src/app/bootstrap/runtime.ts'),r=await appRuntime.connectExisting()
   return r.value.canvas.getDocument({projectId:${JSON.stringify(ash.projectId)},documentId:${JSON.stringify(ash.documentId)}})
 })()`)
 assert.ok(dropped.ok)
 assert.equal(await evaluate('location.href'),beforeDropUrl)
 assert.equal(new Set(dropped.value.objects.map(object=>object.id)).size,3)
 assert.deepEqual(dropped.value.objects.map(object=>object.content.material.mediaType),['image/png','image/jpeg','image/webp'])
 assert.deepEqual(dropped.value.objects.map(object=>object.position),[
   expectedDropPosition,{x:expectedDropPosition.x+280,y:expectedDropPosition.y},
   {x:expectedDropPosition.x+560,y:expectedDropPosition.y},
 ])
 console.log('PASS Chrome file chooser and CDP PNG/JPEG/WebP Canvas drop at the zoomed world position')
 const recoveryName=`forge-c2-recovery-${crypto.randomUUID()}`
 const interrupted=await evaluate(`(async()=>{const {createRuntimeController}=await import('/src/app/bootstrap/runtime.ts');let fail=true;const c=createRuntimeController({databaseName:${JSON.stringify(recoveryName)},fault:point=>{if(point==='canvas.material.after-stage'&&fail){fail=false;throw Error('simulated interruption')}}}),r=await c.initializeFresh();if(!r.ok)return r;const a=r.value,p=await a.project.create({actorId:'browser',idempotencyKey:'project',name:'Recovery',context:{description:'test',visualStyle:'dark',constraints:[]},gameSpec:null});if(!p.ok)return p;const d=await a.canvas.create({projectId:p.value.id,actorId:'browser',idempotencyKey:'doc'});if(!d.ok)return d;const blob=new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XWf8AAAAASUVORK5CYII='),x=>x.charCodeAt(0))],{type:'image/png'}),operation=await a.canvas.importMaterial({projectId:p.value.id,documentId:d.value.id,expectedRevision:1,mode:'create',objectId:null,object:{kind:'image',position:{x:0,y:0},size:{width:100,height:100},content:{name:'recovery'},references:[],source:{kind:'manual'}},bytes:blob,fileName:'recovery.png',mediaType:'image/png',mock:false,actorId:'browser',idempotencyKey:'upload'});return {projectId:p.value.id,documentId:d.value.id,operation}})()`)
 assert.equal(interrupted.operation.ok,false,JSON.stringify(interrupted));assert.ok(interrupted.operation.error.recoveryId)
 await evaluate('location.reload()');await until(`!!document.querySelector(${JSON.stringify(canvasFileInputSelector)})`)
 const recovered=await evaluate(`(async()=>{const {createRuntimeController}=await import('/src/app/bootstrap/runtime.ts'),c=createRuntimeController({databaseName:${JSON.stringify(recoveryName)}}),r=await c.connectExisting();if(!r.ok)return r;const a=r.value,scope={kind:'project',projectId:${JSON.stringify(interrupted.projectId)}},request={scope,operationId:${JSON.stringify(interrupted.operation.error.recoveryId)},actorId:'browser',idempotencyKey:'recover'},one=await a.recovery.recover(request),two=await a.recovery.recover(request),doc=await a.canvas.getDocument({projectId:scope.projectId,documentId:${JSON.stringify(interrupted.documentId)}});return {one,two,doc}})()`);assert.equal(recovered.one.ok,true,JSON.stringify(recovered));assert.deepEqual(recovered.one,recovered.two);assert.equal(recovered.doc.value.objects.length,1);console.log('PASS Chrome reload and OperationRecovery resumes interrupted staged import idempotently')
 console.log('PASS Chrome Canvas upload, refresh, shared reference, replacement, deletion, and project isolation')
}finally{ws?.close();browser?.kill();vite?.kill();await sleep(250);await rm(profile,{recursive:true,force:true})}
