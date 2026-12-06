import type { WorkflowImageSize } from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import type { WorkflowDefinitionV2, WorkflowPort } from '../../../../src/infrastructure/repository/domain.ts'
import type { DbExecutor } from '../../persistence/postgres.ts'
import { findAssetImage, isAssetImageSource } from './asset-image-source.ts'
import { CanvasExecutionGuardError } from './canvas-binding.ts'
import { captureCanvasInputs, type CanvasInput } from './canvas-inputs.ts'
import { isCanvasImageSource, NodeExecutionError, safeNodeValue, validatePortValues, type PortValues } from './executor.ts'
import { fixtureMultiReference, validReferenceSize } from './multi-reference.ts'
import { committedInlineText, outputDigest } from './outputs.ts'

export type CanvasOutputSelection = {instanceId:string; nodeId:string; executionId:string; outputId:string}
type SelectedByNode = (nodeId:string)=>Promise<CanvasOutputSelection|null>
type FrozenImage = {kind:'material'; materialId:string; sha256:string; byteLength:number; mediaType:string; simulation:boolean}
type FrozenOutputSource = CanvasOutputSelection & { kind:'output'|'historical_output'; nodeRunId:string; attempt:number; portId:string; itemIndex:number; valueDigest:string; simulation:boolean
}
type FrozenSource =
  | {kind:'instruction'}
  | {kind:'definition'; nodeId:string; portId:string; definitionRevision:number}
  | {kind:'asset'; nodeId:string; portId:string; assetId:string; versionId:string; definitionRevision:number}
  | {kind:'canvas'; objectId:string; objectRevision:number}
  | FrozenOutputSource
export type FrozenOutputInput = {portId:string; target_port_id:string; port_order:number; edgeId?:string; edge_binding?:{edge_id:string; source_port_id:string}; value:string|FrozenImage; source:FrozenSource}
export type CanvasOutputExecutionV1 = {
  aspectRatio?: string; imageSize?: WorkflowImageSize
  version:1; canvasId:string; instanceId:string; nodeId:string; resultPortId:string; generationType:'text'|'image'; selectionRevision:number
  /** The frozen Workflow revision makes historical Input provenance readable without replaying the run. */
  definitionRevision?:number
  requestedByInstanceId?:string; action?:'generate'|'iterate'|'branch'; baseResult?:{executionId:string;outputId:string}
  keepSelection?:boolean; instructionEdgeIds?:string[]; inputs:FrozenOutputInput[]
}

export type CanvasOutputInputSummary = {
  portId:string
  sourceKind:'instruction'|'definition'|'asset'|'canvas'|'output'
  sourceLabel:string
  revision:number|null
  detail?:string
}

export type CanvasOutputVersionSource = {
  inputRevision:number|null
  action:'generate'|'iterate'|'branch'|null
  baseResult?:{executionId:string;outputId:string}
  instructionCount:number
  inputs:CanvasOutputInputSummary[]
}

const shortId=(value:string)=>value.length>12?`${value.slice(0,8)}…${value.slice(-3)}`:value
const textPreview=(value:string)=>{
  const compact=value.replace(/\s+/g,' ').trim()
  return compact.length>96?`${compact.slice(0,93)}…`:compact
}

