import type {WorkflowDefinitionV2} from '../infrastructure/repository/domain.ts'

export type WorkflowTextDraft={definitionId:string;nodeId:string;baseText:string;text:string}
export const workflowDraftKey=(definitionId:string,nodeId:string)=>JSON.stringify([definitionId,nodeId])

export function workflowExecutionSources(definition:WorkflowDefinitionV2,nodeId:string){
  const sources=new Set<string>()
  const pending=[nodeId]
  while(pending.length){
    const id=pending.pop()!
    if(sources.has(id))continue
    sources.add(id)
    // A downstream Output consumes the adopted result, not that Output's unsaved inputs.
    const node=definition.nodes.find(node=>node.id===id)
    if(id!==nodeId&&node&&['ai.text.generate@1','ai.image.generate@1','ai.image.describe@1'].includes(node.type))continue
    for(const edge of definition.edges){
      if(edge.relationType!=='reference'&&edge.to.nodeId===id)pending.push(edge.from.nodeId)
    }
  }
  return sources
}

/** Apply one click's drafts together, without silently overwriting a concurrent edit. */
export function applyWorkflowTextDrafts(definition:WorkflowDefinitionV2,drafts:readonly WorkflowTextDraft[],sources:ReadonlySet<string>){
  const relevant=drafts.filter(draft=>draft.definitionId===definition.id&&sources.has(draft.nodeId))
  const byId=new Map(relevant.map(draft=>[draft.nodeId,draft]))
  let changed=false
  const nodes=definition.nodes.map(node=>{
    const draft=byId.get(node.id)
    if(!draft)return node
    const parameters=node.parameters as {text?:string}|null
    if(node.type!=='asset.text@1'||node.inputs.length)throw Error('输入类型已更新，请核对草稿后重试。')
    const text=parameters?.text??''
    if(text===draft.text)return node
    if(text!==draft.baseText)throw Error('输入已在其他位置更新。草稿已保留，请核对后重试。')
    changed=true
    return {...node,parameters:{...parameters,text:draft.text}}
  })
  return {nodes:changed?nodes:definition.nodes,applied:relevant}
}
