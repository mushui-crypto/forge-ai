import { readCanvasReferenceSelection, resolveCanvasGenerationSources, type CanvasGeneration } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import type { CanvasObject } from '../../../../src/infrastructure/repository/domain.ts'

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