/** Converts frozen execution data into a safe, compact provenance summary for Output history. */
export function canvasOutputVersionSource(snapshot:CanvasOutputExecutionV1|undefined, fallbackRevision:number|null):CanvasOutputVersionSource|null {
  if(!snapshot)return null
  const inputs=snapshot.inputs.map(input=>{
    const source=input.source
    if(source.kind==='instruction')return {portId:input.portId,sourceKind:source.kind,sourceLabel:'迭代提示词',revision:null,detail:typeof input.value==='string'?textPreview(input.value):undefined}
    if(source.kind==='definition')return {portId:input.portId,sourceKind:source.kind,sourceLabel:`Input 节点 ${shortId(source.nodeId)}`,revision:source.definitionRevision,detail:typeof input.value==='string'?textPreview(input.value):undefined}
    if(source.kind==='asset')return {portId:input.portId,sourceKind:source.kind,sourceLabel:`资产 ${shortId(source.assetId)}`,revision:source.definitionRevision,detail:`资产版本 ${source.versionId}`}
    if(source.kind==='canvas')return {portId:input.portId,sourceKind:source.kind,sourceLabel:`画布对象 ${shortId(source.objectId)}`,revision:source.objectRevision}
    return {portId:input.portId,sourceKind:source.kind==='historical_output'?'output':source.kind,sourceLabel:`Output 节点 ${shortId(source.nodeId)}`,revision:null,detail:`结果 ${shortId(source.executionId)} · ${shortId(source.outputId)}`}
  })
  return {inputRevision:snapshot.definitionRevision??fallbackRevision,action:snapshot.action??'generate',
    ...(snapshot.baseResult&&{baseResult:snapshot.baseResult}),instructionCount:(snapshot.instructionEdgeIds?.length??0)+snapshot.inputs.filter(input=>input.source.kind==='instruction').length,inputs}
}

type SlotRow = {
  node_run_id:string; attempt:number; port_id:string; item_index:number; data_type:string; value_digest:string; simulation:boolean
  material_id:string|null; sha256:string|null; byte_length:string|null; media_type:string|null
  storage_key:string|null; storage_state:string|null; material_sha:string|null; size_bytes:string|null; material_type:string|null
  outputs:Record<string,unknown>|null; binding:{manifest?:{outputs?:{id:string; dataType?:string; multiple?:boolean}[]}}|null
}

async function readSelectedSlot(db:DbExecutor,projectId:string,canvasId:string,definitionId:string,selected:CanvasOutputSelection){
  return (await db.query<SlotRow>(`
    SELECT s.node_run_id,s.attempt,s.port_id,s.item_index,s.data_type,s.value_digest,s.simulation,
      s.material_id,s.sha256,s.byte_length,s.media_type,m.storage_key,m.payload->>'storageState' storage_state,
      m.sha256 material_sha,m.size_bytes,m.payload->>'mediaType' material_type,a.outputs,a.binding
    FROM workflow_output_slots s
    JOIN workflow_executions e ON (e.project_id,e.id)=(s.project_id,s.execution_id) AND e.status='succeeded'
    JOIN workflow_node_runs n ON (n.project_id,n.execution_id,n.id)=(s.project_id,s.execution_id,s.node_run_id)
    JOIN workflow_node_attempts a ON (a.project_id,a.execution_id,a.node_run_id,a.attempt)=
      (s.project_id,s.execution_id,s.node_run_id,s.attempt) AND a.state='succeeded'
    LEFT JOIN material_metadata m ON (m.project_id,m.material_id)=(s.project_id,s.material_id)
    WHERE (s.project_id,s.execution_id,s.output_id)=($1,$2,$3) AND n.node_id=$4 AND e.workflow_definition_id=$5
      AND EXISTS (
        SELECT 1 FROM workflow_canvas_output_results h
        JOIN workflow_canvas_outputs o ON (o.project_id,o.canvas_id,o.id)=(h.project_id,h.canvas_id,h.instance_id)
        WHERE (h.project_id,h.execution_id,h.output_id)=(s.project_id,s.execution_id,s.output_id)
          AND h.canvas_id=$6 AND h.instance_id=$7 AND o.node_id=n.node_id AND o.definition_id=e.workflow_definition_id
      )
    `,[projectId,selected.executionId,selected.outputId,selected.nodeId,definitionId,canvasId,selected.instanceId])).rows[0]
}

function imageFromSlot(row:SlotRow):FrozenImage|undefined{
  const {material_id:materialId,sha256,media_type:mediaType}=row
  const byteLength=Number(row.byte_length)
  if(row.data_type!=='material.image@1'||!materialId||!sha256||!mediaType||!row.storage_key||
    !row.storage_state||!['verified','referenced'].includes(row.storage_state)||row.material_sha!==sha256||
    Number(row.size_bytes)!==byteLength||row.material_type!==mediaType||!Number.isSafeInteger(byteLength)||
    byteLength<1||byteLength>50*1024*1024) return
  const value={kind:'material' as const,materialId,sha256}
  const port=row.binding?.manifest?.outputs?.find(item=>item.id===row.port_id)
  const raw=row.outputs?.[row.port_id]
  const item=port?.multiple?(Array.isArray(raw)?raw[row.item_index]:undefined):row.item_index===0?raw:undefined
  if(port?.dataType!==row.data_type||!safeNodeValue(item)||
    outputDigest(item)!==row.value_digest||outputDigest(value)!==row.value_digest)return
  return {...value, byteLength, mediaType, simulation:row.simulation}
}

