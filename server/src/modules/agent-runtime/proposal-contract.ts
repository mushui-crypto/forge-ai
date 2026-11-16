import { productionPhases, type ProductionTask } from '../../../../src/production/domain.ts'
import { parseProductionTasks, ProductionPlanError } from '../production-plans/service.ts'

type Change = {action:'add'|'update'|'remove';targetTaskId:string|null;proposedTask:ProductionTask|null;reason:string}
type Candidate = {summary:string;rationale:string;changes:Change[];warnings:string[];assumptions:string[]}
export type ProposalRequest = {planId:string;baseRevision:number;operation:'create'|'adjust';userInstruction:string;targetTaskIds:string[];requestId:string}

const string=(maxLength:number,minLength=1)=>({type:'string',minLength,maxLength})
const id=string(160)
const revision={type:'integer',minimum:1,maximum:2147483647}
const object=<T extends Record<string,unknown>>(properties:T)=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)})
const array=(items:Schema,maxItems:number,minItems=0)=>({type:'array',items,minItems,maxItems})
const nullable=(schema:Schema)=>({anyOf:[schema,{type:'null'}]})
const choice=(...values:string[])=>({type:'string',enum:values})

export const productionProposalSchema=object({
  summary:string(600),rationale:string(1200),warnings:array(string(300),10),assumptions:array(string(300),10),
  changes:array(object({
    action:choice('add','update','remove'),targetTaskId:nullable(id),reason:string(400),
    proposedTask:nullable(object({
      id,phase:choice(...Object.keys(productionPhases)),kind:choice('manual','workflow'),title:string(160),
      instructions:string(2400,0),required:{type:'boolean'},dependsOn:array(id,79),
      workflowRef:nullable(object({definitionId:id,revision})),
    })),
  }),30,1),
})

const requestSchema=object({
  baseRevision:revision,operation:choice('create','adjust'),userInstruction:string(2000),
  targetTaskIds:array(id,30),requestId:string(160,8),
})

export const proposalError=(status:number,code:string,message:string)=>new ProductionPlanError(status,code,message)

type Schema={type?:string;anyOf?:Schema[];enum?:string[];properties?:Record<string,Schema>;required?:string[];
  items?:Schema;minLength?:number;maxLength?:number;minItems?:number;maxItems?:number;minimum?:number;maximum?:number}

// Validate only the schema vocabulary declared above. Unknown types fail closed.
function matches(schema:Schema,value:unknown):boolean {
  if(schema.anyOf)return schema.anyOf.some(option=>matches(option,value))
  switch(schema.type){
    case 'null':return value===null
    case 'boolean':return typeof value==='boolean'
    case 'integer':return typeof value==='number'&&Number.isInteger(value)&&value>=(schema.minimum??0)&&value<=(schema.maximum??0)
    case 'string':return typeof value==='string'&&value.length>=(schema.minLength??0)&&value.length<=(schema.maxLength??Infinity)&&(!schema.enum||schema.enum.includes(value))
    case 'array':return Array.isArray(value)&&value.length>=(schema.minItems??0)&&value.length<=(schema.maxItems??0)&&!!schema.items&&value.every(item=>matches(schema.items!,item))
    case 'object':{
      if(value===null||typeof value!=='object'||Array.isArray(value)||!schema.properties||!schema.required)return false
      const row=value as Record<string,unknown>
      return Object.keys(row).length===schema.required.length&&schema.required.every(key=>Object.hasOwn(row,key)&&matches(schema.properties![key]!,row[key]))
    }
    default:return false
  }
}
export function readProposalRequest(planId:string,body:unknown):ProposalRequest {
  if(!planId.trim()||planId.length>160||!matches(requestSchema,body))
    throw proposalError(422,'PROPOSAL_INPUT','Proposal request does not match the required schema.')
  const input=body as Omit<ProposalRequest,'planId'>
  if(!input.userInstruction.trim()||!input.requestId.trim()||input.requestId.trim()!==input.requestId||
    input.targetTaskIds.some(id=>!id.trim()||id.trim()!==id)||new Set(input.targetTaskIds).size!==input.targetTaskIds.length||
    (input.operation==='adjust')!==(input.targetTaskIds.length>0))
    throw proposalError(422,'PROPOSAL_INPUT','Use distinct target tasks for adjust and an empty target list for create.')
  return {...input,planId}
}

