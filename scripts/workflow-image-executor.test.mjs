import assert from 'node:assert/strict'
import test from 'node:test'
import {createD2TextRuntime,imageToTextType} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {assetImageSource,findAssetImage,readAssetImage} from '../server/src/modules/workflow-runtime/asset-image-source.ts'
import {createHash} from 'node:crypto'
import {readTextTemplateInput,textTemplateDefinition,workflowImageTextTemplateId} from '../server/src/modules/workflow-runtime/text-template.ts'

test('Remix accepts ordered verified references without a prompt and rejects an empty generation',async()=>{
  const calls=[]
  const bytes=Buffer.from([137,80,78,71])
  const runtime=createD2TextRuntime({generateText:async()=>assert.fail('Unexpected text request')},{
    projectId:'project',model:'text',dispatchLimit:2,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000,
  },'tokenbox',{model:'image',dispatchLimit:2,referenceImages:true,orderedReferences:true,generate:async input=>{
    calls.push(input)
    return {bytes,modelId:'image',requestId:null,usage:{}}
  }})
  const registryVersion='forge-workflow-d2-tokenbox-reference-v1'
  const manifest=runtime.registry.resolve('ai.image.generate@1',2,registryVersion)
  assert.equal(manifest.inputs.find(port=>port.id==='reference').multiple,true)
  const executor=runtime.executors.resolve({type:manifest.typeId,nodeSchemaVersion:2,registryVersion,
    executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const context={projectId:'project',executionId:'run',nodeRunId:'node',attempt:1,operationId:'op',fencingToken:'1',
    parameters:{model:'image'},inputs:{},signal:new AbortController().signal,reserveModelDispatch:async()=>{},recordModelResult:()=>{}}
  await assert.rejects(executor.execute(context),{classification:'input_validation'})
  const references=[{bytes,mediaType:'image/png'},{bytes:Buffer.from([255,216,255]),mediaType:'image/jpeg'}]
  const inputs={reference:references.map((_,index)=>({kind:'material',materialId:String(index),sha256:'a'.repeat(64)}))}
  await assert.rejects(executor.execute({...context,inputs,verifiedImageInputs:()=>references.slice(0,1)}),{classification:'input_validation'})
  await executor.execute({...context,inputs,verifiedImageInputs:()=>references})
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].references,references)
  assert.match(calls[0].prompt,/coherent composition/)
})