const badInput=(message:string):never=>{throw new CanvasExecutionGuardError(422,'INVALID_CANVAS_INPUT',message)}

export function validateFrozenOutputInput(input: FrozenOutputInput): void {
  if (input.target_port_id !== input.portId || !Number.isSafeInteger(input.port_order) || input.port_order < 0) throw new NodeExecutionError('input_validation')
  if (input.edge_binding && input.edge_binding.edge_id !== input.edgeId) throw new NodeExecutionError('input_validation')
  if (input.source.kind === 'output' || input.source.kind === 'historical_output') {
    if (!input.source.executionId || !input.source.outputId || !input.source.portId) throw new NodeExecutionError('input_validation')
  }
}

export function frozenOutputValues(ports:readonly WorkflowPort[],frozen:readonly FrozenOutputInput[]):PortValues{
  const values:PortValues={}
  for(const frozenInput of frozen){
    const {portId,value}=frozenInput
    validateFrozenOutputInput(frozenInput)
    const port=ports.find(item=>item.id===portId)
    if(!port)throw new NodeExecutionError('input_validation')
    if(port.multiple){
      const current=values[portId]??[]
      if(!Array.isArray(current))throw new NodeExecutionError('input_validation')
      values[portId]=[...current,value]
    }else{
      if(Object.hasOwn(values,portId))throw new NodeExecutionError('input_validation')
      values[portId]=value
    }
  }
  validatePortValues(ports,values,'input_validation')
  return values
}

type FreezeCommand = {
  projectId:string; canvasId:string; graph:WorkflowDefinitionV2; targetNodeId:string; selectedByNode:SelectedByNode
  mode?:{base:CanvasOutputSelection; instructionEdgeIds:readonly string[]; baseEdgeId?:string; instruction?:string}
}

