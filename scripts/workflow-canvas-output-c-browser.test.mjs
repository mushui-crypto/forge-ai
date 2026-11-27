import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {mkdtemp, rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import test from 'node:test'
import sharp from 'sharp'
import {createForgeServer} from '../server/src/index.ts'
import {ModelProviderError, TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {createPostgresPool, migratePostgres} from '../server/src/persistence/postgres.ts'
import {openChrome, openProjectList} from './lib/workflow-fixture-chrome.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

const database = process.env.FORGE_OUTPUT_PHASE_C_FIXTURE_DATABASE
const evidence = process.env.FORGE_OUTPUT_PHASE_C_EVIDENCE_DIR
const requireMedia = process.env.FORGE_OUTPUT_PHASE_C_REQUIRE_MEDIA==='true'
const previewRatios = process.env.FORGE_OUTPUT_PHASE_C_PREVIEW_RATIOS==='true'
const imageFixture = requireMedia || previewRatios
const password = 'Output-C-Browser-Fixture-2026!'
const original = 'A: a quiet sea by night.'
const instruction = 'C: add a lighthouse.'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

function close(server) {
  return new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
}

async function storage(t) {
  const objects = new Map()
  const server = createServer(async (req,res) => {
    const path = new URL(req.url,'http://127.0.0.1').pathname
    if (req.headers.origin?.startsWith('http://127.0.0.1:')) {
      res.setHeader('access-control-allow-origin',req.headers.origin)
      res.setHeader('access-control-allow-methods','GET, HEAD, PUT')
      res.setHeader('access-control-allow-headers',req.headers['access-control-request-headers']??'*')
    }
    if (req.method==='OPTIONS'||path==='/forge-output-c-fixture') return res.writeHead(204).end()
    if (req.method==='DELETE') { objects.delete(path); return res.writeHead(204).end() }
    if (req.method==='PUT') {
      if (req.headers['x-amz-copy-source']) {
        const source = '/'+decodeURIComponent(req.headers['x-amz-copy-source']).replace(/^\//,'')
        if (!objects.has(source)) return res.writeHead(404).end()
        objects.set(path,objects.get(source))
        return res.writeHead(200,{'content-type':'application/xml'}).end('<CopyObjectResult><ETag>"fixture"</ETag><LastModified>2026-01-01T00:00:00Z</LastModified></CopyObjectResult>')
      }
      if (req.headers['if-none-match']==='*'&&objects.has(path)) return res.writeHead(412).end()
      const bytes=[]
      for await (const chunk of req) bytes.push(chunk)
      objects.set(path,Buffer.concat(bytes))
      return res.end()
    }
    if (objects.has(path)&&(req.method==='GET'||req.method==='HEAD')) {
      const bytes=objects.get(path)
      return res.writeHead(200,{'content-type':'image/png','content-length':bytes.length}).end(req.method==='GET'?bytes:undefined)
    }
    res.writeHead(404).end()
  })
  t.after(()=>close(server))
  return listen(server)
}

test(previewRatios?'Image Output preserves generated image proportions on the canvas':requireMedia?'Image Output can be saved on hover and opened at the persisted asset version':
  'Phase C real Chrome, project Workflow, immutable results and directional handles', {
  skip: database||imageFixture ? false : 'A fresh FORGE_OUTPUT_PHASE_C_FIXTURE_DATABASE is required', timeout: 180_000,
},async t=>{
  assert.equal(process.env.NODE_ENV,'test')
  assert.ok(!process.env.TOKENBOX_LLM_API_KEY&&!process.env.TOKENBOX_IMAGE_API_KEY)
  assert.ok(database,'A fresh FORGE_OUTPUT_PHASE_C_FIXTURE_DATABASE is required')
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_output_c_fixture_[a-f0-9]{16}$/)
  assert.ok(existsSync(new URL('../dist/index.html',import.meta.url)),'Run npm run build first')
  if(requireMedia){
    assert.ok(existsSync(process.env.FORGE_PROMOTION_WORKER_SOCKET??''),'The Promotion worker socket must be available')
  }
  if(imageFixture)await assertMediaIsolation()
  const pool=createPostgresPool(database)
  let server,chrome
  t.after(async()=>{
    if(chrome)await chrome.close()
    if(server)await close(server)
    await pool.end()
  })
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects,null)
  await migratePostgres(pool)
  const files=await mkdtemp(join(tmpdir(),'forge-output-c-files-'))
  t.after(()=>rm(files,{recursive:true,force:true}))
  const imageFile=join(files,'reference.png')
  const replacementFile=join(files,'replacement.png')
  const generatedImage=imageFixture?await sharp({create:{width:48,height:32,channels:3,background:'#507a88'}}).png().toBuffer():null
  await sharp({create:{width:16,height:12,channels:3,background:'#396770'}}).png().toFile(imageFile)
  await sharp({create:{width:18,height:12,channels:3,background:'#986341'}}).png().toFile(replacementFile)
  const settings={
    FORGE_AGENT_RUNTIME_ENABLED:'false',FORGE_WORKFLOW_TEXT_ENABLED:'true',
    FORGE_S3_ENDPOINT:await storage(t),FORGE_S3_BUCKET:'forge-output-c-fixture',FORGE_S3_FORCE_PATH_STYLE:'true',
    FORGE_S3_ACCESS_KEY_ID:'browser-fixture-only',FORGE_S3_SECRET_ACCESS_KEY:'browser-fixture-only',
    ...(imageFixture&&{FORGE_OUTPUT_RUN_MEDIA_BYTES:'1048576',FORGE_OUTPUT_PROJECT_MEDIA_BYTES:'4194304',
      FORGE_OUTPUT_PROJECT_STAGING_BYTES:'1048576'}),
  }
  const oldEnv=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]))
  Object.assign(process.env,settings)
  t.after(()=>{for(const [key,value] of Object.entries(oldEnv)){
    if(value===undefined)delete process.env[key]
    else process.env[key]=value
  }})
  let rejectNextImage=false
  let holdIteration=true
  let releaseIteration
  const calls=[],corsOrigins=new Set()
  const adapter=new TokenBoxAdapter({},async()=>assert.fail('An external Provider was requested'))
  server=createForgeServer({environment:'test',corsOrigins,maxBodyBytes:262144,apiOnly:false,
    sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60},
  pool,{projectId:null,dispatchLimit:30,provider:{async generateText(input){
    const text='Phase C result '+(calls.length+1)+' · Café'
    calls.push({prompt:input.prompt,text})
    if(holdIteration&&input.prompt.includes(instruction)){holdIteration=false;await new Promise(resolve=>{releaseIteration=resolve})}
    if(input.prompt.includes('Reject fixture request'))throw new ModelProviderError('rejected')
    if(input.prompt.includes('Uncertain fixture request'))throw new ModelProviderError('unavailable')
    return {text,requestId:'phase-c-fixture-'+calls.length,usage:{inputTokens:2,outputTokens:4,totalTokens:6}}
  }},image:{model:'gpt-image-2.6',dispatchLimit:30,referenceImages:true,resolutionSelection:true,async generate(input){
    assert.ok(generatedImage,'Image generation requires the isolated media fixture')
    if(rejectNextImage){
      rejectNextImage=false
      throw new ModelProviderError('rejected')
    }
    if (previewRatios) {
      assert.ok(input.prompt.startsWith(original)||input.prompt.startsWith(instruction))
      if(input.prompt.startsWith(instruction))await new Promise(resolve=>{releaseIteration=resolve})
    } else assert.equal(input.prompt,original)
    const bytes=previewRatios&&input.size&&!input.prompt.includes('aspect ratio')?
      await sharp({create:{width:1024,height:1024,channels:3,background:'#507a88'}}).png().toBuffer():generatedImage
    return {bytes,modelId:'gpt-image-2.6',requestId:'phase-c-image-1',
      usage:{inputTokens:2,outputTokens:4,totalTokens:6}}
  }}},adapter)
  const origin=await listen(server)
  corsOrigins.add(origin)

  let cookie,csrfToken
  async function request(path,body,method=body===undefined?'GET':'POST'){
    const response=await fetch(origin+path,{method,
      headers:{origin,'content-type':'application/json','idempotency-key':randomUUID(),...(cookie&&{cookie,'x-csrf-token':csrfToken})},
      body:body===undefined?undefined:JSON.stringify(body)})
    const envelope=await response.json()
    assert.ok(response.ok,path+' '+response.status+' '+JSON.stringify(envelope.error))
    if(path==='/api/v1/auth/register'){
      cookie=response.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ')
      csrfToken=envelope.data.csrfToken
    }
    return envelope.data
  }
  const email='phase-c-'+randomUUID()+'@example.test'
  await request('/api/v1/auth/register',{email,password,displayName:'Phase C Browser'})
  const projectName=requireMedia?'Workflow Image Promotion Fixture':'Workflow Output C Fixture'
  const {project}=await request('/api/v1/projects',{name:projectName})
  const projectPath='/api/v1/projects/'+project.id
  const canvas=await request(projectPath+'/canvases',{})
  const canvasPath=projectPath+'/canvases/'+canvas.id, outputPath=canvasPath+'/workflow-outputs'
  const readCanvas=()=>request(canvasPath)
  const readOutputs=async()=>(await request(outputPath)).items
  const output=id=>request(outputPath+'/'+id)
  const history=async id=>(await request(outputPath+'/'+id+'/history')).items
  const graph=id=>request(projectPath+'/workflows/definitions/'+id)
  chrome=await openChrome()
  const {call,evaluate,wait,click,clickSelector,type,navigate}=chrome
  const waitServer=(read,label)=>until(async()=>{await delay(100);return read()},label,25_000)
  const query=selector=>'document.querySelector('+JSON.stringify(selector)+')'
  const node=id=>'[data-canvas-object-id="'+id+'"]'
  const preview=id=>node(id)+' .canvas-managed-output-preview'
  const edge=(a,b)=>'[data-source-object="'+a+'"][data-target-object="'+b+'"]'
  async function button(id,title){
    const selector=node(id)+' button'
    await wait('(()=>{if(document.querySelector("[role=dialog]"))return false;const button=[...document.querySelectorAll('+JSON.stringify(selector)+')].find(item=>!item.disabled&&'+
      '(item.getAttribute("aria-label")||item.textContent.trim())==='+JSON.stringify(title)+');button?.focus();return !!button&&document.activeElement===button})()',title+' control')
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13}
    await call('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r'})
    await call('Input.dispatchKeyEvent',{type:'keyUp',...enter})
  }
  const rect=selector=>wait('(()=>{const e='+query(selector)+';if(!e?.getClientRects().length)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()','bounds: '+selector)
  const mouse=(type,x,y,down=false)=>call('Input.dispatchMouseEvent',{type,x,y,
    button:type==='mouseMoved'&&!down?'none':'left',buttons:down?1:0,clickCount:type==='mouseMoved'?0:1})
  async function renameLayer(id,name){
    const selector='[data-canvas-label-id="'+id+'"]'
    await evaluate(query(selector+' button')+'?.focus()')
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'F2',code:'F2',windowsVirtualKeyCode:113})
    await wait(query(selector+' input')+'===document.activeElement','layer name editor')
    await call('Input.insertText',{text:name})
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await waitServer(async()=>(await readCanvas()).objects.find(item=>item.id===id)?.content.name===name,'layer name saved')
  }
  async function drag(a,b){
    await mouse('mouseMoved',a.x,a.y)
    await mouse('mousePressed',a.x,a.y,true)
    for(let step=1;step<=12;step++){
      const f=step/12
      await mouse('mouseMoved',a.x+(b.x-a.x)*f,a.y+(b.y-a.y)*f,true)
      await delay(16)
    }
    await mouse('mouseReleased',b.x,b.y)
  }
  async function openCanvas(){
    const route=await wait('document.querySelector(".canvas-world")?"canvas":(Array.from(document.querySelectorAll(".home-project-card,.workspace-project-tile")).some(e=>e.textContent.includes('+JSON.stringify(projectName)+'))?"projects":null)','authenticated canvas or project list')
    if(route==='canvas')return
    await openProjectList(chrome)
    await click(projectName,'button.workspace-project-tile',true)
    await wait('Boolean(document.querySelector(".canvas-world"))','formal project Canvas opened')
  }
  async function reloadCanvas(){
    await evaluate('window.phaseCBeforeReload=true')
    await call('Page.reload',{ignoreCache:true})
    await wait('!window.phaseCBeforeReload && document.readyState!=="loading"','reloaded canvas document')
    await openCanvas()
  }
  async function openWorkflowPanel(){
    if(!await evaluate('Boolean(document.querySelector(".canvas-inspector-tabs")?.getClientRects().length)'))
      await clickSelector('button[title="展开属性"]')
    await click('Workflow','.canvas-inspector-tabs button')
  }
  async function zoomTo70(){
    const zoom='input[aria-label="画布缩放百分比"]'
    await clickSelector(zoom)
    await evaluate(query(zoom)+'.select()')
    await call('Input.insertText',{text:'70'})
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await wait('document.querySelector(".canvas-world").style.transform.includes("scale(0.7)")','zoom set')
  }
  async function add(role,kind='Text'){
    const before=new Set((await readCanvas()).objects.map(item=>item.id))
    const title='添加 '+role
    await click(title,'.canvas-workflow-node-actions button')
    await click(kind,'[role="menu"][aria-label="'+title+'"] [role="menuitem"]')
    const object=await waitServer(async()=>(await readCanvas()).objects.find(item=>!before.has(item.id)),role+' persisted')
    const layer=role==='Input'?'input':'managed-output'
    await wait('Boolean('+query(node(object.id)+'[data-workflow-layer="'+layer+'"]')+')',role+' card')
    return role==='Input'?object:await waitServer(async()=>(await readOutputs()).find(item=>item.objectId===object.id),'registered Output')
  }
  async function selectType(id,label,value){
    const title='[data-canvas-label-id="'+id+'"] button'
    if(label==='输入类型'){
      const selected=node(id)+' [role="radio"][data-input-option="'+value.toLowerCase()+'"]'
      await clickSelector(selected)
      await wait('(()=>{const e='+query(selected)+';return !e?.disabled&&e?.getAttribute("aria-checked")==="true"})()',label+' rendered as '+value)
      assert.equal(await evaluate(query(title)+'?.textContent.trim()'),'Input')
      return
    }
    const field=node(id)+' [aria-label="'+label+'"]'
    await clickSelector(field)
    const labelText=value==='Text'?'文本':'图片'
    await click(labelText,'[role="option"]')
    await wait('(()=>{const e='+query(field)+';return !e?.disabled&&e?.textContent.trim()==='+JSON.stringify(labelText)+'})()',label+' rendered as '+value)
    assert.equal(await evaluate(query(title)+'?.textContent.trim()'),'Output')
  }
  async function upload(id,file,expectedWidth){
    const field=node(id)+' input[type="file"]'
    await wait('Boolean('+query(field)+')','Image upload control')
    const {root}=await call('DOM.getDocument')
    const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector:field})
    await call('DOM.setFileInputFiles',{nodeId,files:[file]})
    await wait(query(node(id)+' img[alt="输入图片"]')+'?.naturalWidth==='+expectedWidth,'verified Image preview')
  }
  async function edit(id,text){
    const field=node(id)+' textarea[aria-label="输入文本"]'
    await wait('(()=>{const field='+query(field)+';if(!field||field.readOnly)return false;field.focus();field.select();return document.activeElement===field})()','Text Input focus')
    await call('Input.insertText',{text})
    await wait(query(field)+'?.value==='+JSON.stringify(text),'Text draft: '+text)
  }
  async function place(id,x,y){
    const object=(await readCanvas()).objects.find(item=>item.id===id), bounds=await rect(node(id))
    const scale=await evaluate('new DOMMatrix(getComputedStyle(document.querySelector(".canvas-world")).transform).a')
    const start={x:bounds.x+15,y:bounds.y+14}
    await drag(start,{x:start.x+(x-object.position.x)*scale,y:start.y+(y-object.position.y)*scale})
    await waitServer(async()=>{
      const {position}=(await readCanvas()).objects.find(item=>item.id===id)
      return Math.abs(position.x-x)<8&&Math.abs(position.y-y)<8&&
        (position.x!==object.position.x||position.y!==object.position.y)
    },'node drag persisted: '+id)
  }
  async function connect(a,b,side,entry){
    const fromNode=await rect(node(a))
    await mouse('mouseMoved',fromNode.x+15,fromNode.y+14)
    const handle=await rect('button[data-connection-anchor-id="'+a+'"][data-connection-anchor-side="'+side+'"]:not(:disabled)')
    const target=await rect(node(b))
    const to={x:target.x+(entry==='left'?16:target.w/2),y:target.y+(entry==='top'?16:target.h/2)}
    assert.equal(await evaluate('document.elementFromPoint('+to.x+','+to.y+')?.closest("[data-canvas-object-id]")?.dataset.canvasObjectId'),b,'drop point is inside the target Output')
    await drag({x:handle.x+handle.w/2,y:handle.y+handle.h/2},to)
    const elem=await wait('(()=>{const e='+query(edge(a,b))+';return e&&[e.dataset.edgeId,e.dataset.fromPort,e.dataset.toPort,e.dataset.sourceSide,e.dataset.targetSide]})()','real Data '+side+' → '+entry)
    return elem
  }
  async function result(item,version){
    const row=await waitServer(async()=>{
      const status=await output(item.id)
      return status.executionState==='completed'&&(await history(item.id)).find(value=>value.version===version&&value.outputId===status.currentOutputId)
    },'committed Output v'+version)
    await wait('Boolean('+query(preview(item.objectId))+')','current result preview')
    return row
  }
  async function iterate(id, text, version){
    await button(id,'迭代版本')
    const dialog='.canvas-output-continue-dialog'
    await wait('Boolean('+query(dialog+' textarea')+')','iteration dialog')
    await evaluate(query(dialog+' textarea')+'.focus()')
    await call('Input.insertText',{text})
    await chrome.activate('生成迭代版本',dialog+' button[aria-label="生成迭代版本"]')
    await waitServer(async()=>Boolean(releaseIteration),'iteration is running')
    const submissions=calls.length
    await chrome.activate('关闭',dialog+' header button')
    await wait('!'+query(dialog),'iteration closed during generation')
    await button(id,'迭代版本')
    await wait(query(dialog+' textarea')+'?.value==='+JSON.stringify(text),'iteration prompt restored')
    assert.ok(await evaluate('Boolean('+query(dialog+' button[aria-label="停止生成"]')+')'))
    assert.equal(calls.length,submissions)
    await reloadCanvas()
    await button(id,'迭代版本')
    await wait(query(dialog+' textarea')+'?.value==='+JSON.stringify(text),'iteration restored after reload')
    assert.equal(calls.length,submissions)
    releaseIteration()
    releaseIteration=undefined
    await wait('document.querySelectorAll("'+dialog+' .canvas-iteration-pane .output-card-preview").length===2','both comparison versions visible')
    await wait('document.querySelectorAll("'+dialog+' .canvas-iteration-thumbnails .output-card-item").length>=2','version history thumbnails loaded')
    const send=query(dialog+' .canvas-iteration-send button')
    assert.equal(await evaluate(send+'.dataset.size'),'icon-xs')
    assert.deepEqual(await evaluate('['+send+'.offsetWidth,'+send+'.offsetHeight]'),[24,24])
    assert.equal(await evaluate(query(dialog)+'?.scrollWidth<='+query(dialog)+'.clientWidth'),true)
    assert.ok(await evaluate(query(dialog+' .canvas-iteration-version-status[data-adopted]')+'?.textContent.includes("当前采用")'))
    await click('左侧版本',dialog+' .canvas-iteration-side button')
    await clickSelector(dialog+' .canvas-iteration-thumbnails li:last-child button.output-card-preview')
    await wait(query(dialog+' .canvas-iteration-pane:first-child .canvas-iteration-pane-label strong')+'?.textContent==="v'+version+'"','left comparison switched independently')
    await click('右侧版本',dialog+' .canvas-iteration-side button')
    await clickSelector(dialog+' .canvas-iteration-thumbnails li:first-child button.output-card-preview')
    await wait(query(dialog+' .canvas-iteration-pane:last-child .canvas-iteration-version-status')+'?.textContent.includes("当前采用")','adopted right comparison')
    assert.equal(await evaluate('Boolean('+query(dialog+' .canvas-iteration-adopt button')+')'),false)
    await clickSelector(dialog+' .canvas-iteration-thumbnails li:last-child button.output-card-preview')
    await wait(query(dialog+' .canvas-iteration-pane:last-child .canvas-iteration-pane-label strong')+'?.textContent==="v'+version+'"','right comparison restored')
    const actualBase=await evaluate(query(dialog+' .canvas-output-prompt')+'.textContent')
    assert.ok(actualBase.includes('基于 v1'))
    await click('左侧版本',dialog+' .canvas-iteration-side button')
    await clickSelector(dialog+' .canvas-iteration-thumbnails li:first-child button.output-card-preview')
    await click('右侧版本',dialog+' .canvas-iteration-side button')
    await chrome.capture('iteration-version-comparison',evidence,dialog)
    await chrome.activate('采用此版本 · v'+version)
    await wait('!'+query(dialog),'iteration adopted')
  }
  async function runInPlace(item){
    const {document}=await readCanvas()
    return request(outputPath+'/'+item.id+'/executions',{version:1,action:'generate',expectedCanvasRevision:document.revision})
  }
  async function openOutputEditor(id){
    await chrome.activate('编辑 Workflow','.canvas-workflow-library-actions button[data-canvas-workflow-graph]')
    const editor='.workflow-canvas-editor'
    await wait('Boolean('+query(editor)+')','bound Workflow editor opened')
    await clickSelector(editor+' [data-graph-node="'+id+'"] button.workflow-graph-node')
    await wait('Boolean('+query(editor+' .workflow-node-inspector')+')','Output selected in Workflow editor')
    return editor
  }

  try {
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false})
    await call('Page.addScriptToEvaluateOnNewDocument',{source:`window.phaseCTrace=[];
      for(const type of ['pointerdown','pointermove','pointerup','gotpointercapture','lostpointercapture'])
        window.addEventListener(type,event=>{
          const anchor=event.target.closest?.('[data-connection-anchor-id]');
          if(type==='pointermove'&&!event.buttons&&!anchor)return;
          window.phaseCTrace.push([type,event.buttons,event.clientX,event.clientY,anchor?.dataset.connectionAnchorSide??null]);
          if(window.phaseCTrace.length>25)window.phaseCTrace.shift();
        },true);`})
    await navigate(origin+'/?mode=server')
    await type('.server-form input[autocomplete=username]',email)
    await type('input[type=password]',password)
    await click('登录')
    await openCanvas()
    await openWorkflowPanel()
    await zoomTo70()
    if(previewRatios){
      const prompt=await add('Input'), picture=await add('Output','Image')
      await place(picture.objectId,430,340)
      await place(prompt.id,40,340)
      const [wireId]=await connect(prompt.id,picture.objectId,'right','left')
      await edit(prompt.id,original)
      await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:2})
      await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:2})
      await waitServer(async()=>(await graph((await output(picture.id)).definitionId)).nodes
        .some(item=>item.parameters?.text===original),'connected prompt persisted')
      async function assertCompactRoundControl(selector){
        const [buttonWidth,buttonHeight,iconWidth,iconHeight,leftWidth,leftIconWidth,radius]=await evaluate(`(()=>{
          const button=${query(selector)}
          const icon=button.querySelector('svg')
          const left=${query(node(picture.objectId)+' .workflow-node-icon')}
          return [button.offsetWidth,button.offsetHeight,parseFloat(getComputedStyle(icon).width),
            parseFloat(getComputedStyle(icon).height),left.offsetWidth,parseFloat(getComputedStyle(left.querySelector('svg')).width),
            getComputedStyle(button).borderTopLeftRadius]
        })()`)
        assert.equal(buttonWidth,buttonHeight)
        assert.ok(buttonWidth<=leftWidth&&iconWidth<=leftIconWidth&&iconHeight<=leftIconWidth)
        assert.equal(radius,'50%')
      }
      await t.test('A failed first generation offers a visible retry on the same Output',async()=>{
        await wait(`Boolean(${query(node(picture.objectId)+' button[aria-label="生成"] svg.lucide-play')})`,'first generation play icon')
        await assertCompactRoundControl(node(picture.objectId)+' button[aria-label="生成"]')
        rejectNextImage=true
        await button(picture.objectId,'生成')
        await waitServer(async()=>(await output(picture.id)).executionState==='failed','initial generation failed')
        const retry=query(node(picture.objectId)+' button[aria-label="重试生成"]')
        await wait(`${retry}?.textContent.trim()==="重试生成"`,'visible failure retry')
        assert.equal((await history(picture.id)).length,0)
      })
      const img=preview(picture.objectId)+' img'
      const cases=[
        {label:'original 3:2',width:48,height:32},
        {label:'square',ratio:'1:1',width:1024,height:1024},
        {label:'landscape',ratio:'16:9',width:1024,height:576},
        {label:'portrait',ratio:'9:16',width:576,height:1024},
        {label:'ultrawide',ratio:'21:9',width:1024,height:439},
        {label:'tall custom',ratio:'1:4',width:256,height:1024},
      ]
      for(const [index,item] of cases.entries()){
        await t.test(item.label,async()=>{
          const {document}=await readCanvas()
          await request(outputPath+'/'+picture.id+'/executions',{
            version:1,action:'generate',expectedCanvasRevision:document.revision,
            ...(item.ratio&&{aspectRatio:item.ratio,imageSize:'1024x1024'}),
          })
          const generated=await waitServer(async()=>{
            const status=await output(picture.id)
            return status.executionState==='completed'&&(await history(picture.id))
              .find(value=>value.version===index+1&&value.outputId===status.currentOutputId)
          },'committed image '+item.label)
          // The fixture submits via HTTP so it can reuse the same Output for every ratio.
          await evaluate('window.dispatchEvent(new Event("focus"))')
          const content=await request(projectPath+'/workflows/executions/'+generated.executionId+'/outputs/'+generated.outputId+'/content')
          if(!item.ratio)assert.equal(content.content,generatedImage.toString('base64'))
          await wait(query(img)+`?.naturalWidth===${item.width}&&`+query(img)+`?.naturalHeight===${item.height}`,
            'decoded image dimensions for '+item.label)
          const layout=await evaluate(`(()=>{
            const image=${query(img)}
            return {
              bounds:image.getBoundingClientRect().toJSON(),
              preview:image.closest('.output-card-preview').getBoundingClientRect().toJSON(),
              card:image.closest('.canvas-managed-output').getBoundingClientRect().toJSON(),
              objectFit:getComputedStyle(image).objectFit,
            }
          })()`)
          const {bounds,preview:frame,card,objectFit}=layout
          assert.equal(objectFit,'contain')
          const settings=node(picture.objectId)+' .canvas-output-locked-setting'
          const labels=await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(settings)}),element=>element.textContent.trim())`)
          assert.deepEqual(labels,[item.ratio??'3:2',item.ratio?'1K':'48 px'])
          assert.equal(await evaluate(`${query(node(picture.objectId)+' [role="combobox"][aria-label="图片比例"]')}?.disabled`),true)
          assert.ok(bounds.width>0&&bounds.height>0,JSON.stringify(layout))
          assert.ok(Math.abs(bounds.height-bounds.width*item.height/item.width)<1,JSON.stringify(layout))
          assert.ok(bounds.left>=frame.left-1&&bounds.right<=frame.right+1&&bounds.top>=frame.top-1&&
            bounds.bottom<=frame.bottom+1&&bounds.bottom<=card.bottom+1,JSON.stringify(layout))
        })
      }
      await t.test('Image iteration switches from play to stop while the new version generates',async()=>{
        await wait(query(node(picture.objectId)+' button[aria-label="重新生成"]')+'?.textContent.trim()==="重新生成"','visible regeneration action')
        await button(picture.objectId,'迭代版本')
        const dialog='.canvas-output-continue-dialog'
        await wait(`Boolean(${query(dialog+' button[aria-label="生成迭代版本"] svg.lucide-play')})`,'iteration start icon')
        await type(dialog+' textarea',instruction)
        await chrome.activate('生成迭代版本',dialog+' button[aria-label="生成迭代版本"]')
        try{
          await waitServer(()=>Boolean(releaseIteration),'image iteration is running')
          await wait(`Boolean(${query(dialog+' button[aria-label="停止生成"] svg.lucide-square')})`,'iteration stop icon')
          await assertCompactRoundControl(dialog+' button[aria-label="停止生成"]')
          const spinner=query(dialog+' .canvas-iteration-placeholder .generation-spinner')
          await wait(`Boolean(${spinner})&&getComputedStyle(${spinner}).animationName==="generation-spin"`,'spinner animates in the iteration pane')
          await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
          await wait(`getComputedStyle(${spinner}).animationName==="none"`,'reduced motion keeps the indicator static')
        }finally{
          releaseIteration?.()
          await call('Emulation.setEmulatedMedia',{features:[]})
        }
        await wait(`!${query(dialog+' .canvas-iteration-placeholder .generation-spinner')}`,'spinner disappears when iteration completes')
        await wait(query(dialog+' button[aria-label="预览v7"]')+'!==null','new version displayed')
        await click('关闭',dialog+' button',true)
      })
      await t.test('Switching to Image and back keeps the original wire and updates its target port',async()=>{
        const wire=query(edge(prompt.id,picture.objectId))
        await selectType(prompt.id,'输入类型','Image')
        await wait(wire+`?.dataset.toPort==="reference"&&! `+wire+'?.dataset.invalid','wire retargeted to reference')
        assert.equal(await evaluate(wire+'.dataset.edgeId'),wireId)
        await selectType(prompt.id,'输入类型','Text')
        await wait(wire+`?.dataset.toPort==="prompt"&&! `+wire+'?.dataset.invalid','wire retargeted to prompt')
        assert.equal(await evaluate(wire+'.dataset.edgeId'),wireId)
      })
      await t.test('Output hover outline follows the card radius below and above 100% zoom',async()=>{
        await chrome.activate('Input','[data-canvas-label-id="'+prompt.id+'"] button')
        const zoom='input[aria-label="画布缩放百分比"]'
        const outline='.canvas-selection-outline.is-hovered:not(.is-selected)[data-workflow-output]'
        const card=node(picture.objectId)+' .workflow-output-node'
        for(const scale of [0.7,1.5]){
          await clickSelector(zoom)
          await evaluate(query(zoom)+'.select()')
          await call('Input.insertText',{text:String(scale*100)})
          await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
          await wait(`new DOMMatrix(getComputedStyle(document.querySelector(".canvas-world")).transform).a===${scale}`,'zoom applied')
          const layer=await rect('.canvas-layer-item[aria-pressed="false"]')
          await mouse('mouseMoved',layer.x+layer.w/2,layer.y+layer.h/2)
          await wait('Boolean('+query(outline)+')','hover outline visible')
          const [outlineRadius,cardRadius]=await evaluate(`[${query(outline)},${query(card)}].map(element=>parseFloat(getComputedStyle(element).borderTopRightRadius))`)
          assert.ok(Math.abs(outlineRadius-cardRadius*scale)<0.01)
        }
      })
      await t.test('Regeneration prepares an editable Output without starting a job',async()=>{
        const current=await output(picture.id)
        const count=chrome.requests.filter(entry=>entry.path.endsWith('/executions')).length
        await button(picture.objectId,'重新生成')
        const draft=await waitServer(async()=>(await readOutputs()).find(item=>item.id!==picture.id),'regeneration draft created')
        assert.equal(draft.lastExecutionId,null)
        assert.equal(draft.currentVersion,null)
        assert.equal(draft.typeLocked,false)
        assert.equal((await output(picture.id)).currentOutputId,current.currentOutputId)
        assert.equal(chrome.requests.filter(entry=>entry.path.endsWith('/executions')).length,count)
        await wait(`Boolean(${query(node(draft.objectId)+' button[aria-label="生成"] svg.lucide-play')})`,'draft exposes start')
        const ratio=query(node(draft.objectId)+' [role="combobox"][aria-label="图片比例"]')
        await wait(`Boolean(${ratio})&&!${ratio}.disabled`,'draft ratio remains editable')
        await wait(`Boolean(${query('[data-canvas-label-id="'+draft.objectId+'"].is-selected')})`,'new Output selected')
      })
      assert.deepEqual(chrome.errors,[])
      return
    }
    if(requireMedia){
      const prompt=await add('Input'), picture=await add('Output','Image')
      await edit(prompt.id,original)
      await place(picture.objectId,430,340)
      await place(prompt.id,40,340)
      assert.deepEqual((await connect(prompt.id,picture.objectId,'right','left')).slice(1),['text','prompt','right','left'])
      await button(picture.objectId,'生成')
      const image=await result(picture,1)
      const outputRoute=projectPath+'/workflows/executions/'+image.executionId+'/outputs/'+image.outputId
      const content=await request(outputRoute+'/content')
      assert.equal(content.mediaType,'image/png')
      assert.equal(content.content,generatedImage.toString('base64'))
      await wait(query(preview(picture.objectId)+' img')+'?.naturalWidth>0','decoded Image Output preview')

      const save=node(picture.objectId)+' button[aria-label="保存为新资产"]'
      const bounds=await rect(node(picture.objectId))
      await evaluate('document.activeElement.blur()')
      await mouse('mouseMoved',5,5)
      await wait('getComputedStyle('+query(save)+').opacity==="0"','Image save hidden at rest')
      await mouse('mouseMoved',bounds.x+20,bounds.y+20)
      await wait('getComputedStyle('+query(save)+').opacity==="1"','Image save revealed on hover')
      await chrome.capture('image-output-hover',evidence,node(picture.objectId))
      await clickSelector(save)
      const dialog='.output-card-promotion-dialog'
      const name='Workflow 图片资产'
      await type(dialog+' input',name)
      await click('保存',dialog+' button[type="submit"]')
      const viewAsset=node(picture.objectId)+' button[aria-label="查看资产"]'
      await wait('!'+query(dialog)+'&&Boolean('+query(viewAsset)+')','Image asset save confirmed')
      const {assetId}=await request(outputRoute+'/promote')
      assert.ok(assetId)
      const {asset,versions}=await request(projectPath+'/assets/'+assetId)
      assert.equal(asset.name,name)
      assert.equal(asset.type,'image')
      assert.equal(versions.length,1)
      const [version]=versions
      assert.equal(version.versionNumber,1)
      const {materials}=await request(projectPath+'/assets/'+assetId+'/versions/'+version.id+'/materials')
      assert.equal(materials.length,1)
      assert.equal(materials[0].snapshot.sha256,createHash('sha256').update(generatedImage).digest('hex'))
      await clickSelector(viewAsset)
      await wait(query('.server-asset-detail .server-asset-metadata dd')+'?.textContent==='+JSON.stringify(name),'saved Image opened in Assets')
      await wait(query('[aria-label="素材版本"]')+'?.textContent.trim()==="v1"','fixed Asset version v1 selected')
      await clickSelector('.server-linked-preview')
      await wait(query('.server-material-preview img')+'?.naturalWidth===48&&'+query('.server-material-preview img')+'?.naturalHeight===32',
        'saved Asset preview decodes to the generated dimensions')
      await chrome.capture('image-asset-opened',evidence,'.server-material-preview')
      assert.deepEqual(chrome.errors,[])
      return
    }
    const A=await add('Input'), B=await add('Output')
    await renameLayer(A.id,'文本输入')
    await renameLayer(B.objectId,'生成文本')
    await edit(A.id,original)
    await selectType(B.objectId,'生成结果类型','Image')
    await waitServer(async()=>(await output(B.id)).generationType==='image','unlocked Output Image')
    await t.test('Image Output ratio and quality use the card dropdowns',async()=>{
      const ratioControl=node(B.objectId)+' [aria-label="图片比例"]'
      const qualityControl=node(B.objectId)+' [aria-label="图片清晰度"]'
      await clickSelector(ratioControl)
      await click('16:9','[role="option"]',true)
      await wait(query(ratioControl)+'?.textContent.includes("16:9")','Output image ratio selected')
      await clickSelector(qualityControl)
      await click('4K','[role="option"]',true)
      await wait(query(qualityControl)+'?.textContent.includes("4K")','Output image quality selected')
    })
    await t.test('D1 Workflow editor saves managed Image resolution and reopens the pinned revision',async()=>{
      const before=await graph(B.definitionId)
      const priorOutput=await output(B.id)
      const editor=await openOutputEditor(B.nodeId)
      const size=editor+' [aria-label="分辨率"]'
      await clickSelector(size)
      await click('2K','[role="option"]',true)
      await click('保存到画布',editor+' button')
      await wait('!'+query(editor),'Image Output editor saved')
      const after=await graph(B.definitionId)
      const changed=after.nodes.find(node=>node.id===B.nodeId)
      assert.equal(after.revision,before.revision+1)
      assert.equal(changed.registryVersion,before.nodes.find(node=>node.id===B.nodeId).registryVersion)
      assert.match(changed.registryVersion,/-canvas-output-v1$/)
      assert.equal(changed.parameters.size,'2048x2048')
      assert.deepEqual(await graph(B.definitionId+'?revision='+before.revision),before)
      assert.deepEqual(await output(B.id),{...priorOutput,definitionRevision:after.revision,imageDefaults:{resolutionSelection:true,size:"2048x2048"}})
      await openOutputEditor(B.nodeId)
      await wait(query(size)+'?.textContent.includes("2K")','saved Image resolution restored on reopen')
      await click('取消',editor+' button')
      await wait('!'+query(editor),'Workflow editor closed')
    })
    await selectType(B.objectId,'生成结果类型','Text')
    await waitServer(async()=>(await output(B.id)).generationType==='text','unlocked Output Text')
    await place(B.objectId,430,340)
    await place(A.id,40,340)
    const horizontal=await connect(A.id,B.objectId,'right','left')
    assert.deepEqual(horizontal.slice(1),['text','prompt','right','left'])

    await selectType(A.id,'输入类型','Image')
    const invalid=edge(A.id,B.objectId)+'[data-invalid="true"]'
    await wait('Boolean('+query(invalid)+')','existing connection retained and marked incompatible')
    assert.equal(await evaluate(query(invalid)+'.dataset.edgeId'),horizontal[0])
    const generate=node(B.objectId)+' button'
    assert.equal(await evaluate('Boolean('+query(node(B.objectId)+' .canvas-managed-output-reveal')+')'),false)
    assert.ok(await evaluate('Array.from(document.querySelectorAll('+JSON.stringify(generate)+')).find(e=>e.getAttribute("aria-label")==="生成").disabled'))
    const image=node(A.id)+' img[alt="输入图片"]'
    const drop=await rect(node(A.id)+' .canvas-workflow-input-drop')
    assert.ok(Math.abs(drop.h-drop.w)<1,'image upload is square')
    await upload(A.id,imageFile,16)
    await upload(A.id,replacementFile,18)
    await button(A.id,'资产库')
    await click('reference.png','[aria-label="选择图片资产"] button')
    await wait(query(image)+'?.naturalWidth===16','existing AssetVersion picked and previewed')
    await chrome.capture('phase-c-input-image',evidence,node(A.id))
    await selectType(A.id,'输入类型','Text')
    const textField=node(A.id)+' textarea'
    await wait(query(textField)+'?.value==='+JSON.stringify(original),'Text restored')
    assert.equal(await evaluate(query(textField)+'?.offsetHeight'),112)
    await chrome.capture('phase-c-input-text',evidence,node(A.id))
    assert.equal(await evaluate(query(edge(A.id,B.objectId))+'.dataset.edgeId'),horizontal[0])
    await wait(query(edge(A.id,B.objectId))+'&&!'+query(edge(A.id,B.objectId))+'.dataset.invalid','edge revalidates after input type change')
    await edit(A.id,'Reject fixture request')
    await button(B.objectId,'生成')
    await waitServer(async()=>(await output(B.id)).executionState==='failed','rejected fixture status')
    assert.equal((await output(B.id)).typeLocked,false)
    assert.equal((await history(B.id)).length,0)
    await edit(A.id,original)
    await button(B.objectId,'重试生成')
    const b1=await result(B,1), base1=calls.at(-1).text
    const saveAsset=node(B.objectId)+' button[aria-label="保存为资产"]'
    const outputRect=await rect(node(B.objectId))
    await evaluate('document.activeElement.blur()')
    await mouse('mouseMoved',5,5)
    await wait('getComputedStyle('+query(saveAsset)+').opacity==="0"','asset action hidden at rest')
    await mouse('mouseMoved',outputRect.x+20,outputRect.y+20)
    await wait('getComputedStyle('+query(saveAsset)+').opacity==="1"','asset action revealed on hover')
    await chrome.capture('phase-c-output-hover',evidence,node(B.objectId))
    await mouse('mouseMoved',5,5)
    await chrome.activate('保存为资产',saveAsset)
    const saveDialog='.canvas-text-promotion-dialog'
    await wait(query(saveDialog+' h2')+'?.textContent==="保存为资产"','asset dialog opens from keyboard')
    await chrome.activate('取消',saveDialog+' button')
    await wait('!'+query(saveDialog)+'&&document.activeElement==='+query(saveAsset),'closing restores focus to the save action')
    const actions=node(B.objectId)+' .workflow-output-actions > button'
    const actionCenters=await evaluate('[...document.querySelectorAll('+JSON.stringify(actions)+')].map(button=>{const rect=button.getBoundingClientRect();return rect.y+rect.height/2})')
    assert.equal(actionCenters.length,2)
    assert.ok(Math.max(...actionCenters)-Math.min(...actionCenters)<1,'result actions share one row')
    assert.equal(calls.at(-1).prompt,original)
    assert.equal((await output(B.id)).typeLocked,true)
    assert.ok(!await evaluate('Boolean('+query(node(B.objectId)+' [aria-label="生成结果类型"]')+')'))
    const lockedEditor=await openOutputEditor(B.nodeId)
    await wait(query(lockedEditor+' .workflow-node-fields')+'?.textContent.includes("Text · 已锁定")','locked Text Output in Workflow editor')
    assert.ok(!await evaluate('Boolean('+query(lockedEditor+' [aria-label="节点类型"]')+')'))
    await click('取消',lockedEditor+' button')
    await wait('!'+query(lockedEditor),'locked editor closed')

    await place(A.id,430,28)
    const vertical=await wait('(()=>{const e='+query(edge(A.id,B.objectId))+';return e?.dataset.sourceSide==="bottom"&&e.dataset.targetSide==="top"&&[e.dataset.edgeId,e.dataset.fromPort,e.dataset.toPort]})()','edge after vertical move')
    assert.deepEqual(vertical,horizontal.slice(0,3))
    await place(A.id,40,340)
    const C=await add('Input')
    await edit(C.id,instruction)
    await place(C.id,430,28)
    const mixed=await connect(C.id,B.objectId,'bottom','top')
    assert.deepEqual(mixed.slice(1),['text','prompt','bottom','top'])
    assert.equal((await graph(B.definitionId)).edges.filter(e=>e.to.nodeId===B.nodeId).length,2)
    await chrome.capture('phase-c-mixed-ports',evidence,'.canvas-world')
    await iterate(B.objectId,instruction,2)
    const b2=await result(B,2), base2=calls.at(-1).text
    assert.deepEqual((await history(B.id)).map(item=>item.version),[2,1])
    assert.notEqual(b2.outputId,b1.outputId)
    assert.ok(calls.at(-1).prompt.includes(base1)&&calls.at(-1).prompt.includes(instruction))
    await clickSelector('[data-canvas-label-id="'+B.objectId+'"] button')
    await chrome.activate('创建分支','.canvas-selection-toolbar button[aria-label="创建分支"]')
    await click('文本 Output','.canvas-output-picker [role=menuitem]')
    const D=await waitServer(async()=>(await readOutputs()).find(item=>item.id!==B.id),'independent branch D')
    await button(D.objectId,'生成')
    const d1=await result(D,1)
    assert.ok(calls.at(-1).prompt.includes(base2))
    assert.equal((await output(B.id)).currentOutputId,b2.outputId)
    const branch=(await graph(B.definitionId)).edges.find(e=>e.from.nodeId===B.nodeId&&e.to.nodeId===D.nodeId)
    assert.deepEqual([branch.relationType,branch.from.portId,branch.to.portId],['data','text','prompt'])
    await chrome.capture('phase-c-mixed-and-branch',evidence,'.canvas-world')

    await clickSelector(node(B.objectId)+' button[aria-label="查看结果历史"]')
    const dialog='.canvas-output-history-dialog'
    await wait('document.querySelectorAll("'+dialog+' li").length===2','two immutable history items')
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("'+dialog+' .canvas-output-history-entry > span")).map(e=>e.textContent)'),['v2','v1'])
    const dispatchCount=calls.length
    await chrome.activate('采用此版本',dialog+' li:last-child .canvas-output-history-entry button[aria-pressed]')
    await waitServer(async()=>(await output(B.id)).currentOutputId===b1.outputId,'persisted B v1 selection')
    await chrome.activate('关闭',dialog+' header button')
    await wait('Boolean('+query(node(D.objectId)+' .canvas-managed-output-updated')+')','downstream hint')
    assert.equal((await output(D.id)).currentOutputId,d1.outputId)
    assert.equal(calls.length,dispatchCount)
    await runInPlace(D)
    await result(D,2)
    assert.equal(calls.length,dispatchCount+1)
    assert.ok(calls.at(-1).prompt.includes(base1))

    await reloadCanvas()
    for(const id of [B.objectId,D.objectId])await wait('Boolean('+query(preview(id))+')','committed result after reopen')
    assert.equal((await output(B.id)).currentOutputId,b1.outputId)
    assert.equal((await output(D.id)).sourcesUpdated,false)
    assert.equal((await history(D.id)).length,2)
    assert.deepEqual((await graph(B.definitionId)).edges.filter(e=>e.to.nodeId===B.nodeId).map(e=>e.id),[horizontal[0],mixed[0]])
    await wait('Boolean('+query(edge(B.objectId,D.objectId)+'[data-edge-id="'+branch.id+'"]')+')','same Data branch after reopen')
    await selectType(A.id,'输入类型','Image')
    await wait(query(image)+'?.naturalWidth===16','Image restored after reopen')
    await selectType(A.id,'输入类型','Text')
    await wait(query(textField)+'?.value==='+JSON.stringify(original),'Text restored after reopen')
    await chrome.capture('phase-c-reopened',evidence,'.canvas-world')
    await t.test('D2 saved Text Input flags only direct dependents until an explicit run',async()=>{
      const hint=id=>node(id)+' .canvas-managed-output-updated'
      const changed='A: a bright dawn behind the lighthouse.'
      const submissions=()=>chrome.requests.filter(item=>item.path.startsWith(outputPath+'/')&&item.path.endsWith('/executions')).length
      const resultText=async(id,text)=>{
        const dialog='.artifact-reader[role="dialog"]'
        await chrome.activate('预览结果',preview(id)+' .output-card-preview')
        await wait(query(dialog+' [aria-label="完整正文"]')+'?.textContent==='+JSON.stringify(text),'current committed text')
        await click('关闭',dialog+' header button')
        await wait('!'+query(dialog),'result preview closed')
      }

      // Establish current results that consumed the complete graph before editing a direct Input.
      await runInPlace(B)
      const b3=await result(B,3), textB3=calls.at(-1).text
      await runInPlace(D)
      const d3=await result(D,3), textD3=calls.at(-1).text
      assert.equal((await output(B.id)).sourcesUpdated,false)
      assert.equal((await output(D.id)).sourcesUpdated,false)
      const editedNodeId=(await readCanvas()).objects.find(item=>item.id===A.id).content.workflowBinding.nodeId
      async function persistInput(text){
        const current=await graph(B.definitionId)
        const {document}=await readCanvas()
        await request(canvasPath+'/workflows/'+B.definitionId,{
          schemaVersion:2,name:current.name,expectedRevision:current.revision,expectedCanvasRevision:document.revision,
          nodes:current.nodes.map(item=>item.id===editedNodeId?{...item,parameters:{text}}:item),edges:current.edges,
        },'PATCH')
        await reloadCanvas()
      }
      const incoming=(await graph(B.definitionId)).edges.filter(item=>item.relationType==='data'&&item.to.nodeId===D.nodeId)
      assert.ok(!incoming.some(item=>item.from.nodeId===editedNodeId))
      const draftCalls=calls.length, draftSubmissions=submissions()

      await persistInput(changed)
      await wait(query(hint(B.objectId))+'?.textContent.includes("上游 Input 已更新")','edited Text Input marks B')
      const staleB=await output(B.id), sameD=await output(D.id)
      assert.equal(staleB.sourcesUpdated,true)
      assert.equal(staleB.currentOutputId,b3.outputId)
      assert.equal(staleB.lastExecutionId,b3.executionId)
      assert.equal(sameD.sourcesUpdated,false)
      assert.equal(sameD.currentOutputId,d3.outputId)
      assert.equal(sameD.lastExecutionId,d3.executionId)
      assert.ok(!await evaluate('Boolean('+query(hint(D.objectId))+')'))
      await resultText(B.objectId,textB3)
      await resultText(D.objectId,textD3)
      assert.equal(calls.length,draftCalls)
      assert.equal(submissions(),draftSubmissions)

      await reloadCanvas()
      await wait('Boolean('+query(hint(B.objectId))+')','pending Text Input change restored after reload')
      await wait(query(textField)+'?.value==='+JSON.stringify(changed),'updated Text Input restored after reload')
      await resultText(B.objectId,textB3)
      await resultText(D.objectId,textD3)
      await chrome.capture('phase-d2-text-input-updated',evidence,node(B.objectId))
      assert.equal(calls.length,draftCalls)
      assert.equal(submissions(),draftSubmissions)

      await persistInput(original)
      await wait('!'+query(hint(B.objectId)),'restoring original Text Input clears B status')
      assert.equal((await output(B.id)).sourcesUpdated,false)
      await persistInput(changed)
      await wait('Boolean('+query(hint(B.objectId))+')','changed Text Input marks B again')
      assert.equal(calls.length,draftCalls)
      assert.equal(submissions(),draftSubmissions)
      await button(B.objectId,'重新生成')
      const rerun=await waitServer(async()=>(await readOutputs()).find(item=>item.id!==B.id&&item.id!==D.id),'new Output created')
      assert.equal(rerun.lastExecutionId,null)
      assert.equal(calls.length,draftCalls)
      await button(rerun.objectId,'生成')
      const b4=await result(rerun,1)
      assert.notEqual(b4.outputId,b3.outputId)
      assert.equal(calls.length,draftCalls+1)
      assert.equal(submissions(),draftSubmissions+1)
      assert.ok(calls.at(-1).prompt.includes(changed))
      assert.equal((await output(rerun.id)).sourcesUpdated,false)
      assert.equal((await output(B.id)).currentOutputId,b3.outputId)
      assert.equal((await output(D.id)).currentOutputId,d3.outputId)
      assert.deepEqual((await history(B.id)).find(item=>item.version===3),b3)
    })
    await t.test('390px can reopen committed Results and the same DAG',async()=>{
      const left='.canvas-left-panel', right='.canvas-side:not(.closed)'
      if(!await evaluate('Boolean('+query(right)+')'))await clickSelector('button[title="展开属性"]')
      if(!await evaluate('Boolean('+query(left)+')'))await clickSelector('button[aria-controls="canvas-layers"]')
      await wait('Boolean('+query(left)+')&&Boolean('+query(right)+')','desktop left and right panels open')
      await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
      await wait('!'+query(left)+'&&Boolean('+query(right)+')','narrow resize keeps the canvas visible beside the inspector')
      await reloadCanvas()
      await wait('Boolean('+query(preview(B.objectId))+')&&Boolean('+query(preview(D.objectId))+')','selected result previews on narrow canvas')
      await wait('Boolean('+query(edge(B.objectId,D.objectId)+'[data-edge-id="'+branch.id+'"]')+')','same branch on narrow canvas')
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
    })
    await t.test('iteration failure and unresolved result preserve read-only comparison',async()=>{
      await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false})
      await reloadCanvas()
      await button(B.objectId,'迭代版本')
      const dialog='.canvas-output-continue-dialog'
      const prompt=dialog+' textarea'
      const prior=(await output(B.id)).currentOutputId
      await type(prompt,'Reject fixture request')
      await chrome.activate('生成迭代版本',dialog+' button[type=submit]')
      await waitServer(async()=>(await output(B.id)).executionState==='failed','iteration failed')
      await wait(query(dialog+' [role=alert]')+'?.textContent.length>0','iteration failure shown')
      await evaluate(query(prompt)+'.focus();'+query(prompt)+'.select()')
      await call('Input.insertText',{text:'Uncertain fixture request'})
      await chrome.activate('生成迭代版本',dialog+' button[type=submit]')
      await waitServer(async()=>(await output(B.id)).executionState==='outcome_unknown','unresolved iteration')
      await wait(query(dialog+' button[type=submit]')+'?.disabled','unresolved iteration submission disabled')
      const count=calls.length
      await chrome.activate('关闭',dialog+' header button')
      await button(B.objectId,'迭代版本')
      await click('左侧版本',dialog+' .canvas-iteration-side button')
      await clickSelector(dialog+' .canvas-iteration-thumbnails li:first-child button')
      await wait('Boolean('+query(dialog+' .canvas-iteration-pane:first-child .output-card-preview')+')','history remains available')
      await chrome.activate('预览版本',dialog+' .canvas-iteration-pane:first-child .output-card-preview')
      await wait('document.querySelectorAll("[role=dialog]").length===2','preview remains available')
      await click('关闭','.artifact-reader header button')
      await wait('document.querySelectorAll("[role=dialog]").length===1','preview closed')
      assert.equal((await output(B.id)).currentOutputId,prior)
      assert.equal(calls.length,count)
      await chrome.capture('iteration-unresolved-comparison',evidence,dialog)
      await chrome.activate('关闭',dialog+' header button')
      await reloadCanvas()
      await button(B.objectId,'迭代版本')
      await wait(query(dialog+' button[type=submit]')+'?.disabled','unresolved status restored')
      assert.equal((await output(B.id)).currentOutputId,prior)
    })
    assert.deepEqual(chrome.errors,[])
  } catch (error) {
    await chrome.capture('phase-c-failed',evidence,'.canvas-world').catch(()=>{})
    const alerts=await evaluate('Array.from(document.querySelectorAll("[role=alert]")).map(e=>e.textContent)').catch(()=>[])
    if(alerts.length)t.diagnostic(JSON.stringify(alerts))
    const pointers=await evaluate('window.phaseCTrace').catch(()=>undefined)
    if(pointers?.length)t.diagnostic(JSON.stringify(pointers))
    throw error
  }
})
