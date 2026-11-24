import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { seedBrief } from './g02-b-plan-review-fixture.mjs'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const connectionString=process.env.DATABASE_URL_TEST
if(!connectionString)throw Error('DATABASE_URL_TEST is required for the Plan review browser test.')
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<120;i++){try{if(await fn())return}catch{}await sleep(100)}throw Error(`Timed out: ${label}`)}
const apiPort=await freePort(),vitePort=await freePort(),debugPort=await freePort(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-review-chrome-')),origin=`http://127.0.0.1:${vitePort}`
const pool=createPostgresPool(connectionString)
await migratePostgres(pool)
const config={environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const api=createForgeServer(config,pool)
await new Promise(resolve=>api.listen(apiPort,'127.0.0.1',resolve))
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,FORGE_SERVER_PORT:String(apiPort)}})
let logs='',browser,socket
for(const stream of [vite.stdout,vite.stderr])stream.setEncoding('utf8').on('data',chunk=>{logs+=chunk})
try{
  await wait(async()=>(await fetch(`${origin}/api/v1/health`)).ok,'API and Vite')
  browser=spawn(chrome,['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,`${origin}/?mode=server`],{stdio:'ignore'})
  await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome DevTools')
  const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(item=>item.type==='page'&&item.url.startsWith(origin));assert.ok(tab)
  socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
  const pending=new Map();let commandId=0
  socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(!message.id||!pending.has(message.id))return;const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
  const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
  await call('Page.enable');await call('Runtime.enable');await call('Network.enable')
  await call('Network.setExtraHTTPHeaders',{headers:{'x-forge-test-client-ip':`trace-chrome-${Date.now()}-${Math.random()}`}})
  const check=async(expression,label)=>{await wait(()=>evaluate(expression),label);console.log('Passed · '+label)}
  const click = async label=>evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(label)}).click()`)
  const fill = async (selector,value,index=0)=>evaluate(`(()=>{
    const node=document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set.call(node,${JSON.stringify(value)});
    node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));
  })()`)
  await wait(()=>evaluate(`location.origin===${JSON.stringify(origin)}`),'Chrome 同源页面就绪')
  const registered=await evaluate(`fetch('/api/v1/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    email:${JSON.stringify('review-browser-'+randomUUID()+'@forge.example')},password:'Forge-Review-Fixture-Password-42!',displayName:'Plan Review Browser'
  })}).then(r=>r.json()).then(x=>x.data.user)`)
  const project=await evaluate("fetch('/api/v1/projects').then(r=>r.json()).then(x=>x.data.projects[0])")
  const brief=await seedBrief(pool,project.id,registered.id)
  await call('Page.navigate',{url:`${origin}/?mode=server&view=overview&project=${project.id}`})
  await check("!!document.querySelector('.server-project-management')",'项目管理加载')
  assert.equal(await evaluate("[...document.querySelectorAll('.server-project-management button')].some(b=>b.textContent.trim()==='任务记录')"),false)
  await click('Game Agent')
  await check("!!document.querySelector('#home-tools-tab')",'Game Agent 加载')
  await click('Tools')
  await check("[...document.querySelectorAll('#home-mode-panel button')].some(b=>b.textContent.trim()==='任务记录')",'Game Agent 任务记录入口')
  await click('任务记录')
  await check("!!document.querySelector('textarea[name=intent]')",'正式任务区')
  await fill('textarea[name=intent]','读取制作资料')
  await wait(()=>evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='创建正式任务'&&!b.disabled)"),'创建按钮就绪')
  await click('创建正式任务')
  await check("document.body.innerText.includes('生成模拟计划')",'创建正式任务')
  await click('生成模拟计划')
  await check("document.body.innerText.includes('任务理解与计划')",'查看理解与计划')
  await click('编辑计划')
  await check("document.body.innerText.includes('编辑中')",'进入修订')
  await fill('.task-plan-review section textarea, section.task-plan-review > label textarea','核对两版 Brief')
  for (const index of [0,1]) {
    await fill('section.task-plan-review select','production_brief.get',index)
    await fill('section.task-plan-review fieldset input:not([type=checkbox])',`读取制作版本 ${index+1}`,index*3)
    await fill('section.task-plan-review fieldset textarea[maxlength="4000"]',JSON.stringify({planId:brief,revision:index+1}),index)
  }
  await click('保存修订')
  await check("document.body.innerText.includes('版本 3 · 已保存待验证')",'保存独立 Revision')
  assert.equal(await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='确认并执行版本 3').disabled"),true)
  await click('验证计划')
  await check("document.body.innerText.includes('验证通过待确认')",'验证指定 Revision')
  const taskId=(await pool.query('SELECT id FROM tasks WHERE project_id=$1',[project.id])).rows[0].id
  const validatedAt=async()=> (await pool.query("SELECT payload #>> '{review,validatedAt}' AS at FROM agent_plan_details WHERE project_id=$1 AND task_id=$2 AND plan_revision=3",[project.id,taskId])).rows[0].at
  const historicalValidation=await validatedAt()
  assert.ok(historicalValidation)
  await pool.query('DELETE FROM production_brief_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=1',[project.id,brief])
  const validationPage=await evaluate('performance.timeOrigin')
  await call('Page.reload')
  await wait(async()=>await evaluate('performance.timeOrigin')!==validationPage,'验证状态刷新导航')
  await wait(()=>evaluate("!!document.querySelector('.server-agent-tasks > details summary')"),'刷新后任务记录加载')
  await evaluate("document.querySelector('.server-agent-tasks > details summary').click()")
  await check("document.body.innerText.includes('验证失败')&&document.body.innerText.includes('引用版本不可用')",'删除引用后刷新显示验证失效')
  assert.equal(await evaluate("document.body.innerText.includes('验证通过待确认')"),false)
  assert.equal(await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='确认并执行版本 3').disabled"),true)
  assert.equal(await validatedAt(),historicalValidation)
  await pool.query('INSERT INTO production_brief_revisions(project_id,plan_id,revision,snapshot) VALUES($1,$2,1,$3)',[project.id,brief,
    {brief:{intentText:'Fixture brief revision 1',fields:{},materialIds:[]}}])
  await check("document.body.innerText.includes('验证通过待确认')",'恢复引用后实时复验通过')
  await click('确认并执行版本 3')
  await check("document.body.innerText.includes('版本 3 · 已确认 · 排队中')",'确认指定 Revision')
  const runner=new ServerAgentRunner(pool,new IdentityService(pool,config),{provider:{structuredStreaming:async()=>{throw Error('Unexpected paid call')}}})
  assert.equal(await runner.runOnce(project.id),true)
  await check("document.body.innerText.includes('执行完成')",'执行完成')
  const {rows}=await pool.query("SELECT payload FROM agent_invocations WHERE project_id=$1 AND kind='tool' ORDER BY (payload #>> '{input,stepIndex}')::int",[project.id])
  assert.deepEqual(rows.map(({payload})=>payload.input.parameters),[{planId:brief,revision:1},{planId:brief,revision:2}])
  assert.ok(rows.every(({payload})=>payload.input.planRevision===3))
  await wait(()=>evaluate("[...document.querySelectorAll('.task-plan-review summary')].some(node=>node.textContent==='实际调用')"),'实际调用记录')
  await evaluate("[...document.querySelectorAll('.task-plan-review summary')].find(node=>node.textContent==='实际调用').click()")
  await check(`document.querySelector('section.task-plan-review').innerText.includes(${JSON.stringify(brief)})`,'实际调用可在任务详情查看')
  console.log('Passed · 实际工具调用使用确认参数')
  const loadedAt=await evaluate('performance.timeOrigin')
  await call('Page.reload')
  await wait(async()=>await evaluate('performance.timeOrigin')!==loadedAt,'新页面加载')
  await check("!![...document.querySelectorAll('.server-agent-tasks > details summary')].find(s=>s.textContent.includes('读取制作资料'))",'刷新后任务仍存在')
  await evaluate("[...document.querySelectorAll('.server-agent-tasks > details summary')].find(s=>s.textContent.includes('读取制作资料')).click()")
  await check("document.body.innerText.includes('核对两版 Brief')&&document.body.innerText.includes('执行完成')",'刷新后保留修订和执行状态')
} catch(error) {
  console.error(logs)
  throw error
} finally {
  socket?.close()
  browser?.kill()
  vite.kill()
  await new Promise(resolve=>api.close(resolve))
  await pool.end()
  await rm(profile,{recursive:true,force:true}).catch(()=>{})
}
