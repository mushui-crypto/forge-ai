import {generationMedia,workflowGenerationLimit} from './generation-policy.ts'
import {fixtureMultiReference,isMultiReferenceGenerator} from './multi-reference.ts'
import {createHash,randomUUID} from 'node:crypto'
import type {CanvasObject,WorkflowDefinitionV2,WorkflowPort} from '../../../../src/infrastructure/repository/domain.ts'
import {withWorkflowBinding,readWorkflowBinding} from '../../../../src/infrastructure/repository/workflow-binding.ts'
import {readWorkflowDefinition,resolveWorkflowDependencies} from '../../../../src/infrastructure/repository/workflow-graph.ts'
import type {NodeRegistry} from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import {eligibleWorkflowImages} from './canvas-image-options.ts'
import type {DbExecutor,PostgresRepositorySet} from '../../persistence/postgres.ts'
import {IdentityError} from '../identity/service.ts'
import type {ServerModeService} from '../server-mode/service.ts'
import {canvasImageSource,canvasOutputType,isCanvasOutputGenerator,safeNodeValue} from './executor.ts'
import {getCanvasOutputNodes,maxCanvasOutputs,readCanvasOutputStrategy} from './canvas-projection.ts'
import {CanvasOutputRepository,requireProjectCanvasOutput} from './canvas-output-repository.ts'

type CanvasPlacementBox = {position: {x: number; y: number}; size: {width: number; height: number}}

const boxesOverlap = (a: {x: number; y: number; width: number; height: number}, b: CanvasPlacementBox, gap: number) =>
  a.x < b.position.x + b.size.width + gap && a.x + a.width + gap > b.position.x &&
  a.y < b.position.y + b.size.height + gap && a.y + a.height + gap > b.position.y

/** Find a deterministic open slot around a requested canvas position. */
export function findFreeCanvasPosition(occupied: readonly CanvasPlacementBox[], requested: {x: number; y: number},
  size: {width: number; height: number}, gap = 32, verticalStep = size.height + gap) {
  const stepX = size.width + gap
  const stepY = Math.max(size.height + gap, verticalStep)
  for (let ring = 0; ring < 128; ring += 1) {
    const offsets = ring === 0 ? [[0, 0]] : [[0, ring], [ring, 0], [-ring, 0], [ring, ring], [-ring, ring], [ring, -ring], [-ring, -ring]]
    for (const [column, row] of offsets) {
      const candidate = {x: Math.round(requested.x + column * stepX), y: Math.round(requested.y + row * stepY)}
      if (!occupied.some(box => boxesOverlap({...candidate, ...size}, box, gap))) return candidate
    }
  }
  return {x: Math.round(requested.x), y: Math.round(requested.y + 128 * stepY)}
}

