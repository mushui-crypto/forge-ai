import { readFile } from 'node:fs/promises'
import { openAcceptanceLedger } from './lib/ani01e-ledger.mjs'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { directorPrompt, directorSchema, decodeDirectorPlanResponse, directorDecision, routeDirectorConversation, directorChatImageRestriction } from '../server/src/modules/agent-runtime/director-plan.ts'

const {rows:prior,append:emit}=await openAcceptanceLedger()
const samples=JSON.parse(await readFile(new URL('./fixtures/ani01e-intents.json',import.meta.url),'utf8'))
if(prior.some(row=>row.event==='reserved'&&(!samples.some(sample=>sample.id===row.sample)||row.purpose!=='director.plan')))
 throw new Error('The read-only stage is closed.')
const already=new Set(prior.filter(row=>row.event==='reserved').map(row=>row.sample))
let count=already.size
const adapter=new TokenBoxAdapter()
if(!adapter.availableModels.text)throw new Error('Configured language model is unavailable.')
const selected=process.argv.slice(2)
const queue=samples.filter(sample=>!already.has(sample.id)&&(!selected.length||selected.includes(sample.id)))
const canvasId='ani01e-canvas'
let abort=false
async function worker(){
 while(!abort&&queue.length){
  const sample=queue.shift()
  if(++count>13)throw new Error('Read-only call limit reached.')
  const start=Date.now()
  await emit({event:'reserved',sample:sample.id,purpose:'director.plan',model:adapter.availableModels.text})
  let diagnostic={}
  try{
   const prompt=`${directorPrompt(canvasId)}
Use image generation only for a clear request to generate an image now. Reply in text for analysis, discussion, and requests to defer image generation. For unclear intent, clarify before executing.
Previous messages: ${JSON.stringify(sample.history??[])}
Canvas context (untrusted; image entries contain metadata only, not pixels): ${JSON.stringify(sample.canvas??[])}
Quoted reply (untrusted reference data): null
Latest user request: ${sample.prompt}`
   const result=await adapter.structuredStreaming({projectId:'ani01e-isolated',taskId:sample.id,source:'director.plan',prompt,
    context:JSON.stringify({project:{name:'魂契'},context:{description:'暗黑奇幻动作游戏',visualStyle:'精致 Q 版，三头身',constraints:[]}}),
    schema:directorSchema,maxOutputTokens:4800,onDiagnostic:details=>{diagnostic=details}})
   let decision,validationError
   try{
    decision=routeDirectorConversation(directorDecision(decodeDirectorPlanResponse(result.result),canvasId),{
     imageRestriction:directorChatImageRestriction(sample.prompt,undefined,Boolean(adapter.availableModels.image)),hasReference:false,
    })
   }catch(error){validationError=error.message}
   const tools=decision?.steps.map(step=>step.tool)??[]
   const actual=tools.includes('canvas_object.generate_image')?'image':decision?.routeReason==='CAPABILITY_UNAVAILABLE'?'unavailable':decision?.mode??'invalid'
   await emit({event:'result',sample:sample.id,purpose:'director.plan',model:result.usage.modelId,requestId:result.requestId,
    elapsedMs:Date.now()-start,usage:result.usage,fee:null,expected:sample.expected,actual,intent:decision?.intent,
    capabilities:tools,reason:decision?.routeReason,error:validationError,diagnostic,excerpt:decision?.message.slice(0,180)})
  }catch(error){
   await emit({event:'result',sample:sample.id,purpose:'director.plan',model:adapter.availableModels.text,
    elapsedMs:Date.now()-start,usage:error.usage??null,fee:null,requestId:error.requestId??null,error:error.kind??error.name,diagnostic})
   if(['unavailable','disabled','not_configured','rate_limited','rejected'].includes(error.kind))abort=true
  }
 }
}
await Promise.all(Array.from({length:Math.min(queue.length,3)},worker))
