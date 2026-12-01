import {LogOut,LogIn,Image,Sparkles,Type,Workflow} from 'lucide-react'
import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import {inputSourceMode} from './workflow-input-draft'
import {WorkflowOutputNode,workflowOutputKind} from './WorkflowOutputNode'

type Node=WorkflowDefinitionV2['nodes'][number]
type Point={x:number;y:number}

export const nodeNumber=(index:number)=>String(index+1).padStart(2,'0')

function workflowEdgePath(from:Point,to:Point){
  const mid=(from.y+to.y)/2
  return `M ${from.x} ${from.y} C ${from.x} ${mid}, ${to.x} ${mid}, ${to.x} ${to.y}`
}

function roundedRoute(points:readonly Point[]){
  let path=`M ${points[0].x} ${points[0].y}`
  for(let index=1;index<points.length-1;index++){
    const [before,corner,after]=points.slice(index-1,index+2)
    const entry=Math.hypot(before.x-corner.x,before.y-corner.y)
    const exit=Math.hypot(after.x-corner.x,after.y-corner.y)
    const radius=Math.min(10,entry/2,exit/2)
    if(!radius){path+=` L ${corner.x} ${corner.y}`;continue}
    path+=` L ${corner.x+(before.x-corner.x)*radius/entry} ${corner.y+(before.y-corner.y)*radius/entry}`
    path+=` Q ${corner.x} ${corner.y} ${corner.x+(after.x-corner.x)*radius/exit} ${corner.y+(after.y-corner.y)*radius/exit}`
  }
  const end=points[points.length-1]
  return `${path} L ${end.x} ${end.y}`
}

export function NodeIcon({type}:{type:string}){
  const kind=type.split('.')[0]
  const Icon=type==='input'?LogIn:type==='output.canvas@1'?LogOut:kind==='ai'?Sparkles:
    type==='asset.text@1'?Type:kind==='output'||type==='asset.image@1'?Image:Workflow
  return <Icon size={16} aria-hidden="true"/>
}

export function layoutWorkflowGraph(nodes:readonly Node[],edges:WorkflowDefinitionV2['edges'],
  levels:ReadonlyMap<string,number>,swaps:readonly [string,string][],editable=false){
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
  const sizes=new Map(nodes.map(node=>{
    const rightOutput=Boolean(inputSourceMode(node))
    const leftInput=node.type==='output.canvas@1'
    return [node.id,editable&&rightOutput?{width:224,height:194,rightOutput,leftInput}:{width:156,height:54,rightOutput,leftInput}]
  }))
  const widest=Math.max(156,...Array.from(sizes.values(),size=>size.width))
  const columnGap=widest+78
  const width=Math.max(300,...rows.filter(Boolean).map(row=>(row.length-1)*columnGap+widest+(widest>156?112:144)))
  const positions=new Map<string,Point & {level:number}>(rows.flatMap((row,level)=>row.map((node,index)=>
    [node.id,{x:width/2+(index-(row.length-1)/2)*columnGap,y:0,level}] as const)))
  for(const [a,b] of swaps){
    const first=positions.get(a),second=positions.get(b)
    if(first&&second){positions.set(a,second);positions.set(b,first)}
  }
  const rowHeights=Array<number>(rows.length).fill(54)
  for(const [id,point] of positions)rowHeights[point.level]=Math.max(rowHeights[point.level],sizes.get(id)!.height)
  let nextTop=48
  const rowTops=rowHeights.map(height=>{const top=nextTop;nextTop+=height+76;return top})
  for(const [id,point] of positions)positions.set(id,{...point,y:rowTops[point.level]})
  const height=Math.max(300,nextTop+4)
  const incoming=new Map<string,Map<string,{sum:number;count:number}>>()
  for(const edge of edges){
    const peer=positions.get(edge.from.nodeId)
    if(edge.relationType!=='data'||!peer||edge.to.portId===null)continue
    const scores=incoming.get(edge.to.nodeId)??new Map()
    const score=scores.get(edge.to.portId)??{sum:0,count:0}
    scores.set(edge.to.portId,{sum:score.sum+peer.x,count:score.count+1})
    incoming.set(edge.to.nodeId,scores)
  }
  // Place input ports in the same left-to-right order as their sources.
  const portsByNode=new Map(nodes.map(node=>{
    const center=positions.get(node.id)!.x
    const scores=incoming.get(node.id)
    const peerX=(port:Node['inputs'][number])=>{
      const score=scores?.get(port.id)
      return score?score.sum/score.count:center
    }
    return [node.id,{inputs:[...node.inputs].sort((a,b)=>peerX(a)-peerX(b)),outputs:node.outputs}]
  }))
  function portPoint(endpoint:{nodeId:string;portId:string|null},direction:'inputs'|'outputs'){
    const point=positions.get(endpoint.nodeId)
    const size=sizes.get(endpoint.nodeId)
    if(!point||!size)return null
    if(direction==='outputs'&&size.rightOutput)return {x:point.x+size.width/2,y:point.y+size.height/2}
    if(direction==='inputs'&&size.leftInput)return {x:point.x-size.width/2,y:point.y+size.height/2}
    const ports=portsByNode.get(endpoint.nodeId)?.[direction]??[]
    const index=ports.findIndex(port=>port.id===endpoint.portId)
    return {x:point.x+(index<0?0:(index-(ports.length-1)/2)*24),y:point.y+(direction==='outputs'?size.height:0)}
  }
  const lanes={left:[] as {top:number;bottom:number}[][],right:[] as {top:number;bottom:number}[][]}
  const routes=edges.flatMap(edge=>{
    const from=portPoint(edge.from,'outputs'),to=portPoint(edge.to,'inputs')
    if(!from||!to)return []
    const fromPosition=positions.get(edge.from.nodeId)!,fromSize=sizes.get(edge.from.nodeId)!
    const toPosition=positions.get(edge.to.nodeId)!,toSize=sizes.get(edge.to.nodeId)!
    const levelGap=toPosition.level-fromPosition.level
    const rowHeight=rowHeights[fromPosition.level]
    const startY=fromPosition.y+rowHeight+(fromSize.rightOutput?52:22),endY=toPosition.y-22
    const exitX=from.x+(fromSize.rightOutput?20:0)
    const entryX=to.x-(toSize.leftInput?20:0)
    const start=fromSize.rightOutput?[from,{x:exitX,y:from.y},{x:exitX,y:startY}]:[from,{x:exitX,y:startY}]
    const end=toSize.leftInput?[{x:entryX,y:to.y},to]:[to]
    if(levelGap===1)return [{edge,path:fromSize.rightOutput||toSize.leftInput||rowHeight!==fromSize.height?
      roundedRoute([...start,{x:entryX,y:startY},...end]):workflowEdgePath(from,to)}]
    const top=Math.min(startY,endY),bottom=Math.max(startY,endY)
    const between=Array.from(positions,([id,point])=>({...point,...sizes.get(id)!}))
      .filter(point=>point.y<=bottom&&point.y+point.height>=top)
    const left=Math.min(exitX-24,to.x-24,...between.map(point=>point.x-point.width/2-44))
    const right=Math.max(exitX+24,to.x+24,...between.map(point=>point.x+point.width/2+24))
    const towardRight=right*2-from.x-to.x<=from.x+to.x-left*2
    const band=lanes[towardRight?'right':'left']
    const available=band.findIndex(lane=>lane.every(other=>other.bottom+8<top||bottom+8<other.top))
    const lane=available<0?band.length:available
    const occupied=band[lane]??(band[lane]=[])
    occupied.push({top,bottom})
    const offset=lane*8
    const x=towardRight?Math.min(width-10,right+offset):Math.max(10,left-offset)
    return [{edge,path:roundedRoute([...start,{x,y:startY},{x,y:endY},{x:entryX,y:endY},...end])}]
  })
  return {width,height,positions,sizes,portPoint,routes}
}

