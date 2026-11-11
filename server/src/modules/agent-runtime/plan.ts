import { validateToolInput } from '../../../../src/services/agent/tool-registry.ts'
import type { PlannedTool, ValidatedPlanStep } from '../../../../src/infrastructure/repository/agent-runtime-repository.ts'

export const planSchema={type:'object',additionalProperties:false,properties:{goal:{type:'string'},steps:{type:'array',minItems:2,maxItems:6,items:{type:'object',additionalProperties:false,properties:{title:{type:'string'},tool:{type:'string',enum:['project_context.get','canvas.list','asset.list','canvas_object.create_text','asset_specification.create']},input:{type:'string'},dependsOn:{type:'array',items:{type:'integer'}},expectedOutput:{type:'string'},completionCriteria:{type:'string'}},required:['title','tool','input','dependsOn','expectedOutput','completionCriteria']}}},required:['goal','steps']} as const

export function validateAgentPlan(value:unknown):{goal:string;steps:ValidatedPlanStep[]}{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Agent plan must be an object.')
  const plan=value as Record<string,unknown>
  if(typeof plan.goal!=='string'||!plan.goal.trim()||plan.goal.length>1000||!Array.isArray(plan.steps)||plan.steps.length<2||plan.steps.length>6)throw new Error('Agent plan is outside the supported shape.')
  const steps=plan.steps.map((entry,index)=>{
    if(!entry||typeof entry!=='object'||Array.isArray(entry))throw new Error('Agent plan step is invalid.')
    const step=entry as Record<string,unknown>,tool=step.tool as PlannedTool
    let input:unknown;try{if(typeof step.input!=='string'||step.input.length>4000)throw new Error();input=JSON.parse(step.input)}catch{throw new Error('Agent plan tool input is not valid JSON.')}
    if(typeof step.title!=='string'||!step.title.trim()||step.title.length>120||!['project_context.get','canvas.list','asset.list','canvas_object.create_text','asset_specification.create'].includes(tool)||!validateToolInput(tool,input)||!Array.isArray(step.dependsOn)||step.dependsOn.some(dep=>!Number.isInteger(dep)||Number(dep)<0||Number(dep)>=index)||typeof step.expectedOutput!=='string'||step.expectedOutput.length>200||typeof step.completionCriteria!=='string'||step.completionCriteria.length>200)throw new Error('Agent plan step did not pass the versioned Tool Registry schema.')
    return{id:`step-${index+1}`,title:step.title,tool,input,dependsOn:step.dependsOn as number[],expectedOutput:step.expectedOutput,completionCriteria:step.completionCriteria}
  })
  return{goal:plan.goal,steps}
}

export function createMockPlan(intent:string){return validateAgentPlan({goal:`Review project context and prepare a safe first pass for: ${intent.slice(0,200)}`,steps:[{title:'Read project context',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'Project context',completionCriteria:'Context is available'},{title:'List project canvases',tool:'canvas.list',input:'{}',dependsOn:[0],expectedOutput:'Canvas list',completionCriteria:'Canvas records are available'}]})}
