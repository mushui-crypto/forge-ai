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
const freePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})})
const wait=async(fn,label)=>{for(let i=0;i<100;i++){try{if(await fn())return}catch{}await sleep(50)}throw Error(`Timed out: ${label}`)}
const profile=await mkdtemp(path.join(os.tmpdir(),'forge-lock-b01-'))
const debugPort=await freePort(),port=await freePort()
let browser,server,vite
const sockets=[]
try {
  vite=await createServer({configFile:false,server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
  server=http.createServer((req,res)=>{if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Lock infrastructure test</title>')}else vite.middlewares(req,res)})
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
  const url=`http://127.0.0.1:${port}/`
  const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,url]
  if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
  browser=spawn(chrome,args,{stdio:'ignore'})
  await wait(async()=>(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,'Chrome')
  async function page(newTab=false){
    if(newTab)await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})
    const tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()
    const tab=tabs.find(t=>t.type==='page'&&!sockets.some(s=>s.id===t.id))
    assert.ok(tab)
    const ws=new WebSocket(tab.webSocketDebuggerUrl);sockets.push({id:tab.id,ws})
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
    let id=0;const pending=new Map()
    ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(!m.id||!pending.has(m.id))return;const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)})
    const call=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}))})
    const evalJs=async expression=>{if(expression.startsWith('(await '))expression=`(async()=>(${expression}))()`;const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
    await wait(async()=>await evalJs('location.href')===url,'page origin')
    await evalJs(`(async()=>{const {createLockManager}=await import('/src/infrastructure/concurrency/lock-manager.ts');const {ok}=await import('/src/infrastructure/result/result.ts');globalThis.manager=createLockManager();globalThis.ok=ok})()`)
    return {call,evalJs}
  }
  const a=await page(),b=await page(true)
  assert.equal(await a.evalJs('manager.isWriteAvailable()'),true)
  await a.evalJs(`globalThis.holding=manager.withProjectLock('A',async ctx=>{globalThis.ctx=ctx;await new Promise(resolve=>globalThis.release=resolve);return ok('done')},{operationId:'browser-op'}); true`)
  await wait(()=>a.evalJs('!!globalThis.release'),'first lock acquired')
  assert.equal(await b.evalJs(`(await manager.withProjectLock('A',async()=>ok('unexpected'),{timeoutMs:100})).error.code`),'LOCK_TIMEOUT')
  assert.equal(await b.evalJs(`(await manager.withProjectLock('B',async()=>ok('different'))).value`),'different')
  assert.equal(await b.evalJs(`(await manager.withGlobalDirectoryLock(async()=>ok('global'))).value`),'global')
  assert.equal(await a.evalJs(`manager.guard.check(ctx,{kind:'project',projectId:'A'}).ok`),true)
  assert.equal(await a.evalJs(`manager.guard.check(ctx,{kind:'project',projectId:'B'}).error.code`),'PROJECT_MISMATCH')
  assert.equal(await a.evalJs(`(await manager.withProjectLock('A',async c=>ok(c===ctx),{context:ctx})).value`),true)
  await a.evalJs('release(); true')
  assert.equal(await a.evalJs('(await holding).value'),'done')
  assert.equal(await a.evalJs(`manager.guard.check(ctx,{kind:'project',projectId:'A'}).error.code`),'LOCK_LOST')
  assert.equal(await b.evalJs(`(await manager.withProjectLock('A',async()=>ok('after-release'))).value`),'after-release')
  console.log('PASS real Chrome: two tabs, same-project contention/timeout, independent project/global, guard, nested reuse and release')
  await a.evalJs(`globalThis.holding=manager.withProjectLock('A',async()=>{globalThis.reloadReady=true;await new Promise(()=>{});return ok(1)});true`)
  await wait(()=>a.evalJs('!!globalThis.reloadReady'),'reload lock acquired')
  await a.call('Page.reload')
  await wait(async()=>await b.evalJs(`(await manager.withProjectLock('A',async()=>ok(true),{timeoutMs:500})).ok`),'lock released after reload')
  console.log('PASS real Chrome: closing lock owner execution by reload releases lock to another tab')
  await wait(()=>a.evalJs('document.readyState === "complete"'),'reloaded page')
  await a.evalJs(`(async()=>{const {createLockManager}=await import('/src/infrastructure/concurrency/lock-manager.ts');const {ok}=await import('/src/infrastructure/result/result.ts');globalThis.manager=createLockManager();globalThis.ok=ok})()`)
  await a.evalJs(`globalThis.holding=manager.withProjectLock('A',async ctx=>{globalThis.ctx=ctx;globalThis.stealReady=true;await new Promise(resolve=>globalThis.release=resolve);return ok(1)},{operationId:'stolen-op'});true`)
  await wait(()=>a.evalJs('!!globalThis.stealReady'),'steal lock acquired')
  await b.evalJs(`(async()=>{await navigator.locks.request('forge:p045:project:A',{steal:true},async()=>{});return true})()`)
  await wait(async()=>await a.evalJs(`manager.guard.check(ctx,{kind:'project',projectId:'A'}).ok`)===false,'revocation after steal')
  assert.equal(await a.evalJs(`manager.guard.check(ctx,{kind:'project',projectId:'A'}).error.code`),'LOCK_LOST')
  assert.equal(await a.evalJs('(await holding).error.code'),'RECOVERY_REQUIRED')
  assert.equal(await a.evalJs('(await holding).error.recoveryId'),'stolen-op')
  await a.evalJs('release();true')
  console.log('PASS real Chrome: stolen lock revokes write guard and retains recovery operation ID')
} finally {
  for(const {ws} of sockets)ws.close()
  browser?.kill();server?.close();await vite?.close();await sleep(200);await rm(profile,{recursive:true,force:true})
}
