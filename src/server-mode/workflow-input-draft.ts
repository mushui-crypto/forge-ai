import type {WorkflowDefinitionV2,WorkflowInputSettings} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'

type Node=WorkflowDefinitionV2['nodes'][number]
type Edges=WorkflowDefinitionV2['edges']
export type WorkflowInputMode='text'|'image'|'video'|'file'
export type WorkflowDraftNode=Node & {previewInputMode?:'video'|'file'}
const workflowInputTypes={text:'asset.text@1',image:'asset.image@1'} as const

export function inputSourceMode(node:Pick<Node,'type'|'inputs'>){
  if(node.inputs.length===0){
    if(node.type===workflowInputTypes.text)return 'text'
    if(node.type===workflowInputTypes.image)return 'image'
  }
}

export function workflowInputMode(node:WorkflowDraftNode):WorkflowInputMode|undefined {
  return node.previewInputMode??inputSourceMode(node)
}

export function workflowInputValues(node:Node):WorkflowInputSettings {
  const parameters=node.parameters as {text?:string;assetId?:string;versionId?:string}|null
  const settings=node.inputSettings??{}
  switch(inputSourceMode(node)){
    case 'text':return {...settings,text:parameters?.text??''}
    case 'image':return {...settings,image:{assetId:parameters?.assetId??'',versionId:parameters?.versionId??''}}
    default:return {}
  }
}

export function switchInputSource(node:WorkflowDraftNode,manifest:NodeManifest):WorkflowDraftNode {
  const next={...node}
  delete next.previewInputMode
  if(node.type===manifest.typeId)return next

  const {text,image}=workflowInputValues(node)
  next.type=manifest.typeId
  next.nodeSchemaVersion=manifest.nodeSchemaVersion
  next.registryVersion=manifest.registryVersion
  next.inputs=manifest.inputs
  next.outputs=manifest.outputs
  delete next.inputSettings
  if(manifest.typeId===workflowInputTypes.text){
    next.parameters={text:text??''}
    if(image?.assetId||image?.versionId)next.inputSettings={image}
  }else{
    next.parameters=image??{assetId:'',versionId:''}
    if(text)next.inputSettings={text}
  }
  return next
}

export function switchInputOutput(edges:Edges,node:Node,next:Node,nodes:readonly Node[]=[]):Edges {
  const previousPort=node.outputs[0],nextPort=next.outputs[0]
  if(!previousPort||!nextPort||previousPort.id===nextPort.id&&previousPort.dataType===nextPort.dataType)return edges
  const targets=new Map(nodes.map(item=>[item.id,item]))
  return edges.map(edge=>{
    if(edge.from.nodeId!==node.id||edge.from.portId!==previousPort.id)return edge
    const from={...edge.from,portId:nextPort.id}
    const target=targets.get(edge.to.nodeId)
    if(edge.relationType!=='data'||target?.type!=='ai.image.generate@1'||
      !target.registryVersion.endsWith('-canvas-output-v1'))return {...edge,from}
    const current=target.inputs.find(port=>port.id===edge.to.portId)
    if(current?.dataType===nextPort.dataType)return {...edge,from}
    const portId=nextPort.dataType==='material.image@1'?'reference':'prompt'
    const port=target.inputs.find(item=>item.id===portId&&item.dataType===nextPort.dataType)
    const occupied=port&&!port.multiple&&edges.some(item=>item.id!==edge.id&&item.relationType==='data'&&
      item.to.nodeId===target.id&&item.to.portId===port.id)
    return {...edge,from,to:port&&!occupied?{...edge.to,portId:port.id}:edge.to}
  })
}

export function incompatibleInputConnections(nodes:readonly WorkflowDraftNode[],edges:Edges):Set<string> {
  const byId=new Map(nodes.map(node=>[node.id,node]))
  const incompatible=new Set<string>()
  for(const edge of edges){
    if(edge.relationType!=='data')continue
    const source=byId.get(edge.from.nodeId)
    if(!source||!inputSourceMode(source))continue
    const output=source.outputs.find(port=>port.id===edge.from.portId)
    const input=byId.get(edge.to.nodeId)?.inputs.find(port=>port.id===edge.to.portId)
    if(source.previewInputMode||!output||!input||output.dataType!==input.dataType)incompatible.add(edge.id)
  }
  return incompatible
}
