import { renderDeliverySummary, validateDeliverySummary } from '../server/src/modules/agent-runtime/director-delivery-summary.ts'
import { readTrace } from '../server/src/modules/agent-runtime/trace-read.ts'
import test from 'node:test'
import { channel } from 'node:diagnostics_channel'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { AuthorizationService } from '../server/src/modules/authorization/service.ts'
import { ServerToolRegistry } from '../server/src/modules/agent-runtime/tool-registry.ts'
import { StorageService } from '../server/src/modules/storage/service.ts'
import { applyDirectorChatImageRestriction, decodeDirectorPlanResponse, directorChatImageRestriction, directorDecision, directorSchema } from '../server/src/modules/agent-runtime/director-plan.ts'
import { appendDirectorSuffix, directorReplyPreview } from '../server/src/modules/agent-runtime/director-reply-preview.ts'
import { ModelProviderError, TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'
import { executionFixture, until } from './lib/p09-c02-03-fixture.mjs'

const update = {description:null,visualStyle:null,constraints:null}
const decision = (answerMode,answerText,steps=[]) => ({answerMode,answerText,contextUpdate:update,steps})
const env = {FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://fixture.invalid',TOKENBOX_LLM_API_KEY:'fixture-key',TOKENBOX_LLM_MODEL_ID:'fixture-model'}
const encoder = new TextEncoder()
const deltaFrame = delta => 'data: '+JSON.stringify({choices:[{delta}]})+'\r\n\r\n'
const frame = content => deltaFrame({content})
const done = 'data: [DONE]\r\n\r\n'

test('Director chat only executes an eligible image plan and can reply with the image tool selected',()=>{
  const imagePlan={mode:'execute',message:'正在准备盾牌图',steps:[{tool:'canvas_object.generate_image'}]}
  for(const [prompt,mode,available] of [
    ['先别生成图片，先讨论配色','image',true],
    ["Don't generate an image yet",'image',true],
    ['只做文本','text',true],
    ['生成一张盾牌图片',undefined,false],
  ]){
    const restriction=directorChatImageRestriction(prompt,mode,available)
    const result=applyDirectorChatImageRestriction(imagePlan,restriction)
    assert.equal(result.mode,'clarify')
    assert.deepEqual(result.steps,[])
  }
  const allowed=directorChatImageRestriction('生成一张盾牌图片',undefined,true)
  assert.equal(applyDirectorChatImageRestriction(imagePlan,allowed),imagePlan)
  const reply={mode:'reply',message:'建议先确定轮廓。',steps:[]}
  assert.equal(applyDirectorChatImageRestriction(reply,directorChatImageRestriction('先不生成图片','image',true)),reply)
})
test('Agent reports only enabled and configured models',()=>{
  const adapterEnv={...env,TOKENBOX_IMAGE_API_KEY:'image-key',TOKENBOX_IMAGE_MODEL_ID:'image-model'}
  assert.deepEqual(new TokenBoxAdapter(adapterEnv).availableModels,{text:'fixture-model',image:'image-model'})
  assert.deepEqual(new TokenBoxAdapter({...adapterEnv,FORGE_AI_ENABLED:'false'}).availableModels,{text:null,image:null})
  assert.deepEqual(new TokenBoxAdapter(env).availableModels,{text:'fixture-model',image:null})
})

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
  assert.equal(directorReplyPreview('{"answerText":"先发文字","answerMode":"reply"}',true),'')
  assert.equal(directorReplyPreview('{"mode":"reply","message":"旧协议"}',true),'')
  assert.equal(directorReplyPreview('{"steps":[{"answerMode":"reply","answerText":"伪公开"}]}',true),'')
  assert.equal(directorReplyPreview('{"message":"结果 **加粗**',false),'结果 **加粗**')
  assert.equal(directorReplyPreview('{"message":"片段\\uD83D',false),'片段')
  assert.equal(directorReplyPreview('{"message":"片段\\uD83D\\uDEE1',false),'片段🛡')
})

test('director.plan transport fields retain their public prefix when alphabetized',()=>{
  const keys=['answerMode','answerText','artifact','contextUpdate','intent','steps','suggestedActions']
  assert.deepEqual(Object.keys(directorSchema.properties),keys)
  assert.deepEqual(directorSchema.required,keys)
  assert.deepEqual([...keys].sort(),keys)
  const wire=decision('reply','最终回答')
  const reordered={contextUpdate:wire.contextUpdate,steps:wire.steps,answerMode:wire.answerMode,answerText:wire.answerText}
  assert.equal(directorReplyPreview(JSON.stringify(reordered),true),'')
  assert.deepEqual(directorDecision(decodeDirectorPlanResponse(reordered),'canvas'),{mode:'reply',message:'最终回答',steps:[]})
  assert.throws(()=>decodeDirectorPlanResponse({mode:'reply',message:'旧协议',contextUpdate:update,steps:[]}),/DIRECTOR_RESPONSE_INVALID/)
  assert.throws(()=>decodeDirectorPlanResponse({...wire,mode:'execute'}),/DIRECTOR_RESPONSE_INVALID/)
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
    assert.deepEqual(Object.keys(body.response_format.json_schema.schema.properties),['answerMode','answerText','artifact','contextUpdate','intent','steps','suggestedActions'])
    return new Response(stream,{headers:{'content-type':'text/event-stream'}})
  })
  const result=provider.structuredStreaming({projectId:'p',taskId:'t',prompt:'战士',context:'',schema:directorSchema,onContent:async json=>{last=directorReplyPreview(json,true)}})
  const bytes=encoder.encode(frame('{"answerMode":"reply","answerText":"战士'))
  for(const byte of bytes)controller.enqueue(Uint8Array.of(byte))
  await until(()=>last==='战士','first public delta')
  assert.equal(calls,1)
  controller.enqueue(encoder.encode(frame('设计","contextUpdate":'+JSON.stringify(update)+',"steps":[]}')+done))
  controller.close()
  assert.equal((await result).result.answerText,'战士设计')
  assert.equal(last,'战士设计')
  assert.equal(calls,1)
})

test('a provider-truncated stream cannot report a complete reply even if its JSON is valid',async()=>{
  const wire=JSON.stringify(decision('reply','不完整的交付'))
  const truncated='data: '+JSON.stringify({choices:[{delta:{},finish_reason:'length'}]})+'\r\n\r\n'
  const usage='data: '+JSON.stringify({usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}})+'\r\n\r\n'
  const adapter=new TokenBoxAdapter(env,async()=>new Response(frame(wire)+truncated+usage+done))
  await assert.rejects(adapter.structuredStreaming({projectId:'p',taskId:'t',prompt:'交付正文',context:'',schema:directorSchema}),
    error=>error.kind==='invalid_response'&&error.usage?.totalTokens===30)
})

test('verified image facts never accept negation, invented files or untrusted prose',()=>{
  const verified={image:1,text:0,candidates:0}
  assert.equal(validateDeliverySummary({...verified,next:'review'},verified).next,'review')
  for(const response of [{...verified,image:0,next:'none'},{...verified,image:2,next:'review'},
    {...verified,next:'review',message:'没有图片'}, {...verified,next:'compare'}]){
    assert.throws(()=>validateDeliverySummary(response,verified),/DIRECTOR_DELIVERY_CONFLICT/)
  }
  assert.match(renderDeliverySummary(verified),/已保存1 个图片产物/)
  assert.match(renderDeliverySummary({image:0,text:0,candidates:2}),/候选等待选择/)
})

test('response headers timeout and incomplete stream have distinct diagnostics',async()=>{
  let diagnostic
  const request={projectId:'p',taskId:'t',prompt:'测试',context:'',schema:directorSchema,onDiagnostic:value=>{diagnostic=value}}
  const adapter=new TokenBoxAdapter({...env,TOKENBOX_STRUCTURED_STREAM_TIMEOUT_MS:'25'},async(_url,{signal})=>
    new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})))
  const keepAlive=setTimeout(()=>{},200)
  try{
    await assert.rejects(adapter.structuredStreaming(request),error=>error.kind==='timeout')
    assert.equal(diagnostic.failureReason,'response_headers_timeout')
    assert.equal(diagnostic.headersMs,undefined)
  }finally{clearTimeout(keepAlive)}
  const interrupted=new TokenBoxAdapter(env,async()=>new Response(frame('{"answerMode":"reply"')))
  await assert.rejects(interrupted.structuredStreaming(request),error=>error.kind==='unavailable')
  assert.equal(diagnostic.failureReason,'missing_stream_terminator')
  assert.ok(diagnostic.firstTokenMs>=diagnostic.headersMs)
})

