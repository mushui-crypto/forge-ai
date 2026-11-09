import test from 'node:test'
import assert from 'node:assert/strict'
import {indexedDB} from 'fake-indexeddb'
import {createLockManager} from '../src/infrastructure/concurrency/lock-manager.ts'
import {DatabaseManager} from '../src/infrastructure/database/database.ts'
import {createServiceLayer} from '../src/services/index.ts'
const browserLocks={request:async(name,options,callback)=>callback({name,mode:'exclusive'})}
const context={description:'Initial description',visualStyle:'Dark',constraints:['Existing constraint']}
test('Project details update recovers after commit, rejects stale revision and replays idempotently',async()=>{
 const locks=createLockManager({locks:browserLocks}),name=`project-test-${crypto.randomUUID()}`,db=new DatabaseManager(locks.guard,indexedDB,name);assert.equal((await locks.withGlobalDirectoryLock(c=>db.initialize(c))).ok,true)
 let inject=false,services=createServiceLayer({db,locks,browserLocks,fault:point=>{if(inject&&point==='project.after-details-commit'){inject=false;throw Error('fault')}}})
 const project=await services.project.create({name:'Original',context,gameSpec:null,actorId:'test',idempotencyKey:'create'});assert.equal(project.ok,true,JSON.stringify(project))
 const command={projectId:project.value.project.id,expectedRevision:1,name:'Renamed',context:{...context,description:'Updated'},actorId:'test',idempotencyKey:'details'}
 inject=true;const interrupted=await services.project.updateDetails(command);assert.equal(interrupted.ok,false);assert.equal(interrupted.error.code,'RECOVERY_REQUIRED');assert.ok(interrupted.error.recoveryId)
 db.close();const reopened=new DatabaseManager(locks.guard,indexedDB,name);assert.equal((await locks.withGlobalDirectoryLock(c=>reopened.open(c))).ok,true);services=createServiceLayer({db:reopened,locks,browserLocks})
 const recovered=await services.recovery.recoverOperation({scope:{kind:'project',projectId:command.projectId},operationId:interrupted.error.recoveryId,actorId:'test',idempotencyKey:'recover'});assert.equal(recovered.ok,true,JSON.stringify(recovered))
 const retried=await services.project.updateDetails(command);assert.equal(retried.ok,true,JSON.stringify(retried));assert.equal(retried.value.project.name,'Renamed');assert.equal(retried.value.project.revision,2);assert.equal(retried.value.context.description,'Updated')
 const reused=await services.project.updateDetails({...command,name:'Different'});assert.equal(reused.ok,false);assert.equal(reused.error.code,'IDEMPOTENCY_CONFLICT')
 const conflict=await services.project.updateDetails({...command,idempotencyKey:'stale',name:'Stale'});assert.equal(conflict.ok,false);assert.equal(conflict.error.code,'REVISION_CONFLICT')
 const current=await services.project.get({projectId:command.projectId});assert.equal(current.ok,true);assert.equal(current.value.project.name,'Renamed');assert.deepEqual(current.value.context.constraints,['Existing constraint']);reopened.close()
})
test('Project list includes all pages without duplicate records',async()=>{
 const locks=createLockManager({locks:browserLocks}),db=new DatabaseManager(locks.guard,indexedDB,`project-pages-${crypto.randomUUID()}`);assert.equal((await locks.withGlobalDirectoryLock(c=>db.initialize(c))).ok,true);const service=createServiceLayer({db,locks,browserLocks}).project
 for(let i=0;i<52;i++){const result=await service.create({name:`Project ${i}`,context,gameSpec:null,actorId:'pages',idempotencyKey:`create-${i}`});assert.equal(result.ok,true,JSON.stringify(result))}
 const first=await service.list();assert.equal(first.ok,true);assert.equal(first.value.items.length,50);assert.ok(first.value.nextCursor);const second=await service.list({cursor:first.value.nextCursor});assert.equal(second.ok,true);assert.equal(second.value.items.length,2);assert.equal(new Set([...first.value.items,...second.value.items].map(p=>p.id)).size,52);db.close()
})

test('Project presentation retains independent IDs, safe covers and unrelated constraints',async()=>{
 const {projectDetailView,projectContextConstraints}=await import('../src/presentation/project.ts')
 const source={project:{id:'p-one',name:'Same',revision:2},context:{description:'Description',visualStyle:'Dark',constraints:['rule','forge.ui.genre:冒险','forge.ui.asset-spec:角色=清晰','forge.ui.cover:/assets/concept/ashfall.png']}}
 const view=projectDetailView(source);assert.equal(view.id,'p-one');assert.equal(view.genre,'冒险');assert.equal(view.cover,'/assets/concept/ashfall.png');assert.equal(view.specs['角色'],'清晰');view.constraints.push('changed');assert.equal(source.context.constraints.length,4)
 const next=projectContextConstraints(source.context.constraints,'科幻',{'角色':'可读'});assert.ok(next.includes('rule'));assert.ok(next.includes('forge.ui.cover:/assets/concept/ashfall.png'));assert.ok(next.includes('forge.ui.genre:科幻'));assert.equal(next.filter(x=>x.startsWith('forge.ui.genre:')).length,1)
 assert.equal(projectDetailView({...source,project:{...source.project,id:'p-two'},context:{...source.context,constraints:['forge.ui.cover:/assets/../../bad.svg']}}).cover,null)
})