/** Resolve logical data edges in definition order or the explicit continuation order inside the submission lock. */
export async function freezeCanvasOutputInputs(db:DbExecutor,command:FreezeCommand):Promise<FrozenOutputInput[]>{
  const {projectId,canvasId,graph,targetNodeId,selectedByNode,mode}=command
  const target=graph.nodes.find(node=>node.id===targetNodeId)
  if(graph.projectId!==projectId||!target)return badInput('找不到 Output 的生成节点。')
  const incoming=graph.edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===targetNodeId)
  const wanted=mode?.instructionEdgeIds
  if(wanted&&(!wanted.length&&!mode?.instruction||new Set(wanted).size!==wanted.length||wanted.includes(mode?.baseEdgeId??'')))return badInput('请选择有效的修改来源。')
  const edges=wanted?wanted.map(id=>incoming.find(edge=>edge.id===id)??badInput('修改来源连线已失效。')):incoming
  if(edges.length>100)return badInput('单次运行最多支持 100 条输入连线。')
  const canvasNodes=graph.nodes.filter(node=>edges.some(edge=>edge.from.nodeId===node.id)&&
    node.inputs.some(port=>port.id==='source')&&(node.type==='asset.text@1'||isCanvasImageSource(node))).map(node=>node.id)
  if(!mode)canvasNodes.push(targetNodeId)
  const canvasInputs=canvasNodes.length?await captureCanvasInputs(db,projectId,canvasId,graph,canvasNodes,true):[]
  const inputs:FrozenOutputInput[]=[]
  const fromCanvas=async(input:CanvasInput,portId:string):Promise<FrozenOutputInput>=>{
    const {rows:[row]}=await db.query<{revision:number}>(
      'SELECT revision FROM canvas_objects WHERE project_id=$1 AND document_id=$2 AND id=$3',[projectId,canvasId,input.objectId])
    if(!row)return badInput('来源图层已不存在。')
    return {portId,target_port_id:portId,port_order:0,value:input.value,source:{kind:'canvas',objectId:input.objectId,objectRevision:row.revision}}
  }
  async function fromOutput(selected:CanvasOutputSelection,port:WorkflowPort,edgeId?:string,sourcePortId?:string):Promise<FrozenOutputInput>{
    const slot=await readSelectedSlot(db,projectId,canvasId,graph.id,selected)
    if(!slot||slot.data_type!==port.dataType||(sourcePortId!==undefined&&slot.port_id!==sourcePortId))return badInput('所选上游结果不可用或与输入端口类型不匹配。')
    const value=slot.data_type==='text@1'?committedInlineText(slot):imageFromSlot(slot)
    if(value===undefined||(typeof value==='string'&&!value.trim()))return badInput('所选上游结果内容不可用。')
    const source:FrozenOutputSource={kind:'output',...selected,nodeRunId:slot.node_run_id,attempt:slot.attempt,
      portId:slot.port_id,itemIndex:slot.item_index,valueDigest:slot.value_digest,simulation:slot.simulation}
    return {portId:port.id,target_port_id:port.id,port_order:0,...(edgeId?{edgeId,edge_binding:{edge_id:edgeId,source_port_id:source.portId}}:{}),value,source}
  }
  if(mode){
    const baselinePort=target.type==='ai.image.generate@1'?'reference':'prompt'
    const port=target.inputs.find(item=>item.id===baselinePort)
    if(!port)return badInput('当前生成能力不能接收基准结果。')
    const edge=mode.baseEdgeId?incoming.find(item=>item.id===mode.baseEdgeId):undefined
    if(mode.baseEdgeId&&(!edge||edge.from.nodeId!==mode.base.nodeId||edge.to.portId!==port.id||!edge.from.portId))
      return badInput('分支的基准结果连线已失效。')
    inputs.push(await fromOutput(mode.base,port,edge?.id,edge?.from.portId??undefined))
    if(mode.instruction)inputs.push({portId:'prompt',target_port_id:'prompt',port_order:0,value:mode.instruction,source:{kind:'instruction'}})
  }
  for(const edge of edges){
    const node=graph.nodes.find(item=>item.id===edge.from.nodeId)
    const port=target.inputs.find(item=>item.id===edge.to.portId)
    const sourcePort=node?.outputs.find(item=>item.id===edge.from.portId)
    if(!node||!port||!sourcePort||sourcePort.dataType!==port.dataType||sourcePort.multiple)
      return badInput('输入连线的类型或基数不兼容。')
    const parameters=node.parameters as {text?:unknown; assetId?:string; versionId?:string}|null
    const external=canvasInputs.find(input=>input.nodeId===node.id&&input.portId==='source')
    let frozen:FrozenOutputInput
    if(node.type==='asset.text@1'&&sourcePort.dataType==='text@1'){
      if(external){
        if(parameters?.text!==undefined)return badInput('文本输入同时配置了固定值和画布来源。')
        frozen=await fromCanvas(external,port.id)
      }else{
        const value=parameters?.text
        if(typeof value!=='string'||!value.trim()||Buffer.byteLength(value)>1024*1024||!safeNodeValue(value))
          return badInput('文本输入为空或无效。')
        frozen={portId:port.id,target_port_id:port.id,port_order:inputs.filter(item=>item.target_port_id===port.id).length,value,source:{kind:'definition',nodeId:node.id,portId:sourcePort.id,definitionRevision:graph.revision}}
      }
    }else if(isAssetImageSource(node)&&sourcePort.dataType==='material.image@1'){
      const image=await findAssetImage(db,projectId,parameters)
      if(!image||!parameters?.assetId||!parameters.versionId)return badInput('项目中的图片资产版本不可用。')
      frozen={portId:port.id,target_port_id:port.id,port_order:inputs.filter(item=>item.target_port_id===port.id).length,value:{...image.ref,kind:'material',byteLength:image.size,mediaType:image.mediaType,simulation:false},
        source:{kind:'asset',nodeId:node.id,portId:sourcePort.id,assetId:parameters.assetId,versionId:parameters.versionId,definitionRevision:graph.revision}}
    }else if(isCanvasImageSource(node)&&external){
      frozen=await fromCanvas(external,port.id)
    }else{
      const selected=await selectedByNode(node.id)
      if(!selected||selected.nodeId!==node.id)return badInput('请先生成并选择上游 Output 的结果。')
      frozen=await fromOutput(selected,port,edge.id,sourcePort.id)
    }
    inputs.push({...frozen,edgeId:edge.id,edge_binding:{edge_id:edge.id,source_port_id:sourcePort.id},port_order:inputs.filter(item=>item.target_port_id===frozen.portId).length})
  }
  for(const input of canvasInputs.filter(item=>item.nodeId===target.id)){ const frozen=await fromCanvas(input,input.portId); inputs.push({...frozen,port_order:inputs.filter(item=>item.target_port_id===frozen.portId).length}) }
  if(!inputs.length||inputs.length>100||mode&&!mode.instruction&&!inputs.some(input=>input.edgeId!==mode.baseEdgeId&&
    input.edgeId!==undefined&&input.portId==='prompt'&&typeof input.value==='string'))
    return badInput('至少需要一个可用输入，继续生成时需选择文本修改指令。')
  try{frozenOutputValues(target.inputs,inputs)}catch(error){
    if(error instanceof NodeExecutionError)return badInput('输入类型不兼容、端口已占用或缺少必填输入。')
    throw error
  }
  const images=inputs.flatMap(input=>typeof input.value==='string'?[]:[input.value])
  if(target.type==='ai.text.generate@1'&&images.some(image=>image.byteLength>4*1024*1024))
    return badInput('文本生成的参考图片不能超过 4 MiB。')
  if(target.inputs.some(port=>port.id==='reference'&&port.multiple)&&
    (images.length>fixtureMultiReference.maxImages||images.some(image=>!validReferenceSize(image.byteLength,image.mediaType))||
      images.reduce((total,image)=>total+image.byteLength,0)>fixtureMultiReference.maxTotalBytes))
    return badInput('参考图片超出生成能力的数量或大小限制。')
  return inputs
}

