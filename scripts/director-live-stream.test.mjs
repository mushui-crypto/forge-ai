import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { directorReplyPreview } from '../server/src/modules/agent-runtime/director-reply-preview.ts'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { executionFixture, until } from './lib/p09-c02-03-fixture.mjs'

const update = {description:null,visualStyle:null,constraints:null}
const decision = (mode,message,steps=[]) => ({mode,message,steps,contextUpdate:update})
const env = {FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://fixture.invalid',TOKENBOX_LLM_API_KEY:'fixture-key',TOKENBOX_LLM_MODEL_ID:'fixture-model'}
const encoder = new TextEncoder()
const frame = content => 'data: '+JSON.stringify({choices:[{delta:{content,reasoning_content:'private'}}]})+'\r\n\r\n'
const done = 'data: [DONE]\r\n\r\n'

test('public projection extracts partial text, preserving escape and Unicode boundaries',()=>{
  const text='## 战士\n- 盾牌 🛡️\n- "反击"'
  for(const mode of ['reply','clarify']){
    const json=JSON.stringify(decision(mode,text))
    let last=''
    for(let end=0;end<=json.length;end++){
      const preview=directorReplyPreview(json.slice(0,end),true)
      assert.ok(text.startsWith(preview))
      assert.ok(preview.startsWith(last))
      last=preview
    }
    assert.equal(last,text)
  }
  for(const mode of ['execute','context_proposal'])
    assert.equal(directorReplyPreview(JSON.stringify(decision(mode,'不应预览')),true),'')
  assert.equal(directorReplyPreview('{"message":"先发文字","mode":"reply"}',true),'')
  assert.equal(directorReplyPreview('{"message":"结果 **加粗**',false),'结果 **加粗**')
  assert.equal(directorReplyPreview('{"message":"片段\\uD83D',false),'片段')
  assert.equal(directorReplyPreview('{"message":"片段\\uD83D\\uDEE1',false),'片段🛡')
})

test('TokenBox adapter forwards fragmented JSON before DONE with a single request',async()=>{
  let controller, calls=0, last=''
  const stream=new ReadableStream({start(value){controller=value}})
  const provider=new TokenBoxAdapter(env,async(url,options)=>{
    calls++
    assert.equal(url,'https://fixture.invalid/v1/chat/completions')
    const body=JSON.parse(options.body)
    assert.equal(body.stream,true)
    assert.equal(body.response_format.type,'json_schema')
    return new Response(stream,{headers:{'content-type':'text/event-stream'}})
  })
  const result=provider.structuredStreaming({projectId:'p',taskId:'t',prompt:'战士',context:'',schema:{type:'object'},onContent:async json=>{last=directorReplyPreview(json,true)}})
  const bytes=encoder.encode(frame('{"mode":"reply","message":"战士'))
  for(const byte of bytes)controller.enqueue(Uint8Array.of(byte))
  await until(()=>last==='战士','first public delta')
  assert.equal(calls,1)
  controller.enqueue(encoder.encode(frame('设计","steps":[],"contextUpdate":'+JSON.stringify(update)+'}')+done))
  controller.close()
  assert.equal((await result).result.message,'战士设计')
  assert.equal(last,'战士设计')
  assert.equal(calls,1)
})

test('Director streams through the worker, durable conversation API and existing control path', {timeout:120000},async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {owner}=f.actors
  const {pool,root,projectId,call}=f
  const config={environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}
  const identity=new IdentityService(pool,config)
  const canvas=(await call(owner,root+'/canvases','POST',{})).data
  let requests=0
  const turn=async (prompt,output,{expectedPreview='',cancel=false,tools,finalReply,knowledge,linkWorkflow,expectFailure=false}={})=>{
    const key=randomUUID()
    const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt},key)
    assert.equal(submitted.status,202,JSON.stringify(submitted.error))
    const {conversationId,runId}=submitted.data
    const route=root+'/conversations/'+conversationId
    if(linkWorkflow)await pool.query("UPDATE task_runs SET payload=jsonb_set(payload,'{workflowExecutionIds}',to_jsonb(ARRAY[$2::text])) WHERE id=$1",[runId,linkWorkflow])
    const before=requests
    const provider=new TokenBoxAdapter(env,async(_url,{signal,body})=>{
      requests++
      const payload=JSON.parse(body)
      const isReply=payload.response_format.json_schema.schema.required?.length===1
      const data=JSON.stringify(isReply?{message:finalReply}:output)
      const split=data.indexOf(expectedPreview)+expectedPreview.length
      return new Response(new ReadableStream({start(controller){
        controller.enqueue(encoder.encode(frame(data.slice(0,split))))
        if(!expectedPreview||!isReply&&finalReply){controller.enqueue(encoder.encode(frame(data.slice(split))+done));controller.close();return}
        signal?.addEventListener('abort',()=>controller.error(signal.reason),{once:true})
        void (async()=>{
          try{await until(()=>release||signal?.aborted,'test releases provider')
            if(!signal?.aborted){controller.enqueue(encoder.encode(frame(data.slice(split))+done));controller.close()}
          }catch(error){if(!signal?.aborted)controller.error(error)}
        })()
      }}))
    })
    let release=false
    const worker=new ServerAgentRunner(pool,identity,{provider,tools,knowledge,environment:'test'})
    const running=worker.runOnce(projectId)
    try{
      if(expectedPreview){
        const partial=await until(async()=>{
          const response=await call(owner,route)
          assert.equal(response.status,200,JSON.stringify(response.error))
          return response.data.progress.runs[0]?.preview===expectedPreview?response.data:false
        },'durable reply preview')
        assert.equal(partial.messages.length,1)
        assert.ok(partial.progress.runs[0].events.some(item=>item.type==='director_context_read'))
        const replay=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt},key)
        assert.equal(replay.data.runId,runId)
        const reopened=(await call(owner,route)).data
        assert.equal(reopened.progress.runs[0].preview,expectedPreview)
        if(cancel){
          const stopped=await call(owner,root+'/runs/'+runId+'/control','POST',{action:'cancel'})
          assert.equal(stopped.status,202)
        }
      }
    }finally{
      if(!cancel)release=true
      await running
    }
    const result=(await call(owner,route)).data
    assert.equal(requests-before,finalReply?2:1)
    if(cancel){
      assert.equal(result.runs[0].jobState,'outcome_unknown')
      assert.equal(result.progress.runs[0].preview,expectedPreview)
      assert.equal(result.messages.length,1)
    }else if(expectFailure){
      assert.equal(result.runs[0].jobState,'failed')
      assert.equal(result.progress.runs[0].preview,null)
      assert.equal(result.messages.length,1)
    }else{
      assert.equal(result.runs[0].jobState,'completed')
      assert.equal(result.progress.runs[0].preview,null)
      assert.equal(result.messages.length,2)
      assert.equal(result.messages[1].runId,runId)
    }
    assert.equal((await call(owner,'/api/v1/projects/'+randomUUID()+'/conversations/'+conversationId)).status,404)
    return result
  }
  await turn('如何设计游戏的核心循环？',decision('reply','## 设计\n反馈循环'),{expectedPreview:'## 设计'})
  await turn('设计战士角色方案',decision('reply','战士方案\n- 盾牌'),{expectedPreview:'战士方案'})
  await turn('照这个做',decision('clarify','需要哪套参考？'),{expectedPreview:'需要哪套'})
  const proposal=await turn('更新项目描述',{...decision('context_proposal','建议更新'),contextUpdate:{...update,description:'新的游戏描述'}})
  assert.match(proposal.messages[1].content,/新的游戏描述/)
  assert.equal((await call(owner,root+'/conversations/'+proposal.conversation.id+'/context-proposals/'+proposal.runs[0].id,'POST',{action:'confirm'})).data.status,'applied')
  const originalKnowledge=process.env.FORGE_KNOWLEDGE_ENABLED, originalActor=process.env.FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID
  process.env.FORGE_KNOWLEDGE_ENABLED='true'
  process.env.FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID=owner.user.id
  try{
    const result=await turn('设计横版游戏的战斗反馈',decision('reply','检索已结束'),{
      knowledge:{call:async()=>({ok:true,operation:'search',documents:[]})},
    })
    assert.deepEqual(result.progress.runs[0].events.map(event=>event.type).filter(type=>type.includes('knowledge')),
      ['director_knowledge_started','director_knowledge_finished'])
  }finally{
    if(originalKnowledge===undefined)delete process.env.FORGE_KNOWLEDGE_ENABLED
    else process.env.FORGE_KNOWLEDGE_ENABLED=originalKnowledge
    if(originalActor===undefined)delete process.env.FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID
    else process.env.FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID=originalActor
  }
  await turn('停止这条长回复',decision('reply','已收到的内容，其余稍后生成'),{expectedPreview:'已收到的内容',cancel:true})
  const steps=['project_context.get','workflow.query'].map((tool,index)=>({title:tool,tool,input:index?'{"resource":"definitions","id":null}':'{}',dependsOn:index?[0]:[],expectedOutput:'result',completionCriteria:'done'}))
  const workflowDefinition=await f.graph()
  const workflowCanvas=await f.canvas(workflowDefinition)
  const workflow=await call(owner,workflowCanvas.path,'POST',f.body(workflowDefinition,workflowCanvas))
  assert.equal(workflow.status,202,JSON.stringify(workflow.error))
  await f.launch('worker')
  await until(async()=>(await call(owner,root+'/workflows/executions/'+workflow.data.executionId)).data?.execution.status==='succeeded','linked workflow completes')
  const toolResult=await turn('查询项目和 Workflow',decision('execute','执行方案',steps),{
    expectedPreview:'已完成',finalReply:'已完成项目和 Workflow 查询',linkWorkflow:workflow.data.executionId,
  })
  assert.ok(toolResult.progress.runs[0].events.some(item=>item.type==='workflow.query'&&item.status==='succeeded'))
  assert.ok(toolResult.progress.runs[0].events.some(item=>item.type==='workflow.completed'))
  const skill={...steps[1],tool:'asset_skill.execute',input:JSON.stringify({
    skill:'character-layer-separation',source_asset_id:'fixture-asset',canvas_id:canvas.id,intent:'test source boundary',
  })}
  const skillResult=await turn('执行角色分层 Skill',decision('execute','执行 Skill',[steps[0],skill]),{
    tools:{execute:async()=>({}),readAssetSkillSource:async()=>{throw new Error('Fixture source unavailable')}},
    expectFailure:true,
  })
  assert.ok(skillResult.progress.runs[0].events.some(item=>item.type==='asset_skill.execute'&&item.status==='failed'&&item.endedAt))
})
