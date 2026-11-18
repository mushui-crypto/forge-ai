import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import sharp from 'sharp'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {until} from './lib/p09-c02-03-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

const database=process.env.FORGE_W02_FIXTURE_DATABASE
const prefix='/api/v1/canvas-drafts'
const browserProof=process.env.FORGE_W02_BROWSER==='true'
const evidence=process.env.FORGE_W02_EVIDENCE_DIR
const password='W02-Fixture-Password-2026!'

test('W02 private Canvas drafts on the normal Server', {skip:!database,timeout:120000},async t=>{
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_w02_fixture_[a-f0-9]{16}$/)
  assert.equal(process.env.NODE_ENV,'test')
  assert.ok(!process.env.TOKENBOX_LLM_API_KEY&&!process.env.TOKENBOX_IMAGE_API_KEY)
  if(process.env.FORGE_S3_ENDPOINT)assert.equal(new URL(process.env.FORGE_S3_ENDPOINT).hostname,'127.0.0.1')
  const pool=createPostgresPool(database),calls=[]
  const origins=new Set()
  let server
  t.after(async()=>{
    if(server)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})
    await pool.end()
  })
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS p")).rows[0].p,null)
  await migratePostgres(pool)
  process.env.FORGE_WORKFLOW_TEXT_ENABLED='true'
  process.env.FORGE_AGENT_RUNTIME_ENABLED='false'
  server=createForgeServer({environment:'test',corsOrigins:origins,maxBodyBytes:262144,apiOnly:false,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60},
  pool,{projectId:null,provider:{async generateText(input){
    calls.push(input.prompt)
    return {text:'草稿正式结果\n合成 UTF-8 Café',requestId:'w02-fixture',usage:{inputTokens:1,outputTokens:5,totalTokens:6}}
  }}})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin=`http://127.0.0.1:${server.address().port}`
  origins.add(origin)
  async function request(path,{actor,body,method=body?'POST':'GET',key=randomUUID(),status=200}={}){
    const response=await fetch(origin+path,{method,headers:{origin,'content-type':'application/json',
      ...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrfToken}:{}),'idempotency-key':key},body:body?JSON.stringify(body):undefined})
    const value=await response.json()
    assert.equal(response.status,status,JSON.stringify(value.error))
    return {data:value.data,cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')}
  }
  async function account(){
    const email=`w02-${randomUUID()}@example.test`
    const result=await request('/api/v1/auth/register',{status:201,body:{displayName:'W02 Fixture',email,password}})
    return {...result.data,cookie:result.cookie,email}
  }
  const projectPath=id=>`/api/v1/projects/${id}`
  const canvasPath=id=>`${projectPath(id)}/canvases/${id}`
  const count=async id=>(await pool.query('SELECT count(*)::int n FROM projects WHERE id=$1',[id])).rows[0].n
  const newText=()=>({id:randomUUID(),kind:'text',position:{x:80,y:80},size:{width:130,height:60},content:{text:'首个文本'},references:[]})
  const owner=await account(),other=await account()
  const id=randomUUID(),path=prefix+'/'+id,key=randomUUID()
  await t.test('empty probe, atomic creation/replay, and account isolation',async()=>{
    await request(prefix,{status:401})
    await request(path+'/capabilities',{actor:owner})
    assert.equal(await count(id),0)
    await request(path,{actor:owner,body:{expectedRevision:0,objects:[]},status:422})
    assert.equal(await count(id),0)
    const edit={expectedRevision:0,objects:[newText()]}
    const [initial,replay]=await Promise.all([1,2].map(()=>request(path,{actor:owner,body:edit,key,status:201})))
    assert.deepEqual(initial.data,replay.data)
    assert.equal(initial.data.canvas.objects[0].content.text,'首个文本')
    assert.equal(initial.data.canvas.document.revision,2)
    assert.equal(await count(id),1)
    assert.equal((await request(prefix,{actor:owner})).data.drafts.length,1)
    assert.deepEqual((await request('/api/v1/projects',{actor:owner})).data.projects,[])
    assert.deepEqual((await request(prefix,{actor:other})).data.drafts,[])
    await request(path,{actor:other,status:404})
    await request(path,{actor:other,body:edit,key,status:404})
    await request(canvasPath(id),{actor:other,status:404})
    await request(projectPath(id)+'/members/invitations',{actor:owner,body:{email:other.email,role:'viewer'},status:404})
    const {document,objects}=initial.data.canvas
    const revisionBody={expectedRevision:document.revision,upsert:[{...objects[0],content:{text:'后续修改'}}],deleteIds:[],objectIds:document.objectIds}
    const patchKey=randomUUID()
    const patch={actor:owner,method:'PATCH',body:revisionBody,key:patchKey}
    const saved=(await request(canvasPath(id),patch)).data
    assert.deepEqual((await request(canvasPath(id),patch)).data,saved)
    await request(canvasPath(id),{...patch,key:randomUUID(),status:409})
    await request(canvasPath(id),{...patch,actor:other,status:404})
    assert.equal((await request(path,{actor:owner})).data.objects[0].content.text,'后续修改')
  })

  await t.test('upload can create a new draft with a verified Material', {skip:!process.env.FORGE_S3_ENDPOINT},async()=>{
    const imageId=randomUUID(),imagePath=prefix+'/'+imageId+'/image'
    const png=await sharp({create:{width:8,height:8,channels:3,background:'#156d69'}}).png().toBuffer()
    const requestBody={expectedRevision:0,fileName:'fixture.png',mediaType:'image/png',objectId:randomUUID(),x:20,y:20}
    await request(imagePath,{actor:owner,body:{...requestBody,content:Buffer.from('bad image').toString('base64')},status:422})
    assert.equal(await count(imageId),0)
    const upload={actor:owner,key:randomUUID(),body:{...requestBody,content:png.toString('base64')},status:201}
    const image=await request(imagePath,upload)
    assert.deepEqual(await request(imagePath,upload),image)
    const imageObject=image.data.canvas.objects[0]
    const material=(await pool.query('SELECT storage_key,sha256 FROM material_metadata WHERE project_id=$1 AND id=$2',
      [imageId,imageObject.content.material.id])).rows[0]
    assert.ok(material.storage_key.startsWith(`projects/${imageId}/objects/`))
    assert.match(material.sha256,/^[a-f0-9]{64}$/)
    assert.equal(imageObject.kind,'image')
    assert.equal((await request(projectPath(imageId)+'/assets',{actor:owner})).data.assets.length,0)
  })

  if(browserProof)await t.test('desktop and 390px on zero-Project accounts',async()=>{
    const desktop=await account(),mobile=await account()
    const browser=await openChrome()
    try{
      const {call,evaluate,wait,click,clickSelector,type,errors}=browser
      await call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
        const native=window.fetch
        window.fetch=async (url,init)=>{
          const path=String(url)
          const firstWrite=init?.method==='POST'&&/\\/canvas-drafts\\/[a-f0-9-]{36}$/.test(path)
          if(window.failDraftNetwork&&firstWrite){
            window.failDraftNetwork=false
            throw new TypeError('Fixture is offline before the create request')
          }
          if(window.delayDraftAck&&firstWrite){
            window.delayDraftAck=false
            const response=await native(url,init)
            await new Promise(resolve=>setTimeout(resolve,500))
            return response
          }
          if(window.dropDraftAck&&firstWrite){
            window.dropDraftAck=false
            const response=await native(url,init)
            await new Promise(resolve=>setTimeout(resolve,550))
            if(response.ok)throw new TypeError('Fixture lost the create response')
            return response
          }
          return native(url,init)
        }
      })()`})
      const login=async actor=>{
        await call('Network.clearBrowserCookies')
        await call('Page.navigate',{url:origin+'/?mode=server'})
        await type('.server-form input[autocomplete=username]',actor.email)
        await type('input[type=password]',password)
        await click('登录')
        await wait('Boolean(document.querySelector(".server-global-nav"))','ready workbench')
      }
      const list=async actor=>(await request(prefix,{actor})).data.drafts
      const start=async()=>{
        if(!await evaluate('Boolean(document.querySelector("#workspace-projects-title"))')){
          assert.equal(await evaluate('[...document.querySelectorAll(".main-area button")].some(b=>b.textContent.trim()==="即兴创作")'),false)
          if(await evaluate('innerWidth<=800'))await clickSelector('button[aria-label="打开导航"]')
          await click('项目','.server-global-nav button')
        }
        await click('即兴创作','.workspace-page-heading button')
        await wait('document.querySelector(".canvas-direct-status")?.textContent.includes("尚未保存")','blank Canvas')
      }
      const status=label=>wait(`document.querySelector('.canvas-direct-status [role=status]')?.textContent===${JSON.stringify(label)}`,label)
      const reopen=async()=>{
        await call('Page.reload',{ignoreCache:true})
        await wait('document.querySelector(".canvas-direct-status")?.textContent.includes("已保存")','restored Canvas')
      }
      const openWorkflow=async()=>{
        if(!await evaluate('Boolean(document.querySelector(".canvas-inspector-tabs")?.getClientRects().length)'))
          await clickSelector('button[title="展开属性"]')
        await click('Workflow','.canvas-inspector-tabs button')
      }
      await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
      await login(desktop)
      assert.deepEqual((await request('/api/v1/projects',{actor:desktop})).data.projects,[])
      await start()
      await browser.capture('desktop-empty',evidence,'.canvas-direct-status')
      await clickSelector('button[aria-label="放大"]')
      await clickSelector('button[aria-label="平移"]')
      await click('文件')
      await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      await clickSelector('button[aria-label="添加图片"]')
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='关闭').click()`)
      await wait('!document.querySelector("[role=dialog]")','upload dialog closed')
      assert.deepEqual(await list(desktop),[])
      await clickSelector('button[aria-label="添加画布文本"]')
      await call('Input.dispatchMouseEvent',{type:'mousePressed',x:610,y:390,button:'left',clickCount:1})
      await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:812,y:470,button:'left',buttons:1})
      await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:812,y:470,button:'left',clickCount:1})
      await wait('Boolean(document.querySelector(".canvas-text-draft"))','text editor')
      await call('Input.insertText',{text:'零项目用户的第一个文本节点'})
      await evaluate(`(() => {
        window.dropDraftAck=true
        document.querySelector('.canvas-text-draft').blur()
      })()`)
      await status('正在创建草稿')
      await evaluate(`(() => {
        const add=document.querySelector('button[aria-label="新建便笺"]')
        add.click();add.click()
      })()`)
      await status('保存未确认')
      const [draft]=await list(desktop)
      assert.ok(draft)
      const inFlight=(await request(prefix+'/'+draft.id,{actor:desktop})).data
      assert.equal(inFlight.objects.length,1)
      assert.equal(inFlight.objects[0].content.text,'零项目用户的第一个文本节点')
      await click('重试保存')
      await status('已保存')
      assert.equal((await list(desktop)).length,1)
      assert.equal((await request(prefix+'/'+draft.id,{actor:desktop})).data.objects.length,3)
      await browser.capture('desktop-autosave',evidence,'.canvas-direct-status')
      await reopen()
      await wait('document.querySelectorAll("[data-canvas-object-id]").length===3','saved nodes restored')
      await openWorkflow()
      const result=`document.querySelector('.execution-text-output')?.textContent===${JSON.stringify('草稿正式结果\n合成 UTF-8 Café')}`
      await click('新建文本 Workflow','summary')
      await type('details.canvas-execution textarea','桌面草稿中的文本 Workflow')
      await click('创建并绑定')
      assert.deepEqual(calls,[])
      await click('检查执行条件')
      await click('确认启动')
      await wait(result,'formal desktop Text Output')
      assert.deepEqual(calls,['桌面草稿中的文本 Workflow'])
      assert.ok(await evaluate('document.documentElement.scrollWidth<=1440'))
      await browser.capture('desktop-text-output',evidence)

      await click('返回工作台')
      await clickSelector('button[aria-label="退出登录"]')
      await wait('Boolean(document.querySelector(".server-auth-shell"))','session signed out')
      await login(desktop)
      await click('未命名创作','.workspace-project-grid button[aria-label^=草稿：]',true)
      await status('已保存')
      assert.equal((await request('/api/v1/projects',{actor:desktop})).data.projects.length,0)
      await click('返回工作台')
      await wait('Boolean(document.querySelector(".workspace-project-grid button[aria-label^=草稿：]"))','draft list')
      await request('/api/v1/projects',{actor:desktop,body:{name:'Existing fixture project'},status:201})
      await call('Page.reload')
      await start()
      assert.equal(await evaluate('document.querySelectorAll("[data-canvas-object-id]").length'),0)
      assert.equal((await list(desktop)).length,1)
      await evaluate('window.failDraftNetwork=true')
      await clickSelector('button[aria-label="新建便笺"]')
      await status('保存未确认')
      assert.equal((await list(desktop)).length,1)
      await click('重试保存')
      await status('已保存')
      assert.equal((await list(desktop)).length,2)
      assert.equal((await request('/api/v1/projects',{actor:desktop})).data.projects.length,1)

      await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
      await login(mobile)
      await start()
      await openWorkflow()
      await click('新建文本 Workflow','summary')
      await type('details.canvas-execution textarea','先创建文本 Workflow')
      await evaluate('window.delayDraftAck=true')
      await click('创建并绑定')
      await status('正在创建草稿')
      await evaluate(`[...document.querySelectorAll('summary')].find(e=>e.textContent==='新建文本 Workflow').click()`)
      await status('已保存')
      assert.deepEqual(calls,['桌面草稿中的文本 Workflow'])
      const [workflowDraft]=await list(mobile)
      const binding=(await request(canvasPath(workflowDraft.id)+'/workflow-bindings',{actor:mobile})).data.bindings
      assert.equal(binding.length,2)
      assert.ok(binding.every(node=>node.definitionRevision===1&&node.status==='valid'))
      await click('检查执行条件')
      await click('确认启动')
      await wait(result,'formal Text Output')
      assert.equal(calls.length,2)
      await reopen()
      await openWorkflow()
      await click('Workflow 执行','summary',true)
      await wait(result,'formal Text Output after refresh')
      assert.equal(calls.length,2)
      assert.ok(await evaluate('document.documentElement.scrollWidth<=390'))
      assert.ok(await evaluate('document.querySelector(".execution-text-output").getBoundingClientRect().right<=390'))
      await browser.capture('390px-text-output',evidence)
      await click('返回工作台')
      await start()
      if(!await evaluate('Boolean(document.querySelector(".canvas-inspector-tabs")?.getClientRects().length)'))
        await clickSelector('button[title="展开属性"]')
      await click('Agent 对话','.canvas-inspector-tabs button')
      const generationControls='document.querySelector(".canvas-agent-options")?.querySelectorAll("button").length===4'
      await wait(generationControls,'project-style Agent composer options')
      const message='只保存在这份草稿的对话'
      await type('textarea[aria-label="新对话需求"]',message)
      await clickSelector('button[aria-label="发送"]')
      await status('已保存')
      const visibleMessage='document.querySelector("[role=log]")?.textContent.includes('+JSON.stringify(message)+')'
      await wait(visibleMessage,'private draft Agent message')
      const chatDraft=(await list(mobile)).find(draft=>draft.id!==workflowDraft.id)
      assert.ok(chatDraft)
      const chatPath=projectPath(chatDraft.id)+'/conversations'
      const {conversations}= (await request(chatPath,{actor:mobile})).data
      assert.equal(conversations.length,1)
      assert.equal(conversations[0].canvasId,chatDraft.id)
      await request(chatPath,{actor:other,status:404})
      await request(chatPath+'/'+conversations[0].id,{actor:other,status:404})
      assert.deepEqual((await request(projectPath(workflowDraft.id)+'/conversations',{actor:mobile})).data.conversations,[])
      await reopen()
      await wait(visibleMessage,'private draft Agent message after reload')
      await wait(generationControls,'project-style Agent options in reopened conversation')
      assert.deepEqual(errors,[])
      console.log('W02 Chrome verified: empty entry, cancellation, lost ACK, rapid edits, retry, refreshed and reopened drafts, Text-first creation and official Output')
    }catch(error){
      console.error('Chrome state:',await browser.evaluate('document.body.innerText.slice(0,2500)'))
      throw error
    }finally{await browser.close()}
  })
})
