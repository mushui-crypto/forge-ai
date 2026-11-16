import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {until} from './lib/p09-c02-03-fixture.mjs'

const database=process.env.FORGE_W01_FIXTURE_DATABASE
const browserProof=process.env.FORGE_W01_BROWSER==='true'
const password='W01-Fixture-Password-2026!'
const unknownPrompt='模拟派发后超时'

test('W01 ordinary Canvas Text authoring, committed output and safe execution', {skip:!database,timeout:120000},async t=>{
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_w01_fixture_[a-f0-9]{16}$/)
  assert.equal(process.env.NODE_ENV,'test')
  assert.ok(!process.env.TOKENBOX_LLM_API_KEY&&!process.env.TOKENBOX_IMAGE_API_KEY)
  const pool=createPostgresPool(database)
  const corsOrigins=new Set()
  const calls=[]
  let server
  t.after(async()=>{
    if(server)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})
    await pool.end()
  })
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects,null)
  await migratePostgres(pool)
  process.env.FORGE_WORKFLOW_TEXT_ENABLED='true'
  process.env.FORGE_AGENT_RUNTIME_ENABLED='false'
  server=createForgeServer({environment:'test',corsOrigins,maxBodyBytes:262144,apiOnly:false,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60},
  pool,{projectId:null,timeoutMs:400,provider:{async generateText(input){
    calls.push({id:input.invocationId,prompt:input.prompt})
    if(input.prompt===unknownPrompt)await delay(3000,undefined,{signal:input.signal})
    return {text:`合成结果 ${calls.length}\n第二行 Café`,requestId:`fixture-${calls.length}`,usage:{inputTokens:2,outputTokens:4,totalTokens:6}}
  }}})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin=`http://127.0.0.1:${server.address().port}`
  corsOrigins.add(origin)
  async function request(path,{actor,body,key=randomUUID(),status=200}={}){
    const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{origin,'content-type':'application/json',
      ...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrfToken}:{}),'idempotency-key':key},body:body?JSON.stringify(body):undefined})
    const payload=await response.json()
    assert.equal(response.status,status,JSON.stringify(payload.error))
    return {data:payload.data,cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')}
  }
  async function register(displayName){
    const email=`w01-${randomUUID()}@example.test`
    const result=await request('/api/v1/auth/register',{status:201,body:{displayName,email,password}})
    return {...result.data,cookie:result.cookie,email}
  }
  async function project(actor,name){
    const {data}=await request('/api/v1/projects',{actor,body:{name},status:201})
    return '/api/v1/projects/'+data.project.id
  }
  async function member(actor,projectRoot,role){
    const id=projectRoot.split('/').at(-1)
    await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')",
      [randomUUID(),id,actor.user.id,role])
  }

  const owner=await register('W01 Owner')
  const editor=await register('W01 Editor')
  const viewer=await register('W01 Viewer')
  const root=await project(owner,'W01 HTTP Fixture')
  await member(editor,root,'editor')
  await member(viewer,root,'viewer')
  const {data:canvas}=await request(root+'/canvases',{actor:owner,body:{},status:201})
  const canvasPath=root+'/canvases/'+canvas.id
  const authoringPath=canvasPath+'/workflow-authoring/text'
  const runPath=canvasPath+'/workflow-executions'
  const body={prompt:unknownPrompt,expectedCanvasRevision:canvas.revision}
  const key=randomUUID()
  let saved,command,runId
  await t.test('capability, authorization, UTF-8 validation, and atomic idempotent binding',async()=>{
    assert.equal((await request(authoringPath,{actor:owner})).data.maxPromptBytes,512)
    assert.deepEqual((await request(authoringPath,{actor:viewer})).data,{enabled:false})
    await request(authoringPath,{actor:viewer,body,status:404})
    await request(authoringPath,{actor:owner,body:{...body,prompt:'界'.repeat(171)},status:422})
    await request(authoringPath,{actor:owner,body:{...body,expectedCanvasRevision:999},status:409})
    const attempts=await Promise.all([1,2].map(()=>request(authoringPath,{actor:owner,body,key,status:201})))
    saved=attempts[0].data
    assert.deepEqual(attempts[1].data,saved)
    await request(authoringPath,{actor:owner,body:{...body,prompt:'different'},key,status:409})
    assert.equal(saved.canvas.document.revision,canvas.revision+1)
    const definitions=(await request(root+'/workflows/definitions',{actor:owner})).data.definitions
    assert.equal(definitions.length,1)
    const definition=definitions[0]
    assert.equal(definition.id,saved.definitionId)
    assert.deepEqual(definition.nodes.map(node=>node.type),['asset.text@1','ai.text.generate@1'])
    assert.equal(definition.edges[0].to.portId,'prompt')
    const bindings=(await request(canvasPath+'/workflow-bindings',{actor:owner})).data.bindings
    assert.deepEqual(bindings.map(item=>[item.workflowDefinitionId,item.definitionRevision,item.status]),
      [[definition.id,1,'valid'],[definition.id,1,'valid']])
    assert.equal(calls.length,0)
    command={definitionId:definition.id,definitionRevision:1,expectedCanvasRevision:saved.canvas.document.revision,
      scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
  })
  await t.test('revoked editor cannot start after preflight',async()=>{
    await request(runPath+'/preflight',{actor:editor,body:command})
    await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[root.split('/').at(-1),editor.user.id])
    await request(runPath,{actor:editor,body:command,status:404})
    await request(authoringPath,{actor:editor,body,key,status:404})
    assert.equal(calls.length,0)
  })
  await t.test('provider timeout pauses unknown; same intent recovers without another dispatch',async()=>{
    await request(runPath+'/preflight',{actor:owner,body:command})
    const key=randomUUID()
    runId=(await request(runPath,{actor:owner,body:command,key,status:202})).data.executionId
    const detail=await until(async()=>{
      const {data}=await request(root+'/workflows/executions/'+runId,{actor:owner})
      return data.execution.status==='paused'&&data
    },'paused unknown run')
    assert.equal(detail.recoveryState,'outcome_unknown')
    assert.equal((await request(runPath,{actor:owner,body:command,key})).data.executionId,runId)
    assert.equal(calls.length,1)
    await delay(800)
    assert.equal(calls.length,1)
    const generator=detail.nodes.find(node=>node.nodeId==='generate')
    const {data:outputs}=await request(root+'/workflows/executions/'+runId+'/outputs',{actor:owner})
    assert.ok(!outputs.items.some(row=>row.nodeRunId===generator.id&&row.slots.length))
    assert.equal((await pool.query('SELECT state FROM workflow_node_attempts WHERE node_run_id=$1',[generator.id])).rows[0].state,'outcome_unknown')
  })

  if(browserProof)await t.test('Chrome desktop and 390px through the ordinary Canvas',async()=>{
    assert.ok(existsSync('dist/index.html'),'Build the app before browser acceptance')
    const desktop='W01 Desktop Fixture',narrow='W01 Narrow Fixture'
    const desktopRoot=await project(owner,desktop),narrowRoot=await project(owner,narrow)
    await member(viewer,desktopRoot,'viewer')
    const browser=await openChrome()
    try{
      const {call,evaluate,wait,click,type,requests,errors}=browser
      await call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
        const original=window.fetch
        window.fetch=async (url,init)=>{
          const response=await original(url,init)
          if(window.dropStartResponse&&init?.method==='POST'&&String(url).endsWith('/workflow-executions')){
            window.dropStartResponse=false
            throw new TypeError('Fixture drops successful start response')
          }
          if(window.dropTextRead&&init?.method==='GET'&&String(url).endsWith('/content')){
            window.dropTextRead=false
            throw new TypeError('Fixture drops committed output read')
          }
          return response
        }
      })()`})
      await call('Network.setCookies',{cookies:owner.cookie.split('; ').map(pair=>{
        const end=pair.indexOf('=')
        return {name:pair.slice(0,end),value:pair.slice(end+1),url:origin}
      })})
      const navigate=async name=>{
        await call('Page.navigate',{url:origin+'/?mode=server'})
        await click(name,'button.workspace-project-tile',true)
        await wait('document.querySelector(".canvas-topbar")?.getClientRects().length','Canvas view')
        if(!await evaluate('Boolean(document.querySelector(".canvas-inspector-tabs")?.getClientRects().length)')){
          const toggle='button[title="展开属性"]'
          await click('',toggle,true)
        }
        await click('Workflow','.canvas-inspector-tabs button')
      }
      const authoring='summary'
      const authorForm='details:has(> summary:first-child) textarea'
      async function create(prompt){
        await click('新建文本 Workflow',authoring)
        await type(authorForm,prompt)
        await click('创建并绑定')
        await wait('document.querySelector("details.canvas-execution[open] .execution-fields")?.getClientRects().length','execution opened')
      }
      const statusMessage=text=>`document.querySelector('.execution-current')?.textContent.includes(${JSON.stringify(text)})`
      async function output(number){
        const expected=`合成结果 ${number}\n第二行 Café`
        await wait(`document.querySelector('.execution-text-output')?.textContent===${JSON.stringify(expected)}`,'committed text')
        return (await evaluate('document.querySelector(".execution-run-id").textContent')).slice(4)
      }
      const openExecution=()=>click('Workflow 执行','summary',true)
      await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
      await navigate(desktop)
      await create('桌面浏览器提示词')
      assert.equal(calls.length,1,'Creating the graph does not dispatch')
      await click('检查执行条件')
      await wait('[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="确认启动"&&!b.disabled)','ready to run')
      await evaluate(`(() => {
        window.dropStartResponse=true
        const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='确认启动')
        button.click()
        button.click()
      })()`)
      await wait('document.body.textContent.includes("启动结果尚未确认")','lost start acknowledgment')
      await until(()=>calls.length===2,'one provider attempt')
      const starts=()=>requests.filter(r=>r.path.endsWith('/workflow-executions'))
      assert.equal(starts().length,1)
      await navigate(desktop)
      await openExecution()
      await wait('document.body.textContent.includes("启动结果尚未确认")','original intent restored')
      assert.equal(starts().length,1)
      await click('恢复启动命令')
      const first=await output(2)
      assert.ok(starts()[0].key)
      assert.equal(starts()[0].key,starts()[1].key)
      assert.equal(calls.length,2)
      const apiOutputRoot=desktopRoot+'/workflows/executions/'+first+'/outputs'
      const rows=(await request(apiOutputRoot,{actor:owner})).data.items
      const detail=(await request(desktopRoot+'/workflows/executions/'+first,{actor:owner})).data
      const generate=detail.nodes.find(node=>node.nodeId==='generate')
      const slot=rows.find(row=>row.nodeRunId===generate.id).slots.find(item=>item.dataType==='text@1')
      assert.ok(slot.simulation)
      const content=apiOutputRoot+'/'+slot.outputId+'/content'
      assert.equal((await request(content,{actor:owner})).data.value,'合成结果 2\n第二行 Café')
      await request(content,{actor:viewer,status:404})

      await click('检查执行条件')
      await evaluate('window.dropTextRead=true')
      await click('确认启动')
      await wait(`document.querySelector('[aria-label="文本结果"] [role="alert"]')?.textContent.includes('读取文本结果失败')`,'failed committed output read')
      assert.equal(calls.length,3)
      await click('重新读取文本结果')
      const second=await output(3)
      assert.equal(starts().length,3,'Reading the output again is GET only')
      assert.notEqual(first,second)
      await wait('document.querySelectorAll(".execution-history button").length===2','two historical runs')
      await browser.clickSelector('.execution-history li:last-child button')
      assert.equal(await output(2),first)
      await navigate(desktop)
      await openExecution()
      assert.equal(await output(2),first)
      await browser.capture('desktop-history')
      console.log('W01 desktop: create/bind, duplicate click, dropped ACK, recovered intent, two outputs, history and reload')

      await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
      await navigate(narrow)
      await create('窄屏浏览器提示词')
      await click('检查执行条件')
      await wait('[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="确认启动"&&!b.disabled)','narrow ready to run')
      await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='确认启动').focus()`)
      assert.equal(await evaluate('document.activeElement?.textContent.trim()'),'确认启动')
      await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'})
      await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
      const mobile=await output(4)
      await navigate(narrow)
      await openExecution()
      assert.equal(await output(4),mobile)
      assert.ok(await evaluate('document.documentElement.scrollWidth<=390'))
      assert.ok(await evaluate('document.querySelector(".execution-text-output").getBoundingClientRect().right<=390'))
      assert.ok(await evaluate(statusMessage('succeeded')))
      await browser.capture('390px-result')
      assert.equal(calls.length,4)
      assert.deepEqual(errors,[])
      assert.equal((await request(narrowRoot+'/assets',{actor:owner})).data.assets.length,0)
      console.log('W01 390px: create/bind, one dispatch, official text, reload and no horizontal page overflow')
    }catch(error){
      console.error('Chrome failure:',error.message,await browser.evaluate('document.querySelector(".canvas-execution-section")?.innerText'))
      throw error
    }finally{await browser.close()}
  })
})

