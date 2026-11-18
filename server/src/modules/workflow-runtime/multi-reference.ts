import type {WorkflowDefinitionV2} from '../../../../src/infrastructure/repository/domain.ts'
import type {CanvasInput} from './canvas-inputs.ts'
import {isCanvasImageSource} from './executor.ts'

export const fixtureMultiReference={
  registryVersion:'forge-workflow-d2-stub-multi-reference-v1',
  maxImages:4,maxImageBytes:5*1024*1024,maxTotalBytes:12*1024*1024,maxSide:2048,
} as const

export function isMultiReferenceGenerator(node:{type:string;nodeSchemaVersion:number;registryVersion:string}){
  return node.type==='ai.image.generate@1'&&node.nodeSchemaVersion===3&&node.registryVersion===fixtureMultiReference.registryVersion
}

/** Definition data-edge order is the reference order. Each edge binds one input node. */
export function orderedReferenceSources(graph:WorkflowDefinitionV2,generatorId:string){
  return graph.edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===generatorId&&edge.to.portId==='reference')
}

export function validateMultiReferenceSources(graph:WorkflowDefinitionV2,generatorId:string,inputs:CanvasInput[]){
  const edges=orderedReferenceSources(graph,generatorId)
  const nodes=graph.nodes.filter(isCanvasImageSource)
  if(edges.length<1||edges.length>fixtureMultiReference.maxImages||edges.length!==nodes.length||
    new Set(edges.map(edge=>edge.from.nodeId)).size!==edges.length||
    edges.some(edge=>edge.from.portId!=='image'||!nodes.some(node=>node.id===edge.from.nodeId)))return false
  const sources=edges.map(edge=>inputs.find(input=>input.nodeId===edge.from.nodeId&&input.portId==='source'))
  if(new Set(sources.map(source=>source?.objectId)).size!==sources.length)return false
  let bytes=0
  for(const input of sources){
    if(!input||typeof input.value==='string'||!validReferenceSize(input.value.byteLength,input.value.mediaType))return false
    bytes+=input.value.byteLength
  }
  return bytes<=fixtureMultiReference.maxTotalBytes
}

export function validReferenceSize(byteLength:number,mediaType:string){
  return Number.isSafeInteger(byteLength)&&byteLength>0&&byteLength<=fixtureMultiReference.maxImageBytes&&
    ['image/png','image/jpeg','image/webp'].includes(mediaType)
}
