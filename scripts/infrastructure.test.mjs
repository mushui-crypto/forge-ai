import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {contractError, diagnosticCauseType, fail, ok, toAsyncResult} from '../src/infrastructure/result/result.ts'
import {createCandidateGenerator} from '../src/infrastructure/identity/id-generator.ts'
import {validateScope, validateCommandReceipt, validateProjectCommandOperation, validateAssetOperationReceipt, validateMaterialPinReceipt} from '../src/infrastructure/validation/scope-validator.ts'
import {createLockManager, projectLockName} from '../src/infrastructure/concurrency/lock-manager.ts'
import {requireWrite} from '../src/infrastructure/runtime/write-guard.ts'

const code = result => result.ok ? 'OK' : result.error.code
const project = id => ({kind:'project',projectId:id})
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
function mockLocks({releaseFails=false}={}) {
  const queues = new Map(), calls=[]
  return {calls, request(name,{signal},callback) {
    calls.push(name)
    return new Promise((resolve,reject)=>{
      const queue=queues.get(name)??[]; queues.set(name,queue)
      const entry={start:async()=>{
        signal.removeEventListener('abort',abort)
        try { const result=await callback({name,mode:'exclusive'}); if(releaseFails) throw Error('release failure secret'); resolve(result) } catch(e) {reject(e)}
        finally {queue.shift(); if(queue.length) queue[0].start(); else queues.delete(name)}
      }}
      const abort=()=>{const index=queue.indexOf(entry);if(index>=0){queue.splice(index,1);reject(new DOMException('aborted','AbortError'));if(!queue.length)queues.delete(name)}}
      signal.addEventListener('abort',abort,{once:true});queue.push(entry);if(queue.length===1)entry.start()
    })
  }}
}

