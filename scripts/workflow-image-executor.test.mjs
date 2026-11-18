import assert from 'node:assert/strict'
import test from 'node:test'
import {createD2TextRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {readTextTemplateInput,textTemplateDefinition,workflowImageTextTemplateId} from '../server/src/modules/workflow-runtime/text-template.ts'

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
  const result=await executor.execute(context)
  assert.deepEqual(calls,[['reserve',2,'tokenbox','image'],['provider','project','operation','forge'],['record','provider-request']])
  assert.deepEqual(result,{outputs:{image:null},media:[{portId:'image',itemIndex:0,mediaType:'image/png',bytes}]})

  const registryVersion='forge-workflow-d2-tokenbox-reference-v1'
  const referenceManifest=live.registry.resolve('ai.image.generate@1',2,registryVersion)
  assert.equal(referenceManifest.capability,'provider')
  assert.equal(live.registry.resolve('asset.image@1',2,registryVersion),undefined)
  const referenceExecutor=live.executors.resolve({type:referenceManifest.typeId,nodeSchemaVersion:2,registryVersion,
    executorId:referenceManifest.executorId,executorVersion:referenceManifest.adapterVersion,manifest:referenceManifest})
  await assert.rejects(referenceExecutor.execute(context),{classification:'input_validation'})
  const reference={bytes:result.media[0].bytes,mediaType:result.media[0].mediaType}
  await referenceExecutor.execute({...context,operationId:'next-operation',verifiedImageInput:port=>port==='reference'?reference:undefined})
  assert.deepEqual(references,[reference])
})
