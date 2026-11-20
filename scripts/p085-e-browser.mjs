import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

try{process.loadEnvFile('.env.postgres')}catch{/* test database may be injected */}
const connectionString=process.env.DATABASE_URL_TEST
if(!connectionString)throw Error('DATABASE_URL_TEST is required for the C4/E browser integration test.')
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const waitFor=async(fn,label)=>{for(let i=0;i<160;i++){try{if(await fn())return}catch{}await sleep(125)}throw Error(`Timed out: ${label}`)}
const apiPort=await freePort(),vitePort=await freePort(),debugPort=await freePort(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-p085-e-chrome-')),fixtureDir=await mkdtemp(path.join(os.tmpdir(),'forge-p085-e-upload-')),origin=`http://127.0.0.1:${vitePort}`
process.env.FORGE_S3_ENDPOINT='http://127.0.0.1:9000';process.env.FORGE_S3_REGION='us-east-1';process.env.FORGE_S3_BUCKET='forge-p085e-integrations';process.env.FORGE_S3_ACCESS_KEY_ID='forge-local-s3';process.env.FORGE_S3_SECRET_ACCESS_KEY='forge-local-only-secret';process.env.FORGE_S3_FORCE_PATH_STYLE='true'
const storageEnv={FORGE_S3_ENDPOINT:process.env.FORGE_S3_ENDPOINT,FORGE_S3_REGION:process.env.FORGE_S3_REGION,FORGE_S3_BUCKET:process.env.FORGE_S3_BUCKET,FORGE_S3_ACCESS_KEY_ID:process.env.FORGE_S3_ACCESS_KEY_ID,FORGE_S3_SECRET_ACCESS_KEY:process.env.FORGE_S3_SECRET_ACCESS_KEY,FORGE_S3_FORCE_PATH_STYLE:'true',FORGE_STORAGE_MAX_FILE_BYTES:String(50*1024*1024)}
const api=spawn(process.execPath,['--experimental-strip-types','server/src/index.ts','--api-only'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,...storageEnv,NODE_ENV:'test',NODE_OPTIONS:'',HOST:'127.0.0.1',PORT:String(apiPort),FORGE_API_PORT:String(apiPort),CORS_ORIGINS:origin,DATABASE_URL:connectionString,AUTH_REGISTRATION_ENABLED:'true'}})
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,FORGE_SERVER_PORT:String(apiPort)}})
let logs='',browser,socket,errors=[],networkFailures=[]
for(const child of [api,vite])for(const stream of [child.stdout,child.stderr])stream.setEncoding('utf8').on('data',chunk=>{logs+=chunk})
try{
  await waitFor(async()=>(await fetch(`${origin}/api/v1/health`)).ok,'API and Vite')
  browser=spawn(chrome,['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,`${origin}/?mode=server`],{stdio:'ignore'})
  await waitFor(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome DevTools')
  const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(item=>item.type==='page'&&item.url.startsWith(origin));assert.ok(tab)
  socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
  const pending=new Map();let commandId=0
  socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.text);if(message.method==='Network.loadingFailed')networkFailures.push(message.params);if(!message.id||!pending.has(message.id))return;const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
  const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
  const waitPage=(expression,label)=>waitFor(async()=>Boolean(await evaluate(`Boolean(${expression})`)),label)
  const clickText=async(text,selector='button')=>{const result=await evaluate(`(()=>{const node=[...document.querySelectorAll(${JSON.stringify(selector)})].find(item=>item.textContent.trim()===${JSON.stringify(text)});if(!node)return false;node.click();return true})()`);assert.ok(result,`button not found: ${text}`)}
  const fill=async(selector,value)=>{const result=await evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});if(!input)return false;const setter=Object.getOwnPropertyDescriptor(input.constructor.prototype,'value').set;setter.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);assert.ok(result,`input not found: ${selector}`)}
  await call('Page.enable');await call('Runtime.enable');await call('DOM.enable');await call('Network.enable')
  const email=`p085e-browser-${randomUUID()}@forge.example`,password='Forge-E-Browser-Password-42!'
  await waitPage(`document.querySelector('input[type="email"]')`,'server login screen')
  await clickText('创建新账号')
  await fill('input[type="email"]',email);await fill('input[autocomplete="name"]','Storage Browser QA');await fill('input[type="password"]',password)
  await clickText('注册')
  await waitPage(`document.querySelector('.server-create-project')`,'create cloud project')
  await fill('[aria-label="项目名称"]','Object Storage Browser QA')
  await clickText('创建')
  await waitPage(`document.querySelector('.server-role')?.textContent==='Owner'`,'cloud project owner session')
  await clickText('资产','[role="tab"]')
  await waitPage(`document.querySelector('.server-storage')`,'project storage area')
  const fixture=path.join(fixtureDir,'browser-pixel.png')
  await writeFile(fixture,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64'))
  const documentRoot=(await call('DOM.getDocument',{depth:-1})).root,fileNode=await call('DOM.querySelector',{nodeId:documentRoot.nodeId,selector:'input[type="file"]'});assert.ok(fileNode.nodeId)
  await call('DOM.setFileInputFiles',{files:[fixture],nodeId:fileNode.nodeId})
  await waitPage(`document.querySelector('.server-upload-row button')&&!document.querySelector('.server-upload-row button').disabled`,'selected file')
  await clickText('上传')
  await waitPage(`document.querySelector('.server-material-row strong')?.textContent==='browser-pixel.png'`,'uploaded file in PostgreSQL-backed list')
  const previewButton=await evaluate(`(()=>{const button=[...document.querySelectorAll('.server-material-actions button')].find(item=>item.getAttribute('aria-label')==='预览 browser-pixel.png');if(!button)return false;button.click();return true})()`);assert.ok(previewButton)
  await waitPage(`document.querySelector('.server-material-preview img')?.naturalWidth===1`,'authorized signed image preview')
  const screenshot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true}),reportDir=path.resolve('docs/audits/phase-08.5-E')
  await mkdir(reportDir,{recursive:true});await writeFile(path.join(reportDir,'browser-storage-workspace.png'),Buffer.from(screenshot.data,'base64'))
  const interruptedFixture=path.join(fixtureDir,'browser-retry.txt');await writeFile(interruptedFixture,'Upload interrupted recovery check.')
  await call('Network.setBlockedURLs',{urls:['http://127.0.0.1:9000/*']})
  const picker=(await call('DOM.getDocument',{depth:-1})).root,retryInput=await call('DOM.querySelector',{nodeId:picker.nodeId,selector:'input[type="file"]'});await call('DOM.setFileInputFiles',{files:[interruptedFixture],nodeId:retryInput.nodeId})
  await waitPage(`document.querySelector('.server-upload-row button')&&!document.querySelector('.server-upload-row button').disabled`,'interrupted upload fixture')
  await clickText('上传');await waitPage(`document.querySelector('[role="alert"]')?.textContent.includes('网络')`,'object storage interruption surfaced')
  await call('Page.reload',{ignoreCache:true});await waitPage(`document.querySelector('.server-role')?.textContent==='Owner'`,'refresh-restored server session and project');await waitPage(`[...document.querySelectorAll('[role="tab"]')].some(button=>button.textContent.trim()==='资产')`,'asset tab after refresh');await clickText('资产','[role="tab"]');await waitPage(`document.querySelector('.server-material-row strong')?.textContent==='browser-pixel.png'`,'refresh-restored file list')
  await waitPage(`document.querySelector('.server-pending-uploads')?.textContent.includes('browser-retry.txt')`,'refresh-restored interrupted upload session')
  await call('Network.setBlockedURLs',{urls:[]})
  const refreshedPicker=(await call('DOM.getDocument',{depth:-1})).root,refreshedInput=await call('DOM.querySelector',{nodeId:refreshedPicker.nodeId,selector:'input[type="file"]'});await call('DOM.setFileInputFiles',{files:[interruptedFixture],nodeId:refreshedInput.nodeId})
  await waitPage(`document.querySelector('.server-upload-row button')?.textContent.includes('继续上传')&&!document.querySelector('.server-upload-row button').disabled`,'reselect file for upload retry')
  await clickText('继续上传');await waitPage(`([...document.querySelectorAll('.server-material-row strong')].some(node=>node.textContent==='browser-retry.txt'))`,'resumed upload completed after refresh')
  await call('Page.navigate',{url:`${origin}/?mode=local`});await waitPage(`!document.querySelector('.server-shell')`,'Local Mode switch')
  await call('Page.navigate',{url:`${origin}/?mode=server`});await waitPage(`document.querySelector('.server-role')?.textContent==='Owner'`,'return to isolated Server Mode');await waitPage(`[...document.querySelectorAll('[role="tab"]')].some(button=>button.textContent.trim()==='资产')`,'asset tab after mode switch');await clickText('资产','[role="tab"]');await waitPage(`document.querySelectorAll('.server-material-row').length>=2`,'server materials remain isolated after mode switch')
  await sleep(250);assert.deepEqual(errors,[],'Chrome reported no uncaught application exceptions');assert.ok(networkFailures.length===1&&networkFailures[0].blockedReason==='inspector','only the deliberately blocked upload PUT should fail')
  console.log('PASS independent Chrome + real API/PostgreSQL/RustFS: register/login, cloud Project, direct upload, preview, interrupted upload refresh/retry, and Local/Server isolation')
}catch(error){console.error(logs.slice(-10000));console.error('BROWSER_ERRORS',JSON.stringify({errors,networkFailures}));throw error}
finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(150);await Promise.all([rm(profile,{recursive:true,force:true}),rm(fixtureDir,{recursive:true,force:true})])}
