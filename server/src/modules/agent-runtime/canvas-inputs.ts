import { readCanvasReferenceSelection, resolveCanvasGenerationSources, type CanvasGeneration } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import type { CanvasObject } from '../../../../src/infrastructure/repository/domain.ts'

export function canvasImageMaterialId(object:CanvasObject|undefined){
 if(!object||(object.kind!=='image'&&object.kind!=='reference'))return
 const content=object.content
 const material=content&&typeof content==='object'&&!Array.isArray(content)?content.material:null
 if(material&&typeof material==='object'&&!Array.isArray(material)&&typeof material.id==='string'&&!material.mock&&
   ['image/png','image/jpeg','image/webp'].includes(String(material.mediaType)))return material.id
}

// The same material checks apply to selected context and to the runner's ambient canvas list.
export const eligibleCanvasContext=`(o.payload->>'kind'='text' OR (
 o.payload->>'kind' IN ('image','reference') AND COALESCE(o.payload#>>'{content,material,mock}','false')='false'
 AND EXISTS (SELECT 1 FROM material_metadata m WHERE m.project_id=o.project_id AND m.material_id=o.payload#>>'{content,material,id}'
   AND m.storage_key IS NOT NULL AND m.payload->>'storageState' IN ('verified','referenced')
   AND m.payload->>'mediaType' IN ('image/png','image/jpeg','image/webp') AND m.payload->>'mediaType'=o.payload#>>'{content,material,mediaType}')))`

export const canvasInputSeparator='\n\n已连接来源：\n'

export function collectCanvasInputs(objects:CanvasObject[],targetId:string,type:CanvasGeneration['type']){
 const sources:CanvasObject[]=[]
 const lines:string[]=[]
 let referenceMaterialId:string|undefined
 const connected=objects.filter(source=>source.id!==targetId&&source.references.some(ref=>ref.objectId===targetId))
 const selected=type==='image'?readCanvasReferenceSelection(objects.find(item=>item.id===targetId)?.content):undefined
 const rows=resolveCanvasGenerationSources(connected,type,source=>{
  const content=source.content
  return content&&typeof content==='object'&&!Array.isArray(content)?content:{}
 },selected)
 for(const {source,text,reference} of rows){
  if(!text&&!reference)continue
  if(reference)referenceMaterialId=reference
  const content=source.content as {name?:unknown}
  sources.push(source)
  const name=typeof content.name==='string'?content.name.slice(0,160):'来源'
  lines.push(`${name}：${text||'参考图片'}`)
 }
 return {sources,context:lines.join('\n').slice(0,6500),referenceMaterialId,missingReference:Boolean(selected&&!referenceMaterialId)}
}