test('Result and errors preserve stable codes, retryability and safe async diagnostics',async()=>{
  assert.deepEqual(ok(3),{ok:true,value:3})
  assert.equal(code(fail(contractError('LOCK_TIMEOUT','timeout',true))),'LOCK_TIMEOUT')
  assert.equal((await toAsyncResult(async()=>42)).value,42)
  const result=await toAsyncResult(async()=>{throw Error('sk-secret')})
  assert.equal(code(result),'VALIDATION_ERROR');assert.equal(result.error.retryable,false)
  assert.equal(diagnosticCauseType(result.error),'Error');assert.ok(!JSON.stringify(result).includes('sk-secret'))
})
test('scope checks validate runtime values without repair',()=>{
  assert.equal(code(validateScope({kind:'global'})),'OK')
  assert.equal(code(validateScope(project('A'))),'OK')
  assert.equal(code(validateScope(project('\ud800'))),'VALIDATION_ERROR')
  assert.equal(code(validateCommandReceipt({commandScope:{kind:'global'},projectId:null})),'OK')
  assert.equal(code(validateCommandReceipt({commandScope:project('A'),projectId:'A'})),'OK')
  assert.equal(code(validateCommandReceipt({commandScope:{kind:'global'},projectId:'A'})),'VALIDATION_ERROR')
  assert.equal(code(validateCommandReceipt({commandScope:project('A')})),'VALIDATION_ERROR')
  assert.equal(code(validateCommandReceipt({commandScope:project('A'),projectId:'B'})),'PROJECT_MISMATCH')
  assert.equal(code(validateProjectCommandOperation({commandScope:{kind:'global'},projectId:null,targetProjectId:'A'})),'OK')
  assert.equal(code(validateProjectCommandOperation({commandScope:{kind:'global'},projectId:null,targetProjectId:''})),'VALIDATION_ERROR')
  assert.equal(code(validateProjectCommandOperation({commandScope:project('A'),projectId:'A',targetProjectId:'A'})),'OK')
  assert.equal(code(validateProjectCommandOperation({commandScope:project('A'),projectId:'A',targetProjectId:'B'})),'PROJECT_MISMATCH')
  assert.equal(code(validateAssetOperationReceipt({projectId:'A'},'A')),'OK')
  assert.equal(code(validateMaterialPinReceipt({projectId:'A'},'A')),'OK')
  assert.equal(code(validateAssetOperationReceipt({},'A')),'VALIDATION_ERROR')
  assert.equal(code(validateAssetOperationReceipt({projectId:'A'},'B')),'PROJECT_MISMATCH')
  assert.equal(code(validateMaterialPinReceipt({projectId:'A'},'B')),'PROJECT_MISMATCH')
  const value={commandScope:project('A'),projectId:'B'};validateCommandReceipt(value);assert.equal(value.projectId,'B')
})
test('candidate IDs use only crypto UUID v4 and do not persist',async()=>{
  const uuid='12345678-1234-4123-8123-123456789abc',gen=createCandidateGenerator({randomUUID:()=>uuid})
  assert.equal(gen.candidate({namespace:'material'}).value,uuid)
  assert.equal(gen.candidate({namespace:'asset_version'}).value,`asset_version-${uuid}`)
  assert.equal(code(createCandidateGenerator(null).candidate({namespace:'task'})),'ID_ALLOCATION_FAILED')
  assert.equal(code(createCandidateGenerator({randomUUID:()=>{throw Error('secret')}}).candidate({namespace:'task'})),'ID_ALLOCATION_FAILED')
  assert.equal(code(createCandidateGenerator({randomUUID:()=> 'invalid'}).candidate({namespace:'task'})),'ID_ALLOCATION_FAILED')
  const actual=createCandidateGenerator().candidate({namespace:'task'});assert.match(actual.value,/^task-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  const source=await readFile(new URL('../src/infrastructure/identity/id-generator.ts',import.meta.url),'utf8')
  assert.doesNotMatch(source,/Math\.random|Date\.|localStorage|indexedDB/)
  assert.equal('allocate' in gen,false)
})
test('lock manager acquires, releases, guards and reuses an explicit context',async()=>{
  const locks=mockLocks(),manager=createLockManager({locks});let saved
  assert.equal(code(requireWrite(manager.guard,undefined,project('A'))),'LOCK_LOST')
  const result=await manager.withProjectLock('A',async ctx=>{
    saved=ctx;assert.equal(code(requireWrite(manager.guard,ctx,project('A'))),'OK')
    assert.equal(code(requireWrite(manager.guard,ctx,project('B'))),'PROJECT_MISMATCH')
    return manager.withProjectLock('A',async inner=>{assert.strictEqual(inner,ctx);return ok('done')},{context:ctx})
  })
  assert.deepEqual(result,ok('done'));assert.equal(locks.calls.length,1)
  assert.equal(code(requireWrite(manager.guard,saved,project('A'))),'LOCK_LOST')
  assert.equal(code(requireWrite(manager.guard,{},project('A'))),'LOCK_LOST')
  assert.notEqual(projectLockName('directory'), 'forge:p045:directory')
})
test('same project serializes, different projects and global lock remain independent',async()=>{
  const manager=createLockManager({locks:mockLocks()});let release;const gate=new Promise(r=>release=r);let entered=false
  const first=manager.withProjectLock('A',async()=>{await gate;return ok(1)})
  const same=manager.withProjectLock('A',async()=>{entered=true;return ok(2)})
  assert.equal(code(await manager.withProjectLock('B',async()=>ok(3))),'OK')
  assert.equal(code(await manager.withGlobalDirectoryLock(async()=>ok(4))),'OK')
  assert.equal(entered,false);release();assert.equal((await first).value,1);assert.equal((await same).value,2)
})
test('timeout, unavailable, callback errors and release errors fail closed',async()=>{
  const manager=createLockManager({locks:mockLocks()});let release;const gate=new Promise(r=>release=r);let called=false
  const first=manager.withProjectLock('A',async()=>{await gate;return ok(1)})
  const timeout=await manager.withProjectLock('A',async()=>{called=true;return ok(2)},{timeoutMs:10})
  assert.equal(code(timeout),'LOCK_TIMEOUT');assert.equal(called,false);release();await first
  const readonly=createLockManager({locks:null});assert.equal(readonly.isWriteAvailable(),false)
  assert.equal(code(await readonly.withProjectLock('A',async()=>{called=true;return ok(1)})),'READ_ONLY');assert.equal(called,false)
  const explicitlyReadOnly=createLockManager({locks:mockLocks(),isReadOnly:()=>true})
  assert.equal(code(await explicitlyReadOnly.withProjectLock('A',async()=>{called=true;return ok(1)})),'READ_ONLY');assert.equal(called,false)
  assert.equal(code(await manager.withProjectLock('\ud800',async()=>{called=true;return ok(1)})),'VALIDATION_ERROR');assert.equal(called,false)
  assert.equal(code(await manager.withProjectLock('A',async()=>{throw Error('private')})),'VALIDATION_ERROR')
  const interrupted=await manager.withProjectLock('A',async()=>{throw Error('private')},{operationId:'interrupted-op'})
  assert.equal(code(interrupted),'RECOVERY_REQUIRED');assert.equal(interrupted.error.recoveryId,'interrupted-op')
  const nested=await manager.withProjectLock('A',async ctx=>manager.withProjectLock('A',async()=>{throw Error('private')},{context:ctx}),{operationId:'outer-op'})
  assert.equal(code(nested),'RECOVERY_REQUIRED');assert.equal(nested.error.recoveryId,'outer-op')
  const releaseFail=createLockManager({locks:mockLocks({releaseFails:true})})
  let ctx;const failure=await releaseFail.withProjectLock('A',async c=>{ctx=c;return ok(1)},{operationId:'op-1'})
  assert.equal(code(failure),'RECOVERY_REQUIRED');assert.equal(failure.error.recoveryId,'op-1');assert.equal(code(requireWrite(releaseFail.guard,ctx,project('A'))),'LOCK_LOST')
  const failureNoOperation=await releaseFail.withProjectLock('A',async()=>ok(1));assert.equal(code(failureNoOperation),'LOCK_LOST')
  const reject=createLockManager({locks:{request:async()=>{throw Error('not available')}}})
  assert.equal(code(await reject.withProjectLock('A',async()=>{called=true;return ok(1)})),'LOCK_UNAVAILABLE');assert.equal(called,false)
})
test('global then project nesting works; reversed or distinct project nesting fails',async()=>{
  const manager=createLockManager({locks:mockLocks()})
  const result=await manager.withGlobalDirectoryLock(async global=>manager.withProjectLock('A',async both=>{
    assert.equal(code(requireWrite(manager.guard,both,{kind:'global'})),'OK')
    assert.equal(code(requireWrite(manager.guard,both,project('A'))),'OK')
    assert.equal(code(await manager.withProjectLock('B',async()=>ok(1),{context:both})),'VALIDATION_ERROR')
    return ok(true)
  },{context:global}))
  assert.equal(result.value,true)
  const reverse=await manager.withProjectLock('A',async ctx=>manager.withGlobalDirectoryLock(async()=>ok(1),{context:ctx}));assert.equal(code(reverse),'VALIDATION_ERROR')
  await pause(0)
})
