import {SkillModelAuthorizations} from './model-authorizations.ts'
import {createHash, timingSafeEqual} from 'node:crypto'
import {createServer} from 'node:http'
import {getTokenBoxConfig} from '../../../tokenbox-gateway.mjs'
import {ModelProviderError, TokenBoxAdapter} from '../agent-runtime/tokenbox-adapter.ts'
import {maxResultBytes,maxSourceBytes, normalizeSkill, validSourceIdentity, validateSkillInput} from './contract.ts'
import {separateCharacter} from './character.ts'
import {runCharacterDirectionRepair,runImageSkill} from './image-skills.ts'
import {readCharacterConsistencyTolerances} from './multiview.ts'

import {ModelSlots} from './concurrency.ts'
import {MultiviewCheckpoints} from './multiview-checkpoint.ts'

type Result = Awaited<ReturnType<typeof separateCharacter | typeof runImageSkill | typeof runCharacterDirectionRepair>>
type Job = {authorizations?:SkillModelAuthorizations;identity:string; status:string; code?:string; controller:AbortController; result?:Result; touched:number}
const jobs = new Map<string, Job>()
const token = process.env.FORGE_ASSET_WORKER_TOKEN
if (!token || token.length < 24) throw Error('FORGE_ASSET_WORKER_TOKEN requires at least 24 characters')
const secret = createHash('sha256').update(`Bearer ${token}`).digest()
const {llm:model,image:imageModel} = getTokenBoxConfig(process.env)
const provider = new TokenBoxAdapter()
const parsedLimit = Number(process.env.FORGE_AI_MAX_CONCURRENT ?? 4)
const maxModelConcurrency = Number.isSafeInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : 1
const slots = new ModelSlots(maxModelConcurrency)
const checkpoints = new MultiviewCheckpoints()
const parsedQueue = Number(process.env.FORGE_ASSET_WORKER_MAX_QUEUE ?? 8)
const maxQueue = Number.isSafeInteger(parsedQueue) ? Math.min(31,Math.max(0,parsedQueue)) : 8
const pendingQueue: {job:Job; execute:()=>Promise<void>}[] = []
let executing = false
function startNext() {
  if (executing) return
  const next = pendingQueue.shift()
  if (!next) return
  executing = true
  next.job.touched = Date.now()
  void next.execute().finally(()=>{
    next.job.touched = Date.now()
    executing = false
    startNext()
  })
}
const ttl = 30 * 60 * 1000
const active = (job: Job) => ['queued','analyzing','processing','validating'].includes(job.status)
const cleanup = setInterval(() => {
  for (const [key, job] of jobs) {
    if (active(job)) job.touched=Date.now()
    else if (Date.now()-job.touched > ttl) jobs.delete(key)
  }
}, 60000)
cleanup.unref()

