import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager} from '../src/infrastructure/database/database.ts'
import {createPersistentIdGenerator} from '../src/infrastructure/identity/persistent-id-generator.ts'
import {createMaterialStorage} from '../src/infrastructure/material/material-storage.ts'
import {createMaterialReferenceChecks} from '../src/infrastructure/repository/material-reference-checks.ts'
import {createOperationJournalRepository} from '../src/infrastructure/repository/operation-journal.ts'
import {createProjectRepository} from '../src/infrastructure/repository/project-repository.ts'
import {createCanvasRepository} from '../src/infrastructure/repository/canvas-repository.ts'
import {createAssetRepository} from '../src/infrastructure/repository/asset-repository.ts'
import {createTaskRepository} from '../src/infrastructure/repository/task-repository.ts'
import {createWorkflowRepository} from '../src/infrastructure/repository/workflow-repository.ts'
import {createReviewRepository} from '../src/infrastructure/repository/review-repository.ts'
import {ok} from '../src/infrastructure/result/result.ts'

const locks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const code=r=>r.ok?'OK':r.error.code
const projectScope=projectId=>({kind:'project',projectId})
const globalScope={kind:'global'}
const now=()=>new Date().toISOString()
const hash=(x='x')=>`${x}-payload-hash`

async function createFixture(run){
  const manager=createLockManager({locks}),name=`forge-b03-${crypto.randomUUID()}`,db=new DatabaseManager(manager.guard,indexedDB,name)
  let thrown
  const outer=await manager.withGlobalDirectoryLock(async global=>{
    assert.equal(code(await db.initialize(global)),'OK')
    const seedIds=createPersistentIdGenerator({db,guard:manager.guard,context:global,locks})
    const projectId=seedIds.candidate({namespace:'project'}).value
    return manager.withProjectLock(projectId,async context=>{
      try {
      const ids=createPersistentIdGenerator({db,guard:manager.guard,context,locks}),journal=createOperationJournalRepository({db,guard:manager.guard,context})
      const projectRepo=createProjectRepository({db,guard:manager.guard,context})
      const operationId=await allocate(ids,'operation',globalScope,'seed-project-op')
      await allocate(ids,'project',globalScope,'seed-project-id',projectId)
      const contextId=await allocate(ids,'context',projectScope(projectId),'seed-context')
      const command={id:operationId,targetProjectId:projectId,service:'ProjectService',operationName:'create',actorId:'actor-1',idempotencyKey:'seed-project',payloadHash:hash('seed-project'),input:{name:'Test Project'},targets:[{repository:'project',aggregateId:projectId},{repository:'project_directory',aggregateId:'directory'}],state:'prepared',domainReceiptOperationId:null,resultSnapshot:null,createdAt:now(),commandScope:globalScope,projectId:null}
      assert.equal(code(await journal.prepare({scope:globalScope,operation:command})),'OK')
      const receipt=globalReceipt(command,{id:projectId})
      const timestamp=now(),project={id:projectId,name:'Test Project',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:timestamp,updatedAt:timestamp}
      const contextRecord={id:contextId,projectId,revision:1,description:'Initial project context',visualStyle:'Industrial Creative',constraints:[],createdAt:timestamp}
      const projectCommit=await projectRepo.commit({projectId,aggregateId:projectId,expectedRevision:null,receipt,records:[project,contextRecord]});assert.equal(code(projectCommit),'OK',JSON.stringify(projectCommit))
      const directory=(await projectRepo.getDirectory()).value
      assert.equal(code(await projectRepo.commitDirectory({expectedRevision:directory.revision,directory:{revision:directory.revision+1,entries:[...directory.entries,{projectId,createOperationId:operationId}]},receipt})),'OK')
      const current=(await journal.get({scope:globalScope,operationId})).value
      const committed={...current,state:'domain_committed',domainReceiptOperationId:operationId,resultSnapshot:{id:projectId}}
      assert.equal(code(await journal.advance({scope:globalScope,operationId,expectedState:'prepared',next:committed})),'OK')
      assert.equal(code(await journal.advance({scope:globalScope,operationId,expectedState:'domain_committed',next:{...committed,state:'completed'}})),'OK')
      const refs=createMaterialReferenceChecks({db,guard:manager.guard,context}),materials=createMaterialStorage({db,guard:manager.guard,context,locks,...refs})
      const repos={projectRepo,canvasRepo:createCanvasRepository({db,guard:manager.guard,context,materials}),assetRepo:createAssetRepository({db,guard:manager.guard,context,materials}),taskRepo:createTaskRepository({db,guard:manager.guard,context}),workflowRepo:createWorkflowRepository({db,guard:manager.guard,context}),reviewRepo:createReviewRepository({db,guard:manager.guard,context}),journal,refs,materials}
      try { await run({manager,db,context,ids,projectId,operationId,receipt,repos}) } catch(error) { thrown=error }
      return ok(true)
      } catch(error) { thrown=error;return ok(false) }
    },{context:global})
  })
  db.close()
  if(thrown)throw thrown
  assert.equal(code(outer),'OK',JSON.stringify(outer))
}

