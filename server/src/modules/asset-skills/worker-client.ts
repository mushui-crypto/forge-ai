import type {SkillModelEvent} from './model-authorizations.ts'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import sharp from 'sharp'
import {readMultiviewLayers,readSceneLayers,validateViews} from './bundle.ts'
import {maxPixels, maxResultBytes, maxSourceBytes, type AssetSkill, type AssetSkillSourceIdentity} from './contract.ts'

export class AssetWorkerError extends Error {
  constructor(code: string) {
    super(code)
    this.name = code
  }
}

export class AssetWorkerOutcomeUnknown extends AssetWorkerError {
  readonly outcomeUnknown = true
  constructor() { super('ASSET_WORKER_OUTCOME_UNKNOWN') }
}

export class AssetWorkerDefiniteFailure extends AssetWorkerError {}

const terminalStates = ['passed','needs_review','failed','blocked','cancelled']

export async function runAssetWorker(input: {
  key: string; skill: AssetSkill; assetId: string; intent: string; bytes: Uint8Array; signal: AbortSignal;
  sourceIdentity?:AssetSkillSourceIdentity
  onModelEvent?:(event:SkillModelEvent)=>Promise<boolean>
  repair?:{direction:string;baseAssetId:string;baseVersionId:string;characterGroupId:string;baseBundle:Uint8Array;repairNotes?:string}
}) {
  const address = process.env.FORGE_ASSET_WORKER_URL
  const token = process.env.FORGE_ASSET_WORKER_TOKEN
  if (!address || !token) throw new AssetWorkerDefiniteFailure('ASSET_WORKER_UNCONFIGURED')
  if (!input.bytes.length || input.bytes.length > maxSourceBytes) throw new AssetWorkerDefiniteFailure('ASSET_SOURCE_SIZE')
  const endpoint = new URL(address)
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)))
    throw new AssetWorkerDefiniteFailure('ASSET_WORKER_TRANSPORT')
  const sha256 = createHash('sha256').update(input.bytes).digest('hex')
  let signal = input.signal
  let started = false
  const headers = {authorization: `Bearer ${token}`}
  const path = `/jobs/${encodeURIComponent(input.key)}`
  const request = (suffix: string, options: RequestInit = {}) => fetch(new URL(path + suffix, endpoint), {
    signal: AbortSignal.any([signal,AbortSignal.timeout(20 * 60 * 1000)]), ...options, headers: {...headers, ...options.headers}, redirect: 'error',
  })
  const read = async <T>(suffix: string, limit: number, decode: (bytes: Buffer) => T) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await request(suffix)
        if (response.ok) return decode(await readBounded(response, limit))
        await response.body?.cancel()
      } catch (error) {
        if (error instanceof AssetWorkerError && error.name==='ASSET_WORKER_RESULT_SIZE') throw error
      }
      if (attempt >= 2 || signal.aborted) throw new AssetWorkerOutcomeUnknown()
      await delay(500, undefined, {signal})
    }
  }
  const bytes = (buffer: Buffer) => buffer
  const json = (buffer: Buffer) => JSON.parse(buffer.toString())
  if (signal.aborted) throw new AssetWorkerDefiniteFailure('ASSET_WORKER_STOPPED')
  const body=JSON.stringify({
      skill: input.skill, source_asset_id: input.assetId, intent: input.intent, sha256,
      ...(input.sourceIdentity?{source_identity:input.sourceIdentity}:{}),
      ...(input.repair?{direction:input.repair.direction,base_asset_id:input.repair.baseAssetId,base_version_id:input.repair.baseVersionId,
        character_group_id:input.repair.characterGroupId,repair_notes:input.repair.repairNotes,base_bundle:Buffer.from(input.repair.baseBundle).toString('base64')}:{}),
      image: Buffer.from(input.bytes).toString('base64'),
  })
  const submit=(verifyExisting:boolean)=>request(input.onModelEvent?'/metered':'',{method:'PUT',body,
    headers:{'content-type':'application/json',...(verifyExisting?{'if-match':'*'}:{})}})
  const receipt=await submit(false).catch(()=>undefined)
  if (receipt?.status === 503 && receipt.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()==='application/json') {
    const refusal=await readBounded(receipt,1024).then(json).catch(()=>null)
    if (refusal?.code==='ASSET_WORKER_BUSY') throw new AssetWorkerDefiniteFailure('ASSET_WORKER_BUSY')
  } else await receipt?.body?.cancel().catch(()=>{})
  if (receipt?.status === 409) throw new AssetWorkerOutcomeUnknown()
  if (receipt && [400,401,403,413,422].includes(receipt.status)) throw new AssetWorkerDefiniteFailure('ASSET_WORKER_HTTP')
  if (receipt?.status!==200 && receipt?.status!==202) {
    if(signal.aborted)throw new AssetWorkerOutcomeUnknown()
    const verification=await submit(true).catch(()=>undefined)
    await verification?.body?.cancel().catch(()=>{})
    if(verification?.status!==200)throw new AssetWorkerOutcomeUnknown()
  }
  try {
    while (true) {
      const state = await read('',8192,json) as {status: string; code?: string;events?:SkillModelEvent[]}
      if(!started && state.status!=='queued'){
        started=true
        signal=AbortSignal.any([input.signal,AbortSignal.timeout(20 * 60 * 1000)])
      }
      if(input.onModelEvent){
        if(!Array.isArray(state.events)&&!['blocked','failed','cancelled'].includes(state.status))throw new AssetWorkerError('ASSET_WORKER_PROTOCOL')
        for(const event of (state.events??[]).sort((a,b)=>Number(a.status==='pending')-Number(b.status==='pending'))){
          if(!await input.onModelEvent(event))continue
          const ack=await request('/ack',{method:'POST',headers:{'x-event-id':event.id,'x-event-status':event.status}})
          if(!ack.ok)throw new AssetWorkerOutcomeUnknown()
        }
      }
      if (state.status === 'needs_review' || state.status === 'passed') break
      if (['blocked', 'failed', 'cancelled'].includes(state.status))
        throw new AssetWorkerDefiniteFailure(typeof state.code === 'string' && /^ASSET_[A-Z_]{1,64}$/.test(state.code) ? state.code : 'ASSET_WORKER_FAILED')
      if (!['queued','analyzing','processing','validating'].includes(state.status)) throw new AssetWorkerOutcomeUnknown()
      await delay(1500, undefined, {signal})
    }
    const preview = await read('/preview', maxResultBytes, bytes)
    const bundle = await read('/bundle', maxResultBytes, bytes)
    const manifest = await read('/manifest', 256*1024, json)
    const metadata = await sharp(preview, {limitInputPixels: maxPixels}).metadata()
    if (bundle.length < 4 || bundle.length > maxResultBytes || bundle.readUInt32LE(0) !== 0x04034b50 ||
        metadata.format !== 'png' || !metadata.hasAlpha || manifest?.schema_version !== '0.3' ||
        manifest.run_id !== input.key || manifest.skill !== input.skill || manifest.source_asset_id !== input.assetId ||
        manifest.source_sha256 !== sha256 || !['passed', 'needs_review'].includes(manifest.status))
      throw new AssetWorkerError('ASSET_WORKER_INVALID_RESULT')
    const layers = input.skill==='character-multiview'
      ? await (async()=>{await validateViews(bundle);return readMultiviewLayers(bundle,metadata.width!,metadata.height!)})()
      : await readSceneLayers(bundle,metadata.width!,metadata.height!,input.skill==='game-ui-layer-reconstruction')
    return {preview, bundle, manifest, layers, width: metadata.width, height: metadata.height}
  } catch (error) {
    if (error instanceof AssetWorkerDefiniteFailure) throw error
    if (signal.aborted || input.onModelEvent) {
      const settled = await cancelAndConfirm(request)
      if (!settled) throw new AssetWorkerOutcomeUnknown()
      if (signal.aborted) throw new AssetWorkerDefiniteFailure('ASSET_WORKER_STOPPED')
    }
    if (error instanceof AssetWorkerError) throw error
    throw new AssetWorkerOutcomeUnknown()
  }
}

// DELETE can return 202 while the Worker is still running. Query its original key before allowing replay.
async function cancelAndConfirm(request: (suffix: string, options: RequestInit) => Promise<Response>) {
  const signal = AbortSignal.timeout(3000)
  await request('', {method:'DELETE', signal}).then(response=>response.body?.cancel()).catch(()=>{})
  for (let attempt=0; attempt<3 && !signal.aborted; attempt++) {
    try {
      const response=await request('', {signal})
      if (response.ok && terminalStates.includes(JSON.parse((await readBounded(response,8192)).toString()).status)) return true
    } catch { /* The cancellation receipt or a subsequent status response may be lost. */ }
    if (attempt<2) await delay(250, undefined, {signal}).catch(()=>{})
  }
  return false
}

async function readBounded(response: Response, limit: number) {
  const reader=response.body?.getReader()
  if (!reader) throw new AssetWorkerError('ASSET_WORKER_INVALID_RESULT')
  const chunks: Uint8Array[]=[]
  let length=0
  try {
    while (true) {
      const {done,value}=await reader.read()
      if (done) return Buffer.concat(chunks,length)
      length+=value.length
      if (length>limit) throw new AssetWorkerError('ASSET_WORKER_RESULT_SIZE')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}
