import type {PoolClient} from 'pg'
import {EXPORT_MAX_BYTES,safeName,zip} from '../../../../src/shared/export-file-builder.ts'
import type {ObjectStorageProvider} from '../storage/provider.ts'
import {StorageError} from '../storage/service.ts'
import {outputDigest} from './outputs.ts'
import {byteSha256} from '../../shared/byte-sha256.ts'

import {decodeOutputImage} from './media.ts'
import type {CardRef as Selection} from './output-card-canvas.ts'
type Source = Selection & {
  mime:string; size:number; text?:Buffer; key?:string; sha?:string; simulation:boolean
}
const unavailable=()=>new StorageError(409,'OUTPUT_UNAVAILABLE','The confirmed output could not be verified.')
const tooLarge=()=>new StorageError(422,'ZIP_LIMIT','The ZIP exceeds the 128 MiB limit.')

export async function resolveCardExport(client:PoolClient,projectId:string,items:Selection[]):Promise<Source[]> {
  const workflow=items.filter(item=>item.executionId!==null)
  const {rows}=await client.query(`
    SELECT s.*,a.outputs,a.binding,m.storage_key,m.sha256 AS material_sha,m.size_bytes,m.payload->>'storageState' AS storage_state
    FROM unnest($2::text[],$3::text[]) WITH ORDINALITY AS requested(execution_id,output_id,position)
    JOIN workflow_output_slots s ON s.project_id=$1 AND s.execution_id=requested.execution_id AND s.output_id=requested.output_id
    JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
      AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
    LEFT JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id
    ORDER BY requested.position`,[projectId,workflow.map(item=>item.executionId),workflow.map(item=>item.outputId)])
  if(rows.length!==workflow.length)throw unavailable()
  const sources=rows.map((row):Source=>{
    const port=row.binding?.manifest?.outputs?.find((value:{id:string})=>value.id===row.port_id)
    const raw=row.outputs?.[row.port_id],value=port?.multiple&&Array.isArray(raw)?raw[row.item_index]:raw
    const source={executionId:row.execution_id,outputId:row.output_id,simulation:row.simulation}
    if(port?.dataType!==row.data_type||value===undefined||outputDigest(value)!==row.value_digest)throw unavailable()
    if(row.data_type==='text@1'&&typeof value==='string'){
      const text=Buffer.from(value,'utf8')
      return {...source,mime:'text/plain',size:text.length,text}
    }
    const size=Number(row.byte_length)
    if(row.data_type!=='material.image@1'||!['image/png','image/jpeg'].includes(row.media_type)||
      value?.kind!=='material'||value.materialId!==row.material_id||value.sha256!==row.sha256||
      !row.storage_key||row.sha256!==row.material_sha||size!==Number(row.size_bytes)||
      !Number.isSafeInteger(size)||size<1||size>50*1024*1024||
      !['verified','referenced'].includes(row.storage_state))throw unavailable()
    return {...source,mime:row.media_type,size,key:row.storage_key,sha:row.sha256}
  })
  const canvas=items.filter(item=>item.executionId===null)
  if(!canvas.length)return sources
  const {rows:snapshots}=await client.query(`
    SELECT s.*,m.storage_key,m.sha256 AS material_sha,m.size_bytes AS material_size,m.payload->>'storageState' AS storage_state
    FROM workflow_output_card_canvas_sources s LEFT JOIN material_metadata m
      ON m.project_id=s.project_id AND m.material_id=s.material_id
    WHERE s.project_id=$1 AND s.id=ANY($2::text[])`,[projectId,canvas.map(item=>item.outputId)])
  if(snapshots.length!==canvas.length)throw unavailable()
  for(const row of snapshots){
    const size=Number(row.size_bytes)
    const text=row.media_type==='text/plain'&&typeof row.inline_text==='string'?Buffer.from(row.inline_text):undefined
    if(text?text.length!==size||byteSha256(text)!==row.sha256:!row.storage_key||row.material_sha!==row.sha256||
      Number(row.material_size)!==size||!['verified','referenced'].includes(row.storage_state))throw unavailable()
    sources.push({executionId:null,outputId:row.id,mime:row.media_type,size,text,key:row.storage_key,sha:row.sha256,simulation:row.simulation})
  }
  const byId=new Map(sources.map(source=>[source.outputId,source]))
  return items.map(item=>byId.get(item.outputId)!)

}

async function readBytes(source:Source,storage?:ObjectStorageProvider|null) {
  if(source.text)return source.text
  if(!storage?.readObject||!source.key)throw unavailable()
  const bytes=await storage.readObject(source.key,source.size).catch(()=>{throw unavailable()})
  if(bytes.byteLength!==source.size||byteSha256(bytes)!==source.sha)throw unavailable()
  return Buffer.from(bytes)
}

export async function previewCanvasOutput(source:Source,preview:boolean,storage?:ObjectStorageProvider|null){
  const bytes=await readBytes(source,storage)
  if(source.mime==='text/plain'){
    const value=bytes.toString('utf8')
    return {outputId:source.outputId,value:preview?value.slice(0,220):value}
  }
  if(preview&&['image/png','image/jpeg'].includes(source.mime)){
    const decoded=await decodeOutputImage(bytes,undefined,true)
    return {outputId:source.outputId,mediaType:'image/webp',encoding:'base64',content:decoded.thumbnail}
  }
  return {outputId:source.outputId,mediaType:source.mime,encoding:'base64',content:bytes.toString('base64')}
}

export async function buildCardDownload(sources:Source[],archiveName:string|null,storage?:ObjectStorageProvider|null) {
  const simulation=sources.some(source=>source.simulation)
  let bytes:Buffer,fileName:string,mediaType:string
  if(archiveName){
    if(sources.reduce((total,source)=>total+source.size,0)>EXPORT_MAX_BYTES)throw tooLarge()
    const entries=[]
    for(const [index,source] of sources.entries()){
      const path=safeName(null,`result-${index+1}-${source.outputId}`,source.mime)
      entries.push({path,bytes:new Blob([new Uint8Array(await readBytes(source,storage))])})
    }
    bytes=Buffer.from(await (await zip(entries)).arrayBuffer())
    fileName=archiveName+'.zip'
    mediaType='application/zip'
  }else{
    const source=sources[0]!
    bytes=await readBytes(source,storage)
    fileName=safeName(null,`result-${source.outputId}`,source.mime)
    mediaType=source.mime==='text/plain'?'text/plain; charset=utf-8':source.mime
  }
  return {bytes,headers:{
    'content-type':mediaType,
    'content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(fileName),
    'content-length':String(bytes.byteLength),
    'x-forge-sha256':byteSha256(bytes),
    'x-forge-simulation':String(simulation),
  }}
}
