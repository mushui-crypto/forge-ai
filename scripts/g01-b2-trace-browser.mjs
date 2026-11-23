import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { seedTrace } from './g01-b2-trace-fixture.mjs'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const connectionString=process.env.DATABASE_URL_TEST
if(!connectionString)throw Error('DATABASE_URL_TEST is required for the Trace browser test.')
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN.')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<120;i++){try{if(await fn())return}catch{}await sleep(100)}throw Error(`Timed out: ${label}`)}
const apiPort=await freePort(),vitePort=await freePort(),debugPort=await freePort(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-trace-chrome-')),origin=`http://127.0.0.1:${vitePort}`
const pool=createPostgresPool(connectionString)
await migratePostgres(pool)
process.env.FORGE_AGENT_TRACE_ENABLED='true'
const api=createForgeServer({environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true},pool)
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
  const navigate=async query=>call('Page.navigate',{url:origin+'/'+query})
  const content=(selector,fragment)=>`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(fragment)})`
  const registered=await evaluate(`fetch('/api/v1/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:${JSON.stringify('trace-browser-'+randomUUID()+'@forge.example')},password:'Forge-Trace-Fixture-Password-42!',displayName:'Trace Browser'})}).then(r=>r.json()).then(x=>x.data.user)`)
  const project=await evaluate("fetch('/api/v1/projects').then(r=>r.json()).then(x=>x.data.projects[0])")
  const fixture=await seedTrace(pool,project,registered)
  const prefix=`?mode=server&project=${project.id}`
  const detail=async kind=>navigate(prefix+'&view=trace&'+(fixture[kind].run?'traceRun='+fixture[kind].run:'traceTask='+fixture[kind].task))
  await navigate(prefix+'&view=overview')
  await check("[...document.querySelectorAll('a')].some(a=>a.textContent==='执行追踪')",'项目入口')
  await evaluate("[...document.querySelectorAll('a')].find(a=>a.textContent==='执行追踪').click()")
  await check(content('.trace-list','正式任务规划'),'执行列表和无 Run 规划')
  const response=await evaluate(`fetch('/api/v1/projects/${project.id}/agent-traces/runs/${fixture.replyFailed.run}').then(r=>r.text())`)
  assert.ok(!/SENSITIVE_FIXTURE|Authorization|signature=|private\.example/.test(response))
  console.log('Passed · 浏览器 Trace 网络响应脱敏')
  await detail('direct')
  await check(content('.agent-trace','回复已提交'),'Director 直接回复')
  assert.equal(await evaluate("document.querySelector('.agent-trace').innerText.includes('工具调用 ·')"),false)
  await detail('plan')
  await check(content('.agent-trace','暂无 Run'),'待确认 Plan 深链')
  await detail('formal')
  await check(content('.agent-trace','已确认 Plan revision'),'正式 Task 确认和多步骤')
  await detail('pending')
  await check(content('.agent-trace','模型决策'),'pending 详情')
  await evaluate("[...document.querySelectorAll('.trace-node')].find(node=>node.innerText.includes('director.plan')).open=true")
  await check(content('.agent-trace','派发证据不足'),'pending 派发语义')
  await detail('unknown')
  await check(content('.agent-trace','上游结果未知'),'未知状态与暂停')
  assert.ok(await evaluate(content('.agent-trace','已暂停')))
  await detail('history')
  await check(content('.agent-trace','用量未记录'),'历史缺用量')
  await evaluate("document.querySelector('[id=trace-node-"+fixture.history.tool+"]').open=true")
  await check(content('.agent-trace','关联未确认'),'历史缺 stepIndex')
  await detail('multiple')
  await check(content('.agent-trace','canvas_object.generate_image'),'多图工具')
  await evaluate("document.querySelector('[id=trace-node-"+fixture.multiple.tool+"]').open=true")
  await check(content('.agent-trace','image.generate'),'图像调用归属于工具')
  await evaluate("document.querySelector('[id=trace-node-result-"+fixture.multiple.tool+"]').open=true")
  await check(content('.agent-trace','图像候选 3'),'保留局部失败中的候选位置')
  await detail('control')
  await check(content('.agent-trace','requeued'),'控制与恢复事件')
  await detail('toolFailed')
  await check(content('.agent-trace','定位失败或未知节点'),'失败定位')
  await evaluate("[...document.querySelectorAll('.agent-trace button')].find(b=>b.textContent==='定位失败或未知节点').click()")
  assert.equal(await evaluate('document.activeElement.tagName'),'SUMMARY')
  await check(content('.agent-trace','invalid_response'),'定位展开错误码及焦点')
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab'})
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab'})
  assert.match(await evaluate('document.activeElement.textContent'),/复制 Node ID/)
  console.log('Passed · Tab 键进入节点操作')
  const before=await pool.query('SELECT payload FROM agent_invocations WHERE id=$1',[fixture.toolFailed.tool])
  await evaluate("(()=>{const select=document.querySelector('.trace-node[open] select');select.value='理解错误';select.dispatchEvent(new Event('change',{bubbles:true}))})()")
  await check(content('.agent-trace','失败 · 理解错误'),'节点临时标记')
  await call('Page.reload')
  await check(content('.agent-trace','刷新后不保留'),'刷新提示')
  assert.equal(Boolean(await evaluate(content('.agent-trace','失败 · 理解错误'))),false)
  assert.deepEqual((await pool.query('SELECT payload FROM agent_invocations WHERE id=$1',[fixture.toolFailed.tool])).rows,before.rows)
  await detail('success')
  await check(content('.agent-trace','canvas_object.create_text'),'Director 成功执行工具')
  await evaluate(`document.getElementById('trace-node-${fixture.success.tool}').open=true;document.getElementById('trace-node-result-${fixture.success.tool}').open=true`)
  await check(content('.agent-trace','画布产物'),'Director 成功产物')
  await detail('replyFailed')
  await check(content('.agent-trace','最终回复 · director.reply'),'回复失败')
  await evaluate(`document.getElementById('trace-node-${fixture.replyFailed.tool}').open=true;document.getElementById('trace-node-result-${fixture.replyFailed.tool}').open=true`)
  await check(content('.agent-trace','画布产物'),'回复失败保留画布产物')
  const canvasPath=`/api/v1/projects/${project.id}/canvases/${fixture.replyFailed.canvas}`
  let canvasLoaded=false
  const canvasResponse=event=>{
    const message=JSON.parse(event.data)
    if(message.method==='Network.responseReceived'&&message.params.response.url===origin+canvasPath&&message.params.response.status===200)canvasLoaded=true
  }
  socket.addEventListener('message',canvasResponse)
  await evaluate("[...document.querySelectorAll('.agent-trace a')].find(a=>a.textContent==='画布产物').click()")
  await check("location.search.includes('view=canvas')",'进入画布路由')
  await wait(()=>canvasLoaded,'画布页面读取受保护的文档')
  socket.removeEventListener('message',canvasResponse)
  assert.ok(await evaluate(`fetch(${JSON.stringify(canvasPath)}).then(r=>r.json()).then(x=>x.data.objects.some(o=>o.id===${JSON.stringify(fixture.replyFailed.object)}))`))
  console.log('Passed · 画布页面取得权限内已提交对象')
  await pool.query('DELETE FROM canvas_objects WHERE project_id=$1 AND id=$2',[project.id,fixture.replyFailed.object])
  await detail('replyFailed')
  await check(content('.agent-trace','最终回复 · director.reply'),'重新加载回复失败详情')
  await evaluate(`document.getElementById('trace-node-${fixture.replyFailed.tool}').open=true;document.getElementById('trace-node-result-${fixture.replyFailed.tool}').open=true`)
  await check(content('.agent-trace','缺失或不可访问'),'删除产物状态')
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
  await detail('formal')
  await check("!!document.querySelector('.agent-trace')&&document.querySelector('.agent-trace').scrollWidth<=document.querySelector('.agent-trace').clientWidth",'390 px 窄屏追踪区域无溢出')
  for(let index=0;index<20;index++)await pool.query('INSERT INTO tasks VALUES ($1,$2,0,$3,$3,$4,$4)',[randomUUID(),project.id,'2026-11-22T01:00:00.222222Z',{}])
  await navigate(prefix+'&view=trace')
  await check(content('.trace-list','Director 回合'),'列表返回')
  await call('Fetch.enable',{patterns:[{urlPattern:'*/agent-traces*'}]})
  const paused=new Promise(resolve=>{
    const receive=event=>{
      const message=JSON.parse(event.data)
      if(message.method==='Fetch.requestPaused'){socket.removeEventListener('message',receive);resolve(message.params.requestId)}
    }
    socket.addEventListener('message',receive)
  })
  await evaluate("document.querySelector('.trace-filters button').click()")
  await check(content('.agent-trace','正在加载执行追踪'),'加载状态')
  await call('Fetch.fulfillRequest',{requestId:await paused,responseCode:503,
    responseHeaders:[{name:'Content-Type',value:'application/json'}],
    body:Buffer.from(JSON.stringify({data:null,error:{code:'SERVICE_UNAVAILABLE',message:'Fixture failure',retryable:true},meta:{requestId:'fixture'}})).toString('base64')})
  await call('Fetch.disable')
  await check(content('.agent-trace','读取执行追踪失败'),'错误状态')
  await evaluate("[...document.querySelectorAll('.agent-trace button')].find(b=>b.textContent==='重试').click()")
  await check(content('.trace-list','Director 回合'),'错误重试恢复')
  await evaluate("[...document.querySelectorAll('.trace-pages button')].find(b=>b.textContent==='下一页').click()")
  await check(content('.trace-pages','第 2 页'),'浏览器游标分页')
  await evaluate("[...document.querySelectorAll('.trace-pages button')].find(b=>b.textContent==='上一页').click()")
  await check(content('.trace-pages','第 1 页'),'分页返回')
  await evaluate("document.querySelector('.trace-filters input[name=id]').value='missing-fixture';document.querySelector('.trace-filters button').click()")
  await check(content('.agent-trace','没有符合条件的执行记录'),'筛选空态')
  await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[project.id,registered.id])
  await detail('formal')
  await check(content('.agent-trace','执行追踪不可访问'),'权限撤销后的深链')
  await navigate(prefix+'&view=overview')
  await check(content('.server-game-overview','项目信息'),'权限撤销后的项目页')
  assert.equal(await evaluate("[...document.querySelectorAll('a')].some(a=>a.textContent==='执行追踪')"),false)
  console.log('Passed · 受限入口隐藏')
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
