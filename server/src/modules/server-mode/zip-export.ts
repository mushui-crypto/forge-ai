import {createHash,randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {ExportRecord} from '../../../../src/infrastructure/repository/domain.ts'
import {EXPORT_MAX_BYTES,EXPORT_MAX_ENTRIES,safeName,zip} from '../../../../src/services/export/file-builder.ts'
import type {PostgresRepositorySet} from '../../persistence/postgres.ts'
import type {ObjectStorageProvider} from '../storage/provider.ts'
import {StorageError} from '../storage/service.ts'

const invalid = () => new StorageError(409,'ZIP_SOURCE_UNAVAILABLE','素材版本已失效或文件校验失败。')
const tooLarge = () => new StorageError(422,'ZIP_LIMIT','素材包超过 1000 个文件或 128 MiB 上限。')
const hash = (bytes:Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export async function readZipExport(client:PoolClient,record:ExportRecord,storage?:ObjectStorageProvider|null){
 const entries = new Map<string,{path:string;bytes:Blob}>()
 const sources: {source:ExportRecord['sourceSnapshot'][number];path:string}[] = []
 let total=0
 if(!record.sourceSnapshot.length || record.sourceSnapshot.length>=EXPORT_MAX_ENTRIES)throw tooLarge()
 for(const source of record.sourceSnapshot){
  const {material,version,asset}=source
  const row=(await client.query<{payload:{content?:unknown;storageState:string;uri:string;mediaType:string};storage_key:string|null;sha256:string;size_bytes:string}>(`
    SELECT m.payload,m.storage_key,m.sha256,m.size_bytes
    FROM asset_versions v
    JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
    JOIN material_metadata m ON m.project_id=v.project_id AND m.material_id=$4
    WHERE v.project_id=$1 AND v.asset_id=$2 AND v.id=$3
      AND a.payload->>'deletedAt' IS NULL AND v.payload->'material'->>'id'=m.material_id
    FOR SHARE OF a,v,m`,
    [record.projectId,asset.id,version.id,material.materialId])).rows[0]
  if(!row || row.sha256!==material.sha256 || Number(row.size_bytes)!==material.sizeBytes ||
    row.payload.uri!==material.uri || row.payload.mediaType!==material.mediaType ||
    !['verified','referenced'].includes(row.payload.storageState))throw invalid()
  let entry=entries.get(material.materialId)
  if(!entry){
   if(total+material.sizeBytes>EXPORT_MAX_BYTES)throw tooLarge()
   let bytes:Uint8Array
   if(typeof row.payload.content==='string'&&material.mediaType==='text/plain')bytes=Buffer.from(row.payload.content,'utf8')
   else if(row.storage_key&&storage?.readObject)bytes=await storage.readObject(row.storage_key,material.sizeBytes)
   else throw invalid()
   if(bytes.byteLength!==material.sizeBytes||hash(bytes)!==row.sha256)throw invalid()
   total+=bytes.byteLength
   entry={path:`materials/${encodeURIComponent(material.materialId)}/${safeName(material.originalFileName,material.materialId,material.mediaType)}`,bytes:new Blob([new Uint8Array(bytes)])}
   entries.set(material.materialId,entry)
  }
  sources.push({source,path:entry.path})
 }
 const manifest=new Blob([JSON.stringify({schemaVersion:1,projectId:record.projectId,exportId:record.id,sources},null,2)])
 if(total+manifest.size>EXPORT_MAX_BYTES)throw tooLarge()
 const file=await zip([...entries.values(),{path:'manifest.json',bytes:manifest}])
 const bytes=Buffer.from(await file.arrayBuffer())
 return {bytes,sha256:hash(bytes),fileName:record.id+'.zip',mediaType:file.type}
}

export async function generateZipExport(client:PoolClient,repos:PostgresRepositorySet,projectId:string,exportId:string,storage?:ObjectStorageProvider|null){
 await client.query('SELECT id FROM export_records WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,exportId])
 const record=await repos.exports.get(projectId,exportId)
 if(!record||record.format!=='zip')throw invalid()
 if(record.status==='ready')return {record}
 const file=await readZipExport(client,record,storage)
 const now=new Date().toISOString()
 const generating:ExportRecord={...record,status:'generating',failure:null,revision:record.revision+1,updatedAt:now}
 await repos.exports.save(projectId,generating,record.revision)
 const ready:ExportRecord={...generating,status:'ready',revision:generating.revision+1,file:{
  id:randomUUID(),projectId,fileName:file.fileName,mediaType:file.mediaType,sizeBytes:file.bytes.byteLength,sha256:file.sha256,createdAt:now,
 }}
 await repos.exports.save(projectId,ready,generating.revision)
 return {record:ready}
}
