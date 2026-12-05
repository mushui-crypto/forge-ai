import assert from 'node:assert/strict'
import {handleCanvasOutputs} from '../server/src/api/canvas-output-handler.ts'
import test from 'node:test'
import {loadFrozenBusinessApiHandler} from './lib/frozen-business-router.mjs'
import {createBusinessApiHandler} from '../server/src/api/business-router.ts'
import {AuthorizationService} from '../server/src/modules/authorization/service.ts'
import {IdentityError} from '../server/src/modules/identity/service.ts'

const createFrozenBusinessApiHandler=await loadFrozenBusinessApiHandler('canvas-output')

const config={environment:'test',corsOrigins:new Set(['http://localhost'])}
test('Canvas Output unavailable runtime differential preserves central authorization and transaction lifetime',async t=>{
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
   const url='/api/v1/projects/project/canvases/canvas/workflow-outputs'+suffix+search,results=[]
   for(const handler of handlers){events=[];const result=await handler({method,url,headers:{cookie:'forge_session=token; forge_csrf=csrf',origin:'http://localhost','x-csrf-token':'csrf','idempotency-key':'fixture-key'}},url.split('?')[0],{},'request');assert.equal(active,0)
    results.push(JSON.parse(JSON.stringify({result,events},(_k,v)=>v instanceof Error?{name:v.name,message:v.message,code:v.code,status:v.status,retryable:v.retryable}:v)))
   }
   assert.deepEqual(results[1],results[0],JSON.stringify({variant,method,suffix,search}));count++
  }
 }
 assert.equal(count,1080)
})

test("runtime absence precedes parsing, reads and writes",async()=>{
 let calls=0
 await assert.rejects(()=>handleCanvasOutputs("POST",["canvases","canvas","workflow-outputs"],{} ,undefined,"/","project","actor",{},"key","request",undefined,undefined,()=>{calls++;throw Error()},()=>{calls++;throw Error()},()=>{calls++;throw Error()},()=>{calls++;throw Error()}),error=>error.status===503&&error.code==="SERVICE_UNAVAILABLE")
 assert.equal(calls,0)
})

