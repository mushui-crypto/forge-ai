import type { Json } from './contract.ts'
import type { CanvasObject } from './domain.ts'

export function canvasHierarchy(object: CanvasObject):{parentId?:string;container?:"group"|"frame"} {
 const content=object.content
 if(!content||typeof content!=='object'||Array.isArray(content))return {}
 return {
  parentId:typeof content.parentId==='string'?content.parentId:undefined,
  container:content.container==='group'||content.container==='frame'?content.container:undefined,
 }
}

export function validCanvasHierarchy(objects:CanvasObject[]){
 const links=new Map(objects.map(object=>[object.id,canvasHierarchy(object)]))
 for(const [id,node] of links){
  const seen=new Set([id])
  for(let parent=node.parentId;parent;parent=links.get(parent)?.parentId){
   if(seen.has(parent)||!links.get(parent)?.container)return false
   seen.add(parent)
  }
 }
 return true
}

export function remapCanvasParent(object:CanvasObject,aliases:Record<string,string>):CanvasObject{
 const {parentId}=canvasHierarchy(object)
 if(!parentId||!aliases[parentId])return object
 return {...object,content:{...(object.content as Record<string,Json>),parentId:aliases[parentId]}}
}
