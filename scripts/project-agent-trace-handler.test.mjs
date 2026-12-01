import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {loadFrozenBusinessApiHandler} from './lib/frozen-business-router.mjs'
import {createBusinessApiHandler} from '../server/src/api/business-router.ts'
import {AuthorizationService} from '../server/src/modules/authorization/service.ts'
import {IdentityError} from '../server/src/modules/identity/service.ts'

const createFrozenBusinessApiHandler=await loadFrozenBusinessApiHandler('project-trace')

const config={environment:'test',corsOrigins:new Set(['http://localhost'])}
test('project trace frozen factory differential preserves ordering, outcomes and one client',async t=>{
 let events=[],scenario={},active=0
 t.mock.method(AuthorizationService.prototype,'authorizeProject',async(db,user,project,action,locked)=>{
  events.push(['authorize',user,project,action,locked]);if(scenario.denied)throw new IdentityError('NOT_FOUND','denied',404)
  if(scenario.otherError)throw new IdentityError('UNAUTHENTICATED','expired',401)
  return scenario.role??'owner'
 })
 const query=async(where,sql,params)=>{events.push([where,sql,params]);if(scenario.failure&&sql.includes(scenario.failure))throw Error('fixture failure');return {rows:[],rowCount:0}}
 const pool={query:(...args)=>{assert.equal(active,0);return query('pool',...args)},connect:async()=>{
  assert.equal(active,0);active++;events.push(['connect']);return {query:(...args)=>query('client',...args),release:()=>{events.push(['release']);active--}}
 }}
 const identity={authenticate:async()=>{events.push(['authenticate']);return scenario.noSession?null:{id:'session',userId:'user',user:{email:'test@example.test'}}},verifyCsrf:()=>true,lockActiveSession:async()=>{events.push(['session-lock'])}}
 const handlers=[createFrozenBusinessApiHandler(pool,identity,config),createBusinessApiHandler(pool,identity,config)]
 const oldFlag=process.env.FORGE_AGENT_TRACE_ENABLED
 t.after(()=>{if(oldFlag===undefined)delete process.env.FORGE_AGENT_TRACE_ENABLED;else process.env.FORGE_AGENT_TRACE_ENABLED=oldFlag})
 let count=0
 for(const variant of [{},{denied:true},{otherError:true},{noSession:true},{failure:'SET LOCAL'},{failure:'COMMIT'},{failure:'FROM'},{role:'editor'},{role:'viewer'},{disabled:true}]){
  scenario=variant;process.env.FORGE_AGENT_TRACE_ENABLED=variant.disabled?'false':'true'
  for(const method of ['GET','POST','HEAD'])for(const suffix of ['', '/access','/runs/run','/tasks/task','/unknown','/access/extra','/runs/bad!','//access','/%ZZ'])for(const search of ['', '?limit=0','?unexpected=x','?limit=1&limit=2']){
   const url='/api/v1/projects/project/agent-traces'+suffix+search,results=[]
   for(const handler of handlers){events=[];const result=await handler({method,url,headers:{cookie:'forge_session=token; forge_csrf=csrf',origin:'http://localhost','x-csrf-token':'csrf','idempotency-key':'fixture-key'}},url.split('?')[0],{},'request');assert.equal(active,0)
    results.push(JSON.parse(JSON.stringify({result,events},(_k,v)=>v instanceof Error?{name:v.name,message:v.message,code:v.code,status:v.status,retryable:v.retryable}:v)))
   }
   assert.deepEqual(results[1],results[0],JSON.stringify({variant,method,suffix,search}));count++
   if(!Object.keys(variant).length&&method==='GET'&&suffix==='/access'&&!search){assert.equal(results[1].result.status,200);assert.deepEqual(results[1].result.data,{enabled:true});assert.equal(results[1].events.filter(e=>e[0]==='connect').length,1)}
  }
 }
 assert.equal(count,1080)
})
test('only project trace handler owns branch; router keeps transaction and global handler stays separate',async()=>{
 const router=await readFile(new URL('../server/src/api/business-router.ts',import.meta.url),'utf8')
 const handler=await readFile(new URL('../server/src/api/project-agent-trace.ts',import.meta.url),'utf8')
 assert.equal((router.match(/return await handleProjectAgentTrace\(/g)||[]).length,1)
 for(const name of ['listTraces','readTrace','traceFilters','isAgentTraceEnabled'])assert.ok(!router.includes(name),name)
 assert.ok(!router.includes('执行追踪不可用。'));assert.ok(router.includes('await finishRead(false)'));assert.ok(router.includes("action:'authorization.denied'"))
 for(const pattern of [/\.connect\(/,/\.release\(/,/new IdentityService/,/new AuthorizationService/,/from .*business-router/,/query\(['"](?:BEGIN|COMMIT|ROLLBACK)/])assert.ok(!pattern.test(handler),String(pattern))
 assert.ok(handler.includes('await finishRead()'))
})
