import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager} from '../src/infrastructure/database/database.ts'
import {createServiceLayer} from '../src/services/index.ts'

const browserLocks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const code=result=>result.ok?'OK':result.error.code
const context={description:'A compact action adventure about a lantern keeper.',visualStyle:'Industrial Creative; readable hand-painted game art.',constraints:['Keep silhouettes readable at 1280px.']}
const gameSpec={goal:'Explore the flooded archive.',platform:'PC',engine:'Web',rules:['Keep one active objective.'],assumptions:[]}
const specification={usage:'Character portrait',visualStyle:'Warm painted fantasy',target:{width:512,height:512,format:'png',engine:null},constraints:['Readable silhouette'],referenceAssetIds:[]}

async function fixture(run,{fault}={}){
 const manager=createLockManager({locks:browserLocks}),dbName=`forge-b04-${crypto.randomUUID()}`,db=new DatabaseManager(manager.guard,indexedDB,dbName),deps={db,locks:manager,browserLocks,now:()=>new Date().toISOString(),fault},services=createServiceLayer(deps)
 const initialized=await manager.withGlobalDirectoryLock(lock=>db.initialize(lock));assert.equal(code(initialized),'OK',JSON.stringify(initialized))
 try{await run({manager,db,deps,services,dbName})}finally{db.close()}
}
async function makeProject(services,name='SoulPact'){
 const result=await services.project.create({actorId:'b04-test',idempotencyKey:`project:${name}`,name,context,gameSpec});assert.equal(code(result),'OK',JSON.stringify(result));return result.value
}
async function saveMaterial(services,projectId,key,contents='generated mock material'){
 const saved=await services.asset.saveMaterial({projectId,actorId:'b04-test',idempotencyKey:key,bytes:new Blob([contents],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true});assert.equal(code(saved),'OK',JSON.stringify(saved));return saved.value
}
async function reopenServices(manager,deps,dbName){
 const db=new DatabaseManager(manager.guard,indexedDB,dbName),opened=await manager.withGlobalDirectoryLock(lock=>db.open(lock));assert.equal(code(opened),'OK',JSON.stringify(opened));return{db,services:createServiceLayer({...deps,db})}
}

test('B04 services complete Canvas → Agent → TaskRun → Asset flow and reload from IndexedDB',()=>fixture(async({manager,db,deps,services,dbName})=>{
 const created=await makeProject(services),projectId=created.project.id,document=await services.canvas.create({projectId,actorId:'b04-test',idempotencyKey:'canvas-document'});assert.equal(code(document),'OK',JSON.stringify(document))
 const object=await services.canvas.saveObject({projectId,documentId:document.value.id,expectedRevision:1,actorId:'b04-test',idempotencyKey:'hero-object',object:{kind:'image',position:{x:280,y:120},size:{width:240,height:320},content:{label:'Lumen',role:'Lantern keeper'},references:[],source:{kind:'manual'}}});assert.equal(code(object),'OK',JSON.stringify(object))
 const task=await services.agent.createTask({projectId,actorId:'b04-test',idempotencyKey:'hero-task',intent:'Refine the lantern keeper portrait',initiator:'canvas',source:{kind:'canvas',canvasDocumentId:document.value.id,canvasObjectId:object.value.id},assetVersionIds:[]});assert.equal(code(task),'OK',JSON.stringify(task))
 const plan=await services.agent.plan({projectId,actorId:'b04-test',idempotencyKey:'hero-plan',taskId:task.value.task.id});assert.equal(code(plan),'OK',JSON.stringify(plan))
 const output=await services.agent.executePlan({projectId,actorId:'b04-test',idempotencyKey:'hero-execute',taskId:task.value.task.id,budget:{mock:true}});assert.equal(code(output),'OK',JSON.stringify(output))
 assert.equal(output.value.run.status,'succeeded');assert.ok(output.value.assetId)
 const asset=await services.asset.get({projectId,assetId:output.value.assetId});assert.equal(code(asset),'OK',JSON.stringify(asset));assert.equal(asset.value.versions.length,1);assert.equal(asset.value.asset.source.canvasObjectId,object.value.id);assert.equal(asset.value.asset.source.taskRunId,output.value.run.id)
 const projectPage=await services.project.list();assert.equal(code(projectPage),'OK');assert.ok(projectPage.value.items.some(value=>value.id===projectId))
 db.close()
 const reloadedDb=new DatabaseManager(manager.guard,indexedDB,dbName),reloadedDeps={...deps,db:reloadedDb},reloaded=createServiceLayer(reloadedDeps)
 const opened=await manager.withGlobalDirectoryLock(lock=>reloadedDb.open(lock));assert.equal(code(opened),'OK',JSON.stringify(opened))
 const after=await reloaded.asset.get({projectId,assetId:output.value.assetId});assert.equal(code(after),'OK');assert.equal(after.value.versions[0].material.uri,asset.value.versions[0].material.uri)
 const blob=await reloaded.asset.getMaterial({projectId,ref:after.value.versions[0].material});assert.equal(code(blob),'OK');assert.ok(blob.value.size>0)
 const history=await reloaded.task.get({projectId,taskId:task.value.task.id});assert.equal(code(history),'OK');assert.equal(history.value.runs.length,1)
 reloadedDb.close()
}))

test('B04 asset history restores immutably and specification edits do not create a version',()=>fixture(async({services})=>{
 const project=await makeProject(services,'Ashfall'),projectId=project.project.id,first=await saveMaterial(services,projectId,'asset-v1','version one')
 const created=await services.asset.create({projectId,actorId:'b04-test',idempotencyKey:'asset-create',name:'Ashfall protagonist',type:'character',spec:specification,material:first.ref,actual:first.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(created),'OK',JSON.stringify(created))
 const beforeSpec=await services.asset.get({projectId,assetId:created.value.asset.id}),updatedSpec=await services.asset.updateSpecification({projectId,actorId:'b04-test',idempotencyKey:'spec-edit',expectedRevision:beforeSpec.value.specification.revision,assetId:created.value.asset.id,spec:{...specification,usage:'Updated description'}});assert.equal(code(updatedSpec),'OK',JSON.stringify(updatedSpec))
 let current=await services.asset.get({projectId,assetId:created.value.asset.id});assert.equal(current.value.versions.length,1)
 const second=await saveMaterial(services,projectId,'asset-v2','version two'),appended=await services.asset.appendVersion({projectId,actorId:'b04-test',idempotencyKey:'append-v2',expectedRevision:current.value.asset.revision,assetId:created.value.asset.id,parentVersionId:current.value.asset.currentVersionId,material:second.ref,actual:second.metadata.actual,source:{kind:'manual'},changeNote:'Second pass'});assert.equal(code(appended),'OK',JSON.stringify(appended))
 const v1Id=current.value.versions[0].id
 const restored=await services.asset.restore({projectId,actorId:'b04-test',idempotencyKey:'restore-v1',expectedRevision:appended.value.asset.revision,assetId:created.value.asset.id,versionId:v1Id,source:{kind:'manual'},changeNote:'Restore V1'})
 assert.equal(code(restored),'OK',JSON.stringify(restored));assert.equal(restored.value.version.versionNumber,3);assert.equal(restored.value.version.restoredFromVersionId,v1Id);assert.equal(restored.value.version.specificationSnapshot.revision,created.value.specification.revision)
 current=await services.asset.get({projectId,assetId:created.value.asset.id});assert.equal(code(current),'OK');assert.equal(current.value.versions.length,3);assert.equal(current.value.asset.currentVersionId,current.value.versions[2].id)
}))

test('B04 Agent → Workflow → Review reject and approval creates one traced AssetVersion',()=>fixture(async({services})=>{
 const project=await makeProject(services,'SoulPact'),projectId=project.project.id,material=await saveMaterial(services,projectId,'soulpact-seed','seed portrait')
 const seedAsset=await services.asset.create({projectId,actorId:'b04-test',idempotencyKey:'soulpact-seed-asset',name:'Mara',type:'character',spec:specification,material:material.ref,actual:material.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(seedAsset),'OK',JSON.stringify(seedAsset))
 const definition=await services.workflow.createDefinition({projectId,actorId:'b04-test',idempotencyKey:'soulpact-review-flow',name:'Portrait review',nodes:[{id:'generate',type:'generate',parameters:{mock:true}}],edges:[]});assert.equal(code(definition),'OK',JSON.stringify(definition))
 const submitted=await services.agent.submitIntent({projectId,actorId:'b04-test',idempotencyKey:'soulpact-intent',intent:'Refine Mara portrait',initiator:'canvas',source:{kind:'task'},assetVersionIds:[seedAsset.value.version.id],workflowSelection:{definitionId:definition.value.id,revision:definition.value.revision}});assert.equal(code(submitted),'OK',JSON.stringify(submitted))
 let plan=await services.task.confirmPlan({projectId,actorId:'b04-test',idempotencyKey:'soulpact-confirm-plan',expectedRevision:submitted.value.plan.revision,taskId:submitted.value.task.id});assert.equal(code(plan),'OK',JSON.stringify(plan))
 const startRun=async(key)=>services.agent.startConfirmed({projectId,actorId:'b04-test',idempotencyKey:key,taskId:submitted.value.task.id,confirmedPlanRevision:plan.value.revision,assetVersionIds:[seedAsset.value.version.id],budget:{mock:true}})
 const startWorkflow=async(run,key)=>services.workflow.start({projectId,actorId:'b04-test',idempotencyKey:key,runId:run.id,definitionId:definition.value.id,revision:definition.value.revision})
 const beginReview=async(run,execution,reviewKey)=>{
  let node=execution.value.nodeRuns[0]
  let changed=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:`${reviewKey}:node-start`,executionId:execution.value.id,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});assert.equal(code(changed),'OK',JSON.stringify(changed))
  changed=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:`${reviewKey}:node-review`,executionId:execution.value.id,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});assert.equal(code(changed),'OK',JSON.stringify(changed));assert.equal(changed.value.value.status,'awaiting_review')
  const waitingRun=await services.task.getRun({projectId,runId:run.id});assert.equal(code(waitingRun),'OK');assert.equal(waitingRun.value.status,'awaiting_approval')
  const opened=await services.review.open({projectId,actorId:'b04-test',idempotencyKey:`${reviewKey}:open`,runId:run.id,workflowExecutionId:execution.value.id,nodeRunId:node.id,targetAssetId:seedAsset.value.asset.id,targetVersionId:seedAsset.value.version.id});assert.equal(code(opened),'OK',JSON.stringify(opened));return opened.value
 }
 let run=await startRun('soulpact-run-1');assert.equal(code(run),'OK',JSON.stringify(run));let execution=await startWorkflow(run.value,'soulpact-flow-1');assert.equal(code(execution),'OK',JSON.stringify(execution));let review=await beginReview(run.value,execution.value,'soulpact-review-1')
 const rejected=await services.review.decide({projectId,actorId:'b04-test',idempotencyKey:'soulpact-reject',reviewId:review.id,decision:'reject',comment:'Revise silhouette',output:null});assert.equal(code(rejected),'OK',JSON.stringify(rejected));assert.equal(rejected.value.value.review.status,'rejected');assert.equal(rejected.value.value.outputVersion,null)
 const afterReject=await services.workflow.getExecution({projectId,executionId:execution.value.value.id});assert.equal(code(afterReject),'OK',JSON.stringify(afterReject));assert.equal(afterReject.value.status,'cancelled')
 const refreshed=await services.task.getRun({projectId,runId:run.value.id});assert.equal(code(refreshed),'OK');assert.equal(refreshed.value.status,'cancelled');assert.ok(refreshed.value.steps.every(step=>step.status==='cancelled'))
 run=await services.task.retry({projectId,actorId:'b04-test',idempotencyKey:'soulpact-run-2',runId:run.value.id,context:run.value.contextSnapshot,budget:{mock:true}});assert.equal(code(run),'OK',JSON.stringify(run));assert.equal(run.value.runNumber,2)
 execution=await startWorkflow(run.value,'soulpact-flow-2');assert.equal(code(execution),'OK',JSON.stringify(execution));review=await beginReview(run.value,execution.value,'soulpact-review-2')
 const output=await saveMaterial(services,projectId,'soulpact-approved-output','approved portrait output')
 const approved=await services.review.decide({projectId,actorId:'b04-test',idempotencyKey:'soulpact-approve',reviewId:review.id,decision:'approve',comment:'Approved',output:{material:output.ref,actual:output.metadata.actual,changeNote:'Approved portrait'}});assert.equal(code(approved),'OK',JSON.stringify(approved));assert.equal(approved.value.value.review.status,'approved');assert.ok(approved.value.value.outputVersion)
 const replay=await services.review.decide({projectId,actorId:'b04-test',idempotencyKey:'soulpact-approve',reviewId:review.id,decision:'approve',comment:'Approved',output:{material:output.ref,actual:output.metadata.actual,changeNote:'Approved portrait'}});assert.equal(code(replay),'OK',JSON.stringify(replay));assert.equal(replay.value.value.outputVersion.id,approved.value.value.outputVersion.id)
 const history=await services.asset.get({projectId,assetId:seedAsset.value.asset.id});assert.equal(code(history),'OK');assert.equal(history.value.versions.length,2);assert.equal(history.value.asset.currentVersionId,approved.value.value.outputVersion.id);assert.equal(history.value.versions[1].source.taskRunId,run.value.id)
 const finalFlow=await services.workflow.getExecution({projectId,executionId:execution.value.value.id});assert.equal(code(finalFlow),'OK');assert.equal(finalFlow.value.status,'succeeded')
 const finalRun=await services.task.getRun({projectId,runId:run.value.id});assert.equal(code(finalRun),'OK');assert.equal(finalRun.value.status,'succeeded');assert.ok(finalRun.value.steps.every(step=>step.status==='succeeded'))
 const journal=await services.recovery.listPending({scope:{kind:'project',projectId}});assert.equal(code(journal),'OK');assert.equal(journal.value.items.length,0,JSON.stringify(journal.value.items))
}))

