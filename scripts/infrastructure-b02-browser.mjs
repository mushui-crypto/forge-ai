import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {createServer} from 'vite'
const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(x=>x&&existsSync(x))
if(!chrome)throw Error('Chrome not found; set CHROME_BIN')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<160;i++){try{if(await fn())return}catch{}await sleep(50)}throw Error(`Timed out: ${label}`)}
const profile=await mkdtemp(path.join(os.tmpdir(),'forge-idb-b02-'))
const debugPort=await freePort(),port=await freePort(),dbName=`forge-b02-browser-${crypto.randomUUID()}`
let browser,server,vite;const sockets=[]
try {
 vite=await createServer({configFile:false,server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
 server=http.createServer((req,res)=>{if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>IndexedDB infrastructure test</title>')}else vite.middlewares(req,res)})
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
 const url=`http://127.0.0.1:${port}/`,args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,url]
 if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
 browser=spawn(chrome,args,{stdio:'ignore'});await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome')
 async function page(newTab=false){
  if(newTab)await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})
  const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json(),tab=tabs.find(t=>t.type==='page'&&!sockets.some(s=>s.id===t.id));assert.ok(tab)
  const ws=new WebSocket(tab.webSocketDebuggerUrl);sockets.push({id:tab.id,ws});await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
  let n=0;const pending=new Map();ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(!m.id||!pending.has(m.id))return;const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)})
  const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++n;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
  await wait(async()=>await evaluate('location.href')===url,'page origin')
  return {call,evaluate}
 }
 async function setup(p,initialize=false){
  const result=await p.evaluate(`(async()=>{
   const {createLockManager}=await import('/src/infrastructure/concurrency/lock-manager.ts');
   const {DatabaseManager}=await import('/src/infrastructure/database/database.ts');
   const {createPersistentIdGenerator}=await import('/src/infrastructure/identity/persistent-id-generator.ts');
   const {createMaterialStorage}=await import('/src/infrastructure/material/material-storage.ts');
   const {ok}=await import('/src/infrastructure/result/result.ts');
   globalThis.manager=createLockManager();globalThis.db=new DatabaseManager(manager.guard,indexedDB,${JSON.stringify(dbName)});
   globalThis.makeIds=ctx=>createPersistentIdGenerator({db,guard:manager.guard,context:ctx});
   globalThis.makeMaterials=(ctx,extra={})=>createMaterialStorage({db,guard:manager.guard,context:ctx,...extra});globalThis.ok=ok;
   return manager.withGlobalDirectoryLock(ctx=>${initialize?'db.initialize(ctx)':'db.open(ctx)'});
  })()`)
  assert.equal(result.ok,true,JSON.stringify(result))
 }
 const a=await page(),b=await page(true);await setup(a,true);await setup(b)
 const allocate=`(async()=>manager.withProjectLock('p',async ctx=>{const ids=makeIds(ctx),candidate=ids.candidate({namespace:'asset'}).value;return ids.allocate({scope:{kind:'project',projectId:'p'},namespace:'asset',candidate,idempotencyKey:'same',payloadHash:'same-hash',actorId:'actor'})}))()`
 const [x,y]=await Promise.all([a.evaluate(allocate),b.evaluate(allocate)]);assert.equal(x.ok,true);assert.equal(y.ok,true);assert.equal(x.value.id,y.value.id)
 const distinct=`(async()=>manager.withProjectLock('p',async ctx=>{const ids=makeIds(ctx),candidate=ids.candidate({namespace:'asset'}).value;return ids.allocate({scope:{kind:'project',projectId:'p'},namespace:'asset',candidate,idempotencyKey:crypto.randomUUID(),payloadHash:'h',actorId:'actor'})}))()`
 const [d1,d2]=await Promise.all([a.evaluate(distinct),b.evaluate(distinct)]);assert.notEqual(d1.value.id,d2.value.id)
 const save=`(async()=>manager.withProjectLock('p',ctx=>makeMaterials(ctx).save({projectId:'p',actorId:'actor',idempotencyKey:'same-material',bytes:new Blob(['browser content'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true})))()`
 const [s1,s2]=await Promise.all([a.evaluate(save),b.evaluate(save)]);assert.equal(s1.ok,true,JSON.stringify(s1));assert.deepEqual(s1.value.ref,s2.value.ref)
 const ref=s1.value.ref,metadata=s1.value.metadata
 assert.equal(metadata.sha256,'04b1465d13f824d36c712f2ff10d73c27947934faa0a67148b28517f8b86d749') // independently checked with shasum -a 256
 console.log('PASS real Chrome: two tabs allocate IDs and save identical idempotent material concurrently')
 await a.evaluate('db.close();true');await a.call('Page.reload');await wait(()=>a.evaluate('document.readyState === "complete"'),'reload')
 await setup(a)
 const restored=await a.evaluate(`(async()=>{const m=makeMaterials(undefined);const r=await m.get({projectId:'p',ref:${JSON.stringify(ref)}});return r.ok?{ok:true,text:await r.value.text()}:r})()`)
 assert.deepEqual(restored,{ok:true,text:'browser content'})
 const lookup=await a.evaluate(`(async()=>{const ids=makeIds(undefined);return ids.lookupAllocation({scope:{kind:'project',projectId:'p'},namespace:'asset',actorId:'actor',idempotencyKey:'same'})})()`);assert.equal(lookup.value.id,x.value.id)
 console.log('PASS real Chrome: ID, blob, metadata and SHA-256 verification survive reload')
 const pinned=await a.evaluate(`(async()=>manager.withProjectLock('p',async ctx=>{const p={projectId:'p',ref:${JSON.stringify(ref)},actorId:'actor',idempotencyKey:'pin',operationId:'mock-operation'};const without=await makeMaterials(ctx).pin(p);const withMock=await makeMaterials(ctx,{journalCheck:async()=>ok(true)}).pin(p);return ok({without,withMock})}))()`)
 assert.equal(pinned.value.without.error.code,'RECOVERY_REQUIRED');assert.equal(pinned.value.withMock.value.metadata.state,'pinned')
 const pinReceipt=await b.evaluate(`(async()=>makeMaterials(undefined).getPinReceipt({projectId:'p',operationId:'mock-operation',materialId:${JSON.stringify(ref.id)}}))()`)
 assert.equal(pinReceipt.value.operationId,'mock-operation')
 console.log('PASS real Chrome: pin and receipt persist atomically; journal authorization uses a mock verifier')
 const corrupted=await a.evaluate(`(async()=>manager.withProjectLock('p',ctx=>db.transaction(['materials'],'readwrite',tx=>tx.put('materials',{materialId:${JSON.stringify(ref.id)},projectId:'p',blob:new Blob(['browser contenX'])}),{context:ctx,scope:{kind:'project',projectId:'p'}})))()`)
 assert.equal(corrupted.ok,true)
 const failedDigest=await a.evaluate(`(async()=>makeMaterials(undefined).get({projectId:'p',ref:${JSON.stringify(ref)}}))()`)
 assert.equal(failedDigest.error.code,'CORRUPT_DATA')
 console.log('PASS real Chrome: changed bytes fail SHA-256 verification')
 const quota=await a.evaluate(`(async()=>{
  const count=()=>new Promise((resolve,reject)=>{const req=indexedDB.open(${JSON.stringify(dbName)});req.onsuccess=()=>{const conn=req.result,t=conn.transaction(['id_registry','materials','material_metadata','command_receipts']);const names=['id_registry','materials','material_metadata','command_receipts'];const out={};for(const name of names){const r=t.objectStore(name).count();r.onsuccess=()=>out[name]=r.result}t.oncomplete=()=>{conn.close();resolve(out)};t.onerror=()=>reject(t.error)};req.onerror=()=>reject(req.error)});
  const before=await count(),original=IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add=function(...args){if(this.name==='command_receipts')throw new DOMException('simulated quota','QuotaExceededError');return original.apply(this,args)};
  let result;try{result=await manager.withProjectLock('p',ctx=>makeMaterials(ctx).save({projectId:'p',actorId:'actor',idempotencyKey:'quota-save',bytes:new Blob(['quota']),fileName:null,mediaType:'text/plain',mock:true}))}finally{IDBObjectStore.prototype.add=original}
  return {before,result,after:await count()}
 })()`)
 assert.equal(quota.result.error.code,'STORAGE_UNAVAILABLE');assert.deepEqual(quota.after,quota.before)
 console.log('PASS real Chrome: simulated quota during save rolls back ID, Blob, Metadata and Receipt together')
 const aborted=await a.evaluate(`(async()=>manager.withProjectLock('p',ctx=>db.transaction(['id_registry'],'readwrite',async tx=>{await tx.add('id_registry',{idKey:'must-rollback',allocationKey:'rollback'});throw new DOMException('simulated quota','QuotaExceededError')},{context:ctx,scope:{kind:'project',projectId:'p'}})))()`)
 assert.equal(aborted.error.code,'STORAGE_UNAVAILABLE');assert.match(aborted.error.message,/空间不足/)
 const missing=await a.evaluate(`(async()=>db.transaction(['id_registry'],'readonly',tx=>tx.get('id_registry','must-rollback')))()`);assert.equal(missing.ok,true);assert.equal(missing.value,undefined)
 console.log('PASS real Chrome: actual IndexedDB transaction aborts and rolls back on simulated QuotaExceededError')
 await a.evaluate(`globalThis.hold=manager.withProjectLock('p',async ctx=>{globalThis.lostStore=makeMaterials(ctx);globalThis.lostCtx=ctx;globalThis.ready=true;await new Promise(r=>globalThis.release=r);return ok(true)},{operationId:'interrupted'});true`)
 await wait(()=>a.evaluate('!!globalThis.ready'),'lock holder')
 await b.evaluate(`(async()=>{await navigator.locks.request('forge:p045:project:p',{steal:true},async()=>{});return true})()`)
 await wait(async()=>!(await a.evaluate(`manager.guard.check(lostCtx,{kind:'project',projectId:'p'}).ok`)),'guard revoked')
 const lost=await a.evaluate(`(async()=>lostStore.save({projectId:'p',actorId:'actor',idempotencyKey:'after-loss',bytes:new Blob(['no']),fileName:null,mediaType:null,mock:true}))()`)
 assert.equal(lost.error.code,'LOCK_LOST');await a.evaluate('release();true')
 console.log('PASS real Chrome: stolen project lock rejects subsequent material writes')
 // Keep an unmanaged v1 connection open, forcing a real blocked upgrade.
 const blockedName=`${dbName}-blocked`
 await a.evaluate(`(async()=>{globalThis.blocker=await new Promise((resolve,reject)=>{const r=indexedDB.open(${JSON.stringify(blockedName)},1);r.onupgradeneeded=()=>r.result.createObjectStore('legacy');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});return true})()`)
 const blocked=await b.evaluate(`(async()=>{const {DatabaseManager}=await import('/src/infrastructure/database/database.ts');globalThis.blockedDb=new DatabaseManager(manager.guard,indexedDB,${JSON.stringify(blockedName)});return manager.withGlobalDirectoryLock(ctx=>blockedDb.open(ctx))})()`)
 assert.equal(blocked.error.code,'STORAGE_UNAVAILABLE');assert.match(blocked.error.message,/阻塞/)
 await a.evaluate('blocker.close();true');await sleep(250)
 const oldVersion=await a.evaluate(`(async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(${JSON.stringify(blockedName)});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});const v=db.version;db.close();return v})()`)
 assert.equal(oldVersion,1)
 console.log('PASS real Chrome: blocked upgrade returns error and late upgrade does not overwrite old database')
 await a.evaluate('db.close();true');await b.evaluate('db.close();true')
 await a.evaluate(`(async()=>{await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(${JSON.stringify(dbName)});r.onsuccess=resolve;r.onerror=()=>reject(r.error)});return true})()`)
 const deleted=await a.evaluate(`(async()=>manager.withGlobalDirectoryLock(ctx=>db.open(ctx)))()`)
 assert.equal(deleted.error.code,'STORAGE_UNAVAILABLE');assert.match(deleted.error.message,/清除/)
 console.log('PASS real Chrome: cleared database is not silently recreated by ordinary open')
}finally{
 for(const {ws} of sockets)ws.close();browser?.kill();server?.close();await vite?.close();await sleep(200);await rm(profile,{recursive:true,force:true})
}
