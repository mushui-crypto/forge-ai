import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendEvidenceDurably, collectCoreRunEvidence, fingerprint, invocationEvidence, inspectMarkdownSections, persistRunEvidence } from './lib/ani01e-acceptance-evidence.mjs'

const body='## 问题\n\n战斗中敌人的攻击节奏相同，玩家难以判断应当闪避还是反击，因此风险窗口不够清晰。\n\n## 机制\n\n让轻重攻击分别拥有前摇、命中停顿和恢复帧。盾反成功时延长敌人硬直，失误则保留短暂恢复惩罚。\n\n## 案例\n\n精英敌人先以慢速重击测试玩家观察，再接两次变速连击。玩家识别节奏后可以格挡，随后用一次稳定的反击窗口完成惩罚。\n\n## 验收指标\n\n新手能在三次尝试内识别主要攻击前摇。测试记录格挡成功率、误判率、反击命中率与每轮受击次数，并按难度分层比较。'
const hash=value=>fingerprint(value)

test('R4 evidence collector validates section bodies and hashes the refreshed persisted reply',()=>{
 const project={project:{name:'魂契'},context:{description:'暗黑奇幻动作游戏',visualStyle:'精致 Q 版，三头身',constraints:[]}}
 const contextJson=JSON.stringify(project)
 assert.equal(contextJson.length,106)
 const messages=[{id:'prompt',runId:null,role:'user',content:'sample'}, {id:'reply-1',runId:'run-1',role:'assistant',kind:'reply',content:body}]
 const detail={messages,runs:[{id:'run-1',status:'succeeded',jobState:'completed',deliveries:[]} ]}
 const refreshed={messages:structuredClone(messages),runs:structuredClone(detail.runs)}
 const evidence=collectCoreRunEvidence({runId:'run-1',conversationId:'conversation-1',detail,refreshed,sectionTitles:['问题','机制','案例','验收指标'],environment:{projectContextSha256:hash(contextJson)}})
 assert.equal(evidence.corePassed,true)
 assert.equal(evidence.bodySha256,evidence.refreshedBodySha256)
 assert.deepEqual(Object.values(evidence.sections).map(item=>item.substantive),[true,true,true,true])
 assert.equal(evidence.environment.projectContextSha256,hash(contextJson))
})

test('R4 collector preserves core evidence and private body when optional trace fields are missing',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'forge-ani01e-r4-evidence-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const ledger=join(dir,'evidence.jsonl'),bodyFile=join(dir,'reply.md')
 const invocationRows=[{task_run_id:'run-1',status:'succeeded',started_at:'2026-11-25T10:00:00Z',completed_at:'2026-11-25T10:00:03Z',payload:{name:'director.content',status:'succeeded',usage:{totalTokens:20}}}]
 const stages=[]
 const core=collectCoreRunEvidence({runId:'run-1',conversationId:'conversation-1',detail:{messages:[{id:'reply',runId:'run-1',role:'assistant',kind:'reply',content:body}],runs:[{id:'run-1',status:'succeeded',jobState:'completed',deliveries:[]}]},refreshed:{messages:[{id:'reply',runId:'run-1',role:'assistant',kind:'reply',content:body}],runs:[{id:'run-1',status:'succeeded',jobState:'completed',deliveries:[]}]},sectionTitles:['问题','机制','案例','验收指标']})
 const persisted=await persistRunEvidence({ledgerPath:ledger,bodyPath:bodyFile,evidence:core})
 stages.push('core_saved')
 assert.equal(persisted.corePassed,true)
 assert.equal((await stat(bodyFile)).mode&0o777,0o600)
 assert.equal(await readFile(bodyFile,'utf8'),body)
 let optional
 try{
  const mapped=invocationEvidence(invocationRows,'run-1')
  assert.equal(mapped[0].requestId,null)
  optional={event:'optional_trace_evidence',available:false,reason:'trace_not_requested'}
 }catch(error){optional={event:'optional_trace_evidence',available:false,reason:error.message}}
 await appendEvidenceDurably(ledger,optional)
 stages.push('optional_saved')
 // Simulate a late cleanup only after both durable records exist.
 const saved=(await readFile(ledger,'utf8')).trim().split('\n').map(JSON.parse)
 assert.equal(saved[0].corePassed,true)
 assert.equal(saved[0].bodyFile.sha256,core.bodySha256)
 assert.equal(saved[1].available,false)
 stages.push('cleanup')
 assert.deepEqual(stages,['core_saved','optional_saved','cleanup'])
})

test('invocation mapping uses the persisted payload and tolerates absent request IDs and diagnostics',()=>{
 const mapped=invocationEvidence([{task_run_id:'run-1',status:'succeeded',model:'gpt-6.1-sol',usage:{totalTokens:9},payload:{name:'director.plan',status:'succeeded',model:'gpt-6.1-sol',usage:{totalTokens:9}}}],'run-1')
 assert.equal(mapped[0].name,'director.plan')
 assert.equal(mapped[0].requestId,null)
 assert.equal(mapped[0].diagnostics,null)
 assert.doesNotThrow(()=>inspectMarkdownSections(body,['问题','机制','案例','验收指标']))
})
