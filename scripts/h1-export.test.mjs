import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager} from '../src/infrastructure/database/database.ts'
import {createServiceLayer} from '../src/services/index.ts'
import {runProject,prepareRoot,receiptFor,unwrap} from '../src/services/shared.ts'
const browserLocks={request:async(name,opts,cb)=>cb({name,mode:'exclusive'})}
const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.value}
async function fixture(work,fault){const manager=createLockManager({locks:browserLocks}),name='forge-h1-'+crypto.randomUUID(),db=new DatabaseManager(manager.guard,indexedDB,name),deps={db,locks:manager,browserLocks,fault};ok(await manager.withGlobalDirectoryLock(c=>db.initialize(c)));const api=createServiceLayer(deps);const project=ok(await api.project.create({actorId:'test',idempotencyKey:'project',name:'SoulPact',context:{description:'World',visualStyle:'Industrial',constraints:[]},gameSpec:null})).project;const projectId=project.id;const material=ok(await api.asset.saveMaterial({projectId,actorId:'test',idempotencyKey:'material',bytes:new Blob(['actual export bytes'],{type:'text/plain'}),fileName:'source.txt',mediaType:'text/plain',mock:true}));const asset=ok(await api.asset.create({projectId,actorId:'test',idempotencyKey:'asset',name:'Source',type:'text',spec:{usage:'test',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},material:material.ref,actual:material.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null}));const request={projectId,actorId:'test',idempotencyKey:'export',format:'original',sources:[{assetId:asset.asset.id,assetVersionId:asset.version.id}]};try{await work({api,db,deps,manager,name,request,asset,projectId,material})}finally{db.close()}}
test('H1 export creates a fixed source, replays idempotently and refuses project/revision conflicts',()=>fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value;assert.equal(record.status,'prepared');assert.equal(record.sourceSnapshot[0].material.originalFileName,'source.txt')
 assert.deepEqual(ok(await f.api.exports.create({...f.request,sources:[...f.request.sources,...f.request.sources]})).value,record)
 assert.equal((await f.api.exports.create({...f.request,format:'zip'})).error.code,'IDEMPOTENCY_CONFLICT')
 assert.equal((await f.api.exports.get({projectId:'another',exportId:record.id})).error.code,'PROJECT_MISMATCH')
 assert.equal((await f.api.exports.generate({projectId:f.projectId,actorId:'test',idempotencyKey:'stale',exportId:record.id,expectedRevision:999})).error.code,'REVISION_CONFLICT')
 assert.equal(ok(await f.api.exports.list({projectId:f.projectId})).items.length,1)
 const generated=ok(await f.api.exports.generate({projectId:f.projectId,actorId:'test',idempotencyKey:'generate',exportId:record.id,expectedRevision:1})).value
 assert.equal(generated.status,'ready');assert.equal((ok(await f.api.exports.getFile({projectId:f.projectId,exportId:record.id}))).bytes.type,'text/plain')
 assert.equal(await ok(await f.api.exports.getFile({projectId:f.projectId,exportId:record.id})).bytes.text(),'actual export bytes')
 assert.equal(ok(await f.api.exports.generate({projectId:f.projectId,actorId:'test',idempotencyKey:'generate',exportId:record.id,expectedRevision:1})).value.file.id,generated.file.id)
 f.db.close();ok(await f.manager.withGlobalDirectoryLock(c=>f.db.open(c)));assert.equal(ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id})).file.id,generated.file.id)
}))
test('H1 repository rejects source rewrites and transaction abort leaves record/receipt unchanged',()=>fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value
 const result=await runProject(f.deps,f.projectId,async r=>{const op=(await prepareRoot(r,{scope:{kind:'project',projectId:f.projectId},targetProjectId:f.projectId,service:'ExportService',operationName:'generate',actorId:'test',idempotencyKey:'forged',semanticInput:{test:true},storedInput:{test:true},targets:[{repository:'export',aggregateId:record.id}]})).operation;const changed={...record,status:'generating',revision:2,sourceSnapshot:[{...record.sourceSnapshot[0],asset:{...record.sourceSnapshot[0].asset,name:'rewrite'}}]};return r.repos.export.commit({projectId:f.projectId,aggregateId:record.id,expectedRevision:1,receipt:receiptFor(op,changed,new Date().toISOString()),records:[changed],file:null})})
 assert.equal(result.value.error.code,'VERSION_IMMUTABLE');assert.deepEqual(ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id})),record)
}))
test('H1 committed export creation resumes after reopen through OperationRecovery',async()=>{let interrupt=true;await fixture(async f=>{
 const first=await f.api.exports.create(f.request);assert.equal(first.ok,false);f.db.close();ok(await f.manager.withGlobalDirectoryLock(c=>f.db.open(c)))
 const pending=ok(await f.api.recovery.listPending({scope:{kind:'project',projectId:f.projectId}})).items.find(o=>o.service==='ExportService');assert.ok(pending)
 ok(await f.api.recovery.recoverOperation({scope:{kind:'project',projectId:f.projectId},operationId:pending.id,actorId:'test',idempotencyKey:'recover'}));assert.equal(ok(await f.api.exports.list({projectId:f.projectId})).items.length,1)
 },point=>{if(interrupt&&point==='export.after-domain'){interrupt=false;throw Error('injected after commit')}})})