export async function saveCanvasWorkflow(service:ServerModeService,repos:PostgresRepositorySet,db:DbExecutor,registry:NodeRegistry,
  projectId:string,canvasId:string,actorId:string,key:string,body:Record<string,unknown>,position?:{x:number;y:number}){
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
  const prompts=nodes.filter(node=>node?.type==='asset.text@1')
  if(!generators.length||!outputs.length||outputs.length>maxCanvasOutputs||
    !prompts.length||nodes.length!==prompts.length+generators.length+images.length+outputs.length)throw invalid()
  const previousDefinition=typeof definitionId==='string'?await service.workflowDefinition(projectId,definitionId):null
  const priorOutputs=previousDefinition?getCanvasOutputNodes(previousDefinition):[]
  if(previousDefinition&&(!priorOutputs.length||!canvas.objects.some(object=>readWorkflowBinding(object)?.workflowDefinitionId===definitionId)))throw invalid()
  const priorOutputNames=new Map(priorOutputs.map(node=>[node.id,node.name]))
  const definitionNodes:WorkflowDefinitionV2['nodes']=nodes.map(node=>{
    const manifest=registry.resolve(node.type,node.nodeSchemaVersion,node.registryVersion)
    if(!manifest?.executable||typeof node.id!=='string'||!node.id)throw invalid()
    if(node.type!=='asset.text@1'&&node.registryVersion!==canvasImageSource.registryVersion&&!isMultiReferenceGenerator(node))throw invalid()
    let outputName:string|undefined
    if(node.type===canvasOutputType){
      const candidate:unknown=node.name
      if(candidate===undefined)outputName=priorOutputNames.get(node.id)
      else{
        if(typeof candidate!=='string')throw invalid()
        outputName=candidate.trim()
        if(outputName.length>160||!safeNodeValue(outputName))throw invalid()
      }
    }
    return{id:node.id,type:node.type,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
      inputs:manifest.inputs as WorkflowPort[],outputs:manifest.outputs as WorkflowPort[],parameters:node.parameters,
      ...(outputName?{name:outputName}:{})}
  })
  const multi=definitionNodes.some(isMultiReferenceGenerator)
  const sourceRecords=multi?imageSources:images.length?[{nodeId:images[0]!.id,objectId:imageObjectId}]:[]
  if(!Array.isArray(sourceRecords)||sourceRecords.length!==images.length||images.length>fixtureMultiReference.maxImages||(!multi&&images.length>1)||
    (multi||!images.length)&&imageObjectId!==undefined)throw invalid()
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
  for(const node of prompts.slice(1)){
    const value=node.parameters?.text
    if(typeof value!=='string'||!value.trim()||!safeNodeValue(value))throw invalid()
  }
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
  const ownedInputs=new Set([...images.map(node=>node.id),...prompts.map(node=>node.id)])
  for(const item of previousDefinition?.nodes??[]){
    if(item.type==='asset.image@1'||item.type==='asset.text@1')ownedInputs.add(item.id)
  }
  const saved=await service.saveWorkflowDefinition(projectId,{id:definitionId,expectedRevision,schemaVersion:2,name:name.trim(),nodes:definitionNodes,edges,
    ...(Object.hasOwn(body,'workflowOutputs')?{workflowOutputs:body.workflowOutputs}:{})})
  const dependencies=resolveWorkflowDependencies(saved,registry)
  if(!dependencies.ok)throw invalid()
  const {order,upstream,downstream}=dependencies.value
  const columns=new Map<string,number>(),remaining=new Map<string,number>()
  for(const id of order){
    columns.set(id,Math.max(0,...upstream[id]!.map(parent=>(columns.get(parent)??0)+1)))
  }
  for(const id of order.slice().reverse()){
    remaining.set(id,Math.max(0,...downstream[id]!.map(child=>(remaining.get(child)??0)+1)))
  }
  const lanes=new Map<number,number>()
  const positions=new Map<string,{x:number;y:number}>()
  const placedObjects=new Map(canvas.objects.map(object=>[object.id,object]))
  const layoutOrder=definitionNodes.slice().sort((a,b)=>(remaining.get(b.id)??0)-(remaining.get(a.id)??0))
  const spacing=272,width=192,height=88,laneHeight=144
  const occupied:CanvasPlacementBox[]=[...canvas.objects]
  const origin=position?.x??80
  const right=origin+spacing*Math.max(0,...columns.values())+width
  const baseline=definitionId?80:position?.y??occupied.reduce((y,object)=>
    object.position.x<right+24&&object.position.x+object.size.width>origin-24
      ?Math.max(y,object.position.y+object.size.height+48):y,80)
  for(const node of layoutOrder){
    const column=columns.get(node.id)!
    const lane=lanes.get(column)??0
    const requested={x:origin+spacing*column,y:baseline+lane*laneHeight}
    const candidate=placedObjects.has(node.id)?requested:findFreeCanvasPosition(occupied,requested,{width,height},24,laneHeight)
    positions.set(node.id,candidate)
    lanes.set(column,lane+1)
    if(!placedObjects.has(node.id))occupied.push({position:candidate,size:{width,height}})
  }
  const placed=definitionNodes.map(node=>{
    const previous=placedObjects.get(node.id)
    if(previous&&readWorkflowBinding(previous)?.workflowDefinitionId!==definitionId)throw invalid()
    const name=node.type===canvasOutputType?node.name||'Output':types.indexOf(node.type)===2&&generators.length>1
      ?`AI Generate ${generators.findIndex(item=>item.id===node.id)+1}`
      :['Text Input','Image Input','AI Generate'][types.indexOf(node.type)]
    const priorContent=previous?.content
    const rename=priorContent&&typeof priorContent==='object'&&!Array.isArray(priorContent)&&(
      node.type==='ai.image.generate@1'&&typeof priorContent.name==='string'&&/^AI Generate(?: [1-4])?$/.test(priorContent.name)||
      node.type===canvasOutputType&&(!priorContent.name||priorContent.name==='Canvas Output'||priorContent.name==='Output'||
        priorContent.name===priorOutputNames.get(node.id)))
    const object:CanvasObject=previous?(rename?{...previous,content:{...priorContent,name}}:previous):{
      id:node.id,projectId,documentId:canvasId,kind:'text' as const,
      position:positions.get(node.id)!,size:{width,height},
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


export async function copyCanvasOutputWorkflow(service:ServerModeService,repos:PostgresRepositorySet,db:DbExecutor,registry:NodeRegistry,
  definition:WorkflowDefinitionV2,canvas:Awaited<ReturnType<ServerModeService['canvas']>>,actorId:string,key:string,name:string,position?:{x:number;y:number}){
  const {id:canvasId,revision:expectedCanvasRevision}=canvas.document
  if(!getCanvasOutputNodes(definition).every(node=>readCanvasOutputStrategy(node.parameters)?.canvasId===canvasId))
    throw new IdentityError('VALIDATION','请在此 Workflow 的来源画布上复制。',422)
  const ids=new Map(definition.nodes.map(node=>[node.id,randomUUID()]))
  const sources=new Map(canvas.objects.flatMap(object=>object.references.flatMap(ref=>
    ref.workflowInput?.definitionId===definition.id?[[ref.workflowInput.nodeId,object.id] as const]:[])))
  const imageSources=definition.nodes.filter(node=>node.type===canvasImageSource.type)
    .map(node=>({nodeId:ids.get(node.id)!,objectId:sources.get(node.id)}))
  const textNode=definition.nodes.find(node=>node.type==='asset.text@1')
  const textObjectId=textNode?sources.get(textNode.id):undefined
  const multi=definition.nodes.some(isMultiReferenceGenerator)
  const nodes=definition.nodes.map(node=>{
    const strategy=node.type===canvasOutputType?readCanvasOutputStrategy(node.parameters):null
    return {...node,id:ids.get(node.id)!,parameters:strategy?.strategy==='target'?{canvasId,strategy:'auto'}:node.parameters}
  })
  const edges=definition.edges.map(edge=>({...edge,from:{...edge.from,nodeId:ids.get(edge.from.nodeId)!},
    to:{...edge.to,nodeId:ids.get(edge.to.nodeId)!}}))
  return saveCanvasWorkflow(service,repos,db,registry,definition.projectId,canvasId,actorId,key,{
    name,expectedCanvasRevision,nodes,edges,textObjectId,
    ...(definition.workflowOutputs&&{workflowOutputs:definition.workflowOutputs.map(output=>({...output,nodeId:ids.get(output.nodeId)!}))}),
    ...(multi?{imageSources}:{imageObjectId:imageSources[0]?.objectId}),
  },position)
}

export async function initializeBoundCanvasOutput(instances:CanvasOutputRepository,definition:WorkflowDefinitionV2,
  node:WorkflowDefinitionV2['nodes'][number],objectId:string){
  if(!isCanvasOutputGenerator(node))return
  const existing=await instances.findByNode(definition.id,node.id)
  if(existing){
    if(existing.objectId!==objectId)throw new IdentityError('VALIDATION','Output 的画布绑定已变化。',409)
    return existing
  }
  const generationType=generationMedia(node.type)!
  const dataType=generationType==='image'?'material.image@1':'text@1'
  const resultPort=node.outputs.find(port=>port.direction==='output'&&port.dataType===dataType)
  if(!resultPort)throw new IdentityError('VALIDATION','Output 缺少符合生成类型的结果端口。',422)
  return instances.create({id:randomUUID(),objectId,definitionId:definition.id,definitionRevision:definition.revision,
    nodeId:node.id,resultPortId:resultPort.id,generationType})
}

export async function placeImageWorkflow(service:ServerModeService,db:DbExecutor,registry:NodeRegistry,
  projectId:string,definition:WorkflowDefinitionV2,canvasId?:string,previousRevision?:number,expectedCanvasRevision?:unknown,
  placement?:{position?:{x:number;y:number};reuseLegacyDefinition?:boolean;allowInputOnly?:boolean;cloneInputReferences?:{from:string;to:string}}){
  const outputs=getCanvasOutputNodes(definition)
  const managed=definition.nodes.filter(isCanvasOutputGenerator)
  const localLegacyPlacement=placement?.reuseLegacyDefinition&&canvasId!==undefined&&
    outputs.every(node=>readCanvasOutputStrategy(node.parameters)?.canvasId===canvasId)
  const inputOnly=placement?.allowInputOnly&&definition.nodes.every(node=>!node.inputs.length&&['asset.text@1','asset.image@1'].includes(node.type))
  if(((!placement||placement.allowInputOnly)&&!inputOnly&&!definition.nodes.some(node=>generationMedia(node.type)))||
    (outputs.length&&(!localLegacyPlacement||managed.length)))
    throw new IdentityError('VALIDATION','此 Workflow 无法自动放到画布。',422)
  const graph=resolveWorkflowDependencies(definition,registry)
  if(!graph.ok)throw new IdentityError('VALIDATION','Workflow 连线无效。',422)
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,'place-image-workflow'])
  const documentId=canvasId??((await service.listCanvases(projectId))[0]??await service.createCanvas(projectId)).id
  await db.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,documentId])
  if(managed.length)await requireProjectCanvasOutput(db,projectId,documentId)
  const canvas=await service.canvas(projectId,documentId)
  if(canvasId!==undefined&&(previousRevision===undefined||expectedCanvasRevision!==undefined)&&canvas.document.revision!==expectedCanvasRevision)
    throw new IdentityError('VALIDATION','画布已更新。请刷新后重试。',409)
  const {order,upstream,downstream}=graph.value
  const columns=new Map<string,number>()
  for(const id of order)columns.set(id,Math.max(0,...upstream[id]!.map(parent=>(columns.get(parent)??0)+1)))
  const bound=new Map<string,CanvasObject>()
  for(const object of canvas.objects){
    const binding=readWorkflowBinding(object)
    if(binding?.workflowDefinitionId!==definition.id)continue
    if(binding.definitionRevision!==previousRevision||bound.has(binding.nodeId)||
      (expectedCanvasRevision===undefined&&!definition.nodes.some(node=>node.id===binding.nodeId)))
      throw new IdentityError('VALIDATION','画布绑定已变化。请刷新后重试。',409)
    bound.set(binding.nodeId,object)
  }
  if(previousRevision&&!bound.size)throw new IdentityError('VALIDATION','画布绑定已变化。请刷新后重试。',409)
  const previousDefinition=previousRevision?await service.workflowDefinition(projectId,definition.id,previousRevision):undefined
  const parsedPrevious=previousDefinition?readWorkflowDefinition(previousDefinition,registry):undefined
  const previousNodes=new Map(parsedPrevious?.ok?parsedPrevious.value.definition.nodes.map(node=>[node.id,node]):[])
  const defaultTitle=(node:WorkflowDefinitionV2['nodes'][number])=>node.type===canvasOutputType?'Output':
    node.type==='ai.image.generate@1'?'生成图片':generationMedia(node.type)==='text'?'生成文本':
      node.type==='asset.text@1'?'文本输入':registry.resolve(node.type,node.nodeSchemaVersion,node.registryVersion)?.title??node.type
  const position=placement?.position
  const width=224,height=96,spacing=304,lane=288
  const baseline=bound.size?Math.min(...[...bound.values()].map(object=>object.position.y)):
    position?.y??canvas.objects.reduce((y,object)=>Math.max(y,object.position.y+object.size.height+64),80)
  const origin=bound.size?Math.min(...[...bound].map(([id,object])=>object.position.x-(columns.get(id)??0)*spacing)):position?.x??80
  const occupied=canvas.objects.slice()
  // Updating a graph must not restore nodes the user removed from this canvas.
  // Place only newly authored nodes and refresh bindings for surviving objects.
  const layoutOrder=definition.nodes.filter(node=>bound.has(node.id)||!previousNodes.has(node.id))
    .sort((a,b)=>downstream[b.id]!.length-downstream[a.id]!.length)
  const upsert=layoutOrder.map(node=>{
    let object=bound.get(node.id)
    const title=node.name?.trim()||defaultTitle(node)
    if(!object){
      const params=node.parameters
      const prompt=node.type==='asset.text@1'&&params&&typeof params==='object'&&'text' in params&&typeof params.text==='string'?params.text:''
      const x=origin+columns.get(node.id)!*spacing
      const position=findFreeCanvasPosition(occupied,{x,y:baseline},{width,height},32,lane)
      object={id:randomUUID(),projectId,documentId,kind:'text',position,size:{width,height},
        content:{name:title,text:prompt||title,textMode:'canvas',textSizing:'auto-height'},
        references:[],source:{kind:'manual'},revision:1}
      occupied.push(object)
    }
    const previousNode=previousNodes.get(node.id)
    const content=object.content
    if(previousNode&&content&&typeof content==='object'&&!Array.isArray(content)&&
      (node.name?.trim()!==previousNode.name?.trim()||content.name===defaultTitle(previousNode)||content.name===previousNode.name)){
      // Repair legacy generic names, but preserve an independently renamed layer
      // when the Workflow name was not edited. Never replace user text/results.
      object={...object,content:{...content,name:title,
        ...(generationMedia(node.type)&&content.text===content.name&&!content.workflowOutput?{text:title}:{})}}
    }
    if(previousRevision&&expectedCanvasRevision!==undefined&&node.type==='asset.text@1'&&object.content&&typeof object.content==='object'&&!Array.isArray(object.content)){
      const params=node.parameters
      if(params&&typeof params==='object'&&'text' in params&&typeof params.text==='string'){
        object={...object,content:{...object.content,text:params.text}}
      }
    }
    return withWorkflowBinding(object,{bindingVersion:1,workflowDefinitionId:definition.id,definitionRevision:definition.revision,nodeId:node.id})
  })
  const removed=[...bound].filter(([id])=>!definition.nodes.some(node=>node.id===id)).map(([,object])=>withWorkflowBinding(object,null))
  const clone=placement?.cloneInputReferences
  const clonedTarget=clone&&upsert.find(object=>readWorkflowBinding(object)?.nodeId===clone.to)
  if(clone&&clonedTarget){
    const upsertById=new Map(upsert.map(object=>[object.id,object]))
    for(const object of canvas.objects){
      const copies=object.references.flatMap(reference=>{
        const input=reference.workflowInput
        if(input?.definitionId!==definition.id||input.nodeId!==clone.from)return []
        return [{...reference,objectId:clonedTarget.id,workflowInput:{...input,nodeId:clone.to}}]
      })
      if(!copies.length)continue
      const current=upsertById.get(object.id)??object
      upsertById.set(object.id,{...current,references:[...current.references,...copies]})
    }
    upsert.splice(0,upsert.length,...upsertById.values())
  }
  const canvasObjectIds=new Set(canvas.document.objectIds)
  await service.applyCanvas(projectId,documentId,canvas.document.revision,{upsert:[...upsert,...removed],deleteIds:[],
    objectIds:[...canvas.document.objectIds,...upsert.filter(object=>!canvasObjectIds.has(object.id)).map(object=>object.id)]})
  if(managed.length){
    const instances=new CanvasOutputRepository(db,projectId,documentId)
    const objectIds=new Map(upsert.map(object=>[readWorkflowBinding(object)!.nodeId,object.id]))
    for(const node of managed){
      const objectId=objectIds.get(node.id)
      if(objectId)await initializeBoundCanvasOutput(instances,definition,node,objectId)
    }
  }
  return documentId
}
