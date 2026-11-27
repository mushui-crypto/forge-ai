import type {CanvasSaveState} from '../../app/providers/useCanvasController.ts'
import {resolveSnapshotIds, type CanvasObjectView as CanvasObject} from '../../presentation/canvas-mapper.ts'

type CanvasDeletion={deleted:CanvasObject[];before:CanvasObject[];after:CanvasObject[];planInverse?:string;movement?:boolean}
export type CanvasHistory=CanvasObject[]|CanvasDeletion|{connection:true}

export function historyStepAllowed(entry:CanvasHistory|undefined,canEdit:boolean,planBusy:boolean,state:CanvasSaveState,savePending?:()=>boolean):entry is CanvasHistory{
 if(!entry||!canEdit||planBusy||state==='Creating'||state==='Error'||state==='Conflict')return false
 if('connection' in entry||(!Array.isArray(entry)&&entry.planInverse))return state==='Saved'&&!savePending?.()
 return true
}

export function historyObjects(current:CanvasObject[],entry:Exclude<CanvasHistory,{connection:true}>,undoing:boolean,aliases:Record<string,string>){
 if(Array.isArray(entry))return resolveSnapshotIds(entry,aliases)
 if(entry.movement)return resolveSnapshotIds(undoing?entry.before:entry.after,aliases)
 return applyDeletionHistory(resolveSnapshotIds(current,aliases),{
  ...entry,deleted:resolveSnapshotIds(entry.deleted,aliases),
  before:resolveSnapshotIds(entry.before,aliases),after:resolveSnapshotIds(entry.after,aliases),
 },undoing)
}

function applyDeletionHistory(current:CanvasObject[],entry:CanvasDeletion,undoing:boolean){
 const ids=new Set(entry.deleted.map(object=>object.id))
 const before=new Map(entry.before.map(object=>[object.id,object]))
 const after=new Map(entry.after.map(object=>[object.id,object]))
 const next=current.filter(object=>undoing||!ids.has(object.id)).map(object=>{
  const old=before.get(object.id),remaining=after.get(object.id)
  if(!old||!remaining||old.references===remaining.references||
    !old.references?.some(ref=>ref.objectId&&ids.has(ref.objectId)))return object
  const from=undoing?remaining:old,to=undoing?old:remaining
  const key=(ref:NonNullable<CanvasObject['references']>[number])=>JSON.stringify(ref)
  const fromKeys=new Set(from.references?.map(key)),toKeys=new Set(to.references?.map(key))
  const refs=(object.references??[]).filter(ref=>!fromKeys.has(key(ref))||toKeys.has(key(ref)))
  const existing=new Set(refs.map(key))
  for(const ref of to.references??[]){
   if(!fromKeys.has(key(ref))&&!existing.has(key(ref)))refs.push(ref)
  }
  return {...object,references:refs}
 })
 if(undoing){
  const present=new Set(next.map(object=>object.id))
  for(const object of entry.deleted){
   if(present.has(object.id))continue
   const following=entry.before.slice(entry.before.findIndex(item=>item.id===object.id)+1).find(item=>present.has(item.id))
   const index=following?next.findIndex(item=>item.id===following.id):next.length
   next.splice(index,0,object)
   present.add(object.id)
  }
 }
 return next
}