/** Look up the exact committed source again for media, never its instance's current selection. */
export async function frozenOutputImageLocation(db:DbExecutor,projectId:string,canvasId:string,definitionId:string,input:FrozenOutputInput){
  const {value,source}=input
  if(typeof value==='string')throw new NodeExecutionError('input_validation')
  if(source.kind==='output'||source.kind==='historical_output'){
    const row=await readSelectedSlot(db,projectId,canvasId,definitionId,source)
    const verified=row?imageFromSlot(row):undefined
    if(!row||!verified||row.node_run_id!==source.nodeRunId||row.attempt!==source.attempt||row.port_id!==source.portId||
      row.item_index!==source.itemIndex||row.value_digest!==source.valueDigest||row.simulation!==source.simulation||
      outputDigest(verified)!==outputDigest(value))
      throw new NodeExecutionError('input_validation')
    return {key:row.storage_key!,size:value.byteLength,mediaType:value.mediaType,ref:value}
  }
  const {rows:[row]}=await db.query<{storage_key:string; sha256:string; size_bytes:string; state:string; media_type:string}>(`
    SELECT storage_key,sha256,size_bytes,payload->>'storageState' state,payload->>'mediaType' media_type
    FROM material_metadata WHERE project_id=$1 AND material_id=$2`,[projectId,value.materialId])
  if(!row?.storage_key||!['verified','referenced'].includes(row.state)||row.sha256!==value.sha256||
    Number(row.size_bytes)!==value.byteLength||row.media_type!==value.mediaType)throw new NodeExecutionError('input_validation')
  return {key:row.storage_key,size:value.byteLength,mediaType:value.mediaType,ref:value}
}

