// Launch the prepared fixture server and Vite separately. This driver performs no database setup.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { once } from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'

const origin='http://127.0.0.1:4179'
const evidence=process.env.FORGE_D01_EVIDENCE_DIR
assert.ok(evidence,'Provide a new evidence directory.')
await mkdir(evidence,{recursive:true})
const profile=await mkdtemp(path.join(tmpdir(),'forge-d01-chrome-'))
const chrome=spawn(process.env.CHROME_BIN??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',[
  '--headless=new','--remote-debugging-port=0','--no-proxy-server','--host-resolver-rules=MAP host.docker.internal 127.0.0.1',
  ...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,'--window-size=1440,1080',origin+'/?mode=server',
],{stdio:['ignore','ignore','pipe']})
let socket
async function until(fn,label){
  for(let i=0;i<300;i++){const value=await fn();if(value)return value;await delay(150)}
  throw Error('Timed out: '+label)
}
try{
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Chrome did not start')),10000)
    chrome.stderr.on('data',value=>{
      const match=/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(String(value))
      if(match){clearTimeout(timer);resolve(match[1])}
    })
    chrome.once('error',reject)
  })
  const tab=await until(async()=>(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(tab=>tab.url.startsWith(origin)),'app tab')
  socket=new WebSocket(tab.webSocketDebuggerUrl)
  await once(socket,'open')
  let serial=0
  const calls=new Map()
  socket.addEventListener('message',event=>{
    const message=JSON.parse(event.data)
    const pending=calls.get(message.id)
    if(!pending)return
    calls.delete(message.id)
    if(message.error)pending.reject(Error(pending.method+': '+message.error.message))
    else pending.resolve(message.result)
  })
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++serial;calls.set(id,{resolve,reject,method});socket.send(JSON.stringify({id,method,params}))
  })
  const evaluate=async expression=>{
    const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
    return result.result.value
  }
  const waitFor=expression=>until(()=>evaluate(expression),expression)
  const click=async text=>{
    const find=`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled&&b.getClientRects().length)`
    await waitFor(`!!${find}`);await evaluate(`${find}.click()`)
  }
  const openWorkflow=async()=>{
    const tabs='document.querySelector(".canvas-inspector-tabs")'
    const toggle='[...document.querySelectorAll(".canvas-topbar button")].find(button=>button.title==="展开属性")'
    const button=`[...${tabs}?.querySelectorAll('button')??[]].find(item=>item.textContent.trim()==='Workflow')`
    await until(()=>evaluate(`(()=>{const button=${button};if(button?.getClientRects().length)return true;${toggle}?.click();return false})()`),'visible Canvas Workflow tab')
    await evaluate(`${button}.click()`)
  }
  const nativeValue=(selector,value)=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
  const choose=async(label,text)=>{
    const locate=`document.querySelector('button[aria-label='+JSON.stringify(${JSON.stringify(label)})+']')`
    await waitFor(`!!${locate}`)
    await evaluate(`${locate}.focus()`)
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    const option=`[...document.querySelectorAll('[role=option]')].find(o=>o.textContent.trim()===${JSON.stringify(text)})`
    await waitFor(`!!${option}`);await evaluate(`${option}.click()`)
  }
  const request=async(route,method='GET',body,key=crypto.randomUUID(),expected)=>{
    const result=await evaluate(`(async()=>{const csrf=decodeURIComponent(document.cookie.match(/(?:^|; )forge_csrf=([^;]+)/)?.[1]||'');
      const r=await fetch(${JSON.stringify('/api/v1'+route)},{method:${JSON.stringify(method)},headers:{'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':${JSON.stringify(key)}},body:${JSON.stringify(JSON.stringify(body))}});return{status:r.status,...await r.json()}})()`)
    const accepted=Array.isArray(expected)?expected.includes(result.status):expected===undefined?result.status<300:result.status===expected
    assert.ok(accepted,`${method} ${route}: ${JSON.stringify(result.error)}`)
    return Array.isArray(expected)?result:result.data
  }
  const shot=async name=>writeFile(path.join(evidence,name+'.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await waitFor("!!document.querySelector('.server-auth-card')")
  const registration=await request('/auth/register','POST',{email:`d01-${crypto.randomUUID()}@example.test`,displayName:'D01 Fixture',password:'Forge-D01-Test-Password-42!'})
  const project=(await request('/projects','POST',{name:`D01 Fixture ${Date.now()}`})).project
  const root=`/projects/${project.id}`
  if(process.env.FORGE_D03_E03_CHROME==='true'){
    const {checkProductionProposals}=await import('./lib/d03-e03-management-chrome.mjs')
    await checkProductionProposals({waitFor,evaluate,click,request,root,cdp,shot,project,registration})
  }else if(process.env.FORGE_D03_D_CHROME==='true'){
    const {checkProductionResults}=await import('./lib/d03-d-management-chrome.mjs')
    await checkProductionResults({waitFor,evaluate,click,nativeValue,request,root,cdp,shot,project,registration})
  }else if(process.env.FORGE_D03_C_CHROME==='true'){
    const {checkProductionBatches}=await import('./lib/d03-c-management-chrome.mjs')
    await checkProductionBatches({waitFor,evaluate,click,request,root,cdp,shot,project,registration})
  }else if(process.env.FORGE_D03_B_CHROME==='true'){
    const {checkProductionTaskExecution}=await import('./lib/d03-b-management-chrome.mjs')
    await checkProductionTaskExecution({waitFor,evaluate,click,request,root,cdp,shot,project,registration})
  }else{
  const canvas=await request(root+'/canvases','POST',{})
  const png=await sharp({create:{width:16,height:16,channels:3,background:'#f08a3c'}}).png().toBuffer()
  const multi=process.env.FORGE_D01_B02_BROWSER==='true'
  const b04=process.env.FORGE_D01_B04_BROWSER
  const p1=false
  const multiOutput=Boolean(b04)||process.env.FORGE_D01_B03_BROWSER==='true'
  const changeBoundTarget=multiOutput&&process.env.FORGE_D01_B03_KEEP_TARGET!=='true'
  const uploadImage=async(bytes,fileName,mediaType)=>{
    const upload=await request(root+'/storage/uploads','POST',{fileName,mediaType,sizeBytes:bytes.length})
    const uploadUrl=new URL(upload.uploadUrl)
    assert.equal(uploadUrl.origin,'http://host.docker.internal:49220')
    execFileSync('curl',['--noproxy','*','--silent','--fail','--connect-to','host.docker.internal:49220:127.0.0.1:49220','-X','PUT',
      ...Object.entries(upload.headers).flatMap(([name,value])=>['-H',`${name}: ${value}`]),'--data-binary','@-',uploadUrl.toString()],{input:bytes,stdio:['pipe','ignore','ignore']})
    const {material}=await request(root+`/storage/uploads/${upload.uploadId}/complete`,'POST',{})
    assert.ok(material?.materialId)
    return material
  }
  const material=await uploadImage(png,'Fixture reference.png','image/png')
  const jpeg=multi?await sharp({create:{width:17,height:16,channels:3,background:'#39c6d6'}}).jpeg().toBuffer():null
  const extra=jpeg?await uploadImage(jpeg,'Fixture second.jpg','image/jpeg'):null
  const extraId=crypto.randomUUID(),targetId=crypto.randomUUID()
  const sourceId=crypto.randomUUID(),textId=crypto.randomUUID()
  const route=root+'/canvases/'+canvas.id
  await request(route,'PATCH',{expectedRevision:canvas.revision,deleteIds:[],upsert:[{
    id:sourceId,kind:'image',projectId:project.id,documentId:canvas.id,position:{x:20,y:20},size:{width:80,height:80},
    content:{name:'Fixture reference',material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false}},
    references:[],source:{kind:'manual'},revision:1,
  },{
    id:textId,kind:'text',projectId:project.id,documentId:canvas.id,position:{x:20,y:460},size:{width:120,height:80},
    content:{name:'Fixture text',text:'Use the fixed text and image from the Canvas.'},references:[],source:{kind:'manual'},revision:1,
  },...(extra?[{
    id:extraId,kind:'image',projectId:project.id,documentId:canvas.id,position:{x:23,y:155},size:{width:80,height:80},
    content:{name:'Fixture second',material:{id:extra.materialId,uri:extra.uri,mediaType:extra.mediaType,mock:false}},
    references:[],source:{kind:'manual'},revision:1,
  }]:[]),...(multiOutput?[{
    id:targetId,kind:'image',projectId:project.id,documentId:canvas.id,position:{x:40,y:290},size:{width:88,height:88},
    content:{name:'Fixture target',material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false}},
    references:[],source:{kind:'manual'},revision:1,
  }]:[])]})
  const openCanvas=async()=>{
    if(await evaluate("!!document.querySelector('.canvas-workspace')"))return
    const selection=`forge-server-current-project:${registration.user.id}`
    await waitFor(`sessionStorage.getItem(${JSON.stringify(selection)})===${JSON.stringify(project.id)}`)
    await click('项目')
    const tile=`[...document.querySelectorAll('.workspace-project-tile')].find(e=>e.querySelector('strong')?.textContent===${JSON.stringify(project.name)})`
    await waitFor(`!!${tile}`)
    await evaluate(`${tile}.click()`)
    await waitFor("!!document.querySelector('.canvas-workspace')")
  }
  await evaluate(`sessionStorage.removeItem(${JSON.stringify(`forge-server-current-project:${registration.user.id}`)})`)
  await cdp('Page.reload')
  await openCanvas()
  await openWorkflow()
  await click('新建图像 Workflow')
  await nativeValue('[aria-label="编辑 Workflow"] input:not([type=checkbox])','D01 Fixture Graph')
  await nativeValue('[aria-label="编辑 Workflow"] textarea',b04==='rejected'?'D01 P1 fixture rejects this request.':'Match the uploaded fixture reference.')
  const b05Upload=process.env.FORGE_D01_B05_UPLOAD==='true'
  if(b05Upload){
    await choose('文本来源','Fixture text')
    const file=path.join(profile,'b05-chrome-input.png')
    await writeFile(file,png)
    const {root:document}=await cdp('DOM.getDocument',{depth:0})
    const {nodeId}=await cdp('DOM.querySelector',{nodeId:document.nodeId,selector:'input[aria-label="上传参考图"]'})
    assert.ok(nodeId)
    await cdp('DOM.setFileInputFiles',{nodeId,files:[file]})
    await waitFor("document.querySelector('button[aria-label=\"选择参考图\"]')?.textContent.includes('b05-chrome-input.png')")
  }else await choose('选择参考图','Fixture reference')
  if(multi){
    await click('添加参考图')
    await choose('选择参考图 2','Fixture second')
    await evaluate("document.querySelector('button[aria-label=\"上移参考图 2\"]').click()")
  }
  if(b04){
    await click('添加 AI Generate')
    if(['chain','cancel','kill'].includes(b04))await choose('AI Generate 2 参考来源','AI Generate 1 的结果')
  }
  if(multiOutput){
    await click('添加 Output')
    await choose('写回方式 2','绑定已有对象')
    await choose('选择输出目标 2','Fixture target')
    await click('添加 Output')
    await choose('写回方式 3','仅保留运行历史')
    if(b04){
      await choose('Output 3 生成来源','AI Generate 2')
      await choose('写回方式 3','自动创建')
    }
  }
  await evaluate("document.querySelectorAll('[aria-label=\"编辑 Workflow\"] input[type=checkbox]').forEach(el=>{if(!el.checked)el.click()})")
  await shot('01-configured')
  await click('保存 Workflow')
  await waitFor("document.querySelector('[aria-label=\"编辑 Workflow\"]')?.textContent.includes('已保存 v1')")
  const saved=await request(route)
  assert.equal(saved.objects.filter(object=>object.content?.workflowBinding).length,4+(multi?1:0)+(multiOutput?2:0)+(b04?1:0))
  const editButton=`[...document.querySelectorAll('[aria-label="编辑 Workflow"] button')].find(button=>!button.disabled&&button.textContent.startsWith('编辑 '))`
  const openEdit=()=>until(()=>evaluate(`(()=>{
    if(document.querySelector('[aria-label="编辑 Workflow"] input[type=checkbox]'))return true
    const candidate=${editButton}
    candidate?.click()
    return false
  })()`),'Workflow revision editor ready')
  const toggleFirstEdge=()=>evaluate("document.querySelector('[aria-label=\"编辑 Workflow\"] input[type=checkbox]').click()")
  await openEdit()
  await toggleFirstEdge()
  await click('保存新版本')
  await waitFor("document.querySelector('[aria-label=\"编辑 Workflow\"]')?.textContent.includes('已保存 v2')")
  await openEdit()
  assert.equal(await evaluate("document.querySelector('[aria-label=\"编辑 Workflow\"] input[type=checkbox]').checked"),false)
  await toggleFirstEdge()
  await click('保存新版本')
  await waitFor("document.querySelector('[aria-label=\"编辑 Workflow\"]')?.textContent.includes('已保存 v3')")
  await evaluate("document.querySelector('.canvas-execution summary').click()")
  await waitFor("document.querySelector('.canvas-execution [aria-label=\"执行 Workflow\"]')?.textContent.includes('v3')")
  await click('检查执行条件')
  await waitFor("document.querySelector('.canvas-execution')?.textContent.includes('检查通过')")
  let dispatch
  if(b04){
    const current=await request(route)
    const {workflowDefinitionId}=current.objects.find(object=>object.content?.workflowBinding).content.workflowBinding
    const preflight=await request(route+'/workflow-executions/preflight','POST',{
      definitionId:workflowDefinitionId,definitionRevision:3,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[],
      expectedCanvasRevision:current.document.revision,
    })
    dispatch=preflight.dispatch
    assert.equal(dispatch.generatorCount,2)
    assert.equal(dispatch.maximum,2)
    assert.equal(dispatch.media.find(item=>item.kind==='image').maximum,2)
    assert.equal(dispatch.mayPartiallyComplete,b04==='quota')
  }
  const startedAt=new Date().toISOString()
  await click('确认启动')
  const crashContainer=process.env.FORGE_D01_CRASH_CONTAINER
  if(b04){
    const {items:[entry]}=await until(async()=>{
      const history=await request(root+'/workflows/executions')
      return history.items.length&&history
    },'confirmed multi-generator Run')
    const runPath=root+`/workflows/executions/${entry.id}`
    if(b04==='kill'||b04==='cancel'){
      assert.equal(crashContainer,'forge-d01-b04-interrupt')
      await until(()=>{
        const log=execFileSync('docker',['logs','--since',startedAt,crashContainer],{encoding:'utf8',stdio:['ignore','pipe','ignore']})
        return log.includes('d01.fixture.edit')
      },'first provider dispatch checkpoint')
      if(b04==='kill'){
        execFileSync('docker',['kill','--signal','KILL',crashContainer],{stdio:'ignore'})
        const state=JSON.parse(execFileSync('docker',['inspect','--format','{{json .State}}',crashContainer],{encoding:'utf8'}))
        assert.equal(state.ExitCode,137)
        assert.equal(state.OOMKilled,false)
        execFileSync('docker',['start',crashContainer],{stdio:'ignore'})
        await until(async()=>{try{return (await fetch(origin+'/api/v1/health')).ok}catch{return false}},'replacement Worker API')
      }else{
        const detail=await request(runPath)
        await request(runPath+'/cancel','POST',{expectedRevision:detail.revision})
      }
    }
    const expected=['quota','rejected'].includes(b04)?'failed':['kill','cancel'].includes(b04)?'paused':'succeeded'
    const detail=await until(async()=>{
      const result=await request(runPath)
      return ['succeeded','failed','paused','cancelled'].includes(result.execution.status)&&result
    },'multi-generator terminal state')
    assert.equal(detail.execution.status,expected)
    const slots=(await request(runPath+'/outputs')).items.flatMap(item=>item.slots??[]).filter(slot=>slot.dataType==='material.image@1')
    assert.equal(slots.length,expected==='succeeded'?2:b04==='quota'?1:0)
    const endpoint=route+`/workflow-executions/${entry.id}/projection`
    const projection=await until(async()=>{
      const status=await request(endpoint)
      return status.items.length===3&&status.items.every(item=>item.status!=='pending')&&status
    },'independent projections')
    const statuses=projection.items
    if(expected==='succeeded'){
      assert.equal(statuses[0].outputId,statuses[1].outputId)
      assert.notEqual(statuses[0].outputId,statuses[2].outputId)
      assert.ok(statuses.every(status=>status.status==='projected'))
    }
    if(b04==='quota'){
      assert.ok(detail.nodes.some(node=>node.error==='dispatch_limit'))
      assert.equal(new Set(statuses.flatMap(item=>item.outputId?[item.outputId]:[])).size,1)
      assert.ok(statuses.some(item=>item.status==='projected'))
      assert.ok(statuses.some(item=>item.status==='unavailable'))
    }
    if(b04==='rejected')assert.equal(detail.nodes.filter(node=>node.error==='provider_rejected').length,2)
    if(expected==='paused'){
      assert.ok(detail.nodes.some(node=>node.error==='outcome_unknown'||node.status==='running'))
      assert.ok(statuses.every(item=>item.status==='unavailable'))
      await request(runPath+'/retry','POST',{expectedRevision:detail.revision,reuseSuccessfulOutputs:false},crypto.randomUUID(),409)
    }
    await evaluate(`sessionStorage.removeItem(${JSON.stringify(`forge-server-current-project:${registration.user.id}`)})`)
    await cdp('Page.reload')
    await openCanvas()
    await openWorkflow()
    await evaluate("document.querySelector('.canvas-execution summary').click()")
    await waitFor(`document.querySelector('.canvas-execution')?.textContent.includes(${JSON.stringify(entry.id)})`)
    if(expected==='succeeded'){
      await click('查看生成结果 2')
      await waitFor("document.querySelector('img[alt=\"生成结果 2\"]')?.naturalWidth>0")
    }else if(b04==='quota'){
      await waitFor("document.querySelector('[aria-label=\"Canvas Output 状态\"]')?.textContent.includes('部分完成')")
      await click('查看共享生成结果')
      await waitFor("document.querySelector('img[alt=\"共享生成结果\"]')?.naturalWidth>0")
    }
    let failureLocation
    if(p1&&['quota','rejected'].includes(b04)){
      const failed=detail.nodes.find(node=>node.error===(b04==='quota'?'dispatch_limit':'provider_rejected'))
      const reason=b04==='quota'?'项目派发额度已用完':'模型服务拒绝了请求'
      const row=`[...document.querySelectorAll('.execution-node')].find(row=>row.querySelector('code')?.textContent===${JSON.stringify(failed.nodeId)})`
      await waitFor(`!!${row}`)
      const info=await evaluate(`${row}.innerText`)
      assert.match(info,/AI Generate [12]/)
      assert.ok(info.includes(failed.nodeId)&&info.includes(reason))
      const summary=await evaluate("[...document.querySelectorAll('.execution-current > p')].find(p=>p.textContent.startsWith('已保留 '))?.textContent")
      assert.equal(summary,`已保留 ${detail.committedOutputCount} 份结果`)
      const bound=(await request(route)).objects.find(object=>object.content?.workflowBinding?.nodeId===failed.nodeId)
      assert.ok(bound)
      await evaluate(`[...${row}.querySelectorAll('button')].find(button=>button.textContent.trim()==='定位到画布').click()`)
      await waitFor(`document.activeElement?.getAttribute('data-canvas-object-id')===${JSON.stringify(bound.id)}&&document.activeElement?.getAttribute('aria-pressed')==='true'`)
      failureLocation={nodeId:failed.nodeId,canvasObjectId:bound.id,info,summary,committedOutputCount:detail.committedOutputCount,focused:true}
    }
    if(p1&&b04==='cancel')await waitFor("document.querySelector('.execution-current')?.textContent.includes('派发结果未知')")
    await shot('02-restored')
    await writeFile(path.join(evidence,'b04.json'),JSON.stringify({mode:b04,projectId:project.id,canvasId:canvas.id,
      executionId:entry.id,dispatch,definitionRevision:detail.execution.definitionRevision,status:expected,nodes:detail.nodes,
      outputIds:slots.map(slot=>slot.outputId),projections:statuses,refreshed:true,failureLocation},null,2)+'\n')
  }else{

  if(multi){
    const {items}=await until(async()=>{
      const history=await request(root+'/workflows/executions')
      return history.items.length&&history
    },'confirmed multi-reference Run')
    assert.equal(items[0].definitionRevision,3)
    await waitFor(`!!${editButton}`)
  await evaluate(`${editButton}.click()`)
    await waitFor("!!document.querySelector('button[aria-label=\"移除参考图 2\"]')")
    assert.equal(await evaluate("document.querySelector('button[aria-label=\"选择参考图\"]').textContent.trim()"),'Fixture second')
    await evaluate("document.querySelector('button[aria-label=\"移除参考图 2\"]').click()")
    await click('保存新版本')
    await waitFor("document.querySelector('[aria-label=\"编辑 Workflow\"]')?.textContent.includes('已保存 v4')")
    const fresh=await request(route)
    assert.equal(fresh.objects.filter(object=>object.content?.workflowBinding).length,4)
  }
  let crash
  if(crashContainer){
    assert.ok((multiOutput?['forge-d01-b03-crash']:['forge-d01-b01-crash','forge-d01-b04-b01']).includes(crashContainer))
    const checkpoint=await until(()=>{
      const logs=execFileSync('docker',['logs','--since',startedAt,crashContainer],{encoding:'utf8',stdio:['ignore','pipe','ignore']})
      return logs.split('\n').map(line=>{try{return JSON.parse(line)}catch{return null}})
        .find(line=>line?.event==='d01.fixture.before-projection'&&line.executionId)
    },'committed output before projection checkpoint')
    if(multiOutput){
      const before=await request(route+`/workflow-executions/${checkpoint.executionId}/projection`)
      assert.deepEqual(before.items.map(item=>item.status),['projected','pending','pending'])
      assert.equal(before.items[0].projectionReceipt,checkpoint.prewrittenSink.projectionReceipt)
      if(changeBoundTarget){
        const changedCanvas=await request(route)
        const target=changedCanvas.objects.find(object=>object.id===targetId)
        await request(route,'PATCH',{expectedRevision:changedCanvas.document.revision,deleteIds:[],
          upsert:[{...target,position:{...target.position,x:target.position.x+7}}]})
      }
    }
    execFileSync('docker',['kill','--signal','KILL',crashContainer],{stdio:'ignore'})
    const exit=await until(()=>{
      const state=JSON.parse(execFileSync('docker',['inspect','--format','{{json .State}}',crashContainer],{encoding:'utf8'}))
      return !state.Running&&state
    },'hard Worker exit')
    assert.equal(exit.ExitCode,137)
    assert.equal(exit.OOMKilled,false)
    execFileSync('docker',['start',crashContainer],{stdio:'ignore'})
    await until(async()=>{try{return (await fetch(origin+'/api/v1/health')).ok}catch{return false}},'replacement Worker API')
    const history=await request(root+`/workflows/executions?definitionId=${encodeURIComponent((await request(route)).objects.find(object=>object.content?.workflowBinding).content.workflowBinding.workflowDefinitionId)}`)
    const completed=history.items[0]
    assert.equal(completed.status,'succeeded')
    assert.equal(completed.id,checkpoint.executionId)
    const outputs=await request(root+`/workflows/executions/${completed.id}/outputs`)
    const slot=outputs.items.flatMap(item=>item.slots??[]).find(slot=>slot.dataType==='material.image@1')
    assert.ok(slot?.outputId)
    const endpoint=route+`/workflow-executions/${completed.id}/projection`
    assert.equal(slot.outputId,checkpoint.outputId)
    const projected=await until(async()=>{
      const status=await request(endpoint)
      if(multiOutput)return status.items.every(item=>item.status!=='pending')&&status.items[0]
      return status.status==='projected'&&status
    },'automatic projection recovery after restarting Worker')
    execFileSync('docker',['restart',crashContainer],{stdio:'ignore'})
    await until(async()=>{try{return (await fetch(origin+'/api/v1/health')).ok}catch{return false}},'second replacement Worker API')
    await delay(2500)
    const replayStatus=await request(endpoint)
    if(multiOutput){
      assert.deepEqual(replayStatus.items.map(item=>item.status),['projected',changeBoundTarget?'conflict':'projected','history'])
      assert.equal(replayStatus.items[0].objectId,projected.objectId)
      assert.equal(replayStatus.items[0].projectionReceipt,checkpoint.prewrittenSink.projectionReceipt)
      assert.equal((await request(route)).objects.find(object=>object.id===targetId).position.x,changeBoundTarget?47:40)
    }else assert.equal(replayStatus.objectId,projected.objectId)
    assert.equal((await request(route)).objects.filter(object=>object.content?.workflowOutput?.executionId===completed.id).length,multiOutput&&!changeBoundTarget?2:1)
    const replay=await request(endpoint,'POST',multiOutput?{sinkNodeId:projected.sinkNodeId}:{})
    assert.equal(replay.objectId,projected.objectId)
    assert.equal(replay.outputId,slot.outputId)
    crash={exitCode:exit.ExitCode,oomKilled:exit.OOMKilled,runAfterRestart:completed.status,automaticProjectionAfterRestart:true,
      restartReplayDeduplicated:true,executionId:completed.id,outputId:slot.outputId,objectId:projected.objectId,
      ...(multiOutput?{prewrittenSink:checkpoint.prewrittenSink,restored:replayStatus.items}: {})}
  }
  const outcome=await until(async()=>{
    const current=await request(route)
    return current.objects.find(object=>object.content?.workflowOutput&&(!multiOutput||object.id!==targetId))
  },'automatically projected Canvas result')
  const proof=outcome.content.workflowOutput
  assert.equal(proof.definitionRevision,3)
  const run=await request(root+`/workflows/executions/${proof.executionId}`)
  assert.equal(run.execution.status,'succeeded')
  assert.equal(run.nodes.filter(node=>node.status==='succeeded').length,4+(multi?1:0)+(multiOutput?2:0))
  const projection=await request(route+`/workflow-executions/${proof.executionId}/projection`,'POST',multiOutput?{sinkNodeId:proof.sinkNodeId}:{})
  assert.equal(projection.objectId,outcome.id)
  await evaluate(`sessionStorage.removeItem(${JSON.stringify(`forge-server-current-project:${registration.user.id}`)})`)
  await cdp('Page.reload')
  await openCanvas()
  await waitFor(`!!document.querySelector('[data-canvas-object-id="${outcome.id}"] img')?.complete && document.querySelector('[data-canvas-object-id="${outcome.id}"] img').naturalWidth>0`)
  await openWorkflow()
  await evaluate("document.querySelector('.canvas-execution summary').click()")
  await waitFor(`document.querySelector('.canvas-execution')?.textContent.includes(${JSON.stringify(proof.executionId)})`)
  await shot('02-restored')

  const detail=await request(root+'/workflows/executions/'+proof.executionId)
  assert.equal(detail.execution.id,proof.executionId)
  await writeFile(path.join(evidence,'result.json'),JSON.stringify({projectId:project.id,canvasId:canvas.id,proof,
    restoredObjectId:outcome.id,executionState:detail.executionState,migrated:false},null,2)+'\n')
  if(process.env.FORGE_D03_A_CHROME==='true'){
    const {checkProductionPlans}=await import('./lib/d03-a-management-chrome.mjs')
    await checkProductionPlans({waitFor,evaluate,click,nativeValue,request,root,cdp,shot,openCanvas,boundDefinitionId:proof.definitionId})
  }
  if(process.env.FORGE_D02_CHROME==='true'){
    const {checkWorkflowManagement}=await import('./lib/d02-management-chrome.mjs')
    await checkWorkflowManagement({waitFor,evaluate,click,nativeValue,request,root,cdp,shot,openCanvas,canvasId:canvas.id,boundDefinitionId:proof.definitionId})
  }
  console.log('PASS D01 Chrome authoring, fixed graph execution and persisted image after refresh')
  }
  }
}finally{socket?.close();chrome.kill('SIGTERM');await once(chrome,'exit').catch(()=>{});await rm(profile,{recursive:true,force:true})}