test('B04 Project / Asset command replays are idempotent and revision conflicts are reported',()=>fixture(async({services})=>{
 const project=await makeProject(services,'Idempotency'),projectId=project.project.id
 const first=await services.asset.saveMaterial({projectId,actorId:'b04-test',idempotencyKey:'material-same',bytes:new Blob(['first'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true});assert.equal(code(first),'OK')
 const repeated=await services.asset.saveMaterial({projectId,actorId:'b04-test',idempotencyKey:'material-same',bytes:new Blob(['first'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true});assert.equal(code(repeated),'OK');assert.equal(repeated.value.ref.id,first.value.ref.id)
 const conflict=await services.asset.saveMaterial({projectId,actorId:'b04-test',idempotencyKey:'material-same',bytes:new Blob(['other'],{type:'text/plain'}),fileName:null,mediaType:'text/plain',mock:true});assert.equal(code(conflict),'IDEMPOTENCY_CONFLICT')
 const wrong=await services.project.get({projectId:'not-this-project'});assert.equal(code(wrong),'NOT_FOUND')
}))

test('B04 OperationRecovery completes a prepared Project after IndexedDB reopen',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({manager,db,deps,services,dbName})=>{
  injected.point='project.after-project-commit'
  const request=await services.project.create({actorId:'b04-recovery',idempotencyKey:'soulpact-project-interrupted',name:'SoulPact recovery',context,gameSpec});assert.equal(code(request),'RECOVERY_REQUIRED',JSON.stringify(request));assert.ok(request.error.recoveryId)
  const before=await services.project.list();assert.equal(code(before),'OK');assert.equal(before.value.items.some(item=>item.name==='SoulPact recovery'),false)
  const inspect=await services.recovery.inspectOperation({scope:{kind:'global'},operationId:request.error.recoveryId});assert.equal(code(inspect),'OK',JSON.stringify(inspect));assert.equal(inspect.value.evidence.find(item=>item.target.repository==='project')?.commandReceipt,true);assert.equal(inspect.value.evidence.find(item=>item.target.repository==='project_directory')?.commandReceipt,false)
  const op=await services.recovery.get({scope:{kind:'global'},operationId:request.error.recoveryId});assert.equal(code(op),'OK');const projectId=op.value.targetProjectId
  db.close();const reopened=await reopenServices(manager,deps,dbName)
  const recovered=await reopened.services.recovery.recoverOperation({scope:{kind:'global'},operationId:request.error.recoveryId,actorId:'b04-recovery',idempotencyKey:'recover-soulpact-project'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  const after=await reopened.services.project.get({projectId});assert.equal(code(after),'OK');assert.equal(after.value.project.name,'SoulPact recovery')
  const listed=await reopened.services.project.list();assert.equal(code(listed),'OK');assert.equal(listed.value.items.filter(item=>item.id===projectId).length,1)
  const journal=await reopened.services.recovery.get({scope:{kind:'global'},operationId:request.error.recoveryId});assert.equal(journal.value.state,'completed');reopened.db.close()
 },{fault})
})

test('B04 OperationRecovery deterministically replays a prepared Task plan command',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({services})=>{
  const project=await makeProject(services,'Task plan recovery'),projectId=project.project.id,created=await services.agent.createTask({projectId,actorId:'b04-recovery',idempotencyKey:'plan-recovery-task',intent:'Prepare a reviewable portrait plan',initiator:'user',source:{kind:'task'},assetVersionIds:[]});assert.equal(code(created),'OK')
  injected.point='journal.after-prepare'
  const interrupted=await services.task.updatePlan({projectId,actorId:'b04-recovery',idempotencyKey:'plan-recovery-update',expectedRevision:created.value.plan.revision,taskId:created.value.task.id,steps:[{id:'plan-step-a',title:'Inspect portrait references'}],workflowSelection:null});assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));assert.ok(interrupted.error.recoveryId)
  const recovered=await services.recovery.recoverOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-recovery',idempotencyKey:'recover-plan-update'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  const task=await services.task.get({projectId,taskId:created.value.task.id});assert.equal(code(task),'OK');assert.equal(task.value.plan.steps[0].title,'Inspect portrait references')
  const journal=await services.recovery.get({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(code(journal),'OK');assert.equal(journal.value.state,'completed')
 },{fault})
})

test('B04 OperationRecovery aborts a receipt-free prepared command idempotently',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({services})=>{
  const project=await makeProject(services,'Task plan abort'),projectId=project.project.id,created=await services.agent.createTask({projectId,actorId:'b04-recovery',idempotencyKey:'plan-abort-task',intent:'Prepare a portrait plan',initiator:'user',source:{kind:'task'},assetVersionIds:[]});assert.equal(code(created),'OK')
  injected.point='journal.after-prepare'
  const interrupted=await services.task.updatePlan({projectId,actorId:'b04-recovery',idempotencyKey:'plan-abort-update',expectedRevision:created.value.plan.revision,taskId:created.value.task.id,steps:[{id:'step',title:'Discard uncommitted plan'}],workflowSelection:null});assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));
  const command={scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-recovery',idempotencyKey:'abort-plan-update',action:'abort'},aborted=await services.recovery.resolveOperation(command);assert.equal(code(aborted),'OK',JSON.stringify(aborted))
  const replay=await services.recovery.resolveOperation(command);assert.equal(code(replay),'OK',JSON.stringify(replay))
  const changed=await services.recovery.resolveOperation({...command,idempotencyKey:'different-abort-key'});assert.equal(code(changed),'IDEMPOTENCY_CONFLICT')
  const task=await services.task.get({projectId,taskId:created.value.task.id});assert.equal(code(task),'OK');assert.deepEqual(task.value.plan.steps,created.value.plan.steps)
 },{fault})
})

