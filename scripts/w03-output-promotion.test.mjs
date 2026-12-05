import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import test from 'node:test'
import {createForgeServer} from '../server/src/index.ts'
import {createPostgresPool,migratePostgres,withTransaction} from '../server/src/persistence/postgres.ts'
import {openChrome,openProjectList,openTextWorkflowEditor,saveTextWorkflowEditor} from './lib/workflow-fixture-chrome.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

const database=process.env.FORGE_W03_FIXTURE_DATABASE
const evidence=process.env.FORGE_W03_EVIDENCE_DIR
const password='W03-Fixture-Password-2026!'
const bodyText=number=>`合成叙事 ${number}\n固定版本 Café`

test('W03 promotes the selected committed Text Output through the normal Server', {skip:!database,timeout:150000},async t=>{
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname,/^\/forge_w03_fixture_[a-f0-9]{16}$/)
  assert.equal(process.env.NODE_ENV,'test')
  assert.ok(!process.env.TOKENBOX_LLM_API_KEY&&!process.env.TOKENBOX_IMAGE_API_KEY&&!process.env.FORGE_S3_ENDPOINT)
  const pool=createPostgresPool(database)
  const corsOrigins=new Set()
  const heldGenerations=[]
  const heldActive=new Set()
  let calls=0,origin,server
  async function stop(){
    if(!server)return
    const current=server
    server=undefined
    await new Promise(resolve=>{current.close(resolve);current.closeAllConnections()})
  }
  t.after(async()=>{for(const held of [...heldGenerations,...heldActive])held.release.resolve();await stop();await pool.end()})
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects,null)
  await migratePostgres(pool)
  process.env.FORGE_WORKFLOW_TEXT_ENABLED='true'
  process.env.FORGE_AGENT_RUNTIME_ENABLED='false'
  async function start(port=0){
    server=createForgeServer({environment:'test',corsOrigins,maxBodyBytes:262144,apiOnly:false,sessionTtlSeconds:3600,
      sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60},
    pool,{projectId:null,provider:{async generateText(){
      const number=++calls
      const held=heldGenerations.shift()
      if(held){heldActive.add(held);held.started.resolve(number);try{await held.release.promise}finally{heldActive.delete(held)}}
      return {text:bodyText(number),requestId:`w03-fixture-${number}`,usage:{inputTokens:2,outputTokens:5,totalTokens:7}}
    }}})
    server.listen(port,'127.0.0.1')
    await once(server,'listening')
    origin=`http://127.0.0.1:${server.address().port}`
    corsOrigins.add(origin)
  }
  await start()
  async function request(path,{actor,body,method=body?'POST':'GET',key=randomUUID(),status=200}={}){
    const response=await fetch(origin+path,{method,headers:{origin,connection:'close','content-type':'application/json',
      ...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrfToken}:{}),'idempotency-key':key},body:body?JSON.stringify(body):undefined})
    const envelope=await response.json()
    assert.equal(response.status,status,JSON.stringify(envelope.error))
    return {data:envelope.data,cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')}
  }
  async function account(){
    const email=`w03-${randomUUID()}@example.test`
    const result=await request('/api/v1/auth/register',{status:201,body:{displayName:'W03 Fixture',email,password}})
    return {...result.data,cookie:result.cookie,email}
  }
  const root=id=>`/api/v1/projects/${id}`
  async function readOutput(projectId,runId,actor){
    const path=root(projectId)+`/workflows/executions/${runId}`
    const detail=(await request(path,{actor})).data
    const generator=detail.definition.nodes.find(item=>item.type==='ai.text.generate@1')
    const node=detail.nodes.find(item=>item.nodeId===generator.id)
    const outputs=(await request(path+'/outputs',{actor})).data
    const slot=outputs.items.find(row=>row.nodeRunId===node.id).slots.find(item=>item.dataType==='text@1')
    assert.ok(slot.simulation)
    const outputPath=path+'/outputs/'+slot.outputId
    const {value}=(await request(outputPath+'/content',{actor})).data
    return {slot,node,value,outputPath,completedAt:detail.execution.completedAt}
  }
  async function assertAsset(projectId,target,source,actor){
    const base=root(projectId)+`/assets/${target.assetId}`
    const {asset}=(await request(base,{actor})).data
    assert.equal(asset.type,'text')
    const {version}=(await request(base+`/versions/${target.versionId}`,{actor})).data
    const {materials}=(await request(base+`/versions/${target.versionId}/materials`,{actor})).data
    assert.equal(materials.length,1)
    assert.equal(version.material.id,materials[0].material_id)
    assert.equal(materials[0].snapshot.content,source.value)
    assert.equal(materials[0].snapshot.sha256,createHash('sha256').update(source.value).digest('hex'))
    assert.ok(materials[0].snapshot.mock)
    const ref=(await pool.query("SELECT payload FROM material_references WHERE project_id=$1 AND owner_type='asset_version' AND owner_id=$2",
      [projectId,target.versionId])).rows[0].payload
    assert.equal(ref.outputId,source.slot.outputId)
    assert.equal(ref.nodeRunId,source.node.id)
    assert.equal(version.source.workflowExecutionId,ref.executionId)
    return {asset,version,material:materials[0].snapshot,ref}
  }

  await t.test('official source verification, idempotency, fixed version, and scoped authorization',async()=>{
    const owner=await account(),intruder=await account(),projectId=randomUUID()
    const created=(await request('/api/v1/canvas-drafts/'+projectId,{actor:owner,body:{expectedRevision:0,prompt:'单独的 API 测试'},status:201})).data
    const command={definitionId:created.definitionId,definitionRevision:1,expectedCanvasRevision:created.canvas.document.revision,
      scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
    const runPath=root(projectId)+`/canvases/${projectId}/workflow-executions`
    async function run(){
      await request(runPath+'/preflight',{actor:owner,body:command})
      const {executionId}=(await request(runPath,{actor:owner,body:command,status:202})).data
      await until(async()=>((await request(root(projectId)+`/workflows/executions/${executionId}`,{actor:owner})).data.execution.status==='succeeded'),'committed Text Run')
      return {executionId,...await readOutput(projectId,executionId,owner)}
    }
    const first=await run(),latest=await run()
    assert.notEqual(first.value,latest.value)
    const route=first.outputPath+'/promote',body={outputId:first.slot.outputId,name:'历史文本资产'}
    const key=randomUUID()
    await request(route,{body,key,status:401})
    await request(route,{actor:intruder,body,key,status:404})
    await request(root(projectId)+`/workflows/executions/${first.executionId}/outputs/${latest.slot.outputId}/promote`,
      {actor:owner,body:{...body,outputId:latest.slot.outputId},status:404})
    await request(first.outputPath.replace(first.slot.outputId,'absent')+'/promote',
      {actor:owner,body:{...body,outputId:'absent'},status:404})
    await request(route,{actor:owner,body:{...body,name:' '},status:422})
    assert.equal((await request(root(projectId)+'/assets',{actor:owner})).data.assets.length,0)
    const [a,b]=await Promise.all([1,2].map(()=>request(route,{actor:owner,body,key,status:201})))
    assert.deepEqual(a.data,b.data)
    const target={assetId:a.data.asset.id,versionId:a.data.version.id}
    assert.equal((await request(root(projectId)+'/assets',{actor:owner})).data.assets.length,1)
    const {data:{assets:[asset]}}=await request(root(projectId)+'/assets?paged=true',{actor:owner})
    assert.deepEqual([asset.type,asset.currentVersionId,asset.materialMediaType,asset.materialMock],
      ['text',target.versionId,'text/plain',true])
    const fixed=await assertAsset(projectId,target,first,owner)
    assert.equal(fixed.ref.executionId,first.executionId)
    await request(root(projectId)+`/assets/${target.assetId}/versions/${target.versionId}`,{actor:intruder,status:404})
    await assert.rejects(pool.query('UPDATE asset_versions SET payload=payload WHERE id=$1',[target.versionId]),/immutable/)
    const corrupt=await run()
    // In this disposable database only, simulate unreadable source bytes after a successful commit.
    await withTransaction(pool,async({client})=>{
      await client.query('SET LOCAL session_replication_role = replica')
      await client.query("UPDATE workflow_node_attempts SET outputs='{}' WHERE node_run_id=$1",[corrupt.node.id])
    })
    await request(corrupt.outputPath+'/content',{actor:owner,status:422})
    await request(corrupt.outputPath+'/promote',{actor:owner,body:{...body,outputId:corrupt.slot.outputId},status:422})
    assert.equal((await request(root(projectId)+'/assets',{actor:owner})).data.assets.length,1)
    const port=server.address().port
    await stop()
    await start(port)
    assert.deepEqual(await assertAsset(projectId,target,first,owner),fixed)
    assert.deepEqual((await request(route,{actor:owner,body,key,status:201})).data,a.data)
    assert.equal((await request(first.outputPath+'/content',{actor:owner})).data.value,first.value)
  })

  if(process.env.FORGE_W03_BROWSER!=='true')return
  for(const width of [1440,390])await t.test(`Chrome ${width}px, historic result, lost response and fixed asset after refresh`,async()=>{
    const browser=await openChrome()
    try{
      const {call,evaluate,wait,click,clickSelector,activate,type,requests,errors}=browser
      await call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
        const original=window.fetch
        window.fetch=async (url,init)=>{
          const response=await original(url,init)
          if(window.dropPromotionAck&&init?.method==='POST'&&String(url).endsWith('/promote')){
            window.dropPromotionAck=false
            if(response.ok)throw new TypeError('Fixture loses committed Promotion ACK')
          }
          return response
        }
      })()`})
      const actor=await account()
      // The profile is created for this viewport and starts without any session cookies.
      await call('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:1000,deviceScaleFactor:1,mobile:false})
      await browser.navigate(origin+'/?mode=server')
      await type('.server-form input[autocomplete=username]',actor.email)
      await type('input[type=password]',password)
      await click('登录')
      await wait('document.querySelector(".server-context-trigger")?.textContent.includes("My First Project")','ready workbench')
      await openProjectList(browser)
      await activate('即兴创作')
      const openWorkflow=async()=>{
        await wait('Boolean(document.querySelector(".canvas-direct-status"))','Canvas opened')
        if(!await evaluate('Boolean(document.querySelector(".canvas-inspector-tabs")?.getClientRects().length)'))
          await clickSelector('button[title="展开属性"]')
        await click('Workflow','.canvas-inspector-tabs button')
      }
      await openWorkflow()
      await openTextWorkflowEditor(browser)
      await clickSelector('.workflow-canvas-editor .workflow-create-save input')
      await evaluate('document.querySelector(".workflow-canvas-editor .workflow-create-save input").select()')
      await call('Input.insertText',{text:'文本生成'})
      await saveTextWorkflowEditor(browser,'W03 浏览器合成提示','文本生成')
      if(width===390&&await evaluate(`!!document.querySelector(${JSON.stringify('button[title="收起属性"]')})`))await clickSelector('button[title="收起属性"]')
      const [{id:projectId}]=await until(async()=>{
        const {drafts}=(await request('/api/v1/canvas-drafts',{actor})).data
        return drafts.length&&drafts
      },'saved private project scope')
      async function rawPointer(label,selector){
        const lookup=selector?`[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&!e.disabled)`:
          `[...document.querySelectorAll('.canvas-managed-output button')].find(e=>e.textContent.trim()===${JSON.stringify(label)}&&!e.disabled)`
        const horizontal=await evaluate(`(()=>{const e=${lookup},bar=e?.closest('.canvas-topbar');if(!bar)return null;const r=e.getBoundingClientRect(),b=bar.getBoundingClientRect();return r.right>innerWidth||r.left<0?{x:Math.max(20,Math.min(innerWidth-20,b.x+b.width/2)),y:b.y+b.height/2,delta:r.right>innerWidth?r.right-innerWidth+24:r.left-24,before:bar.scrollLeft}:null})()`)
        if(horizontal){
          await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:horizontal.x,y:horizontal.y,deltaX:horizontal.delta,deltaY:0})
          await wait(`document.querySelector('.canvas-topbar').scrollLeft!==${horizontal.before}`,'real horizontal toolbar wheel')
          console.log('W03 real toolbar wheel',width,label)
        }
        const probe=await wait(`(()=>{const e=${lookup};if(!e)return null;const r=e.getBoundingClientRect();
          const x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
          return r.width>0&&r.height>0&&r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&e.contains(hit)?{x,y,rect:{x:r.x,y:r.y,width:r.width,height:r.height}}:null})()`,'unobscured full-rect pointer: '+label)
        await call('Input.dispatchMouseEvent',{type:'mousePressed',x:probe.x,y:probe.y,button:'left',clickCount:1})
        await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:probe.x,y:probe.y,button:'left',clickCount:1})
        console.log('W03 real pointer no-scroll',width,label,JSON.stringify(probe.rect))
      }
      async function fitOutput(){
        await openWorkflow()
        await rawPointer('定位 Workflow','button[aria-label="定位 Workflow"]')
        await new Promise(resolve=>setTimeout(resolve,400))
        if(width===390&&await evaluate(`!!document.querySelector(${JSON.stringify('button[title="收起属性"]')})`))await rawPointer('收起属性','button[title="收起属性"]')
      }
      async function pointerOutput(label,selector){
        if(!selector?.includes('dialog')&&width===390&&await evaluate(`!!document.querySelector(${JSON.stringify('button[title="收起属性"]')})`))await rawPointer('收起属性','button[title="收起属性"]')
        await rawPointer(label,selector)
      }
      const camera=()=>evaluate('document.querySelector(".canvas-world").style.transform')
      async function pan(){
        const point=await evaluate(`(()=>{
          const board=document.querySelector('.canvas-stage-scroll'),r=board.getBoundingClientRect()
          for(const [x,y] of Array.from({length:80},(_,i)=>[30+(i%8)*Math.max(25,(innerWidth-60)/8),200+Math.floor(i/8)*45])){
            const hit=document.elementFromPoint(x,y)
            if(x>r.left&&x<r.right&&y>r.top&&y<r.bottom&&board.contains(hit)&&!hit.closest('.canvas-object,button,input,textarea,.canvas-side,.canvas-left-panel'))return {x,y}
          }return null
        })()`)
        assert.ok(point,'blank Canvas pan target')
        const before=await camera()
        await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'middle',buttons:4,clickCount:1})
        await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+45,y:point.y+35,button:'middle',buttons:4})
        await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x+45,y:point.y+35,button:'middle',buttons:0,clickCount:1})
        await wait(`document.querySelector('.canvas-world').style.transform!==${JSON.stringify(before)}`,'real user pan')
        return camera()
      }
      await fitOutput()
      let firstGeneration=true
      const run=async()=>{
        const expected=bodyText(calls+1)
        const held=firstGeneration?{started:Promise.withResolvers(),release:Promise.withResolvers()}:null
        if(held)heldGenerations.push(held)
        const continuing=await evaluate(`!!document.querySelector(${JSON.stringify('.canvas-managed-output button[aria-label="重新生成"]')})`)
        if(continuing){
          await pointerOutput('迭代版本')
          await browser.type('.canvas-output-continue-dialog textarea','生成第二个合成版本')
          await pointerOutput('生成迭代版本','.canvas-output-continue-dialog button[aria-label="生成迭代版本"]')
        }else {await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');await pointerOutput('生成','.canvas-managed-output button[aria-label="生成"]')}
        if(held){
          await held.started.promise
          const panned=await pan()
          held.release.resolve()
          await wait(`!!document.querySelector('.canvas-managed-output [aria-label="当前采用版本 1"]')`,'published first result without script scrolling')
          await new Promise(resolve=>setTimeout(resolve,500))
          const published=await camera()
          console.log('W03 late result camera',width,JSON.stringify({panned,published}))
          assert.equal(published,panned,'late result must not steal the user viewport')
          firstGeneration=false
          await fitOutput()
        }
        if(continuing){
          await wait(`[...document.querySelectorAll('.canvas-output-continue-dialog .output-card-excerpt')].some(e=>e.textContent===${JSON.stringify(expected)})`,'second committed Run')
          await click('采用此版本 · v2','.canvas-output-continue-dialog button')
          await wait(`!document.querySelector('.canvas-output-continue-dialog')`,'adopted second Run')
        }
        await wait(`[...document.querySelectorAll('.canvas-managed-output .output-card-excerpt')].some(preview=>preview.textContent===${JSON.stringify(expected)})`,'committed Text without scripted scrolling')
        const route=requests.filter(request=>/\/workflow-outputs\/[^/]+\/executions$/.test(request.path)).at(-1).path
        const collection=route.split('/').slice(0,-2).join('/')
        return evaluate(`fetch(${JSON.stringify(collection)}).then(response=>response.json()).then(value=>value.data.items.find(item=>item.id===${JSON.stringify(route.split('/').at(-2))}).lastExecutionId)`)
      }
      const firstId=await run()
      const secondId=await run()
      assert.notEqual(firstId,secondId)
      assert.deepEqual((await request(root(projectId)+'/assets',{actor})).data.assets,[])
      const first=await readOutput(projectId,firstId,actor)
      await pointerOutput('查看结果历史','.canvas-managed-output button[aria-label="查看结果历史"]')
      await wait('document.querySelectorAll(".canvas-output-history-dialog .canvas-output-history-entry").length===2','both Runs')
      await click('采用此版本','.canvas-output-history-dialog button')
      await clickSelector('.canvas-output-history-dialog button[aria-label="关闭"]')
      await wait(`document.querySelector('.canvas-managed-output .output-card-excerpt')?.textContent===${JSON.stringify(first.value)}`,'historical result')
      await pointerOutput('保存为资产','.canvas-managed-output button[aria-label="保存为资产"]')
      await wait(`document.querySelector('.canvas-text-promotion-dialog')?.textContent.includes('文本生成')`,'asset save source metadata')
      for(let index=0;index<10;index++){
        const key={key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:index>=5?8:0}
        await call('Input.dispatchKeyEvent',{type:'keyDown',...key})
        await call('Input.dispatchKeyEvent',{type:'keyUp',...key})
        assert.ok(await evaluate(`(()=>{const dialog=document.querySelector('.canvas-text-promotion-dialog'),active=document.activeElement,r=active?.getBoundingClientRect();return dialog?.contains(active)&&r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`),'promotion dialog traps visible Tab/Shift+Tab focus')
      }
      const escape={key:'Escape',code:'Escape',windowsVirtualKeyCode:27}
      await call('Input.dispatchKeyEvent',{type:'keyDown',...escape});await call('Input.dispatchKeyEvent',{type:'keyUp',...escape})
      await wait(`!document.querySelector('.canvas-text-promotion-dialog')`,'promotion escaped')
      await wait(`document.activeElement===document.querySelector('.canvas-managed-output button[aria-label="保存为资产"]')`,'promotion focus restored to originating action')
      await pointerOutput('保存为资产','.canvas-managed-output button[aria-label="保存为资产"]')
      await wait(`document.querySelector('.canvas-text-promotion-dialog')?.textContent.includes('文本生成')`,'pinned source after keyboard traversal')
      console.log('W03 focus traversal',width,'Tab/ShiftTab containment, Escape and exact opener restoration')
      const source=await evaluate(`(() => {
        const dialog=document.querySelector('.canvas-text-promotion-dialog')
        const time=dialog.querySelector('time')
        const workflow=[...dialog.querySelectorAll('dt')].find(label=>label.textContent==='来源流程')
        return {text:dialog.innerText,workflow:workflow?.nextElementSibling?.textContent,
          completedAt:time?.dateTime,displayTime:time?.textContent}
      })()`)
      assert.doesNotMatch(source.text,/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)
      assert.equal(source.workflow,'文本生成')
      assert.ok(first.completedAt)
      assert.equal(source.completedAt,first.completedAt)
      assert.equal(source.displayTime,await evaluate(`new Date(${JSON.stringify(first.completedAt)}).toLocaleString('zh-CN')`))
      assert.ok(await evaluate('document.querySelector(".canvas-text-promotion-dialog").getBoundingClientRect().right<=innerWidth'))
      await browser.capture(width+'-dialog',evidence,'.canvas-text-promotion-dialog')
      await clickSelector('.canvas-text-promotion-dialog input')
      await evaluate('document.querySelector(".canvas-text-promotion-dialog input").select()')
      await call('Input.insertText',{text:`历史资产 ${width}`})
      const attempts=()=>requests.filter(r=>r.path===first.outputPath+'/promote')
      await evaluate('window.dropPromotionAck=true')
      await clickSelector('.canvas-text-promotion-dialog button[type=submit]')
      await wait('document.querySelector(".canvas-text-promotion-dialog [role=alert]")?.textContent.includes("保存未确认")','unconfirmed save')
      assert.equal(attempts().length,1)
      assert.equal((await request(root(projectId)+'/assets',{actor})).data.assets.length,1)
      await click('重试原命令','.canvas-text-promotion-dialog button')
      await wait('document.body.textContent.includes("资产保存成功")','confirmed Promotion')
      assert.equal(attempts().length,2)
      assert.ok(attempts()[0].key)
      assert.equal(attempts()[0].key,attempts()[1].key)
      await pointerOutput('查看资产','.canvas-managed-output button[aria-label="查看资产"]')
      await wait(`document.querySelector('.server-asset-detail')?.textContent.includes('历史资产 ${width}')`,'asset management detail')
      const target=await evaluate(`(() => {
        const q=new URLSearchParams(location.search)
        return {assetId:q.get('asset'),versionId:q.get('assetVersion')}
      })()`)
      assert.ok(target.assetId&&target.versionId)
      const fixed=await assertAsset(projectId,target,first,actor)
      assert.equal(fixed.ref.executionId,firstId)
      assert.equal(fixed.asset.name,`历史资产 ${width}`)
      await call('Page.reload',{ignoreCache:true})
      await wait(`performance.getEntriesByType('navigation')[0]?.type==='reload'&&
        document.querySelector('.server-asset-detail')?.textContent.includes('历史资产 ${width}')`,'fixed asset after refresh')
      assert.equal(await evaluate('new URLSearchParams(location.search).get("assetVersion")'),target.versionId)
      const materialDialog='[role="dialog"].artifact-reader'
      await clickSelector('.server-linked-preview')
      await wait(`document.querySelector(${JSON.stringify(materialDialog)})?.textContent.includes('复制完整内容')`,'asset Material reader')
      await call('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']})
      await click('复制完整内容',materialDialog+' button')
      await wait(`document.querySelector(${JSON.stringify(materialDialog)})?.textContent.includes('已复制完整内容')`,'copied exact Material')
      assert.equal(await evaluate('navigator.clipboard.readText()'),first.value)
      assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
      await browser.capture(width+'-asset-version',evidence,materialDialog)
      await clickSelector(materialDialog+' button[aria-label="关闭"]')
      await wait(`!document.querySelector(${JSON.stringify(materialDialog)})`,'Material preview closed')
      await click('返回画布')
      await openWorkflow()
      await fitOutput()
      await wait(`document.querySelector('.canvas-managed-output .output-card-excerpt')?.textContent===${JSON.stringify(first.value)}`,'historic Output preserved')
      await wait('document.querySelector(".canvas-managed-output")?.textContent.includes("资产保存成功")','confirmed version restored on Canvas')
      // Controlled real Worker responses: two independently published Outputs cannot steal an adjusted camera.
      const canvasApi=root(projectId)+'/canvases/'+projectId
      const originalOutput=(await request(canvasApi+'/workflow-outputs',{actor})).data.items[0]
      async function queuedBranch(){
        const current=(await request(canvasApi,{actor})).data
        const {outputInstanceId}=(await request(canvasApi+'/workflow-outputs/'+originalOutput.id+'/regeneration-draft',{actor,body:{version:1,expectedCanvasRevision:current.document.revision},status:201})).data
        return outputInstanceId
      }
      const targets=[await queuedBranch(),await queuedBranch()]
      const gates=targets.map(()=>({started:Promise.withResolvers(),release:Promise.withResolvers()}))
      heldGenerations.push(...gates)
      const runs=[]
      for(const target of targets){
        const current=(await request(canvasApi,{actor})).data
        runs.push((await request(canvasApi+'/workflow-outputs/'+target+'/executions',{actor,body:{version:1,action:'generate',expectedCanvasRevision:current.document.revision},status:202})).data.executionId)
      }
      await gates[0].started.promise
      await browser.reload()
      await wait(`document.querySelectorAll('.canvas-managed-output').length===3`,'three real Output instances after reload')
      console.log('W03 inspector geometry',width,await evaluate(`(()=>{const e=document.querySelector('button[title="收起属性"]');if(!e)return null;const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {rect:{x:r.x,y:r.y,w:r.width,h:r.height},hit:h?.outerHTML.slice(0,400)}})()`))
      if(width===390&&await evaluate(`!!document.querySelector(${JSON.stringify('button[title="收起属性"]')})`))await rawPointer('收起属性','button[title="收起属性"]')
      let adjusted=await pan()
      for(let index=0;index<gates.length;index++){
        await gates[index].started.promise
        gates[index].release.resolve()
        await until(async()=>((await request(root(projectId)+'/workflows/executions/'+runs[index],{actor})).data.execution.status==='succeeded'),'independent delayed Output publication')
        await wait(`document.querySelectorAll('.canvas-managed-output [aria-label="当前采用版本 1"]').length>=${index+2}`,'delayed Output observed without DOM scrolling')
        await new Promise(resolve=>setTimeout(resolve,300))
        assert.equal(await camera(),adjusted,'independent result cannot retake the camera')
        if(index===0)adjusted=await pan()
      }
      // A real SPA scope switch while the old scope has a pending response must also preserve the new camera.
      const detachedTarget=await queuedBranch(),detached={started:Promise.withResolvers(),release:Promise.withResolvers()}
      heldGenerations.push(detached)
      const current=(await request(canvasApi,{actor})).data
      const detachedRun=(await request(canvasApi+'/workflow-outputs/'+detachedTarget+'/executions',{actor,body:{version:1,action:'generate',expectedCanvasRevision:current.document.revision},status:202})).data.executionId
      await detached.started.promise
      await click('返回工作台')
      await wait(`!![...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='即兴创作')`,'workbench after SPA unmount')
      await click('即兴创作')
      await wait(`document.querySelector('.canvas-direct-status')?.textContent.includes('尚未保存')`,'new scope')
      if(width===390&&await evaluate(`!!document.querySelector(${JSON.stringify('button[title="收起属性"]')})`))await rawPointer('收起属性','button[title="收起属性"]')
      const newScope=await evaluate('location.href'),newCamera=await pan()
      detached.release.resolve()
      await until(async()=>((await request(root(projectId)+'/workflows/executions/'+detachedRun,{actor})).data.execution.status==='succeeded'),'old scope commits after unmount')
      await new Promise(resolve=>setTimeout(resolve,500))
      assert.equal(await camera(),newCamera);assert.equal(await evaluate('location.href'),newScope)
      assert.equal(await evaluate(`document.querySelectorAll('.canvas-managed-output').length`),0)
      console.log('W03 request-scoped viewport',width,'first response pan, two async Outputs, SPA unmount/scope switch preserved without scripted scrolling')
      console.log(`W03 Chrome ${width}: historical Output, original-key ACK recovery, fixed asset and Canvas return`)
      assert.deepEqual(errors,[])
    }catch(error){
      for(const held of [...heldGenerations.splice(0),...heldActive])held.release.resolve()
      console.error(error.stack)
      console.error(`Chrome W03 ${width}px state:`,await browser.evaluate('document.body.innerText.slice(-2500)').catch(error=>String(error)))
      throw error
    }finally{await browser.close()}
  })
})
