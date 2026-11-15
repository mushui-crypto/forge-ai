import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {executionFixture,until} from './p09-c02-03-fixture.mjs'

export const originalText='对白：你好，FORGE 🌋\r\n第二行\n最后一行\t保留空格  '

export async function textExportFixture(options={}){
 const f=await executionFixture(options)
 try{
  const produce=async({terminal='succeeded',name='叙事文本',text=originalText}={})=>{
   const ids=terminal==='succeeded'?['A']:['A','B'],d=await f.graph(ids,ids.length===1?[]:[['A','B','dependency']],{A:{label:text},B:terminal==='failed'?{fail:true}:{delayMs:3000}}),canvas=await f.canvas(d,undefined,{reuse:true})
   const start=await f.call(f.actors.owner,canvas.path,'POST',f.body(d,canvas));assert.equal(start.status,202,JSON.stringify(start.error))
   const executionId=start.data.executionId,worker=await f.launch('worker')
   try{
    if(terminal==='cancelled'){
     await until(async()=>{
      const current=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}`)
      if(current.data?.nodes?.find(n=>n.nodeId==='A')?.status!=='succeeded')return false
      const cancelled=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}/cancel`,'POST',{expectedRevision:current.data.revision})
      // B may dispatch between read and cancel. Retry only the rejected CAS with a fresh revision.
      if(cancelled.status===409&&cancelled.error?.code==='REVISION_CONFLICT')return false
      assert.equal(cancelled.status,202,JSON.stringify(cancelled.error));return true
     },'A committed and cancellation accepted')
    }
    await until(async()=>{const r=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}`);return r.data?.execution.status===terminal},`Run ${terminal}`)
   }finally{await f.stop(worker)}
   const outputs=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}/outputs`),slot=outputs.data.items.flatMap(x=>x.slots).find(x=>x.dataType==='text@1')
   assert.ok(slot?.outputId)
   const promotion=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}/outputs/${slot.outputId}/promote`,'POST',{outputId:slot.outputId,name});assert.equal(promotion.status,201,JSON.stringify(promotion.error))
   return {...promotion.data,executionId,slot,text}
  }
  const promoted=await produce()
  const body=(source=promoted)=>({format:'original',sources:[{assetId:source.asset.id,assetVersionId:source.version.id}]})
  const prepare=(key=randomUUID(),actor=f.actors.owner,source=promoted)=>f.call(actor,f.root+'/exports','POST',body(source),key)
  const generate=(id,key=randomUUID(),actor=f.actors.owner)=>f.call(actor,`${f.root}/exports/${id}/generate`,'POST',{},key)
  const download=(id,actor=f.actors.owner,root=f.root)=>fetch(f.base+`${root}/exports/${id}/download`,{headers:actor?{cookie:actor.cookie}:{},signal:AbortSignal.timeout(15000)})
  return {...f,produce,promoted,exportBody:body,prepare,generate,download}
 }catch(error){await f.close();throw error}
}
