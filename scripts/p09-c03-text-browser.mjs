import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,readFile,readdir,writeFile,rm} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import {parseEnv} from 'node:util'
import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {getTokenBoxConfig} from '../server/tokenbox-gateway.mjs'
import {createD2TextTestRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'

const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const live=process.argv.includes('--d2-live-once')
const dry=process.argv.includes('--d2-dry')
const inspect=process.argv.includes('--d2-existing')
assert.ok(!inspect||!(live||dry))
assert.ok(!(live&&dry))
const d2=live||dry
const notionPage='https://app.notion.com/p/411ac9046c55814ca49fc28cc88eb10b'
const env=live?parseEnv(await readFile('.env','utf8')):{}
const model='gpt-6.1-sol'
if(live){
 const config=getTokenBoxConfig(env)
 assert.ok(config.llm.configured&&config.llm.modelId===model&&new URL(config.baseUrl).origin==='https://tokenbox.you','Live model configuration mismatch')
}
let sends=0
const adapter=new TokenBoxAdapter(env,async(url,options)=>{
 if(sends!==0)throw new Error('D2 one-request limit')
 sends++
 console.log('D2 upstream dispatch 1')
 return fetch(url,options)
})
const provider=live?adapter:{async generateText(){
 if(sends!==0)throw new Error('D2 one-request limit')
 sends++
 return {text:'魂契验收示例。',requestId:'dry-d2',usage:{inputTokens:4,outputTokens:6,totalTokens:10}}
}}
const policy=projectId=>({projectId,model,dispatchLimit:1,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:90000})
const composition=projectId=>createD2TextTestRuntime('test',provider,policy(projectId),live?'tokenbox':'stub')
const mappingFile='docs/architecture/phase-09/d2-soul-project-mapping.json'
const resume=live||inspect?await readFile(mappingFile,'utf8').then(JSON.parse).catch(error=>{if(error.code!=='ENOENT')throw error;return null}):null
if(inspect)assert.ok(resume,'Existing project mapping required')
if(resume)assert.deepEqual([resume.notionPage,resume.database,resume.projectName,resume.model],[notionPage,'forge_ai_test','魂契',model])
const port=await freePort(),debugPort=await freePort(),origin=`http://127.0.0.1:${port}`,f=await executionFixture({origin,...(live||inspect?{retainedProjectName:'魂契',resumeProjectId:resume?.serverProjectId,inspectExisting:inspect}:{}),...(d2||inspect?{apiManifests:composition('preflight').registry.manifests}:{})})
const directory=await mkdtemp(path.join(os.tmpdir(),'forge-c03-browser-')),profile=path.join(directory,'profile'),downloads=path.join(directory,'downloads'),evidence=path.join(directory,'evidence')
await mkdir(downloads);await mkdir(evidence)
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(file=>file&&existsSync(file));assert.ok(chrome,'Real Chrome required')
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{env:{...process.env,FORGE_SERVER_PORT:new URL(f.base).port},stdio:['ignore','pipe','pipe']})
const browser=spawn(chrome,[...(live||inspect?[]:['--headless=new']),'--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','pipe','pipe']})
let socket,call,evaluate,logs='';const checks=[],exceptions=[],downloadsSeen=[],downloadHeaders=[],requests=[]
for(const child of[vite,browser])for(const stream of[child.stdout,child.stderr])stream.on('data',chunk=>{logs+=chunk})
const pass=name=>{checks.push(name);console.log('PASS',name)}
try{
 await until(async()=>{try{return(await fetch(origin+'/api/v1/health')).ok}catch{return false}},'real Vite/API proxy')
 const tab=await until(async()=>{try{return(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(tab=>tab.type==='page')}catch{return false}},'Chrome CDP')
 socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
 let serial=0;const pending=new Map()
 socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.id){const item=pending.get(message.id);if(item){clearTimeout(item.timer);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)}}
  if(message.method==='Network.requestWillBeSent'&&message.params.request.method==='POST'){
    const request=message.params.request
    requests.push({path:new URL(request.url).pathname,body:request.postData?JSON.parse(request.postData):null,key:request.headers['Idempotency-Key']??request.headers['idempotency-key']})
  }
  if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params.exceptionDetails.text)
  if(message.method==='Browser.downloadWillBegin')downloadsSeen.push({suggestedFilename:message.params.suggestedFilename,guid:message.params.guid})
  if(message.method==='Network.responseReceived'&&message.params.response.url.endsWith('/download')){const r=message.params.response;downloadHeaders.push({status:r.status,mimeType:r.mimeType,headers:Object.fromEntries(Object.entries(r.headers).filter(([name])=>/^(content-(type|length|disposition)|x-forge-|cache-control)/i.test(name)))})}
 })
 call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error(`CDP timeout: ${method}`))},20000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}))})
 evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
 const wait=expression=>until(()=>evaluate(expression),expression)
 const click=async(text,selector='button')=>{
  const point=await until(()=>evaluate(`(()=>{
    const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(text)}&&!e.disabled&&e.getClientRects().length)
    if(!e)return null
    e.scrollIntoView({block:'center'})
    const r=e.getBoundingClientRect()
    return {x:r.x+r.width/2,y:r.y+r.height/2}
  })()`),'visible control: '+text)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1})
 }
 const expandAttempt=async nodeId=>{
  const selector='.execution-nodes button'
  await wait(`[...document.querySelectorAll('${selector}')].some(e=>e.firstElementChild?.textContent===${JSON.stringify(nodeId)})`)
  await evaluate(`(()=>{
   const button=[...document.querySelectorAll('${selector}')].find(e=>e.firstElementChild?.textContent===${JSON.stringify(nodeId)})
   button.scrollIntoView({block:'center'})
   if(button.getAttribute('aria-expanded')!=='true')button.click()
  })()`)
  await wait(`[...document.querySelectorAll('${selector}')].some(e=>e.firstElementChild?.textContent===${JSON.stringify(nodeId)}&&e.getAttribute('aria-expanded')==='true'&&e.parentElement.textContent.includes('Attempt 1'))`)
 }
 const choose=async(label,value)=>{await wait(`[...document.querySelector('select[aria-label=${JSON.stringify(label)}]')?.options??[]].some(o=>o.value===${JSON.stringify(value)})`);await evaluate(`(()=>{const e=document.querySelector('select[aria-label=${JSON.stringify(label)}]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}))})()`)}
 const cookies=f.actors.owner.cookie.split('; ').map(pair=>{const i=pair.indexOf('=');return{name:pair.slice(0,i),value:pair.slice(i+1),url:origin}})
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Network.setCookies',{cookies});await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,eventsEnabled:true})
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false})
 if(inspect){
  const baseline=JSON.parse(await readFile('docs/architecture/phase-09/d2-real-text-evidence-2026-11-13.json','utf8'))
  const {verifyD2Browser}=await import('./lib/p09-d2-browser-existing.mjs')
  await verifyD2Browser({f,baseline,call,evaluate,wait,click,expandAttempt,origin,evidence,downloads,downloadHeaders,requests,exceptions,checks,pass})
  console.log('Evidence:',evidence)
 }else{
 if(live){
  const mapping={notionPage,serverProjectId:f.projectId,database:'forge_ai_test',projectName:'魂契',model}
  if(!resume)await writeFile(mappingFile,JSON.stringify(mapping,null,2)+'\n',{flag:'wx'})
  console.log('D2 project mapping:',f.projectId)
 }
 const runtime=d2?composition(f.projectId):null
 const definition=runtime?await (async()=>{
  const node=(id,type,parameters)=>{
   const m=runtime.registry.manifests.find(entry=>entry.typeId===type&&entry.executable)
   return {id,type,nodeSchemaVersion:m.nodeSchemaVersion,registryVersion:m.registryVersion,parameters,inputs:m.inputs,outputs:m.outputs}
  }
  const graph={id:randomUUID(),projectId:f.projectId,name:'D2 Text Acceptance',revision:1,schemaVersion:2,createdAt:new Date().toISOString(),
   nodes:[node('prompt','asset.text@1',{text:'请写一句不超过三十字的中文奇幻游戏场景描写，只输出正文。'}),node('llm','ai.text.generate@1',{model})],
   edges:[{id:'prompt-edge',relationType:'data',from:{nodeId:'prompt',portId:'text'},to:{nodeId:'llm',portId:'prompt'}}]}
  await f.repos.workflows.saveDefinition(f.projectId,graph,null,{schemaVersion:2,registry:runtime.registry})
  return graph
 })():await f.graph(['叙事文本'],[])
 const canvas=await f.canvas(definition,d2?['prompt']:[])
 const targetObject=canvas.objects.at(-1)
 const objectId=targetObject.id
 const nodeId=definition.nodes.at(-1).id
 const canvasPath=f.root+'/canvases/'+canvas.document.id
 const read=async route=>{
  const response=await f.call(f.actors.owner,route)
  assert.equal(response.status,200,JSON.stringify(response.error))
  return response.data
 }
 assert.equal((await read(canvasPath+'/workflow-bindings')).bindings.length,d2?1:0)
 assert.equal((await f.pool.query('SELECT count(*)::int n FROM workflow_executions WHERE project_id=$1',[f.projectId])).rows[0].n,0)

 async function openCanvas(){
  await click('画布','.server-tabbar button')
  await click(canvas.document.id,'.server-record summary strong')
  await click('打开画布')
  await wait(`!!document.querySelector('.server-canvas-bindings')`)
 }
 async function openRun(executionId){
  await click('Workflow','.server-tabbar button')
  await wait(`[...document.querySelectorAll('.server-output-promotion details summary strong')].some(e=>e.textContent===${JSON.stringify(executionId.slice(0,12))})`)
  await evaluate(`document.querySelector('.server-output-promotion details').open=true`)
 }
 await call('Page.navigate',{url:origin+'/?mode=server'})
 await openCanvas()
 await choose('绑定画布对象',objectId)
 await choose('绑定 Definition',definition.id)
 await choose('绑定节点',nodeId)
 await click('绑定节点')
 await wait(`document.querySelector('.server-canvas-bindings')?.textContent.includes(${JSON.stringify(objectId+' · '+nodeId+' · v1 · 有效')})`)
 const binding=(await read(canvasPath+'/workflow-bindings')).bindings.find(item=>item.objectId===objectId)
 assert.deepEqual([binding.objectId,binding.workflowDefinitionId,binding.definitionRevision,binding.nodeId],[objectId,definition.id,definition.revision,nodeId])
 assert.ok(requests.some(r=>r.path===canvasPath+'/workflow-bindings/'+objectId))
 pass('Chrome binds the previously unbound Canvas object to the preloaded v2 Definition')

 await click('Workflow','#canvas-inspector button')
 await evaluate(`document.querySelector('.canvas-execution').open=true`)
 await click('检查执行条件')
 await wait(`document.querySelector('.canvas-execution').textContent.includes('将执行 '+${d2?2:1}+' 个节点')`)
 await click('确认启动')
 await wait(`document.querySelector('.execution-current .run-status')?.textContent==='pending'`)
 const [run]= (await f.pool.query('SELECT payload FROM workflow_executions WHERE project_id=$1',[f.projectId])).rows.map(row=>row.payload)
 const runPath=f.root+'/workflows/executions/'+run.id
 assert.equal(run.workflowDefinitionId,definition.id)
 assert.equal(run.workflowRevision,definition.revision)
 assert.equal(requests.filter(r=>r.path===canvasPath+'/workflow-executions').length,1)
 if(runtime){
  const worker=new WorkflowScheduler(f.pool,{executors:runtime.executors})
  await worker.runOnce(f.projectId)
  assert.equal(sends,1)
 }else await f.launch('worker')
 await wait(`document.querySelector('.execution-current .run-status')?.textContent==='succeeded'`)
 const detail=await read(runPath)
 const nodes=await read(runPath+'/nodes')
 const targetNode=nodes.items.find(node=>node.nodeId===nodeId)
 const attempt=(await f.pool.query('SELECT attempt,state,outputs FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3',[f.projectId,run.id,targetNode.id])).rows[0]
 assert.equal(detail.execution.id,run.id)
 await wait(`document.querySelector('.execution-current')?.dataset.runId===(${JSON.stringify(run.id)})`)
 await expandAttempt(nodeId)
 assert.equal(attempt.state,'succeeded')
 const taskRun=(await f.pool.query('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2',[f.projectId,run.taskRunId])).rows[0].payload
 assert.equal(taskRun.status,'succeeded')
 assert.deepEqual(taskRun.workflowExecutionIds,[run.id])
 const batch=(await read(runPath+'/outputs')).items.find(item=>item.nodeRunId===targetNode.id)
 const [output]=batch.slots
 assert.equal(batch.nodeRunId,targetNode.id)
 assert.equal(batch.attempt,attempt.attempt)
 assert.equal(output.dataType,'text@1')
 assert.equal(output.simulation,!live)
 const invocation=d2?(await f.pool.query("SELECT payload FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 AND kind='model'",[f.projectId,taskRun.id])).rows.map(row=>row.payload):[]
 if(d2){
  assert.equal(invocation.length,1)
  assert.equal(invocation[0].status,'succeeded')
  assert.equal(invocation[0].provider,live?'tokenbox':'stub')
  assert.ok(invocation[0].requestId)
  assert.ok(Number.isSafeInteger(invocation[0].usage?.totalTokens))
  const slot=(await f.pool.query('SELECT operation_id FROM workflow_output_slots WHERE project_id=$1 AND output_id=$2',[f.projectId,output.outputId])).rows[0]
  assert.equal(invocation[0].input.operationId,slot.operation_id)
  assert.deepEqual([invocation[0].input.executionId,invocation[0].input.nodeRunId,invocation[0].input.attempt],[run.id,targetNode.id,batch.attempt])
 }
 const content=await read(runPath+'/outputs/'+output.outputId+'/content')
 assert.equal(content.value,attempt.outputs.text)
 pass('Canvas launches one Run and displays success; real API and PostgreSQL resolve its TaskRun, Attempt and Output')

 await openRun(run.id)
 const targetRow='.server-output-row'
 await wait(`[...document.querySelectorAll('${targetRow}')].some(row=>row.textContent.includes(${JSON.stringify(output.outputId.slice(0,12))}))`)
 await evaluate(`[...document.querySelectorAll('${targetRow}')].find(row=>row.textContent.includes(${JSON.stringify(output.outputId.slice(0,12))})).classList.add('acceptance-target')`)
 await evaluate(`document.querySelector('.acceptance-target input').focus()`)
 await call('Input.insertText',{text:'C03 同 Run 叙事资产'})
 await click('另存为资产','.acceptance-target button')
 await wait(`[...document.querySelectorAll('.server-output-row [role="status"]')].some(e=>e.textContent==='已保存')`)
 const promotionPath=runPath+'/outputs/'+output.outputId+'/promote'
 const promotionRequest=requests.find(r=>r.path===promotionPath)
 assert.equal(promotionRequest.body.outputId,output.outputId)
 const receipt=(await f.pool.query("SELECT id,result_snapshot FROM command_receipts WHERE project_id=$1 AND service='C02-04A-Promotion' AND idempotency_key=$2",[f.projectId,promotionRequest.key])).rows[0]
 const {asset,version,material,sourceOutput}=receipt.result_snapshot
 assert.deepEqual([sourceOutput.executionId,sourceOutput.batchId,sourceOutput.nodeRunId,sourceOutput.attempt,sourceOutput.outputId],[run.id,batch.batchId,batch.nodeRunId,batch.attempt,output.outputId])
 assert.equal(version.source.taskRunId,taskRun.id)
 assert.equal(version.source.workflowExecutionId,run.id)
 assert.equal(version.material.id,material.materialId)
 assert.equal(material.content,content.value)
 await click('查看资产','.server-output-row button')
 await wait(`document.querySelector('.server-version-materials')?.textContent.includes(${JSON.stringify(version.id)})`)
 pass('Chrome promotes the exact Output and opens the persisted AssetVersion recorded in its Receipt')

 await click('导出','.server-tabbar button')
 await choose('Text 资产',asset.id)
 await choose('固定版本',version.id)
 await click('导出 .txt')
 await wait(`document.querySelector('.server-text-export-result')?.textContent.includes('可下载')`)
 const [record]=await f.repos.exports.list(f.projectId)
 assert.equal(record.status,'ready')
 assert.equal(record.sourceSnapshot[0].version.id,version.id)
 assert.deepEqual(record.sourceSnapshot[0].reviews,[])
 assert.deepEqual(requests.find(r=>r.path===f.root+'/exports').body.sources,[{assetId:asset.id,assetVersionId:version.id}])
 await click('下载 .txt')
 const filename=await until(async()=> (await readdir(downloads)).find(name=>name.endsWith('.txt')),'downloaded UTF-8 file')
 const bytes=await readFile(path.join(downloads,filename))
 const digest=createHash('sha256').update(bytes).digest('hex')
 assert.deepEqual(bytes,Buffer.from(content.value,'utf8'))
 assert.equal(bytes.length,material.sizeBytes)
 assert.equal(bytes.length,record.file.sizeBytes)
 assert.equal(digest,material.sha256)
 assert.equal(digest,record.file.sha256)
 const headers=Object.fromEntries(Object.entries(downloadHeaders.at(-1).headers).map(([key,value])=>[key.toLowerCase(),value]))
 assert.equal(headers['x-forge-output-id'],output.outputId)
 assert.equal(headers['x-forge-promotion-id'],receipt.id)
 assert.equal(headers['x-forge-asset-version'],version.id)
 assert.equal(headers['x-forge-sha256'],digest)
 assert.equal(headers['x-forge-simulation'],String(!live))
 if(live){
  const capture=await call('Page.captureScreenshot',{format:'png'})
  await writeFile(path.join(evidence,'download.png'),Buffer.from(capture.data,'base64'))
 }
 pass('Chrome downloads actual UTF-8 bytes from fixed version with no Review and matching provenance and SHA-256')

 const oldDocument=await evaluate('performance.timeOrigin')
 await call('Page.reload')
 await wait(`performance.timeOrigin!==${oldDocument}&&!!document.querySelector('.server-tabbar')`)
 await openCanvas()
 await click('Workflow','#canvas-inspector button')
 await evaluate(`document.querySelector('.canvas-execution').open=true`)
 await wait(`document.querySelector('.execution-current .run-status')?.textContent==='succeeded'`)
 await openRun(run.id)
 await wait(`[...document.querySelectorAll('.server-output-row [role="status"]')].some(e=>e.textContent==='已保存')`)
 await click('查看资产','.server-output-row button')
 await wait(`document.querySelector('.server-version-materials')?.textContent.includes(${JSON.stringify(version.id)})`)
 await click('导出','.server-tabbar button')
 await wait(`document.querySelector('.server-text-export-result')?.textContent.includes('可下载')`)
 assert.deepEqual((await read(f.root+'/exports/'+record.id)).record,record)
 assert.deepEqual(await read(runPath+'/outputs/'+output.outputId+'/content'),content)
 for(const [table,expected] of [['workflow_executions',1],['workflow_output_slots',d2?2:1],['asset_versions',1],['export_records',1]]){
  assert.equal((await f.pool.query(`SELECT count(*)::int n FROM ${table} WHERE project_id=$1`,[f.projectId])).rows[0].n,expected)
 }
 assert.equal(requests.filter(r=>r.path===promotionPath).length,1)
 assert.deepEqual(exceptions,[])
 pass('Full Chrome refresh recovers the same Run, promoted version and ready Export without additional writes')
 const browserVersion=(await call('Browser.getVersion')).product
 const trace={canvasId:canvas.document.id,canvasObjectId:objectId,definitionId:definition.id,definitionRevision:definition.revision,executionId:run.id,taskRunId:taskRun.id,nodeRunId:batch.nodeRunId,attempt:batch.attempt,batchId:batch.batchId,outputId:output.outputId,receiptId:receipt.id,materialId:material.materialId,assetId:asset.id,assetVersionId:version.id,exportId:record.id,fileId:record.file.id,byteLength:bytes.length,sha256:digest,simulation:true}
 const result={result:'Pass',browserVersion,checks,trace:{...trace,simulation:!live},exceptions,...(d2?{projectId:f.projectId,notionPage,invocation:invocation[0],upstreamRequests:live?sends:0}:{})}
 if(live)await writeFile('docs/architecture/phase-09/d2-real-text-evidence-2026-11-13.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'})
 await writeFile(path.join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n')
 console.log('Evidence:',path.join(evidence,'result.json'))
 }
}catch(error){
 await writeFile(path.join(evidence,'failure.json'),JSON.stringify({error:String(error),checks,exceptions,body:await evaluate?.('document.body.innerText').catch(()=>null)},null,2))
 console.error('Evidence:',evidence)
 throw error
}finally{
 socket?.close()
 for(const child of [browser,vite]){
  if(child.exitCode===null&&child.signalCode===null){
   child.kill('SIGTERM')
   await until(()=>child.exitCode!==null||child.signalCode!==null,'test process exit',5000).catch(()=>child.kill('SIGKILL'))
  }
 }
 await rm(profile,{recursive:true,force:true})
 await f.close()
}