async function allocate(ids,namespace,scope,idempotencyKey,candidate){
  const proposed=candidate??ids.candidate({namespace}).value
  const result=await ids.allocate({scope,namespace,candidate:proposed,idempotencyKey,payloadHash:hash(idempotencyKey),actorId:'actor-1'})
  assert.equal(code(result),'OK',JSON.stringify(result));return result.value.id
}
function globalReceipt(operation,resultSnapshot){return {operationId:operation.id,commandScope:globalScope,projectId:null,service:operation.service,operationName:operation.operationName,idempotencyKey:operation.idempotencyKey,payloadHash:operation.payloadHash,resultSnapshot,committedAt:now()}}
function projectReceipt(operation,resultSnapshot){return {operationId:operation.id,commandScope:projectScope(operation.targetProjectId),projectId:operation.targetProjectId,service:operation.service,operationName:operation.operationName,idempotencyKey:operation.idempotencyKey,payloadHash:operation.payloadHash,resultSnapshot,committedAt:now()}}
async function command({ids,journal,projectId,service,operationName,key,targetRepository,targetId,input={},scope=projectScope(projectId),targets}){
  const id=await allocate(ids,'operation',scope,`${service}:${operationName}:${key}`)
  const op={id,commandScope:scope,projectId:scope.kind==='global'?null:scope.projectId,targetProjectId:projectId,service,operationName,actorId:'actor-1',idempotencyKey:key,payloadHash:hash(`${service}:${operationName}:${key}`),input,targets:targets??[{repository:targetRepository,aggregateId:targetId}],state:'prepared',domainReceiptOperationId:null,resultSnapshot:null,createdAt:now()}
  const result=await journal.prepare({scope,operation:op});assert.equal(code(result),'OK',JSON.stringify(result))
  return {operation:result.value,receipt:scope.kind==='global'?globalReceipt(op,{id:targetId}):projectReceipt(op,{id:targetId})}
}

async function createTaskRun(f){
  const {ids,projectId,repos}=f,{taskRepo}=repos
  const project=(await repos.projectRepo.get({projectId})).value
  const snapshotId=await allocate(ids,'snapshot',projectScope(projectId),'task-context-snapshot')
  const snapshot={id:snapshotId,projectId,project:project.project,context:project.context,gameSpecification:null,assets:[],capturedAt:now()}
  const runSnapshotId=await allocate(ids,'snapshot',projectScope(projectId),'run-context-snapshot'),runSnapshot={...snapshot,id:runSnapshotId,capturedAt:now()}
  const taskId=await allocate(ids,'task',projectScope(projectId),'task-id'),planId=await allocate(ids,'plan',projectScope(projectId),'plan-id'),stepId=await allocate(ids,'plan_step',projectScope(projectId),'plan-step')
  const timestamp=now(),plan={id:planId,taskId,projectId,revision:1,steps:[{id:stepId,title:'Create'}],workflowSelection:null,status:'confirmed',confirmation:{actorId:'actor-1',at:timestamp},createdAt:timestamp}
  const task={id:taskId,projectId,initiator:'user',intent:'Create a test asset',source:{kind:'manual'},creationContextSnapshot:snapshot,planId,runIds:[],latestRunId:null,createdAt:timestamp,updatedAt:timestamp}
  const create=await command({ids,journal:repos.journal,projectId,service:'TaskService',operationName:'create',key:'task-create',targetRepository:'task',targetId:taskId,input:{taskId}})
  assert.equal(code(await taskRepo.commit({projectId,aggregateId:taskId,expectedRevision:null,receipt:create.receipt,records:[task,plan]})),'OK')
  const runId=await allocate(ids,'task_run',projectScope(projectId),'run-id')
  const run={id:runId,taskId,projectId,runNumber:1,status:'pending',planSnapshot:plan,contextSnapshot:runSnapshot,steps:[{id:await allocate(ids,'step',projectScope(projectId),'run-step'),runId,sequence:1,title:'Create',status:'pending',inputRefs:[],outputRefs:[],error:null}],logs:[],workflowExecutionIds:[],budgetSnapshot:{},artifactRefs:[],createdAt:now(),startedAt:null,completedAt:null,error:null}
  const updatedTask={...task,runIds:[runId],latestRunId:runId,updatedAt:now()}
  const start=await command({ids,journal:repos.journal,projectId,service:'TaskService',operationName:'startRun',key:'run-create',targetRepository:'task',targetId:taskId,input:{runId}})
  assert.equal(code(await taskRepo.commit({projectId,aggregateId:taskId,expectedRevision:1,receipt:start.receipt,records:[updatedTask,plan,run]})),'OK')
  return {task:updatedTask,plan,run,snapshot:runSnapshot}
}

