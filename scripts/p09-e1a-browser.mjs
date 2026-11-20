import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,readFile,readdir,writeFile,rm} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {textExportFixture,originalText} from './lib/p09-e1a-fixture.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const port=await freePort(),debugPort=await freePort(),origin=`http://127.0.0.1:${port}`,f=await textExportFixture({origin})
const directory=await mkdtemp(path.join(os.tmpdir(),'forge-e1a-browser-')),profile=path.join(directory,'profile'),downloads=path.join(directory,'downloads'),evidence=path.join(directory,'evidence')
await mkdir(downloads);await mkdir(evidence)
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(file=>file&&existsSync(file));assert.ok(chrome,'Real Chrome required')
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{env:{...process.env,FORGE_SERVER_PORT:new URL(f.base).port},stdio:['ignore','pipe','pipe']})
const browser=spawn(chrome,['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','pipe','pipe']})
let socket,call,evaluate,logs='';const checks=[],exceptions=[],downloadsSeen=[],downloadHeaders=[]
for(const child of[vite,browser])for(const stream of[child.stdout,child.stderr])stream.on('data',chunk=>{logs+=chunk})
const pass=name=>{checks.push(name);console.log('PASS',name)}
try{
 await until(async()=>{try{return(await fetch(origin+'/api/v1/health')).ok}catch{return false}},'real Vite/API proxy')
 const tab=await until(async()=>{try{return(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(tab=>tab.type==='page')}catch{return false}},'Chrome CDP')
 socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
 let serial=0;const pending=new Map()
 socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.id){const item=pending.get(message.id);if(item){clearTimeout(item.timer);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)}}
  if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params.exceptionDetails.text)
  if(message.method==='Browser.downloadWillBegin')downloadsSeen.push({suggestedFilename:message.params.suggestedFilename,guid:message.params.guid})
  if(message.method==='Network.responseReceived'&&message.params.response.url.endsWith('/download')){const r=message.params.response;downloadHeaders.push({status:r.status,mimeType:r.mimeType,headers:Object.fromEntries(Object.entries(r.headers).filter(([name])=>/^(content-(type|length|disposition)|x-forge-|cache-control)/i.test(name)))})}
 })
 call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error(`CDP timeout: ${method}`))},20000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}))})
 evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
 const wait=expression=>until(()=>evaluate(expression),expression)
 const click=async(text)=>{
  await wait(`[...document.querySelectorAll('button')].some(e=>e.textContent.trim()===${JSON.stringify(text)}&&!e.disabled)`)
  const point=await evaluate(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)}&&!e.disabled);e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1})
 }
 const enterProject=async()=>{
  const project=(await f.pool.query('SELECT name FROM projects WHERE id=$1',[f.projectId])).rows[0]
  await wait(`[...document.querySelectorAll('.server-creation-item strong')].some(item=>item.textContent===${JSON.stringify(project.name)})`)
  await evaluate(`[...document.querySelectorAll('.server-creation-item')].find(item=>item.querySelector('strong')?.textContent===${JSON.stringify(project.name)}).click()`)
  await wait(`!!document.querySelector('.server-tabbar')`)
 }
 const choose=async(label,value)=>{await evaluate(`(()=>{const e=document.querySelector('select[aria-label=${JSON.stringify(label)}]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}))})()`)}
 const cookies=f.actors.owner.cookie.split('; ').map(pair=>{const i=pair.indexOf('=');return{name:pair.slice(0,i),value:pair.slice(i+1),url:origin}})
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Network.setCookies',{cookies});await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,eventsEnabled:true})
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
 await call('Page.navigate',{url:origin+'/?mode=server'});await enterProject();await click('导出')
 await wait(`document.querySelector('select[aria-label="Text 资产"]')?.options.length>1`)
 await choose('Text 资产',f.promoted.asset.id);await wait(`document.querySelector('select[aria-label="固定版本"]')?.options.length>1`);await choose('固定版本',f.promoted.version.id)
 await wait(`document.querySelector('.server-text-simulation')?.textContent.includes('Simulation')`)
 await evaluate(`document.querySelector('select[aria-label="固定版本"]').focus()`);await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
 assert.equal(await evaluate(`document.activeElement.textContent`),'导出 .txt');pass('B1 select existing Text AssetVersion, Simulation label and keyboard Tab reach Export')
 await click('导出 .txt');await wait(`document.querySelector('.server-text-export-result')?.textContent.includes('可下载')`)
 const records=await f.repos.exports.list(f.projectId);assert.equal(records.length,1);const record=records[0];assert.equal(record.status,'ready');assert.equal(record.sourceSnapshot[0].version.id,f.promoted.version.id)
 pass('B2 actual Server Mode click persists original Export with fixed version and ready file metadata')
 await click('下载 .txt')
 const downloaded=await until(async()=>{const names=await readdir(downloads);return names.find(name=>name.endsWith('.txt'))},'Chrome real downloaded file')
 const bytes=await readFile(path.join(downloads,downloaded));assert.deepEqual(bytes,Buffer.from(originalText,'utf8'));assert.equal(bytes.length,record.file.sizeBytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),record.file.sha256)
 assert.equal(downloaded,record.file.fileName);assert.ok(downloadHeaders.some(r=>r.status===200&&r.headers['x-forge-simulation']==='true'));pass('B3 Chrome writes actual .txt to disk; UTF-8 bytes/size/SHA-256 equal original PG Material')
 const screenshot=async name=>{const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path.join(evidence,name+'.png'),Buffer.from(shot.data,'base64'))}
 await screenshot('text-export-desktop')
 await click('导出 .txt');assert.equal((await f.repos.exports.list(f.projectId)).length,1);pass('B4 repeated UI Export reuses original intent and record')
 await call('Page.reload');await enterProject();await click('导出');await wait(`document.querySelector('.server-text-export-result')?.textContent.includes('可下载')`)
 assert.equal((await f.repos.exports.list(f.projectId)).length,1);pass('B5 full page reload restores ready Export and download action')
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
 await wait(`!!document.querySelector('.server-text-export-result')`)
 assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);await screenshot('text-export-narrow');pass('B6 390px layout keeps selectors/results/download visible without horizontal overflow')
 await f.pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[f.projectId,f.actors.owner.user.id])
 try{await click('下载 .txt');await wait(`!!document.querySelector('.server-text-export [role="alert"]')`);assert.equal((await readdir(downloads)).filter(name=>name.endsWith('.txt')).length,1);assert.ok(downloadHeaders.some(r=>r.status===404));pass('B7 revoked membership download shows error and creates no second file')}finally{await f.pool.query("UPDATE project_memberships SET status='active' WHERE project_id=$1 AND user_id=$2",[f.projectId,f.actors.owner.user.id])}
 assert.deepEqual(exceptions,[])
 assert.equal((await f.repos.assets.listVersions(f.projectId,f.promoted.asset.id)).length,1)
 assert.equal((await f.pool.query('SELECT count(*)::int n FROM reviews')).rows[0].n,0);pass('B8 no browser exceptions, Review creation, or additional AssetVersion')
 const result={status:'passed',checks,exceptions,actualDownload:{fileName:downloaded,sizeBytes:bytes.length,sha256:record.file.sha256,simulation:true,exactMaterialBytes:true},downloadHeaders,downloadsSeen,browserVersion:await call('Browser.getVersion')}
 await writeFile(path.join(evidence,'browser-results.json'),JSON.stringify(result,null,2));console.log('Evidence:',evidence)
}catch(error){await writeFile(path.join(evidence,'browser-failure.json'),JSON.stringify({error:String(error),stack:error.stack,checks,exceptions,downloadHeaders,logs:logs.slice(-4000)},null,2));console.error('Evidence:',evidence);throw error}
finally{
 socket?.close();for(const child of[vite,browser])if(child.exitCode===null)child.kill('SIGTERM')
 await Promise.all([vite,browser].map(child=>until(()=>child.exitCode!==null||child.signalCode!==null,'browser shutdown').catch(()=>child.kill('SIGKILL'))));await f.close();await rm(profile,{recursive:true,force:true})
}