test('B04 OperationRecovery refuses to abort a prepared Journal with a committed Review receipt',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({services})=>{
  const project=await makeProject(services,'Review receipt abort'),projectId=project.project.id,seed=await saveMaterial(services,projectId,'receipt-abort-seed','seed')
  const asset=await services.asset.create({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-asset',name:'Receipt check',type:'character',spec:specification,material:seed.ref,actual:seed.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(asset),'OK')
  const task=await services.agent.submitIntent({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-task',intent:'Review receipt consistency',initiator:'user',source:{kind:'task'},assetVersionIds:[asset.value.version.id]});assert.equal(code(task),'OK')
  const plan=await services.task.confirmPlan({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-confirm',expectedRevision:task.value.plan.revision,taskId:task.value.task.id}),run=await services.agent.startConfirmed({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-run',taskId:task.value.task.id,confirmedPlanRevision:plan.value.revision,assetVersionIds:[asset.value.version.id],budget:{mock:true}});assert.equal(code(plan),'OK');assert.equal(code(run),'OK')
  const definition=await services.workflow.createDefinition({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-definition',name:'Review receipt',nodes:[{id:'review',type:'review',parameters:{}}],edges:[]}),started=await services.workflow.start({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-flow',runId:run.value.id,definitionId:definition.value.id,revision:definition.value.revision});assert.equal(code(definition),'OK');assert.equal(code(started),'OK')
  const execution=started.value.value,node=execution.nodeRuns[0];let advanced=await services.workflow.advanceNode({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-node-running',executionId:execution.id,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});assert.equal(code(advanced),'OK')
  advanced=await services.workflow.advanceNode({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-node-review',executionId:execution.id,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});assert.equal(code(advanced),'OK')
  const review=await services.review.open({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-open',runId:run.value.id,workflowExecutionId:execution.id,nodeRunId:node.id,targetAssetId:asset.value.asset.id,targetVersionId:asset.value.version.id});assert.equal(code(review),'OK')
  injected.point='review.after-decision-domain-commit'
  const interrupted=await services.review.decide({projectId,actorId:'b04-recovery',idempotencyKey:'receipt-abort-decision',reviewId:review.value.id,decision:'reject',comment:'Reject for receipt recovery',output:null});assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted))
  const abort=await services.recovery.resolveOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-recovery',idempotencyKey:'must-not-abort-committed-review',action:'abort'});assert.equal(code(abort),'RECOVERY_REQUIRED',JSON.stringify(abort));assert.equal(abort.error.recoveryId,interrupted.error.recoveryId)
  const recovered=await services.recovery.recoverOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-recovery',idempotencyKey:'recover-review-receipt'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  const final=await services.review.get({projectId,reviewId:review.value.id});assert.equal(code(final),'OK');assert.equal(final.value.review.status,'rejected');assert.equal(final.value.actions.length,1)
 },{fault})
})

test('B04 pinned and committed AssetVersion faults recover by authoritative receipt without duplicates',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({manager,db,deps,services,dbName})=>{
  const project=await makeProject(services,'Asset recovery'),projectId=project.project.id,seed=await saveMaterial(services,projectId,'recovery-v1','version one')
  const created=await services.asset.create({projectId,actorId:'b04-test',idempotencyKey:'recovery-asset',name:'Recovery sprite',type:'character',spec:specification,material:seed.ref,actual:seed.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(created),'OK',JSON.stringify(created))
  async function append(key,contents){const current=await services.asset.get({projectId,assetId:created.value.asset.id});assert.equal(code(current),'OK');const material=await saveMaterial(services,projectId,`${key}:material`,contents);return{current,material,input:{projectId,actorId:'b04-test',idempotencyKey:key,expectedRevision:current.value.asset.revision,assetId:created.value.asset.id,parentVersionId:current.value.asset.currentVersionId,material:material.ref,actual:material.metadata.actual,source:{kind:'manual'},changeNote:key}}}
  let step=await append('recover-after-pin','version two');injected.point='asset.after-pin'
  let interrupted=await services.asset.appendVersion(step.input);assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));assert.ok(interrupted.error.recoveryId)
  let inspected=await services.recovery.inspectOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(code(inspected),'OK');assert.equal(inspected.value.evidence.find(item=>item.target.repository==='material')?.pinReceipt,true);assert.equal(inspected.value.evidence.find(item=>item.target.repository==='asset')?.assetReceipt,false)
  db.close();let reopened=await reopenServices(manager,deps,dbName)
  let recovered=await reopened.services.recovery.recoverOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-test',idempotencyKey:'recover-after-pin'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  db=reopened.db;services=reopened.services
  step=await append('recover-after-version','version three');injected.point='asset.after-version-commit'
  interrupted=await services.asset.appendVersion(step.input);assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));assert.ok(interrupted.error.recoveryId)
  let history=await services.asset.get({projectId,assetId:created.value.asset.id});assert.equal(code(history),'OK');assert.equal(history.value.versions.length,3)
  inspected=await services.recovery.inspectOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(code(inspected),'OK');assert.equal(inspected.value.evidence.find(item=>item.target.repository==='asset')?.assetReceipt,true)
  db.close();reopened=await reopenServices(manager,deps,dbName)
  recovered=await reopened.services.recovery.retryOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-test',idempotencyKey:'recover-after-version'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  const replay=await reopened.services.asset.appendVersion(step.input);assert.equal(code(replay),'OK',JSON.stringify(replay));assert.equal(replay.value.version.id,history.value.versions[2].id)
  history=await reopened.services.asset.get({projectId,assetId:created.value.asset.id});assert.equal(history.value.versions.length,3);assert.equal(history.value.asset.currentVersionId,history.value.versions[2].id);reopened.db.close()
 },{fault})
})

test('B04 Workflow and Review interruptions resume after IndexedDB reopen without orphan execution or duplicate output',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({manager,db,deps,services,dbName})=>{
  const project=await makeProject(services,'SoulPact workflow recovery'),projectId=project.project.id,seed=await saveMaterial(services,projectId,'workflow-seed','seed version')
  const asset=await services.asset.create({projectId,actorId:'b04-test',idempotencyKey:'workflow-recovery-asset',name:'SoulPact hero',type:'character',spec:specification,material:seed.ref,actual:seed.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(asset),'OK')
  const submitted=await services.agent.submitIntent({projectId,actorId:'b04-test',idempotencyKey:'workflow-recovery-task',intent:'Review the hero portrait',initiator:'canvas',source:{kind:'task'},assetVersionIds:[asset.value.version.id]});assert.equal(code(submitted),'OK',JSON.stringify(submitted))
  const plan=await services.task.confirmPlan({projectId,actorId:'b04-test',idempotencyKey:'workflow-recovery-confirm',expectedRevision:submitted.value.plan.revision,taskId:submitted.value.task.id});assert.equal(code(plan),'OK')
  const run=await services.agent.startConfirmed({projectId,actorId:'b04-test',idempotencyKey:'workflow-recovery-run',taskId:submitted.value.task.id,confirmedPlanRevision:plan.value.revision,assetVersionIds:[asset.value.version.id],budget:{mock:true}});assert.equal(code(run),'OK',JSON.stringify(run))
  const definition=await services.workflow.createDefinition({projectId,actorId:'b04-test',idempotencyKey:'workflow-recovery-definition',name:'Recovery flow',nodes:[{id:'review',type:'review',parameters:{}}],edges:[]});assert.equal(code(definition),'OK')
  injected.point='workflow.after-execution-commit'
  let interrupted=await services.workflow.start({projectId,actorId:'b04-test',idempotencyKey:'workflow-start-interrupted',runId:run.value.id,definitionId:definition.value.id,revision:definition.value.revision});assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));assert.ok(interrupted.error.recoveryId)
  let inspect=await services.recovery.inspectOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(code(inspect),'OK');assert.equal(inspect.value.evidence.find(item=>item.target.repository==='workflow')?.commandReceipt,true)
  db.close();let reopened=await reopenServices(manager,deps,dbName)
  let recovered=await reopened.services.recovery.recoverOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-test',idempotencyKey:'recover-workflow-start'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  let linked=await reopened.services.task.getRun({projectId,runId:run.value.id});assert.equal(code(linked),'OK');assert.equal(linked.value.workflowExecutionIds.length,1)
  let execution=await reopened.services.workflow.getExecution({projectId,executionId:linked.value.workflowExecutionIds[0]});assert.equal(code(execution),'OK');assert.equal(execution.value.status,'running');db=reopened.db;services=reopened.services
  const node=execution.value.nodeRuns[0],begin=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:'recovery-node-begin',executionId:execution.value.id,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});assert.equal(code(begin),'OK',JSON.stringify(begin))
  const waiting=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:'recovery-node-review',executionId:execution.value.id,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});assert.equal(code(waiting),'OK',JSON.stringify(waiting))
  const review=await services.review.open({projectId,actorId:'b04-test',idempotencyKey:'recovery-review-open',runId:run.value.id,workflowExecutionId:execution.value.id,nodeRunId:node.id,targetAssetId:asset.value.asset.id,targetVersionId:asset.value.version.id});assert.equal(code(review),'OK',JSON.stringify(review))
  const output=await saveMaterial(services,projectId,'recovery-review-output','approved output')
  injected.point='review.after-asset-commit'
  interrupted=await services.review.decide({projectId,actorId:'b04-test',idempotencyKey:'review-approval-interrupted',reviewId:review.value.id,decision:'approve',comment:'Approved after recovery',output:{material:output.ref,actual:output.metadata.actual,changeNote:'Approved mock output'}});assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));assert.ok(interrupted.error.recoveryId)
  let history=await services.asset.get({projectId,assetId:asset.value.asset.id});assert.equal(code(history),'OK');assert.equal(history.value.versions.length,2)
  inspect=await services.recovery.inspectOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(code(inspect),'OK');assert.equal(inspect.value.evidence.find(item=>item.target.repository==='asset')?.assetReceipt,true)
  db.close();reopened=await reopenServices(manager,deps,dbName)
  recovered=await reopened.services.recovery.recoverPending({scope:{kind:'project',projectId},actorId:'b04-test',idempotencyKey:'recover-all-pending'});assert.equal(code(recovered),'OK',JSON.stringify(recovered));assert.ok(recovered.value.recovered>=1)
  const final=await reopened.services.asset.get({projectId,assetId:asset.value.asset.id});assert.equal(code(final),'OK');assert.equal(final.value.versions.length,2);assert.equal(final.value.versions[1].source.taskRunId,run.value.id)
  const finalReview=await reopened.services.review.get({projectId,reviewId:review.value.id});assert.equal(code(finalReview),'OK');assert.equal(finalReview.value.review.status,'approved');assert.equal(finalReview.value.actions.length,1)
  const finalJournal=await reopened.services.recovery.get({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(finalJournal.value.state,'completed');reopened.db.close()
 },{fault})
})