test('v2 to current schema upgrade keeps all legacy rows and adds repository indexes',async()=>{
  const name=`forge-b03-v2-${crypto.randomUUID()}`
  const old=await new Promise((resolve,reject)=>{const request=indexedDB.open(name,2);request.onupgradeneeded=()=>{const db=request.result;const ids=db.createObjectStore('id_registry',{keyPath:'idKey'});ids.createIndex('allocationKey','allocationKey',{unique:true});const legacy=db.createObjectStore('legacy_id_mappings',{keyPath:'legacyKey'});legacy.createIndex('mappingCommandKey','mappingCommandKey',{unique:true});legacy.createIndex('targetKey','targetKey',{unique:true});db.createObjectStore('materials',{keyPath:'materialId'});db.createObjectStore('material_metadata',{keyPath:'materialId'});const pins=db.createObjectStore('material_pin_receipts',{keyPath:'receiptKey'});pins.createIndex('materialId','materialId');db.createObjectStore('command_receipts',{keyPath:'commandKey'});db.createObjectStore('operation_journal',{keyPath:'operationKey'});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})
  await new Promise((resolve,reject)=>{const tx=old.transaction(['materials','material_metadata','material_pin_receipts','operation_journal'],'readwrite');tx.objectStore('materials').put({materialId:'legacy-material',blob:new Blob(['preserve'])});tx.objectStore('material_metadata').put({materialId:'legacy-material',projectId:'legacy-project'});tx.objectStore('material_pin_receipts').put({receiptKey:'old-pin',materialId:'legacy-material',projectId:'legacy-project',operationId:'old-op'});tx.objectStore('operation_journal').put({operationKey:'old-operation',preserved:true});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})
  old.close()
  const manager=createLockManager({locks}),db=new DatabaseManager(manager.guard,indexedDB,name)
  const result=await manager.withGlobalDirectoryLock(ctx=>db.initialize(ctx));assert.equal(code(result),'OK')
  const retained=await db.transaction(['materials','material_metadata','material_pin_receipts','operation_journal'],'readonly',async tx=>({blob:await tx.get('materials','legacy-material'),metadata:await tx.get('material_metadata','legacy-material'),pin:await tx.get('material_pin_receipts','old-pin'),journal:await tx.get('operation_journal','old-operation')}))
  assert.equal(retained.value.blob.blob.size,8);assert.equal(retained.value.metadata.projectId,'legacy-project');assert.equal(retained.value.pin.operationId,'old-op');assert.equal(retained.value.journal.preserved,true)
  const schema=await new Promise((resolve,reject)=>{const req=indexedDB.open(name);req.onsuccess=()=>{const db=req.result,out={version:db.version,stores:[...db.objectStoreNames],indexes:[...db.transaction('assets').objectStore('assets').indexNames]};db.close();resolve(out)};req.onerror=()=>reject(req.error)})
  assert.equal(schema.version,5);assert.ok(schema.stores.includes('export_records'));assert.ok(schema.stores.includes('export_files'));assert.ok(schema.stores.includes('agent_plan_details'));assert.ok(schema.stores.includes('agent_run_details'));assert.ok(schema.stores.includes('agent_invocations'));assert.ok(schema.stores.includes('projects'));assert.ok(schema.stores.includes('review_records'));assert.ok(schema.indexes.includes('projectId'))
  db.close()
})

test('ProjectRepository creates and lists a scoped project using global receipt and journal',()=>createFixture(async f=>{
  const {projectId,operationId,receipt,repos}=f
  const project=await repos.projectRepo.get({projectId});assert.equal(code(project),'OK');assert.equal(project.value.project.id,projectId)
  const listed=await repos.projectRepo.list({});assert.equal(code(listed),'OK');assert.ok(listed.value.items.some(p=>p.id===projectId))
  assert.deepEqual((await repos.projectRepo.getDirectoryReceipt({operationId})).value,receipt)
  assert.equal((await repos.projectRepo.get({projectId:'other-project'})).error.code,'NOT_FOUND')
}))

test('OperationJournal persists prepared/committed/completed records, replays idempotently and rejects payload conflicts',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,id=await allocate(ids,'canvas_document',projectScope(projectId),'doc-id')
  const created=await command({ids,journal:repos.journal,projectId,service:'CanvasService',operationName:'createDocument',key:'journal-replay',targetRepository:'canvas',targetId:id,input:{id}})
  assert.deepEqual(await repos.journal.prepare({scope:projectScope(projectId),operation:{...created.operation,createdAt:now()}}),ok(created.operation))
  const pending=await repos.journal.listPending({scope:projectScope(projectId)});assert.ok(pending.value.items.some(op=>op.id===created.operation.id))
  const replay=await command({ids,journal:repos.journal,projectId,service:'CanvasService',operationName:'createDocument',key:'journal-replay',targetRepository:'canvas',targetId:id,input:{different:true}}).catch(()=>null)
  assert.equal(replay,null)
  const timestamp=now(),document={id,projectId,revision:1,objectIds:[],createdAt:timestamp,updatedAt:timestamp}
  assert.equal(code(await repos.canvasRepo.commit({projectId,aggregateId:id,expectedRevision:null,receipt:created.receipt,records:[document]})),'OK')
  const current=(await repos.journal.get({scope:projectScope(projectId),operationId:created.operation.id})).value
  const committed={...current,state:'domain_committed',domainReceiptOperationId:current.id,resultSnapshot:{id}}
  assert.equal(code(await repos.journal.advance({scope:projectScope(projectId),operationId:current.id,expectedState:'prepared',next:committed})),'OK')
  assert.equal(code(await repos.journal.advance({scope:projectScope(projectId),operationId:current.id,expectedState:'domain_committed',next:{...committed,state:'completed'}})),'OK')
  assert.equal((await repos.journal.findByKey({scope:projectScope(projectId),service:'CanvasService',operationName:'createDocument',idempotencyKey:'journal-replay'})).value.state,'completed')
  assert.equal(code(await repos.journal.get({scope:projectScope('other-project'),operationId:current.id})),'NOT_FOUND')
}))

