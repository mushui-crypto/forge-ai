import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {crc32} from 'node:zlib'
import sharp from 'sharp'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres} from '../server/src/persistence/postgres.ts'
import {until} from './lib/p09-c02-03-fixture.mjs'
import {openChrome,openProjectList,openTextWorkflowEditor,saveTextWorkflowEditor} from './lib/workflow-fixture-chrome.mjs'
import {openCanvasFilePicker} from './lib/canvas-browser-controls.mjs'

const database=process.env.FORGE_W02_FIXTURE_DATABASE
const prefix='/api/v1/canvas-drafts'
const browserProof=process.env.FORGE_W02_BROWSER==='true'
const cloudDefault=process.env.FORGE_W02_CLOUD_DEFAULT==='true'
const evidence=process.env.FORGE_W02_EVIDENCE_DIR
const password='W02-Fixture-Password-2026!'
const draftImageLimit=2*1024*1024

function pngOfSize(png,size){
  const payloadSize=size-png.length-12
  const chunk=Buffer.alloc(payloadSize+12,0x41)
  chunk.writeUInt32BE(payloadSize)
  chunk.write('tEXtSize\0',4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
  return Buffer.concat([png.subarray(0,-12),chunk,png.subarray(-12)])
}

test('W02 private Canvas drafts on the normal Server', {skip:!database,timeout:120000},async t=>{
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_w02_fixture_[a-f0-9]{16}$/)
  assert.equal(process.env.NODE_ENV,'test')
  assert.ok(!process.env.TOKENBOX_LLM_API_KEY&&!process.env.TOKENBOX_IMAGE_API_KEY)
  if(process.env.FORGE_S3_ENDPOINT)assert.equal(new URL(process.env.FORGE_S3_ENDPOINT).hostname,'127.0.0.1')
  const pool=createPostgresPool(database,{max:20}),calls=[]
  let imageCalls=0
  // Storage initializes before the random HTTP port; RustFS rejects an empty CORS rule.
  const origins=new Set(['http://127.0.0.1'])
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
  pool,{projectId:null,image:{model:'gpt-image-2.6',dispatchLimit:1,referenceImages:true,resolutionSelection:true,async generate(){imageCalls++;assert.fail('Model-setting inspection must not generate an image')}},provider:{async generateText(input){
    calls.push(input.prompt)
    return {text:'草稿正式结果\n合成 UTF-8 Café',requestId:'w02-fixture',usage:{inputTokens:1,outputTokens:5,totalTokens:6}}
  }}},new TokenBoxAdapter({TOKENBOX_BASE_URL:'https://fixture.invalid',FORGE_AI_ENABLED:'true',FORGE_AI_MAX_CONCURRENT:'2',TOKENBOX_LLM_API_KEY:'fixture-text-only',TOKENBOX_LLM_MODEL_ID:'gpt-6.1-sol',TOKENBOX_IMAGE_API_KEY:'fixture-image-only',TOKENBOX_IMAGE_MODEL_ID:'gpt-image-2.6'},async()=>assert.fail('No external model request is allowed')))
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
    const actor={...result.data,cookie:result.cookie,email}
    // Preserve coverage of older accounts without a Project after registration started provisioning one.
    const {projects}=(await request('/api/v1/projects',{actor})).data
    assert.equal(projects.length,1)
    assert.equal(projects[0].name,'My First Project')
    await pool.query('DELETE FROM projects WHERE id=$1',[projects[0].id])
    return actor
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
    const {data:saved}=await request(projectPath(imageId)+'/assets',{actor:owner,status:201,body:{
      name:'Fixture concept image',type:'concept',materialId:imageObject.content.material.id,source:{kind:'manual'},
      specification:{usage:'Workflow Input',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},
    }})
    const {data:{assets:[asset]}}=await request(projectPath(imageId)+'/assets?paged=true',{actor:owner})
    assert.deepEqual([asset.type,asset.currentVersionId,asset.materialMediaType,asset.materialMock],
      ['concept',saved.version.id,'image/png',false])
  })

  if(browserProof)await t.test('desktop and 390px on zero-Project accounts',async()=>{
    assert.ok(process.env.FORGE_S3_ENDPOINT,'W02 browser proof requires isolated private object storage')
    const desktop=await account(),mobile=await account(),dropActor=await account()
    const uploads=await mkdtemp(join(tmpdir(),'forge-w02-uploads-'))
    t.after(()=>rm(uploads,{recursive:true,force:true}))
    const raster=()=>sharp({create:{width:16,height:12,channels:3,background:'#156d69'}})
    const png=await raster().png().toBuffer()
    const formats=await Promise.all([
      ['at-limit.png','image/png',Promise.resolve(pngOfSize(png,draftImageLimit))],
      ['canvas.jpg','image/jpeg',raster().jpeg().toBuffer()],
      ['canvas.webp','image/webp',raster().webp().toBuffer()],
      ['over-limit.png','image/png',Promise.resolve(pngOfSize(png,draftImageLimit+1))],
    ].map(async([name,mediaType,bytes])=>{
      const data=await bytes,path=join(uploads,name)
      await writeFile(path,data)
      return {name,path,mediaType,data}
    }))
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
        await browser.navigate(origin+(cloudDefault?'/':'/?mode=server'))
        if(cloudDefault)await wait('location.search===""&&Boolean(document.querySelector(".server-form input[autocomplete=email]"))','default cloud login')
        await type('.server-form :is(input[autocomplete=username],input[autocomplete=email])',actor.email)
        await type('input[type=password]',password)
        await click('登录')
        await wait('Boolean(document.querySelector(".server-global-nav"))','ready workbench')
      }
      const list=async actor=>(await request(prefix,{actor})).data.drafts
      const openProjects=async()=>{
        if(!await evaluate('Boolean(document.querySelector("#workspace-projects-title"))'))
          assert.equal(await evaluate('[...document.querySelectorAll(".main-area button")].some(b=>b.textContent.trim()==="即兴创作")'),false)
        await openProjectList(browser)
      }
      const start=async()=>{
        await openProjects()
        await click('即兴创作','.workspace-page-heading button')
        await wait('document.querySelector(".canvas-direct-status")?.textContent.includes("尚未保存")','blank Canvas')
      }
      const status=label=>wait(`document.querySelector('.canvas-direct-status [role=status]')?.textContent===${JSON.stringify(label)}`,label)
      const reload=async()=>{
        await evaluate('window.fixtureReloading=true; setTimeout(()=>location.reload(),0); true')
        await wait('!window.fixtureReloading&&document.readyState!=="loading"','new document after reload')
      }
      const reopen=async()=>{
        await reload()
        await wait('document.querySelector(".canvas-direct-status")?.textContent.includes("已保存")','restored Canvas')
      }
      async function chooseFiles(files){
        const {backendNodeId,mode}=await openCanvasFilePicker({...browser,until:expression=>wait(expression,'native file chooser '+expression)})
        assert.equal(mode,'selectMultiple')
        await call('DOM.setFileInputFiles',{backendNodeId,files:files.map(file=>file.path)})
      }
      const waitingForPreviews=count=>wait(`(() => {
        const images=[...document.querySelectorAll('.canvas-object img')]
        return images.length===${count}&&images.every(image=>image.complete&&image.naturalWidth>0)
      })()`,'decoded draft previews')
      const menuClosed=()=>wait('!document.querySelector(".canvas-file-menu [role=menuitem]")','file menu dismissed')
      const openMenu=async()=>{
        await click('文件','.canvas-topbar button')
        await wait('Boolean(document.querySelector(".canvas-file-menu [role=menuitem]"))','file menu open')
      }
      const signOut=async()=>{
        await click('返回工作台')
        await clickSelector('button[aria-label="退出登录"]')
        await wait('Boolean(document.querySelector(".server-auth-shell"))','session signed out')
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
      await openMenu()
      await clickSelector('.canvas-stage-scroll')
      await menuClosed()
      await openMenu()
      const escape={key:'Escape',code:'Escape',windowsVirtualKeyCode:27}
      await call('Input.dispatchKeyEvent',{type:'rawKeyDown',...escape})
      await call('Input.dispatchKeyEvent',{type:'keyUp',...escape})
      await menuClosed()
      // Escape restores focus asynchronously after the menu unmounts.
      await wait("document.activeElement?.matches('.canvas-topbar button[aria-haspopup=menu]') && document.activeElement.textContent.trim()==='文件'",'Escape restored focus to the File menu trigger')
      await chooseFiles([])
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
      const result=`document.querySelector('.canvas-managed-output .output-card-excerpt')?.textContent===${JSON.stringify('草稿正式结果\n合成 UTF-8 Café')}`
      await openTextWorkflowEditor(browser)
      await saveTextWorkflowEditor(browser,'桌面草稿中的文本 Workflow')
      assert.deepEqual(calls,[])
      await browser.activate('生成','.canvas-managed-output button[aria-label="生成"]')
      await wait(result,'formal desktop Text Output')
      assert.deepEqual(calls,['桌面草稿中的文本 Workflow'])
      assert.ok(await evaluate('document.documentElement.scrollWidth<=1440'))
      await browser.capture('desktop-text-output',evidence,'.canvas-managed-output .output-card-excerpt')

      const uploadRoute=prefix+'/'+draft.id+'/image'
      const imageRequests=()=>browser.requests.filter(request=>request.path===uploadRoute).length
      const beforeUpload=imageRequests()
      await chooseFiles(formats)
      await wait('document.body.innerText.includes("over-limit.png")&&document.body.innerText.includes("2 MiB")','oversize PNG rejected in browser')
      await waitingForPreviews(3)
      await status('已保存')
      assert.equal(imageRequests(),beforeUpload+3)
      const stored=(await request(prefix+'/'+draft.id,{actor:desktop})).data.objects.filter(object=>object.kind==='image')
      assert.equal(stored.length,3)
      for(const file of formats.slice(0,3)){
        const object=stored.find(item=>item.content.material.mediaType===file.mediaType)
        assert.ok(object,'stored draft '+file.name)
        const materialId=object.content.material.id
        const {rows:[material]}=await pool.query('SELECT storage_key,sha256 FROM material_metadata WHERE project_id=$1 AND id=$2',[draft.id,materialId])
        assert.ok(material.storage_key.startsWith(`projects/${draft.id}/objects/`))
        assert.equal(material.sha256,createHash('sha256').update(file.data).digest('hex'))
        const materialPath=projectPath(draft.id)+'/storage/materials/'+materialId+'/preview'
        await request(materialPath,{actor:other,status:404})
        const {data:{url:preview}}=await request(materialPath,{actor:desktop})
        const signed=new URL(preview)
        assert.equal(signed.origin,new URL(process.env.FORGE_S3_ENDPOINT).origin)
        assert.ok(signed.searchParams.has('X-Amz-Signature'))
        const bytes=await fetch(signed)
        assert.ok(bytes.ok)
        assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),file.data)
        signed.search=''
        assert.equal((await fetch(signed)).ok,false)
      }
      await browser.capture('desktop-images',evidence,'.canvas-direct-status')
      await reopen()
      await waitingForPreviews(3)
      await signOut()
      await login(desktop)
      await wait(`Boolean(document.querySelector('.home-project-card[aria-label^="草稿："]'))`,'saved draft listed after login')
      await openProjects()
      await click('未命名创作','.workspace-project-grid button[aria-label^=草稿：]',true)
      await status('已保存')
      await waitingForPreviews(3)
      assert.equal((await request('/api/v1/projects',{actor:desktop})).data.projects.length,0)
      await click('返回工作台')
      await wait('Boolean(document.querySelector(".workspace-project-grid button[aria-label^=草稿：]"))','draft list')
      await request('/api/v1/projects',{actor:desktop,body:{name:'Existing fixture project'},status:201})
      await reload()
      await openProjects()
      await wait('document.body.innerText.includes("Existing fixture project")','project list updated')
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

      await signOut()
      await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
      await login(mobile)
      await start()
      await openWorkflow()
      await evaluate('window.delayDraftAck=true')
      const opened=openTextWorkflowEditor(browser)
      await status('正在创建草稿')
      await evaluate('document.querySelector("button[data-canvas-workflow-graph]")?.click()')
      await status('已保存')
      await opened
      await saveTextWorkflowEditor(browser,'先创建文本 Workflow')
      if(await evaluate(`!!document.querySelector(${JSON.stringify('button[title="收起属性"]')})`))await clickSelector('button[title="收起属性"]')
      assert.deepEqual(calls,['桌面草稿中的文本 Workflow'])
      const [workflowDraft]=await list(mobile)
      const binding=(await request(canvasPath(workflowDraft.id)+'/workflow-bindings',{actor:mobile})).data.bindings
      assert.equal(binding.length,2)
      assert.ok(binding.every(node=>node.definitionRevision===1&&node.status==='valid'))
      await browser.activate('生成','.canvas-managed-output button[aria-label="生成"]')
      // Bring the generated version into view so its lazy text preview can load.
      await wait('document.querySelector(".canvas-managed-output-version")?.textContent==="v1"','first generated Output version')
      await openWorkflow()
      await clickSelector('button[aria-label="定位 Workflow"]')
      await wait(result,'formal Text Output')
      assert.equal(calls.length,2)
      await reopen()
      await openWorkflow()
      await clickSelector('button[aria-label="定位 Workflow"]')
      await wait(result,'formal Text Output after refresh')
      assert.equal(calls.length,2)
      assert.ok(await evaluate('document.documentElement.scrollWidth<=390'))
      assert.ok(await evaluate('document.querySelector(".canvas-managed-output .output-card-excerpt").getBoundingClientRect().right<=390'))
      await browser.capture('390px-text-output',evidence,'.canvas-managed-output .output-card-excerpt')
      await chooseFiles([formats[2]])
      await waitingForPreviews(1)
      await status('已保存')
      await reopen()
      await waitingForPreviews(1)
      assert.ok(await evaluate('document.documentElement.scrollWidth<=390'))
      await browser.capture('390px-image',evidence,'.canvas-direct-status')
      await click('返回工作台')
      await start()
      if(!await evaluate('Boolean(document.querySelector(".canvas-inspector-tabs")?.getClientRects().length)'))
        await clickSelector('button[title="展开属性"]')
      await click('Agent 对话','.canvas-inspector-tabs button')
      // Current composer reveals model settings only after choosing a creation tool.
      const generationControls=`['textarea[aria-label="新对话需求"]','button[aria-label="发送"]','button[aria-label="导入策划文本"]'].every(selector=>document.querySelector(selector))`
      await wait(generationControls,'project-style Agent composer options')
      await type('textarea[aria-label="新对话需求"]','/image')
      await click('创建图片','[role=option]',true)
      await wait('document.querySelector(".canvas-agent-options")?.querySelectorAll("button").length===4','four usable image model settings')
      async function chooseSetting(label,value){
        const trigger=`button[aria-label^="${label}："]`
        await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        await clickSelector(trigger)
        console.log('W02 setting open',label,await evaluate(`({expanded:document.querySelector(${JSON.stringify(trigger)})?.getAttribute('aria-expanded'),popovers:[...document.querySelectorAll('.canvas-agent-option-popover')].map(e=>({label:e.getAttribute('aria-label'),text:e.textContent}))})`))
        const popover=`.canvas-agent-option-popover[aria-label="${label}"]`
        await wait(`document.querySelectorAll(${JSON.stringify(popover+' button:not(:disabled)')}).length>=2`,'usable '+label)
        await click(value,popover+' button')
        await wait(`document.querySelector(${JSON.stringify(trigger)})?.textContent.includes(${JSON.stringify(value)})`,'selected '+label)
        await wait(`document.activeElement===document.querySelector(${JSON.stringify(trigger)})`,'settings focus returns to trigger')
      }
      await chooseSetting('Agent 模型','gpt-image-2.6')
      await chooseSetting('生成图片数量','2 张')
      await chooseSetting('图片分辨率','2K')
      await chooseSetting('图片比例','16:9')
      assert.equal(imageCalls,0)
      await clickSelector('button[aria-label="移除创作工具"]')
      await type('textarea[aria-label="新对话需求"]','/model')
      await click('模型设置','[role=option]',true)
      const {text:configuredText}=(await request(prefix+'/'+new URL(await evaluate('location.href')).searchParams.get('draft')+'/agent-models',{actor:mobile})).data
      assert.ok(configuredText)
      await chooseSetting('Agent 模型',configuredText)
      await chooseSetting('Agent 模型','自动')
      await clickSelector('button[aria-label="关闭模型设置"]')
      console.log('W02 model settings: four real image selectors and explicit/auto text model selection, zero image dispatch')

      const message='只保存在这份草稿的对话'
      await type('textarea[aria-label="新对话需求"]',message)
      await clickSelector('button[aria-label="发送"]')
      await status('已保存')
      const visibleMessage=`[...document.querySelectorAll('.server-director-messages[aria-label="对话消息"]')].some(log=>log.textContent.includes(${JSON.stringify(message)}))`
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
      await wait(`!!document.querySelector('textarea[aria-label="继续对话"]')`,'project-style Agent composer in reopened conversation')

      await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
      await signOut()
      await login(dropActor)
      await start()
      assert.deepEqual((await request('/api/v1/projects',{actor:dropActor})).data.projects,[])
      assert.deepEqual(await list(dropActor),[])
      const scale='new DOMMatrix(getComputedStyle(document.querySelector(".canvas-world")).transform).a'
      const initialScale=await evaluate(scale)
      await clickSelector('button[aria-label="放大"]')
      await wait(`${scale}>${initialScale}`,'blank draft canvas zoomed')
      const drop={x:690,y:310}
      const position=await evaluate(`(()=>{
        const board=document.querySelector('.canvas-stage-scroll'),rect=board.getBoundingClientRect()
        const transform=new DOMMatrix(getComputedStyle(document.querySelector('.canvas-world')).transform)
        if(!board.contains(document.elementFromPoint(${drop.x},${drop.y})))return null
        return {x:Math.round((${drop.x}-rect.left-transform.e)/transform.a-50),y:Math.round((${drop.y}-rect.top-transform.f)/transform.d-68)}
      })()`)
      assert.ok(position,'drop position lies inside the canvas')
      const beforeDropUrl=await evaluate('location.href')
      let navigated=false
      const unlisten=browser.onEvent('Page.frameNavigated',({frame})=>{if(!frame.parentId)navigated=true})
      try{
        const drag={...drop,data:{items:[],files:formats.slice(0,3).map(file=>file.path),dragOperationsMask:1}}
        await call('Input.dispatchDragEvent',{type:'dragEnter',...drag})
        await call('Input.dispatchDragEvent',{type:'dragOver',...drag})
        await wait('Boolean(document.querySelector(".canvas-stage-scroll.is-file-drop-target"))','blank draft accepts external image drop')
        await call('Input.dispatchDragEvent',{type:'drop',...drag})
        await waitingForPreviews(3)
        await status('已保存')
        assert.equal(navigated,false)
        assert.equal(await evaluate('location.href'),beforeDropUrl)
      }finally{unlisten()}
      const droppedDrafts=await list(dropActor)
      assert.equal(droppedDrafts.length,1)
      const droppedPath=prefix+'/'+droppedDrafts[0].id
      const {data:dropped}=await request(droppedPath,{actor:dropActor})
      assert.equal(dropped.objects.length,3)
      assert.equal(new Set(dropped.objects.map(object=>object.id)).size,3)
      const ordered=objects=>objects.toSorted((left,right)=>left.position.x-right.position.x)
      assert.deepEqual(ordered(dropped.objects).map(object=>({kind:object.kind,mediaType:object.content.material.mediaType,position:object.position})),
        formats.slice(0,3).map((file,index)=>({kind:'image',mediaType:file.mediaType,position:{x:position.x+index*280,y:position.y}})))
      const dropRequests=()=>browser.requests.filter(request=>request.path===droppedPath+'/image')
      assert.equal(dropRequests().length,3)
      await reopen()
      await waitingForPreviews(3)
      assert.deepEqual(ordered((await request(droppedPath,{actor:dropActor})).data.objects),ordered(dropped.objects))
      assert.equal(dropRequests().length,3)
      await browser.capture('cloud-draft-cdp-drop',evidence,'.canvas-direct-status')
      console.log('W02 Chrome verified: CDP PNG/JPEG/WebP drop into a fresh private draft, zoomed positions, no navigation or duplicates, and restoration after reload')
      assert.deepEqual(errors,[])
      console.log('W02 Chrome verified: real chooser event, cancelled selection, multiselect PNG/JPEG/WebP, 2 MiB limit, private references, 390px, and draft Text recovery')
    }catch(error){
      console.error(error.stack)
      console.error('Chrome state:',await browser.evaluate('document.body.innerText.slice(0,2500)').catch(()=>'(unavailable)'))
      throw error
    }finally{await browser.close()}
  })
})
