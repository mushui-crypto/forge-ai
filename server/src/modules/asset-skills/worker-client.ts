import type {SkillModelEvent} from './model-authorizations.ts'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import sharp from 'sharp'
import {readMultiviewLayers,readSceneLayers,validateViews} from './bundle.ts'
import {maxPixels, maxResultBytes, maxSourceBytes, type AssetSkill} from './contract.ts'

export class AssetWorkerError extends Error {
  constructor(code: string) {
    super(code)
    this.name = code
  }
}

export async function runAssetWorker(input: {
  key: string; skill: AssetSkill; assetId: string; intent: string; bytes: Uint8Array; signal: AbortSignal;
  onModelEvent?:(event:SkillModelEvent)=>Promise<boolean>
  repair?:{direction:string;baseAssetId:string;baseVersionId:string;characterGroupId:string;baseBundle:Uint8Array;repairNotes?:string}
}) {
  const address = process.env.FORGE_ASSET_WORKER_URL
  const token = process.env.FORGE_ASSET_WORKER_TOKEN
  if (!address || !token) throw new AssetWorkerError('ASSET_WORKER_UNCONFIGURED')
  if (!input.bytes.length || input.bytes.length > maxSourceBytes) throw new AssetWorkerError('ASSET_SOURCE_SIZE')
  const endpoint = new URL(address)
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)))
    throw new AssetWorkerError('ASSET_WORKER_TRANSPORT')
  const sha256 = createHash('sha256').update(input.bytes).digest('hex')
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(20 * 60 * 1000)])
  const headers = {authorization: `Bearer ${token}`}
  const path = `/jobs/${encodeURIComponent(input.key)}`
  const request = async (suffix: string, options: RequestInit = {}) => {
    const response = await fetch(new URL(path + suffix, endpoint), {
      ...options, headers: {...headers, ...options.headers}, signal, redirect: 'error',
    })
    if (!response.ok) throw new AssetWorkerError(response.status === 503 ? 'ASSET_WORKER_BUSY' : 'ASSET_WORKER_HTTP')
    return response
  }
  try {
    await request(input.onModelEvent?'/metered':'', {method: 'PUT', headers: {'content-type': 'application/json'}, body: JSON.stringify({
      skill: input.skill, source_asset_id: input.assetId, intent: input.intent, sha256,
      ...(input.repair?{direction:input.repair.direction,base_asset_id:input.repair.baseAssetId,base_version_id:input.repair.baseVersionId,
        character_group_id:input.repair.characterGroupId,repair_notes:input.repair.repairNotes,base_bundle:Buffer.from(input.repair.baseBundle).toString('base64')}:{}),
      image: Buffer.from(input.bytes).toString('base64'),
    })})
    while (true) {
      const state = JSON.parse((await readBounded(await request(''),8192)).toString()) as {status: string; code?: string;events?:SkillModelEvent[]}
      if(input.onModelEvent){
        if(!Array.isArray(state.events)&&!['blocked','failed','cancelled'].includes(state.status))throw new AssetWorkerError('ASSET_WORKER_PROTOCOL')
        for(const event of (state.events??[]).sort((a,b)=>Number(a.status==='pending')-Number(b.status==='pending'))){
          if(!await input.onModelEvent(event))continue
          await request('/ack',{method:'POST',headers:{'x-event-id':event.id,'x-event-status':event.status}})
        }
      }
      if (state.status === 'needs_review' || state.status === 'passed') break
      if (!['queued', 'analyzing', 'processing', 'validating'].includes(state.status))
        throw new AssetWorkerError(typeof state.code === 'string' && /^ASSET_[A-Z_]{1,64}$/.test(state.code) ? state.code : 'ASSET_WORKER_FAILED')
      await delay(1500, undefined, {signal})
    }
    const preview = await readBounded(await request('/preview'), maxResultBytes)
    const bundle = await readBounded(await request('/bundle'), maxResultBytes)
    const manifest = JSON.parse((await readBounded(await request('/manifest'), 256*1024)).toString())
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
    if (signal.aborted || input.onModelEvent) {
      await fetch(new URL(path, endpoint), {method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(3000)}).catch(() => {})
    }
    throw error
  }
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
