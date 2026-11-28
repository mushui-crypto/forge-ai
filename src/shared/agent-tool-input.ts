/** Frozen P08 input contract. Execution, schemas and authorization belong to callers. */
export type AgentToolName='project_context.get'|'canvas.list'|'asset.list'|'canvas_object.create_text'|'asset_specification.create'

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).every(key=>keys.includes(key))
const finite=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)
export function validateToolInput(name:AgentToolName,value:unknown):value is Record<string,unknown>{
 if(!object(value))return false
 if(name==='project_context.get'||name==='canvas.list'||name==='asset.list')return Object.keys(value).length===0
 if(name==='canvas_object.create_text')return exact(value,['documentId','text','x','y','width','height'])&&Object.keys(value).length===6&&typeof value.documentId==='string'&&!!value.documentId.trim()&&typeof value.text==='string'&&!!value.text.trim()&&value.text.length<=3000&&[value.x,value.y,value.width,value.height].every(finite)&&Number(value.width)>0&&Number(value.height)>0
 return exact(value,['name','usage','visualStyle','engine','constraints'])&&Object.keys(value).length===5&&typeof value.name==='string'&&!!value.name.trim()&&value.name.length<=100&&typeof value.usage==='string'&&!!value.usage.trim()&&value.usage.length<=200&&typeof value.visualStyle==='string'&&value.visualStyle.length<=200&&(value.engine===null||typeof value.engine==='string')&&Array.isArray(value.constraints)&&value.constraints.every(item=>typeof item==='string'&&item.length<=200)
}
