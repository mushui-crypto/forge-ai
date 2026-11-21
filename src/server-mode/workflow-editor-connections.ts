import type {WorkflowDefinitionV2} from '../infrastructure/repository/domain.ts'
import type {WorkflowDraftNode} from './workflow-input-draft.ts'

type Endpoint={nodeId:string;portId:string}
const portLabels:Record<string,string>={'text@1':'文本','material.image@1':'图片','json@1':'JSON','boolean@1':'布尔值'}

export function workflowConnectionIssue(nodes:readonly WorkflowDraftNode[],edges:WorkflowDefinitionV2['edges'],from:Endpoint,to:Endpoint){
  const source=nodes.find(node=>node.id===from.nodeId)
  const output=source?.outputs.find(port=>port.id===from.portId)
  const input=nodes.find(node=>node.id===to.nodeId)?.inputs.find(port=>port.id===to.portId)
  if(source?.previewInputMode)return '此输入类型暂不可连接。'
  if(!output||!input)return '端口已变化，请重新选择。'
  if(from.nodeId===to.nodeId)return '不能连接节点自身。'
  if(output.dataType==='any@1')return '此输出端口暂不可连接。'
  if(output.dataType!==input.dataType)return `此端口需要${portLabels[input.dataType]??input.dataType}输入，不能连接${portLabels[output.dataType]??output.dataType}。`
  const connected=edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===to.nodeId&&edge.to.portId===to.portId)
  if(connected.some(edge=>edge.from.nodeId===from.nodeId&&edge.from.portId===from.portId))return '这两个端口已连接。'
  if(!input.multiple&&connected.length)return '此端口已有输入，请先断开原连线。'
  return workflowCreatesCycle(edges,from.nodeId,to.nodeId)?'此连接会形成循环，请选择其他节点。':''
}

export function workflowCreatesCycle(edges:WorkflowDefinitionV2['edges'],from:string,to:string){
  const pending=[to],visited=new Set<string>()
  while(pending.length){
    const id=pending.pop()!
    if(id===from)return true
    if(visited.has(id))continue
    visited.add(id)
    for(const edge of edges)if(edge.relationType!=='reference'&&edge.from.nodeId===id)pending.push(edge.to.nodeId)
  }
  return false
}