test('Director streams through the worker, durable conversation API and existing control path', {timeout:120000},async t=>{
  const f=await executionFixture({localStorage:true})
  t.after(()=>f.close())
  const {owner}=f.actors
  const {pool,root,projectId,call}=f
  const config={environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}
  const identity=new IdentityService(pool,config)
  const canvas=(await call(owner,root+'/canvases','POST',{})).data
  let requests=0
  const turn=async (prompt,output,{onSummary,receiptSummary,summaryUnavailable=false,expectedPreview='',cancel=false,tools,finalReply,knowledge,linkWorkflow,expectFailure=false,pause=finalReply?'reply':'plan',truncated=false,blockedPreview='',submission}={})=>{
    const key=randomUUID()
    const body={canvasId:canvas.id,prompt,...submission}
    const submitted=await call(owner,root+'/conversations','POST',body,key)
    assert.equal(submitted.status,202,JSON.stringify(submitted.error))
    const {conversationId,runId}=submitted.data
    const route=root+'/conversations/'+conversationId
    if(linkWorkflow)await pool.query("UPDATE task_runs SET payload=jsonb_set(payload,'{workflowExecutionIds}',to_jsonb(ARRAY[$2::text])) WHERE id=$1",[runId,linkWorkflow])
    const before=requests
    let staged=false
    class ProbeAdapter extends TokenBoxAdapter {
      structuredStreaming(input){
        if(input.onContent)assert.equal(input.directorText,true,'public Director replies use progress deadlines')
        return super.structuredStreaming({...input,onContent:async (content,done)=>{
          await input.onContent?.(content,done)
          if(blockedPreview&&content.includes(blockedPreview))staged=true
        }})
      }
    }
    const provider=new ProbeAdapter(env,async(_url,{signal,body})=>{
      requests++
      const payload=JSON.parse(body)
      const required=payload.response_format.json_schema.schema.required
      const receipt=required.includes('candidates')
      const isReply=required.includes('message')||receipt
      if(isReply){
        assert.match(payload.messages[0].content,/Report verified deliveries/)
        assert.doesNotMatch(payload.messages[0].content,/Never claim that tools were executed/)
        onSummary?.(payload.messages[1].content)
      }else assert.match(payload.messages[0].content,/Never claim that tools were executed/)
      if(isReply&&summaryUnavailable)throw new TypeError('fixture summary transport failure')
      const data=isReply?JSON.stringify(receipt?receiptSummary:{message:finalReply}):typeof output==='string'?output:JSON.stringify(output)
      const stagedText=expectedPreview||blockedPreview
      const encodedPreview=JSON.stringify(stagedText).slice(1,-1)
      const split=stagedText?data.indexOf(encodedPreview)+encodedPreview.length:0
      const held=Boolean(stagedText&&(isReply?'reply':'plan')===pause)
      return new Response(new ReadableStream({start(controller){
        controller.enqueue(encoder.encode(frame(data.slice(0,split))))
        if(!held){controller.enqueue(encoder.encode(frame(data.slice(split))+done));controller.close();return}
        signal?.addEventListener('abort',()=>controller.error(signal.reason),{once:true})
        void (async()=>{
          try{await until(()=>release||signal?.aborted,'test releases provider')
            if(!signal?.aborted){if(!truncated)controller.enqueue(encoder.encode(frame(data.slice(split))+done));controller.close()}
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
        const replay=await call(owner,root+'/conversations','POST',body,key)
        assert.equal(replay.data.runId,runId)
        const reopened=(await call(owner,route)).data
        assert.equal(reopened.progress.runs[0].preview,expectedPreview)
        if(cancel){
          const stopped=await call(owner,root+'/runs/'+runId+'/control','POST',{action:'cancel'})
          assert.equal(stopped.status,202)
        }
      }
      if(blockedPreview){
        await until(()=>staged,'upstream non-public prefix processed')
        const partial=(await call(owner,route)).data
        assert.equal(partial.progress.runs[0].preview,null)
        assert.equal(partial.messages.length,1)
      }
    }finally{
      if(!cancel)release=true
      await running
    }
    const result=(await call(owner,route)).data
    const lease=(await pool.query('SELECT lease_owner,lease_expires_at FROM server_agent_jobs WHERE task_run_id=$1',[runId])).rows[0]
    assert.deepEqual(lease,{lease_owner:null,lease_expires_at:null})
    assert.equal(requests-before,finalReply||receiptSummary||summaryUnavailable?2:1)
    if(cancel||truncated){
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
  const original=await turn('如何设计游戏的核心循环？',decision('reply','## 设计\n反馈循环'),{expectedPreview:'## 设计'})
  const separate=await turn('设计战士角色方案',decision('reply','战士方案\n- 盾牌'),{expectedPreview:'战士方案'})
  assert.equal(original.conversation.canvasId,separate.conversation.canvasId)
  assert.notEqual(original.conversation.id,separate.conversation.id)
  assert.equal(separate.messages[0].content,'设计战士角色方案')
  const longText='## 长回复\n\n'+'以防御节奏为核心。'.repeat(1500)+'结尾：验收完成。'
  const long=await turn('请把战斗节奏详细讲一遍',{...decision('reply',longText),intent:'discussion'},{expectedPreview:longText.slice(0,12000)})
  assert.equal(long.messages[1].content,longText)
  assert.deepEqual(long.runs[0].deliveries,[])
  assert.equal(long.messages[1].artifact,null)
  const metadata={type:'design',title:'废土游戏设计文档',summary:'探索与撤离'}
  const artifact=await turn('请交付一份独立的废土游戏设计文档',{...decision('reply',longText),artifact:metadata,intent:'design'})
  const persisted=(await call(owner,root+'/conversations/'+artifact.conversation.id)).data
  assert.deepEqual(persisted.messages[1].artifact,metadata)
  assert.equal(persisted.messages[1].content,longText)
  assert.deepEqual(persisted.runs[0].deliveries,[])
  const edge='甲'.repeat(47999)+'尾'
  const atLimit=await turn('在聊天里完整返回设计方案',{...decision('reply',edge),intent:'design'})
  assert.equal(atLimit.messages[1].content,edge)
  await turn('返回超过持久化上限的回复',{...decision('reply',edge+'余'),intent:'design'},{expectFailure:true})
  const nodeId=randomUUID()
  const reference={kind:'agent-message',conversationId:artifact.conversation.id,messageId:artifact.messages[1].id}
  const canvasPath=root+'/canvases/'+canvas.id
  const canvasBefore=(await call(owner,canvasPath)).data
  const node={id:nodeId,projectId,documentId:canvas.id,kind:'text',position:{x:20,y:20},size:{width:320,height:150},
    content:{name:metadata.title,artifactReference:reference},references:[],source:{kind:'manual'},revision:1}
  const link=await call(owner,canvasPath,'PATCH',{expectedRevision:canvasBefore.document.revision,upsert:[node],deleteIds:[]})
  assert.equal(link.status,200,JSON.stringify(link.error))
  assert.deepEqual(link.data.objects.find(object=>object.id===nodeId).content,node.content)
  const otherCanvas={...canvas,id:randomUUID(),objectIds:[]}
  await pool.query('INSERT INTO canvas_documents(id,project_id,revision,created_at,updated_at,payload) VALUES($1,$2,$3,now(),now(),$4)',[otherCanvas.id,projectId,otherCanvas.revision,otherCanvas])
  const cross=await call(owner,root+'/canvases/'+otherCanvas.id,'PATCH',{expectedRevision:otherCanvas.revision,upsert:[{...node,id:randomUUID(),documentId:otherCanvas.id}],deleteIds:[]})
  assert.equal(cross.status,404)
  const viewerWrite=await call(f.actors.viewer,canvasPath,'PATCH',{expectedRevision:link.data.document.revision,upsert:[{...node,id:randomUUID()}],deleteIds:[]})
  assert.ok([403,404].includes(viewerWrite.status))
  const outsider=await call(null,'/api/v1/auth/register','POST',{email:`artifact-${randomUUID()}@example.test`,password:randomUUID(),displayName:'Artifact outsider'})
  const outsiderActor={...outsider.data,cookie:outsider.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')}
  const denied=await call(outsiderActor,root+'/conversations/'+artifact.conversation.id)
  assert.ok([403,404].includes(denied.status))
  assert.ok(!JSON.stringify(denied).includes('结尾：验收完成。'))

  const persistedText='## 废土探索方案\n\n风险取舍是沙尘暴中的燃料管理。'+'说明探索路线。'.repeat(65)+'尾部验收：完成返航。'
  const canvasSteps=[
    {title:'读取项目',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'上下文',completionCriteria:'读取成功'},
    {title:'保存方案',tool:'canvas_object.create_text',input:JSON.stringify({documentId:canvas.id,text:persistedText,x:20,y:20,width:360,height:200}),dependsOn:[0],expectedOutput:'文本对象',completionCriteria:'保存成功'},
  ]
  const saved=await turn('把废土探索方案写到画布',{...decision('execute','保存探索方案',canvasSteps),intent:'canvas_text'},{
    receiptSummary:{image:0,text:1,candidates:0,next:'review'},
    onSummary:input=>assert.ok(input.includes(JSON.stringify(persistedText).slice(1,-1))),
  })
  const delivery=saved.runs[0].deliveries[0]
  assert.equal(delivery.kind,'text')
  const restoredDelivery=(await call(owner,root+'/conversations/'+saved.conversation.id)).data.runs[0].deliveries[0]
  assert.deepEqual(restoredDelivery,delivery)
  const persistedObject=(await call(owner,root+'/canvases/'+canvas.id)).data.objects.find(object=>object.id===delivery.id)
  assert.equal(persistedObject.content.text,persistedText)
  const trace=await readTrace(pool,projectId,'runs',saved.runs[0].id,false)
  assert.ok(trace.diagnostics.some(row=>row.evidence.intent==='canvas_text'&&row.evidence.selectedCapabilities.includes('canvas_object.create_text')))
  assert.ok(trace.diagnostics.some(row=>row.evidence.deliveryCount===1))
  for(const options of [
    {receiptSummary:{image:0,text:0,candidates:0,next:'none'}},
    {receiptSummary:{image:5,text:1,candidates:0,next:'review'}},
    {summaryUnavailable:true},
  ]){
    const result=await turn('把方案写到画布',{...decision('execute','保存方案',canvasSteps),intent:'canvas_text'},options)
    assert.equal(result.runs[0].jobState,'completed')
    assert.equal(result.runs[0].deliveries.length,1)
    assert.equal(result.messages[1].content,'已保存1 个文本产物。')
    const evidence=await readTrace(pool,projectId,'runs',result.runs[0].id,false)
    assert.ok(evidence.diagnostics.some(row=>row.evidence.errorCode===(options.summaryUnavailable?'unavailable':'DIRECTOR_DELIVERY_CONFLICT')))
  }
  const followPath=root+'/conversations/'+saved.conversation.id+'/messages'
  const quote={prompt:'这个方案为什么优先燃料？',quotedReplyId:saved.messages[1].id,contextObjectId:delivery.id}
  assert.equal((await call(owner,followPath,'POST',{...quote,quotedReplyId:separate.messages[1].id})).status,422)
  assert.equal((await call(owner,followPath,'POST',quote)).status,202)
  const followProvider=new TokenBoxAdapter(env,async(_url,{body})=>{
    const input=JSON.parse(body).messages[1].content
    assert.ok(input.includes(JSON.stringify(persistedText).slice(1,-1)))
    assert.match(input,/已保存1 个文本产物/)
    return new Response(frame(JSON.stringify({...decision('reply','燃料约束能制造取舍。'),intent:'discussion'}))+done)
  })
  await new ServerAgentRunner(pool,identity,{provider:followProvider,environment:'test'}).runOnce(projectId)
  const followed=(await call(owner,root+'/conversations/'+saved.conversation.id)).data
  assert.equal(followed.messages.at(-1).content,'燃料约束能制造取舍。')
  assert.deepEqual(followed.runs.at(-1).deliveries,[])
  const canvasBeforeHide=(await call(owner,canvasPath)).data
  const deliveredTextLayer=canvasBeforeHide.objects.find(object=>object.id===delivery.id)
  assert.ok(deliveredTextLayer)
  const hiddenPatch=await call(owner,canvasPath,'PATCH',{expectedRevision:canvasBeforeHide.document.revision,
    upsert:[{...deliveredTextLayer,content:{...deliveredTextLayer.content,hidden:true}}],deleteIds:[]})
  assert.equal(hiddenPatch.status,200,JSON.stringify(hiddenPatch.error))
  const hiddenFollow=await call(owner,followPath,'POST',{prompt:'提取交付文本中的任务清单。',quotedReplyId:saved.messages[1].id,contextObjectId:delivery.id})
  assert.equal(hiddenFollow.status,202,JSON.stringify(hiddenFollow.error))
  const hiddenFollowProvider=new TokenBoxAdapter(env,async(_url,{body})=>{
    const input=JSON.parse(body).messages[1].content
    const contextMatch=input.match(/Canvas context \([^)]*\): (\[[^\n]*\])/)
    assert.ok(contextMatch,'Canvas context line present')
    assert.equal(JSON.parse(contextMatch[1]).some(item=>item.id===delivery.id),false,'hidden text layer stays out of ambient canvasContext')
    const quotedMatch=input.match(/Quoted reply \([^)]*\): (\{[^\n]*\})/)
    assert.ok(quotedMatch,'Quoted reply line present')
    const quotedPayload=JSON.parse(quotedMatch[1])
    assert.equal(quotedPayload.texts.length,1)
    assert.equal(quotedPayload.texts[0].id,delivery.id)
    assert.equal(quotedPayload.texts[0].text,persistedText)
    assert.ok(quotedPayload.texts[0].text.endsWith('尾部验收：完成返航。'))
    return new Response(frame(JSON.stringify({...decision('reply','已从隐藏文本提取任务清单。'),intent:'discussion'}))+done)
  })
  await new ServerAgentRunner(pool,identity,{provider:hiddenFollowProvider,environment:'test'}).runOnce(projectId)
  const afterHiddenFollow=(await call(owner,root+'/conversations/'+saved.conversation.id)).data
  assert.equal(afterHiddenFollow.runs.at(-1).jobState,'completed')
  assert.equal(afterHiddenFollow.messages.at(-1).content,'已从隐藏文本提取任务清单。')
  const originalPath=root+'/conversations/'+original.conversation.id
  assert.equal((await call(f.actors.viewer,originalPath,'PATCH',{title:'不可见的修改'})).status,404)
  assert.equal((await call(owner,originalPath,'PATCH',{title:'核心循环讨论'})).status,200)
  assert.equal((await call(owner,originalPath)).data.conversation.title,'核心循环讨论')
  assert.equal((await call(owner,originalPath,'DELETE')).status,200)
  assert.equal((await call(owner,originalPath)).status,404)
  assert.ok(!(await call(owner,root+'/conversations')).data.conversations.some(row=>row.id===original.conversation.id))
  assert.equal((await pool.query('SELECT 1 FROM agent_conversation_runs WHERE task_run_id=$1',[original.runs[0].id])).rowCount,1)
  assert.equal((await call(owner,root+'/conversations/'+separate.conversation.id)).status,200)
  await turn('照这个做',decision('clarify','需要哪套参考？'),{expectedPreview:'需要哪套'})
  const proposal=await turn('更新项目描述',{...decision('context_proposal','建议更新'),contextUpdate:{...update,description:'新的游戏描述'}},{blockedPreview:'建议更新'})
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
  const interrupted=await turn('停止这条长回复',decision('reply','已收到的内容，其余稍后生成'),{expectedPreview:'已收到的内容',cancel:true})
  const originalRun=interrupted.runs[0]
  assert.ok(originalRun.recovery.actions.includes('rerun'))
  const route=root+'/conversations/'+interrupted.conversation.id
  const key=randomUUID()
  const rerun=await call(owner,route+'/rerun/'+originalRun.id,'POST',{},key)
  assert.equal(rerun.status,202,JSON.stringify(rerun.error))
  assert.notEqual(rerun.data.runId,originalRun.id)
  assert.equal((await call(owner,route+'/rerun/'+originalRun.id,'POST',{},key)).data.runId,rerun.data.runId)
  const restored=(await call(owner,route)).data
  assert.equal(restored.messages.length,1)
  assert.equal(restored.runs.length,2)
  assert.equal(restored.runs[0].jobState,'outcome_unknown')
  assert.equal(restored.runs[1].messageId,originalRun.messageId)
  for(const run of restored.runs){
    const trace=await readTrace(pool,projectId,'runs',run.id,false)
    assert.equal(trace.execution.runId,run.id)
  }
  let attempts=0
  const interruptedAgain=new ServerAgentRunner(pool,identity,{provider:{structuredStreaming:async()=>{
    attempts++
    throw new ModelProviderError('timeout',true)
  }},environment:'test'})
  assert.equal(await interruptedAgain.runOnce(projectId),true)
  assert.equal(attempts,1)
  const secondKey=randomUUID()
  const next=await call(owner,route+'/rerun/'+rerun.data.runId,'POST',{},secondKey)
  assert.equal(next.status,202,JSON.stringify(next.error))
  assert.equal((await call(owner,route+'/rerun/'+rerun.data.runId,'POST',{},secondKey)).data.runId,next.data.runId)
  const thirdSnapshot=(await call(owner,route)).data
  assert.equal(thirdSnapshot.messages.length,1)
  assert.deepEqual(thirdSnapshot.runs.map(run=>run.id),[originalRun.id,rerun.data.runId,next.data.runId])
  assert.ok(thirdSnapshot.runs.every(run=>run.messageId===originalRun.messageId))
  await call(owner,root+'/runs/'+next.data.runId+'/control','POST',{action:'cancel'})
  await turn('模拟流中断',decision('reply','已收到的内容，其余稍后生成'),{expectedPreview:'已收到的内容',truncated:true})
  const invalidWire={...decision('reply','无效响应片段'),message:'混有旧协议字段'}
  await turn('拒绝最终验证失败的预览',invalidWire,{expectedPreview:'无效响应片段',expectFailure:true})
  await turn('拒绝以 DONE 结束的无效 JSON','{"answerMode":"reply","answerText":"无效 JSON 片段',{expectedPreview:'无效 JSON 片段',expectFailure:true})
  const legacyResult={mode:'reply',message:'旧协议仅用于进程内夹具',contextUpdate:update,steps:[]}
  await turn('拒绝 SSE 返回的旧协议',legacyResult,{expectFailure:true})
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
  const faultyGraph=await f.graph(['A','B'],[['A','B','data']],{B:{fail:true}})
  const faultyCanvas=await f.canvas(faultyGraph)
  const faulty=await call(owner,faultyCanvas.path,'POST',f.body(faultyGraph,faultyCanvas))
  assert.equal(faulty.status,202,JSON.stringify(faulty.error))
  await until(async()=>(await call(owner,root+'/workflows/executions/'+faulty.data.executionId)).data?.execution.status==='failed','linked workflow fails')
  const linkedFailure=await turn('检查工作流结果',decision('reply','已检查工作流'),{linkWorkflow:faulty.data.executionId})
  assert.equal(linkedFailure.runs[0].workflowFailure,'partial')
  const workflowTrace=await readTrace(pool,projectId,'runs',linkedFailure.runs[0].id,false)
  assert.ok(workflowTrace.workflowNodes.some(node=>node.nodeId==='A'&&node.status==='succeeded'&&node.outputCount>0))
  assert.ok(workflowTrace.workflowNodes.some(node=>node.nodeId==='B'&&node.status==='failed'&&node.reason))
  // A malformed upstream stream can contradict its initial public discriminator.
  // Its preview must disappear in the Invocation transaction before any tool starts.
  const contradicted='{"answerMode":"reply","answerText":"临时回答","contextUpdate":'+JSON.stringify(update)
    +',"steps":'+JSON.stringify(steps)+',"answerMode":"execute"}'
  await turn('从选定来源生成画布文本',decision('reply','错误回答不应预览'),{
    blockedPreview:'错误回答不应预览',expectFailure:true,
    submission:{canvasId:workflowCanvas.document.id,generationType:'text',output:{sourceId:workflowCanvas.objects[0].id,x:10,y:10}},
  })
  let observedTools=0
  await turn('清理与最终分支不一致的预览',contradicted,{
    expectedPreview:'临时回答',finalReply:'工具已完成',pause:'plan',
    tools:{execute:async ({scope})=>{
      assert.equal((await pool.query('SELECT content FROM agent_director_reply_previews WHERE task_run_id=$1',[scope.taskRunId])).rowCount,0)
      observedTools++
      return {}
    }},
  })
  assert.equal(observedTools,2)
  const skill={...steps[1],tool:'asset_skill.execute',input:JSON.stringify({
    skill:'character-layer-separation',source_asset_id:'fixture-asset',canvas_id:canvas.id,intent:'test source boundary',
  })}
  const skillResult=await turn('执行角色分层 Skill',decision('execute','执行 Skill',[steps[0],skill]),{
    tools:{execute:async()=>({}),readAssetSkillSource:async()=>{throw new Error('Fixture source unavailable')}},
    expectFailure:true,
  })
  assert.ok(skillResult.progress.runs[0].events.some(item=>item.type==='asset_skill.execute'&&item.status==='failed'&&item.endedAt))
  assert.deepEqual(skillResult.runs[0].recovery.actions,[])
  assert.equal(skillResult.runs[0].steps[0].status,'succeeded')
  const skillTrace=await readTrace(pool,projectId,'runs',skillResult.runs[0].id,false)
  assert.ok(skillTrace.diagnostics.some(node=>node.evidence.phase==='skill_execute'&&node.evidence.completedSteps===1))

})

const finishFrame = finish_reason => 'data: '+JSON.stringify({choices:[{delta:{},finish_reason}]})+'\n\n'
const plainRequest = {projectId:'p',taskId:'t',prompt:'回复',context:'',schema:{},plainText:true,maxResponseChars:48000}

test('Markdown stream survives more than 120 simulated seconds of effective content',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:0})
  t.mock.method(AbortSignal,'timeout',ms=>{
    const timer=new AbortController()
    setTimeout(()=>timer.abort(new DOMException('Deadline reached','TimeoutError')),ms)
    return timer.signal
  })
  let source,body,diagnostic
  const seen=[]
  const stream=new ReadableStream({start(controller){source=controller}})
  const provider=new TokenBoxAdapter(env,async(_url,options)=>{
    body=JSON.parse(options.body)
    options.signal.addEventListener('abort',()=>source.error(options.signal.reason),{once:true})
    return new Response(stream)
  })
  const result=provider.structuredStreaming({...plainRequest,onContent:async text=>seen.push(text),onDiagnostic:value=>{diagnostic=value}})
  const flush=()=>new Promise(resolve=>setImmediate(resolve))
  await flush()
  assert.equal(body.response_format,undefined)
  assert.equal(body.tools,undefined)
  for(let i=0;i<16;i++){
    t.mock.timers.tick(40_000)
    source.enqueue(encoder.encode(frame('## 正文\n')))
    await flush()
    assert.equal(seen.at(-1),'## 正文\n'.repeat(i+1))
  }
  source.enqueue(encoder.encode(finishFrame('stop')+done))
  source.close()
  assert.equal((await result).result.message,'## 正文\n'.repeat(16))
  assert.equal(diagnostic.elapsedMs,640_000)
  assert.equal(diagnostic.contentDeltas,16)
})

test('plain SSE distinguishes header timeout, first content and effective-content idle',async()=>{
  let diagnostic
  const keepAlive=setTimeout(()=>{},1000)
  const request={...plainRequest,onDiagnostic:value=>{diagnostic=value}}
  try{
    const headers=new TokenBoxAdapter({...env,TOKENBOX_DIRECTOR_CONTENT_HEADERS_MS:'20'},async(_url,{signal})=>
      new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})))
    await assert.rejects(headers.structuredStreaming(request),error=>error.kind==='timeout')
    assert.equal(diagnostic.timeoutBudget,'headers')
    for(const effective of [false,true]){
      let captured=''
      const adapter=new TokenBoxAdapter({...env,TOKENBOX_DIRECTOR_CONTENT_FIRST_MS:'30',TOKENBOX_DIRECTOR_CONTENT_IDLE_MS:'30'},
        async(_url,{signal})=>new Response(new ReadableStream({start(controller){
          if(effective)controller.enqueue(encoder.encode(frame('已接收一段')))
          const heartbeat=setInterval(()=>controller.enqueue(encoder.encode(': keepalive\n\n'+frame(''))),5)
          signal.addEventListener('abort',()=>{clearInterval(heartbeat);controller.error(signal.reason)},{once:true})
        }})))
      await assert.rejects(adapter.structuredStreaming({...request,onContent:async text=>{captured=text}}),error=>error.kind==='timeout')
      assert.equal(diagnostic.failureReason,effective?'stream_idle_timeout':'first_content_timeout')
      assert.equal(captured,effective?'已接收一段':'')
    }
  }finally{clearTimeout(keepAlive)}
})

test('plain SSE keeps a bounded checkpoint and rejects length cutoff and unexpected tool fragments',async()=>{
  const limitText='字'.repeat(48000)
  for(const [stream,reason,expected] of [
    [frame(limitText)+finishFrame('stop')+done,null,limitText],
    [frame(limitText+'多')+done,'final_body_limit',limitText],
    [frame('已有')+finishFrame('length')+done,'output_length_cutoff','已有'],
    [frame('待过滤')+finishFrame('content_filter'),'content_filtered',''],
    [frame('已有')+'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"unknown","arguments":"{}"}}]}}]}\n\n'+done,'unexpected_tool_call','已有'],
    ['data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{"}}]}}]}\n\n','unexpected_tool_call',''],
  ]){
    let diagnostic,captured=''
    const provider=new TokenBoxAdapter(env,async()=>new Response(stream,{headers:{'x-request-id':'fixture-request'}}))
    const result=provider.structuredStreaming({...plainRequest,onContent:async text=>{captured=text},onDiagnostic:value=>{diagnostic=value}})
    if(reason)await assert.rejects(result,error=>error.kind==='invalid_response'&&error.requestId==='fixture-request')
    else assert.equal((await result).result.message,expected)
    assert.equal(diagnostic.failureReason,reason??undefined)
    assert.equal(captured,expected)
  }
})

test('split Director persists independent Markdown, checkpoints interruptions and never executes tool fragments',{timeout:120000},async t=>{
  const f=await executionFixture({localStorage:true})
  t.after(()=>f.close())
  const {owner}=f.actors
  const {pool,root,projectId,call}=f
  const identity=new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800})
  const canvas=(await call(owner,root+'/canvases','POST',{})).data
  const flag=process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
  process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='true'
  t.after(()=>{if(flag===undefined)delete process.env.FORGE_DIRECTOR_SEPARATE_CONTENT;else process.env.FORGE_DIRECTOR_SEPARATE_CONTENT=flag})
  const long='## 机制设计\n\n'+('盾牌是主要防御动作。'.repeat(1600))
  const metadata={type:'design',title:'战斗设计文档',summary:'盾牌机制'}
  const imageSteps=[
    {title:'读取项目',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'上下文',completionCriteria:'已读取'},
    {title:'生成盾牌图',tool:'canvas_object.generate_image',input:JSON.stringify({documentId:canvas.id,name:'盾牌图',prompt:'银边盾牌',aspectRatio:'16:9'}),dependsOn:[0],expectedOutput:'图片',completionCriteria:'已保存'},
  ]
  const sharp=(await import('sharp')).default
  const png=await sharp({create:{width:32,height:32,channels:3,background:'#555'}}).png().toBuffer()
  const objects=new Map()
  const storage=new StorageService({
    readObject:async key=>objects.get(key),
    putObject:async(key,bytes)=>{objects.set(key,Buffer.from(bytes))},
    inspect:async key=>{
      const bytes=objects.get(key)
      return {header:bytes,sizeBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
    },
  },pool)
  const tools=new ServerToolRegistry(new AuthorizationService(),storage)
  class LegacyCandidateTools extends ServerToolRegistry{
    async execute(input){
      const output=await super.execute(input)
      if(output.kind==='canvas_image_candidates')delete output.documentId
      return output
    }
  }
  for(const mode of ['reply','artifact','cutoff','cancel','deferral','invalid','image','mixed','accepted-batch','legacy-batch']){
    const batch=mode==='accepted-batch'?4:mode==='legacy-batch'?2:0
    const draws=mode==='image'||mode==='mixed'||batch>0
    const content=mode==='artifact'?long.padEnd(48000,'盾'):long
    const key=randomUUID()
    const body={canvasId:canvas.id,...(batch?{generationType:'image',imageCount:batch}:mode==='image'?{generationType:'image'}:{}),prompt:mode==='deferral'?'先不生成图片，只聊盾牌配色':mode==='mixed'?'先设计盾牌，再生成概念图':draws?'生成一张盾牌图片':'请分析盾反机制'}
    const submitted=await call(owner,root+'/conversations','POST',body,key)
    assert.equal(submitted.status,202)
    const {conversationId,runId}=submitted.data
    const route=root+'/conversations/'+conversationId
    let requests=0
    let imageCalls=0
    const provider=new TokenBoxAdapter({...env,TOKENBOX_IMAGE_API_KEY:'fixture-image',TOKENBOX_IMAGE_MODEL_ID:'fixture-image'},async(url,{body,signal})=>{
      requests++
      if(url.endsWith('/images/generations')){
        assert.ok(draws)
        imageCalls++
        assert.match(JSON.parse(body).prompt,/银边盾牌/)
        assert.equal(JSON.parse(body).n,1)
        return Response.json({data:[{b64_json:png.toString('base64')}]})
      }
      assert.match(url,/\/chat\/completions$/)
      const request=JSON.parse(body)
      if(requests===1){
        const fields=request.response_format.json_schema.schema.properties
        assert.equal(fields.answerText,undefined)
        assert.equal(fields.brief.maxLength,1000)
        const control={
          answerMode:draws||mode==='invalid'||mode==='deferral'?'execute':'reply',
          brief:'说明盾牌机制',contextUpdate:update,
          steps:mode==='invalid'?[{tool:'invalid'}]:draws||mode==='deferral'?imageSteps:[],
          intent:mode==='mixed'?'mixed':draws||mode==='deferral'?'image_generation':
            mode==='artifact'||mode==='cutoff'?'design':'discussion',
          artifact:mode==='artifact'||mode==='cutoff'?metadata:null,
        }
        return new Response(frame(JSON.stringify(control))+done)
      }
      if(request.response_format?.json_schema.schema.required.includes('candidates')){
        assert.ok(draws)
        if(batch){
          const pending=(await call(owner,root+'/canvases/'+canvas.id+'/generations')).data.runs.find(r=>r.runId===runId)
          assert.equal(pending.candidates.length,batch)
          const accepted=await call(owner,root+'/canvases/'+canvas.id+'/generations/'+runId,'POST',{ids:[pending.candidates.at(-1).id]})
          assert.equal(accepted.status,200,JSON.stringify(accepted.error))
          return new Response(frame(JSON.stringify({image:0,text:0,candidates:batch,next:'compare'}))+done)
        }
        return new Response(frame(JSON.stringify({image:0,text:0,candidates:0,next:'none'}))+done)
      }
      assert.equal(request.response_format,undefined)
      assert.equal(request.tools,undefined)
      assert.match(request.messages[1].content,/说明盾牌机制/)
      if(mode==='mixed')assert.match(request.messages[1].content,/银边盾牌/)
      if(mode==='cancel')return new Response(new ReadableStream({start(controller){
        controller.enqueue(encoder.encode(frame(long)))
        signal.addEventListener('abort',()=>controller.error(signal.reason),{once:true})
      }}))
      return new Response(frame(content)+finishFrame(mode==='cutoff'?'length':'stop')+done)
    })
    const worker=new ServerAgentRunner(pool,identity,{provider,tools:mode==='legacy-batch'?new LegacyCandidateTools(new AuthorizationService(),storage):tools,environment:'test'})
    const running=worker.runOnce(projectId)
    if(mode==='cancel'){
      await until(async()=>{const data=(await call(owner,route)).data
        return data.progress.runs[0].preview?.length===12000},'persisted active bounded preview')
      assert.equal((await call(owner,root+'/runs/'+runId+'/control','POST',{action:'cancel'})).status,202)
    }
    await running
    const snapshot=(await call(owner,route)).data
    assert.equal(snapshot.runs[0].deliveries.length,draws?1:0)
    assert.equal(imageCalls,batch||(draws?1:0))
    if(draws){
      assert.equal(snapshot.runs[0].jobState,'completed')
      const delivery=snapshot.runs[0].deliveries[0]
      assert.equal(delivery.kind,'image')
      assert.deepEqual([delivery.width,delivery.height,delivery.canvasObjectId],[320,180,delivery.id])
      const material=(await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,delivery.materialId])).rows[0]
      const metadata=await sharp(objects.get(material.storage_key)).metadata()
      assert.equal(metadata.width/metadata.height,16/9)
      assert.equal(snapshot.messages[1].suggestedActions.length,2)
      assert.match(snapshot.messages[1].content,/已保存1 个图片产物/)
      assert.equal(snapshot.messages[1].content.includes(long),mode==='mixed')
      assert.equal(requests,batch?batch+2:mode==='mixed'?4:3)
      if(batch){
        assert.doesNotMatch(snapshot.messages[1].content,/候选/)
        assert.ok(snapshot.messages[1].suggestedActions.every(action=>!action.label.includes('候选')))
        // Earlier candidate receipts depended on the run or tool input for the document ID.
        const receipt=(await pool.query("SELECT payload->'output' AS output FROM agent_invocations WHERE task_run_id=$1 AND payload#>>'{output,kind}'='canvas_image_candidates'",[runId])).rows[0].output
        assert.equal(receipt.documentId,mode==='legacy-batch'?undefined:canvas.id)
        assert.equal(delivery.materialId,receipt.candidates.at(-1).materialId)
        const acceptReceipt=(await pool.query("SELECT result_snapshot FROM command_receipts WHERE project_id=$1 AND service='CanvasGeneration' AND operation_name='accept' AND idempotency_key=$2",[projectId,runId])).rows[0]
        assert.deepEqual(acceptReceipt.result_snapshot.ids,[delivery.id])
        const restored=(await call(owner,route)).data.runs[0].deliveries
        assert.deepEqual(restored,[delivery])
        if(mode==='accepted-batch'){
          const beforeReplace=(await call(owner,root+'/canvases/'+canvas.id)).data
          const acceptedObject=beforeReplace.objects.find(row=>row.id===delivery.id)
          const replacement=beforeReplace.objects.find(row=>row.kind==='image'&&row.id!==delivery.id&&row.content?.material?.id!==delivery.materialId).content.material
          const replaced=await call(owner,root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:beforeReplace.document.revision,
            upsert:[{...acceptedObject,content:{...acceptedObject.content,material:replacement}}],deleteIds:[]})
          assert.equal(replaced.status,200,JSON.stringify(replaced.error))
          const afterReplace=(await call(owner,route)).data.runs[0].deliveries
          assert.deepEqual(afterReplace,[{...delivery,canvasObjectId:null}])
        }
        if(mode==='legacy-batch'){
          await pool.query("UPDATE command_receipts SET result_snapshot=result_snapshot - 'ids' WHERE project_id=$1 AND service='CanvasGeneration' AND operation_name='accept' AND idempotency_key=$2",[projectId,runId])
        }
        const beforeDelete=(await call(owner,root+'/canvases/'+canvas.id)).data
        const deleted=await call(owner,root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:beforeDelete.document.revision,upsert:[],deleteIds:[delivery.id]})
        assert.equal(deleted.status,200,JSON.stringify(deleted.error))
        const afterDelete=(await call(owner,route)).data.runs[0].deliveries
        assert.deepEqual(afterDelete,[{...delivery,canvasObjectId:null}])
        const quoted=await call(owner,route+'/messages','POST',{prompt:'讨论已选图',quotedReplyId:snapshot.messages[1].id})
        assert.equal(quoted.status,202)
        const pinned=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[quoted.data.runId])).rows[0].payload.director
        assert.equal(pinned.referenceMaterialId,delivery.materialId)
        assert.equal(pinned.contextObjectId,undefined)
        await call(owner,root+'/runs/'+quoted.data.runId+'/control','POST',{action:'cancel'})
      }
    }else if(mode==='deferral'){
      assert.equal(snapshot.runs[0].jobState,'completed')
      assert.match(snapshot.messages[1].content,/这轮先不生成图片/)
      assert.equal(requests,1)
    }else if(mode==='invalid'){
      assert.equal(snapshot.runs[0].jobState,'failed')
      assert.equal(requests,1)
    }else if(mode==='cancel'||mode==='cutoff'){
      assert.equal(snapshot.runs[0].jobState,mode==='cancel'?'cancelled':'failed')
      assert.equal(snapshot.messages.length,1)
      assert.equal(snapshot.progress.runs[0].partial,long)
      assert.equal(snapshot.progress.runs[0].preview.length,12000)
      assert.equal(requests,2)
    }else{
      assert.equal(snapshot.runs[0].jobState,'completed')
      assert.equal(snapshot.messages[1].content,content)
      assert.deepEqual(snapshot.messages[1].artifact,mode==='artifact'?metadata:null)
      assert.equal(snapshot.progress.runs[0].preview,null)
      assert.equal(requests,2)
    }
    assert.equal((await call(owner,root+'/conversations','POST',body,key)).data.runId,runId)
    assert.equal(await worker.runOnce(projectId),false)
    if(mode==='mixed'){
      const image=snapshot.runs[0].deliveries[0]
      for(const reference of [{referenceObjectId:image.id},{referenceMaterialId:image.materialId},{quotedReplyId:snapshot.messages[1].id}]){
        const response=await call(owner,route+'/messages','POST',{prompt:'讨论这幅图',...reference})
        assert.equal(response.status,202,JSON.stringify(response.error))
        const detail=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[response.data.runId])).rows[0].payload.director
        assert.equal(detail.referenceMaterialId,image.materialId)
        if(!reference.referenceMaterialId)assert.equal(detail.contextObjectId,image.id)
        const readProvider=new TokenBoxAdapter(env,async(_url,init)=>{
          const request=JSON.parse(init.body)
          if(request.response_format){
            if(reference.quotedReplyId)assert.match(request.messages[1].content,/"images":\[\{"name":"盾牌图"/)
            return new Response(frame(JSON.stringify({answerMode:'reply',brief:'讨论画面',intent:'discussion',artifact:null,steps:[],contextUpdate:update,
              suggestedActions:[{label:'讨论布局',prompt:'讨论盾牌的布局。'},{label:'讨论色调',prompt:'讨论盾牌的色调。'}]}))+done)
          }
          return new Response(frame('建议强化盾牌轮廓。')+done)
        })
        await new ServerAgentRunner(pool,identity,{provider:readProvider,tools,environment:'test'}).runOnce(projectId)
        const completed=(await call(owner,route)).data
        assert.equal(completed.runs.at(-1).jobState,'completed')
        assert.equal(completed.messages.at(-1).suggestedActions[0].label,'讨论布局')
      }
      const nonImageId=randomUUID()
      const document=(await call(owner,root+'/canvases/'+canvas.id)).data
      const note={...document.objects.find(item=>item.id===image.id),id:nonImageId,kind:'text',content:{name:'说明',text:'说明'},source:{kind:'manual'}}
      const added=await call(owner,root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:document.document.revision,upsert:[note],deleteIds:[],objectIds:[...document.document.objectIds,nonImageId]})
      assert.equal(added.status,200)
      for(const source of ['attached','canvas','missing','text','frozen-empty','frozen-multiple','explicit-output']){
        const referenceObjectId=source==='missing'?randomUUID():source==='text'?nonImageId:image.id
        const frozen=source.startsWith('frozen-')||source==='explicit-output'
        const invalid=source==='missing'||source==='text'||frozen
        const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt:'扩展盾牌边缘',...(source==='attached'?{referenceMaterialId:image.materialId}:source==='explicit-output'?{generationType:'image',referenceObjectId:image.id,output:{sourceId:image.id,x:50,y:50}}:{})})
        assert.equal(submitted.status,202)
        if(source.startsWith('frozen-')){
          const pins=source==='frozen-empty'?[]:document.objects.filter(item=>item.kind==='image').slice(0,2).map(item=>({materialId:item.content.material.id}))
          if(source==='frozen-multiple')assert.equal(pins.length,2)
          await pool.query("UPDATE agent_run_details SET payload=jsonb_set(payload,'{director,productionTask}',$2::jsonb) WHERE task_run_id=$1",[submitted.data.runId,JSON.stringify({task:{expectedOutput:'PNG'},pins,upstream:[]})])
        }
        let edits=0
        const provider=new TokenBoxAdapter({...env,TOKENBOX_IMAGE_API_KEY:randomUUID(),TOKENBOX_IMAGE_MODEL_ID:'fixture-image'},async(url,{body})=>{
          if(url.endsWith('/images/edits')){
            edits++
            assert.ok(body.get('image').size>0)
            assert.match(body.get('prompt'),/Preserve reference identity/)
            return Response.json({data:[{b64_json:png.toString('base64')}]})
          }
          assert.match(url,/chat\/completions$/)
          const request=JSON.parse(body)
          if(request.response_format?.json_schema.schema.required.includes('candidates'))
            return new Response(frame(JSON.stringify({image:1,text:0,candidates:0,next:'review'}))+done)
          if(frozen){
            assert.match(request.messages[1].content,/Only use the frozen inputs/)
            assert.doesNotMatch(request.messages[1].content,/execute canvas_object.generate_image with its referenceObjectId/)
          }
          const steps=imageSteps.map(step=>step.tool==='canvas_object.generate_image'&&source!=='attached'
            ?{...step,input:JSON.stringify({...JSON.parse(step.input),referenceObjectId})}:step)
          return new Response(frame(JSON.stringify({answerMode:'execute',brief:'扩展边缘',contextUpdate:update,steps,intent:'image_edit',artifact:null}))+done)
        })
        await new ServerAgentRunner(pool,identity,{provider,tools,environment:'test'}).runOnce(projectId)
        const edited=(await call(owner,root+'/conversations/'+submitted.data.conversationId)).data
        assert.equal(edited.runs[0].jobState,invalid?'failed':'completed',JSON.stringify(edited.runs[0]))
        assert.equal(edits,invalid?0:1)
        if(frozen){
          const tool=(await pool.query("SELECT payload FROM agent_invocations WHERE task_run_id=$1 AND payload->>'name'='canvas_object.generate_image'",[submitted.data.runId])).rows[0]
          assert.equal(tool.payload.error,'NOT_FOUND')
          const retry=await call(owner,root+'/conversations/'+submitted.data.conversationId+'/rerun/'+submitted.data.runId,'POST',{})
          assert.equal(retry.status,409)
        }
      }
      for(const restriction of ['text','deferred','unavailable']){
        const prompt=restriction==='deferred'?'先别画图，讨论配色':'生成盾牌图'
        const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt,...(restriction==='text'?{generationType:'text'}:{})})
        assert.equal(submitted.status,202)
        let planPrompt=''
        const provider=new TokenBoxAdapter({...env,...(restriction==='unavailable'?{}:{TOKENBOX_IMAGE_API_KEY:randomUUID(),TOKENBOX_IMAGE_MODEL_ID:'fixture-image'})},async(url,{body})=>{
          assert.match(url,/chat\/completions$/)
          planPrompt=JSON.parse(body).messages[1].content
          return new Response(frame(JSON.stringify({answerMode:'execute',brief:'生成',contextUpdate:update,steps:imageSteps,intent:'image_generation',artifact:null}))+done)
        })
        await new ServerAgentRunner(pool,identity,{provider,tools,environment:'test'}).runOnce(projectId)
        const guidance={text:'The selected output type is text. Do not generate images.',deferred:'Do not generate images on this turn.',unavailable:'Image generation is unavailable for this turn.'}
        assert.ok(planPrompt.includes(guidance[restriction]))
        assert.doesNotMatch(planPrompt,/execute canvas_object.generate_image with its referenceObjectId|Use canvas_object.generate_image with the requested edit/)
        const run=(await call(owner,root+'/conversations/'+submitted.data.conversationId)).data
        assert.equal(run.runs[0].jobState,'completed')
        assert.equal(run.runs[0].deliveries.length,0)
      }
      const original=(await call(owner,root+'/canvases/'+canvas.id)).data
      const object=original.objects.find(row=>row.id===image.id)
      const replacement=original.objects.find(row=>row.kind==='image'&&row.id!==image.id).content.material
      assert.notEqual(replacement.id,image.materialId)
      const ref={...object,id:randomUUID(),kind:'reference',source:{kind:'manual'},references:[]}
      const changed=await call(owner,root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:original.document.revision,
        upsert:[ref,{...object,content:{...object.content,material:replacement}}],deleteIds:[],objectIds:[...original.document.objectIds,ref.id]})
      assert.equal(changed.status,200,JSON.stringify(changed.error))
      const reopened=(await call(owner,route)).data.runs[0].deliveries[0]
      assert.equal(reopened.materialId,image.materialId)
      assert.equal(reopened.canvasObjectId,null)
      for(const invalid of [{referenceObjectId:image.id,referenceMaterialId:image.materialId},{referenceObjectId:image.id,referenceMaterialId:randomUUID()},{referenceMaterialId:randomUUID()},{referenceObjectId:image.id,generationType:'text'}]){
        assert.equal((await call(owner,route+'/messages','POST',{prompt:'讨论',...invalid})).status,422)
      }
      for(const options of [{quotedReplyId:snapshot.messages[1].id},{referenceObjectId:ref.id,referenceMaterialId:image.materialId},
        {generationType:'text',contextObjectId:ref.id},{generationType:'image',referenceObjectId:ref.id}]){
        const use=await call(owner,route+'/messages','POST',{prompt:'讨论这幅图',...options})
        assert.equal(use.status,202,JSON.stringify(use.error))
        const pinned=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[use.data.runId])).rows[0].payload.director
        if(options.generationType!=='text')assert.equal(pinned.referenceMaterialId,image.materialId)
        assert.equal(pinned.contextObjectId,options.quotedReplyId?undefined:ref.id)
        const discuss=new TokenBoxAdapter(env,async(_url,{body})=>{
          const req=JSON.parse(body)
          if(req.response_format){
            if(!options.quotedReplyId)assert.match(req.messages[1].content,/"kind":"reference","selected":true/)
            return new Response(frame(JSON.stringify({answerMode:'reply',brief:'讨论图片',intent:'discussion',artifact:null,steps:[],contextUpdate:update}))+done)
          }
          return new Response(frame('参考图片。')+done)
        })
        await new ServerAgentRunner(pool,identity,{provider:discuss,tools,environment:'test'}).runOnce(projectId)
        assert.equal((await call(owner,route)).data.runs.at(-1).jobState,'completed')
      }
      const foreignProject=(await call(owner,'/api/v1/projects','POST',{name:'Other project'})).data.project
      const foreign=await storage.saveGenerated(pool,{projectId:foreignProject.id,fileName:'foreign.png',mediaType:'image/png',bytes:png,source:{taskRunId:runId}})
      assert.equal((await call(owner,route+'/messages','POST',{prompt:'讨论',referenceMaterialId:foreign.materialId})).status,422)
      for(const material of [{...replacement,mock:true},{...replacement,mediaType:'text/plain'},{...replacement,id:foreign.materialId}]){
        await pool.query("UPDATE canvas_objects SET payload=jsonb_set(payload,'{content,material}',$2) WHERE id=$1",[ref.id,JSON.stringify(material)])
        assert.equal((await call(owner,route+'/messages','POST',{prompt:'讨论',generationType:'text',contextObjectId:ref.id})).status,422)
      }
    }
  }
  for(const scenario of ['pause-resume','pause-first-and-last','unavailable','pause-with-rejection'])await t.test('four image slots: '+scenario,async()=>{
    const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,generationType:'image',imageCount:4,prompt:'生成四张候选图'})
    assert.equal(submitted.status,202)
    const {runId}=submitted.data
    const control=action=>call(owner,root+'/runs/'+runId+'/control','POST',{action})
    const state=async()=>(await pool.query('SELECT state FROM server_agent_jobs WHERE task_run_id=$1',[runId])).rows[0].state
    const tool=async()=>{
      const rows=(await pool.query("SELECT payload FROM agent_invocations WHERE task_run_id=$1 AND payload->>'name'='canvas_object.generate_image'",[runId])).rows
      assert.equal(rows.length,1)
      return rows[0].payload
    }
    let calls=0
    const provider=new TokenBoxAdapter({...env,FORGE_AI_MAX_CONCURRENT:'1',TOKENBOX_IMAGE_API_KEY:randomUUID(),TOKENBOX_IMAGE_MODEL_ID:'fixture-image'},async(url,{body})=>{
      if(url.endsWith('/images/generations')){
        calls++
        if(scenario==='pause-with-rejection'&&calls===2){
          assert.equal((await control('pause')).status,202)
          return new Response(null,{status:400})
        }
        if(scenario==='unavailable'&&calls===2)return new Response(null,{status:503})
        return Response.json({data:[{b64_json:png.toString('base64')}]})
      }
      const summary=JSON.parse(body).response_format.json_schema.schema.required.includes('candidates')
      return new Response(frame(JSON.stringify(summary?{image:0,text:0,candidates:4,next:'compare'}:
        {answerMode:'execute',brief:'生成候选',contextUpdate:update,steps:imageSteps,intent:'image_generation',artifact:null}))+done)
    })
    class PauseAfterFirst extends ServerToolRegistry{
      async markGeneratedCommitted(project,id){
        await super.markGeneratedCommitted(project,id)
        if((['pause-resume','pause-first-and-last'].includes(scenario)&&calls===1)||(scenario==='pause-first-and-last'&&calls===4))assert.equal((await control('pause')).status,202)
      }
    }
    const runner=new ServerAgentRunner(pool,identity,{provider,tools:new PauseAfterFirst(new AuthorizationService(),storage),environment:'test'})
    await runner.runOnce(projectId)
    const first=await tool()
    assert.deepEqual(first.output.candidates.map(candidate=>candidate.slotIndex),[0])
    if(scenario==='unavailable'||scenario==='pause-with-rejection'){
      assert.equal(await state(),scenario==='unavailable'?'outcome_unknown':'failed')
      assert.notEqual(first.diagnostic?.resumablePartialCandidates,true)
      assert.equal((await control('resume')).status,409)
      assert.equal(await runner.runOnce(projectId),false)
      assert.equal(calls,2)
      return
    }
    assert.equal(await state(),'paused')
    assert.equal(calls,1)
    assert.equal(first.diagnostic.resumablePartialCandidates,true)
    assert.equal((await control('resume')).status,202)
    await runner.runOnce(projectId)
    if(scenario==='pause-first-and-last'){
      assert.equal(await state(),'paused')
      assert.equal((await tool()).output.candidates.length,4)
      assert.equal((await control('resume')).status,202)
      await runner.runOnce(projectId)
      const batches=await pool.query("SELECT id FROM agent_invocations WHERE task_run_id=$1 AND payload->>'name'='image.generate'",[runId])
      assert.equal(batches.rowCount,2)
    }
    assert.equal(await state(),'completed')
    const final=await tool()
    assert.equal(final.id,first.id)
    assert.deepEqual(final.output.candidates.map(candidate=>candidate.slotIndex),[0,1,2,3])
    assert.deepEqual(final.output.candidates[0],first.output.candidates[0])
    assert.equal(calls,4)
  })
  for(const scenario of ['reject-first','reject-second','cancel-between','parallel-first']){
    const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,generationType:'image',imageCount:4,prompt:'生成四张候选图'})
    assert.equal(submitted.status,202)
    const {runId}=submitted.data
    let calls=0,secondStarted
    const secondSlot=new Promise(resolve=>{secondStarted=resolve})
    const provider=new TokenBoxAdapter({...env,FORGE_AI_MAX_CONCURRENT:scenario==='parallel-first'?'2':'1',TOKENBOX_IMAGE_API_KEY:randomUUID(),TOKENBOX_IMAGE_MODEL_ID:'fixture-image'},async url=>{
      if(url.endsWith('/images/generations')){
        calls++
        if(scenario==='parallel-first'){
          if(calls===1){await secondSlot;return new Response(null,{status:400})}
          secondStarted()
        }
        if(scenario==='reject-first'||scenario==='reject-second'&&calls===2)return new Response(null,{status:400})
        return Response.json({data:[{b64_json:png.toString('base64')}]})
      }
      return new Response(frame(JSON.stringify({answerMode:'execute',brief:'生成候选',contextUpdate:update,steps:imageSteps,intent:'image_generation',artifact:null}))+done)
    })
    class CandidateTools extends ServerToolRegistry{
      async markGeneratedCommitted(project,id){
        await super.markGeneratedCommitted(project,id)
        if(scenario==='cancel-between'){
          const response=await call(owner,root+'/runs/'+runId+'/control','POST',{action:'cancel'})
          assert.equal(response.status,202)
        }
      }
    }
    await new ServerAgentRunner(pool,identity,{provider,tools:new CandidateTools(new AuthorizationService(),storage),environment:'test'}).runOnce(projectId)
    assert.equal(calls,scenario==='reject-second'||scenario==='parallel-first'?2:1)
    const job=(await pool.query('SELECT state FROM server_agent_jobs WHERE task_run_id=$1',[runId])).rows[0]
    assert.equal(job.state,scenario==='cancel-between'?'cancelled':'failed')
    const tool=(await pool.query("SELECT payload FROM agent_invocations WHERE task_run_id=$1 AND payload->>'name'='canvas_object.generate_image'",[runId])).rows[0].payload
    const candidates=tool.output?.candidates??[]
    assert.equal(candidates.length,scenario==='reject-first'?0:1)
    if(candidates.length){
      assert.ok((scenario==='parallel-first'?[0,1]:[0]).includes(candidates[0].slotIndex))
      const material=await pool.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,candidates[0].materialId])
      assert.equal(material.rowCount,1)
    }
  }
  {
    const submitted=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,generationType:'image',imageCount:3,prompt:'生成三张盾牌候选'},randomUUID())
    assert.equal(submitted.status,202)
    const {conversationId,runId}=submitted.data
    const route=root+'/conversations/'+conversationId
    let step=0
    const provider=new TokenBoxAdapter({...env,FORGE_AI_MAX_CONCURRENT:'1',TOKENBOX_IMAGE_API_KEY:'fixture-image',TOKENBOX_IMAGE_MODEL_ID:'fixture-image'},async url=>{
      if(url.endsWith('/images/generations'))return Response.json({data:[{b64_json:png.toString('base64')}]})
      step++
      if(step===1)return new Response(frame(JSON.stringify({answerMode:'execute',brief:'生成候选',contextUpdate:update,steps:imageSteps,intent:'image_generation',artifact:null}))+done)
      const pending=(await call(owner,root+'/canvases/'+canvas.id+'/generations')).data.runs.find(r=>r.runId===runId)
      const accepted=await call(owner,root+'/canvases/'+canvas.id+'/generations/'+runId,'POST',{ids:[pending.candidates[0].id,pending.candidates[2].id]})
      assert.equal(accepted.status,200,JSON.stringify(accepted.error))
      return new Response(frame(JSON.stringify({image:0,text:0,candidates:3,next:'compare'}))+done)
    })
    await new ServerAgentRunner(pool,identity,{provider,tools:new LegacyCandidateTools(new AuthorizationService(),storage),environment:'test'}).runOnce(projectId)
    await pool.query("UPDATE command_receipts SET result_snapshot=result_snapshot - 'ids' WHERE project_id=$1 AND service='CanvasGeneration' AND operation_name='accept' AND idempotency_key=$2",[projectId,runId])
    const beforeDelete=(await call(owner,route)).data.runs[0].deliveries
    assert.equal(beforeDelete.length,2)
    const docBefore=(await call(owner,root+'/canvases/'+canvas.id)).data
    const deleted=await call(owner,root+'/canvases/'+canvas.id,'PATCH',{expectedRevision:docBefore.document.revision,upsert:[],deleteIds:beforeDelete.map(d=>d.id)})
    assert.equal(deleted.status,200,JSON.stringify(deleted.error))
    const afterDelete=(await call(owner,route)).data.runs[0].deliveries
    assert.deepEqual(afterDelete,beforeDelete.map(d=>({...d,canvasObjectId:null})))
  }
})

