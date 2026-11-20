import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import {runStatusLabels} from '@/services/workflow/canvas-execution'

type Node=WorkflowDefinitionV2['nodes'][number]

export function declaredWorkflowOutputs(definition?:{
  nodes:readonly (Pick<Node,'id'|'type'|'name'>&{outputs?:Node['outputs']})[]
  workflowOutputs?:WorkflowDefinitionV2['workflowOutputs']
}){
  const nodes=new Map(definition?.nodes.map(node=>[node.id,node]))
  return definition?.workflowOutputs?.flatMap(selection=>{
    const node=nodes.get(selection.nodeId)
    const port=node?.outputs?.find(output=>output.id===selection.portId)
    return node&&port?[{selection,node,port}]:[]
  })??[]
}

export function workflowOutputStatus(connected:boolean,state:string|undefined,sourceStatus:string|undefined,hasResult:boolean){
  if(!connected)return {state:'skipped',label:'等待连接'}
  if((!state||state==='pending'||state==='skipped')&&sourceStatus==='failed')return {state:'failed',label:'上游执行失败'}
  if(state==='succeeded')return {state,label:hasResult?'已生成':'执行成功'}
  if(state==='pending')return {state,label:'等待执行'}
  return {state:state??'skipped',label:state?runStatusLabels[state]??state:'未执行'}
}
