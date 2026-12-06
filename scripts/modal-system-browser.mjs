// FORGE_MODAL_FIXTURE_DATABASE must point to an empty, disposable loopback database.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer as createVite} from 'vite'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool, migratePostgres} from '../server/src/persistence/postgres.ts'
import {openChrome, openProjectList, openTextWorkflowEditor} from './lib/workflow-fixture-chrome.mjs'

import {checkRunOutputCard, checkComposition, checkLongConfirmation, checkOutputReader, checkIteration, checkProjectDeletion, checkImageFill} from './lib/modal-review-browser.mjs'

const url = new URL(process.env.FORGE_MODAL_FIXTURE_DATABASE)
assert.equal(url.hostname,'127.0.0.1')
assert.match(url.pathname,/^\/forge_modal_fixture_[a-f0-9]+$/)
const pool = createPostgresPool(url.href)
let api, vite, browser
try {
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects,null)
  await migratePostgres(pool)
  process.env.FORGE_WORKFLOW_TEXT_ENABLED='true'
  process.env.FORGE_AGENT_RUNTIME_ENABLED='false'
  const corsOrigins = new Set()
  api = createForgeServer({environment:'test', corsOrigins, apiOnly:true, registrationEnabled:true, maxBodyBytes:65536,
    sessionTtlSeconds:3600, sessionIdleSeconds:1800, loginFailureLimit:5, loginFailureWindowSeconds:60}, pool, {projectId:null,provider:{
      async generateText(){return {text:'# Fixture output\n\n## Details',requestId:randomUUID(),usage:{inputTokens:2,outputTokens:4,totalTokens:6}}}
    }})
  api.listen(0,'127.0.0.1')
  await once(api,'listening')
  const target = 'http://127.0.0.1:'+api.address().port
  const materialId=randomUUID()
  const imageFixture={name:'modal-test-image',configureServer(server) {
    server.middlewares.use((request,response,next)=>{
      if (!request.url?.includes('/storage/materials/'+materialId+'/preview?')) return next()
      response.setHeader('content-type','application/json')
      response.end(JSON.stringify({data:{state:'ready',expiresIn:600,url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XWf8AAAAASUVORK5CYII='},error:null,meta:{}}))
    })
  }}
  vite = await createVite({plugins:[imageFixture],server:{host:'127.0.0.1',port:0,hmr:false,watch:null,proxy:{'/api/v1':{target}}}})
  await vite.listen()
  const origin = new URL(vite.resolvedUrls.local[0]).origin
  corsOrigins.add(origin)
  const registration = await fetch(target+'/api/v1/auth/register',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({email:`modal-${randomUUID()}@example.test`,password:randomUUID(),displayName:'Modal fixture'})})
  assert.equal(registration.status,201)
  browser = await openChrome()
  const {call, evaluate, wait, click, clickSelector} = browser
  await call('Network.setCookies',{cookies:registration.headers.getSetCookie().map(cookie=>{
    const [name,value] = cookie.split(';')[0].split('=')
    return {name,value,url:origin}
  })})
  const escape = async () => {
    for (const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  }
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false})
  await browser.navigate(origin+'/')
  await wait('!!document.querySelector(".server-global-nav")','Workspace loaded')
  await openProjectList(browser)
  for (const [width,height] of [[390,844],[1280,800]]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
    await click('新建项目','.workspace-page-heading button')
    await wait('!!document.querySelector(".forge-modal-footer button")','New Project')
    assert.ok(await evaluate(`(() => {
      const modal=document.querySelector('.forge-modal'), bounds=modal.getBoundingClientRect()
      const regions=['.forge-modal-header','.forge-modal-body','.forge-modal-footer']
      return modal.dataset.modalDepth==='0' && bounds.left>=0 && bounds.right<=innerWidth && bounds.bottom<=innerHeight &&
        modal.scrollWidth<=modal.clientWidth+1 && regions.every(selector=>{
          const element=modal.querySelector(selector),rect=element.getBoundingClientRect()
          return rect.height>0 && rect.top>=bounds.top && rect.bottom<=bounds.bottom && element.scrollWidth<=element.clientWidth+1
        })
    })()`), 'Header, body and footer fit '+width+'×'+height)
    if (width===390) await escape()
  }
  await browser.type('.forge-modal input','Modal fixture')
  await click('创建项目','.forge-modal-footer button')
  await wait('!document.querySelector(".forge-modal")','Project created')
  await openProjectList(browser)
  await click('Modal fixture','button.workspace-project-tile',true)
  await wait('!!document.querySelector(".canvas-topbar")','Canvas')
  const route=await wait("new URLSearchParams(location.search).get('canvas') && location.href",'project canvas route')
  const params=new URL(route).searchParams, projectId=params.get('project')
  await checkImageFill(browser,pool,materialId,projectId,params.get('canvas'))
  if (!await evaluate('document.querySelector(".canvas-inspector-tabs")?.getClientRects().length')) {
    await clickSelector('button[title="展开属性"]')
  }
  await wait('document.querySelector(".canvas-inspector-tabs")?.getClientRects().length','Canvas inspector')
  await click('Workflow','.canvas-inspector-tabs button')
  await openTextWorkflowEditor(browser)
  await browser.type('.workflow-canvas-editor textarea[aria-label="Text 输入"]','Modal layering')
  await clickSelector('.workflow-canvas-editor button[aria-label="在右侧添加节点"]')
  await click('Output · 文本','[role=menuitem]')
  const deleteOutput='.workflow-canvas-editor button[aria-label="删除 Output"]'
  const removeOutput=async()=>{await click('Output','.workflow-canvas-editor button.workflow-graph-node');await clickSelector('.workflow-canvas-editor button[aria-label^="删除节点"]:not(:disabled)')}
  await removeOutput()
  await wait('!!document.querySelector(".undo-toast")','Workflow node deletion offers undo')
  await click('撤销','.undo-toast button')
  await wait(`!!document.querySelector('${deleteOutput}') && !document.querySelector('.undo-toast')`,'Workflow deletion undo restores node')
  await removeOutput()
  await browser.type('.workflow-canvas-editor textarea[aria-label="Text 输入"]','Edited after deletion')
  await wait('!document.querySelector(".undo-toast")','Workflow later edit invalidates deletion notice')
  await clickSelector('.workflow-canvas-editor button[aria-label="撤销"]')
  await clickSelector('.workflow-canvas-editor button[aria-label="撤销"]')
  await wait(`!!document.querySelector('${deleteOutput}')`,'Workflow history still restores deletion')
  await removeOutput()
  await clickSelector('.workflow-canvas-editor button[aria-label="撤销"]')
  await wait(`!!document.querySelector('${deleteOutput}') && !document.querySelector('.undo-toast')`,'Workflow toolbar undo invalidates deletion notice')
  await clickSelector('.workflow-canvas-editor [role=combobox]')
  await wait('!!document.querySelector("[role=listbox]")','Select opened')
  assert.ok(await evaluate('Number(getComputedStyle(document.querySelector("[role=listbox]")).zIndex)>Number(getComputedStyle(document.querySelector(".forge-modal")).zIndex)'))
  await escape()
  await clickSelector('[data-workflow-cancel]')
  await wait(`document.activeElement.closest('[role=alertdialog][data-modal-depth="1"]') && document.activeElement.textContent==='取消'`,
    'Nested discard confirmation received focus')
  assert.ok(await evaluate(`(() => {
    const parent=document.querySelector('.forge-modal[data-modal-depth="0"]'), child=document.querySelector('.forge-modal[data-modal-depth="1"]')
    return Number(getComputedStyle(child).zIndex)>Number(getComputedStyle(parent).zIndex)
  })()`))
  await escape()
  await wait('!document.querySelector("[role=alertdialog]") && !!document.querySelector(".workflow-canvas-editor")','Escape dismissed only the nested confirmation')
  await clickSelector('[data-workflow-cancel]')
  await click('放弃修改','.danger-confirmation button')
  await wait('!document.querySelector(".forge-modal")','Editor dismissed')

  await checkIteration(browser,escape)
  await checkRunOutputCard(browser,escape,origin,projectId)
  await checkProjectDeletion(browser,origin,projectId)
  // Depth fixture owns its document: background project purge must not unmount or steal focus from it.
  await browser.navigate(origin+'/scripts/fixtures/modal-depth.html')
  await wait('typeof window.unmountDepthFixture==="function"','isolated depth fixture loaded')
  await checkComposition(browser,escape)
  await checkLongConfirmation(browser)
  await checkOutputReader(browser,escape)
  for (const level of [1,2,3]) {
    await click('Open level '+level)
    const panel='.forge-modal[data-modal-depth="'+(level-1)+'"]'
    await clickSelector(panel+' [role=combobox]')
    assert.ok(await evaluate(`Number(getComputedStyle(document.querySelector('[role=listbox]')).zIndex)>
      Number(getComputedStyle(document.querySelector('${panel}')).zIndex)`))
    await escape()
  }
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.forge-modal')].map(el=>Number(getComputedStyle(el).zIndex))`),
    await evaluate(`[0,1,2].map(depth=>Number(getComputedStyle(document.documentElement).getPropertyValue('--layer-modal'))+depth*10+1)`))
  const top='.forge-modal[data-modal-depth="2"]'
  await click('Start',top+' button')
  await escape()
  await call('Input.dispatchMouseEvent',{type:'mousePressed',x:3,y:3,button:'left',clickCount:1})
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:3,y:3,button:'left',clickCount:1})
  assert.ok(await evaluate(`document.querySelector('${top}[aria-busy=true] .forge-modal-close')?.disabled`))
  await click('Finish',top+' button')
  await wait(`document.querySelector('${top}')?.getAttribute('aria-busy')==='false' &&
    !document.querySelector('${top} .forge-modal-close')?.disabled`, 'Level 3 finished and dismissible')
  await escape()
  try {
    await wait('document.querySelectorAll(".forge-modal").length===2 && document.activeElement.textContent==="Open level 3"','Level 3 closed and focus restored')
  } catch(error) {
    console.error('Depth dismissal state',await evaluate(`({focus:document.activeElement?.outerHTML,panels:[...document.querySelectorAll('.forge-modal')].map(panel=>({depth:panel.dataset.modalDepth,busy:panel.getAttribute('aria-busy')})),closes:[...document.querySelectorAll('output')].map(output=>[output.getAttribute('aria-label'),output.textContent])})`))
    throw error
  }
  await escape()
  await wait('document.querySelectorAll(".forge-modal").length===1','Level 2 closed')
  await escape()
  await evaluate('window.unmountDepthFixture()')
  assert.deepEqual(browser.errors,[])
  console.log('PASS IME and first-focus Escape preserve the parent draft; Run Detail nests, dismisses and saves an Output card')
  console.log('PASS image-fill selection, scrollable confirmation, viewport fullscreen, detached heading collection, iteration layout, three-level reader and project deletion focus')
  console.log('PASS New Project at 390×844 and 1280×800, modal Select, three nested portal levels, busy guard, Escape isolation and focus restoration')
} finally {
  await browser?.close()
  await vite?.close()
  if (api) {
    api.closeAllConnections()
    await new Promise(resolve=>api.close(resolve))
    await api.waitForWorkerShutdown()
  }
  await pool.end()
}
