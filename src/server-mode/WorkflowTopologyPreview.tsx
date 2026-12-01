import {useId} from 'react'
import {Workflow,Image,Type} from 'lucide-react'
import {workflowPreviewGraph} from './workflow-preview-graph'
import type {PersistedWorkflowDefinition} from '@/infrastructure/repository/domain'

const nodeTitle=(type:string)=>({
  'asset.text@1':'文本输入','asset.image@1':'图片输入','ai.text.generate@1':'Output · 文本','ai.image.describe@1':'Output · 文本',
  'ai.image.generate@1':'Output · 图片','output.canvas@1':'画布输出',
}[type]??type)

export function WorkflowTopologyPreview({definition}:{definition:PersistedWorkflowDefinition}){
  const id=useId()
  const {nodes:core,edges:coreEdges}=workflowPreviewGraph(definition)
  const remaining=new Set(core.map(node=>node.id)),columns=new Map<string,number>(),order:string[]=[]
  while(remaining.size){
    const ready=[...remaining].filter(nodeId=>coreEdges.filter(edge=>edge.to===nodeId).every(edge=>columns.has(edge.from)))
    if(!ready.length){
      for(const nodeId of remaining){columns.set(nodeId,0);order.push(nodeId)}
      break
    }
    for(const nodeId of ready){
      columns.set(nodeId,Math.max(0,...coreEdges.filter(edge=>edge.to===nodeId).map(edge=>(columns.get(edge.from)??0)+1)))
      remaining.delete(nodeId);order.push(nodeId)
    }
  }
  const rows=new Map<string,number>()
  let leaf=0
  for(const nodeId of order.slice().reverse()){
    const children=coreEdges.filter(edge=>edge.from===nodeId).map(edge=>rows.get(edge.to)).filter((row):row is number=>row!==undefined)
    rows.set(nodeId,children.length?children.reduce((sum,row)=>sum+row,0)/children.length:leaf++)
  }
  const occupied=new Map<number,number[]>()
  const coreNodes=core.slice().sort((a,b)=>(rows.get(a.id)??0)-(rows.get(b.id)??0)).map(node=>{
    const column=columns.get(node.id)??0
    const used=occupied.get(column)??[]
    let y=28+(rows.get(node.id)??0)*104
    if(used.length)y=Math.max(y,used[used.length-1]+104)
    used.push(y);occupied.set(column,used)
    return {...node,x:40+column*184,y}
  })
  const nodes=coreNodes
  const positions=new Map(nodes.map(node=>[node.id,node]))
  const width=Math.max(260,...nodes.map(node=>node.x+104)),height=Math.max(152,...nodes.map(node=>node.y+94))
  return <figure className="workflow-topology" aria-label="工作流生成结果预览">
    <div className="workflow-topology-scroll" tabIndex={0} role="region" aria-label="生成结果类型与依赖预览">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${nodes.length} 个生成结果，${coreEdges.length} 条依赖`}>
        <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={width} y2="0"><stop stopColor="var(--forge-orange)"/><stop offset="1" stopColor="var(--color-accent-cyan, #39c6d6)"/></linearGradient>
          <marker id={id+'arrow'} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6" fill="var(--color-accent-cyan, #39c6d6)"/></marker></defs>
        {coreEdges.map(edge=>{
          const from=positions.get(edge.from),to=positions.get(edge.to)
          if(!from||!to)return null
          const incoming=coreEdges.filter(item=>item.to===edge.to)
          const sourceY=from.y+22
          const targetY=to.y+22+(incoming.indexOf(edge)-(incoming.length-1)/2)*8
          const bend=from.x+112+incoming.indexOf(edge)*12
          const start=from.x+44
          const radius=Math.min(8,Math.abs(targetY-sourceY)/2)
          const direction=targetY>=sourceY?1:-1
          const path=radius>0
            ?`M${start} ${sourceY} H${bend-radius} Q${bend} ${sourceY} ${bend} ${sourceY+direction*radius} V${targetY-direction*radius} Q${bend} ${targetY} ${bend+radius} ${targetY} H${to.x}`
            :`M${start} ${sourceY} H${to.x}`
          return <path key={edge.id} data-from={edge.from} data-to={edge.to} data-relation={edge.relation}
            d={path}
            fill="none" stroke={`url(#${id})`} strokeWidth="1.25" strokeDasharray={edge.relation==='dependency'?'4 4':undefined} markerEnd={`url(#${id}arrow)`}>
            <title>{nodeTitle(from.type)} → {nodeTitle(to.type)}</title>
          </path>
        })}
        {nodes.map(node=>{
          const image=node.type==='ai.image.generate@1'
          const text=node.type==='ai.text.generate@1'||node.type==='ai.image.describe@1'
          const Icon=image?Image:text?Type:Workflow
          const title=image?'图片结果':text?'文本结果':'生成结果'
          return <g key={node.id} data-node-id={node.id} transform={`translate(${node.x},${node.y})`} className="workflow-topology-node" data-kind={image?'image':text?'text':'output'}>
            <title>{title} · {node.id}</title><rect width="44" height="44" rx="10"/>
            <Icon x={11} y={11} width={22} height={22}/>
            <text x={22} y={62} textAnchor="middle" className="workflow-topology-label">{title}</text>
          </g>
        })}
      </svg>
    </div>
    {!nodes.length&&<span>暂无 Output</span>}
  </figure>
}