test('structured Director advances on content and private reasoning through 650 seconds',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:0})
  const deadlines=[]
  t.mock.method(AbortSignal,'timeout',ms=>{
    deadlines.push(ms)
    const controller=new AbortController()
    setTimeout(()=>controller.abort(),ms)
    return controller.signal
  })
  let source,diagnostic,recorded='',released=0
  const provider=new TokenBoxAdapter({...env,FORGE_AI_MAX_CONCURRENT:'1',TOKENBOX_STRUCTURED_STREAM_TIMEOUT_MS:'120000'},async()=>
    new Response(new ReadableStream({start(c){source=c},cancel(){released++}})))
  const request={...plainRequest,plainText:false,directorText:true,schema:directorSchema,
    onContent:async wire=>{recorded=directorReplyPreview(wire,true)},onDiagnostic:value=>{diagnostic=value}}
  const result=provider.structuredStreaming(request)
  const flush=()=>new Promise(resolve=>setImmediate(resolve))
  await flush()
  const text='第十二章 · 战斗规则'
  const wire=JSON.stringify(decision('reply',text))
  const split=wire.indexOf(text)+text.length
  for(let i=0;i<13;i++){
    t.mock.timers.tick(50_000)
    source.enqueue(encoder.encode(i===0?frame(wire.slice(0,split)):deltaFrame({reasoning_content:'private token'})))
    await flush()
    assert.equal(recorded,text)
  }
  source.enqueue(encoder.encode(frame(wire.slice(split))+finishFrame('stop')+done))
  const finished=await result
  assert.equal(finished.result.answerText,text)
  assert.equal(diagnostic.elapsedMs,650_000)
  assert.equal(diagnostic.reasoningDeltas,12)
  assert.doesNotMatch(JSON.stringify(diagnostic),/private token/)
  assert.deepEqual(deadlines,[])
  assert.equal(released,1)
  const cancel=new AbortController()
  const stopped=provider.structuredStreaming({...request,signal:cancel.signal})
  const rejected=assert.rejects(stopped,error=>error.kind==='unavailable')
  await flush()
  source.enqueue(encoder.encode(frame(wire.slice(0,split))))
  await flush()
  cancel.abort()
  await rejected
  assert.equal(recorded,text)
  assert.equal(released,2)

  const again=provider.structuredStreaming(request)
  await flush()
  source.enqueue(encoder.encode(frame(wire)+done))
  await again
  assert.equal(released,3)
})

