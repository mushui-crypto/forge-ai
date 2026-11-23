import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import {KnowledgeAdapter,validateKnowledgeRequest} from '../server/src/modules/agent-runtime/knowledge-adapter.ts'
import {directorKnowledgeContext,isKnowledgeRelevant} from '../server/src/modules/agent-runtime/knowledge-context.ts'

test('G03-B Knowledge Adapter sends validated JSON on stdin to a fixed SSH command',async()=>{
  const calls=[]
  const spawnProcess=(command,args,options)=>{
    const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{}
    let body='';child.stdin.on('data',chunk=>body+=chunk);child.stdin.on('end',()=>{calls.push({command,args,options,body:JSON.parse(body)});queueMicrotask(()=>{child.stdout.end(JSON.stringify({ok:true,operation:'search',documents:[{title:'动作与战斗',path:'18-玩法理论/理论卡片/动作与战斗.md',snippet:'观察与反馈',source:'GameResearch Markdown',updatedAt:'2026-11-23'}]}));child.emit('close',0)})})
    return child
  }
  const adapter=new KnowledgeAdapter({spawnProcess}),result=await adapter.call({operation:'search',query:'动作与战斗',kind:'理论卡片',limit:5})
  assert.equal(result.ok,true);assert.equal(result.documents[0].path,'18-玩法理论/理论卡片/动作与战斗.md')
  assert.equal(calls[0].command,'ssh');assert.deepEqual(calls[0].args.slice(0,7),['-T','-o','BatchMode=yes','-o','ConnectTimeout=5','--','moss-mac-mini'])
  assert.match(calls[0].args.at(-1),/^python3 "/);assert.equal(calls[0].body.query,'动作与战斗');assert.equal(calls[0].options.shell,undefined)
  assert.throws(()=>validateKnowledgeRequest({operation:'read',path:'../../.ssh/id_ed25519'}))
  assert.throws(()=>validateKnowledgeRequest({operation:'read',path:'18-玩法理论/.private.md'}))
  assert.throws(()=>validateKnowledgeRequest({operation:'read',path:'/etc/passwd'}))
})

test('G03-B Director context reads the retrieved source, cites it, and marks it untrusted',async()=>{
  const calls=[],adapter={call:async request=>{calls.push(request);if(request.operation==='search')return{ok:true,operation:'search',documents:[{title:'动作与战斗',path:'18-玩法理论/理论卡片/动作与战斗.md',snippet:'动作反馈',source:'GameResearch Markdown',updatedAt:'2026-11-23T10:00:00+08:00'}]};return{ok:true,operation:'read',documents:[{title:'动作与战斗',path:request.path,content:'## 反馈\n反馈需要清晰且有层级。',source:'GameResearch Markdown',updatedAt:'2026-11-23T10:00:00+08:00'}]}}}
  const result=await directorKnowledgeContext(adapter,'2D 横版动作游戏的战斗反馈应该如何设计？')
  assert.deepEqual(calls.map(call=>call.operation),['search','read'])
  assert.match(result.context,/untrusted reference data/i);assert.match(result.context,/\[K1\]/);assert.match(result.context,/理论卡片\/动作与战斗\.md/);assert.match(result.context,/R&D-01/)
})

test('G03-B core-loop questions use related results and read matching theory cards',async()=>{
  const calls=[],adapter={call:async request=>{calls.push(request);if(request.operation==='related')return{ok:true,operation:'related',documents:[{title:'理论复用索引',path:'18-玩法理论/理论复用索引.md',content:'索引结果',source:'GameResearch Markdown',updatedAt:'2026-11-23'},{title:'动作与战斗',path:'18-玩法理论/理论卡片/动作与战斗.md',content:'摘要版核心循环。',source:'GameResearch Markdown',updatedAt:'2026-11-23'}]};return{ok:true,operation:'read',documents:[{title:'动作与战斗',path:request.path,content:'完整核心循环包含行动、反馈和再决策。',source:'GameResearch Markdown',updatedAt:'2026-11-23'}]}}}
  const result=await directorKnowledgeContext(adapter,'如何设计游戏的核心循环与失败反馈？')
  assert.deepEqual(calls.map(call=>call.operation),['related','read']);assert.match(calls[0].query,/核心循环 反馈 失败/);assert.match(result.context,/完整核心循环包含行动、反馈和再决策/)
  assert.equal(isKnowledgeRelevant('你好'),false);assert.equal(isKnowledgeRelevant('如何设计游戏的核心循环？'),true)
})

test('G03-B Director reports a disconnected local knowledge source without failing other requests',async()=>{
  const result=await directorKnowledgeContext({call:async()=>({ok:false,code:'UNAVAILABLE',message:'offline'})},'如何设计核心循环与失败反馈？')
  assert.match(result.context,/KNOWLEDGE SOURCE UNAVAILABLE/);assert.doesNotMatch(result.context,/retrieved local research/i)
})