export function WorkflowEditorGraphPreview({definition}:{definition:WorkflowDefinitionV2}){
  const {nodes,edges}=definition
  const {width,positions,portPoint,routes}=layoutWorkflowGraph(nodes,edges,new Map(),[])
  const previewHeight=Math.max(102,...Array.from(positions.values(),point=>point.y+86))
  const outputNodes=nodes.filter(node=>node.type==='output.canvas@1')
  return <div className="workflow-create-board workflow-preview-board" role="region" tabIndex={0} aria-label="Workflow 流程图预览">
    {nodes.length===0?<p>暂无节点</p>:
      <svg width={width} height={previewHeight-22} viewBox={`0 22 ${width} ${previewHeight-22}`}
        style={{width:`clamp(${width*.6}px, 100%, ${width*.8}px)`}} role="img"
        aria-label={`${nodes.length} 个节点，${edges.length} 条连线`}>
        {routes.map(({edge,path})=><path key={edge.id} className="workflow-graph-connection"
          data-relation={edge.relationType} d={path}/>)}
        {nodes.map((node,index)=>{
          const {x,y}=positions.get(node.id)!
          const isInput=Boolean(inputSourceMode(node))
          const isOutput=node.type==='output.canvas@1'
          const previewLabels:Record<string,string>={'ai.text.generate@1':'Output · 文本','ai.image.generate@1':'Output · 图片','ai.image.describe@1':'Output · 文本'}
          const title=node.name||(isInput?'Input':isOutput?'Output':previewLabels[node.type]??node.type)
          const source=isOutput?edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id):undefined
          const dataType=source&&nodes.find(peer=>peer.id===source.from.nodeId)?.outputs.find(port=>port.id===source.from.portId)?.dataType
          return <g key={node.id} data-preview-node={node.id}>
            <title>{nodeNumber(index)} · {title}</title>
            <foreignObject x={x-111} y={y} width={189} height={54}>
              <div className="workflow-preview-node">
                <span className="workflow-node-number">{nodeNumber(index)}</span>
                {isOutput?<WorkflowOutputNode name={node.name} index={outputNodes.length>1?outputNodes.indexOf(node):undefined}
                  kind={workflowOutputKind(dataType)} showPort={false}
                  status={!dataType&&<span className="workflow-output-status">等待连接</span>}/>:<div className="workflow-graph-node" data-kind={node.type.split('.')[0]}>
                  <span className="workflow-node-icon"><NodeIcon type={isInput?'input':node.type}/></span>
                  <strong>{title}</strong>
                </div>}
              </div>
            </foreignObject>
            {(['inputs','outputs'] as const).flatMap(direction=>node[direction].map(port=>{
              const point=portPoint({nodeId:node.id,portId:port.id},direction)!
              const declaration=direction==='outputs'&&definition.workflowOutputs?.find(output=>output.nodeId===node.id&&output.portId===port.id)
              return <circle key={direction+port.id} cx={point.x} cy={point.y} r={4.5} data-workflow-output={declaration?true:undefined}>
                {declaration&&<title>Workflow Output · {declaration.name}</title>}
              </circle>
            }))}
          </g>
        })}
      </svg>}
  </div>
}