test('Director connection deadline ends on connection and header deadline ends on headers',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:0})
  const flush=()=>new Promise(resolve=>setImmediate(resolve))
  for(const connected of [false,true]){
    let diagnostic,source
    const provider=new TokenBoxAdapter({...env,TOKENBOX_DIRECTOR_CONNECT_MS:'30',TOKENBOX_DIRECTOR_CONTENT_HEADERS_MS:'120'},
      async(_url,{signal})=>{
        channel('undici:client:beforeConnect').publish({})
        if(connected){
          await new Promise(resolve=>setTimeout(resolve,20))
          channel('undici:client:connected').publish({})
          await new Promise(resolve=>setTimeout(resolve,50))
          return new Response(new ReadableStream({start(c){source=c}}))
        }
        return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
      })
    const result=provider.structuredStreaming({...plainRequest,onDiagnostic:value=>{diagnostic=value}})
    await flush()
    if(!connected){
      const failed=assert.rejects(result,error=>error.kind==='timeout')
      t.mock.timers.tick(31)
      await failed
      assert.equal(diagnostic.failureReason,'connection_timeout')
    }else{
      t.mock.timers.tick(20);await flush()
      t.mock.timers.tick(50);await flush()
      t.mock.timers.tick(100)
      source.enqueue(encoder.encode(frame('完成')+done))
      assert.equal((await result).result.message,'完成')
    }
  }
})

