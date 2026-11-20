import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {createServer} from 'vite'

const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(value=>value&&existsSync(value))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<180;i++){try{if(await fn())return}catch{}await sleep(75)}throw Error(`Timed out: ${label}`)}
const profile=await mkdtemp(path.join(os.tmpdir(),'forge-p045-b04-'))
const debugPort=await freePort(),port=await freePort(),dbName=`forge-b04-chrome-${crypto.randomUUID()}`
let browser,server,vite;const sockets=[]
try{
  vite=await createServer({configFile:false,server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
  server=http.createServer((request,response)=>{if(request.url==='/'){response.writeHead(200,{'Content-Type':'text/html'});response.end('<!doctype html><html><head><meta charset="utf-8"><title>FORGE B04 service integration</title></head><body><main>FORGE B04 isolated browser harness</main></body></html>')}else vite.middlewares(request,response)})
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
  const url=`http://127.0.0.1:${port}/`,args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,url]
  if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
  browser=spawn(chrome,args,{stdio:'ignore'});await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome')
  async function page(newTab=false){
    if(newTab)await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})
    const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(item=>item.type==='page'&&!sockets.some(socket=>socket.id===item.id));assert.ok(tab)
    const ws=new WebSocket(tab.webSocketDebuggerUrl);sockets.push({id:tab.id,ws});await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
    let next=0;const pending=new Map();ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(!message.id||!pending.has(message.id))return;const item=pending.get(message.id);pending.delete(message.id);message.error?item.reject(Error(message.error.message)):item.resolve(message.result)})
    const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
    const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
    await wait(async()=>await evaluate('location.href')===url,'page origin');return {call,evaluate}
  }
  const a=await page();console.log('Chrome started; preparing B04 service runtime')
  const setup=async(tab,initialize=false)=>tab.evaluate(`(async()=>{
    const {createLockManager}=await import('/src/infrastructure/concurrency/lock-manager.ts'),{DatabaseManager}=await import('/src/infrastructure/database/database.ts'),{createServiceLayer}=await import('/src/services/index.ts');
    globalThis.manager=createLockManager({locks:navigator.locks});globalThis.db=new DatabaseManager(manager.guard,indexedDB,${JSON.stringify(dbName)});
    globalThis.dependencies={db,locks:manager,browserLocks:navigator.locks,now:()=>new Date().toISOString(),fault:point=>{if(globalThis.failAt===point){globalThis.failAt=null;throw new Error('injected '+point)}}};
    globalThis.services=createServiceLayer(dependencies);globalThis.must=result=>{if(!result?.ok)throw new Error(JSON.stringify(result));return result.value};
    return manager.withGlobalDirectoryLock(context=>db.${initialize?'initialize':'open'}(context));
  })()`)
  const initialized=await setup(a,true);assert.equal(initialized.ok,true,JSON.stringify(initialized));console.log('PASS real Chrome: B04 IndexedDB initialized')
  const b=await page(true),opened=await setup(b);assert.equal(opened.ok,true,JSON.stringify(opened));console.log('PASS real Chrome: second tab opened shared database')
  await a.evaluate(`(()=>{globalThis.b04State={stage:'starting',done:false};globalThis.b04Promise=(async()=>{
    const context={description:'SoulPact service integration fixture',visualStyle:'Industrial Creative; readable hand-painted game art.',constraints:['Keep character silhouettes readable.']},gameSpec={goal:'Explore the flooded archive.',platform:'PC',engine:'Web',rules:['One active objective.'],assumptions:[]},spec={usage:'Character portrait',visualStyle:'Warm painted fantasy',target:{width:512,height:512,format:'png',engine:null},constraints:['Readable silhouette'],referenceAssetIds:[]},actorId='b04-chrome';
    const project=must(await services.project.create({actorId,idempotencyKey:'soulpact-browser-project',name:'SoulPact — B04 Chrome',context,gameSpec})),projectId=project.project.id;globalThis.b04State.stage='project';
    const document=must(await services.canvas.createDocument({projectId,actorId,idempotencyKey:'soulpact-browser-canvas'}));
    const object=must(await services.canvas.saveObject({projectId,documentId:document.id,expectedRevision:1,actorId,idempotencyKey:'soulpact-browser-object',object:{kind:'image',position:{x:240,y:120},size:{width:256,height:320},content:{label:'Mara',role:'Lantern keeper'},references:[],source:{kind:'manual'}}}));
    const task=must(await services.agent.submitIntent({projectId,actorId,idempotencyKey:'soulpact-browser-agent',intent:'Refine Mara’s portrait for the flooded archive',initiator:'canvas',source:{kind:'canvas',canvasDocumentId:document.id,canvasObjectId:object.id},assetVersionIds:[]}));
    const output=must(await services.agent.executePlan({projectId,actorId,idempotencyKey:'soulpact-browser-agent-run',taskId:task.task.id,budget:{mock:true}}));globalThis.b04State.stage='agent-asset';
    if(output.run.status!=='succeeded'||!output.assetId)throw new Error('Canvas→Agent→Asset flow did not complete');
    const first=must(await services.asset.get({projectId,assetId:output.assetId}));
    must(await services.canvas.attachAsset({projectId,documentId:document.id,objectId:object.id,assetId:output.assetId,versionId:first.asset.currentVersionId,expectedRevision:2,actorId,idempotencyKey:'soulpact-browser-attach'}));
    const secondMaterial=must(await services.asset.saveMaterial({projectId,actorId,idempotencyKey:'soulpact-browser-v2-material',bytes:new Blob(['browser asset v2'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true}));
    must(await services.asset.appendVersion({projectId,actorId,idempotencyKey:'soulpact-browser-v2',expectedRevision:first.asset.revision,assetId:output.assetId,parentVersionId:first.asset.currentVersionId,material:secondMaterial.ref,actual:secondMaterial.metadata.actual,source:{kind:'task',taskId:task.task.id,taskRunId:output.run.id},changeNote:'Chrome V2'}));
    const afterV2=must(await services.asset.get({projectId,assetId:output.assetId})),restored=must(await services.asset.restore({projectId,actorId,idempotencyKey:'soulpact-browser-restore-v1',expectedRevision:afterV2.asset.revision,assetId:output.assetId,versionId:first.versions?.[0]?.id??first.asset.currentVersionId,source:{kind:'task',taskId:task.task.id,taskRunId:output.run.id},changeNote:'Restore V1 as V3'}));
    const v3=must(await services.asset.get({projectId,assetId:output.assetId}));if(v3.versions.length!==3||v3.asset.currentVersionId!==restored.version.id)throw new Error('Asset V1/V2/V3 lineage mismatch');globalThis.b04State.stage='asset-history';
    const definition=must(await services.workflow.createDefinition({projectId,actorId,idempotencyKey:'soulpact-browser-definition',name:'Mara review',nodes:[{id:'portrait',type:'generate',parameters:{mock:true}}],edges:[]}));globalThis.b04State.stage='definition';
    const selectedVersion=restored.version.id,submitted=must(await services.agent.submitIntent({projectId,actorId,idempotencyKey:'soulpact-browser-review-task',intent:'Review Mara’s restored portrait',initiator:'canvas',source:{kind:'task'},assetVersionIds:[selectedVersion],workflowSelection:{definitionId:definition.id,revision:definition.revision}}));globalThis.b04State.stage='review-task';
    const confirmed=must(await services.task.confirmPlan({projectId,actorId,idempotencyKey:'soulpact-browser-confirm',expectedRevision:submitted.plan.revision,taskId:submitted.task.id}));
    const run=must(await services.agent.startConfirmed({projectId,actorId,idempotencyKey:'soulpact-browser-run',taskId:submitted.task.id,confirmedPlanRevision:confirmed.revision,assetVersionIds:[selectedVersion],budget:{mock:true}}));globalThis.b04State.stage='review-run';
    const started=must(await services.workflow.start({projectId,actorId,idempotencyKey:'soulpact-browser-workflow',runId:run.id,definitionId:definition.id,revision:definition.revision})),execution=started.value;globalThis.b04State.stage='workflow-start';
    let node=execution.nodeRuns[0];must(await services.workflow.advanceNode({projectId,actorId,idempotencyKey:'soulpact-browser-node-start',executionId:execution.id,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null}));
    must(await services.workflow.advanceNode({projectId,actorId,idempotencyKey:'soulpact-browser-node-review',executionId:execution.id,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null}));const waitingRun=must(await services.task.getRun({projectId,runId:run.id}));if(waitingRun.status!=='awaiting_approval')throw new Error('Workflow review gate did not synchronize TaskRun');globalThis.b04State.stage='workflow-node-review';
    const review=must(await services.review.open({projectId,actorId,idempotencyKey:'soulpact-browser-review-open',runId:run.id,workflowExecutionId:execution.id,nodeRunId:node.id,targetAssetId:output.assetId,targetVersionId:selectedVersion}));globalThis.b04State.stage='review-open';
    const approvedMaterial=must(await services.asset.saveMaterial({projectId,actorId,idempotencyKey:'soulpact-browser-approved-material',bytes:new Blob(['approved browser output'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true}));
    globalThis.failAt='review.after-asset-commit';const interrupted=await services.review.decide({projectId,actorId,idempotencyKey:'soulpact-browser-approve',reviewId:review.id,decision:'approve',comment:'Approved in isolated Chrome',output:{material:approvedMaterial.ref,actual:approvedMaterial.metadata.actual,changeNote:'Approved browser output'}});globalThis.b04State.stage='review-decision';
    if(interrupted.ok||interrupted.error.code!=='RECOVERY_REQUIRED'||!interrupted.error.recoveryId)throw new Error('Injected review interruption did not produce a recovery receipt: '+JSON.stringify(interrupted));globalThis.b04State.stage='review-interrupted';
    const directory=must(await services.project.list()),documents=must(await services.canvas.list({projectId}));
    return {projectId,documentId:document.id,objectId:object.id,taskId:task.task.id,firstRunId:output.run.id,assetId:output.assetId,firstVersionId:first.versions[0].id,restoredVersionId:restored.version.id,reviewTaskId:run.id,reviewRunId:run.id,executionId:execution.id,reviewId:review.id,recoveryId:interrupted.error.recoveryId,projectCount:directory.items.length,documentCount:documents.items.length};
  })().then(value=>{globalThis.b04State={stage:'done',done:true,value}},error=>{globalThis.b04State={stage:'error',done:true,error:String(error?.stack||error)}});return true})()`)
  let resultState,lastStage='',finished=false
  for(let attempt=0;attempt<120;attempt++){
    resultState=await a.evaluate('globalThis.b04State')
    if(resultState?.stage!==lastStage){lastStage=resultState?.stage??'missing';console.log(`Chrome service flow: ${lastStage}`)}
    if(resultState?.done){finished=true;break}
    await sleep(250)
  }
  assert.ok(finished,`Chrome service flow timed out at ${lastStage}`);assert.equal(resultState.stage,'done',resultState.error);const result=resultState.value
  assert.ok(result.projectId&&result.assetId&&result.recoveryId,JSON.stringify(result))
  console.log('PASS real Chrome: Project + Canvas → Agent → TaskRun → Asset services and V1/V2/V3 immutable restore')

  const duplicateExpression=`(async()=>{const value=await services.canvas.createDocument({projectId:${JSON.stringify(result.projectId)},actorId:'b04-chrome',idempotencyKey:'same-two-tab-document'});return value})()`
  const [left,right]=await Promise.all([a.evaluate(duplicateExpression),b.evaluate(duplicateExpression)])
  assert.equal(left.ok,true,JSON.stringify(left));assert.equal(right.ok,true,JSON.stringify(right));assert.equal(left.value.id,right.value.id)
  const documentCount=await a.evaluate('(async()=>{const r=await services.canvas.list({projectId:'+JSON.stringify(result.projectId)+'});return r.value.items.length})()')
  assert.equal(documentCount,2)
  console.log('PASS real Chrome: simultaneous two-tab CanvasService command replays one document')

  await a.call('Page.reload');await wait(async()=>await a.evaluate('document.readyState')==='complete','reload after Review interruption')
  const reopened=await setup(a);assert.equal(reopened.ok,true,JSON.stringify(reopened))
  const recovery=await a.evaluate(`(async()=>services.recovery.recoverOperation({scope:{kind:'project',projectId:${JSON.stringify(result.projectId)}},operationId:${JSON.stringify(result.recoveryId)},actorId:'b04-chrome',idempotencyKey:'soulpact-browser-recover-approval'}))()`)
  assert.equal(recovery.ok,true,JSON.stringify(recovery))
  const taskCompletion=await a.evaluate(`(async()=>{
    const projectId=${JSON.stringify(result.projectId)},runId=${JSON.stringify(result.reviewRunId)},actorId='b04-chrome';let run=must(await services.task.getRun({projectId,runId}));
    if(run.status!=='running')throw new Error('Approved review did not resume TaskRun: '+run.status);
    for(const step of run.steps){let changed=must(await services.task.recordStep({projectId,actorId,idempotencyKey:'soulpact-browser-final-step:'+step.id+':start',runId,stepId:step.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null,log:'开始：'+step.title}));changed=must(await services.task.recordStep({projectId,actorId,idempotencyKey:'soulpact-browser-final-step:'+step.id+':complete',runId,stepId:step.id,expectedStatus:'running',status:'succeeded',outputRefs:[],error:null,log:'完成：'+step.title}));run=changed;}
    return must(await services.task.finishRun({projectId,actorId,idempotencyKey:'soulpact-browser-finish-run',runId,outcome:'succeeded',error:null})).status;
  })()`)
  assert.equal(taskCompletion,'succeeded')
  const verified=await a.evaluate(`(async()=>{
    const projectId=${JSON.stringify(result.projectId)},assetId=${JSON.stringify(result.assetId)},reviewId=${JSON.stringify(result.reviewId)},executionId=${JSON.stringify(result.executionId)},runId=${JSON.stringify(result.reviewRunId)},operationId=${JSON.stringify(result.recoveryId)},asset=must(await services.asset.get({projectId,assetId})),review=must(await services.review.get({projectId,reviewId})),execution=must(await services.workflow.getExecution({projectId,executionId})),run=must(await services.task.getRun({projectId,runId})),journal=must(await services.recovery.get({scope:{kind:'project',projectId},operationId})),blob=must(await services.asset.getMaterial({projectId,ref:asset.versions.at(-1).material})),pending=must(await services.recovery.listPending({scope:{kind:'project',projectId}}));
    return {versions:asset.versions.map(v=>({id:v.id,versionNumber:v.versionNumber,parentVersionId:v.parentVersionId,restoredFromVersionId:v.restoredFromVersionId,taskRunId:v.source.taskRunId})),currentVersionId:asset.asset.currentVersionId,reviewStatus:review.review.status,actions:review.actions.length,executionStatus:execution.status,runStatus:run.status,journalState:journal.state,pending:pending.items.length,materialBytes:blob.size,reviewTaskId:review.review.taskRunId};
  })()`)
  assert.equal(verified.versions.length,4,JSON.stringify(verified));assert.equal(verified.versions[2].restoredFromVersionId,result.firstVersionId);assert.equal(verified.currentVersionId,verified.versions[3].id);assert.equal(verified.reviewStatus,'approved');assert.equal(verified.actions,1);assert.equal(verified.executionStatus,'succeeded');assert.equal(verified.runStatus,'succeeded');assert.equal(verified.journalState,'completed');assert.equal(verified.pending,0);assert.ok(verified.materialBytes>0);assert.equal(verified.reviewTaskId,result.reviewTaskId)
  console.log('PASS real Chrome: refresh + Journal recovery completes Review→Workflow→AssetVersion with one ApprovalAction and retained material')
  const interruptedRow=`b04-aborted-${crypto.randomUUID()}`
  const transaction=await a.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(result.projectId)},context=>db.transaction(['canvas_documents'],'readwrite',async tx=>{await tx.add('canvas_documents',{id:${JSON.stringify(interruptedRow)},projectId:${JSON.stringify(result.projectId)},revision:1,data:{},receipts:[],receiptRevisions:{}});throw new DOMException('B04 transaction interruption','AbortError')},{context,scope:{kind:'project',projectId:${JSON.stringify(result.projectId)},operationId:'b04-browser-abort'}})))()`)
  assert.equal(transaction.ok,false,JSON.stringify(transaction));const persistedRow=await a.evaluate(`(async()=>db.transaction(['canvas_documents'],'readonly',tx=>tx.get('canvas_documents',${JSON.stringify(interruptedRow)})))()`);assert.equal(persistedRow.value,undefined)
  console.log('PASS real Chrome: interrupted IndexedDB transaction aborts without a partial Canvas row')
  await a.evaluate(`globalThis.b04LockHolder=manager.withProjectLock(${JSON.stringify(result.projectId)},async context=>{globalThis.b04HeldContext=context;globalThis.b04LockReady=true;await new Promise(resolve=>globalThis.b04Unlock=resolve);return {ok:true,value:true}});true`)
  await wait(()=>a.evaluate('globalThis.b04LockReady===true'),'B04 project lock holder')
  const contention=await b.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(result.projectId)},async()=>{globalThis.b04LockEntered=true;return {ok:true,value:'unexpected-write'}},{timeoutMs:180}))()`)
  assert.equal(contention.ok,false,JSON.stringify(contention));assert.equal(contention.error.code,'LOCK_TIMEOUT')
  assert.equal(await b.evaluate('!!globalThis.b04LockEntered'),false)
  await a.evaluate('globalThis.b04Unlock();true')
  console.log('PASS real Chrome: cross-tab Web Lock contention times out before entering the write callback')
  await a.evaluate('db.close();true');await b.evaluate('db.close();true')
}finally{for(const {ws} of sockets)ws.close();browser?.kill();server?.close();await vite?.close();await sleep(200);await rm(profile,{recursive:true,force:true})}
