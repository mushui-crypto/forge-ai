import assert from 'node:assert/strict'
import test from 'node:test'

const env={FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'http://tokenbox.test',TOKENBOX_LLM_API_KEY:'server-llm-test-key',TOKENBOX_LLM_MODEL_ID:'llm-test',TOKENBOX_IMAGE_API_KEY:'server-image-test-key',TOKENBOX_IMAGE_MODEL_ID:'image-test'}

test('P08.5-D TokenBox adapter uses server credentials, validates structured envelopes, records real usage fields and has no fallback',async()=>{
  const {TokenBoxAdapter,ModelProviderError}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  let captured
  const adapter=new TokenBoxAdapter(env,async(url,init)=>{captured={url,init};return new Response(JSON.stringify({id:'provider-request-1',choices:[{message:{content:'{"goal":"test"}'}}],usage:{prompt_tokens:12,completion_tokens:4,total_tokens:16}}),{status:200,headers:{'content-type':'application/json'}})})
  const result=await adapter.structured({projectId:'p',taskId:'t',prompt:'make a plan',context:'untrusted text',schema:{type:'object'},maxOutputTokens:1000})
  assert.equal(captured.url,'http://tokenbox.test/v1/chat/completions');assert.equal(captured.init.headers.authorization,'Bearer server-llm-test-key')
  assert.equal(JSON.parse(captured.init.body).max_tokens,1000)
  assert.equal(result.requestId,'provider-request-1');assert.equal(result.usage.totalTokens,16);assert.deepEqual(result.result,{goal:'test'})
  let called=false
  await assert.rejects(()=>new TokenBoxAdapter({FORGE_AI_ENABLED:'true'},async()=>{called=true;throw new Error('should not call')}).structured({projectId:'p',taskId:'t',prompt:'x',context:'',schema:{}}),error=>error instanceof ModelProviderError&&error.kind==='not_configured')
  assert.equal(called,false)
  await assert.rejects(()=>new TokenBoxAdapter(env,async()=>new Response('upstream private text',{status:429})).structured({projectId:'p',taskId:'t',prompt:'x',context:'',schema:{}}),error=>error instanceof ModelProviderError&&error.kind==='rate_limited'&&!error.message.includes('private'))
})

test('P08.5-D structured streaming accumulates schema output, captures provider usage and rejects incomplete streams',async()=>{
  const {TokenBoxAdapter,ModelProviderError}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  const encoder=new TextEncoder(),chunks=[
    'data: {"id":"stream-request-1","choices":[{"delta":{"content":"{\\"goal\\":\\"safe"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":" plan\\",\\"steps\\":[]}"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":5,"total_tokens":14}}\n\n',
    'data: [DONE]\n\n',
  ]
  let init
  const adapter=new TokenBoxAdapter(env,async(_url,request)=>{init=request;return new Response(new ReadableStream({start(controller){for(const chunk of chunks)controller.enqueue(encoder.encode(chunk));controller.close()}}),{status:200,headers:{'content-type':'text/event-stream','x-request-id':'stream-header-id'}})})
  const result=await adapter.structuredStreaming({projectId:'p',taskId:'t',prompt:'plan',context:'',schema:{type:'object'},maxOutputTokens:1000})
  assert.equal(JSON.parse(init.body).stream,true);assert.equal(JSON.parse(init.body).max_tokens,1000);assert.equal(JSON.parse(init.body).response_format.type,'json_schema');assert.deepEqual(result.result,{goal:'safe plan',steps:[]});assert.equal(result.requestId,'stream-header-id');assert.equal(result.usage.totalTokens,14)
  const incomplete=new TokenBoxAdapter(env,async()=>new Response('data: {"choices":[{"delta":{"content":"{}"}}]}\n\n',{status:200}))
  await assert.rejects(()=>incomplete.structuredStreaming({projectId:'p',taskId:'t',prompt:'plan',context:'',schema:{type:'object'}}),error=>error instanceof ModelProviderError&&error.kind==='unavailable'&&error.retryable)
})

test('structured streaming finishes at DONE even if the HTTP body remains open', { timeout: 1000 }, async () => {
  const { TokenBoxAdapter } = await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  let cancelled = false
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"{}"}}]}\r\n\r\ndata: [DO'))
      controller.enqueue(new TextEncoder().encode('NE]\r\n\r\n'))
    },
    cancel() { cancelled = true },
  })
  const adapter = new TokenBoxAdapter(env, async () => new Response(body))
  const result = await adapter.structuredStreaming({ projectId: 'p', taskId: 't', prompt: 'plan', context: '', schema: {} })
  assert.deepEqual(result.result, {})
  assert.equal(cancelled, true)
})

