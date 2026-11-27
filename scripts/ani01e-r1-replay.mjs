import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { openAcceptanceLedger } from './lib/ani01e-ledger.mjs'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { deliverySummaryPrompt, deliverySummarySchema, renderDeliverySummary, validateDeliverySummary } from '../server/src/modules/agent-runtime/director-delivery-summary.ts'

export function replayDeliverySummary(result,counts){
 const {next}=validateDeliverySummary(result,counts)
 return renderDeliverySummary(counts,next)
}

async function replay(){
 const {rows,append}=await openAcceptanceLedger()
 const original=JSON.parse('['+(await readFile(process.env.FORGE_ANI01E_RECEIPTS,'utf8')).trim().split('\n').join(',')+']')
 const adapter=new TokenBoxAdapter(process.env,(url,options)=>{
  assert.ok(new URL(url).pathname.endsWith('/chat/completions'),'Text endpoint only')
  return fetch(url,options)
 })
 await Promise.all(['canvas-generate','canvas-mixed'].filter(sample=>!rows.some(row=>row.event==='reserved'&&row.sample===sample)).map(async sample=>{
  const turn=original.find(row=>row.event==='turn'&&row.sample===sample)
  assert.equal(turn?.state,'completed')
  assert.ok(turn.trace.some(item=>item.deliveryCount===turn.deliveries.length))
  const deliveries=await Promise.all(turn.deliveries.map(async delivery=>{
   const object=turn.media.find(item=>item.objectId===delivery.id)
   assert.match(object.sha256,/^[a-f0-9]{64}$/)
   const body=await readFile(join(process.env.FORGE_ANI01E_MEDIA_EVIDENCE,object.sha256+'.png'))
   assert.equal(createHash('sha256').update(body).digest('hex'),object.sha256)
   return {kind:delivery.kind,name:delivery.name,objectId:delivery.id,materialId:object.materialId,sha256:object.sha256}
  }))
  const counts={image:deliveries.filter(item=>item.kind==='image').length,text:0,candidates:0}
  const started=Date.now()
  let diagnostics={},response
  await append({event:'reserved',sample,purpose:'director.reply',model:adapter.availableModels.text,verifiedCount:counts.image})
  try{
   response=await adapter.structuredStreaming({projectId:'ani01e-r1-isolated',taskId:sample,source:'director.reply',
    prompt:deliverySummaryPrompt,context:JSON.stringify({verifiedCounts:counts,deliveries}),
    schema:deliverySummarySchema,verifiedDeliverySummary:true,maxOutputTokens:4800,onDiagnostic:value=>{diagnostics=value}})
   const reply=replayDeliverySummary(response.result,counts)
   await append({event:'result',sample,purpose:'director.reply',model:response.usage.modelId,requestId:response.requestId,
    elapsedMs:Date.now()-started,usage:response.usage,fee:null,diagnostics,actual:response.result,reply})
  }catch(error){
   await append({event:'result',sample,purpose:'director.reply',model:adapter.availableModels.text,
    requestId:response?.requestId??error.requestId??null,elapsedMs:Date.now()-started,
    usage:response?.usage??error.usage??null,fee:null,error:error.kind??error.message,diagnostics,reply:renderDeliverySummary(counts)})
  }
 }))
}

if(import.meta.main)await replay()
