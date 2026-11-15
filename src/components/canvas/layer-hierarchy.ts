import type { CanvasObjectView as Layer } from '@/presentation/canvas-mapper'

export function layerFamily(items:Layer[],ids:string[]){
 const included=new Set(ids)
 for(let changed=true;changed;){
  changed=false
  for(const item of items)if(item.parentId&&included.has(item.parentId)&&!included.has(item.id)){
   included.add(item.id);changed=true
  }
 }
 return items.filter(item=>included.has(item.id))
}

export function rootLayers(items:Layer[],ids:string[]){
 const chosen=new Set(ids),byId=new Map(items.map(item=>[item.id,item]))
 return items.filter(item=>{
  if(!chosen.has(item.id))return false
  const seen=new Set([item.id])
  for(let parent=item.parentId;parent&&!seen.has(parent);parent=byId.get(parent)?.parentId){
   if(chosen.has(parent))return false
   seen.add(parent)
  }
  return true
 })
}

export function layerRows(items:Layer[]){
 const children=new Map<string|null,Layer[]>()
 for(const item of items){
  const parent=item.parentId??null
  const siblings=children.get(parent)??[]
  siblings.push(item);children.set(parent,siblings)
 }
 const rows:{object:Layer;depth:number}[]=[]
 const seen=new Set<string>()
 const visit=(object:Layer,depth:number)=>{
  if(seen.has(object.id))return
  seen.add(object.id);rows.push({object,depth})
  for(const child of children.get(object.id)??[])visit(child,depth+1)
 }
 for(const root of children.get(null)??[])visit(root,0)
 for(const item of items)visit(item,0)
 return rows
}
