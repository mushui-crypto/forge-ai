import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { readTrace } from '../server/src/modules/agent-runtime/trace-read.ts'
import { appendEvidenceDurably, collectCoreRunEvidence, fingerprint, invocationEvidence, persistRunEvidence } from './lib/ani01e-acceptance-evidence.mjs'
import { executionFixture } from './lib/p09-c02-03-fixture.mjs'

const encoder=new TextEncoder()
const frame=(id,content,finish_reason=null,usage)=>'data: '+JSON.stringify({id,...(usage?{usage}:{}),choices:[{delta:content===null?{}:{content},finish_reason}]})+'\n\n'
const done='data: [DONE]\n\n'
const prompt='在聊天里详细分析暗黑奇幻动作游戏的战斗节奏，按问题、机制、案例与验收指标分节。不要写入画布。'
const sections={
 '问题':'当前战斗的主要问题是攻击节奏缺少可读的差异。玩家无法从前摇判断应当防御、闪避还是追击，风险与收益因此难以形成稳定预期。需要分别观察普通敌人与精英敌人的起手时间、连段长度和恢复窗口。',
 '机制':'为轻击、重击和范围攻击建立不同的前摇与恢复节拍。轻击用短前摇压迫站位，重击提供明显蓄力供玩家反应，范围招式用位移提示改变安全区域。成功盾反延长敌人硬直，失败盾反保留明确但可恢复的惩罚。',
 '案例':'精英敌人先以慢速重击教会玩家观察肩部动作，接着用两段快慢变化的连击检验记忆。熟悉规则后，玩家可以选择格挡第一击、闪开第二击，再在结束后摇内反击。该组合能同时测试识别、决策和执行。',
 '验收指标':'记录每种攻击的识别正确率、提前防御率、误闪避率、盾反成功率和反击命中率，并区分首次尝试与熟练后的表现。新手三次尝试内应能识别主要前摇；熟练玩家的节奏奖励应表现为更长的有效反击窗口，而非单纯提升伤害。',
}
const body=Object.entries(sections).map(([title,text])=>`## ${title}\n\n${text}\n\n${(text+' ').repeat(70).trim()}`).join('\n\n')
const control={answerMode:'reply',brief:'请按问题、机制、案例与验收指标，分析暗黑奇幻动作游戏的战斗节奏。',artifact:null,
 contextUpdate:{description:null,visualStyle:null,constraints:null},intent:'design',steps:[]}

