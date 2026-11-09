import {contractError,fail,type AsyncResult} from '../../infrastructure/result/result.ts'
import type {CanvasService} from '../canvas/canvas-service.ts'
import type {AssetService} from '../asset/asset-service.ts'
import type {ProjectService} from '../project/project-service.ts'
import type {PlannedTool} from '../../infrastructure/repository/agent-runtime-repository.ts'

type Ports={project:ProjectService;canvas:CanvasService;asset:AssetService}
type Scope={projectId:string;taskId:string;taskRunId:string;actorId:string;idempotencyKey:string}
const failInput=()=>fail(contractError('VALIDATION_ERROR','Tool 参数未通过 Registry Schema 校验。',false))
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).every(key=>keys.includes(key))
const finite=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)
export function validateToolInput(name:PlannedTool,value:unknown):value is Record<string,unknown>{
 if(!object(value))return false
 if(name==='project_context.get'||name==='canvas.list'||name==='asset.list')return Object.keys(value).length===0
 if(name==='canvas_object.create_text')return exact(value,['documentId','text','x','y','width','height'])&&Object.keys(value).length===6&&typeof value.documentId==='string'&&!!value.documentId.trim()&&typeof value.text==='string'&&!!value.text.trim()&&value.text.length<=3000&&[value.x,value.y,value.width,value.height].every(finite)&&Number(value.width)>0&&Number(value.height)>0
 return exact(value,['name','usage','visualStyle','engine','constraints'])&&Object.keys(value).length===5&&typeof value.name==='string'&&!!value.name.trim()&&value.name.length<=100&&typeof value.usage==='string'&&!!value.usage.trim()&&value.usage.length<=200&&typeof value.visualStyle==='string'&&value.visualStyle.length<=200&&(value.engine===null||typeof value.engine==='string')&&Array.isArray(value.constraints)&&value.constraints.every(item=>typeof item==='string'&&item.length<=200)
}

/** First-party project-scoped tools. Every write is create-only and receives a server-generated idempotency key. */
export function createToolRegistry(ports:Ports){
 return {
  names:['project_context.get','canvas.list','asset.list','canvas_object.create_text','asset_specification.create'] as const,
  async execute(name:PlannedTool,input:unknown,scope:Scope):AsyncResult<unknown>{
   if(!validateToolInput(name,input))return failInput()
   if(name==='project_context.get'){
    if(!exact(input,[]))return failInput()
    const result=await ports.project.get({projectId:scope.projectId});if(!result.ok)return result
    return {ok:true,value:{project:{id:result.value.project.id,name:result.value.project.name},context:result.value.context}}
   }
   if(name==='canvas.list'){
    if(!exact(input,[]))return failInput()
    const result=await ports.canvas.list({projectId:scope.projectId});if(!result.ok)return result
    return {ok:true,value:result.value.items.map(item=>({id:item.id,revision:item.revision}))}
   }
   if(name==='asset.list'){
    if(!exact(input,[]))return failInput()
    const result=await ports.asset.list({projectId:scope.projectId});if(!result.ok)return result
    return {ok:true,value:result.value.items.map(item=>({id:item.id,name:item.name,type:item.type,currentVersionId:item.currentVersionId}))}
   }
   if(name==='canvas_object.create_text'){
    if(!exact(input,['documentId','text','x','y','width','height'])||typeof input.documentId!=='string'||!input.documentId.trim()||typeof input.text!=='string'||!input.text.trim()||input.text.length>3000||![input.x,input.y,input.width,input.height].every(finite)||Number(input.width)<=0||Number(input.height)<=0)return failInput()
    const current=await ports.canvas.get({projectId:scope.projectId,documentId:input.documentId});if(!current.ok)return current
    const result=await ports.canvas.saveObject({projectId:scope.projectId,documentId:input.documentId,expectedRevision:current.value.document.revision,actorId:scope.actorId,idempotencyKey:scope.idempotencyKey,object:{kind:'text',position:{x:Number(input.x),y:Number(input.y)},size:{width:Number(input.width),height:Number(input.height)},content:{text:input.text.trim()},references:[],source:{kind:'task',taskId:scope.taskId,taskRunId:scope.taskRunId}}})
    return result.ok?{ok:true,value:{kind:'canvas_object',id:result.value.id,documentId:result.value.documentId}}:result
   }
   if(name==='asset_specification.create'){
    const allowed=['name','usage','visualStyle','engine','constraints']
    if(!exact(input,allowed)||typeof input.name!=='string'||!input.name.trim()||input.name.length>100||typeof input.usage!=='string'||!input.usage.trim()||input.usage.length>200||typeof input.visualStyle!=='string'||input.visualStyle.length>200||!(input.engine===null||typeof input.engine==='string')||!Array.isArray(input.constraints)||input.constraints.some(item=>typeof item!=='string'||item.length>200))return failInput()
    const specification={usage:input.usage,visualStyle:input.visualStyle,target:{width:null,height:null,format:'json',engine:input.engine},constraints:input.constraints as string[],referenceAssetIds:[]}
    const serialized=JSON.stringify(specification),material=await ports.asset.saveMaterial({projectId:scope.projectId,actorId:scope.actorId,idempotencyKey:`${scope.idempotencyKey}:material`,bytes:new Blob([serialized],{type:'application/json'}),fileName:null,mediaType:'application/json',mock:false});if(!material.ok)return material
    const created=await ports.asset.create({projectId:scope.projectId,actorId:scope.actorId,idempotencyKey:scope.idempotencyKey,name:input.name.trim(),type:'generated',spec:specification,material:material.value.ref,actual:material.value.metadata.actual,source:{kind:'task',taskId:scope.taskId,taskRunId:scope.taskRunId},independent:true,existingAssetId:null})
    return created.ok?{ok:true,value:{kind:'asset_specification',assetId:created.value.asset.id,versionId:created.value.version.id}}:created
   }
   return fail(contractError('VALIDATION_ERROR','Tool 不在 Registry 中。',false))
  },
 }
}
