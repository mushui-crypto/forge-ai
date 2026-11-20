import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile('.env.postgres') } catch { /* caller may inject an isolated test database */ }
const connectionString=process.env.DATABASE_URL_TEST
if(!connectionString)throw Error('DATABASE_URL_TEST is required for the C2 browser test.')
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<120;i++){try{if(await fn())return}catch{}await sleep(100)}throw Error(`Timed out: ${label}`)}
const pool=createPostgresPool(connectionString);await migratePostgres(pool);await pool.end()
const apiPort=await freePort(),vitePort=await freePort(),debugPort=await freePort(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-p085-c2-chrome-'))
const origin=`http://127.0.0.1:${vitePort}`
const api=spawn(process.execPath,['--experimental-strip-types','server/src/index.ts','--api-only'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',NODE_OPTIONS:'',HOST:'127.0.0.1',PORT:String(apiPort),FORGE_API_PORT:String(apiPort),CORS_ORIGINS:origin,DATABASE_URL:connectionString,AUTH_REGISTRATION_ENABLED:'true'}})
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,FORGE_SERVER_PORT:String(apiPort)}})
let logs='',browser,socket
for(const processRef of [api,vite]){processRef.stdout.setEncoding('utf8').on('data',chunk=>{logs+=chunk});processRef.stderr.setEncoding('utf8').on('data',chunk=>{logs+=chunk})}
try{
 await wait(async()=>(await fetch(`${origin}/api/v1/health`)).ok,'Vite and PostgreSQL API')
 browser=spawn(chrome,['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,`${origin}/#members`],{stdio:'ignore'})
 await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome DevTools')
 const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(item=>item.type==='page'&&item.url.startsWith(origin));assert.ok(tab)
 socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
 const pending=new Map();let commandId=0
 socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(!message.id||!pending.has(message.id))return;const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)})
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
 const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
 await call('Page.enable');await call('Page.navigate',{url:`${origin}/#members`});await sleep(500);await call('Runtime.enable')
 assert.ok((await evaluate('location.href')).startsWith(origin), 'Chrome is on the Vite application origin')
 const outcome=await evaluate(`(async()=>{
   const suffix=Date.now()+'-'+Math.random().toString(36).slice(2),email='c2-ui-'+suffix+'@forge.example',password='Forge-C2-Browser-Password-42!';
   const emailInvite='c2-invite-'+suffix+'@forge.example',register=await fetch('/api/v1/auth/register',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,displayName:'Browser Owner'})}),registration=await register.json();
   const csrf=registration.data.csrfToken,headers={'content-type':'application/json','x-csrf-token':csrf};
   const create=await fetch('/api/v1/projects',{method:'POST',credentials:'include',headers,body:JSON.stringify({name:'C2 Browser Project'})}),project=(await create.json()).data.project;
   const invite=await fetch('/api/v1/projects/'+project.id+'/members/invitations',{method:'POST',credentials:'include',headers,body:JSON.stringify({email:emailInvite,role:'editor'})}),invitation=(await invite.json()).data;
   return {registerStatus:register.status,createStatus:create.status,inviteStatus:invite.status,email,projectId:project.id,invitee:emailInvite,invitationId:invitation.id};
 })()`)
 assert.equal(outcome.registerStatus,201);assert.equal(outcome.createStatus,201);assert.equal(outcome.inviteStatus,201)
 await call('Page.enable');await call('Page.reload');await sleep(700);await call('Runtime.enable')
 const renderedExpression=`(()=>{const text=document.body.innerText,ownerRow=[...document.querySelectorAll('tbody tr')].find(row=>row.innerText.includes(${JSON.stringify(outcome.email)}));return {title:document.querySelector('.membership-heading h1')?.innerText,project:text.includes('C2 Browser Project'),owner:ownerRow?.innerText||'',invite:text.includes(${JSON.stringify(outcome.invitee)}),login:!!document.querySelector('.membership-auth-grid')}})()`
 await wait(async()=>{const view=await evaluate(renderedExpression);return view.project&&view.owner&&view.invite&&!view.login},'membership, invitation, and session restored after refresh')
 const rendered=await evaluate(renderedExpression)
 assert.equal(rendered.title,'Project members');assert.equal(rendered.project,true);assert.match(rendered.owner.toLowerCase(),/owner/);assert.equal(rendered.invite,true);assert.equal(rendered.login,false)
 console.log('PASS Chrome: session persistence, server project Owner display, and pending invitation display.')
}catch(error){console.error('C2 browser server output:',logs.slice(-3000));throw error}finally{socket?.close();browser?.kill('SIGTERM');api.kill('SIGTERM');vite.kill('SIGTERM');await sleep(250);await rm(profile,{recursive:true,force:true});if(logs.includes('Forge-C2-Browser-Password-42!'))throw Error('Browser server logs contain the test password.')}
