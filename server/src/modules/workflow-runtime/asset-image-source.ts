import {createHash} from 'node:crypto'
import type {Pool} from 'pg'
import type {ObjectStorageProvider} from '../storage/provider.ts'
import {NodeExecutionError} from './executor.ts'

export const assetImageSource={type:'asset.image@1',nodeSchemaVersion:1,registryVersion:'forge-workflow-asset-image-v1'} as const
export function isAssetImageSource(node:{type:string;nodeSchemaVersion:number;registryVersion:string}){
  return node.type===assetImageSource.type&&node.nodeSchemaVersion===assetImageSource.nodeSchemaVersion&&
    node.registryVersion===assetImageSource.registryVersion
}

type ImageRow={material_id:string;storage_key:string;sha256:string;size_bytes:string;media_type:string}
export async function findAssetImage(db:Pick<Pool,'query'>,projectId:string,parameters:unknown){
  if(!parameters||typeof parameters!=='object')return null
  const {assetId,versionId}=parameters as Record<string,unknown>
  if(typeof assetId!=='string'||!assetId.trim()||assetId.length>160||
    typeof versionId!=='string'||!versionId.trim()||versionId.length>160)return null
  const {rows:[row]}=await db.query<ImageRow>(`
    SELECT m.material_id,m.storage_key,m.sha256,m.size_bytes,m.payload->>'mediaType' AS media_type
    FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
    JOIN material_metadata m ON m.project_id=v.project_id AND m.material_id=v.material_ref->>'id'
    WHERE v.project_id=$1 AND v.asset_id=$2 AND v.id=$3 AND a.deleted_at IS NULL
      AND m.storage_key IS NOT NULL AND m.payload->>'storageState' IN ('verified','referenced')
      AND m.payload->'mock' IS DISTINCT FROM 'true'::jsonb
      AND v.material_ref->>'mediaType'=m.payload->>'mediaType'
    `,[projectId,assetId,versionId])
  const size=Number(row?.size_bytes)
  if(!row?.storage_key||!['image/png','image/jpeg','image/webp'].includes(row.media_type)||
    !/^[0-9a-f]{64}$/.test(row.sha256)||!Number.isSafeInteger(size)||size<1||size>50*1024*1024)return null
  return {key:row.storage_key,size,mediaType:row.media_type,
    ref:{kind:'material',materialId:row.material_id,sha256:row.sha256}}
}

export async function readAssetImage(storage:ObjectStorageProvider|undefined,image:NonNullable<Awaited<ReturnType<typeof findAssetImage>>>,signal:AbortSignal){
  if(!storage?.readObject)throw new NodeExecutionError('executor_unavailable')
  const bytes=await storage.readObject(image.key,image.size).catch(()=>{throw new NodeExecutionError('input_validation')})
  if(signal.aborted)throw new NodeExecutionError('cancelled')
  if(bytes.byteLength!==image.size||createHash('sha256').update(bytes).digest('hex')!==image.ref.sha256)
    throw new NodeExecutionError('input_validation')
  return {bytes,mediaType:image.mediaType}
}