test('image-to-text requires a verified image and charges only the text dispatch budget',async()=>{
  const calls=[]
  const provider={generateText:async input=>{
    calls.push(input)
    return {text:'逆光山峰，冷蓝色调',requestId:null,usage:{inputTokens:null,outputTokens:null,totalTokens:null}}
  }}
  const runtime=createD2TextRuntime(provider,{
    projectId:'project',model:'vision-model',dispatchLimit:3,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000,
  },'tokenbox',{model:'image-model',dispatchLimit:2,referenceImages:true,generate:async()=>assert.fail('Unexpected image generation')})
  const manifest=runtime.registry.manifests.find(item=>item.typeId===imageToTextType)
  const executor=runtime.executors.resolve({type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
    executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const budget=[]
  const context={projectId:'project',executionId:'run',nodeRunId:'node',attempt:1,operationId:'op',fencingToken:'1',
    parameters:{},inputs:{},signal:new AbortController().signal,reserveModelDispatch:async(...args)=>budget.push(args),recordModelResult:()=>{}}
  await assert.rejects(executor.execute(context),{classification:'input_validation'})
  assert.deepEqual(budget,[])
  const image={bytes:Buffer.from([137,80,78,71]),mediaType:'image/png'}
  const result=await executor.execute({...context,verifiedImageInput:id=>id==='image'?image:undefined})
  assert.deepEqual(result,{outputs:{text:'逆光山峰，冷蓝色调'}})
  assert.deepEqual(budget,[[3,'tokenbox','text',256]])
  assert.equal(calls[0].image,image)
  assert.match(calls[0].prompt,/生图提示词/)
  const instruction='请提取画面中的文字'
  await executor.execute({...context,parameters:{instruction},verifiedImageInput:id=>id==='image'?image:undefined})
  assert.equal(calls[1].prompt,instruction)
  assert.equal(calls[1].image,image)
})

test('unified text generation accepts text, a verified image, or both',async()=>{
  const calls=[]
  const policy={projectId:'project',model:'vision-model',dispatchLimit:3,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000}
  const provider={generateText:async input=>{
    calls.push(input)
    return {text:'result',requestId:null,usage:{}}
  }}
  const runtime=createD2TextRuntime(provider,policy,'tokenbox',{
    model:'image-model',dispatchLimit:2,referenceImages:true,generate:async()=>assert.fail('Unexpected image generation'),
  })
  const manifest=runtime.registry.resolve('ai.text.generate@1',2,'forge-workflow-d2-tokenbox-v1')
  assert.deepEqual(manifest.inputs.map(({id,required,multiple})=>[id,required,multiple]),[
    ['prompt',false,true],['image',false,undefined],
  ])
  const executor=runtime.executors.resolve({type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,
    registryVersion:manifest.registryVersion,executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const context={projectId:'project',executionId:'run',nodeRunId:'node',attempt:1,operationId:'op',fencingToken:'1',
    parameters:{model:policy.model},signal:new AbortController().signal,reserveModelDispatch:async()=>{},recordModelResult:()=>{}}
  const image={bytes:Buffer.from([137,80,78,71]),mediaType:'image/png'}
  const material={kind:'material',materialId:'reference',sha256:'a'.repeat(64)}
  const verifiedImageInput=port=>port==='image'?image:undefined

  await assert.rejects(executor.execute({...context,inputs:{}}),{classification:'input_validation'})
  await assert.rejects(executor.execute({...context,inputs:{prompt:['question'],image:material}}),{classification:'input_validation'})
  await executor.execute({...context,inputs:{prompt:['first','second']}})
  await executor.execute({...context,inputs:{image:material},verifiedImageInput})
  await executor.execute({...context,inputs:{prompt:['question'],image:material},verifiedImageInput})
  assert.equal(calls.length,3)
  assert.equal(calls[0].prompt,'first\n\nsecond')
  assert.equal(calls[0].image,undefined)
  assert.match(calls[1].prompt,/生图提示词/)
  assert.equal(calls[1].image,image)
  assert.equal(calls[2].prompt,'question')
  assert.equal(calls[2].image,image)
})

test('project image input pins the asset version, checks bytes and publishes only a material reference',async()=>{
  const bytes=Buffer.from('verified image fixture')
  const sha256=createHash('sha256').update(bytes).digest('hex')
  const parameters={assetId:'asset',versionId:'v1'}
  const row={material_id:'material',storage_key:'private/object',sha256,size_bytes:String(bytes.length),media_type:'image/png'}
  const db={query:async(_sql,values)=>({rows:values.join('/')==='project/asset/v1'?[row]:[]})}
  const image=await findAssetImage(db,'project',parameters)
  assert.equal(await findAssetImage(db,'other',parameters),null)
  assert.equal(await findAssetImage(db,'project',{...parameters,versionId:'v2'}),null)
  assert.equal(await findAssetImage({query:async()=>({rows:[{...row,media_type:'text/plain'}]})},'project',parameters),null)
  const signal=new AbortController().signal
  assert.deepEqual(await readAssetImage({readObject:async()=>bytes},image,signal),{bytes,mediaType:'image/png'})
  await assert.rejects(readAssetImage({readObject:async()=>Buffer.alloc(bytes.length)},image,signal),{classification:'input_validation'})
  const noDispatch=async()=>assert.fail('Image input must not dispatch a model')
  const runtime=createD2TextRuntime({generateText:noDispatch},{
    projectId:'project',model:'text',dispatchLimit:2,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000,
  },'tokenbox',{model:'image',dispatchLimit:2,referenceImages:true,generate:noDispatch})
  const {type,nodeSchemaVersion,registryVersion}=assetImageSource
  const manifest=runtime.registry.resolve(type,nodeSchemaVersion,registryVersion)
  const executor=runtime.executors.resolve({type,nodeSchemaVersion,registryVersion,executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const context={projectId:'project',executionId:'run',nodeRunId:'node',attempt:1,operationId:'op',fencingToken:'1',
    parameters,inputs:{},signal,reserveModelDispatch:noDispatch}
  await assert.rejects(executor.execute(context),{classification:'executor_unavailable'})
  assert.deepEqual(await executor.execute({...context,readAssetImage:async()=>image.ref}),{outputs:{image:{kind:'material',materialId:'material',sha256}}})
})

test('Workflow image executor uses the scoped model budget and emits media for staging',async()=>{
  const policy={projectId:'project',model:'text-model',dispatchLimit:2,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000}
  const text={generateText:async()=>{throw Error('Unexpected text request')}}
  const plain=createD2TextRuntime(text,policy,'tokenbox')
  assert.equal(plain.registry.resolve('ai.image.generate@1',1,'forge-workflow-d2-tokenbox-v1'),undefined)
  assert.throws(()=>readTextTemplateInput({templateId:workflowImageTextTemplateId,prompt:'forge'},512))
  const calls=[]
  const references=[]
  const bytes=Buffer.from([137,80,78,71])
  const live=createD2TextRuntime(text,policy,'tokenbox',{
    model:'image-model',dispatchLimit:2,referenceImages:true,generate:async input=>{
      if(input.reference)references.push(input.reference)
      calls.push(['provider',input.projectId,input.taskId,input.prompt])
      return {bytes,modelId:'image-model',requestId:'provider-request',usage:{inputTokens:1,outputTokens:2,totalTokens:3}}
    },
  })
  const manifest=live.registry.resolve('ai.image.generate@1',1,'forge-workflow-d2-tokenbox-v1')
  assert.equal(manifest.capability,'provider')
  assert.equal(manifest.inputs.find(port=>port.id==='prompt').multiple,true)
  const definition=textTemplateDefinition({registry:live.registry,projectId:'project',model:policy.model,imageModel:'image-model',maxPromptBytes:512,simulation:false},'forge',true)
  const node=definition.nodes.find(value=>value.id==='image')
  assert.equal(node.parameters.model,'image-model')
  assert.equal(definition.edges.find(edge=>edge.to.nodeId==='image').from.nodeId,'prompt')
  const executor=live.executors.resolve({type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,
    executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const context={
    projectId:'project',executionId:'execution',nodeRunId:'node',attempt:1,operationId:'operation',fencingToken:'1',
    parameters:node.parameters,inputs:{prompt:'forge'},signal:new AbortController().signal,
    reserveModelDispatch:async(...args)=>calls.push(['reserve',...args]),
    recordModelResult:result=>calls.push(['record',result.requestId]),
  }
  await assert.rejects(executor.execute({...context,projectId:'other'}),{classification:'authorization'})
  await assert.rejects(executor.execute({...context,parameters:{model:'unknown'}}),{classification:'input_validation'})
  assert.deepEqual(calls,[])
  const originalTimeout=AbortSignal.timeout
  const deadlines=[]
  AbortSignal.timeout=milliseconds=>{
    deadlines.push(milliseconds)
    return originalTimeout(milliseconds)
  }
  let result
  try { result=await executor.execute(context) } finally { AbortSignal.timeout=originalTimeout }
  assert.deepEqual(deadlines,[600000],'Workflow image deadline matches the default provider deadline')

  assert.deepEqual(calls,[['reserve',2,'tokenbox','image'],['provider','project','operation','forge'],['record','provider-request']])
  assert.deepEqual(result,{outputs:{image:null},media:[{portId:'image',itemIndex:0,mediaType:'image/png',bytes}]})
  await executor.execute({...context,inputs:{prompt:[' 主体 ','风格']}})
  assert.deepEqual(calls.at(-2),['provider','project','operation','主体\n\n风格'])
  await assert.rejects(executor.execute({...context,inputs:{prompt:['有效',' ']}}),{classification:'input_validation'})

  const registryVersion='forge-workflow-d2-tokenbox-reference-v1'
  const referenceManifest=live.registry.resolve('ai.image.generate@1',2,registryVersion)
  assert.equal(referenceManifest.capability,'provider')
  assert.equal(live.registry.resolve('asset.image@1',2,registryVersion),undefined)
  const referenceExecutor=live.executors.resolve({type:referenceManifest.typeId,nodeSchemaVersion:2,registryVersion,
    executorId:referenceManifest.executorId,executorVersion:referenceManifest.adapterVersion,manifest:referenceManifest})
  assert.equal(referenceManifest.inputs.find(port=>port.id==='reference').required,false)
  await referenceExecutor.execute(context)
  assert.deepEqual(references,[])
  const reference={bytes:result.media[0].bytes,mediaType:result.media[0].mediaType}
  const inputs={...context.inputs,reference:{kind:'material',materialId:'ref',sha256:'a'.repeat(64)}}
  await assert.rejects(referenceExecutor.execute({...context,inputs}),{classification:'input_validation'})
  await referenceExecutor.execute({...context,inputs,operationId:'next-operation',verifiedImageInput:port=>port==='reference'?reference:undefined})
  assert.deepEqual(references,[reference])
})

test('older frozen prompt and reference contracts still resolve alongside versioned generation',async()=>{
  const model='fixture-model'
  const runtime=createD2TextRuntime(
    {generateText:async input=>({text:input.prompt,requestId:null,usage:{}})},
    {projectId:null,model,dispatchLimit:null,maxPromptBytes:512,maxOutputTokens:256,timeoutMs:1000},
    'tokenbox',{model,dispatchLimit:2,referenceImages:true,orderedReferences:true,
      generate:async()=>({bytes:Buffer.from([137,80,78,71]),modelId:model,requestId:null,usage:{}})},
  )
  const resolve=manifest=>runtime.executors.resolve({type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,
    registryVersion:manifest.registryVersion,executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const text=runtime.registry.resolve('ai.text.generate@1',1,'forge-workflow-d2-tokenbox-v1')
  const image=runtime.registry.resolve('ai.image.generate@1',2,'forge-workflow-d2-tokenbox-reference-v1')
  const scalar=({multiple,...port})=>({...port,required:true})
  const oldText=resolve({...text,inputs:text.inputs.map(scalar)})
  const oldImage=resolve({...image,inputs:image.inputs.map(scalar)})
  const context={projectId:'project',operationId:'op',parameters:{model},inputs:{prompt:'old frozen prompt'},
    signal:new AbortController().signal,reserveModelDispatch:async()=>{},recordModelResult:()=>{}}
  assert.deepEqual(await oldText.execute(context),{outputs:{text:'old frozen prompt'}})
  assert.equal(oldImage.inputSchema.find(port=>port.id==='reference').required,true)
  assert.throws(()=>resolve({...text,inputs:[{...text.inputs[0],id:'unexpected'}]}),{classification:'executor_unavailable'})

  const current=resolve(runtime.registry.resolve('ai.image.generate@1',2,'forge-workflow-d2-tokenbox-image-multiple-v2'))
  await assert.rejects(current.execute({...context,inputs:{prompt:['界'.repeat(100),'面'.repeat(100)]}}),
    {classification:'prompt_too_long'})
})

test('saving a Canvas generation stage preserves its main prompt connection, including when absent',async()=>{
  const {canvasMainPromptLink,saveCanvasMainPromptLink}=await import('../src/server-mode/canvas-workflow-prompt-links.ts')
  const main={id:'original-link',relationType:'data',from:{nodeId:'main',portId:'text'},to:{nodeId:'first',portId:'prompt'}}
  const own={id:'own-link',relationType:'data',from:{nodeId:'custom',portId:'text'},to:{nodeId:'second',portId:'prompt'}}
  const savedFirst=canvasMainPromptLink([main,own],'main','first')
  const savedSecond=canvasMainPromptLink([main,own],'main','second')
  assert.deepEqual(saveCanvasMainPromptLink(savedFirst,'main','first',Boolean(savedFirst)),[main])
  assert.deepEqual(saveCanvasMainPromptLink(savedSecond,'main','second',Boolean(savedSecond)),[])
  assert.equal(saveCanvasMainPromptLink(savedSecond,'main','second',true)[0].to.nodeId,'second')
})

test('decoder exit checks accept a vanished Linux process but reject unreadable status',async()=>{
  const {decoderHasExited}=await import('../server/src/modules/workflow-runtime/media.ts')
  for(const code of ['ENOENT','ESRCH','EACCES']){
    const result=await decoderHasExited(123,async()=>{throw Object.assign(Error('proc status'),{code})})
    assert.equal(result,code!=='EACCES')
  }
  assert.equal(await decoderHasExited(123,async()=> 'State:\tZ (zombie)'),true)
  assert.equal(await decoderHasExited(123,async()=> 'State:\tR (running)'),false)
})

test('durable output retries decoder availability on the same bytes and rejects invalid output',async()=>{
  const {verifyStoredOutput}=await import('../server/src/modules/workflow-runtime/output-staging.ts')
  const {byteSha256}=await import('../server/src/shared/byte-sha256.ts')
  const {NodeExecutionError}=await import('../server/src/modules/workflow-runtime/executor.ts')
  const bytes=Buffer.from([137,80,78,71])
  const entry={key:'private/frozen-result',byteLength:bytes.byteLength,sha256:byteSha256(bytes),mediaType:'image/png',width:0,height:0}
  let reads=0,attempts=0
  const storage={readObject:async()=>{reads++;return bytes}}
  await verifyStoredOutput(storage,entry,undefined,async data=>{
    assert.equal(data,bytes)
    if(++attempts===1)throw new NodeExecutionError('executor_unavailable')
    return {mediaType:'image/png',width:1024,height:1024}
  })
  assert.equal(reads,1)
  assert.equal(attempts,2)
  assert.equal(entry.width,1024)
  await assert.rejects(verifyStoredOutput(storage,{...entry,sha256:'wrong'},undefined,async()=>assert.fail('must not decode corrupt bytes')),
    {classification:'output_validation'})
  await assert.rejects(verifyStoredOutput(storage,entry,undefined,async()=>{
    attempts++
    throw new NodeExecutionError('output_validation')
  }),{classification:'output_validation'})
  assert.equal(attempts,3)
})

test('versioned image resolution reaches the provider and legacy definitions still use the default',async()=>{
  const model='gpt-image-2.6',calls=[]
  const runtime=createD2TextRuntime({generateText:async()=>assert.fail('unexpected text call')},
    {projectId:null,model,dispatchLimit:null,maxPromptBytes:8192,maxOutputTokens:256,timeoutMs:1000},'tokenbox',
    {model,dispatchLimit:12,referenceImages:true,orderedReferences:true,resolutionSelection:true,generate:async input=>{
      calls.push(input)
      return {bytes:Buffer.from([137,80,78,71]),modelId:model,requestId:null,usage:{}}
    }})
  const resolve=manifest=>runtime.executors.resolve({type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,
    registryVersion:manifest.registryVersion,executorId:manifest.executorId,executorVersion:manifest.adapterVersion,manifest})
  const latest=runtime.registry.resolve('ai.image.generate@1',2,'forge-workflow-d2-tokenbox-image-multiple-v3')
  const legacy=runtime.registry.resolve('ai.image.generate@1',2,'forge-workflow-d2-tokenbox-image-multiple-v2')
  const managed=runtime.registry.resolve('ai.image.generate@1',2,'forge-workflow-d2-tokenbox-image-multiple-v3-canvas-output-v1')
  assert.ok(latest.configSchema.properties.size)
  assert.equal(legacy.configSchema.properties.size,undefined)
  assert.equal(managed.adapterVersion,'forge-workflow-d2-tokenbox-image-multiple-v3-canvas-output-v1')
  const context={projectId:'project',operationId:'op',parameters:{model},inputs:{prompt:['火'.repeat(200),'精细图标']},
    signal:new AbortController().signal,reserveModelDispatch:async()=>{},recordModelResult:()=>{}}
  await resolve(legacy).execute(context)
  await resolve(latest).execute({...context,parameters:{model,size:'4096x4096'}})
  await resolve(managed).execute({...context,parameters:{model,size:'4096x4096'}})
  await assert.rejects(resolve(latest).execute({...context,parameters:{model,size:'8192x8192'}}),{classification:'input_validation'})
  assert.deepEqual(calls.map(call=>call.size),[undefined,'4096x4096','4096x4096'])
  assert.ok(Buffer.byteLength(calls[1].prompt)>512)
})
