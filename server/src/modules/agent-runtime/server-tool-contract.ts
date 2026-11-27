import { workflowImageRatios } from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import { parseCanvasRatio } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import {assetSkills, directions, validateSkillInput} from '../asset-skills/contract.ts'
import type { PlanReview } from '../../../../src/agent/plan-review-contract.ts'
import { validateToolInput } from '../../../../src/services/agent/tool-registry.ts'
import type { AgentPlanDetail } from '../../../../src/infrastructure/repository/agent-runtime-repository.ts'

export const serverToolSchemaVersion=1 as const

export const productionContextTools = ['production_brief.get','production_plan.get','production_workflow.list'] as const
export const isProductionContextTool = (tool: unknown) => productionContextTools.some(name=>name===tool)
export const mixedProductionContextPlan = (steps: readonly {tool:unknown}[]) =>
  steps.some(step=>isProductionContextTool(step.tool)) && steps.some(step=>!isProductionContextTool(step.tool))

export type ServerToolName=
  |typeof productionContextTools[number]
  |'asset_skill.execute'
  |'project_context.get'|'canvas.list'|'asset.list'|'canvas_object.create_text'|'asset_specification.create'
  |'canvas_object.generate_image'|'workflow.query'|'material.query'|'canvas_object.update'|'asset.create'|'asset_version.create'|'material_reference.create'

export type ServerPlanStep=Omit<AgentPlanDetail['steps'][number],'tool'>&{tool:ServerToolName;description?:string}
export type ServerPlanDetail=Omit<AgentPlanDetail,'steps'>&{serverToolSchemaVersion:1;steps:ServerPlanStep[];review?:PlanReview}

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const keys=(value:Record<string,unknown>,required:string[])=>Object.keys(value).every(key=>required.includes(key))&&required.every(key=>key in value)
const text=(value:unknown,max:number,min=0)=>typeof value==='string'&&value.length>=min&&value.length<=max
const nullableText=(value:unknown,max:number)=>value===null||text(value,max,1)
const finite=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)
const nullableNumber=(value:unknown)=>value===null||finite(value)
const stringList=(value:unknown,maxItems=40,maxLength=200)=>Array.isArray(value)&&value.length<=maxItems&&value.every(item=>text(item,maxLength))

const idSchema={type:'string',minLength:1,maxLength:160}
const revisionSchema={type:'integer',minimum:1,maximum:2147483647}
const planRevisionSchema={type:'object',additionalProperties:false,properties:{planId:idSchema,revision:revisionSchema},required:['planId','revision']}
const isRevision=(value:unknown)=>typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=2147483647
const isId=(value:unknown)=>text(value,160,1)&&String(value).trim()===value