test('B04 Workflow pause/resume synchronizes TaskRun and recovers a committed transition',()=>{
 const injected={point:null,seen:[]},fault=point=>{injected.seen.push(point);if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({services})=>{
  const project=await makeProject(services,'Workflow control'),projectId=project.project.id,task=await services.agent.createTask({projectId,actorId:'b04-test',idempotencyKey:'control-task',intent:'Test workflow control',initiator:'user',source:{kind:'task'},assetVersionIds:[]});assert.equal(code(task),'OK')
  const plan=await services.task.confirmPlan({projectId,actorId:'b04-test',idempotencyKey:'control-plan',expectedRevision:task.value.plan.revision,taskId:task.value.task.id});assert.equal(code(plan),'OK')
  const run=await services.task.startRun({projectId,actorId:'b04-test',idempotencyKey:'control-run',taskId:task.value.task.id,confirmedPlanRevision:plan.value.revision,context:task.value.task.creationContextSnapshot,budget:{mock:true}});assert.equal(code(run),'OK')
  const definition=await services.workflow.createDefinition({projectId,actorId:'b04-test',idempotencyKey:'control-definition',name:'Control flow',nodes:[{id:'step',type:'mock',parameters:{}}],edges:[]});assert.equal(code(definition),'OK')
  const started=await services.workflow.start({projectId,actorId:'b04-test',idempotencyKey:'control-flow-start',runId:run.value.id,definitionId:definition.value.id,revision:definition.value.revision});assert.equal(code(started),'OK',JSON.stringify(started));const execution=started.value.value
  injected.point='workflow.after-transition-commit'
  const paused=await services.workflow.control({projectId,actorId:'b04-test',idempotencyKey:'control-pause',executionId:execution.id,expectedStatus:'running',action:'pause'});assert.equal(code(paused),'RECOVERY_REQUIRED',`${JSON.stringify(paused)} seen=${JSON.stringify(injected.seen)}`);assert.ok(paused.error.recoveryId)
  let flow=await services.workflow.getExecution({projectId,executionId:execution.id});assert.equal(code(flow),'OK');assert.equal(flow.value.status,'paused')
  let taskRun=await services.task.getRun({projectId,runId:run.value.id});assert.equal(code(taskRun),'OK');assert.equal(taskRun.value.status,'running')
  const recovered=await services.recovery.recoverOperation({scope:{kind:'project',projectId},operationId:paused.error.recoveryId,actorId:'b04-test',idempotencyKey:'recover-control-pause'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  taskRun=await services.task.getRun({projectId,runId:run.value.id});assert.equal(taskRun.value.status,'paused')
  const journal=await services.recovery.get({scope:{kind:'project',projectId},operationId:paused.error.recoveryId});assert.equal(code(journal),'OK');assert.equal(journal.value.state,'completed');const transition=await services.workflow.getExecution({projectId,executionId:execution.id});assert.equal(code(transition),'OK');assert.equal(transition.value.status,'paused')
  const resumed=await services.workflow.control({projectId,actorId:'b04-test',idempotencyKey:'control-resume',executionId:execution.id,expectedStatus:'paused',action:'resume'});assert.equal(code(resumed),'OK',JSON.stringify(resumed));assert.equal(resumed.value.value.status,'running')
  taskRun=await services.task.getRun({projectId,runId:run.value.id});assert.equal(taskRun.value.status,'running')
 },{fault})
})

test('B04 Workflow regeneration appends a NodeRun and preserves a returned review attempt',()=>fixture(async({services})=>{
 const project=await makeProject(services,'Workflow regenerate'),projectId=project.project.id,seed=await saveMaterial(services,projectId,'regen-seed','seed')
 const asset=await services.asset.create({projectId,actorId:'b04-test',idempotencyKey:'regen-asset',name:'Regeneration hero',type:'character',spec:specification,material:seed.ref,actual:seed.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(asset),'OK')
 const task=await services.agent.submitIntent({projectId,actorId:'b04-test',idempotencyKey:'regen-task',intent:'Regenerate a reviewed portrait',initiator:'canvas',source:{kind:'task'},assetVersionIds:[asset.value.version.id]});assert.equal(code(task),'OK')
 const plan=await services.task.confirmPlan({projectId,actorId:'b04-test',idempotencyKey:'regen-plan',expectedRevision:task.value.plan.revision,taskId:task.value.task.id});assert.equal(code(plan),'OK')
 const run=await services.agent.startConfirmed({projectId,actorId:'b04-test',idempotencyKey:'regen-run',taskId:task.value.task.id,confirmedPlanRevision:plan.value.revision,assetVersionIds:[asset.value.version.id],budget:{mock:true}});assert.equal(code(run),'OK')
 const definition=await services.workflow.createDefinition({projectId,actorId:'b04-test',idempotencyKey:'regen-definition',name:'Regeneration',nodes:[{id:'portrait',type:'image',parameters:{}}],edges:[]});assert.equal(code(definition),'OK')
 const started=await services.workflow.start({projectId,actorId:'b04-test',idempotencyKey:'regen-flow-start',runId:run.value.id,definitionId:definition.value.id,revision:definition.value.revision});assert.equal(code(started),'OK');const execution=started.value.value,node=execution.nodeRuns[0]
 let advanced=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:'regen-node-start',executionId:execution.id,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});assert.equal(code(advanced),'OK')
 advanced=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:'regen-node-review',executionId:execution.id,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});assert.equal(code(advanced),'OK')
 const review=await services.review.open({projectId,actorId:'b04-test',idempotencyKey:'regen-review-open',runId:run.value.id,workflowExecutionId:execution.id,nodeRunId:node.id,targetAssetId:asset.value.asset.id,targetVersionId:asset.value.version.id});assert.equal(code(review),'OK')
 const returned=await services.review.decide({projectId,actorId:'b04-test',idempotencyKey:'regen-review-return',reviewId:review.value.id,decision:'request_changes',comment:'Adjust silhouette',output:null});assert.equal(code(returned),'OK',JSON.stringify(returned))
 let flow=await services.workflow.getExecution({projectId,executionId:execution.id});assert.equal(code(flow),'OK');assert.equal(flow.value.status,'needs_revision');assert.equal(flow.value.nodeRuns[0].status,'cancelled')
 const regenerated=await services.workflow.control({projectId,actorId:'b04-test',idempotencyKey:'regen-flow-control',executionId:execution.id,expectedStatus:'needs_revision',action:'regenerate'});assert.equal(code(regenerated),'OK',JSON.stringify(regenerated));assert.equal(regenerated.value.value.status,'running');assert.equal(regenerated.value.value.nodeRuns.length,2);assert.equal(regenerated.value.value.nodeRuns[1].attempts,2);assert.equal(regenerated.value.value.nodeRuns[0].status,'cancelled')
 const taskRun=await services.task.getRun({projectId,runId:run.value.id});assert.equal(code(taskRun),'OK');assert.equal(taskRun.value.status,'running')
}))