async function openChrome(){
  const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(file=>file&&existsSync(file))
  assert.ok(chrome,'Chrome executable required')
  const profile=await mkdtemp(join(tmpdir(),'forge-w01-chrome-'))
  const child=spawn(chrome,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']})
  let socket
  async function close(){
    socket?.close()
    if(child.exitCode===null&&child.signalCode===null){
      const closed=once(child,'exit')
      child.kill()
      await closed
    }
    await rm(profile,{recursive:true,force:true})
  }
  try{
    let port
    child.stderr.on('data',chunk=>{port??=String(chunk).match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]})
    await until(()=>port,'Chrome port')
    const [target]=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    socket=new WebSocket(target.webSocketDebuggerUrl)
    await once(socket,'open')
    const pending=new Map(),requests=[],errors=[]
    let sequence=0
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data),reply=pending.get(message.id)
      if(reply){
        pending.delete(message.id)
        if(message.error)reply.reject(Error(message.error.message))
        else reply.resolve(message.result)
      }
      if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.text)
      const r=message.params?.request
      if(message.method==='Network.requestWillBeSent'&&r.method==='POST')
        requests.push({path:new URL(r.url).pathname,key:r.headers['Idempotency-Key']??r.headers['idempotency-key']})
    })
    function call(method,params={}){
      const id=++sequence
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(Error(`CDP timeout: ${method}`))},10000)
        pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}})
        socket.send(JSON.stringify({id,method,params}))
      })
    }
    const evaluate=async expression=>{
      const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
      return result.result.value
    }
    const wait=(expression,label)=>until(()=>evaluate(expression),label)
    const point=async expression=>await wait(`(() => {
      const element=${expression};
      if(!element||element.disabled||!element.getClientRects().length)return null
      element.scrollIntoView({block:'center',inline:'nearest'})
      const r=element.getBoundingClientRect()
      return {x:r.x+r.width/2,y:r.y+r.height/2}
    })()`,'visible enabled control: '+expression)
    async function press(expression){
      const coordinates=await point(expression)
      await call('Input.dispatchMouseEvent',{type:'mousePressed',...coordinates,button:'left',clickCount:1})
      await call('Input.dispatchMouseEvent',{type:'mouseReleased',...coordinates,button:'left',clickCount:1})
    }
    const click=(text,selector='button',partial=false)=>press(
      `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&
        ${partial?'e.textContent.trim().includes('+JSON.stringify(text)+')':'e.textContent.trim()==='+JSON.stringify(text)})`)
    const clickSelector=selector=>press(`document.querySelector(${JSON.stringify(selector)})`)
    const type=async(selector,text)=>{
      await clickSelector(selector)
      await call('Input.insertText',{text})
    }
    const capture=async name=>{
      const folder=process.env.FORGE_W01_EVIDENCE_DIR
      if(!folder)return
      await evaluate('document.querySelector(".execution-text-output").scrollIntoView({block:"center"})')
      const {data}=await call('Page.captureScreenshot',{format:'png'})
      await writeFile(join(folder,name+'.png'),Buffer.from(data,'base64'))
    }
    for(const domain of ['Page','Runtime','Network'])await call(domain+'.enable')
    return {call,evaluate,wait,click,clickSelector,type,capture,requests,errors,close}
  }catch(error){
    await close()
    throw error
  }
}
