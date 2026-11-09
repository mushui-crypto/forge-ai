import type {WorkflowDefinition} from '@/infrastructure/repository/domain'
import type {Definition,Node,NodeType,Edge} from './model'
import {nodeTypes} from './model'

const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
const text=(value:unknown,fallback='')=>typeof value==='string'?value:fallback
const numeric=(value:unknown,fallback:number)=>typeof value==='number'&&Number.isFinite(value)?value:fallback
const strings=(value:unknown)=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[]
const nodeType=(value:string):NodeType=>nodeTypes.includes(value as NodeType)?value as NodeType:'Asset Validation'

export function toDefinition(value:WorkflowDefinition):Definition{
 const nodes:Node[]=value.nodes.map((item,index)=>{const params=record(item.parameters);return{id:item.id,type:nodeType(item.type),name:text(params.name,item.type),x:numeric(params.x,40+(index%4)*230),y:numeric(params.y,65+Math.floor(index/4)*210),parameters:{detail:text(params.detail)},inputs:strings(params.inputs).length?strings(params.inputs):['input'],outputs:strings(params.outputs).length?strings(params.outputs):['output']}})
 const edges:Edge[]=value.edges.map((item,index)=>({id:item.id||`edge-${index}`,from:item.from,to:item.to}))
 return{id:value.id,name:value.name,description:'项目工作流定义',version:value.revision,nodes,edges,createdAt:value.createdAt,updatedAt:value.createdAt}
}

export function fromDefinition(value:Definition):Pick<WorkflowDefinition,'name'|'nodes'|'edges'>{
 return{name:value.name.trim(),nodes:value.nodes.map(node=>({id:node.id,type:node.type,parameters:{name:node.name,x:node.x,y:node.y,detail:node.parameters.detail,inputs:node.inputs,outputs:node.outputs}})),edges:value.edges.map(edge=>({id:edge.id,from:edge.from,to:edge.to}))}
}