test('H1 failed file generation retains diagnosis and recovers with the original root and file ID',async()=>{let interrupt=true;await fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value,c={projectId:f.projectId,actorId:'test',idempotencyKey:'generate',exportId:record.id,expectedRevision:1};const failed=await f.api.exports.generate(c);assert.equal(failed.ok,false)
 const stored=ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id}));assert.equal(stored.status,'failed');assert.equal(stored.failure.retryable,true)
 f.db.close();ok(await f.manager.withGlobalDirectoryLock(c=>f.db.open(c)));ok(await f.api.exports.recoverOperation({projectId:f.projectId,actorId:'test',idempotencyKey:'recover',operationId:failed.error.recoveryId}));assert.equal(ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id})).status,'ready')
 },point=>{if(interrupt&&point==='export.before-file'){interrupt=false;throw Error('injected file interruption')}})})
test('H1 rejects new exports of trash assets and preserves incomplete export references',()=>fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value;ok(await f.api.asset.changeMetadata({projectId:f.projectId,assetId:f.asset.asset.id,actorId:'test',idempotencyKey:'trash',action:'trash',expectedRevision:1}))
 assert.equal((await f.api.exports.create({...f.request,idempotencyKey:'new'})).error.code,'DEPENDENCY_INVALID')
 assert.equal((await f.api.asset.permanentDelete({projectId:f.projectId,assetId:f.asset.asset.id,actorId:'test',idempotencyKey:'delete',expectedRevision:2})).error.code,'DEPENDENCY_INVALID');assert.equal(ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id})).status,'prepared')
}))
test('H1 Web Lock denial does not create an export or journal',()=>fixture(async f=>{
 const denied=createServiceLayer({...f.deps,locks:createLockManager({locks:null})});const result=await denied.exports.create(f.request);assert.equal(result.ok,false);assert.equal(ok(await f.api.exports.list({projectId:f.projectId})).items.length,0)
 assert.equal(ok(await f.api.recovery.listPending({scope:{kind:'project',projectId:f.projectId}})).items.filter(o=>o.service==='ExportService').length,0)
}))
test('H1 ZIP is readable by independent Python zipfile with exact original bytes and manifest',()=>fixture(async f=>{
 const record=ok(await f.api.exports.create({...f.request,format:'zip'})).value;ok(await f.api.exports.generate({projectId:f.projectId,actorId:'test',idempotencyKey:'zip',exportId:record.id,expectedRevision:1}));const file=ok(await f.api.exports.getFile({projectId:f.projectId,exportId:record.id}));assert.equal(file.metadata.mediaType,'application/zip')
 const {spawnSync}=await import('node:child_process');const result=spawnSync('python3',['-c',"import sys,io,zipfile,json; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; m=json.loads(z.read('manifest.json')); assert len(m['sources'])==1; assert z.read(m['sources'][0]['path'])==b'actual export bytes'"],{input:Buffer.from(await file.bytes.arrayBuffer())});assert.equal(result.status,0,result.stderr.toString())
}))
test('H1 v3 upgrade preserves rows and an aborted schema transaction leaves v3 unchanged',async()=>{
 const name='forge-h1-upgrade-'+crypto.randomUUID(),manager=createLockManager({locks:browserLocks}),db=new DatabaseManager(manager.guard,indexedDB,name);ok(await manager.withGlobalDirectoryLock(c=>db.initialize(c)));const raw=await new Promise((res,rej)=>{const r=indexedDB.open(name);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});const names=[...raw.objectStoreNames].filter(n=>!n.startsWith('export_')&&!n.startsWith('agent_')),schemas=names.map(name=>{const s=raw.transaction(name).objectStore(name);return {name,keyPath:s.keyPath,indexes:[...s.indexNames].map(n=>{const i=s.index(n);return {name:n,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry}})}});raw.close();db.close()
 const oldName=name+'-v3';const old=await new Promise((res,rej)=>{const r=indexedDB.open(oldName,3);r.onupgradeneeded=()=>{for(const s of schemas){const store=r.result.createObjectStore(s.name,{keyPath:s.keyPath});for(const i of s.indexes)store.createIndex(i.name,i.keyPath,i)}};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});await new Promise((res,rej)=>{const tx=old.transaction('projects','readwrite');tx.objectStore('projects').put({id:'keep',projectId:'keep',data:{name:'original'},revision:5});tx.oncomplete=res;tx.onabort=()=>rej(tx.error)});old.close()
 let writes=0;const guard={check(){return ++writes>=4?{ok:false,error:{code:'LOCK_LOST',message:'injected schema guard loss',retryable:true}}:{ok:true,value:undefined}}};const broken=new DatabaseManager(guard,indexedDB,oldName);const failed=await broken.open({});assert.equal(failed.ok,false)
 const inspect=await new Promise((res,rej)=>{const r=indexedDB.open(oldName);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});assert.equal(inspect.version,3);assert.equal(inspect.objectStoreNames.contains('export_records'),false);inspect.close()
 const upgraded=new DatabaseManager(manager.guard,indexedDB,oldName);ok(await manager.withGlobalDirectoryLock(c=>upgraded.open(c)));const retained=ok(await upgraded.transaction(['projects'],'readonly',tx=>tx.get('projects','keep')));assert.equal(retained.data.name,'original');assert.equal(retained.revision,5);upgraded.close()
})
test('H1 ready export remains readable after source Asset is permanently deleted',()=>fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value;ok(await f.api.exports.generate({projectId:f.projectId,actorId:'test',idempotencyKey:'gen',exportId:record.id,expectedRevision:1}));ok(await f.api.asset.changeMetadata({projectId:f.projectId,actorId:'test',idempotencyKey:'trash',assetId:f.asset.asset.id,expectedRevision:1,action:'trash'}));ok(await f.api.asset.permanentDelete({projectId:f.projectId,actorId:'test',idempotencyKey:'purge',assetId:f.asset.asset.id,expectedRevision:2}));assert.equal((await f.api.asset.get({projectId:f.projectId,assetId:f.asset.asset.id})).ok,false);assert.equal(await ok(await f.api.exports.getFile({projectId:f.projectId,exportId:record.id})).bytes.text(),'actual export bytes');assert.equal(ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id})).sourceSnapshot[0].asset.id,f.asset.asset.id)
}))
test('H1 file transaction rolls back on quota failure and original operation can recover',()=>fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value,original=f.db.transaction.bind(f.db);let injected=false
 f.db.transaction=async(stores,mode,work,write)=>original(stores,mode,async tx=>{if(mode!=='readwrite'||!stores.includes('export_files'))return work(tx);return work({...tx,put:async(store,value)=>{if(store==='export_records'&&value.data?.status==='ready'&&!injected){injected=true;throw new DOMException('injected quota','QuotaExceededError')}return tx.put(store,value)}})},write)
 const command={projectId:f.projectId,actorId:'test',idempotencyKey:'quota',exportId:record.id,expectedRevision:1},result=await f.api.exports.generate(command);assert.equal(result.ok,false)
 const rows=ok(await f.db.transaction(['export_files'],'readonly',tx=>tx.getAll('export_files')));assert.equal(rows.length,0);assert.equal(ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id})).status,'failed')
 f.db.transaction=original;ok(await f.api.exports.recoverOperation({projectId:f.projectId,actorId:'test',idempotencyKey:'recover-quota',operationId:result.error.recoveryId}));assert.equal(ok(await f.db.transaction(['export_files'],'readonly',tx=>tx.getAll('export_files'))).length,1)
}))
test('H1 post-file commit interruption recovers original file receipt without regenerating',async()=>{let count=0;await fixture(async f=>{
 const record=ok(await f.api.exports.create(f.request)).value,c={projectId:f.projectId,actorId:'test',idempotencyKey:'post-file',exportId:record.id,expectedRevision:1};const first=await f.api.exports.generate(c);assert.equal(first.ok,false);const before=ok(await f.api.exports.get({projectId:f.projectId,exportId:record.id}));assert.equal(before.status,'ready');f.db.close();ok(await f.manager.withGlobalDirectoryLock(c=>f.db.open(c)));const restored=ok(await f.api.exports.generate(c)).value;assert.equal(restored.file.id,before.file.id);assert.equal(ok(await f.db.transaction(['export_files'],'readonly',tx=>tx.getAll('export_files'))).length,1)
 },point=>{if(point==='export.after-domain'&&++count===3)throw Error('injected post-file')})})
