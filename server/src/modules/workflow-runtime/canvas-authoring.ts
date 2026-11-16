import {workflowGenerationLimit} from './generation-policy.ts'
import {fixtureMultiReference,isMultiReferenceGenerator} from './multi-reference.ts'
import {createHash,randomUUID} from 'node:crypto'
import type {CanvasObject,WorkflowDefinitionV2,WorkflowPort} from '../../../../src/infrastructure/repository/domain.ts'
import {withWorkflowBinding,readWorkflowBinding} from '../../../../src/infrastructure/repository/workflow-binding.ts'
import type {NodeRegistry} from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import {eligibleWorkflowImages} from './canvas-image-options.ts'
import type {DbExecutor,PostgresRepositorySet} from '../../persistence/postgres.ts'
import {IdentityError} from '../identity/service.ts'
import type {ServerModeService} from '../server-mode/service.ts'
import {canvasImageSource,canvasOutputType,safeNodeValue} from './executor.ts'
import {getCanvasOutputNodes,maxCanvasOutputs,readCanvasOutputStrategy} from './canvas-projection.ts'

export async function saveCanvasWorkflow(service:ServerModeService,repos:PostgresRepositorySet,db:DbExecutor,registry:NodeRegistry,
  projectId:string,canvasId:string,actorId:string,key:string,body:Record<string,unknown>){
  const invalid=()=>new IdentityError('VALIDATION','无法保存此画布 Workflow。',422)
  const conflict=()=>new IdentityError('VALIDATION','画布或 Workflow 版本已变化，请刷新后再试。',409)
  const requestKey=JSON.stringify([actorId,canvasId,key])
  const operationName='save',receiptService='CanvasWorkflow'
  const payloadHash=createHash('sha256').update(JSON.stringify(body)).digest('hex')
  const prior=await repos.journal.findReceipt(projectId,receiptService,operationName,requestKey)
  if(prior){
    if(prior.payload_hash!==payloadHash)throw conflict()
    return prior.result_snapshot
  }
  const maxGenerators=workflowGenerationLimit()
  const {name,expectedCanvasRevision,definitionId,expectedRevision,nodes,edges,imageObjectId,imageSources,textObjectId}=body
  if(typeof name!=='string'||!name.trim()||name.length>160||!Array.isArray(nodes)||nodes.length<4||
    !Array.isArray(edges)||(definitionId!==undefined&&typeof definitionId!=='string'))
    throw invalid()
  const canvas=await service.canvas(projectId,canvasId)
  if(canvas.document.revision!==expectedCanvasRevision)throw conflict()
  const textSource=canvas.objects.find(object=>object.id===textObjectId)
  if(textObjectId!==undefined&&(!textSource||textSource.kind!=='text'||!textSource.content||typeof textSource.content!=='object'||
    Array.isArray(textSource.content)||textSource.content.container||typeof textSource.content.text!=='string'||!textSource.content.text.trim()||
    Buffer.byteLength(textSource.content.text)>1024*1024||!safeNodeValue(textSource.content.text)))throw invalid()
  const types=['asset.text@1',canvasImageSource.type,'ai.image.generate@1',canvasOutputType]
  const images=nodes.filter(node=>node?.type===canvasImageSource.type)
  const outputs=nodes.filter(node=>node?.type===canvasOutputType)
  const generators=nodes.filter(node=>node?.type==='ai.image.generate@1')
  if(generators.length>maxGenerators)throw new IdentityError('VALIDATION',`每个 Workflow 最多允许 ${maxGenerators} 个 AI Generate 节点。`,422)
  if(!generators.length||!images.length||!outputs.length||outputs.length>maxCanvasOutputs||
    nodes.length!==1+generators.length+images.length+outputs.length||
    nodes.filter(node=>node?.type==='asset.text@1').length!==1)throw invalid()
  const definitionNodes:WorkflowDefinitionV2['nodes']=nodes.map(node=>{
    const manifest=registry.resolve(node.type,node.nodeSchemaVersion,node.registryVersion)
    if(!manifest?.executable||typeof node.id!=='string'||!node.id)throw invalid()
    if(node.type!=='asset.text@1'&&node.registryVersion!==canvasImageSource.registryVersion&&!isMultiReferenceGenerator(node))throw invalid()
    return{id:node.id,type:node.type,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
      inputs:manifest.inputs as WorkflowPort[],outputs:manifest.outputs as WorkflowPort[],parameters:node.parameters}
  })
  const multi=definitionNodes.some(isMultiReferenceGenerator)
  const sourceRecords=multi?imageSources:[{nodeId:images[0].id,objectId:imageObjectId}]
  if(!Array.isArray(sourceRecords)||sourceRecords.length!==images.length||images.length>fixtureMultiReference.maxImages||(!multi&&images.length!==1)||
    multi&&imageObjectId!==undefined)throw invalid()
  const eligibleImages=new Set((await eligibleWorkflowImages(db,projectId,canvasId)).map(item=>item.objectId))
  const imageNodesByObject=new Map<string,string>()
  const usedNodes=new Set<string>()
  for(const record of sourceRecords){
    if(typeof record?.nodeId!=='string'||typeof record.objectId!=='string'||usedNodes.has(record.nodeId)||
      imageNodesByObject.has(record.objectId)||!images.some(node=>node.id===record.nodeId))throw invalid()
    const object=canvas.objects.find(object=>object.id===record.objectId)
    if(!object||object.kind!=='image'||!object.content||typeof object.content!=='object'||
      Array.isArray(object.content)||!eligibleImages.has(object.id))throw new IdentityError('VALIDATION','来源图片不可用，请重新绑定已保存的图片。',422)
    usedNodes.add(record.nodeId)
    imageNodesByObject.set(record.objectId,record.nodeId)
  }
  const textNode=definitionNodes.find(node=>node.type==='asset.text@1')!
  const textParameters=textNode.parameters as {text?:string}|undefined
  if(textSource?(textNode.nodeSchemaVersion!==2||textParameters?.text!==undefined):!textParameters?.text?.trim())throw invalid()
  const targets=new Set<string>()
  for(const output of definitionNodes.filter(node=>node.type===canvasOutputType)){
    const strategy=readCanvasOutputStrategy(output.parameters)
    if(!strategy||strategy.canvasId!==canvasId)throw invalid()
    if(strategy.strategy==='target'){
      if(targets.has(strategy.targetId)||imageNodesByObject.has(strategy.targetId))throw invalid()
      targets.add(strategy.targetId)
      if(!canvas.objects.some(object=>object.id===strategy.targetId&&object.revision===strategy.targetRevision&&
        ['image','result'].includes(object.kind)))throw conflict()
    }
  }
  const ownedInputs=new Set([...images.map(node=>node.id),textNode.id])
  if(definitionId){
    const current=await service.workflowDefinition(projectId,definitionId)
    if(!getCanvasOutputNodes(current).length||!canvas.objects.some(object=>readWorkflowBinding(object)?.workflowDefinitionId===definitionId))throw invalid()
    for(const item of current.nodes){
      if(item.type==='asset.image@1'||item.type==='asset.text@1')ownedInputs.add(item.id)
    }
  }
  const saved=await service.saveWorkflowDefinition(projectId,{id:definitionId,expectedRevision,schemaVersion:2,name:name.trim(),nodes:definitionNodes,edges})
  const placed=definitionNodes.map((node,index)=>{
    const previous=canvas.objects.find(object=>object.id===node.id)
    if(previous&&readWorkflowBinding(previous)?.workflowDefinitionId!==definitionId)throw invalid()
    const name=types.indexOf(node.type)===2&&generators.length>1
      ?`AI Generate ${generators.findIndex(item=>item.id===node.id)+1}`
      :['Text Input','Image Input','AI Generate','Canvas Output'][types.indexOf(node.type)]
    const priorContent=previous?.content
    const rename=priorContent&&typeof priorContent==='object'&&!Array.isArray(priorContent)&&
      node.type==='ai.image.generate@1'&&typeof priorContent.name==='string'&&/^AI Generate(?: [1-4])?$/.test(priorContent.name)
    const object:CanvasObject=previous?(rename?{...previous,content:{...priorContent,name}}:previous):{
      id:node.id,projectId,documentId:canvasId,kind:'text' as const,
      position:{x:80+240*(index%2),y:80+140*Math.floor(index/2)},size:{width:192,height:88},
      content:{name,text:''},references:[],
      source:{kind:'manual' as const},revision:1,
    }
    return withWorkflowBinding(object,{bindingVersion:1,workflowDefinitionId:saved.id,definitionRevision:saved.revision,nodeId:node.id})
  })
  const removed=new Set(canvas.objects.flatMap(object=>{
    const binding=readWorkflowBinding(object)
    return binding?.workflowDefinitionId===saved.id&&binding.nodeId===object.id&&
      !definitionNodes.some(node=>node.id===binding.nodeId)?[object.id]:[]
  }))
  const sourceUpdates=canvas.objects.flatMap(object=>{
    if(removed.has(object.id)||placed.some(node=>node.id===object.id))return []
    const filtered=object.references.filter(ref=>!(ref.workflowInput?.definitionId===saved.id&&ownedInputs.has(ref.workflowInput.nodeId))&&
      (!ref.objectId||!removed.has(ref.objectId)))
    const inputNodeId=imageNodesByObject.get(object.id)??(object.id===textSource?.id?textNode.id:undefined)
    if(inputNodeId)return [{...object,references:[...filtered,{
      objectId:inputNodeId,workflowInput:{definitionId:saved.id,nodeId:inputNodeId,portId:'source'},
    }]}]
    return filtered.length===object.references.length?[]:[{...object,references:filtered}]
  })
  const updated=await service.applyCanvas(projectId,canvasId,canvas.document.revision,{upsert:[...placed.map(object=>({...object,references:object.references.filter(ref=>!ref.objectId||!removed.has(ref.objectId))})),...sourceUpdates],deleteIds:[...removed],projectionTargets:outputs.length>1?targets:undefined})
  const resultSnapshot={definition:saved,canvas:updated}
  await repos.journal.recordReceipt(projectId,{id:randomUUID(),service:receiptService,operationName,idempotencyKey:requestKey,
    payloadHash,actorId,resultSnapshot,committedAt:new Date().toISOString()})
  return resultSnapshot
}
