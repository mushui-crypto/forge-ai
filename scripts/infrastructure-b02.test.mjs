import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager,DATABASE_VERSION} from '../src/infrastructure/database/database.ts'
import {createPersistentIdGenerator} from '../src/infrastructure/identity/persistent-id-generator.ts'
import {createMaterialStorage} from '../src/infrastructure/material/material-storage.ts'
import {storageCapabilities,estimateStorage,requestPersistentStorage} from '../src/infrastructure/database/storage-capacity.ts'
import {ok} from '../src/infrastructure/result/result.ts'

const locks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const code=x=>x.ok?'OK':x.error.code
async function fixture(fn){
 const manager=createLockManager({locks}),db=new DatabaseManager(manager.guard,indexedDB,`forge-test-${crypto.randomUUID()}`)
 let testError
 const result=await manager.withGlobalDirectoryLock(async global=>{
  assert.equal(code(await db.initialize(global)),'OK')
  return manager.withProjectLock('project-A',async ctx=>{
   const ids=createPersistentIdGenerator({db,guard:manager.guard,context:ctx,locks})
   const materials=createMaterialStorage({db,guard:manager.guard,context:ctx,locks,journalCheck:async()=>ok(true)}) // simulated future trusted journal verifier
   try {await fn({manager,db,ctx,ids,materials})} catch(error) {testError=error}
   return ok(true)
  },{context:global})
 })
 db.close();if(testError)throw testError;assert.equal(code(result),'OK')
}
const allocation=(candidate,key='key')=>({scope:{kind:'project',projectId:'project-A'},namespace:'asset',candidate,idempotencyKey:key,payloadHash:'hash-1',actorId:'actor'})
const cmd=(key='save')=>({projectId:'project-A',actorId:'actor',idempotencyKey:key,bytes:new Blob(['example'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true})

test('database init, readonly reopen and unsupported schema do not overwrite newer data',()=>fixture(async({db,manager})=>{
 const name=db.name;db.close();const ro=new DatabaseManager(manager.guard,indexedDB,name);assert.equal(code(await ro.openReadOnly()),'OK');ro.close()
 const newer=await new Promise((resolve,reject)=>{const r=indexedDB.open(name,DATABASE_VERSION+1);r.onupgradeneeded=()=>r.result.createObjectStore('future');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});newer.close()
 const old=new DatabaseManager(manager.guard,indexedDB,name);assert.equal(code(await old.openReadOnly()),'UNSUPPORTED_SCHEMA')
 const inspect=await new Promise((resolve,reject)=>{const r=indexedDB.open(name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});assert.ok(inspect.objectStoreNames.contains('future'));inspect.close()
}))
test('known version 1 upgrades atomically and preserves existing records',async()=>{
 const name=`forge-upgrade-${crypto.randomUUID()}`
 const v1=await new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>{const d=r.result;const ids=d.createObjectStore('id_registry',{keyPath:'idKey'});ids.createIndex('allocationKey','allocationKey',{unique:true});const legacy=d.createObjectStore('legacy_id_mappings',{keyPath:'legacyKey'});legacy.createIndex('mappingCommandKey','mappingCommandKey',{unique:true});legacy.createIndex('targetKey','targetKey',{unique:true});for(const [store,keyPath] of [['materials','materialId'],['material_metadata','materialId'],['material_pin_receipts','receiptKey'],['command_receipts','commandKey']])d.createObjectStore(store,{keyPath})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
 await new Promise((resolve,reject)=>{const t=v1.transaction('id_registry','readwrite');t.objectStore('id_registry').add({idKey:'preserved',allocationKey:'old'});t.oncomplete=resolve;t.onerror=()=>reject(t.error)});v1.close()
 const manager=createLockManager({locks}),db=new DatabaseManager(manager.guard,indexedDB,name)
 const result=await manager.withGlobalDirectoryLock(async context=>db.open(context));assert.equal(code(result),'OK')
 assert.equal((await db.transaction(['id_registry'],'readonly',tx=>tx.get('id_registry','preserved'))).value.idKey,'preserved');db.close()
})
test('global legacy project mapping takes directory then project then registry lock and reuses the ID',async()=>{
 const calls=[],ordered={request:async(name,options,callback)=>{calls.push(name);return callback({name,mode:'exclusive'})}}
 const manager=createLockManager({locks:ordered}),db=new DatabaseManager(manager.guard,indexedDB,`forge-global-${crypto.randomUUID()}`)
 const result=await manager.withGlobalDirectoryLock(async context=>{
  assert.equal(code(await db.initialize(context)),'OK')
  const command={scope:{kind:'global'},namespace:'project',legacyId:{kind:'string',value:'old-project'},rawSnapshotRef:'snapshot',idempotencyKey:'global-map',payloadHash:'hash',actorId:'actor'}
  const unavailable=createPersistentIdGenerator({db,guard:manager.guard,context,locks:ordered})
  assert.equal(code(await unavailable.mapLegacy(command)),'LOCK_UNAVAILABLE')
  const ids=createPersistentIdGenerator({db,guard:manager.guard,context,locks:ordered,lockManager:manager})
  const first=await ids.mapLegacy(command),second=await ids.mapLegacy(command)
  assert.equal(code(first),'OK');assert.deepEqual(first,second);assert.ok(calls[1].startsWith('forge:p045:project:'));assert.equal(calls[2],'forge:p045:id-registry')
  return ok(true)
 })
 db.close();assert.equal(code(result),'OK')
})
test('global project allocation retry checks the original target project lock',async()=>{
 const manager=createLockManager({locks}),db=new DatabaseManager(manager.guard,indexedDB,`forge-global-allocate-${crypto.randomUUID()}`)
 const result=await manager.withGlobalDirectoryLock(async global=>{
  assert.equal(code(await db.initialize(global)),'OK')
  const base=createPersistentIdGenerator({db,guard:manager.guard,context:global,locks}),id=base.candidate({namespace:'project'}).value,other=base.candidate({namespace:'project'}).value
  const alloc=candidate=>({scope:{kind:'global'},namespace:'project',candidate,actorId:'actor',idempotencyKey:'new-project',payloadHash:'hash'})
  const create=await manager.withProjectLock(id,ctx=>createPersistentIdGenerator({db,guard:manager.guard,context:ctx,locks}).allocate(alloc(id)),{context:global});assert.equal(create.value.id,id)
  const wrong=await manager.withProjectLock(other,ctx=>createPersistentIdGenerator({db,guard:manager.guard,context:ctx,locks}).allocate(alloc(other)),{context:global});assert.equal(code(wrong),'PROJECT_MISMATCH')
  const retry=await manager.withProjectLock(id,ctx=>createPersistentIdGenerator({db,guard:manager.guard,context:ctx,locks}).allocate(alloc(other)),{context:global});assert.equal(retry.value.id,id)
  return ok(true)
 });db.close();assert.equal(code(result),'OK')
})
test('allocation is unique, idempotent and persists; legacy mapping preserves original',()=>fixture(async({db,ids})=>{
 const one=ids.candidate({namespace:'asset'}).value,two=ids.candidate({namespace:'asset'}).value
 const first=await ids.allocate(allocation(one));assert.equal(first.value.id,one)
 assert.equal((await ids.allocate(allocation(two))).value.id,one)
 assert.equal(code(await ids.allocate({...allocation(two),payloadHash:'other'})),'IDEMPOTENCY_CONFLICT')
 assert.equal(code(await ids.allocate({...allocation(two),actorId:'other'})),'IDEMPOTENCY_CONFLICT')
 assert.equal(code(await ids.allocate(allocation(one,'different'))),'ID_COLLISION')
 assert.equal((await ids.isAllocated({scope:{kind:'project',projectId:'project-A'},namespace:'asset',id:one})).value,true)
 assert.equal((await ids.lookupAllocation({scope:{kind:'project',projectId:'project-A'},namespace:'asset',actorId:'actor',idempotencyKey:'key'})).value.id,one)
 assert.equal(code(await ids.lookupAllocation({scope:{kind:'project',projectId:'project-A'},namespace:'asset',actorId:'other',idempotencyKey:'key'})),'IDEMPOTENCY_CONFLICT')
 const mapping={scope:{kind:'project',projectId:'project-A'},namespace:'asset',legacyId:{kind:'number',value:17},rawSnapshotRef:'snapshot',idempotencyKey:'legacy-1',payloadHash:'legacy-hash',actorId:'actor'}
 const mapped=await ids.mapLegacy(mapping);assert.equal(code(mapped),'OK');assert.equal((await ids.mapLegacy(mapping)).value.id,mapped.value.id)
 assert.equal((await ids.lookupLegacy({scope:mapping.scope,namespace:'asset',legacyId:mapping.legacyId})).value,mapped.value.id)
 assert.equal(code(await ids.mapLegacy({...mapping,idempotencyKey:'another'})),'MIGRATION_CONFLICT')
 assert.equal(code(await ids.mapLegacy({...mapping,legacyId:{kind:'number',value:18}})),'IDEMPOTENCY_CONFLICT')
 const inspect=await db.transaction(['legacy_id_mappings'],'readonly',tx=>tx.get('legacy_id_mappings',JSON.stringify([JSON.stringify(['project','project-A']),'asset','number',17])))
 assert.equal(inspect.value.legacyId.value,17)
}))
test('material save/read, pin and protected cleanup are durable and project scoped',()=>fixture(async({db,ctx,manager,materials})=>{
 const first=await materials.save(cmd());assert.equal(code(first),'OK');const {ref,metadata}=first.value
 assert.match(ref.uri,/^forge-material:\/\/\/p\//);assert.equal(metadata.sizeBytes,7);assert.match(metadata.sha256,/^[a-f0-9]{64}$/)
 assert.equal(await (await materials.get({projectId:'project-A',ref})).value.text(),'example')
 assert.equal((await materials.getMetadata({projectId:'project-A',ref})).value.sha256,metadata.sha256)
 assert.deepEqual((await materials.save(cmd())).value.ref,ref)
 assert.equal(code(await materials.save({...cmd(),bytes:new Blob(['other'])})),'IDEMPOTENCY_CONFLICT')
 assert.equal(code(await materials.save({...cmd(),bytes:new Blob(['example'],{type:'application/octet-stream'})})),'IDEMPOTENCY_CONFLICT')
 assert.equal(code(await materials.get({projectId:'project-B',ref})),'PROJECT_MISMATCH')
 assert.equal(code(await materials.deleteTemporary({projectId:'project-A',ref,actorId:'actor',idempotencyKey:'delete'})),'RECOVERY_REQUIRED')
 const pin={projectId:'project-A',ref,actorId:'actor',idempotencyKey:'pin',operationId:'operation-1'}
 const noJournal=createMaterialStorage({db,guard:manager.guard,context:ctx,locks})
 assert.equal(code(await noJournal.pin(pin)),'RECOVERY_REQUIRED')
 const pinned=await materials.pin(pin);assert.equal(code(pinned),'OK');assert.equal(pinned.value.metadata.state,'pinned')
 assert.deepEqual((await materials.pin(pin)).value,pinned.value)
 assert.equal((await materials.getPinReceipt({projectId:'project-A',operationId:'operation-1',materialId:ref.id})).value.payloadHash,pinned.value.receipt.payloadHash)
 assert.equal(code(await materials.pin({...pin,idempotencyKey:'other'})),'IDEMPOTENCY_CONFLICT')
 assert.equal(code(await materials.deleteTemporary({projectId:'project-A',ref,actorId:'actor',idempotencyKey:'delete'})),'MATERIAL_REFERENCED')
 db.close()
 const reopened=new DatabaseManager(manager.guard,indexedDB,db.name);assert.equal(code(await reopened.openReadOnly()),'OK')
 const after=createMaterialStorage({db:reopened,guard:manager.guard,context:ctx,locks});assert.equal(await (await after.get({projectId:'project-A',ref})).value.text(),'example');reopened.close()
}))
test('temporary cleanup requires reference evidence and produces idempotent receipt',()=>fixture(async({db,ctx,manager,materials})=>{
 const ref=(await materials.save(cmd('cleanup'))).value.ref
 const referenced=createMaterialStorage({db,guard:manager.guard,context:ctx,locks,referenceCheck:async()=>ok(true)})
 const command={projectId:'project-A',ref,actorId:'actor',idempotencyKey:'del'}
 assert.equal(code(await referenced.deleteTemporary(command)),'MATERIAL_REFERENCED')
 const safe=createMaterialStorage({db,guard:manager.guard,context:ctx,locks,referenceCheck:async()=>ok(false)})
 assert.deepEqual((await safe.deleteTemporary(command)).value,{deleted:true})
 assert.deepEqual((await safe.deleteTemporary(command)).value,{deleted:true})
 assert.deepEqual((await safe.deleteTemporary({...command,idempotencyKey:'new'})).value,{deleted:false})
 assert.equal((await safe.exists({projectId:'project-A',ref})).value,false)
}))
test('SHA mismatch, transaction abort, quota and lock loss never silently write',()=>fixture(async({db,ctx,manager,materials})=>{
 const ref=(await materials.save(cmd('integrity'))).value.ref
 await db.transaction(['materials'],'readwrite',tx=>tx.put('materials',{materialId:ref.id,projectId:'project-A',blob:new Blob(['tamper!'])}),{context:ctx,scope:{kind:'project',projectId:'project-A'}})
 assert.equal(code(await materials.get({projectId:'project-A',ref})),'CORRUPT_DATA')
 assert.equal(code(await materials.pin({projectId:'project-A',ref,actorId:'actor',idempotencyKey:'pin',operationId:'op'})),'CORRUPT_DATA')
 const aborted=await db.transaction(['id_registry'],'readwrite',async tx=>{await tx.add('id_registry',{idKey:'rollback'});throw new DOMException('quota','QuotaExceededError')},{context:ctx,scope:{kind:'project',projectId:'project-A'}})
 assert.equal(code(aborted),'STORAGE_UNAVAILABLE');assert.match(aborted.error.message,/空间不足/)
 assert.equal((await db.transaction(['id_registry'],'readonly',tx=>tx.get('id_registry','rollback'))).value,undefined)
 assert.equal(code(await db.transaction(['id_registry'],'readwrite',async tx=>tx.add('id_registry',{idKey:'bad'}),{context:ctx,scope:{kind:'project',projectId:'project-B'}})),'PROJECT_MISMATCH')
}))
test('generic Blob storage supports image, text, JSON and binary MIME types',()=>fixture(async({materials})=>{
 for(const [i,type] of ['image/png','image/jpeg','image/webp','image/svg+xml','image/gif','application/json','text/plain','application/octet-stream'].entries()){
  const input={projectId:'project-A',actorId:'actor',idempotencyKey:`mime-${i}`,bytes:new Blob([new Uint8Array([0,1,2,i])],{type}),fileName:null,mediaType:type,mock:true}
  const saved=await materials.save(input);assert.equal(code(saved),'OK');assert.equal(saved.value.metadata.mediaType,type)
  const read=await materials.get({projectId:'project-A',ref:saved.value.ref});assert.deepEqual([...new Uint8Array(await read.value.arrayBuffer())],[0,1,2,i])
 }
}))
test('corrupt unknown records do not get overwritten or returned as allocations',()=>fixture(async({db,ctx,ids})=>{
 const input=allocation(ids.candidate({namespace:'asset'}).value,'broken');const scope={kind:'project',projectId:'project-A'}
 const ak=JSON.stringify([JSON.stringify(['project','project-A']),'asset','broken'])
 await db.transaction(['id_registry'],'readwrite',tx=>tx.add('id_registry',{idKey:'unknown',allocationKey:ak,payloadHash:'hash-1'}),{context:ctx,scope})
 assert.equal(code(await ids.allocate(input)),'CORRUPT_DATA')
 assert.equal(code(await ids.lookupAllocation({scope,namespace:'asset',actorId:'actor',idempotencyKey:'broken'})),'CORRUPT_DATA')
 assert.equal((await db.transaction(['id_registry'],'readonly',tx=>tx.get('id_registry','unknown'))).value.idKey,'unknown')
}))
test('storage capacity APIs distinguish unsupported, denied and errors',async()=>{
 assert.deepEqual(storageCapabilities({}),{estimateAvailable:false,persistAvailable:false,persistedAvailable:false})
 assert.equal((await estimateStorage({})).value,null)
 assert.equal((await requestPersistentStorage({persist:async()=>false})).value,false)
 assert.equal(code(await estimateStorage({estimate:async()=>{throw Error('x')}})),'STORAGE_UNAVAILABLE')
})
test('an erased database is not silently recreated by ordinary open',()=>fixture(async({db,ctx,materials})=>{
 await materials.save(cmd('before-delete'));const name=db.name;db.close()
 await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(name);r.onsuccess=resolve;r.onerror=()=>reject(r.error)})
 const reopened=await db.open(ctx);assert.equal(code(reopened),'STORAGE_UNAVAILABLE');assert.match(reopened.error.message,/清除/)
 const readOnly=await db.openReadOnly();assert.equal(code(readOnly),'STORAGE_UNAVAILABLE')
 assert.equal(code(await db.initialize(ctx)),'OK') // explicit choice, not automatic recovery
}))
test('write guard loss between requests aborts the entire transaction',async()=>{
 let readOnly=false
 const manager=createLockManager({locks,isReadOnly:()=>readOnly}),db=new DatabaseManager(manager.guard,indexedDB,`forge-guard-${crypto.randomUUID()}`)
 const result=await manager.withGlobalDirectoryLock(async global=>{
  assert.equal(code(await db.initialize(global)),'OK')
  return manager.withProjectLock('p',async ctx=>{
   const value=await db.transaction(['id_registry'],'readwrite',async tx=>{await tx.add('id_registry',{idKey:'must-abort',allocationKey:'guard'});readOnly=true;await tx.add('id_registry',{idKey:'never',allocationKey:'never'});return true},{context:ctx,scope:{kind:'project',projectId:'p'}})
   assert.equal(code(value),'READ_ONLY');readOnly=false
   assert.equal((await db.transaction(['id_registry'],'readonly',tx=>tx.get('id_registry','must-abort'))).value,undefined)
   return ok(true)
  },{context:global})
 })
 db.close();assert.equal(code(result),'OK')
})
test('non-IDB await after commit reports recovery required, never a false rollback',()=>fixture(async({db,ctx})=>{
 const result=await db.transaction(['id_registry'],'readwrite',async tx=>{await tx.add('id_registry',{idKey:'committed-before-wait',allocationKey:'commit-before-wait'});await new Promise(r=>setTimeout(r,10));throw Error('late')},{context:ctx,scope:{kind:'project',projectId:'project-A'},operationId:'op-late'})
 assert.equal(code(result),'RECOVERY_REQUIRED');assert.equal(result.error.recoveryId,'op-late')
 assert.equal((await db.transaction(['id_registry'],'readonly',tx=>tx.get('id_registry','committed-before-wait'))).value.idKey,'committed-before-wait')
}))