function reject(message:string):never {throw proposalError(422,'PROPOSAL_INVALID',message)}

export function validateProposal(raw:unknown,request:ProposalRequest,base:readonly ProductionTask[]){
  if(!matches(productionProposalSchema,raw))return reject('Proposal response does not match the required schema.')
  const candidate=raw as Candidate
  if(!candidate.summary.trim()||!candidate.rationale.trim())return reject('Summary and rationale are required.')
  const result=new Map(base.map(task=>[task.id,task])), targets=new Set(request.targetTaskIds), changed=new Set<string>()
  const changes=candidate.changes.map(change=>{
    const {action,targetTaskId,proposedTask,reason}=change
    if(proposedTask&&[proposedTask.id,proposedTask.title,proposedTask.instructions,...proposedTask.dependsOn,
      ...(proposedTask.workflowRef?[proposedTask.workflowRef.definitionId]:[])].some(value=>value!==value.trim()))
      return reject('Task fields must use canonical whitespace.')
    if(!reason.trim())return reject('Each operation requires a reason.')
    if(action==='add'){
      if(request.operation!=='create'||targetTaskId!==null||!proposedTask||!/^proposal:[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(proposedTask.id)||result.has(proposedTask.id))
        return reject('New tasks must use unique proposal aliases and are allowed only in create.')
      result.set(proposedTask.id,proposedTask)
      changed.add(proposedTask.id)
      return {action,taskId:proposedTask.id,before:null,after:proposedTask,reason}
    }
    if(request.operation!=='adjust'||!targetTaskId||!targets.has(targetTaskId)||changed.has(targetTaskId))
      return reject('Changes exceed the selected task scope.')
    const before=result.get(targetTaskId)
    if(!before)return reject('A target task does not exist in the base revision.')
    if(action==='remove'){
      if(proposedTask!==null)return reject('Remove cannot include a replacement task.')
      result.delete(targetTaskId)
    }else{
      if(!proposedTask||proposedTask.id!==targetTaskId)return reject('Update must preserve task identity.')
      result.set(targetTaskId,proposedTask)
    }
    changed.add(targetTaskId)
    return {action,taskId:targetTaskId,before,after:proposedTask,reason}
  })
  if(!result.size)return reject('A production plan must contain at least one task.')
  try{parseProductionTasks([...result.values()],true)}
  catch(error){if(error instanceof ProductionPlanError)return reject(error.message);throw error}
  const affected=new Set(changed)
  const downstream=new Map<string,Set<string>>()
  for(const task of [...base,...result.values()]){
    for(const dependency of task.dependsOn){
      const dependents=downstream.get(dependency)??new Set<string>()
      dependents.add(task.id)
      downstream.set(dependency,dependents)
    }
  }
  for(const taskId of affected)for(const dependent of downstream.get(taskId)??[])affected.add(dependent)
  return {operation:request.operation,planId:request.planId,baseRevision:request.baseRevision,
    targetTaskIds:request.targetTaskIds,affectedTaskIds:[...affected].filter(id=>!changed.has(id)).sort(),
    validation:'valid' as const,summary:candidate.summary,rationale:candidate.rationale,warnings:candidate.warnings,assumptions:candidate.assumptions,
    changes:changes.map(change=>({...change,
      dependencyChanges:{
        added:change.after?.dependsOn.filter(id=>!change.before?.dependsOn.includes(id))??[],
        removed:change.before?.dependsOn.filter(id=>!change.after?.dependsOn.includes(id))??[],
      },
      workflowChange:{before:change.before?.workflowRef??null,after:change.after?.workflowRef??null},
    })),
  }
}
