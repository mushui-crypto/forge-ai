import {cropOutputImage} from './media.ts'
import {parseCanvasRatio} from '../../../../src/infrastructure/repository/canvas-generation.ts'
import {isWorkflowImageSize, workflowImageSizes,type WorkflowImageSize} from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import {fixtureMultiReference,validReferenceSize} from './multi-reference.ts'
import {assetImageSource} from './asset-image-source.ts'
import {createHash} from 'node:crypto'
import {createNodeRegistry,workflowNodeRegistry,type NodeManifest} from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import {canvasImageSource,canvasOutputType,canvasOutputExecutorSuffix,isCanvasImageSource,NodeExecutionError,NodeExecutorRegistry,safeNodeValue,type NodeExecutionContext,type NodeExecutor,type VerifiedImageInput} from './executor.ts'

export interface WorkflowTextProvider {
  generateText(input:{projectId?:string;invocationId?:string;prompt:string;model:string;maxOutputTokens:number;signal:AbortSignal;image?:VerifiedImageInput}):Promise<{
    text:string;model?:string|null;requestId:string|null;usage:{inputTokens:number|null;outputTokens:number|null;totalTokens:number|null}
  }>
}
export type WorkflowImagePolicy = {
  model:string
  resolveModel?:()=>Promise<string|null>
  dispatchLimit:number
  timeoutMs?:number
  referenceImages?:boolean
  resolutionSelection?:boolean
  supportsResolutionSelection?:(modelId:string)=>boolean
  orderedReferences?:boolean
  fixtureOrderedReferences?:boolean
  generate(input:{projectId:string;taskId:string;prompt:string;size?:WorkflowImageSize;reference?:VerifiedImageInput;references?:readonly VerifiedImageInput[];signal:AbortSignal}):Promise<{
    bytes:Uint8Array;modelId:string;requestId:string|null;usage:{inputTokens:number|null;outputTokens:number|null;totalTokens:number|null}
  }>
}
export type D2TextPolicy={projectId:string|null;model:string;resolveModel?:()=>Promise<string|null>;dispatchLimit:number|null;maxPromptBytes:number;maxOutputTokens:number;timeoutMs:number}
export function joinWorkflowPrompts(value:unknown):unknown {
  return Array.isArray(value)&&value.length&&value.every(item=>typeof item==='string'&&item.trim())?
    value.map((item:string)=>item.trim()).join('\n\n'):value
}
export const imageToTextType='ai.image.describe@1'
const defaultVisionPrompt='根据图片中可见的主体、构图、光线、色彩和风格，写一段简洁的中文生图提示词。只输出提示词。'

export function createD2TextTestRuntime(environment:string,provider:WorkflowTextProvider,policy:D2TextPolicy,providerId:'stub'|'tokenbox'='stub'){
  if(environment!=='test')throw new Error('D2 fixture composition requires test environment.')
  return createD2TextRuntime(provider,policy,providerId)
}

