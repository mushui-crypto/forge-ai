import {same} from '../infrastructure/repository/shared.ts'
import {canvasNodeLifetime,isCanvasGenerationNode} from '../infrastructure/repository/canvas-generation.ts'
import {canvasObjectInput,canvasObjectView,type CanvasObjectView} from '../presentation/canvas-mapper.ts'
import type {ConnectionCanvas} from '../services/workflow/canvas-connections.ts'

export function canvasChanges(base:ConnectionCanvas,objects:CanvasObjectView[]){
  const byId=new Map(base.objects.map(object=>[object.id,object]))
  const objectIds=objects.map(item=>item.id),wanted=new Set(objectIds)
  const deleteIds=base.document.objectIds.filter(id=>!wanted.has(id))
  const upsert=objects.flatMap(item=>{
    const old=byId.get(item.id),fields=canvasObjectInput(item)
    if(old&&same(fields,canvasObjectInput(canvasObjectView(old))))return []
    return [{...fields,id:item.id,projectId:base.document.projectId,documentId:base.document.id,revision:1}]
  })
  if(!upsert.length&&!deleteIds.length&&same(objectIds,base.document.objectIds))return null
  return {upsert,deleteIds,objectIds,expectedRevision:base.document.revision}
}

// Only a generation publishing a new run into the same node lifetime permits a 409 retry.
// Keep its output when further drag snapshots from before publication arrive in the same flight.
export function publishedGeometryRebase(base:ConnectionCanvas,fresh:ConnectionCanvas,conflict:Error){
  if(!same(base.document.objectIds,fresh.document.objectIds))throw conflict
  const originals=new Map(base.objects.map(object=>[object.id,object]))
  const updates=new Map<string,{before:CanvasObjectView;after:CanvasObjectView}>()
  for(const object of fresh.objects){
    const old=originals.get(object.id)
    if(!old)throw conflict
    if(old.revision===object.revision)continue
    if(!isCanvasGenerationNode(object.content)||object.source.kind!=='task'||object.source.taskRunId===old.source.taskRunId||
      canvasNodeLifetime(object.content)!==canvasNodeLifetime(old.content))throw conflict
    updates.set(object.id,{before:canvasObjectView(old),after:canvasObjectView(object)})
  }
  if(!updates.size)throw conflict
  return (objects:CanvasObjectView[])=>{
    if([...updates.keys()].some(id=>!objects.some(object=>object.id===id)))throw conflict
    return objects.map(item=>{
      const update=updates.get(item.id)
      if(!update||item.domainSource?.taskRunId===update.after.domainSource?.taskRunId)return item
      const geometry={x:item.x,y:item.y,width:item.width,height:item.height}
      if(!same(canvasObjectInput({...update.before,...geometry}),canvasObjectInput(item)))throw conflict
      const merged={...update.after}
      for(const key of ['x','y','width','height'] as const){
        if(item[key]===update.before[key])continue
        if(update.after[key]!==update.before[key]&&item[key]!==update.after[key])throw conflict
        merged[key]=item[key]
      }
      return merged
    })
  }
}