test('B04 Workflow review gate synchronizes TaskRun and recovers after the execution commit',()=>{
 const injected={point:null},fault=point=>{if(point===injected.point){injected.point=null;throw Error(`injected ${point}`)}}
 return fixture(async({services,db,manager,deps,dbName})=>{
  const project=await makeProject(services,'Review gate sync'),projectId=project.project.id,submitted=await services.agent.submitIntent({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-task',intent:'Await review',initiator:'user',source:{kind:'task'},assetVersionIds:[]});assert.equal(code(submitted),'OK')
  const plan=await services.task.confirmPlan({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-confirm',expectedRevision:submitted.value.plan.revision,taskId:submitted.value.task.id});assert.equal(code(plan),'OK')
  const run=await services.agent.startConfirmed({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-run',taskId:submitted.value.task.id,confirmedPlanRevision:plan.value.revision,assetVersionIds:[],budget:{mock:true}});assert.equal(code(run),'OK')
  const definition=await services.workflow.createDefinition({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-definition',name:'Review gate',nodes:[{id:'review',type:'review',parameters:{}}],edges:[]});assert.equal(code(definition),'OK')
  const started=await services.workflow.start({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-start',runId:run.value.id,definitionId:definition.value.id,revision:definition.value.revision});assert.equal(code(started),'OK')
  const node=started.value.value.nodeRuns[0],begin=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-begin',executionId:started.value.value.id,nodeRunId:node.id,expectedStatus:'pending',status:'running',outputRefs:[],error:null});assert.equal(code(begin),'OK')
  injected.point='workflow.after-node-commit'
  const interrupted=await services.workflow.advanceNode({projectId,actorId:'b04-test',idempotencyKey:'gate-sync-await',executionId:started.value.value.id,nodeRunId:node.id,expectedStatus:'running',status:'awaiting_review',outputRefs:[],error:null});assert.equal(code(interrupted),'RECOVERY_REQUIRED',JSON.stringify(interrupted));assert.ok(interrupted.error.recoveryId)
  let taskRun=await services.task.getRun({projectId,runId:run.value.id});assert.equal(taskRun.value.status,'running')
  db.close();const reopened=await reopenServices(manager,deps,dbName),recovered=await reopened.services.recovery.recoverOperation({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId,actorId:'b04-test',idempotencyKey:'recover-review-gate'});assert.equal(code(recovered),'OK',JSON.stringify(recovered))
  taskRun=await reopened.services.task.getRun({projectId,runId:run.value.id});assert.equal(code(taskRun),'OK');assert.equal(taskRun.value.status,'awaiting_approval')
  const flow=await reopened.services.workflow.getExecution({projectId,executionId:started.value.value.id});assert.equal(code(flow),'OK');assert.equal(flow.value.status,'awaiting_review')
  const journal=await reopened.services.recovery.get({scope:{kind:'project',projectId},operationId:interrupted.error.recoveryId});assert.equal(code(journal),'OK');assert.equal(journal.value.state,'completed');reopened.db.close()
 },{fault})
})

test('I1 independent TaskRun approval creates one task-sourced version without undefined Workflow fields',()=>fixture(async({services})=>{
 const projectId=(await makeProject(services)).project.id,material=await saveMaterial(services,projectId,'i1-independent-material'),asset=await services.asset.create({projectId,actorId:'i1-test',idempotencyKey:'i1-independent-asset',name:'Independent output',type:'text',spec:specification,material:material.ref,actual:material.metadata.actual,source:{kind:'manual'},independent:true,existingAssetId:null});assert.equal(code(asset),'OK')
 const task=await services.agent.submitIntent({projectId,actorId:'i1-test',idempotencyKey:'i1-review-task',intent:'Review independent output',initiator:'user',source:{kind:'manual'},assetVersionIds:[asset.value.version.id],workflowSelection:null});assert.equal(code(task),'OK')
 const plan=await services.task.confirmPlan({projectId,actorId:'i1-test',idempotencyKey:'i1-confirm',taskId:task.value.task.id,expectedRevision:task.value.plan.revision});assert.equal(code(plan),'OK')
 const run=await services.agent.startConfirmed({projectId,actorId:'i1-test',idempotencyKey:'i1-start',taskId:task.value.task.id,confirmedPlanRevision:plan.value.revision,assetVersionIds:[asset.value.version.id],budget:{mock:true}});assert.equal(code(run),'OK')
 const review=await services.review.open({projectId,actorId:'i1-test',idempotencyKey:'i1-review-open',runId:run.value.id,workflowExecutionId:null,nodeRunId:null,targetAssetId:asset.value.asset.id,targetVersionId:asset.value.version.id});assert.equal(code(review),'OK')
 const command={projectId,actorId:'i1-test',idempotencyKey:'i1-approve',reviewId:review.value.id,decision:'approve',comment:'Independent approval',output:{material:material.ref,actual:material.metadata.actual,changeNote:'Approved'}}
 const approved=await services.review.decide(command);assert.equal(code(approved),'OK',JSON.stringify(approved));const version=approved.value.value.outputVersion;assert.equal(version.source.kind,'task');assert.equal(version.source.taskRunId,run.value.id);assert.equal(Object.hasOwn(version.source,'workflowExecutionId'),false)
 const replay=await services.review.decide(command);assert.equal(code(replay),'OK');assert.equal(replay.value.value.outputVersion.id,version.id)
 const after=await services.asset.get({projectId,assetId:asset.value.asset.id});assert.equal(after.value.versions.length,2);assert.deepEqual(after.value.versions[0],asset.value.version)
}))