createServer(async (req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, {'content-type':'application/json','cache-control':'no-store'})
    res.end(JSON.stringify(body))
  }
  const path = req.url ?? ''
  if (!timingSafeEqual(secret, createHash('sha256').update(req.headers.authorization ?? '').digest()))
    return json(401,{code:'UNAUTHORIZED'})
  if (req.method==='GET' && path==='/health')
    return json(200,{configured:model.configured && process.env.FORGE_AI_ENABLED==='true', skills:!model.configured?[]:imageModel.configured?['character-layer-separation','character-multiview','game-ui-layer-reconstruction']:['character-layer-separation']})
  const match = /^\/jobs\/([a-zA-Z0-9_-]{1,160})(?:\/(preview|bundle|manifest|metered|ack))?$/.exec(path)
  if (!match) return json(404,{code:'NOT_FOUND'})
  const [,key,artifact] = match
  try {
    if (req.method==='PUT' && (!artifact||artifact==='metered')) {
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of req) {
        length += chunk.length
        if (length > (maxSourceBytes+maxResultBytes)*4/3+32768) return json(413,{code:'ASSET_SOURCE_SIZE'})
        chunks.push(chunk)
      }
      const {image,sha256,base_bundle,source_identity,...input} = JSON.parse(Buffer.concat(chunks).toString())
      if (!validateSkillInput(input) || (source_identity!==undefined && !validSourceIdentity(source_identity)) || typeof image!=='string' || typeof sha256!=='string')
        return json(422,{code:'ASSET_INPUT'})
      const bytes = Buffer.from(image,'base64')
      if (!bytes.length || bytes.length>maxSourceBytes || createHash('sha256').update(bytes).digest('hex')!==sha256)
        return json(422,{code:'ASSET_SOURCE_HASH'})
      const skill = normalizeSkill(input.skill)
      const repairBundle=typeof base_bundle==='string'&&base_bundle.length<=maxResultBytes*4/3?Buffer.from(base_bundle,'base64'):undefined
      if(input.direction&&(!repairBundle||repairBundle.length<4||repairBundle.readUInt32LE(0)!==0x04034b50))return json(422,{code:'ASSET_BASE_BUNDLE'})
      const checkpointScope=[input.source_asset_id,input.source_asset_version_id,input.source_canvas_object_id,input.canvas_id,
        source_identity?.projectId,source_identity?.sourceKind,source_identity?.sourceId,source_identity?.versionId,
        source_identity?.canvasId,source_identity?.materialId].map(id=>id??'')
      const identity = JSON.stringify([artifact,skill,checkpointScope,input.intent,sha256,input.direction,input.base_asset_id,
        input.base_version_id,input.character_group_id,input.repair_notes,repairBundle&&createHash('sha256').update(repairBundle).digest('hex')])
      const old = jobs.get(key)
      if (old) return json(old.identity===identity?200:409,{status:old.status})
      if (req.headers['if-match']==='*') return json(404,{code:'NOT_FOUND'})
      if (executing && pendingQueue.length>=maxQueue) return json(503,{code:'ASSET_WORKER_BUSY'})
      const job: Job = {identity,status:'queued',controller:new AbortController(),touched:Date.now()}
      jobs.set(key,job)
      if (!skill || !model.configured || process.env.FORGE_AI_ENABLED!=='true' || (skill!=='character-layer-separation' && !imageModel.configured)) {
        job.status='blocked'
        job.code=process.env.FORGE_AI_ENABLED!=='true'?'ASSET_PROVIDER_DISABLED':!model.configured?'ASSET_VISION_UNCONFIGURED':'ASSET_IMAGE_UNCONFIGURED'
        return json(202,{status:job.status})
      }
      const authorizations=artifact==='metered'?new SkillModelAuthorizations():undefined
      job.authorizations=authorizations
      const execute=async()=>{
        try {
          const signal = AbortSignal.any([job.controller.signal,AbortSignal.timeout(skill==='character-layer-separation'?300000:900000)])
          const shared={runId:key,assetId:input.source_asset_id,intent:input.intent,bytes,signal,stage:(status:string)=>{job.status=status}}
          const vision=async(prompt:string,image:Buffer)=>{
            const dispatch=()=>provider.generateText({
              prompt,model:model.modelId,maxOutputTokens:6000,image:{bytes:image,mediaType:'image/png'},signal,source:`asset.${skill}.vision`,
            })
            return (await slots.run(signal,()=>authorizations?authorizations.call('vision',model.modelId,6000,signal,dispatch):dispatch())).text
          }
          const edit=(prompt:string,reference:{bytes:Uint8Array;mediaType:string},options?:{transparent?:boolean})=>{
            const dispatch=()=>provider.image({projectId:'asset-worker',taskId:key,prompt,reference,transparent:options?.transparent,signal,source:`asset.${skill}.image`})
            return slots.run(signal,()=>authorizations?authorizations.call('image',imageModel.modelId,0,signal,dispatch):dispatch())
          }
          const result=await (skill==='character-layer-separation'?separateCharacter({...shared,model:model.modelId,vision}):input.direction&&repairBundle?
            runCharacterDirectionRepair({...shared,skill:'character-multiview',vision,visionModel:model.modelId,imageModel:imageModel.modelId,
              tolerances:readCharacterConsistencyTolerances(),direction:input.direction,baseBundle:repairBundle,baseVersionId:String(input.base_version_id),repairNotes:typeof input.repair_notes==='string'?input.repair_notes:undefined,
              edit:(prompt,reference)=>edit(prompt,{bytes:reference,mediaType:'image/png'})}):
            runImageSkill({...shared,checkpointScope,
              maxConcurrency:maxModelConcurrency,checkpoints,skill,vision,visionModel:model.modelId,imageModel:imageModel.modelId,
              tolerances:skill==='character-multiview'?readCharacterConsistencyTolerances():undefined,
              edit:(prompt,reference,options)=>edit(prompt,{bytes:reference,mediaType:'image/png'},options)}))
          signal.throwIfAborted()
          job.result=result
          job.status=typeof result.manifest.status==='string'?result.manifest.status:'failed'
        } catch(error){
          job.status=job.controller.signal.aborted?'cancelled':
            error instanceof ModelProviderError && ['not_configured','disabled','rejected'].includes(error.kind)?'blocked':'failed'
          job.code=job.controller.signal.aborted?'ASSET_WORKER_CANCELLED':error instanceof ModelProviderError?`ASSET_PROVIDER_${error.kind.toUpperCase()}`:
            error instanceof Error && /^ASSET_[A-Z_]+$/.test(error.message)?error.message:'ASSET_WORKER_FAILED'
        }
      }
      pendingQueue.push({job,execute})
      startNext()
      return json(202,{status:job.status})
    }
    const job = jobs.get(key)
    if (!job) return json(404,{code:'NOT_FOUND'})
    if (req.method==='DELETE' && !artifact) {
      const index=pendingQueue.findIndex(entry=>entry.job===job)
      if(index>=0){
        pendingQueue.splice(index,1)
        job.status='cancelled'
        job.code='ASSET_WORKER_CANCELLED'
        job.touched=Date.now()
      }
      job.controller.abort()
      return json(202,{status:job.status})
    }
    if(req.method==='POST'&&artifact==='ack'&&job.authorizations){
      job.authorizations.acknowledge(String(req.headers['x-event-id']),String(req.headers['x-event-status']))
      return json(200,{status:job.status})
    }
    if (req.method!=='GET') return json(405,{code:'METHOD_NOT_ALLOWED'})
    if (!artifact) return json(200,{status:job.status,code:job.code,events:job.authorizations?.events})
    if (!job.result) return json(409,{code:'ASSET_RESULT_PENDING'})
    if (artifact==='manifest') return json(200,job.result.manifest)
    const bytes = artifact==='preview'?job.result.preview:job.result.bundle
    res.writeHead(200,{'content-type':artifact==='preview'?'image/png':'application/zip',
      'content-length':bytes.length,'cache-control':'no-store'})
    res.end(bytes)
  } catch {
    if (!res.headersSent) json(400,{code:'ASSET_REQUEST_INVALID'})
    else res.end()
  }
}).listen(Number(process.env.FORGE_ASSET_WORKER_PORT ?? 4318),'127.0.0.1')
