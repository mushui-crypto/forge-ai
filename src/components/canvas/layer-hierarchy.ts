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

export function layerRows(items:Layer[],collapsed:ReadonlySet<string>=new Set()){
 const children=new Map<string|null,Layer[]>()
 for(const item of items){
  const parent=item.parentId??null
  const siblings=children.get(parent)??[]
  siblings.push(item);children.set(parent,siblings)
 }
 const rows:{object:Layer;depth:number;hasChildren:boolean}[]=[]
 const seen=new Set<string>()
 const visit=(root:Layer)=>{
  const pending=[{object:root,depth:0,hidden:false}]
  while(pending.length){
   const {object,depth,hidden}=pending.pop()!
   if(seen.has(object.id))continue
   seen.add(object.id)
   const nested=children.get(object.id)??[]
   if(!hidden)rows.push({object,depth,hasChildren:nested.length>0})
   const hideChildren=hidden||collapsed.has(object.id)
   for(let i=nested.length-1;i>=0;i--)pending.push({object:nested[i],depth:depth+1,hidden:hideChildren})
  }
 }
 for(const root of children.get(null)??[])visit(root)
 for(const item of items)if(!seen.has(item.id))visit(item)
 return rows
}
