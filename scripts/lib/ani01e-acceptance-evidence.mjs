import { createHash } from 'node:crypto'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const sha256=value=>createHash('sha256').update(value).digest('hex')
const stable=value=>{
 if(Array.isArray(value))return value.map(stable)
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]))
 return value
}
export const fingerprint=value=>sha256(JSON.stringify(stable(value)))

export function inspectMarkdownSections(body,titles,{minimumBodyChars=24}={}){
 const lines=String(body??'').split(/\r?\n/), result={}
 for(const title of titles){
  const index=lines.findIndex(line=>{
   const match=line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
   return Boolean(match&&match[2].trim().includes(title))
  })
  if(index<0){result[title]={found:false,bodyChars:0,substantive:false};continue}
  const level=(lines[index].match(/^#+/)??[''])[0].length
  let end=lines.length
  for(let i=index+1;i<lines.length;i++){
   const next=lines[i].match(/^(#{1,6})\s+/)
   if(next&&next[1].length<=level){end=i;break}
  }
  const section=lines.slice(index+1,end).join('\n').replace(/[`*_>#|\-\s]/g,'')
  result[title]={found:true,bodyChars:section.length,substantive:section.length>=minimumBodyChars}
 }
 return result
}

export function invocationEvidence(rows,runId){
 return (Array.isArray(rows)?rows:[])
  .filter(row=>row.task_run_id===runId)
  .map(row=>{
   const payload=row.payload&&typeof row.payload==='object'?row.payload:{}
   const diagnostic=payload.diagnostic&&typeof payload.diagnostic==='object'?payload.diagnostic:null
   return {
    name:typeof payload.name==='string'?payload.name:null,
    status:typeof payload.status==='string'?payload.status:row.status??null,
    provider:payload.provider??row.provider??null,
    model:payload.model??row.model??null,
    requestId:payload.requestId??null,
    usage:payload.usage??row.usage??null,
    startedAt:payload.startedAt??row.started_at??null,
    completedAt:payload.completedAt??row.completed_at??null,
    diagnostics:diagnostic,
   }
  })
}

export function collectCoreRunEvidence({runId,conversationId,detail,refreshed,sectionTitles=[],environment={},submittedAt=null,firstVisibleAt=null,completedAt=null}){
 const messages=Array.isArray(detail?.messages)?detail.messages:[]
 const refreshedMessages=Array.isArray(refreshed?.messages)?refreshed.messages:[]
 const replies=messages.filter(item=>item.runId===runId&&item.role==='assistant')
 const reply=replies.length===1?replies[0]:null
 const refreshedReplies=refreshedMessages.filter(item=>item.runId===runId&&item.role==='assistant')
 const refreshedReply=refreshedReplies.length===1?refreshedReplies[0]:null
 const body=typeof reply?.content==='string'?reply.content:null
 const run=detail?.runs?.find(item=>item.id===runId)??null
 const refreshedRun=refreshed?.runs?.find(item=>item.id===runId)??null
 const sections=body===null?Object.fromEntries(sectionTitles.map(title=>[title,{found:false,bodyChars:0,substantive:false}])):inspectMarkdownSections(body,sectionTitles)
 const bodyHash=body===null?null:sha256(body)
 const refreshedBodyHash=typeof refreshedReply?.content==='string'?sha256(refreshedReply.content):null
 const uniqueReply=reply!==null&&refreshedReply!==null&&replies.length===1&&refreshedReplies.length===1
 const coreFailures=[]
 if(!run)coreFailures.push('run_missing')
 if(run?.jobState!=='completed')coreFailures.push('job_not_completed')
 if(run?.status!=='succeeded')coreFailures.push('run_not_succeeded')
 if(!uniqueReply)coreFailures.push('assistant_reply_missing_or_duplicated')
 if(!body)coreFailures.push('reply_body_missing')
 if(body&&refreshedBodyHash!==bodyHash)coreFailures.push('refresh_body_hash_mismatch')
 if(run?.deliveries?.length)coreFailures.push('unexpected_canvas_delivery')
 for(const [title,check] of Object.entries(sections))if(!check.substantive)coreFailures.push(`section_incomplete:${title}`)
 return {
  event:'core_run_evidence',capturedAt:new Date().toISOString(),environment,conversationId,runId,
  submittedAt,firstVisibleAt,completedAt,
  finalRunStatus:run?.status??null,finalJobState:run?.jobState??null,
  refreshedRunStatus:refreshedRun?.status??null,refreshedJobState:refreshedRun?.jobState??null,
  assistantReplyCount:replies.length,refreshedAssistantReplyCount:refreshedReplies.length,
  messageId:reply?.id??null,messageKind:reply?.kind??null,bodyChars:body?.length??null,
  bodySha256:bodyHash,refreshedBodySha256:refreshedBodyHash,refreshSame:Boolean(bodyHash&&bodyHash===refreshedBodyHash),
  sections,canvasDeliveryCount:run?.deliveries?.length??null,
  refreshedCanvasDeliveryCount:refreshedRun?.deliveries?.length??null,
  coreFailures,corePassed:coreFailures.length===0,
  body,
 }
}

export async function appendEvidenceDurably(path,record){
 await mkdir(dirname(path),{recursive:true,mode:0o700})
 const handle=await open(path,'a',0o600)
 try{await handle.writeFile(JSON.stringify(record)+'\n');await handle.sync()}finally{await handle.close()}
}

export async function persistPrivateBody(path,body){
 await mkdir(dirname(path),{recursive:true,mode:0o700})
 const handle=await open(path,'wx',0o600)
 try{await handle.writeFile(body,'utf8');await handle.sync()}finally{await handle.close()}
 return {path,bytes:Buffer.byteLength(body),sha256:sha256(body)}
}

export async function persistRunEvidence({ledgerPath,bodyPath,evidence}){
 const {body,...summary}=evidence
 let bodyFile=null,bodyPersistenceError=null
 if(typeof body==='string'){
  try{bodyFile=await persistPrivateBody(bodyPath,body)}catch(error){bodyPersistenceError=error instanceof Error?error.message:String(error)}
 }
 const record={...summary,bodyFile,bodyPersistenceError}
 await appendEvidenceDurably(ledgerPath,record)
 return record
}