for (const timeout of ['total', 'idle']) {
  test(`structured streaming preserves received metadata on ${timeout} timeout`, { timeout: 1500 }, async () => {
    const { TokenBoxAdapter, ModelProviderError } = await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
    const adapter = new TokenBoxAdapter({
      ...env,
      TOKENBOX_STRUCTURED_STREAM_TIMEOUT_MS: timeout === 'total' ? '100' : '5000',
      TOKENBOX_STRUCTURED_STREAM_IDLE_TIMEOUT_MS: timeout === 'idle' ? '25' : '5000',
    }, async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"id":"provider-stream-id","choices":[],"usage":{"prompt_tokens":9,"completion_tokens":5,"total_tokens":14}}\n\n'))
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
      },
    }), { headers: timeout === 'idle' ? { 'x-request-id': 'header-id' } : {} }))
    await assert.rejects(
      () => adapter.structuredStreaming({ projectId: 'p', taskId: 't', prompt: 'plan', context: '', schema: {} }),
      error => error instanceof ModelProviderError && error.kind === 'timeout' &&
        error.requestId === (timeout === 'idle' ? 'header-id' : 'provider-stream-id') &&
        error.usage?.totalTokens === 14,
    )
  })
}

test('P08.5-D malformed completed stream retains provider request ID and usage for failure auditing',async()=>{
  const {TokenBoxAdapter,ModelProviderError}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  const stream=['data: {"id":"provider-bad-json-id","choices":[{"delta":{"content":"not-json"}}]}\n\n','data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":8,"total_tokens":128}}\n\n','data: [DONE]\n\n'].join('')
  const adapter=new TokenBoxAdapter(env,async()=>new Response(stream,{status:200,headers:{'content-type':'text/event-stream'}}))
  await assert.rejects(()=>adapter.structuredStreaming({projectId:'p',taskId:'t',prompt:'plan',context:'',schema:{type:'object'}}),error=>error instanceof ModelProviderError&&error.kind==='invalid_response'&&error.requestId==='provider-bad-json-id'&&error.modelId==='llm-test'&&error.usage?.totalTokens===128)
})

test('P08.5-D TokenBox request-byte cap rejects oversized UTF-8 payload before provider call',async()=>{
  const {TokenBoxAdapter,ModelProviderError}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  let called=false
  const adapter=new TokenBoxAdapter({...env,TOKENBOX_MAX_INPUT_BYTES:'2000',TOKENBOX_MAX_OUTPUT_TOKENS:'1000'},async()=>{called=true;throw Error('provider must not be called')})
  await assert.rejects(()=>adapter.structured({projectId:'p',taskId:'t',prompt:'x'.repeat(3000),context:'',schema:{type:'object'}}),error=>error instanceof ModelProviderError&&error.kind==='rejected')
  const {serverPlanSchema}=await import('../server/src/modules/agent-runtime/server-tool-contract.ts')
  await assert.rejects(()=>adapter.structuredStreaming({projectId:'fa87d58e-8f55-428b-b55a-01ad23ae017b',taskId:'cbac6298-b117-4655-8d60-4379f15ffbd5',prompt:'x'.repeat(397),context:'x'.repeat(3000),schema:serverPlanSchema()}),error=>error instanceof ModelProviderError&&error.kind==='rejected')
  assert.equal(called,false)
})

test('P08.5-D image adapter accepts provider base64 or HTTPS URL bytes server-side',async()=>{
  const {TokenBoxAdapter,ModelProviderError}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  let captured
  const adapter=new TokenBoxAdapter(env,async(url,init)=>{captured={url,init};return new Response(JSON.stringify({data:[{b64_json:Buffer.from([0x89,0x50,0x4e,0x47]).toString('base64')}]}),{status:200})})
  const image=await adapter.image({projectId:'p',taskId:'t',prompt:'concept art'})
  assert.equal(captured.url,'http://tokenbox.test/v1/images/generations');assert.equal(captured.init.headers.authorization,'Bearer server-image-test-key');assert.deepEqual([...image.bytes],[0x89,0x50,0x4e,0x47])
  const urlAdapter=new TokenBoxAdapter(env,async(url)=>url.endsWith('/images/generations')
    ?new Response(JSON.stringify({data:[{url:'https://public.invalid/image.png'}]}),{status:200})
    :new Response(Uint8Array.from([0x89,0x50,0x4e,0x47]),{status:200,headers:{'content-type':'image/png'}}))
  const urlImage=await urlAdapter.image({projectId:'p',taskId:'t',prompt:'x'})
  assert.deepEqual([...urlImage.bytes],[0x89,0x50,0x4e,0x47])
})