import {WorkflowExecutionApi} from "../server/src/modules/workflow-runtime/api.ts"
import {BusinessApiError} from '../server/src/api/business-error.ts'
import {createHash} from "node:crypto"
test("valid UUID factories reach reads and mutations with ordered transaction differential",async t=>{
 const project="11111111-1111-4111-8111-111111111111",canvas="22222222-2222-4222-8222-222222222222",output="33333333-3333-4333-8333-333333333333"
 let events=[],variant="",active=0,digest="",client
 const value={id:output,selectionRevision:1}
 t.mock.method(AuthorizationService.prototype,"authorizeProject",async(db,_u,_p,action)=>{assert.equal(db,client);events.push(["auth",action]);if(variant==="denied"&&action==="workflow.write")throw new IdentityError("NOT_FOUND","denied",404);return "owner"})
 const invoke=async(name,args)=>{events.push(["service",name,args]);if(variant==="conflict")throw new BusinessApiError(409,"CANVAS_REVISION_CONFLICT","revision");return value}
 t.mock.method(WorkflowExecutionApi.prototype,"canvasOutputs",function(db){assert.equal(db,client);events.push(["runtime"]);return {instances:{list:async()=>{events.push(["list"]);return [value]},get:async()=>value,history:async(...args)=>invoke("history",args),select:async(...args)=>invoke("select",args)},describe:async()=>value,create:async(...args)=>invoke("create",args),changeType:async(...args)=>invoke("type",args),createRegenerationDraft:async(...args)=>invoke("draft",args)}})
 t.mock.method(WorkflowExecutionApi.prototype,"createCanvasOutputExecution",async(...args)=>{events.push(["execution",args.slice(0,4),args[6]]);return {status:202,data:value}})
 const pool={connect:async()=>{assert.equal(active++,0);events.push(["connect"]);client={query:async(sql,params)=>{events.push(["sql",sql,params]);if(variant==="writefail"&&sql.includes("INSERT INTO command_receipts"))throw Error("write failure");if(sql.includes("SELECT * FROM command_receipts"))return {rows:variant==="replay"?[{payload_hash:digest,result_snapshot:value}]:[],rowCount:variant==="replay"?1:0};return {rows:[{}],rowCount:1}},release:()=>{events.push(["release"]);active--}};return client},query:async(sql)=>{events.push(["pool",sql]);return {rows:[],rowCount:0}}}
 const identity={authenticate:async()=>({id:output,userId:project,user:{email:"fixture@example.test"}}),verifyCsrf:()=>true,lockActiveSession:async(db)=>{assert.equal(db,client);events.push(["session-lock"])}}
 const factories=[createFrozenBusinessApiHandler(pool,identity,config),createBusinessApiHandler(pool,identity,config)]
 const cases=[["GET","",{}],["GET","/"+output,{}],["GET","/"+output+"/history",{}],["POST","",{version:1,definitionId:output,definitionRevision:1,nodeId:output,generationType:"text",expectedCanvasRevision:1}],["PATCH","/"+output,{version:1,generationType:"text",expectedCanvasRevision:1}],["PATCH","/"+output+"/selection",{version:1,executionId:output,outputId:output,expectedSelectionRevision:0}],["POST","/"+output+"/regeneration-draft",{version:1,expectedCanvasRevision:1}],["POST","/"+output+"/executions",{version:1,action:"generate",expectedCanvasRevision:1}]]
 for(const [method,suffix,body] of cases)for(variant of ["ok","denied","conflict","replay","writefail"]){
 const operation=suffix.endsWith("selection")?"canvas-output.select":suffix.endsWith("regeneration-draft")?"canvas-output.regeneration-draft":method==="POST"?"canvas-output.create":"canvas-output.type"
 digest=createHash("sha256").update(JSON.stringify({canvasId:canvas,instanceId:suffix?output:null,actorId:project,body:Object.fromEntries(Object.entries(body).sort(([a],[b])=>a.localeCompare(b)))})).digest("hex")
 const url="/api/v1/projects/"+project+"/canvases/"+canvas+"/workflow-outputs"+suffix,results=[]
 for(const factory of factories){events=[];const result=await factory({method,url,headers:{cookie:"forge_session=token; forge_csrf=csrf",origin:"http://localhost","x-csrf-token":"csrf","idempotency-key":"fixture-key"}},url,body,"request");assert.equal(active,0)
 const normalized=JSON.parse(JSON.stringify({result,events},(k,v)=>k==="id"&&typeof v==="string"&&v!==output?"random-id":k==="committedAt"?"timestamp":v instanceof Error?{message:v.message,code:v.code,status:v.status}:v))
 // SQL receipt UUID/time values are intentionally nondeterministic.
 for(const event of normalized.events)if(event[0]==="sql"&&event[1].includes("INSERT INTO command_receipts")){event[2][0]="uuid";event[2][8]="time"}
 results.push(normalized)}
 assert.deepEqual(results[1],results[0],JSON.stringify({method,suffix,variant,operation}))
 if(variant==="ok"){assert.equal(results[1].result.status,method==="GET"||method==="PATCH"?200:suffix.endsWith("executions")?202:201);assert.ok(results[1].events.some(e=>e[0]==="runtime"||e[0]==="execution"))}
 if(method!=="GET"&&!suffix.endsWith("executions")){
 if(variant==="replay")assert.equal(results[1].events.some(e=>e[0]==="service"),false)
 if(variant==="denied"){assert.equal(results[1].result.status,404);assert.equal(results[1].events.some(e=>e[0]==="runtime"),false)}
 if(variant==="conflict"){assert.equal(results[1].result.status,409);assert.ok(results[1].events.some(e=>e[0]==="sql"&&e[1]==="ROLLBACK"))}
 }
 if(variant==="writefail"&&method!=="GET"&&!suffix.endsWith("executions"))assert.ok(results[1].events.some(e=>e[0]==="sql"&&e[1]==="ROLLBACK"))
 }
})