export function createD2TextRuntime(provider:WorkflowTextProvider,policy:D2TextPolicy,providerId:'stub'|'tokenbox',image?:WorkflowImagePolicy){
  const bounds=[policy.maxPromptBytes,policy.maxOutputTokens,policy.timeoutMs,...(policy.dispatchLimit===null?[]:[policy.dispatchLimit])]
  if(policy.projectId===''||!policy.model||!bounds.every(n=>Number.isSafeInteger(n)&&n>0))throw new Error('Invalid D2 policy.')
  if(image&&(!image.model||!Number.isSafeInteger(image.dispatchLimit)||image.dispatchLimit<1))throw new Error('Invalid Workflow Image policy.')
  const multi=image?.fixtureOrderedReferences===true
  if(multi&&(providerId!=='stub'||!image?.referenceImages))throw new Error('Ordered reference transport is available only in the fixture runtime.')
  const limits=Object.freeze({...policy})
  const version=`forge-workflow-d2-${providerId}-v1`
  const types=['asset.text@1','ai.text.generate@1',...(image?['ai.image.generate@1']:[])]
  const manifests=workflowNodeRegistry.manifests.filter(item=>types.includes(item.typeId)).map((item):NodeManifest=>({
    ...item,registryVersion:version,availability:'available',executable:true,executorId:item.typeId,adapterVersion:version,
    inputs:item.inputs.map(port=>port.id==='prompt'?{...port,multiple:true}:port),
    capability:item.typeId==='asset.text@1'?'reference':providerId==='stub'?'local-mock':'provider',
  }))
  const imageManifest=manifests.find(item=>item.typeId==='ai.image.generate@1')
  if(image?.referenceImages){
    const base=workflowNodeRegistry.manifests.find(item=>item.typeId===assetImageSource.type)!
    manifests.push({...base,registryVersion:assetImageSource.registryVersion,adapterVersion:assetImageSource.registryVersion,
      executorId:assetImageSource.type,availability:'available',executable:true})
    const text=manifests.find(item=>item.typeId==='ai.text.generate@1')!
    manifests.push({...text,title:'生成文本',nodeSchemaVersion:2,
      inputs:[...text.inputs.map(port=>({...port,required:false})),
        {id:'image',name:'image',direction:'input',dataType:'material.image@1',required:false}]})
    const properties={instruction:{type:'string' as const}}
    manifests.push({...text,typeId:imageToTextType,title:'生成文本',executorId:imageToTextType,
      inputs:[{id:'image',name:'image',direction:'input',dataType:'material.image@1',required:true}],
      configSchema:{id:`${imageToTextType}/config/1`,digest:createHash('sha256').update(JSON.stringify(properties)).digest('hex'),properties}})
  }
  if(image?.referenceImages&&imageManifest){
    manifests.push({
      ...imageManifest,
      title:'生成图片',
      nodeSchemaVersion:2,
      registryVersion:'forge-workflow-d2-tokenbox-reference-v1',
      adapterVersion:'forge-workflow-d2-tokenbox-reference-v1',
      inputs:[...imageManifest.inputs.map(port=>port.id==='prompt'?{...port,required:false}:port),
        {id:'reference',name:'reference',direction:'input',dataType:'material.image@1',required:false,...(image.orderedReferences?{multiple:true}:{})}],
    })
  }
  if(multi&&imageManifest){
    manifests.push({
      ...imageManifest,nodeSchemaVersion:3,registryVersion:fixtureMultiReference.registryVersion,
      adapterVersion:fixtureMultiReference.registryVersion,
      inputs:[...imageManifest.inputs,{id:'reference',name:'reference',direction:'input',dataType:'material.image@1',required:true,multiple:true}],
    })
  }
  if(image?.referenceImages&&providerId==='stub'){
    const text=manifests.find(item=>item.typeId==='asset.text@1')!
    manifests.push({
      ...text,nodeSchemaVersion:2,registryVersion:canvasImageSource.registryVersion,adapterVersion:canvasImageSource.registryVersion,
      inputs:[{id:'source',name:'source',direction:'input',dataType:'text@1',required:false}],
      configSchema:{id:'asset.text@1/config/2',digest:'d0cbab2d33d5177bf12285762ccd51894b90424d317e87f741230d31ddcabb93',properties:{text:{type:'string'}}},
    })
    const base=workflowNodeRegistry.manifests.find(item=>item.typeId===canvasImageSource.type)!
    const properties={}
    manifests.push({
      ...base,typeId:canvasImageSource.type,nodeSchemaVersion:canvasImageSource.nodeSchemaVersion,
      registryVersion:canvasImageSource.registryVersion,adapterVersion:canvasImageSource.registryVersion,
      executorId:canvasImageSource.type,availability:'available',executable:true,
      inputs:[{id:'source',name:'source',direction:'input',dataType:'material.image@1',required:true}],
      configSchema:{id:'asset.image@1/config/2',digest:'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',properties},
    })
  }
  if(image?.referenceImages&&providerId==='stub'){
    manifests.push({
      typeId:canvasOutputType,nodeSchemaVersion:1,category:'output',title:'Canvas Output',
      registryVersion:canvasImageSource.registryVersion,adapterVersion:canvasImageSource.registryVersion,
      executorId:canvasOutputType,availability:'available',executable:true,capability:'reference',
      inputs:[{id:'image',name:'image',direction:'input',dataType:'material.image@1',required:true}],outputs:[],
      permissions:['canvas.write'],providerRequirement:null,errorClassification:['validation','authorization','definitive'],
      configSchema:{id:'output.canvas@1/config/1',digest:'54839a5959b4aefa3d34cea6ab06440553bee0b4e258b42a06077b369eff98a8',
        properties:{canvasId:{type:'string',required:true},strategy:{type:'string',required:true},targetId:{type:'string'},targetRevision:{type:'number'}}},
    })
  }
  // Older deployments wrote different frozen port schemas under the same identity.
  const historical=manifests.flatMap(item=>{
    if(!item.inputs.some(port=>port.id==='prompt'&&port.multiple)||item.nodeSchemaVersion!==1&&
      item.typeId!=='ai.image.generate@1')return []
    const singlePrompt=item.inputs.map(port=>{
      if(port.id!=='prompt')return port
      const single={...port,required:true}
      delete single.multiple
      return single
    })
    if(item.typeId!=='ai.image.generate@1'||item.nodeSchemaVersion!==2)
      return [{...item,inputs:singlePrompt}]
    const oldReference=singlePrompt.map(port=>port.id==='reference'?
      {id:port.id,name:port.name,direction:port.direction,dataType:port.dataType,required:true}:port)
    const alternateReference=item.inputs.map(port=>{
      if(port.id!=='reference')return port
      const {multiple,...single}=port
      return multiple?single:{...single,multiple:true}
    })
    return [{...item,inputs:oldReference},{...item,inputs:alternateReference}]
  })
  const current=manifests.filter(item=>item.typeId==='ai.text.generate@1'||
    item.typeId==='ai.image.generate@1'&&item.nodeSchemaVersion<=2).map(item=>{
    const registryVersion=item.typeId==='ai.image.generate@1'&&item.nodeSchemaVersion===2?
      `forge-workflow-d2-${providerId}-image-${image?.orderedReferences?'multiple':'single'}-v2`:
      `forge-workflow-d2-${providerId}-generation-v2`
    return {...item,registryVersion,adapterVersion:registryVersion}
  })
  const sizedImages=image?.resolutionSelection?current.filter(item=>item.typeId==='ai.image.generate@1').map(item=>{
    const registryVersion=item.registryVersion.replace(/-v2$/,'-v3')
    const properties={...item.configSchema.properties,size:{type:'string' as const}}
    return {...item,registryVersion,adapterVersion:registryVersion,
      configSchema:{id:`${registryVersion}/image/config`,digest:createHash('sha256').update(JSON.stringify(properties)).digest('hex'),properties}}
  }):[]
  manifests.unshift(...sizedImages,...current)
  // Existing definitions may still reference the immutable B01 Text Input
  // manifest. Keep that identity resolvable while binding it to the same real
  // executor as the current D2 Text Input, so enabling D2 does not strand
  // previously saved Workflows.
  const legacyTextInput = workflowNodeRegistry.manifests.find(item => item.typeId === 'asset.text@1')
  if (!legacyTextInput) throw new Error('Missing built-in Text Input manifest.')
  const legacyAliases: NodeManifest[] = [{
    ...legacyTextInput,
    availability: 'available',
    executable: true,
    executorId: legacyTextInput.typeId,
    adapterVersion: version,
    capability: 'reference',
  }]
  // Use a distinct frozen signature so an older Worker cannot dispatch a managed
  // Output Run without understanding its captured cross-Run inputs.
  const managedGenerators = [...sizedImages, ...current].filter((item) =>
    (item.typeId === 'ai.text.generate@1' && item.inputs.some(port => port.id === 'prompt' && port.multiple)) ||
    (item.typeId === 'ai.image.generate@1' && item.nodeSchemaVersion === 2 &&
      item.inputs.some(port => port.id === 'reference')))
  manifests.push(...managedGenerators.map(item => ({
    ...item,
    registryVersion: item.registryVersion + canvasOutputExecutorSuffix,
    adapterVersion: item.adapterVersion + canvasOutputExecutorSuffix,
  })))
  // Managed Canvas Outputs are real executors. Keep their frozen signatures in
  // the executable list as well as the registry so a persisted Output Run can
  // resolve and dispatch through the same D2 path as the original generator.
  const executableManifests = [...manifests, ...legacyAliases]
  const registry=createNodeRegistry([
    ...workflowNodeRegistry.manifests.filter(item => item.typeId !== 'asset.text@1'),
    ...manifests,
    ...legacyAliases,
  ])
  if(!registry.ok)throw new Error('Invalid D2 registry.')
  const makeExecutor=(manifest:NodeManifest):NodeExecutor=>({
    type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
    executorId:manifest.executorId!,executorVersion:manifest.adapterVersion!,inputSchema:manifest.inputs,outputSchema:manifest.outputs,
    async execute(context):ReturnType<NodeExecutor['execute']>{
      if(limits.projectId!==null&&context.projectId!==limits.projectId)throw new NodeExecutionError('authorization')
      const parameters=context.parameters as {text?:unknown;model?:unknown;size?:unknown}
      if(manifest.typeId===canvasOutputType)return {outputs:{}}
      if(manifest.registryVersion===assetImageSource.registryVersion){
        if(!context.readAssetImage)throw new NodeExecutionError('executor_unavailable')
        return {outputs:{image:await context.readAssetImage()}}
      }
      if(isCanvasImageSource({type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion})){
        if(!context.verifiedImageInput?.('source')||context.inputs.source===undefined)throw new NodeExecutionError('input_validation')
        return {outputs:{image:context.inputs.source}}
      }
      if(manifest.typeId==='asset.text@1'){
        const text=context.inputs.source??parameters.text
        if(typeof text!=='string'||(manifest.nodeSchemaVersion===2&&(!text.trim()||Buffer.byteLength(text)>limits.maxPromptBytes||
          context.inputs.source!==undefined&&parameters.text!==undefined)))throw new NodeExecutionError('input_validation')
        return {outputs:{text}}
      }
      if(manifest.typeId===imageToTextType){
        const image=context.verifiedImageInput?.('image')
        const {instruction}=context.parameters as {instruction?:string}
        if(!image||image.bytes.byteLength>4*1024*1024||
          !['image/png','image/jpeg','image/webp'].includes(image.mediaType)||
          (instruction!==undefined&&(typeof instruction!=='string'||Buffer.byteLength(instruction)>limits.maxPromptBytes)))
          throw new NodeExecutionError('input_validation')
        const prompt=instruction?.trim()||defaultVisionPrompt
        return {outputs:{text:(await invoke(context,prompt,image)).text}}
      }
      const input=context.inputs.prompt
      let prompt=joinWorkflowPrompts(input)
      if(manifest.typeId==='ai.image.generate@1'){
        const activeImageModel=image?((await image.resolveModel?.())??image.model):undefined
        const size=context.outputImage?.imageSize??parameters.size
        const sizeAllowed=context.outputImage?.imageSize?(activeImageModel&&image?.supportsResolutionSelection?image.supportsResolutionSelection(activeImageModel):image?.resolutionSelection):manifest.configSchema.properties.size
        if(size!==undefined&&(!sizeAllowed||!isWorkflowImageSize(size)))
          throw new NodeExecutionError('input_validation')
        const allowsMany=manifest.inputs.some(port=>port.id==='reference'&&port.multiple)
        const reference=manifest.nodeSchemaVersion===2&&!allowsMany?context.verifiedImageInput?.('reference'):undefined
        const references=allowsMany?context.verifiedImageInputs?.('reference')??[]:[]
        if(allowsMany&&(!Array.isArray(context.inputs.reference)?context.inputs.reference!==undefined:
          context.inputs.reference.length!==references.length))throw new NodeExecutionError('input_validation')
        if(!allowsMany&&context.inputs.reference!==undefined&&!reference)throw new NodeExecutionError('input_validation')
        if((manifest.nodeSchemaVersion===3&&!references.length)||references.length>fixtureMultiReference.maxImages||
          references.some(item=>!validReferenceSize(item.bytes.byteLength,item.mediaType))||
          references.reduce((total,item)=>total+item.bytes.byteLength,0)>fixtureMultiReference.maxTotalBytes)throw new NodeExecutionError('input_validation')
        if(input===undefined&&(reference||references.length))
          prompt='Create a new image inspired by the reference images. Preserve their main subjects and visual character, and blend their compatible elements into one coherent composition.'
        if(!image||!activeImageModel||parameters.model!==activeImageModel||typeof prompt!=='string'||!prompt.trim())throw new NodeExecutionError('input_validation')
        const ratioSetting=context.outputImage?.aspectRatio
        const ratio=ratioSetting===undefined?1:parseCanvasRatio(ratioSetting)
        if(ratio===null)throw new NodeExecutionError('input_validation')
        if(ratio!==1)prompt+=` Compose the subject for a centered crop at aspect ratio ${ratioSetting}.`
        if(Buffer.byteLength(prompt)>limits.maxPromptBytes)throw new NodeExecutionError('prompt_too_long')
        if(!context.reserveModelDispatch||!context.recordModelResult)throw new NodeExecutionError('executor_unavailable')
        await context.reserveModelDispatch(image.dispatchLimit,'tokenbox','image')
        if(context.signal.aborted)throw new NodeExecutionError('cancelled')
        const signal=AbortSignal.any([context.signal,AbortSignal.timeout(image.timeoutMs??600000)])
        const result=await image.generate({projectId:context.projectId,taskId:context.operationId,prompt,signal,...(size?{size}:{}),...(reference?{reference}:references.length?{references}:{})})
        if(signal.aborted)throw new NodeExecutionError('outcome_unknown')
        recordResult(context,{...result,model:result.modelId},activeImageModel)
        const b=result.bytes
        const png=b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71
        const jpeg=b[0]===255&&b[1]===216&&b[2]===255
        if((!png&&!jpeg)||b.byteLength>50*1024*1024)throw new NodeExecutionError('output_validation')
        if(ratio!==1){
          const edge=parseInt(size??workflowImageSizes[0],10)
          const bytes=await cropOutputImage(b,{
            width:Math.round(edge*Math.min(1,ratio)),height:Math.round(edge/Math.max(1,ratio)),
          },context.signal)
          return {outputs:{image:null},media:[{portId:'image',itemIndex:0,bytes,mediaType:'image/png'}]}
        }
        return {outputs:{image:null},media:[{portId:'image',itemIndex:0,bytes:b,mediaType:png?'image/png':'image/jpeg'}]}
      }
      const visionPort=manifest.inputs.find(port=>port.id==='image')
      const visionImage=visionPort&&context.inputs.image!==undefined?context.verifiedImageInput?.('image'):undefined
      if(visionPort&&context.inputs.image!==undefined&&
        (!visionImage||visionImage.bytes.byteLength<1||visionImage.bytes.byteLength>4*1024*1024||
          !['image/png','image/jpeg','image/webp'].includes(visionImage.mediaType)))throw new NodeExecutionError('input_validation')
      const imageOnly=visionImage&&input===undefined
      if(imageOnly)prompt=defaultVisionPrompt
      const activeTextModel=(await limits.resolveModel?.())??limits.model
      if(parameters.model!==activeTextModel||typeof prompt!=='string'||!prompt.trim())throw new NodeExecutionError('input_validation')
      if(Buffer.byteLength(prompt)>limits.maxPromptBytes)throw new NodeExecutionError('prompt_too_long')
      return {outputs:{text:(await invoke(context,prompt,visionImage,activeTextModel)).text}}
    },
  })
  async function invoke(context:NodeExecutionContext,prompt:string,image?:VerifiedImageInput,resolvedModel?:string){
    if(!context.reserveModelDispatch||!context.recordModelResult)throw new NodeExecutionError('executor_unavailable')
    const activeTextModel=resolvedModel??(await limits.resolveModel?.())??limits.model
    await context.reserveModelDispatch(limits.dispatchLimit,providerId,'text',limits.maxOutputTokens)
    if(context.signal.aborted)throw new NodeExecutionError('cancelled')
    const signal=AbortSignal.any([context.signal,AbortSignal.timeout(limits.timeoutMs)])
    const result=await provider.generateText({projectId:context.projectId,invocationId:context.operationId,prompt,model:activeTextModel,maxOutputTokens:limits.maxOutputTokens,signal,...(image?{image}:{})})
    if(signal.aborted)throw new NodeExecutionError('outcome_unknown')
    recordResult(context,result,activeTextModel)
    if(typeof result.text!=='string'||!result.text.trim()||Buffer.byteLength(result.text)>1024*1024||!safeNodeValue(result.text))throw new NodeExecutionError('output_validation')
    return result
  }
  return {registry:registry.value,executors:new NodeExecutorRegistry(registry.value,executableManifests.map(makeExecutor),historical.map(makeExecutor))}
}

function recordResult(context:NodeExecutionContext,result:{
  model?:string|null;requestId:string|null;usage:{inputTokens:number|null;outputTokens:number|null;totalTokens:number|null}
},fallback:string){
    const usage=Object.fromEntries(['inputTokens','outputTokens','totalTokens'].map(key=>{
      const value=result.usage?.[key as keyof typeof result.usage]
      return [key,typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null]
    }))
    context.recordModelResult!({
      model:typeof result.model==='string'&&result.model.length<=160&&safeNodeValue(result.model)?result.model:fallback,
      requestId:typeof result.requestId==='string'&&result.requestId.length<=160&&safeNodeValue(result.requestId)?result.requestId:null,
      usage,
    })
}