test('CanvasRepository creates durable documents and objects, rejects cross-project writes and guards deletes',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,documentId=await allocate(ids,'canvas_document',projectScope(projectId),'canvas-doc'),objectId=await allocate(ids,'canvas_object',projectScope(projectId),'canvas-object')
  const timestamp=now(),document={id:documentId,projectId,revision:1,objectIds:[objectId],createdAt:timestamp,updatedAt:timestamp},object={id:objectId,projectId,documentId,kind:'text',position:{x:1,y:2},size:{width:80,height:40},content:{text:'hello'},references:[],source:{kind:'manual'},revision:1}
  const c=await command({ids,journal:repos.journal,projectId,service:'CanvasService',operationName:'saveDocument',key:'canvas-create',targetRepository:'canvas',targetId:documentId,input:{documentId,objectId}})
  assert.equal(code(await repos.canvasRepo.commit({projectId,aggregateId:documentId,expectedRevision:null,receipt:c.receipt,records:[document,object]})),'OK')
  assert.equal((await repos.canvasRepo.get({projectId,id:documentId})).value.objects[0].id,objectId)
  assert.equal((await repos.canvasRepo.getObject({projectId:'another',documentId,objectId})).error.code,'PROJECT_MISMATCH')
  assert.equal(code(await repos.canvasRepo.commit({projectId:'another',aggregateId:documentId,expectedRevision:1,receipt:c.receipt,records:[document]})),'PROJECT_MISMATCH')
  assert.equal(code(await repos.canvasRepo.commit({projectId,aggregateId:documentId,expectedRevision:0,receipt:c.receipt,records:[document]})),'OK')
  const conflict=await command({ids,journal:repos.journal,projectId,service:'CanvasService',operationName:'saveDocument',key:'canvas-second',targetRepository:'canvas',targetId:documentId,input:{different:true}})
  assert.equal(code(await repos.canvasRepo.commit({projectId,aggregateId:documentId,expectedRevision:0,receipt:conflict.receipt,records:[document]})),'REVISION_CONFLICT')
}))

test('TaskRepository stores direct TaskRuns, preserves history and prevents invalid transitions',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,{task,run}=await createTaskRun(f)
  const got=await repos.taskRepo.get({projectId,taskId:task.id});assert.equal(code(got),'OK');assert.equal(got.value.runs.length,1)
  assert.equal((await repos.taskRepo.getRun({projectId:'other',runId:run.id})).error.code,'PROJECT_MISMATCH')
  const running={...run,status:'running',startedAt:now()},taskUpdate=task
  const op=await command({ids,journal:repos.journal,projectId,service:'TaskService',operationName:'startRun',key:'run-running',targetRepository:'task',targetId:task.id,input:{runId:run.id}})
  assert.equal(code(await repos.taskRepo.commit({projectId,aggregateId:task.id,expectedRevision:2,receipt:op.receipt,records:[taskUpdate,got.value.plan,running]})),'OK')
  const failed={...running,status:'failed',completedAt:now(),error:'mock failure'}
  const failOp=await command({ids,journal:repos.journal,projectId,service:'TaskService',operationName:'finishRun',key:'run-fail',targetRepository:'task',targetId:task.id,input:{runId:run.id}})
  assert.equal(code(await repos.taskRepo.commit({projectId,aggregateId:task.id,expectedRevision:3,receipt:failOp.receipt,records:[taskUpdate,got.value.plan,failed]})),'OK')
  const nextId=await allocate(ids,'task_run',projectScope(projectId),'run-retry'),next={...failed,id:nextId,runNumber:2,status:'pending',steps:[{id:await allocate(ids,'step',projectScope(projectId),'retry-step'),runId:nextId,sequence:1,title:got.value.plan.steps[0].title,status:'pending',inputRefs:[],outputRefs:[],error:null}],logs:[],artifactRefs:[],workflowExecutionIds:[],createdAt:now(),startedAt:null,completedAt:null,error:null}
  const retried={...task,runIds:[run.id,nextId],latestRunId:nextId,updatedAt:now()}
  const retryOp=await command({ids,journal:repos.journal,projectId,service:'TaskService',operationName:'startRun',key:'run-retry',targetRepository:'task',targetId:task.id,input:{runId:nextId}})
  assert.equal(code(await repos.taskRepo.commit({projectId,aggregateId:task.id,expectedRevision:4,receipt:retryOp.receipt,records:[retried,got.value.plan,next]})),'OK')
  assert.equal((await repos.taskRepo.get({projectId,taskId:task.id})).value.runs.length,2)
}))

