import {apiClient} from '@/api/client'
import {invalidateCanvasResourceCache} from '@/app/service-access/canvas-resources'

export type TextPromotionIntent = { key: string; name: string; assetId?: string; versionId?: string }
export type PromotedAsset = {assetId:string;versionId:string}

export function textPromotionStorageKey(userId: string, route: string): string {
  return 'forge.text-promotion.v1:' + JSON.stringify([userId, route])
}

export function readTextPromotionIntent(storage: Pick<Storage, 'getItem'>, key: string): TextPromotionIntent | null {
  const raw = storage.getItem(key)
  if (raw === null) return null
  const value: unknown = JSON.parse(raw)
  if (!value || typeof value !== 'object' || !('key' in value) || typeof value.key !== 'string' || !value.key ||
    !('name' in value) || typeof value.name !== 'string' || !value.name.trim() ||
    ('assetId' in value && (typeof value.assetId !== 'string' || !value.assetId)) ||
    ('versionId' in value && (typeof value.versionId !== 'string' || !value.versionId || !('assetId' in value)))) {
    throw new Error('Invalid Text Promotion intent')
  }
  return {key:value.key,name:value.name,...('assetId' in value && typeof value.assetId === 'string' ? {assetId:value.assetId} : {}),...('versionId' in value&&typeof value.versionId==='string'?{versionId:value.versionId}:{})}
}

export function writeTextPromotionIntent(storage: Pick<Storage, 'setItem'>, key: string, intent: TextPromotionIntent): void {
  storage.setItem(key, JSON.stringify(intent))
}

export function textOutputPromotionPath(projectId:string,runId:string,outputId:string){
  return `/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(runId)}/outputs/${encodeURIComponent(outputId)}/promote` as const
}

export async function submitTextPromotion(route:`/api/v1/${string}`,outputId:string,command:TextPromotionIntent,options?:{timeoutMs:number}):Promise<PromotedAsset>{
  const result=await apiClient.post<{asset:{id:string};version:{id:string}}>(
    route,{outputId,name:command.name},command.key,options)
  if(!result?.asset?.id||!result?.version?.id)throw Error('Missing promoted asset version')
  const projectId=route.match(/^\/api\/v1\/projects\/([^/]+)/)?.[1]
  if(projectId)invalidateCanvasResourceCache(decodeURIComponent(projectId))
  return {assetId:result.asset.id,versionId:result.version.id}
}
