import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { readTrace } from '../server/src/modules/agent-runtime/trace-read.ts'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { getTokenBoxConfig } from '../server/tokenbox-gateway.mjs'
import { appendEvidenceDurably, collectCoreRunEvidence, fingerprint, invocationEvidence, persistRunEvidence } from './lib/ani01e-acceptance-evidence.mjs'
import { executionFixture } from './lib/p09-c02-03-fixture.mjs'

const prompt='在聊天里详细分析暗黑奇幻动作游戏的战斗节奏，按问题、机制、案例与验收指标分节。不要写入画布。'
const sectionTitles=['问题','机制','案例','验收指标']
const model='gpt-6.1-sol'
const maxCalls=2
if(process.env.FORGE_ANI01E_R4_AUTHORIZED!=='true')throw new Error('Explicit R4-E real-model authorization is required.')
if(process.env.FORGE_ANI01E_R4_MAX_CALLS!=='2')throw new Error('R4-E is restricted to at most two text requests.')
const environment={...process.env,FORGE_AI_ENABLED:'true',FORGE_DIRECTOR_SEPARATE_CONTENT:'true'}
const config=getTokenBoxConfig(environment)
assert.equal(config.llm.modelId,model,'R4-E must use the configured gpt-6.1-sol model')
assert.equal(config.llm.configured,true,'The current TokenBox text model must be configured')
assert.ok(config.baseUrl.startsWith('https://'),'R4-E requires the configured HTTPS TokenBox endpoint')
const evidenceDir=await mkdtemp(join(tmpdir(),'forge-ani01e-r4-live-'))
await chmod(evidenceDir,0o700)
const ledger=join(evidenceDir,'evidence.jsonl'),bodyPath=join(evidenceDir,'long-analysis.md')
const sha256=value=>createHash('sha256').update(value).digest('hex')
const calls=[]
const blockedDispatches=[]
const originalFlag=process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='true'
let fixture,stage='environment',runId=null,conversationId=null
try{
 const context={project:{name:'魂契'},context:{description:'暗黑奇幻动作游戏',visualStyle:'精致 Q 版，三头身',constraints:[]}}
 assert.equal(JSON.stringify(context).length,106,'R4-E uses the exact known R1 plan-validation context fixture')
 const fixtureFingerprint=fingerprint({project:context.project,context:context.context,knowledge:[],history:[],canvasObjects:[],provider:'tokenbox',model})
 const providerEvidence={provider:'tokenbox',model,protocol:'separate-control-and-markdown-stream',
  projectContext:context,projectContextChars:JSON.stringify(context).length,projectContextFingerprint:fixtureFingerprint,
  snapshotCompleteness:'standardized-r1-context-only',knowledgeItems:0,historyMessages:0,selectedCanvasObjects:0,
  imageRequests:0,fee:{state:'unknown'},evidenceDir}
 await appendEvidenceDurably(ledger,{event:'environment',at:new Date().toISOString(),...providerEvidence})
 fixture=await executionFixture()
 const {pool,root,projectId,call,repos,actors:{owner}}=fixture
 stage='seed_context'
 const projectRow=await repos.projects.get(projectId)
 const contextId=projectRow.current_context_id||randomUUID()
 await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,createdAt:new Date().toISOString(),...context.context})
 await repos.projects.save({...projectRow.payload,name:context.project.name,currentContextId:contextId,revision:projectRow.revision+1,updatedAt:new Date().toISOString()},projectRow.revision)
 const storedContext=(await repos.contexts.get(projectId,contextId)).payload
 assert.equal(fingerprint({project:context.project,context:{description:storedContext.description,visualStyle:storedContext.visualStyle,constraints:storedContext.constraints},knowledge:[],history:[],canvasObjects:[],provider:'tokenbox',model}),fixtureFingerprint)
 const canvasResponse=await call(owner,root+'/canvases','POST',{})
 assert.equal(canvasResponse.status,201,JSON.stringify(canvasResponse.error))
 const canvas=canvasResponse.data
 const apiContext=(await call(owner,root+'/context')).data
 const snapshotFingerprint=fingerprint({project:context.project,context:{description:apiContext?.description,visualStyle:apiContext?.visualStyle,constraints:apiContext?.constraints??[]},knowledge:[],history:[],canvasObjects:[],provider:'tokenbox',model})
 assert.equal(snapshotFingerprint,fixtureFingerprint,JSON.stringify({apiContext:{description:apiContext?.description,visualStyle:apiContext?.visualStyle,constraints:apiContext?.constraints},expectedContext:context.context,projectName:context.project.name}))
 await appendEvidenceDurably(ledger,{event:'context_verified',at:new Date().toISOString(),projectId,canvasId:canvas.id,
  projectContextFingerprint:snapshotFingerprint,contextRevision:apiContext?.revision??null,historyMessages:0,selectedCanvasObjects:0,model,provider:'tokenbox'})
 const guardedFetch=async(url,options={})=>{
  const target=new URL(url)
  let request={}
  if(typeof options.body==='string'){try{request=JSON.parse(options.body)}catch{/* Non-JSON requests are blocked below. */}}
  const isText=target.pathname.endsWith('/v1/chat/completions')&&request.model===model
  if(!isText){
   blockedDispatches.push({path:target.pathname,model:typeof request.model==='string'?request.model:null})
   await appendEvidenceDurably(ledger,{event:'blocked_non_text_dispatch',at:new Date().toISOString(),path:target.pathname,
    model:typeof request.model==='string'?request.model:null,imageRequests:0})
   throw new Error('R4_E_TEXT_ONLY_GUARD')
  }
  if(calls.length>=maxCalls)throw new Error('R4_E_TEXT_REQUEST_LIMIT')
  const purpose=request.response_format?.json_schema?.schema?.properties?.brief?'director.plan':'director.content'
  const call={index:calls.length+1,purpose,model,startedAt:new Date().toISOString(),requestBytes:Buffer.byteLength(options.body??'')}
  calls.push(call)
  await appendEvidenceDurably(ledger,{event:'request_started',...call})
  const headersStarted=Date.now()
  try{
   const response=await fetch(url,options)
   Object.assign(call,{status:response.status,headersAt:new Date().toISOString(),headersMs:Date.now()-headersStarted,
    requestId:response.headers.get('x-request-id')||response.headers.get('request-id')||null})
   await appendEvidenceDurably(ledger,{event:'response_headers',...call})
   return response
  }catch(error){
   Object.assign(call,{transportFailureAt:new Date().toISOString(),transportElapsedMs:Date.now()-headersStarted,errorType:error instanceof Error?error.name:'unknown'})
   await appendEvidenceDurably(ledger,{event:'transport_failure',...call})
   throw error
  }
 }
 const provider=new TokenBoxAdapter(environment,guardedFetch)
 assert.equal(provider.availableModels.text,model)
 const identity=new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800})
 stage='submit'
 const submittedAt=new Date().toISOString(),startedAt=Date.now()
 const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt})
 assert.equal(submitted.status,202,JSON.stringify(submitted.error))
 conversationId=submitted.data.conversationId;runId=submitted.data.runId
 await appendEvidenceDurably(ledger,{event:'submitted',at:submittedAt,projectId,canvasId:canvas.id,conversationId,runId,promptSha256:sha256(prompt)})
 const route=root+'/conversations/'+conversationId
 let firstVisibleAt=null,lastVisible=''
 const watcher=(async()=>{
  const deadline=Date.now()+7*60_000
  while(Date.now()<deadline){
   const response=await call(owner,route)
   if(response.status===200){
    const progress=response.data.progress?.runs?.find(item=>item.runId===runId)
    const message=response.data.messages?.find(item=>item.runId===runId&&item.role==='assistant')
    const visible=progress?.partial??progress?.preview??message?.content??''
    if(visible&&visible!==lastVisible){lastVisible=visible;firstVisibleAt??=new Date().toISOString()}
    const run=response.data.runs?.find(item=>item.id===runId)
    if(run&&run.jobState!=='queued'&&run.jobState!=='running')return response.data
   }
   await new Promise(resolve=>setTimeout(resolve,250))
  }
  throw new Error('R4_E_RUN_DEADLINE')
 })()
 stage='run'
 const worker=new ServerAgentRunner(pool,identity,{provider,environment:'test'})
 let detail
 try{[detail]=await Promise.all([watcher,worker.runOnce(projectId)])}
 catch(error){await worker.waitForIdle();await Promise.allSettled([watcher]);throw error}
 const completedAt=new Date().toISOString(),elapsedMs=Date.now()-startedAt
 stage='refresh_read'
 const refreshedResponse=await call(owner,route)
 assert.equal(refreshedResponse.status,200)
 const refreshed=refreshedResponse.data
 const runRecord=await repos.tasks.getRun(projectId,runId)
 assert.ok(runRecord,'The persisted TaskRun must remain queryable before fixture cleanup')
 const rows=await repos.invocations.listByTask(projectId,runRecord.task_id)
 const invocations=invocationEvidence(rows,runId)
 const plan=rows.find(row=>row.task_run_id===runId&&row.payload?.name==='director.plan')?.payload
 const storedContextCheck=(await call(owner,root+'/context')).data
 const endingFingerprint=fingerprint({project:context.project,context:{description:storedContextCheck?.description,visualStyle:storedContextCheck?.visualStyle,constraints:storedContextCheck?.constraints??[]},knowledge:[],history:[],canvasObjects:[],provider:'tokenbox',model})
 const canvasObjectCount=(await pool.query('SELECT count(*)::int AS count FROM canvas_objects WHERE project_id=$1 AND document_id=$2',[projectId,canvas.id])).rows[0]?.count??null
 const evidence=collectCoreRunEvidence({runId,conversationId,detail,refreshed,sectionTitles,environment:{...providerEvidence,endingProjectContextFingerprint:endingFingerprint},submittedAt,firstVisibleAt,completedAt})
 evidence.intent=plan?.output?.intent??plan?.diagnostic?.intent??null
 evidence.planMode=plan?.output?.mode??null
 evidence.selectedCapabilities=plan?.diagnostic?.selectedCapabilities??'none'
 evidence.actualTextRequests=calls.length
 evidence.imageRequests=0
 evidence.blockedDispatchAttempts=blockedDispatches.length
 evidence.canvasObjectCount=canvasObjectCount
 evidence.callSummaries=invocations.map(item=>({name:item.name,status:item.status,model:item.model,requestId:item.requestId,usage:item.usage,
  startedAt:item.startedAt,completedAt:item.completedAt,diagnostics:item.diagnostics}))
 evidence.submitToFirstVisibleMs=firstVisibleAt?Date.parse(firstVisibleAt)-startedAt:null
 evidence.submitToCompleteMs=Date.parse(completedAt)-startedAt
 evidence.endsAtOriginalBodyLimit=(evidence.bodyChars??0)===48000
 evidence.projectContextUnchanged=endingFingerprint===fixtureFingerprint
 evidence.externalFee={state:'unknown'}
 evidence.coreFailures=[...evidence.coreFailures,...(evidence.intent!=='discussion'?['unexpected_intent']:[]),...(evidence.planMode!=='reply'?['unexpected_plan_mode']:[]),...(calls.length!==2?['expected_exactly_two_text_requests']:[]),...(calls.some(item=>!['director.plan','director.content'].includes(item.purpose))?['unexpected_provider_request']:[]),...(blockedDispatches.length?['non_text_dispatch_attempted']:[]),...(canvasObjectCount!==0?['unexpected_canvas_object']:[]),...(!evidence.projectContextUnchanged?['project_context_changed']:[])]
 evidence.corePassed=evidence.coreFailures.length===0
 stage='persist_core_evidence'
 const persisted=await persistRunEvidence({ledgerPath:ledger,bodyPath,evidence})
 await appendEvidenceDurably(ledger,{event:'core_evidence_committed',runId,at:new Date().toISOString(),corePassed:persisted.corePassed,
  bodyChars:persisted.bodyChars,bodySha256:persisted.bodySha256,bodyFile:persisted.bodyFile?.path??null})
 stage='optional_trace'
 let trace=null,traceError=null
 try{trace=await readTrace(pool,projectId,'runs',runId,true)}catch(error){traceError=error instanceof Error?error.name:'unknown'}
 await appendEvidenceDurably(ledger,{event:'optional_trace_evidence',runId,at:new Date().toISOString(),invocations,
  trace:trace?{execution:trace.execution??null,diagnostics:trace.diagnostics??[]}:null,traceError})
 console.log(JSON.stringify({evidenceDir,ledger,bodyPath,runId,conversationId,bodyChars:persisted.bodyChars,bodySha256:persisted.bodySha256,
  corePassed:persisted.corePassed,coreFailures:persisted.coreFailures,submitToFirstVisibleMs:persisted.submitToFirstVisibleMs,
  submitToCompleteMs:persisted.submitToCompleteMs,calls:calls.length,imageRequests:0,blockedDispatchAttempts:blockedDispatches.length,fee:'unknown'}))
 if(!persisted.corePassed)process.exitCode=2
}catch(error){
 await appendEvidenceDurably(ledger,{event:'capture_failure',at:new Date().toISOString(),stage,runId,conversationId,
  errorType:error instanceof Error?error.name:'unknown',calls:calls.map(({index,purpose,status,requestId})=>({index,purpose,status,requestId})),imageRequests:0,blockedDispatchAttempts:blockedDispatches.length,fee:'unknown'})
 throw error
}finally{
 if(fixture)await fixture.close()
 if(originalFlag===undefined)delete process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
 else process.env.FORGE_DIRECTOR_SEPARATE_CONTENT=originalFlag
}
