import type {CanvasSaveState} from '../../app/providers/useCanvasController.ts'
import {canvasObjectInput,resolveSnapshotIds, type CanvasObjectView as CanvasObject} from '../../presentation/canvas-mapper.ts'
import {isObject,same,stable} from '../../infrastructure/repository/shared.ts'

type CanvasEdit={before:CanvasObject[];after:CanvasObject[];planInverse?:string}
export type CanvasHistory=CanvasEdit|{connection:true}

export function historyStepAllowed(entry:CanvasHistory|undefined,canEdit:boolean,planBusy:boolean,state:CanvasSaveState,savePending?:()=>boolean):entry is CanvasHistory{
 if(!entry||!canEdit||planBusy||state==='Creating'||state==='Error'||state==='Conflict')return false
 if('connection' in entry||entry.planInverse)return state==='Saved'&&!savePending?.()
 return true
}

function applyFields(current:Record<string,unknown>,from:Record<string,unknown>,to:Record<string,unknown>){
 const result={...current}
 for(const key of new Set([...Object.keys(from),...Object.keys(to)])){
  const old=from[key],next=to[key]
  if(old===next||same(old,next))continue
  if(isObject(old)&&isObject(next)&&isObject(current[key])){
   result[key]=applyFields(current[key],old,next)
  }else if(key in to)result[key]=next
  else delete result[key]
 }
 return result
}

function applyObject(current:CanvasObject,from:CanvasObject,to:CanvasObject):CanvasObject{
 if(from===to)return current
 const result=applyFields(current,from,to) as CanvasObject
 // Apply the edit's serialized delta to the confirmed backing content too. A view field
 // restored to undefined can otherwise inherit the last saved value during serialization.
 if(isObject(result.domainContent)){
  const oldContent=canvasObjectInput(from).content,targetContent=canvasObjectInput(to).content
  if(isObject(oldContent)&&isObject(targetContent)){
   result.domainContent=applyFields(result.domainContent,oldContent,targetContent) as typeof result.domainContent
  }
 }
 if(current.revision===undefined)delete result.revision
 else result.revision=current.revision
 if(!same(from.references,to.references)){
  const removed=new Set(from.references?.map(stable)),added=new Set(to.references?.map(stable))
  const refs=(current.references??[]).filter(ref=>!removed.has(stable(ref))||added.has(stable(ref)))
  const existing=new Set(refs.map(stable))
  result.references=refs.concat((to.references??[]).filter(ref=>!removed.has(stable(ref))&&!existing.has(stable(ref))))
 }
 return result
}

export function historyObjects(current:CanvasObject[],entry:CanvasEdit,undoing:boolean,aliases:Record<string,string>){
 const from=resolveSnapshotIds(undoing?entry.after:entry.before,aliases)
 const to=resolveSnapshotIds(undoing?entry.before:entry.after,aliases)
 const before=new Map(from.map(object=>[object.id,object]))
 const after=new Map(to.map(object=>[object.id,object]))
 const next=resolveSnapshotIds(current,aliases).filter(object=>!before.has(object.id)||after.has(object.id))
  .map(object=>{
   const old=before.get(object.id),target=after.get(object.id)
   return old&&target?applyObject(object,old,target):object
  })
 // Reorder only the slots whose order was changed by this operation.
 const kept=from.filter(o=>after.has(o.id)),ordered=to.filter(o=>before.has(o.id))
 const moved=new Set(kept.filter((object,i)=>object.id!==ordered[i].id).map(o=>o.id))
 if(moved.size){
  const present=new Map(next.map(o=>[o.id,o]))
  const replacements=ordered.flatMap(o=>moved.has(o.id)&&present.has(o.id)?[present.get(o.id)!]:[])
  let index=0
  for(let i=0;i<next.length;i++)if(moved.has(next[i].id))next[i]=replacements[index++]
 }
 // Restore removed layers alongside their surviving neighbours, keeping newer layers intact.
 const present=new Set(next.map(o=>o.id))
 for(let i=to.length-1;i>=0;i--){
  const object=to[i]
  if(before.has(object.id)||present.has(object.id))continue
  const following=to.slice(i+1).find(o=>present.has(o.id))
  next.splice(following?next.findIndex(o=>o.id===following.id):next.length,0,object)
  present.add(object.id)
 }
 return next
}