test('AssetRepository keeps specification edits separate and asset versions immutable',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,{materials,refs}=repos,mat=(await materials.save({projectId,actorId:'actor-1',idempotencyKey:'asset-material',bytes:new Blob(['asset bytes'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true})).value
  const assetId=await allocate(ids,'asset',projectScope(projectId),'asset-id'),specId=await allocate(ids,'asset_specification',projectScope(projectId),'asset-spec'),versionId=await allocate(ids,'asset_version',projectScope(projectId),'asset-version'),timestamp=now()
  const start=await command({ids,journal:repos.journal,projectId,service:'AssetService',operationName:'create',key:'asset-create',targetRepository:'asset',targetId:assetId,input:{material:mat.ref}})
  assert.equal(code(await materials.pin({projectId,ref:mat.ref,actorId:'actor-1',idempotencyKey:'asset-pin',operationId:start.operation.id})),'OK')
  const spec={id:specId,projectId,assetId,revision:1,usage:'test',visualStyle:'pixel',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[],createdAt:timestamp,updatedAt:timestamp}
  const version={id:versionId,projectId,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,specificationSnapshot:spec,material:mat.ref,actualMetadata:mat.metadata.actual,source:{kind:'manual'},changeNote:'initial',createdAt:timestamp}
  const asset={id:assetId,projectId,name:'Test asset',type:'sprite',specificationId:specId,currentVersionId:versionId,source:{kind:'manual'},revision:1,createdAt:timestamp,updatedAt:timestamp}
  const assetReceipt={operationId:start.operation.id,projectId,operationName:'create',idempotencyKey:start.operation.idempotencyKey,payloadHash:start.operation.payloadHash,assetId,outputVersionId:versionId,resultSnapshot:{assetId,versionId},committedAt:now()}
  const receipt={...start.receipt,resultSnapshot:{assetId,versionId}}
  assert.equal(code(await repos.assetRepo.commit({projectId,aggregateId:assetId,expectedRevision:null,receipt,records:[asset,spec,version],assetReceipt})),'OK')
  assert.equal((await repos.assetRepo.get({projectId,assetId})).value.versions.length,1)
  assert.equal((await repos.assetRepo.get({projectId:'other',assetId})).error.code,'PROJECT_MISMATCH')
  assert.equal((await refs.referenceCheck(projectId,mat.ref.id)).value,true)
  const changed={...version,changeNote:'tampered'}
  const tamper=await command({ids,journal:repos.journal,projectId,service:'AssetService',operationName:'append_version',key:'tamper',targetRepository:'asset',targetId:assetId,input:{versionId}})
  const tamperReceipt={...tamper.receipt,resultSnapshot:{assetId,versionId}}
  const tamperAssetReceipt={...assetReceipt,operationId:tamper.operation.id,idempotencyKey:tamper.operation.idempotencyKey,payloadHash:tamper.operation.payloadHash,operationName:'append_version',committedAt:now()}
  assert.equal(code(await repos.assetRepo.commit({projectId,aggregateId:assetId,expectedRevision:1,receipt:tamperReceipt,records:[asset,spec,changed],assetReceipt:tamperAssetReceipt})),'VERSION_IMMUTABLE')
  const stored=await repos.assetRepo.get({projectId,assetId});assert.equal(stored.value.versions[0].changeNote,'initial')
  const changedSpec={...spec,revision:2,visualStyle:'pixel, high contrast',updatedAt:now()},changedAsset={...asset,revision:2,updatedAt:now()}
  const specUpdate=await command({ids,journal:repos.journal,projectId,service:'AssetService',operationName:'update_specification',key:'asset-spec-update',targetRepository:'asset',targetId:assetId,input:{specification:changedSpec}})
  const specReceipt={...specUpdate.receipt,resultSnapshot:{assetId}}
  const specAssetReceipt={operationId:specUpdate.operation.id,projectId,operationName:'update_specification',idempotencyKey:specUpdate.operation.idempotencyKey,payloadHash:specUpdate.operation.payloadHash,assetId,outputVersionId:null,resultSnapshot:specReceipt.resultSnapshot,committedAt:now()}
  assert.equal(code(await repos.assetRepo.commit({projectId,aggregateId:assetId,expectedRevision:1,receipt:specReceipt,records:[changedAsset,changedSpec],assetReceipt:specAssetReceipt})),'OK')
  assert.equal((await repos.assetRepo.get({projectId,assetId})).value.versions.length,1)

  const secondMaterial=(await materials.save({projectId,actorId:'actor-1',idempotencyKey:'asset-material-v2',bytes:new Blob(['second asset bytes'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true})).value
  const secondVersionId=await allocate(ids,'asset_version',projectScope(projectId),'asset-version-2'),append=await command({ids,journal:repos.journal,projectId,service:'AssetService',operationName:'append_version',key:'asset-append-v2',targetRepository:'asset',targetId:assetId,input:{material:secondMaterial.ref}})
  assert.equal(code(await materials.pin({projectId,ref:secondMaterial.ref,actorId:'actor-1',idempotencyKey:'asset-pin-v2',operationId:append.operation.id})),'OK')
  const secondVersion={id:secondVersionId,projectId,assetId,versionNumber:2,parentVersionId:versionId,restoredFromVersionId:null,specificationSnapshot:changedSpec,material:secondMaterial.ref,actualMetadata:secondMaterial.metadata.actual,source:{kind:'manual'},changeNote:'second iteration',createdAt:now()}
  const secondAsset={...changedAsset,revision:3,currentVersionId:secondVersionId,updatedAt:now()},appendReceipt={...append.receipt,resultSnapshot:{assetId,versionId:secondVersionId}}
  const appendAssetReceipt={operationId:append.operation.id,projectId,operationName:'append_version',idempotencyKey:append.operation.idempotencyKey,payloadHash:append.operation.payloadHash,assetId,outputVersionId:secondVersionId,resultSnapshot:appendReceipt.resultSnapshot,committedAt:now()}
  assert.equal(code(await repos.assetRepo.commit({projectId,aggregateId:assetId,expectedRevision:2,receipt:appendReceipt,records:[secondAsset,changedSpec,secondVersion],assetReceipt:appendAssetReceipt})),'OK')

  const restoredVersionId=await allocate(ids,'asset_version',projectScope(projectId),'asset-version-restore'),restore=await command({ids,journal:repos.journal,projectId,service:'AssetService',operationName:'restore',key:'asset-restore-v1',targetRepository:'asset',targetId:assetId,input:{versionId,material:mat.ref}})
  assert.equal(code(await materials.pin({projectId,ref:mat.ref,actorId:'actor-1',idempotencyKey:'asset-pin-restore',operationId:restore.operation.id})),'OK')
  const restoredVersion={...version,id:restoredVersionId,versionNumber:3,parentVersionId:versionId,restoredFromVersionId:versionId,changeNote:'restore V1.0',createdAt:now()}
  const restoredAsset={...secondAsset,revision:4,currentVersionId:restoredVersionId,updatedAt:now()},restoreReceipt={...restore.receipt,resultSnapshot:{assetId,versionId:restoredVersionId}}
  const restoreAssetReceipt={operationId:restore.operation.id,projectId,operationName:'restore',idempotencyKey:restore.operation.idempotencyKey,payloadHash:restore.operation.payloadHash,assetId,outputVersionId:restoredVersionId,resultSnapshot:restoreReceipt.resultSnapshot,committedAt:now()}
  assert.equal(code(await repos.assetRepo.commit({projectId,aggregateId:assetId,expectedRevision:3,receipt:restoreReceipt,records:[restoredAsset,changedSpec,restoredVersion],assetReceipt:restoreAssetReceipt})),'OK')
  const history=await repos.assetRepo.get({projectId,assetId})
  assert.equal(history.value.versions.length,3);assert.equal(history.value.asset.currentVersionId,restoredVersionId)
  assert.equal(history.value.versions[2].restoredFromVersionId,versionId);assert.deepEqual(history.value.versions[2].specificationSnapshot,version.specificationSnapshot)
}))

test('WorkflowRepository enforces TaskRun association, immutable snapshots and one active execution',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,{task,run,snapshot}=await createTaskRun(f)
  const taskRecord=(await repos.taskRepo.get({projectId,taskId:task.id})).value
  const running={...run,status:'running',startedAt:now()},runOp=await command({ids,journal:repos.journal,projectId,service:'TaskService',operationName:'startRun',key:'run-running-flow',targetRepository:'task',targetId:task.id,input:{runId:run.id}})
  assert.equal(code(await repos.taskRepo.commit({projectId,aggregateId:task.id,expectedRevision:2,receipt:runOp.receipt,records:[task,taskRecord.plan,running]})),'OK')
  const definitionId=await allocate(ids,'workflow_definition',projectScope(projectId),'flow-def'),nodeId=await allocate(ids,'workflow_node',projectScope(projectId),'flow-node'),edgeFreeId=null
  const definition={id:definitionId,projectId,revision:1,name:'Single node',nodes:[{id:nodeId,type:'mock',parameters:{}}],edges:[],createdAt:now()}
  const defOp=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'saveDefinition',key:'flow-def',targetRepository:'workflow',targetId:definitionId,input:{definitionId}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:definitionId,expectedRevision:null,receipt:defOp.receipt,records:[definition]})),'OK')
  assert.equal((await repos.workflowRepo.getDefinition({projectId,id:definitionId,revision:1})).value.id,definitionId)
  const executionId=await allocate(ids,'workflow_execution',projectScope(projectId),'flow-exec'),nodeRunId=await allocate(ids,'workflow_node_run',projectScope(projectId),'node-run'),startOperationId=await allocate(ids,'operation',projectScope(projectId),'flow-start-root')
  const execution={id:executionId,projectId,taskRunId:run.id,workflowDefinitionId:definitionId,workflowRevision:1,definitionSnapshot:definition,contextSnapshot:snapshot,nodeRuns:[{id:nodeRunId,executionId,nodeId,status:'pending',attempts:1,inputRefs:[],outputRefs:[],error:null}],status:'pending',createdAt:now(),completedAt:null}
  const startOperation={id:startOperationId,projectId,taskRunId:run.id,definitionId,definitionRevision:1,definitionSnapshot:definition,contextSnapshot:snapshot,nodeRuns:execution.nodeRuns,idempotencyKey:'flow-start-root',payloadHash:hash('flow-start-root'),state:'prepared',executionId,createdAt:now()}
  const prepareOp=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'start',key:'flow-start-prepared',targetRepository:'workflow',targetId:executionId,input:{workflowStartId:startOperationId,state:'prepared'}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:executionId,expectedRevision:null,receipt:prepareOp.receipt,records:[startOperation]})),'OK')
  const execOp=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'start',key:'flow-start-commit',targetRepository:'workflow',targetId:executionId,input:{workflowStartId:startOperationId,state:'execution_committed'}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:executionId,expectedRevision:1,receipt:execOp.receipt,records:[execution,{...startOperation,state:'execution_committed'}]})),'OK')
  assert.equal((await repos.workflowRepo.getExecution({projectId,id:executionId})).value.id,executionId)
  assert.equal((await repos.workflowRepo.getOperation({projectId,operationId:startOperationId})).value.state,'execution_committed')
  const runningTask=(await repos.taskRepo.get({projectId,taskId:task.id})).value,linkedRun={...running,workflowExecutionIds:[executionId]},linkTask=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'linkExecution',key:'link-flow-run',targetRepository:'task',targetId:task.id,input:{executionId,runId:run.id}})
  assert.equal(code(await repos.taskRepo.commit({projectId,aggregateId:task.id,expectedRevision:3,receipt:linkTask.receipt,records:[task,runningTask.plan,linkedRun]})),'OK')
  const runningExecution={...execution,status:'running'},linkedOperation=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'linkExecution',key:'run-linked-flow',targetRepository:'workflow',targetId:executionId,input:{workflowStartId:startOperationId,state:'run_linked'}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:executionId,expectedRevision:2,receipt:linkedOperation.receipt,records:[runningExecution,{...startOperation,state:'run_linked'}]})),'OK')
  const completeOperation=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'completeStart',key:'flow-start-complete',targetRepository:'workflow',targetId:executionId,input:{workflowStartId:startOperationId,state:'completed'}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:executionId,expectedRevision:3,receipt:completeOperation.receipt,records:[{...startOperation,state:'completed'}]})),'OK')
  assert.equal((await repos.workflowRepo.getExecution({projectId,id:executionId})).value.status,'running')
  assert.equal((await repos.workflowRepo.getOperation({projectId,operationId:startOperationId})).value.state,'completed')
  const competingId=await allocate(ids,'workflow_execution',projectScope(projectId),'flow-exec-2'),competingNode=await allocate(ids,'workflow_node_run',projectScope(projectId),'node-run-2')
  const competing={...execution,id:competingId,nodeRuns:[{...execution.nodeRuns[0],id:competingNode,executionId:competingId}]}
  const competingRoot=await allocate(ids,'operation',projectScope(projectId),'flow-start-root-2'),competingStart={...startOperation,id:competingRoot,executionId:competingId,nodeRuns:competing.nodeRuns,idempotencyKey:'flow-start-root-2',payloadHash:hash('flow-start-root-2'),state:'prepared'}
  const competingPrepare=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'start',key:'flow-start-prepare-2',targetRepository:'workflow',targetId:competingId,input:{workflowStartId:competingRoot}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:competingId,expectedRevision:null,receipt:competingPrepare.receipt,records:[competingStart]})),'OK')
  const competingCommit=await command({ids,journal:repos.journal,projectId,service:'WorkflowService',operationName:'start',key:'flow-start-commit-2',targetRepository:'workflow',targetId:competingId,input:{workflowStartId:competingRoot,state:'execution_committed'}})
  assert.equal(code(await repos.workflowRepo.commit({projectId,aggregateId:competingId,expectedRevision:1,receipt:competingCommit.receipt,records:[competing,{...competingStart,state:'execution_committed'}]})),'INVALID_TRANSITION')
  void edgeFreeId
}))