export async function frozenOutputSourcesUpdated(db:DbExecutor,frozen:CanvasOutputExecutionV1,graph:WorkflowDefinitionV2,
  selectedByNode:SelectedByNode){
  const target=graph.nodes.find(node=>node.id===frozen.nodeId)
  if(!target)return false
  const incoming=graph.edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===frozen.nodeId)
  const byEdge=new Map(incoming.map(edge=>[edge.id,edge]))
  const consumed=new Map<string,string[]>()
  let canvasInputs:CanvasInput[]|undefined
  for(const {edgeId,portId,source,value} of frozen.inputs){
    // An in-place iteration's own baseline is a historical result, not a live edge.
    if(source.kind==='instruction'||!edgeId&&(source.kind==='output'||source.kind==='historical_output'))continue
    const port=target.inputs.find(item=>item.id===portId)
    const edge=edgeId?byEdge.get(edgeId):undefined
    if(!port||edgeId&&(!edge||edge.to.portId!==portId))return true
    const upstream=edge&&graph.nodes.find(node=>node.id===edge.from.nodeId)
    const output=upstream?.outputs.find(item=>item.id===edge?.from.portId)
    if(edge&&(!upstream||!output||output.multiple||output.dataType!==port.dataType))return true
    if(edgeId)consumed.set(portId,[...(consumed.get(portId)??[]),edgeId])

    if(source.kind==='canvas'){
      if(!canvasInputs){
        const ports=frozen.inputs.flatMap(input=>{
          if(input.source.kind!=='canvas')return []
          const nodeId=input.edgeId?byEdge.get(input.edgeId)?.from.nodeId:target.id
          return nodeId?[{nodeId,portId:input.edgeId?'source':input.portId}]:[]
        })
        const selected=[...new Set(ports.map(port=>port.nodeId))]
        try{canvasInputs=await captureCanvasInputs(db,graph.projectId,frozen.canvasId,graph,selected,false,
          (nodeId,portId)=>ports.some(port=>port.nodeId===nodeId&&port.portId===portId))}
        catch(error){
          if(error instanceof CanvasExecutionGuardError&&error.code==='INVALID_CANVAS_INPUT')return true
          throw error
        }
      }
      const current=canvasInputs.find(input=>input.nodeId===(upstream?.id??target.id)&&input.portId===(edge?'source':portId))
      if(!current||!sameInputValue(value,current.value,port))return true
      continue
    }

    if(upstream?.id!==source.nodeId||output?.id!==source.portId)return true
    if(source.kind==='output'||source.kind==='historical_output'){
      const current=await selectedByNode(source.nodeId)
      if(!current||current.instanceId!==source.instanceId||current.executionId!==source.executionId||current.outputId!==source.outputId)return true
    }else if(source.kind==='definition'){
      const text=(upstream.parameters as {text?:unknown}|null)?.text
      if(upstream.type!=='asset.text@1'||typeof text!=='string'||Buffer.byteLength(text)>1024*1024||!sameInputValue(value,text,port))return true
    }else if(source.kind==='asset'){
      const parameters=upstream.parameters as {assetId?:unknown;versionId?:unknown}|null
      if(!isAssetImageSource(upstream)||parameters?.assetId!==source.assetId||parameters?.versionId!==source.versionId)return true
    }
  }
  if(frozen.action!=='iterate'){
    for(const [portId,ids] of consumed){
      const currentOrder=incoming.filter(edge=>edge.to.portId===portId&&ids.includes(edge.id)).map(edge=>edge.id)
      if(ids.some((id,index)=>id!==currentOrder[index]))return true
    }
    const consumedIds=new Set([...consumed.values()].flat())
    for(const edge of incoming.filter(edge=>!consumedIds.has(edge.id))){
      if(await selectedByNode(edge.from.nodeId))return true
    }
  }
  return false
}

function sameInputValue(previous:FrozenOutputInput['value'],current:FrozenOutputInput['value'],port:WorkflowPort){
  if(typeof previous==='string'||typeof current==='string'){
    if(typeof previous!=='string'||typeof current!=='string')return false
    // The existing generation adapter trims each element of a multi-value prompt.
    return port.id==='prompt'&&port.multiple?previous.trim()===current.trim():previous===current
  }
  return outputDigest(previous)===outputDigest(current)
}
