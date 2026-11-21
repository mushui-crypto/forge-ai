import type {CanvasObject,WorkflowDefinitionV2} from '../infrastructure/repository/domain.ts'
import type {CanvasOutput} from '../services/workflow/canvas-output.ts'
import {workflowDraftKey,type WorkflowTextDraft} from './workflow-execution-drafts.ts'

export type WorkflowInputIssue={message:string;nodeId?:string;objectId?:string}
export type WorkflowInputTaskState='pending'|'failed'
type CanvasSource={id:string;text?:string;imageAvailable:boolean;references?:CanvasObject['references']}

/** A local readiness check; the server still validates the frozen input values. */
export function workflowOutputReadiness({definition,nodeId,drafts={},outputs=[],sources=[],tasks={}}:{
  definition:WorkflowDefinitionV2;nodeId:string;drafts?:Readonly<Record<string,WorkflowTextDraft>>
  outputs?:readonly CanvasOutput[];sources?:readonly CanvasSource[];tasks?:Readonly<Record<string,WorkflowInputTaskState>>
}){
  const target=definition.nodes.find(node=>node.id===nodeId)
  const issues:WorkflowInputIssue[]=[]
  if(!target)return {issues:[{message:'Output 已移除。'}]}
  const supplied=new Map<string,number>()
  const add=(portId:string)=>supplied.set(portId,(supplied.get(portId)??0)+1)
  const linked=(id:string,portId:string)=>sources.filter(source=>source.references?.some(ref=>
    ref.workflowInput?.definitionId===definition.id&&ref.workflowInput.nodeId===id&&ref.workflowInput.portId===portId))
  function canvasSource(source:CanvasSource,dataType:string,sourceNodeId?:string){
    if(dataType==='text@1'?!!source.text?.trim():dataType==='material.image@1'&&source.imageAvailable)return true
    issues.push({message:dataType==='text@1'?'填写输入文本。':'选择可用的输入图片。',nodeId:sourceNodeId,objectId:source.id})
    return false
  }
  for(const edge of definition.edges){
    if(edge.relationType!=='data'||edge.to.nodeId!==nodeId)continue
    const source=definition.nodes.find(node=>node.id===edge.from.nodeId)
    const port=target.inputs.find(port=>port.id===edge.to.portId)
    const sourcePort=source?.outputs.find(port=>port.id===edge.from.portId)
    if(!source||!port||!sourcePort||sourcePort.dataType!==port.dataType){
      issues.push({message:'连线类型不兼容，请重新连接。',nodeId:source?.id});continue
    }
    const key=workflowDraftKey(definition.id,source.id)
    if(tasks[key]==='pending'){add(port.id);continue}
    if(tasks[key]==='failed'){issues.push({message:'输入保存失败，请重试。',nodeId:source.id});continue}
    const parameters=source.parameters as {text?:string;assetId?:string;versionId?:string}|null
    const external=linked(source.id,'source')
    if(external.length){
      if(external.every(item=>canvasSource(item,port.dataType,source.id)))add(port.id)
    }else if(source.type==='asset.text@1'){
      const text=drafts[key]?.text??parameters?.text
      if(text?.trim())add(port.id)
      else issues.push({message:'填写输入文本。',nodeId:source.id})
    }else if(source.type==='asset.image@1'&&!source.inputs.length){
      if(parameters?.assetId&&parameters.versionId)add(port.id)
      else issues.push({message:'选择输入图片。',nodeId:source.id})
    }else{
      // Adopted results are self-contained; do not validate their own upstream drafts.
      const adopted=outputs.find(output=>output.definitionId===definition.id&&output.nodeId===source.id)
      if(adopted?.currentExecutionId&&adopted.currentOutputId)add(port.id)
      else issues.push({message:'先生成并选择上游 Output 的结果。',nodeId:source.id})
    }
  }
  for(const port of target.inputs){
    for(const source of linked(target.id,port.id))if(canvasSource(source,port.dataType))add(port.id)
    if(port.required&&!supplied.has(port.id)&&!issues.length)
      issues.push({message:port.dataType==='material.image@1'?'连接图片 Input。':'连接文本 Input。'})
  }
  if(!supplied.size&&!issues.length)issues.push({message:'连接一个 Input 后生成。'})
  return {issues}
}