test('R4 evidence collector captures a full mock Director turn before isolated database cleanup',{timeout:120000},async t=>{
 const fixture=await executionFixture()
 let closed=false,previousFlag=process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
 const work=await mkdtemp(join(tmpdir(),'forge-ani01e-r4-mock-'))
 const ledger=join(work,'evidence.jsonl'),bodyPath=join(work,'reply.md')
 t.after(async()=>{if(!closed)await fixture.close();await rm(work,{recursive:true,force:true});if(previousFlag===undefined)delete process.env.FORGE_DIRECTOR_SEPARATE_CONTENT;else process.env.FORGE_DIRECTOR_SEPARATE_CONTENT=previousFlag})
 const {pool,root,projectId,call,repos,actors:{owner}}=fixture
 const originalContext={project:{name:'魂契'},context:{description:'暗黑奇幻动作游戏',visualStyle:'精致 Q 版，三头身',constraints:[]}}
 assert.equal(JSON.stringify(originalContext).length,106)
 const projectRow=await repos.projects.get(projectId)
 const contextId=projectRow.current_context_id||randomUUID()
 const context={id:contextId,projectId,revision:1,createdAt:new Date().toISOString(),description:originalContext.context.description,
  visualStyle:originalContext.context.visualStyle,constraints:originalContext.context.constraints}
 await repos.contexts.save(projectId,context)
 await repos.projects.save({...projectRow.payload,name:'魂契',currentContextId:contextId,revision:projectRow.revision+1,updatedAt:new Date().toISOString()},projectRow.revision)
 const canvas=(await call(owner,root+'/canvases','POST',{})).data
 const contextFingerprint=fingerprint({project:{name:'魂契'},context:{description:context.description,visualStyle:context.visualStyle,constraints:context.constraints},knowledge:[],history:[],canvasObjects:[],model:'fixture-gpt-6.1-sol',provider:'tokenbox'})
 const environment={provider:'tokenbox',model:'fixture-gpt-6.1-sol',projectContextFingerprint:contextFingerprint,
  originalPlanFixtureContextChars:JSON.stringify(originalContext).length,historyMessages:0,selectedCanvasObjects:0,knowledgeItems:0}
 await appendEvidenceDurably(ledger,{event:'environment',at:new Date().toISOString(),environment})
 const oldFlag=process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
 process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='true'
 const fakeEnv={FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://fixture.invalid',TOKENBOX_LLM_API_KEY:'fixture-key',TOKENBOX_LLM_MODEL_ID:'fixture-gpt-6.1-sol'}
 const calls=[]
 const provider=new TokenBoxAdapter(fakeEnv,async(_url,options)=>{
  const request=JSON.parse(options.body)
  const purpose=request.response_format?.json_schema?.schema?.properties?.brief?'director.plan':'director.content'
  const requestId=`r4-mock-${calls.length+1}`
  calls.push({purpose,requestId,startedAt:new Date().toISOString()})
  await appendEvidenceDurably(ledger,{event:'request_started',purpose,requestId,model:fakeEnv.TOKENBOX_LLM_MODEL_ID,at:new Date().toISOString()})
  const content=purpose==='director.plan'?JSON.stringify(control):body
  const usage=purpose==='director.plan'?{prompt_tokens:100,completion_tokens:50,total_tokens:150}:{prompt_tokens:80,completion_tokens:900,total_tokens:980}
  return new Response(frame(requestId,content,null)+frame(requestId,null,'stop',usage)+done,{headers:{'content-type':'text/event-stream','x-request-id':requestId}})
 })
 const identity=new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800})
 const submittedAt=new Date().toISOString()
 const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt})
 assert.equal(submitted.status,202,JSON.stringify(submitted.error))
 const {conversationId,runId}=submitted.data
 await appendEvidenceDurably(ledger,{event:'submitted',conversationId,runId,submittedAt,promptSha256:createHash('sha256').update(prompt).digest('hex')})
 let firstVisibleAt=null
 const route=root+'/conversations/'+conversationId
 const watcher=(async()=>{
  const end=Date.now()+30000
  while(Date.now()<end){
   const response=await call(owner,route)
   if(response.status===200){
    const progress=response.data.progress?.runs?.find(item=>item.runId===runId)
    const visible=progress?.partial??progress?.preview??response.data.messages.find(item=>item.runId===runId&&item.role==='assistant')?.content
    if(typeof visible==='string'&&visible.length)firstVisibleAt??=new Date().toISOString()
    const run=response.data.runs.find(item=>item.id===runId)
    if(run&&run.jobState!=='running'&&run.jobState!=='queued')return response.data
   }
   await new Promise(resolve=>setTimeout(resolve,25))
  }
  throw new Error('Timed out waiting for the mock Director run')
 })()
 let detail
 try{[detail]=await Promise.all([watcher,new ServerAgentRunner(pool,identity,{provider,environment:'test'}).runOnce(projectId)])}
 catch(error){await appendEvidenceDurably(ledger,{event:'capture_failure',stage:'provider_or_worker',error:error instanceof Error?error.message:String(error)});throw error}
 const completedAt=new Date().toISOString()
 const refreshedResponse=await call(owner,route)
 assert.equal(refreshedResponse.status,200)
 const refreshed=refreshedResponse.data
 const evidence=collectCoreRunEvidence({runId,conversationId,detail,refreshed,sectionTitles:['问题','机制','案例','验收指标'],environment,submittedAt,firstVisibleAt,completedAt})
 const persisted=await persistRunEvidence({ledgerPath:ledger,bodyPath,evidence})
 assert.equal(persisted.corePassed,true,JSON.stringify(persisted.coreFailures))
 assert.equal(persisted.refreshSame,true)
 assert.equal(persisted.canvasDeliveryCount,0)
 assert.ok(body.length>12000,`expected persisted mock body beyond the preview cap; got ${body.length}`)
 assert.equal((await readFile(bodyPath,'utf8')),body)
 const canvasObjects=await pool.query('SELECT count(*)::int AS count FROM canvas_objects WHERE project_id=$1 AND document_id=$2',[projectId,canvas.id])
 assert.equal(canvasObjects.rows[0].count,0,'ordinary reply must not create Canvas objects')

 // Core message evidence is durable before optional DB/Trace inspection starts.
 await appendEvidenceDurably(ledger,{event:'core_evidence_committed',runId,at:new Date().toISOString()})
 let optional
 try{
  const runRecord=await repos.tasks.getRun(projectId,runId)
  const rows=await repos.invocations.listByTask(projectId,runRecord.task_id)
  const invocations=invocationEvidence(rows,runId)
  let trace=null,traceError=null
  try{trace=await readTrace(pool,projectId,'runs',runId,true)}catch(error){traceError=error instanceof Error?error.message:String(error)}
  optional={event:'optional_trace_evidence',runId,invocations,trace:trace?{diagnostics:trace.diagnostics??[],execution:trace.execution??null}:null,traceError}
 }catch(error){optional={event:'optional_trace_evidence',runId,available:false,error:error instanceof Error?error.message:String(error)}}
 await appendEvidenceDurably(ledger,optional)
 const ledgerRows=(await readFile(ledger,'utf8')).trim().split('\n').map(JSON.parse)
 assert.ok(ledgerRows.findIndex(row=>row.event==='core_run_evidence')<ledgerRows.findIndex(row=>row.event==='optional_trace_evidence'))
 assert.equal(calls.length,2)
 assert.deepEqual(calls.map(item=>item.purpose),['director.plan','director.content'])
 assert.deepEqual(calls.map(item=>item.requestId),['r4-mock-1','r4-mock-2'])
 assert.equal(detail.messages.filter(item=>item.runId===runId&&item.role==='assistant').length,1)
 await fixture.close();closed=true
 assert.equal(calls.length,2)
})