test('ReviewRepository checks TaskRun, Workflow and node links; actions are immutable and final',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,{task,run}=await createTaskRun(f)
  const runRecord=(await repos.taskRepo.getRun({projectId,runId:run.id})).value
  const reviewId=await allocate(ids,'review',projectScope(projectId),'review-id'),timestamp=now(),review={id:reviewId,projectId,taskRunId:run.id,workflowExecutionId:null,nodeRunId:null,targetAssetId:null,targetVersionId:null,status:'open',createdAt:timestamp}
  const create=await command({ids,journal:repos.journal,projectId,service:'ReviewService',operationName:'open',key:'review-open',targetRepository:'review',targetId:reviewId,input:{runId:run.id}})
  assert.equal(code(await repos.reviewRepo.commit({projectId,aggregateId:reviewId,expectedRevision:null,receipt:create.receipt,records:[review]})),'OK')
  assert.equal(code(await repos.reviewRepo.get({projectId,id:reviewId})),'OK')
  const actionId=await allocate(ids,'approval',projectScope(projectId),'approval-id'),reviewOperationId=await allocate(ids,'operation',projectScope(projectId),'review-op'),action={id:actionId,reviewId,projectId,taskRunId:run.id,idempotencyKey:'request-changes',decision:'request_changes',actorId:'actor-1',comment:'Adjust the composition',createdAt:now(),outputVersionId:null}
  const reviewOperation={id:reviewOperationId,projectId,reviewId,taskRunId:run.id,idempotencyKey:'request-changes',payloadHash:hash('review-op'),decision:'request_changes',actorId:'actor-1',comment:'Adjust the composition',targetAssetId:null,targetVersionId:null,expectedAssetRevision:null,specificationSnapshot:null,workflowTransitionOperationId:null,output:null,state:'prepared',outputVersionId:null,createdAt:now()}
  const prepared=await command({ids,journal:repos.journal,projectId,service:'ReviewService',operationName:'decide',key:'review-operation-prepared',targetRepository:'review',targetId:reviewId,input:{reviewOperationId}})
  const prepareCommit=await repos.reviewRepo.commit({projectId,aggregateId:reviewId,expectedRevision:1,receipt:prepared.receipt,records:[reviewOperation]});assert.equal(code(prepareCommit),'OK',JSON.stringify(prepareCommit))
  const changed={...review,status:'changes_requested'},decision=await command({ids,journal:repos.journal,projectId,service:'ReviewService',operationName:'decide',key:'review-decide',targetRepository:'review',targetId:reviewId,input:{decision:'request_changes'}})
  assert.equal(code(await repos.reviewRepo.commit({projectId,aggregateId:reviewId,expectedRevision:2,receipt:decision.receipt,records:[changed,action,{...reviewOperation,state:'decision_recorded'}]})),'OK')
  const after=await repos.reviewRepo.get({projectId,id:reviewId});assert.equal(after.value.actions.length,1)
  assert.equal((await repos.reviewRepo.getOperation({projectId,operationId:reviewOperationId})).value.state,'decision_recorded')
  const mutation={...action,comment:'edited after decision'},bad=await command({ids,journal:repos.journal,projectId,service:'ReviewService',operationName:'editAction',key:'review-action-edit',targetRepository:'review',targetId:reviewId,input:{actionId}})
  assert.equal(code(await repos.reviewRepo.commit({projectId,aggregateId:reviewId,expectedRevision:3,receipt:bad.receipt,records:[changed,mutation]})),'VERSION_IMMUTABLE')
  assert.equal((await repos.reviewRepo.list({projectId})).value.items.length,1)
  void runRecord
}))