test('TokenBox adapter queues bounded dispatches and forwards transparent PNG options',async()=>{
  const {TokenBoxAdapter,ModelProviderError}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  let release
  let calls=0
  let transparentBody
  const adapter=new TokenBoxAdapter({...env,FORGE_AI_MAX_CONCURRENT:'1',FORGE_AI_MAX_QUEUE:'1',FORGE_AI_QUEUE_TIMEOUT_MS:'1000'},async(_url,init)=>{
    calls++
    if(calls===1)transparentBody=JSON.parse(init.body)
    if(calls===1)await new Promise(resolve=>{release=resolve})
    return new Response(JSON.stringify({data:[{b64_json:'aGk='}]}),{status:200})
  })
  const first=adapter.image({projectId:'p',taskId:'first',prompt:'x',transparent:true})
  await new Promise(resolve=>setTimeout(resolve,10))
  let captured
  const second=adapter.image({projectId:'p',taskId:'second',prompt:'y',transparent:true})
  const full=adapter.image({projectId:'p',taskId:'full',prompt:'z'})
  await assert.rejects(full,error=>error instanceof ModelProviderError&&error.kind==='overloaded'&&error.retryable)
  release()
  await Promise.all([first,second])
  assert.equal(calls,2)
  assert.equal(transparentBody.background,'transparent')
  assert.equal(transparentBody.output_format,'png')
})

test('TokenBox dispatch releases slots on beforeDispatch failure and cleans timeout/cancelled waiters',async()=>{
  const {TokenBoxAdapter,ModelProviderError,resetTokenBoxDispatchState}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  resetTokenBoxDispatchState()
  const response=()=>new Response(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}]}),{status:200})
  let calls=0
  const adapter=new TokenBoxAdapter({...env,TOKENBOX_BASE_URL:'https://tokenbox.test',FORGE_AI_MAX_CONCURRENT:'1',FORGE_AI_MAX_QUEUE:'2',FORGE_AI_QUEUE_TIMEOUT_MS:'20'},async()=>{calls++;return response()})
  await assert.rejects(()=>adapter.generateText({prompt:'x',model:'llm-test',maxOutputTokens:10,signal:AbortSignal.timeout(100),beforeDispatch:async()=>{throw new Error('before failed')}}),/before failed/)
  await adapter.generateText({prompt:'y',model:'llm-test',maxOutputTokens:10,signal:AbortSignal.timeout(100)})
  assert.equal(calls,1)
  let release
  const held=new TokenBoxAdapter({...env,TOKENBOX_BASE_URL:'https://tokenbox.test',FORGE_AI_MAX_CONCURRENT:'1',FORGE_AI_MAX_QUEUE:'2',FORGE_AI_QUEUE_TIMEOUT_MS:'20'},async()=>{await new Promise(resolve=>{release=resolve});return response()})
  const first=held.generateText({prompt:'hold',model:'llm-test',maxOutputTokens:10,signal:AbortSignal.timeout(100)})
  await new Promise(resolve=>setTimeout(resolve,5))
  await assert.rejects(held.generateText({prompt:'timeout',model:'llm-test',maxOutputTokens:10,signal:AbortSignal.timeout(100)}),error=>error instanceof ModelProviderError&&error.kind==='overloaded')
  const cancelledController=new AbortController()
  const cancelled=held.generateText({prompt:'cancel',model:'llm-test',maxOutputTokens:10,signal:cancelledController.signal})
  cancelledController.abort()
  await assert.rejects(cancelled,error=>error instanceof ModelProviderError&&error.kind==='rejected')
  release()
  await first
  resetTokenBoxDispatchState()
})

test('structured timeout diagnostics distinguish response, first content and idle stream', async () => {
  const {TokenBoxAdapter}=await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  const started=setInterval(()=>{},1000)
  try {
    for(const [scenario,phase,budget] of [['headers','waiting_response','total'],['body','waiting_content','first_content'],['delta','stream','idle']]){
      let evidence
      const adapter=new TokenBoxAdapter({...env,TOKENBOX_STRUCTURED_STREAM_TIMEOUT_MS:'120',TOKENBOX_STRUCTURED_STREAM_IDLE_TIMEOUT_MS:'25'},
        async (_url,{signal})=>{
          if(scenario==='headers')return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
          return new Response(new ReadableStream({start(controller){
            if(scenario==='delta')controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"{"}}]}\n\n'))
            signal.addEventListener('abort',()=>controller.error(signal.reason),{once:true})
          }}))
        })
      await assert.rejects(adapter.structuredStreaming({projectId:'p',taskId:'t',prompt:'x',context:'',schema:{},onDiagnostic:value=>{evidence=value}}),
        error=>error.kind==='timeout')
      assert.equal(evidence.phase,phase)
      assert.equal(evidence.timeoutBudget,budget)
      assert.equal(Boolean(evidence.headersReceivedAt),scenario!=='headers')
      assert.equal(Boolean(evidence.firstDeltaAt),scenario==='delta')
    }
  }finally{clearInterval(started)}
})
