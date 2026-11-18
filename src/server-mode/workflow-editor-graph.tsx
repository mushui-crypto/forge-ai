import {Image,Sparkles,Type,Workflow} from 'lucide-react'
import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'

type Node=WorkflowDefinitionV2['nodes'][number]
type Point={x:number;y:number}

export const nodeNumber=(index:number)=>String(index+1).padStart(2,'0')

export function workflowEdgePath(from:Point,to:Point){
  const mid=(from.y+to.y)/2
  return `M ${from.x} ${from.y} C ${from.x} ${mid}, ${to.x} ${mid}, ${to.x} ${to.y}`
}

export function NodeIcon({type}:{type:string}){
  const kind=type.split('.')[0]
  const Icon=kind==='ai'?Sparkles:type==='asset.text@1'?Type:kind==='output'||type==='asset.image@1'?Image:Workflow
  return <Icon size={16} aria-hidden="true"/>
}

export function layoutWorkflowGraph(nodes:readonly Node[],edges:WorkflowDefinitionV2['edges'],
  levels:ReadonlyMap<string,number>,swaps:readonly [string,string][]){
  const rows:Node[][]=[]
  const placedLevels=new Map<string,number>()
  const remaining=new Set(nodes.map(node=>node.id))
  while(remaining.size){
    const ready=nodes.filter(node=>remaining.has(node.id)&&!edges.some(edge=>edge.to.nodeId===node.id&&remaining.has(edge.from.nodeId)))
    const row=ready.length?ready:nodes.filter(node=>remaining.has(node.id))
    for(const node of row){
      const level=Math.max(levels.get(node.id)??0,...edges.filter(edge=>edge.to.nodeId===node.id)
        .map(edge=>(placedLevels.get(edge.from.nodeId)??-1)+1))
      const layer=rows[level]??(rows[level]=[])
      layer.push(node)
      placedLevels.set(node.id,level)
      remaining.delete(node.id)
    }
  }
  const width=Math.max(300,...rows.filter(Boolean).map(row=>(row.length-1)*234+300))
  const height=Math.max(300,rows.length*130+52)
  const positions=new Map(rows.flatMap((row,level)=>row.map((node,index)=>
    [node.id,{x:width/2+(index-(row.length-1)/2)*234,y:48+level*130,level}] as const)))
  for(const [a,b] of swaps){
    const first=positions.get(a),second=positions.get(b)
    if(first&&second){positions.set(a,second);positions.set(b,first)}
  }
  function portPoint(endpoint:{nodeId:string;portId:string|null},direction:'inputs'|'outputs'){
    const point=positions.get(endpoint.nodeId)
    const ports=nodes.find(node=>node.id===endpoint.nodeId)?.[direction]??[]
    if(!point)return null
    const index=ports.findIndex(port=>port.id===endpoint.portId)
    return {x:point.x+(index<0?0:(index-(ports.length-1)/2)*24),y:point.y+(direction==='outputs'?54:0)}
  }
  return {width,height,positions,portPoint}
}

export function WorkflowEditorGraphPreview({definition}:{definition:WorkflowDefinitionV2}){
  const {nodes,edges}=definition
  const {width,positions,portPoint}=layoutWorkflowGraph(nodes,edges,new Map(),[])
  const previewHeight=Math.max(102,...Array.from(positions.values(),point=>point.y+72))
  return <div className="workflow-create-board workflow-preview-board" role="region" tabIndex={0} aria-label="Workflow 流程图预览">
    {nodes.length===0?<p>暂无节点</p>:
      <svg width={width} height={previewHeight-22} viewBox={`0 22 ${width} ${previewHeight-22}`}
        style={{width:`clamp(${width*.6}px, 100%, ${width*.8}px)`}} role="img"
        aria-label={`${nodes.length} 个节点，${edges.length} 条连线`}>
        {edges.map(edge=>{
          const from=portPoint(edge.from,'outputs'),to=portPoint(edge.to,'inputs')
          return from&&to&&<path key={edge.id} d={workflowEdgePath(from,to)}/>
        })}
        {nodes.map((node,index)=>{
          const {x,y}=positions.get(node.id)!
          const title=node.name||node.type
          return <g key={node.id} data-preview-node={node.id}>
            <title>{nodeNumber(index)} · {title}</title>
            <foreignObject x={x-111} y={y} width={189} height={54}>
              <div className="workflow-preview-node">
                <span className="workflow-node-number">{nodeNumber(index)}</span>
                <div className="workflow-graph-node" data-kind={node.type.split('.')[0]}>
                  <span className="workflow-node-icon"><NodeIcon type={node.type}/></span>
                  <strong>{title}</strong>
                </div>
              </div>
            </foreignObject>
            {(['inputs','outputs'] as const).flatMap(direction=>node[direction].map(port=>{
              const point=portPoint({nodeId:node.id,portId:port.id},direction)!
              return <circle key={direction+port.id} cx={point.x} cy={point.y} r={4.5}/>
            }))}
          </g>
        })}
      </svg>}
  </div>
}
