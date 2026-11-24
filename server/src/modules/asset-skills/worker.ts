import {createHash, timingSafeEqual} from 'node:crypto'
import {createServer} from 'node:http'
import {getTokenBoxConfig} from '../../../tokenbox-gateway.mjs'
import {ModelProviderError, TokenBoxAdapter} from '../agent-runtime/tokenbox-adapter.ts'
import {maxResultBytes,maxSourceBytes, normalizeSkill, validateSkillInput} from './contract.ts'
import {separateCharacter} from './character.ts'
import {runCharacterDirectionRepair,runImageSkill} from './image-skills.ts'
import {readCharacterConsistencyTolerances} from './multiview.ts'

type Result = Awaited<ReturnType<typeof separateCharacter | typeof runImageSkill | typeof runCharacterDirectionRepair>>
type Job = {identity:string; status:string; code?:string; controller:AbortController; result?:Result; touched:number}
const jobs = new Map<string, Job>()
const token = process.env.FORGE_ASSET_WORKER_TOKEN
if (!token || token.length < 24) throw Error('FORGE_ASSET_WORKER_TOKEN requires at least 24 characters')
const secret = createHash('sha256').update(`Bearer ${token}`).digest()
const {llm:model,image:imageModel} = getTokenBoxConfig(process.env)
const provider = new TokenBoxAdapter()
const ttl = 30 * 60 * 1000
const active = (job: Job) => ['queued','analyzing','processing','validating'].includes(job.status)
const cleanup = setInterval(() => {
  for (const [key, job] of jobs) if (!active(job) && Date.now()-job.touched > ttl) jobs.delete(key)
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
  const match = /^\/jobs\/([a-zA-Z0-9_-]{1,160})(?:\/(preview|bundle|manifest))?$/.exec(path)
  if (!match) return json(404,{code:'NOT_FOUND'})
  const [,key,artifact] = match
  try {
    if (req.method==='PUT' && !artifact) {
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of req) {
        length += chunk.length
        if (length > (maxSourceBytes+maxResultBytes)*4/3+32768) return json(413,{code:'ASSET_SOURCE_SIZE'})
        chunks.push(chunk)
      }
      const {image,sha256,base_bundle,...input} = JSON.parse(Buffer.concat(chunks).toString())
      if (!validateSkillInput(input) || typeof image!=='string' || typeof sha256!=='string')
        return json(422,{code:'ASSET_INPUT'})
      const bytes = Buffer.from(image,'base64')
      if (!bytes.length || bytes.length>maxSourceBytes || createHash('sha256').update(bytes).digest('hex')!==sha256)
        return json(422,{code:'ASSET_SOURCE_HASH'})
      const skill = normalizeSkill(input.skill)
      const repairBundle=typeof base_bundle==='string'&&base_bundle.length<=maxResultBytes*4/3?Buffer.from(base_bundle,'base64'):undefined
      if(input.direction&&(!repairBundle||repairBundle.length<4||repairBundle.readUInt32LE(0)!==0x04034b50))return json(422,{code:'ASSET_BASE_BUNDLE'})
      const identity = JSON.stringify([skill,input.source_asset_id,input.intent,sha256,input.direction,input.base_version_id])
      const old = jobs.get(key)
      if (old) return json(old.identity===identity?200:409,{status:old.status})
      if (jobs.size>=32 || [...jobs.values()].some(active)) return json(503,{code:'ASSET_WORKER_BUSY'})
      const job: Job = {identity,status:'queued',controller:new AbortController(),touched:Date.now()}
      jobs.set(key,job)
      if (!skill || !model.configured || process.env.FORGE_AI_ENABLED!=='true' || (skill!=='character-layer-separation' && !imageModel.configured)) {
        job.status='blocked'
        job.code=process.env.FORGE_AI_ENABLED!=='true'?'ASSET_PROVIDER_DISABLED':!model.configured?'ASSET_VISION_UNCONFIGURED':'ASSET_IMAGE_UNCONFIGURED'
        return json(202,{status:job.status})
      }
      const signal = AbortSignal.any([job.controller.signal,AbortSignal.timeout(skill==='character-layer-separation'?300000:900000)])
      const shared={runId:key,assetId:input.source_asset_id,intent:input.intent,bytes,signal,stage:(status:string)=>{job.status=status}}
      const vision=async(prompt:string,image:Buffer)=>(await provider.generateText({
        prompt,model:model.modelId,maxOutputTokens:6000,image:{bytes:image,mediaType:'image/png'},signal,source:`asset.${skill}.vision`,
      })).text
      const run=skill==='character-layer-separation'?separateCharacter({...shared,model:model.modelId,vision}):input.direction&&repairBundle?
        runCharacterDirectionRepair({...shared,skill:'character-multiview',vision,visionModel:model.modelId,imageModel:imageModel.modelId,
          tolerances:readCharacterConsistencyTolerances(),direction:input.direction,baseBundle:repairBundle,baseVersionId:String(input.base_version_id),repairNotes:typeof input.repair_notes==='string'?input.repair_notes:undefined,
          edit:(prompt,reference)=>provider.image({projectId:'asset-worker',taskId:key,prompt,reference:{bytes:reference,mediaType:'image/png'},signal,source:'asset.character-multiview.repair'})}):
        runImageSkill({...shared,skill,vision,visionModel:model.modelId,imageModel:imageModel.modelId,
          tolerances:skill==='character-multiview'?readCharacterConsistencyTolerances():undefined,
          edit:(prompt,reference)=>provider.image({projectId:'asset-worker',taskId:key,prompt,
            reference:{bytes:reference,mediaType:'image/png'},signal,source:`asset.${skill}.image`})})
      void run.then(result=>{
        signal.throwIfAborted()
        job.result=result
        job.status=typeof result.manifest.status==='string'?result.manifest.status:'failed'
      }).catch(error=>{
        job.status=job.controller.signal.aborted?'cancelled':
          error instanceof ModelProviderError && ['not_configured','disabled','rejected'].includes(error.kind)?'blocked':'failed'
        job.code=error instanceof ModelProviderError?`ASSET_PROVIDER_${error.kind.toUpperCase()}`:
          error instanceof Error && /^ASSET_[A-Z_]+$/.test(error.message)?error.message:'ASSET_WORKER_FAILED'
      }).finally(()=>{job.touched=Date.now()})
      return json(202,{status:job.status})
    }
    const job = jobs.get(key)
    if (!job) return json(404,{code:'NOT_FOUND'})
    if (req.method==='DELETE' && !artifact) {
      job.controller.abort()
      return json(202,{status:job.status})
    }
    if (req.method!=='GET') return json(405,{code:'METHOD_NOT_ALLOWED'})
    if (!artifact) return json(200,{status:job.status,code:job.code})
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