test('comments, heartbeat events, empty deltas, whitespace and usage never renew progress',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:0})
  for(const hasProgress of [false,true]){
    let source,diagnostic
    const provider=new TokenBoxAdapter({...env,TOKENBOX_DIRECTOR_CONTENT_FIRST_MS:'60000',TOKENBOX_DIRECTOR_CONTENT_IDLE_MS:'60000'},
      async(_url,{signal})=>new Response(new ReadableStream({start(c){
        source=c;signal.addEventListener('abort',()=>c.error(signal.reason),{once:true})
      }})))
    const result=provider.structuredStreaming({...plainRequest,plainText:false,directorText:true,onDiagnostic:value=>{diagnostic=value}})
    const rejected=assert.rejects(result,error=>error.kind==='timeout')
    await new Promise(resolve=>setImmediate(resolve))
    if(hasProgress)source.enqueue(encoder.encode(deltaFrame({reasoning_content:'processing'})))
    await new Promise(resolve=>setImmediate(resolve))
    for(let i=0;i<5;i++){
      t.mock.timers.tick(10000)
      source.enqueue(encoder.encode(': ping\n\nevent: ping\ndata: ping\n\n'+deltaFrame({content:' ',reasoning_content:'  '})+'data: {"usage":{}}\n\n'))
      await new Promise(resolve=>setImmediate(resolve))
    }
    t.mock.timers.tick(10000)
    await rejected
    assert.equal(diagnostic.timeoutBudget,hasProgress?'idle':'first_content')
    assert.equal(diagnostic.elapsedMs,60000)
  }
})

