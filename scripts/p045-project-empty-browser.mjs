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
 vite=spawn(process.execPath,['node_modules/vite/bin/vite.js',...(process.env.FORGE_PROJECT_PREVIEW?['preview']:[]),'--host','127.0.0.1','--port',String(webPort),'--strictPort'],{stdio:'ignore'})
 await waitFor(async()=>(await fetch(`http://127.0.0.1:${webPort}/`)).ok,'Vite')
 const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,`http://127.0.0.1:${webPort}/`]
 if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
 browser=spawn(chrome,args,{stdio:'ignore'})
 const tab=await waitFor(async()=>(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(t=>t.type==='page'),'Chrome')
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
 let next=0;const pending=new Map()
 ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(!message.id||!pending.has(message.id))return;const {resolve,reject}=pending.get(message.id);pending.delete(message.id);message.error?reject(Error(message.error.message)):resolve(message.result)})
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
 const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value}
 const until=expression=>waitFor(()=>evaluate(expression),expression)
 const click=async text=>assert.ok(await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)}&&!x.disabled);if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const label=async text=>assert.ok(await evaluate(`(()=>{const b=document.querySelector('button[aria-label=${JSON.stringify(text)}]');if(!b)return false;b.click();return true})()`),`Missing button: ${text}`)
 const prompt=async text=>evaluate(`(()=>{const e=document.querySelector('.agent-conversation textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 await until(`document.body.innerText.includes('今天，想创造什么？')`);await evaluate(`location.hash='projects'`);await until(`document.body.innerText.includes('初始化新工作区')`);await click('初始化新工作区');await until(`document.body.innerText.includes('暂无项目')`);await click('新建项目');await until(`!!document.querySelector('.modal input')`);assert.equal(await evaluate(`document.querySelector('.modal').contains(document.activeElement)`),true)
 const fill=async(label,value)=>assert.ok(await evaluate(`(()=>{const l=[...document.querySelectorAll('.modal label')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(label)}));const e=l?.querySelector('input,textarea');if(!e)return false;const p=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`))
 await fill('项目名称','First Project');await fill('项目描述','First description');await fill('视觉风格','Neutral');await click('创建项目');await until(`!!document.querySelector('.sidebar')&&document.body.innerText.includes('First Project')`);const id=await evaluate(`localStorage.getItem('forge-ui-current-project-v1')`);assert.ok(id.startsWith('project-'));await call('Page.reload');await until(`!!document.querySelector('.sidebar')&&document.body.innerText.includes('First Project')`);assert.equal(await evaluate(`localStorage.getItem('forge-ui-current-project-v1')`),id);if(process.env.FORGE_PROJECT_PREVIEW){await evaluate(`location.href='/?forge-reset=1#projects'`);await until(`!!document.querySelector('.sidebar')&&document.body.innerText.includes('First Project')`);assert.equal(await evaluate(`document.body.innerText.includes('开发工具：旧 Mock 清理')`),false)}console.log('PASS Projects route initializes, creates and restores first formal project')
}finally{ws?.close();browser?.kill();vite?.kill();await sleep(250);await rm(profile,{recursive:true,force:true})}
