import type {PersistedWorkflowDefinition} from '@/infrastructure/repository/domain'

/** Read-only projection. Hidden inputs never create dependencies between their consumers. */
export function workflowPreviewGraph(definition:PersistedWorkflowDefinition){
  const nodes=definition.nodes.filter(node=>node.type.startsWith('ai.'))
  const visible=new Set(nodes.map(node=>node.id))
  const allIds=new Set(definition.nodes.map(node=>node.id))
  const sourceEdges=definition.edges.map(edge=>typeof edge.from==='object'&&typeof edge.to==='object'
    ?{from:edge.from.nodeId,to:edge.to.nodeId,relation:'relationType' in edge?edge.relationType:'dependency'}
    :{from:String(edge.from),to:String(edge.to),relation:'dependency'})
    .filter(edge=>edge.relation!=='reference'&&allIds.has(edge.from)&&allIds.has(edge.to))
  const projected=new Map<string,{id:string;from:string;to:string;relation:string}>()
  for(const node of nodes){
    const pending=sourceEdges.filter(edge=>edge.from===node.id)
    const visited=new Set<string>()
    for(const edge of pending){
      if(edge.to===node.id)continue
      if(visible.has(edge.to)){
        const id=JSON.stringify([node.id,edge.to])
        const previous=projected.get(id)
        if(!previous||edge.relation==='data')projected.set(id,{id,from:node.id,to:edge.to,relation:edge.relation})
        continue
      }
      const key=JSON.stringify([edge.to,edge.relation])
      if(visited.has(key))continue
      visited.add(key)
      pending.push(...sourceEdges.filter(next=>next.from===edge.to).map(next=>({
        ...next,relation:edge.relation==='dependency'||next.relation==='dependency'?'dependency':'data',
      })))
    }
  }
  return {nodes,edges:[...projected.values()]}
}