test('structured Director resumes two interrupted checkpoints as text-only invocations',async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {pool,projectId,root,call,actors:{owner,viewer}}=f
  const identity=new IdentityService(pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800})
  const prefix='# 游戏策划\n\n## 第一章\n'+'核心循环与反馈。'.repeat(1800)+'\n\n## 第十二章\n等待命中的判定'
  const prompt='撰写完整游戏策划，并列出需要制作的图像。'
  const original=(await call(owner,root+'/conversations','POST',{prompt})).data
  const route=root+'/conversations/'+original.conversationId
  let requests=0
  const execute=async (wire,complete,inspect,finishReason)=>{
    const provider=new TokenBoxAdapter(env,async(_url,options)=>{
      requests++
      inspect?.(JSON.parse(options.body))
      return new Response(frame(wire)+(finishReason?finishFrame(finishReason):'')+(complete||finishReason?done:''))
    })
    await new ServerAgentRunner(pool,identity,{provider,environment:'test'}).runOnce(projectId)
  }
  await execute(JSON.stringify(decision('reply',prefix)).split('","contextUpdate"')[0],false)
  const read=async()=>(await call(owner,route)).data
  assert.equal((await read()).progress.runs[0].partial,prefix)
  await call(owner,route+'/messages','POST',{prompt:'上一条停在哪里？'})
  const follow=await read()
  assert.equal(follow.runs.length,2)
  await execute(JSON.stringify(decision('reply','第十二章的命中判定。')),true,payload=>{
    const context=payload.messages[1].content
    for(const expected of [prompt,'未完成正文','等待命中的判定','missing_stream_terminator'])assert.ok(context.includes(expected),expected)
  })
  let parent=original.runId
  let expected=prefix
  for(const [fragment,complete] of [['需要两帧。',false],['\n\n## 验收\n命中反馈。',true]]){
    const url=route+'/continue/'+parent
    assert.equal((await call(viewer,url,'POST',{})).status,404)
    const key=randomUUID()
    const attempts=await Promise.all([call(owner,url,'POST',{},key),call(owner,url,'POST',{})])
    assert.deepEqual(attempts.map(item=>item.status).sort(),[202,409])
    const next=attempts.find(item=>item.status===202).data.runId
    if(attempts[0].status===202)assert.equal((await call(owner,url,'POST',{},key)).data.runId,next)
    expected+=fragment
    const wire=JSON.stringify({message:fragment})
    await execute(complete?wire:wire.slice(0,-2),complete,payload=>{
      assert.deepEqual(payload.response_format.json_schema.schema.required,['message'])
      assert.equal(payload.tools,undefined)
      assert.ok(payload.messages[1].content.includes(prompt))
    },complete?'stop':'length')
    const detail=await read()
    const attempt=detail.runs.find(r=>r.id===next)
    assert.equal(attempt.continueFrom,parent)
    if(!complete){assert.equal(attempt.failureReason,'output_length_cutoff');assert.ok(attempt.recovery.actions.includes('rerun'))}
    assert.equal(complete?detail.messages.find(m=>m.runId===next).content:detail.progress.runs.find(r=>r.runId===next).partial,expected)
    assert.equal((await call(owner,url,'POST',{})).status,409)
    parent=next
  }
  assert.equal(requests,4)
  const snapshot=await read()
  assert.equal(snapshot.messages.length,4)
  assert.equal(snapshot.invocations.length,4)
  assert.equal(new Set(snapshot.invocations.map(i=>i.id)).size,4)
  assert.equal(snapshot.invocations.find(i=>i.runId===original.runId).usage,null)
  const trace=(await call(owner,root+'/agent-traces/runs/'+parent)).data
  assert.ok(trace.diagnostics.some(item=>item.evidence.continueFrom===snapshot.runs.find(r=>r.id===parent).continueFrom))
  assert.equal(snapshot.progress.runs.find(row=>row.runId===original.runId).partial,prefix)
  assert.equal((await pool.query("SELECT count(*)::int n FROM agent_invocations WHERE project_id=$1 AND kind='tool'",[projectId])).rows[0].n,0)
})

test('continuation keeps Markdown boundaries and skips replayed chapters',()=>{
  const prefix='# 游戏策划\n\n## 第一章\n探索。\n\n## 第二章\n命中判定需要连续两帧'
  assert.equal(appendDirectorSuffix(prefix,'命中判定需要连续两帧。'),prefix+'。')
  assert.equal(appendDirectorSuffix(prefix,'\n\n## 第三章\n掉落。'),prefix+'\n\n## 第三章\n掉落。')
  assert.equal(appendDirectorSuffix(prefix,'## 第一章\n重复生成的内容。\n## 第三章\n掉落。'),prefix+'\n\n## 第三章\n掉落。')
  assert.equal(appendDirectorSuffix(prefix,'## 第一章\n重复生成的内容。'),prefix)
})