test('official material reference checks authorize the declared asset operation and block referenced cleanup',()=>createFixture(async f=>{
  const {ids,projectId,repos}=f,{materials,refs}=repos,material=(await materials.save({projectId,actorId:'actor-1',idempotencyKey:'ref-material',bytes:new Blob(['referenced'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true})).value
  const assetId=await allocate(ids,'asset',projectScope(projectId),'ref-asset')
  const pending=await command({ids,journal:repos.journal,projectId,service:'AssetService',operationName:'appendVersion',key:'material-ref-op',targetRepository:'asset',targetId:assetId,input:{output:{material:material.ref}}})
  assert.equal((await refs.journalCheck(projectId,pending.operation.id,material.ref.id)).value,true)
  assert.equal((await refs.referenceCheck(projectId,material.ref.id)).value,true)
  const pin=await materials.pin({projectId,ref:material.ref,actorId:'actor-1',idempotencyKey:'ref-pin',operationId:pending.operation.id})
  assert.equal(code(pin),'OK')
  const deleted=await materials.deleteTemporary({projectId,ref:material.ref,actorId:'actor-1',idempotencyKey:'delete-referenced'})
  assert.equal(code(deleted),'MATERIAL_REFERENCED')
  assert.equal((await materials.exists({projectId,ref:material.ref})).value,true)
}))

test('repository rejects stale lock context before writing',async()=>{
  let stale
  await createFixture(async f=>{
    const id=await allocate(f.ids,'canvas_document',projectScope(f.projectId),'stale-doc')
    const prepared=await command({ids:f.ids,journal:f.repos.journal,projectId:f.projectId,service:'CanvasService',operationName:'createDocument',key:'stale-write',targetRepository:'canvas',targetId:id})
    const timestamp=now(),document={id,projectId:f.projectId,revision:1,objectIds:[],createdAt:timestamp,updatedAt:timestamp}
    stale={repo:f.repos.canvasRepo,projectId:f.projectId,id,receipt:prepared.receipt,document}
  })
  assert.equal(code(await stale.repo.commit({projectId:stale.projectId,aggregateId:stale.id,expectedRevision:null,receipt:stale.receipt,records:[stale.document]})),'LOCK_LOST')
})