export const serverToolSchemas:Record<ServerToolName,Record<string,unknown>>={
  'asset_skill.execute':{type:'object',additionalProperties:false,properties:{skill:{enum:[...assetSkills,'game-ui-layer-extraction']},source_asset_id:idSchema,source_canvas_object_id:idSchema,source_asset_version_id:idSchema,canvas_id:idSchema,intent:{type:'string',minLength:1,maxLength:2000},direction:{enum:directions},base_asset_id:idSchema,base_version_id:idSchema,character_group_id:idSchema,repair_notes:{type:'string',maxLength:1000}},required:['skill','intent']},
  'production_brief.get':planRevisionSchema,
  'production_plan.get':planRevisionSchema,
  'production_workflow.list':{oneOf:[
    {type:'object',additionalProperties:false,properties:{mode:{const:'catalog'},archived:{type:'boolean'},after:{anyOf:[idSchema,{type:'null'}]}},required:['mode','archived','after']},
    {type:'object',additionalProperties:false,properties:{mode:{const:'revision'},definitionId:idSchema,revision:revisionSchema},required:['mode','definitionId','revision']},
  ]},
  'project_context.get':{type:'object',additionalProperties:false,properties:{},required:[]},
  'canvas.list':{type:'object',additionalProperties:false,properties:{},required:[]},
  'asset.list':{type:'object',additionalProperties:false,properties:{},required:[]},
  'canvas_object.create_text':{type:'object',additionalProperties:false,properties:{documentId:{type:'string'},text:{type:'string',maxLength:3000},x:{type:'number'},y:{type:'number'},width:{type:'number',exclusiveMinimum:0},height:{type:'number',exclusiveMinimum:0}},required:['documentId','text','x','y','width','height']},
  'canvas_object.generate_image':{type:'object',additionalProperties:false,properties:{documentId:{type:'string'},name:{type:'string',maxLength:100},prompt:{type:'string',maxLength:6000},referenceObjectId:{type:['string','null'],minLength:1,maxLength:160},aspectRatio:{type:['string','null'],enum:[...workflowImageRatios,null]}},required:['documentId','name','prompt']},
  'asset_specification.create':{type:'object',additionalProperties:false,properties:{name:{type:'string',maxLength:100},usage:{type:'string',maxLength:200},visualStyle:{type:'string',maxLength:200},engine:{type:['string','null']},constraints:{type:'array',maxItems:40,items:{type:'string',maxLength:200}}},required:['name','usage','visualStyle','engine','constraints']},
  'workflow.query':{type:'object',additionalProperties:false,properties:{resource:{type:'string',enum:['definitions','executions']},id:{type:['string','null']}},required:['resource','id']},
  'material.query':{type:'object',additionalProperties:false,properties:{materialId:{type:['string','null']}},required:['materialId']},
  'canvas_object.update':{type:'object',additionalProperties:false,properties:{documentId:{type:'string'},objectId:{type:'string'},text:{type:['string','null'],maxLength:3000},x:{type:['number','null']},y:{type:['number','null']},width:{type:['number','null'],exclusiveMinimum:0},height:{type:['number','null'],exclusiveMinimum:0}},required:['documentId','objectId','text','x','y','width','height']},
  'asset.create':{type:'object',additionalProperties:false,properties:{name:{type:'string',maxLength:160},type:{type:'string',maxLength:80},description:{type:'string',maxLength:4000},tags:{type:'array',maxItems:40,items:{type:'string',maxLength:80}},usage:{type:'string',maxLength:200},visualStyle:{type:'string',maxLength:200},engine:{type:['string','null']},constraints:{type:'array',maxItems:40,items:{type:'string',maxLength:200}},materialId:{type:'string'}},required:['name','type','description','tags','usage','visualStyle','engine','constraints','materialId']},
  'asset_version.create':{type:'object',additionalProperties:false,properties:{assetId:{type:'string'},materialId:{type:'string'},changeNote:{type:'string',maxLength:500}},required:['assetId','materialId','changeNote']},
  'material_reference.create':{type:'object',additionalProperties:false,properties:{assetId:{type:'string'},versionId:{type:'string'},materialId:{type:'string'}},required:['assetId','versionId','materialId']},
}

const legacyNames=new Set<ServerToolName>(['project_context.get','canvas.list','asset.list','canvas_object.create_text','asset_specification.create'])

