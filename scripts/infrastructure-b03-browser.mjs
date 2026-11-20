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
const wait=async(fn,label)=>{for(let i=0;i<160;i++){try{if(await fn())return}catch{}await sleep(50)}throw Error(`Timed out: ${label}`)}
const profile=await mkdtemp(path.join(os.tmpdir(),'forge-idb-b03-'))
const debugPort=await freePort(),port=await freePort(),dbName=`forge-b03-browser-${crypto.randomUUID()}`,projectId='b03-browser-project'
let browser,server,vite;const sockets=[]
try{
  vite=await createServer({configFile:false,server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
  server=http.createServer((request,response)=>{if(request.url==='/'){response.writeHead(200,{'Content-Type':'text/html'});response.end('<!doctype html><title>FORGE B03 browser test</title>')}else vite.middlewares(request,response)})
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
  const a=await page()
  const v2=await a.evaluate(`(async()=>{
    const name=${JSON.stringify(dbName)};const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(name,2);r.onupgradeneeded=()=>{const d=r.result;const ids=d.createObjectStore('id_registry',{keyPath:'idKey'});ids.createIndex('allocationKey','allocationKey',{unique:true});const legacy=d.createObjectStore('legacy_id_mappings',{keyPath:'legacyKey'});legacy.createIndex('mappingCommandKey','mappingCommandKey',{unique:true});legacy.createIndex('targetKey','targetKey',{unique:true});d.createObjectStore('materials',{keyPath:'materialId'});d.createObjectStore('material_metadata',{keyPath:'materialId'});d.createObjectStore('material_pin_receipts',{keyPath:'receiptKey'}).createIndex('materialId','materialId');d.createObjectStore('command_receipts',{keyPath:'commandKey'});d.createObjectStore('operation_journal',{keyPath:'operationKey'})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
    await new Promise((resolve,reject)=>{const t=db.transaction(['materials','material_metadata'],'readwrite');t.objectStore('materials').put({materialId:'legacy-browser-material',blob:new Blob(['preserved browser bytes'])});t.objectStore('material_metadata').put({materialId:'legacy-browser-material',projectId:'legacy-browser-project'});t.oncomplete=resolve;t.onerror=()=>reject(t.error)});db.close();return true
  })()`)
  assert.equal(v2,true)
  const b=await page(true)
  async function setup(tab,initialize=false){return tab.evaluate(`(async()=>{
    const {createLockManager}=await import('/src/infrastructure/concurrency/lock-manager.ts'),{DatabaseManager}=await import('/src/infrastructure/database/database.ts'),{createPersistentIdGenerator}=await import('/src/infrastructure/identity/persistent-id-generator.ts'),{createOperationJournalRepository}=await import('/src/infrastructure/repository/operation-journal.ts'),{createCanvasRepository}=await import('/src/infrastructure/repository/canvas-repository.ts'),{createMaterialReferenceChecks}=await import('/src/infrastructure/repository/material-reference-checks.ts'),{createMaterialStorage}=await import('/src/infrastructure/material/material-storage.ts');
    globalThis.manager=createLockManager();globalThis.db=new DatabaseManager(manager.guard,indexedDB,${JSON.stringify(dbName)});globalThis.idsFor=ctx=>createPersistentIdGenerator({db,guard:manager.guard,context:ctx});globalThis.journalFor=ctx=>createOperationJournalRepository({db,guard:manager.guard,context:ctx});globalThis.canvasFor=ctx=>createCanvasRepository({db,guard:manager.guard,context:ctx});globalThis.refsFor=ctx=>createMaterialReferenceChecks({db,guard:manager.guard,context:ctx});globalThis.materialsFor=ctx=>createMaterialStorage({db,guard:manager.guard,context:ctx,...refsFor(ctx)});
    return manager.withGlobalDirectoryLock(ctx=>db.${initialize?'initialize':'open'}(ctx));
  })()`)}
  const opened=await setup(a,true);assert.equal(opened.ok,true,JSON.stringify(opened))
  const retained=await a.evaluate(`(async()=>{const r=await db.transaction(['materials','material_metadata'],'readonly',async tx=>({blob:await tx.get('materials','legacy-browser-material'),metadata:await tx.get('material_metadata','legacy-browser-material')}));return {size:r.value.blob.blob.size,project:r.value.metadata.projectId}})()`)
  assert.deepEqual(retained,{size:23,project:'legacy-browser-project'})
  console.log('PASS real Chrome: v2 to v3 upgrade retained legacy Blob and metadata')
  const seed=await a.evaluate(`(async()=>{
    const pid=${JSON.stringify(projectId)},at='2026-11-08T00:00:00.000Z';
    return manager.withGlobalDirectoryLock(global=>manager.withProjectLock(pid,ctx=>db.transaction(['projects'],'readwrite',tx=>tx.put('projects',{id:pid,projectId:pid,revision:1,data:{project:{id:pid,name:'Browser fixture',currentContextId:'ctx',currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at},context:{id:'ctx',projectId:pid,revision:1,description:'fixture',visualStyle:'Industrial Creative',constraints:[],createdAt:at},gameSpec:null},receipts:[],receiptRevisions:{}}),{context:ctx,scope:{kind:'project',projectId:pid}}),{context:global}));
  })()`)
  assert.equal(seed.ok,true,JSON.stringify(seed));assert.equal((await setup(b)).ok,true)
  const submit=tab=>tab.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(projectId)},async context=>{
    const ids=idsFor(context),journal=journalFor(context),canvas=canvasFor(context),scope={kind:'project',projectId:${JSON.stringify(projectId)}};
    async function alloc(namespace,idempotencyKey){const candidate=ids.candidate({namespace});if(!candidate.ok)return candidate;return ids.allocate({scope,namespace,candidate:candidate.value,idempotencyKey,payloadHash:'b03-browser-payload',actorId:'browser-test'})}
    const [docAllocation,objectAllocation,operationAllocation]=await Promise.all([alloc('canvas_document','same-doc'),alloc('canvas_object','same-object'),alloc('operation','same-operation')]);if(!docAllocation.ok||!objectAllocation.ok||!operationAllocation.ok)return {ok:false,error:!docAllocation.ok?docAllocation.error:!objectAllocation.ok?objectAllocation.error:operationAllocation.error};
    const id=operationAllocation.value.id,documentId=docAllocation.value.id,objectId=objectAllocation.value.id,createdAt='2026-11-08T00:00:00.000Z';
    const operation={id,commandScope:scope,projectId:${JSON.stringify(projectId)},targetProjectId:${JSON.stringify(projectId)},service:'CanvasService',operationName:'saveDocument',actorId:'browser-test',idempotencyKey:'same-command',payloadHash:'b03-browser-payload',input:{documentId,objectId},targets:[{repository:'canvas',aggregateId:documentId}],state:'prepared',domainReceiptOperationId:null,resultSnapshot:null,createdAt};
    const prepared=await journal.prepare({scope,operation});if(!prepared.ok)return prepared;
    const receipt={operationId:id,commandScope:scope,projectId:${JSON.stringify(projectId)},service:'CanvasService',operationName:'saveDocument',idempotencyKey:'same-command',payloadHash:'b03-browser-payload',resultSnapshot:{documentId},committedAt:createdAt};
    const document={id:documentId,projectId:${JSON.stringify(projectId)},revision:1,objectIds:[objectId],createdAt,updatedAt:createdAt},object={id:objectId,projectId:${JSON.stringify(projectId)},documentId,kind:'text',position:{x:0,y:0},size:{width:200,height:80},content:{text:'same browser command'},references:[],source:{kind:'manual'},revision:1};
    return canvas.commit({projectId:${JSON.stringify(projectId)},aggregateId:documentId,expectedRevision:null,receipt,records:[document,object]});
  }))()`)
  const [first,second]=await Promise.all([submit(a),submit(b)]);assert.equal(first.ok,true,JSON.stringify(first));assert.equal(second.ok,true,JSON.stringify(second));assert.equal(first.value,1);assert.equal(second.value,1)
  const count=await a.evaluate(`(async()=>{const result=await db.transaction(['canvas_documents'],'readonly',tx=>tx.getAll('canvas_documents'));return result.value.length})()`);assert.equal(count,1)
  const journal=await a.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(projectId)},async context=>{const list=await journalFor(context).listPending({scope:{kind:'project',projectId:${JSON.stringify(projectId)}}});return list}))()`)
  assert.equal(journal.ok,true);assert.ok(journal.value.items.length===1)
  console.log('PASS real Chrome: two tabs serialized same-project writes and replayed one Canvas command')
  await a.evaluate('db.close();true');await a.call('Page.reload');await wait(()=>a.evaluate('document.readyState === "complete"'),'reload');assert.equal((await setup(a)).ok,true)
  const restored=await a.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(projectId)},async context=>canvasFor(context).listDocuments({projectId:${JSON.stringify(projectId)}})))()`)
  assert.equal(restored.ok,true);assert.equal(restored.value.items.length,1)
  const read=await a.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(projectId)},async context=>{const page=await canvasFor(context).listDocuments({projectId:${JSON.stringify(projectId)}});return canvasFor(context).get({projectId:${JSON.stringify(projectId)},id:page.value.items[0].id})}))()`)
  assert.equal(read.ok,true);assert.equal(read.value.objects[0].content.text,'same browser command')
  console.log('PASS real Chrome: Canvas repository data reads after page reload')

  const materialResult=await a.evaluate(`(async()=>manager.withProjectLock(${JSON.stringify(projectId)},async context=>{
    const ids=idsFor(context),journal=journalFor(context),materials=materialsFor(context),scope={kind:'project',projectId:${JSON.stringify(projectId)}};
    const material=await materials.save({projectId:${JSON.stringify(projectId)},actorId:'browser-test',idempotencyKey:'browser-material',bytes:new Blob(['referenced material'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true});if(!material.ok)return material;
    const proposed=ids.candidate({namespace:'asset'}),operationCandidate=ids.candidate({namespace:'operation'});if(!proposed.ok||!operationCandidate.ok)return {ok:false,error:proposed.error||operationCandidate.error};
    const [assetId,operationId]=await Promise.all([ids.allocate({scope,namespace:'asset',candidate:proposed.value,idempotencyKey:'browser-asset',payloadHash:'browser-ref-payload',actorId:'browser-test'}),ids.allocate({scope,namespace:'operation',candidate:operationCandidate.value,idempotencyKey:'browser-pin-op',payloadHash:'browser-ref-payload',actorId:'browser-test'})]);if(!assetId.ok||!operationId.ok)return {ok:false,error:assetId.error||operationId.error};
    const createdAt='2026-11-08T00:00:00.000Z',op={id:operationId.value.id,commandScope:scope,projectId:${JSON.stringify(projectId)},targetProjectId:${JSON.stringify(projectId)},service:'AssetService',operationName:'append_version',actorId:'browser-test',idempotencyKey:'browser-pin-command',payloadHash:'browser-ref-payload',input:{material:material.value.ref},targets:[{repository:'asset',aggregateId:assetId.value.id}],state:'prepared',domainReceiptOperationId:null,resultSnapshot:null,createdAt};
    const prepared=await journal.prepare({scope,operation:op});if(!prepared.ok)return prepared;
    const journalApproved=await refsFor(context).journalCheck(${JSON.stringify(projectId)},op.id,material.value.ref.id);if(!journalApproved.ok||!journalApproved.value)return {ok:false,error:journalApproved.error||{code:'REFERENCE_REJECTED'}};
    const pin=await materials.pin({projectId:${JSON.stringify(projectId)},ref:material.value.ref,actorId:'browser-test',idempotencyKey:'browser-pin',operationId:op.id});if(!pin.ok)return pin;
    const referenced=await refsFor(context).referenceCheck(${JSON.stringify(projectId)},material.value.ref.id),cleanup=await materials.deleteTemporary({projectId:${JSON.stringify(projectId)},ref:material.value.ref,actorId:'browser-test',idempotencyKey:'browser-cleanup'});
    return {ok:true,pinState:pin.value.metadata.state,reference:referenced.value,cleanupCode:cleanup.error?.code};
  }))()`)
  assert.deepEqual(materialResult,{ok:true,pinState:'pinned',reference:true,cleanupCode:'MATERIAL_REFERENCED'})
  console.log('PASS real Chrome: journal-backed material pin and referenced cleanup protection')

  await a.evaluate(`globalThis.holdLock=manager.withProjectLock(${JSON.stringify(projectId)},async context=>{globalThis.lostContext=context;globalThis.lockReady=true;await new Promise(resolve=>globalThis.releaseProjectLock=resolve);return {ok:true,value:true}},{operationId:'browser-lock-loss'});true`)
  await wait(()=>a.evaluate('globalThis.lockReady===true'),'project lock holder')
  await b.evaluate(`(async()=>navigator.locks.request('forge:p045:project:${encodeURIComponent(projectId)}',{mode:'exclusive',steal:true},async()=>true))()`)
  await wait(()=>a.evaluate(`!manager.guard.check(lostContext,{kind:'project',projectId:${JSON.stringify(projectId)}}).ok`),'stolen lock detection')
  const lostWrite=await a.evaluate(`(async()=>canvasFor(lostContext).commit({projectId:${JSON.stringify(projectId)},aggregateId:'blocked-document',expectedRevision:null,receipt:{operationId:'blocked',commandScope:{kind:'project',projectId:${JSON.stringify(projectId)}},projectId:${JSON.stringify(projectId)},service:'CanvasService',operationName:'saveDocument',idempotencyKey:'blocked',payloadHash:'blocked',resultSnapshot:{},committedAt:'2026-11-08T00:00:00.000Z'},records:[]}))()`)
  assert.equal(lostWrite.error.code,'LOCK_LOST');await a.evaluate('globalThis.releaseProjectLock();true')
  console.log('PASS real Chrome: stolen Web Lock rejects subsequent Repository write')

  const blockedName=`${dbName}-blocked`
  await a.evaluate(`(async()=>{globalThis.blockingConnection=await new Promise((resolve,reject)=>{const request=indexedDB.open(${JSON.stringify(blockedName)},2);request.onupgradeneeded=()=>{const db=request.result,ids=db.createObjectStore('id_registry',{keyPath:'idKey'});ids.createIndex('allocationKey','allocationKey',{unique:true});const legacy=db.createObjectStore('legacy_id_mappings',{keyPath:'legacyKey'});legacy.createIndex('mappingCommandKey','mappingCommandKey',{unique:true});legacy.createIndex('targetKey','targetKey',{unique:true});db.createObjectStore('materials',{keyPath:'materialId'});db.createObjectStore('material_metadata',{keyPath:'materialId'});db.createObjectStore('material_pin_receipts',{keyPath:'receiptKey'}).createIndex('materialId','materialId');db.createObjectStore('command_receipts',{keyPath:'commandKey'});db.createObjectStore('operation_journal',{keyPath:'operationKey'})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});return true})()`)
  const blocked=await b.evaluate(`(async()=>{const {DatabaseManager}=await import('/src/infrastructure/database/database.ts');globalThis.blockedDb=new DatabaseManager(manager.guard,indexedDB,${JSON.stringify(blockedName)});return manager.withGlobalDirectoryLock(context=>blockedDb.initialize(context))})()`)
  assert.equal(blocked.error.code,'STORAGE_UNAVAILABLE');assert.match(blocked.error.message,/阻塞/)
  await a.evaluate('blockingConnection.close();true');await sleep(250)
  const version=await a.evaluate(`(async()=>{const conn=await new Promise((resolve,reject)=>{const r=indexedDB.open(${JSON.stringify(blockedName)});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});const value=conn.version;conn.close();return value})()`)
  assert.equal(version,2)
  console.log('PASS real Chrome: blocked v2 upgrade preserves original schema and does not finish late')
  await a.evaluate('db.close();true');await b.evaluate('db.close();true')
}finally{for(const {ws} of sockets)ws.close();browser?.kill();server?.close();await vite?.close();await sleep(200);await rm(profile,{recursive:true,force:true})}
