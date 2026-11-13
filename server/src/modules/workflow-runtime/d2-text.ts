import {createNodeRegistry,workflowNodeRegistry,type NodeManifest} from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import {NodeExecutionError,NodeExecutorRegistry,safeNodeValue,type NodeExecutionContext,type NodeExecutor} from './executor.ts'

export interface WorkflowTextProvider {
  generateText(input:{prompt:string;model:string;maxOutputTokens:number;signal:AbortSignal}):Promise<{
    text:string;model?:string|null;requestId:string|null;usage:{inputTokens:number|null;outputTokens:number|null;totalTokens:number|null}
  }>
}
export type D2TextPolicy={projectId:string;model:string;dispatchLimit:number|null;maxPromptBytes:number;maxOutputTokens:number;timeoutMs:number}

export function createD2TextTestRuntime(environment:string,provider:WorkflowTextProvider,policy:D2TextPolicy,providerId:'stub'|'tokenbox'='stub'){
  if(environment!=='test')throw new Error('D2 fixture composition requires test environment.')
  return createD2TextRuntime(provider,policy,providerId)
}

export function createD2TextRuntime(provider:WorkflowTextProvider,policy:D2TextPolicy,providerId:'stub'|'tokenbox'){
  const bounds=[policy.maxPromptBytes,policy.maxOutputTokens,policy.timeoutMs,...(policy.dispatchLimit===null?[]:[policy.dispatchLimit])]
  if(!policy.projectId||!policy.model||!bounds.every(n=>Number.isSafeInteger(n)&&n>0))throw new Error('Invalid D2 policy.')
  const limits=Object.freeze({...policy})
  const version=`forge-workflow-d2-${providerId}-v1`
  const manifests=workflowNodeRegistry.manifests.filter(item=>['asset.text@1','ai.text.generate@1'].includes(item.typeId)).map((item):NodeManifest=>({
    ...item,registryVersion:version,availability:'available',executable:true,executorId:item.typeId,adapterVersion:version,
    capability:item.typeId==='asset.text@1'?'reference':providerId==='stub'?'local-mock':'provider',
  }))
  const registry=createNodeRegistry([...workflowNodeRegistry.manifests,...manifests])
  if(!registry.ok)throw new Error('Invalid D2 registry.')
  const executors=manifests.map((manifest):NodeExecutor=>({
    type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:version,
    executorId:manifest.executorId!,executorVersion:version,inputSchema:manifest.inputs,outputSchema:manifest.outputs,
    async execute(context){
      if(context.projectId!==limits.projectId)throw new NodeExecutionError('authorization')
      const parameters=context.parameters as {text?:unknown;model?:unknown}
      if(manifest.typeId==='asset.text@1'){
        if(typeof parameters.text!=='string')throw new NodeExecutionError('input_validation')
        return {outputs:{text:parameters.text}}
      }
      const prompt=context.inputs.prompt
      if(parameters.model!==limits.model||typeof prompt!=='string'||!prompt.trim()||Buffer.byteLength(prompt)>limits.maxPromptBytes)throw new NodeExecutionError('input_validation')
      return {outputs:{text:(await invoke(context,prompt)).text}}
    },
  }))
  async function invoke(context:NodeExecutionContext,prompt:string){
    if(!context.reserveModelDispatch||!context.recordModelResult)throw new NodeExecutionError('executor_unavailable')
    await context.reserveModelDispatch(limits.dispatchLimit,providerId)
    if(context.signal.aborted)throw new NodeExecutionError('cancelled')
    const signal=AbortSignal.any([context.signal,AbortSignal.timeout(limits.timeoutMs)])
    const result=await provider.generateText({prompt,model:limits.model,maxOutputTokens:limits.maxOutputTokens,signal})
    if(signal.aborted)throw new NodeExecutionError('outcome_unknown')
    const usage=Object.fromEntries(['inputTokens','outputTokens','totalTokens'].map(key=>{
      const value=result.usage?.[key as keyof typeof result.usage]
      return [key,typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null]
    }))
    context.recordModelResult({
      model:typeof result.model==='string'&&result.model.length<=160&&safeNodeValue(result.model)?result.model:limits.model,
      requestId:typeof result.requestId==='string'&&result.requestId.length<=160&&safeNodeValue(result.requestId)?result.requestId:null,
      usage,
    })
    if(typeof result.text!=='string'||!result.text.trim()||Buffer.byteLength(result.text)>1024*1024||!safeNodeValue(result.text))throw new NodeExecutionError('output_validation')
    return result
  }
  return {registry:registry.value,executors:new NodeExecutorRegistry(registry.value,executors)}
}