export function validateServerToolInput(tool:unknown,value:unknown):value is Record<string,unknown>{
  if(typeof tool!=='string'||!record(value))return false
  if(legacyNames.has(tool as ServerToolName))return validateToolInput(tool as Parameters<typeof validateToolInput>[0],value)
  switch(tool as ServerToolName){
    case'asset_skill.execute':return validateSkillInput(value)
    case'production_brief.get':
    case'production_plan.get':return keys(value,['planId','revision'])&&isId(value.planId)&&isRevision(value.revision)
    case'production_workflow.list':return value.mode==='catalog'
      ? keys(value,['mode','archived','after'])&&typeof value.archived==='boolean'&&(value.after===null||isId(value.after))
      : value.mode==='revision'&&keys(value,['mode','definitionId','revision'])&&isId(value.definitionId)&&isRevision(value.revision)
    case'canvas_object.generate_image':return keys(value,['documentId','name','prompt',...(Object.hasOwn(value,'aspectRatio')?['aspectRatio']:[]),...(Object.hasOwn(value,'referenceObjectId')?['referenceObjectId']:[])])&&(value.referenceObjectId==null||isId(value.referenceObjectId))&&(value.aspectRatio==null||workflowImageRatios.includes(String(value.aspectRatio))&&parseCanvasRatio(value.aspectRatio)!==null)&&text(value.documentId,120,1)&&text(value.name,100,1)&&Boolean(String(value.name).trim())&&text(value.prompt,6000,1)&&Boolean(String(value.prompt).trim())
    case'workflow.query':return keys(value,['resource','id'])&&(value.resource==='definitions'||value.resource==='executions')&&nullableText(value.id,120)
    case'material.query':return keys(value,['materialId'])&&nullableText(value.materialId,120)
    case'canvas_object.update':return keys(value,['documentId','objectId','text','x','y','width','height'])&&text(value.documentId,120,1)&&text(value.objectId,120,1)&&nullableText(value.text,3000)&&nullableNumber(value.x)&&nullableNumber(value.y)&&nullableNumber(value.width)&&nullableNumber(value.height)&&(value.width===null||Number(value.width)>0)&&(value.height===null||Number(value.height)>0)&&[value.text,value.x,value.y,value.width,value.height].some(item=>item!==null)
    case'asset.create':return keys(value,['name','type','description','tags','usage','visualStyle','engine','constraints','materialId'])&&text(value.name,160,1)&&text(value.type,80,1)&&text(value.description,4000)&&stringList(value.tags,40,80)&&text(value.usage,200,1)&&text(value.visualStyle,200)&&nullableText(value.engine,120)&&stringList(value.constraints)&&text(value.materialId,120,1)
    case'asset_version.create':return keys(value,['assetId','materialId','changeNote'])&&text(value.assetId,120,1)&&text(value.materialId,120,1)&&text(value.changeNote,500,1)
    case'material_reference.create':return keys(value,['assetId','versionId','materialId'])&&text(value.assetId,120,1)&&text(value.versionId,120,1)&&text(value.materialId,120,1)
    default:return false
  }
}

export function validateServerAgentPlan(value:unknown):{goal:string;steps:ServerPlanStep[]}{
  if(!record(value)||!text(value.goal,1000,1)||!Array.isArray(value.steps)||value.steps.length<2||value.steps.length>6)throw new Error('Agent plan is outside the supported Server Mode shape.')
  const steps=value.steps.map((entry,index)=>{
    if(!record(entry)||!text(entry.title,120,1)||typeof entry.tool!=='string'||!validateServerToolInput(entry.tool,(()=>{try{return JSON.parse(String(entry.input))}catch{return null}})())||typeof entry.input!=='string'||entry.input.length>4000||!Array.isArray(entry.dependsOn)||entry.dependsOn.some(dependency=>!Number.isInteger(dependency)||Number(dependency)<0||Number(dependency)>=index)||!text(entry.expectedOutput,200)||!text(entry.completionCriteria,200))throw new Error('Agent plan step did not pass Server Tool Registry Schema Version 1.')
    return{id:`step-${index+1}`,title:entry.title as string,tool:entry.tool as ServerToolName,input:JSON.parse(entry.input as string) as Record<string,unknown>,dependsOn:entry.dependsOn as number[],expectedOutput:entry.expectedOutput as string,completionCriteria:entry.completionCriteria as string}
  })
  if(mixedProductionContextPlan(steps))throw new Error('Production context plans must contain only production context tools.')
  return{goal:value.goal as string,steps}
}

export function serverPlanSchema(){
  return{type:'object',additionalProperties:false,properties:{goal:{type:'string',minLength:1,maxLength:1000},steps:{type:'array',minItems:2,maxItems:6,items:{type:'object',additionalProperties:false,properties:{title:{type:'string',minLength:1,maxLength:120},tool:{type:'string',enum:Object.keys(serverToolSchemas)},input:{type:'string',maxLength:4000},dependsOn:{type:'array',items:{type:'integer',minimum:0}},expectedOutput:{type:'string',maxLength:200},completionCriteria:{type:'string',maxLength:200}},required:['title','tool','input','dependsOn','expectedOutput','completionCriteria']} }},required:['goal','steps']}
}
