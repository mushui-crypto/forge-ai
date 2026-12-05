import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { randomObjectKey, type ObjectStorageProvider, type ObjectInspection } from './provider.ts'
import { createHash } from 'node:crypto'
import { encodeKeysetCursor, type KeysetCursor } from '../../shared/keyset-cursor.ts'

export class StorageError extends Error {
  readonly status:number
  readonly code:string
  readonly retryable:boolean
  constructor(status:number, code:string, message:string, retryable=false) { super(message); this.status=status;this.code=code;this.retryable=retryable;this.name='StorageError' }
}
export type ServerMaterial = { projectId:string; materialId:string; uri:string; originalFileName:string; mediaType:string; sizeBytes:number; sha256:string; actual:{width:number|null;height:number|null;format:string|null;sizeBytes:number}; mock:boolean; state:'pinned'; storageState:'verified'|'referenced'|'deletion_pending'|'deleted'; createdAt:string }
export type UploadInput = { fileName:unknown; mediaType:unknown; sizeBytes:unknown }
export type MaterialImageVariant='thumbnail'|'preview'|'original'
const allowed:Record<string,{mime:string;extensions:string[]}>={
  'image/png':{mime:'image/png',extensions:['png']},'image/jpeg':{mime:'image/jpeg',extensions:['jpg','jpeg']},'image/webp':{mime:'image/webp',extensions:['webp']},'image/svg+xml':{mime:'image/svg+xml',extensions:['svg']},
  'image/vnd.adobe.photoshop':{mime:'image/vnd.adobe.photoshop',extensions:['psd']},'model/gltf-binary':{mime:'model/gltf-binary',extensions:['glb']},'model/gltf+json':{mime:'model/gltf+json',extensions:['gltf']},'application/octet-stream':{mime:'application/octet-stream',extensions:['fbx','obj']},
  'audio/mpeg':{mime:'audio/mpeg',extensions:['mp3']},'audio/wav':{mime:'audio/wav',extensions:['wav']},'audio/ogg':{mime:'audio/ogg',extensions:['ogg']},'video/mp4':{mime:'video/mp4',extensions:['mp4']},'video/quicktime':{mime:'video/quicktime',extensions:['mov']},
  'application/zip':{mime:'application/zip',extensions:['zip']},'application/json':{mime:'application/json',extensions:['json']},'text/plain':{mime:'text/plain',extensions:['txt']},
}
const mimeForExt=new Map(Object.entries(allowed).flatMap(([mime,item])=>item.extensions.map(extension=>[extension,mime] as const)))
const sniff=(bytes:Uint8Array,extension:string):string|null=>{
  const ascii=(start:number,end:number)=>String.fromCharCode(...bytes.slice(start,end))
  if(bytes[0]===0x89&&ascii(1,4)==='PNG')return 'image/png'
  if(ascii(0,3)==='\xff\xd8\xff')return 'image/jpeg'
  if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')return 'image/webp'
  if(ascii(0,4)==='8BPS')return 'image/vnd.adobe.photoshop'
  if(ascii(0,4)==='glTF')return 'model/gltf-binary'
  if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WAVE')return 'audio/wav'
  if(ascii(0,4)==='OggS')return 'audio/ogg'
  if(ascii(0,3)==='ID3'||(bytes.length>1&&bytes[0]===0xff&&(bytes[1]!&0xe0)===0xe0))return 'audio/mpeg'
  if(ascii(0,2)==='PK')return 'application/zip'
  if(ascii(4,8)==='ftyp'){const brand=ascii(8,12);return brand.startsWith('qt  ')?'video/quicktime':'video/mp4'}
  const text=new TextDecoder('utf-8',{fatal:false}).decode(bytes).trimStart()
  if(extension==='svg'&&/^<\?xml|^<svg|^<!doctype svg/i.test(text))return 'image/svg+xml'
  if(extension==='gltf'&&text.startsWith('{')){try{if(typeof JSON.parse(text).asset?.version==='string')return 'model/gltf+json'}catch{return null} }
  if(extension==='json'&&(text.startsWith('{')||text.startsWith('['))){try{JSON.parse(text);return 'application/json'}catch{return null}}
  if(extension==='fbx'&&text.startsWith('Kaydara FBX Binary'))return 'application/octet-stream'
  if(['fbx','obj','txt'].includes(extension)&&bytes.every(value=>value===9||value===10||value===13||value>=32))return extension==='txt'?'text/plain':'application/octet-stream'
  return null
}
const safeFileName=(value:string)=>{
  const cleaned=value.replace(/\\/g,'/').split('/').pop()!.replace(/\p{Cc}/gu,'').trim().replace(/^\.+$/,'')
  if(!cleaned||cleaned.length>240||cleaned==='.'||cleaned==='..')throw new StorageError(422,'VALIDATION','File name is invalid.')
  return cleaned
}
const normalizedType=(value:string)=>value.split(';')[0]!.trim().toLowerCase()
const mimeAllowed=(fileName:string,mediaType:string)=>{
  const ext=fileName.toLowerCase().split('.').pop()??'', declared=normalizedType(mediaType)
  if(!mimeForExt.has(ext)||mimeForExt.get(ext)!==declared||!allowed[declared])throw new StorageError(422,'FILE_TYPE','File extension and MIME type are not an allowed pair.')
  return {extension:ext,mediaType:declared}
}
export function maxUploadBytes():number { const value=Number(process.env.FORGE_STORAGE_MAX_FILE_BYTES??'52428800');return Number.isSafeInteger(value)&&value>0?value:50*1024*1024 }
export function uploadTtlSeconds():number { const value=Number(process.env.FORGE_STORAGE_UPLOAD_TTL_SECONDS??'600');return Number.isInteger(value)?Math.min(1800,Math.max(60,value)):600 }
export function downloadTtlSeconds():number { const value=Number(process.env.FORGE_STORAGE_DOWNLOAD_TTL_SECONDS??'180');return Number.isInteger(value)?Math.min(600,Math.max(30,value)):180 }
export function validateDeclaredUpload(input:UploadInput, maximum=maxUploadBytes()):{fileName:string;mediaType:string;sizeBytes:number} {
  if(typeof input.fileName!=='string'||typeof input.mediaType!=='string'||!Number.isSafeInteger(input.sizeBytes)||Number(input.sizeBytes)<1||Number(input.sizeBytes)>maximum)throw new StorageError(422,'UPLOAD_SIZE','File size is outside the configured limit.')
  const fileName=safeFileName(input.fileName), type=mimeAllowed(fileName,input.mediaType)
  return {fileName,mediaType:type.mediaType,sizeBytes:Number(input.sizeBytes)}
}
const projectUri=(projectId:string,materialId:string)=>`forge-material:///p/${Buffer.from(projectId).toString('base64url')}/${materialId}`
const stableMaterial=(projectId:string,materialId:string,fileName:string,mediaType:string,sizeBytes:number,sha256:string,createdAt:string,storageState:ServerMaterial['storageState']='verified'):ServerMaterial=>({projectId,materialId,uri:projectUri(projectId,materialId),originalFileName:fileName,mediaType,sizeBytes,sha256,actual:{width:null,height:null,format:fileName.split('.').pop()?.toLowerCase()??null,sizeBytes},mock:false,state:'pinned',storageState,createdAt})
type UploadRow={id:string;project_id:string;actor_id:string;idempotency_key:string;original_file_name:string;declared_media_type:string;declared_size_bytes:string;staging_key:string;final_key:string|null;status:string;material_id:string|null;expires_at:string;created_at:string;completed_at:string|null}

export class StorageService {
  private readonly provider:ObjectStorageProvider
  private readonly pool?:Pool
  constructor(provider:ObjectStorageProvider,pool?:Pool) { this.provider=provider;this.pool=pool }
  async listMaterials(client:PoolClient,projectId:string,materialId?:string):Promise<ServerMaterial[]>{
    const result=materialId
      ?await client.query<{payload:ServerMaterial}>("SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2 AND payload->>'storageState' IN ('verified','referenced')",[projectId,materialId])
      :await client.query<{payload:ServerMaterial}>("SELECT payload FROM material_metadata WHERE project_id=$1 AND payload->>'storageState' IN ('verified','referenced') ORDER BY payload->>'createdAt' DESC,material_id LIMIT 50",[projectId])
    return result.rows.map(row=>row.payload)
  }
  async listMaterialsPage(client:PoolClient,projectId:string,after:KeysetCursor|null,limit=50):Promise<{items:ServerMaterial[];nextCursor:string|null}>{
    const result=await client.query<{payload:ServerMaterial;created_at:string}>(
      `SELECT payload,payload->>'createdAt' AS created_at FROM material_metadata
      WHERE project_id=$1 AND payload->>'storageState' IN ('verified','referenced')
        AND ($2::timestamptz IS NULL OR ((payload->>'createdAt')::timestamptz,material_id)<($2::timestamptz,$3::text))
      ORDER BY (payload->>'createdAt')::timestamptz DESC,material_id DESC LIMIT $4`,
      [projectId,after?.sortAt??null,after?.id??null,limit+1],
    )
    const items=result.rows.slice(0,limit).map(row=>row.payload)
    const next=result.rows.length>limit?result.rows[limit-1]:undefined
    return {items,nextCursor:next?encodeKeysetCursor({sortAt:new Date(next.created_at).toISOString(),id:items.at(-1)!.materialId}):null}
  }
  /** Store server-generated bytes through the same private provider and verified Material metadata path as uploads. */
  async saveGenerated(client:PoolClient,input:{projectId:string;fileName:string;mediaType:string;bytes:Uint8Array;source:Record<string,unknown>;objectKey?:string;owner?:{type:'canvas_object';id:string}}):Promise<ServerMaterial>{
    const parsed=validateDeclaredUpload({fileName:input.fileName,mediaType:input.mediaType,sizeBytes:input.bytes.byteLength})
    const extension=parsed.fileName.toLowerCase().split('.').pop()!,actual=sniff(input.bytes,extension)
    if(actual!==parsed.mediaType)throw new StorageError(422,'CONTENT_MISMATCH','Generated bytes do not match the declared media type.')
    const maximum=maxUploadBytes();if(input.bytes.byteLength>maximum)throw new StorageError(422,'UPLOAD_SIZE','Generated file exceeds the configured size limit.')
    const active = await client.query("SELECT 1 FROM projects WHERE id=$1 AND NOT (payload ? 'deletion') FOR SHARE", [input.projectId])
    if (!active.rowCount) throw new StorageError(409,'PROJECT_DELETION_PENDING','项目正在删除或等待重试。')
    const storageKey=input.objectKey??randomObjectKey(input.projectId),digest=createHash('sha256').update(input.bytes).digest('hex'),materialId=randomUUID(),createdAt=new Date().toISOString()
    if(this.pool)await this.pool.query(`INSERT INTO storage_orphan_objects(id,project_id,storage_key,reason,state) VALUES($1,$2,$3,'agent_generated_material_pending','pending') ON CONFLICT(storage_key) DO NOTHING`,[randomUUID(),input.projectId,storageKey])
    await this.provider.putObject(storageKey,input.bytes,parsed.mediaType)
    const checked=await this.provider.inspect(storageKey,maximum)
    if(checked.sha256!==digest||checked.sizeBytes!==input.bytes.byteLength||sniff(checked.header,extension)!==parsed.mediaType)throw new StorageError(422,'CONTENT_MISMATCH','Generated object failed server-side integrity verification.')
    const payload=stableMaterial(input.projectId,materialId,parsed.fileName,parsed.mediaType,checked.sizeBytes,checked.sha256,createdAt)
    await client.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6,$7)',[materialId,input.projectId,payload.uri,storageKey,payload.sha256,payload.sizeBytes,payload])
    await client.query(`INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,$4,$5,$6)`,[randomUUID(),input.projectId,materialId,input.owner?.type??'agent_run',input.owner?.id??String(input.source.taskRunId??''),{...input.source,material:payload}])
    return payload
  }
  async markGeneratedCommitted(projectId:string,materialId:string):Promise<void>{if(!this.pool)return;await this.pool.query(`DELETE FROM storage_orphan_objects WHERE project_id=$1 AND storage_key=(SELECT storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2)`,[projectId,materialId])}
  async createUpload(client:PoolClient,input:UploadInput,projectId:string,actorId:string,idempotencyKey:string):Promise<{session:UploadRow;material?:ServerMaterial}> {
    const parsed=validateDeclaredUpload(input)
    const old=await client.query<UploadRow>('SELECT * FROM storage_upload_sessions WHERE project_id=$1 AND idempotency_key=$2 FOR UPDATE',[projectId,idempotencyKey])
    if(old.rowCount){const row=old.rows[0]!;if(row.actor_id!==actorId||row.original_file_name!==parsed.fileName||row.declared_media_type!==parsed.mediaType||Number(row.declared_size_bytes)!==parsed.sizeBytes)throw new StorageError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different upload details.');if(row.status==='completed'){const saved=await client.query<{payload:ServerMaterial}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,row.material_id]);return {session:row,material:saved.rows[0]?.payload}}if(row.status!=='pending')throw new StorageError(409,'UPLOAD_STATE','Upload session is not available.');return {session:row}}
    const id=randomUUID(),storageKey=`projects/${projectId}/staging/${randomUUID()}`,expiresAt=new Date(Date.now()+uploadTtlSeconds()*1000).toISOString()
    const result=await client.query<UploadRow>(`INSERT INTO storage_upload_sessions(id,project_id,actor_id,idempotency_key,original_file_name,declared_media_type,declared_size_bytes,staging_key,status,expires_at,presign_bounded)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,true) RETURNING *`,[id,projectId,actorId,idempotencyKey,parsed.fileName,parsed.mediaType,parsed.sizeBytes,storageKey,expiresAt])
    return {session:result.rows[0]!}
  }
  async beginComplete(client:PoolClient,projectId:string,id:string):Promise<{row:UploadRow;existing?:ServerMaterial}> {
    const result=await client.query<UploadRow>('SELECT * FROM storage_upload_sessions WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,id]),row=result.rows[0]
    if(!row)throw new StorageError(404,'NOT_FOUND','Upload session not found.')
    if(row.status==='completed'){const metadata=await client.query<{payload:ServerMaterial}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,row.material_id]);return {row,existing:metadata.rows[0]?.payload}}
    if(row.status==='cancelled'||row.status==='expired')throw new StorageError(409,'UPLOAD_STATE','Upload session is no longer active.')
    if(row.status==='pending'&&Date.parse(row.expires_at)<=Date.now()){await client.query("UPDATE storage_upload_sessions SET status='expired' WHERE project_id=$1 AND id=$2",[projectId,id]);throw new StorageError(410,'UPLOAD_EXPIRED','Upload session has expired.')}
    const finalKey=row.final_key??`projects/${projectId}/objects/${randomUUID()}`
    if(!row.final_key)await client.query("UPDATE storage_upload_sessions SET final_key=$3 WHERE project_id=$1 AND id=$2",[projectId,id,finalKey])
    return {row:{...row,final_key:finalKey}}
  }
  async verifyAndPromote(row:UploadRow):Promise<ObjectInspection>{
    const type=mimeAllowed(row.original_file_name,row.declared_media_type),inspected=await this.provider.inspect(row.staging_key,maxUploadBytes())
    if(inspected.sizeBytes!==Number(row.declared_size_bytes))throw new StorageError(422,'UPLOAD_SIZE_MISMATCH','Uploaded object size does not match the declared size.')
    const actual=sniff(inspected.header,type.extension)
    if(actual!==type.mediaType)throw new StorageError(422,'CONTENT_MISMATCH','File content does not match its extension and MIME type.')
    await this.provider.promote(row.staging_key,row.final_key!)
    return inspected
  }
  async finishComplete(client:PoolClient,projectId:string,id:string,inspection:ObjectInspection):Promise<ServerMaterial>{
    const result=await client.query<UploadRow>('SELECT * FROM storage_upload_sessions WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,id]),row=result.rows[0]
    if(!row)throw new StorageError(404,'NOT_FOUND','Upload session not found.')
    if(row.status==='completed'){const old=await client.query<{payload:ServerMaterial}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,row.material_id]);if(!old.rows[0]||old.rows[0].payload.sha256!==inspection.sha256)throw new StorageError(409,'UPLOAD_STATE','Completed object no longer matches its verified digest.');return old.rows[0].payload}
    if(!['pending','verifying'].includes(row.status)||!row.final_key)throw new StorageError(409,'UPLOAD_STATE','Upload session is not ready to complete.')
    const existing=await client.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,row.material_id??row.id])
    const materialId=row.material_id??row.id,createdAt=new Date().toISOString(),payload=stableMaterial(projectId,materialId,row.original_file_name,row.declared_media_type,inspection.sizeBytes,inspection.sha256,createdAt)
    await client.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,storage_key,payload)
      VALUES($1,$2,$1,$3,$4,$5,$6,$7) ON CONFLICT(project_id,material_id) DO NOTHING`,[materialId,projectId,payload.uri,payload.sha256,payload.sizeBytes,row.final_key,payload])
    if(existing.rowCount){const old=await client.query<{payload:ServerMaterial}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2',[projectId,materialId]);if(old.rows[0]?.payload.sha256!==inspection.sha256)throw new StorageError(409,'UPLOAD_STATE','Material ID is already assigned to different content.');return old.rows[0]!.payload}
    await client.query("UPDATE storage_upload_sessions SET status='completed',material_id=$3,completed_at=$4 WHERE project_id=$1 AND id=$2",[projectId,id,materialId,createdAt])
    await client.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'upload_session',$4,$5)",[randomUUID(),projectId,materialId,id,{uploadSessionId:id,actorId:row.actor_id,createdAt}])
    return payload
  }
  async getUpload(client:PoolClient,projectId:string,id:string):Promise<UploadRow>{const result=await client.query<UploadRow>('SELECT * FROM storage_upload_sessions WHERE project_id=$1 AND id=$2',[projectId,id]);if(!result.rowCount)throw new StorageError(404,'NOT_FOUND','Upload session not found.');return result.rows[0]!}
  async createUploadUrl(row:UploadRow):Promise<string>{
    await this.provider.ensureBucket()
    const remaining=Math.floor((Date.parse(row.expires_at)-Date.now())/1000)
    if(remaining<1)throw new StorageError(410,'UPLOAD_EXPIRED','Upload session has expired.')
    return this.provider.createUploadUrl(row.staging_key,row.declared_media_type,remaining)
  }
  async listUploads(client:PoolClient,projectId:string,actorId:string):Promise<UploadRow[]>{const result=await client.query<UploadRow>("SELECT * FROM storage_upload_sessions WHERE project_id=$1 AND actor_id=$2 AND (status IN ('pending','verifying') OR (status IN ('cancelled','expired') AND staging_cleaned_at IS NULL) OR (status='completed' AND staging_cleaned_at IS NULL)) ORDER BY created_at DESC",[projectId,actorId]);return result.rows}
  async retryUploadUrl(client:PoolClient,projectId:string,id:string,actorId:string):Promise<{uploadUrl:string;headers:Record<string,string>;expiresAt:string}>{const row=await this.getUpload(client,projectId,id);if(row.actor_id!==actorId)throw new StorageError(404,'NOT_FOUND','Upload session not found.');if(row.status!=='pending'||Date.parse(row.expires_at)<=Date.now())throw new StorageError(409,'UPLOAD_STATE','Upload session cannot be resumed.');return {uploadUrl:await this.createUploadUrl(row),headers:{'Content-Type':row.declared_media_type,'If-None-Match':'*'},expiresAt:row.expires_at}}
  async cancelUpload(client:PoolClient,projectId:string,id:string,actorId:string):Promise<string>{const result=await client.query<UploadRow>('SELECT * FROM storage_upload_sessions WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,id]),row=result.rows[0];if(!row||row.actor_id!==actorId)throw new StorageError(404,'NOT_FOUND','Upload session not found.');if(row.status==='completed')throw new StorageError(409,'UPLOAD_STATE','Completed uploads cannot be cancelled.');await client.query("UPDATE storage_upload_sessions SET status='cancelled' WHERE project_id=$1 AND id=$2",[projectId,id]);return row.final_key?`${row.staging_key}\n${row.final_key}`:row.staging_key}
  async beginCleanup(client:PoolClient,projectId:string,id:string,actorId:string):Promise<{keys:string[]}>{const row=await this.getUpload(client,projectId,id);if(row.actor_id!==actorId)throw new StorageError(404,'NOT_FOUND','Upload session not found.');const state=await client.query<{staging_cleaned_at:string|null}>('SELECT staging_cleaned_at FROM storage_upload_sessions WHERE project_id=$1 AND id=$2',[projectId,id]);if(state.rows[0]?.staging_cleaned_at)return {keys:[]};if(!['completed','cancelled','expired'].includes(row.status))throw new StorageError(409,'UPLOAD_STATE','Upload cleanup is not available for this session.');return {keys:[row.staging_key,...(row.status==='completed'?[]:row.final_key?[row.final_key]:[])]}}
  async finishCleanup(client:PoolClient,projectId:string,id:string,actorId:string):Promise<void>{const row=await this.getUpload(client,projectId,id);if(row.actor_id!==actorId)throw new StorageError(404,'NOT_FOUND','Upload session not found.');await client.query('UPDATE storage_upload_sessions SET staging_cleaned_at=coalesce(staging_cleaned_at,now()),completed_at=coalesce(completed_at,now()) WHERE project_id=$1 AND id=$2',[projectId,id])}
  async list(client:PoolClient,projectId:string):Promise<ServerMaterial[]>{const result=await client.query<{payload:ServerMaterial}>("SELECT payload FROM material_metadata WHERE project_id=$1 AND payload->>'storageState'<>'deleted' ORDER BY payload->>'createdAt' DESC",[projectId]);return result.rows.map(row=>row.payload)}
  async get(client:PoolClient,projectId:string,materialId:string):Promise<{material:ServerMaterial;storageKey:string}>{const result=await client.query<{payload:ServerMaterial;storage_key:string;storage_state:string}>("SELECT payload,storage_key,payload->>'storageState' storage_state FROM material_metadata WHERE project_id=$1 AND material_id=$2",[projectId,materialId]);const row=result.rows[0];if(!row||!row.storage_key)throw new StorageError(404,'NOT_FOUND','Material not found.');if(row.storage_state==='deletion_pending'||row.storage_state==='deleted')throw new StorageError(404,'NOT_FOUND','Material is unavailable.');return {material:row.payload,storageKey:row.storage_key}}
  async readImage(client:PoolClient,projectId:string,materialId:string){
    const {material,storageKey}=await this.get(client,projectId,materialId)
    if(!this.provider.readObject||!['verified','referenced'].includes(material.storageState)||!['image/png','image/jpeg','image/webp'].includes(material.mediaType))throw new StorageError(422,'CONTENT_MISMATCH','Unsupported image reference.')
    return {bytes:await this.provider.readObject(storageKey,maxUploadBytes()),mediaType:material.mediaType}
  }
  async readGeneratedBundle(client:PoolClient,projectId:string,materialId:string){
    const {material,storageKey}=await this.get(client,projectId,materialId)
    if(!this.provider.readObject||material.mediaType!=='application/zip'||material.sizeBytes>34*1024*1024)
      throw new StorageError(422,'CONTENT_MISMATCH','Unsupported or oversized Asset Skill bundle.')
    const bytes=await this.provider.readObject(storageKey,34*1024*1024)
    const buffer=Buffer.from(bytes)
    if(buffer.length<4||buffer.readUInt32LE(0)!==0x04034b50)throw new StorageError(422,'CONTENT_MISMATCH','Asset Skill bundle is invalid.')
    return {bytes:buffer,mediaType:material.mediaType}
  }
  async signedUrl(client:PoolClient,projectId:string,materialId:string,inline:boolean):Promise<{material:ServerMaterial;url:string;expiresIn:number}>{const {material,storageKey}=await this.get(client,projectId,materialId),safeInline=inline&&material.mediaType!=='image/svg+xml'&&material.mediaType!=='application/octet-stream';return {material,url:await this.provider.createDownloadUrl(storageKey,material.mediaType,material.originalFileName,safeInline,downloadTtlSeconds()),expiresIn:downloadTtlSeconds()}}
  async imageResource(client:PoolClient,projectId:string,materialId:string,variant:MaterialImageVariant):Promise<{material:ServerMaterial;variant:MaterialImageVariant;state:'ready'|'pending'|'failed'|'unsupported';url?:string;expiresIn?:number;expiresAt?:string;resourceVersion?:string}>{
    if(variant==='original'){
      const link=await this.signedUrl(client,projectId,materialId,true)
      return {...link,variant,state:'ready',expiresAt:new Date(Date.now()+link.expiresIn*1000).toISOString(),resourceVersion:link.material.sha256}
    }
    const {material}=await this.get(client,projectId,materialId)
    if(!material.mediaType.startsWith('image/'))return {material,variant,state:'unsupported',resourceVersion:material.sha256}
    if(material.mock||!material.sha256)return {material,variant,state:'failed',resourceVersion:material.sha256}
    const findDerivative=()=>client.query<{state:'ready'|'pending'|'failed'|'unsupported'|'delete_pending'|'deleted';storage_key:string;media_type:string;processor_version:string}>(
      `SELECT state,storage_key,media_type,processor_version FROM material_derivatives
        WHERE project_id=$1 AND material_id=$2 AND source_sha256=$3 AND variant=$4
        ORDER BY created_at DESC LIMIT 1`,[projectId,materialId,material.sha256,variant])
    let row=(await findDerivative()).rows[0]
    // Uploads/AI writes enqueue in the Material trigger. Only older Materials
    // without a derivative record need the extra idempotent queue write here.
    if(!row){
      await client.query('SELECT enqueue_material_derivatives($1,$2,false)',[projectId,materialId])
      row=(await findDerivative()).rows[0]
    }
    if(!row)return {material,variant,state:'pending',resourceVersion:`${material.sha256}:image-v1`}
    if(row.state!=='ready')return {material,variant,state:row.state==='failed'?'failed':row.state==='unsupported'?'unsupported':'pending',resourceVersion:`${material.sha256}:${row.processor_version}`}
    const expiresIn=downloadTtlSeconds(),url=await this.provider.createDownloadUrl(row.storage_key,row.media_type,`${material.originalFileName}.webp`,true,expiresIn)
    return {material,variant,state:'ready',url,expiresIn,expiresAt:new Date(Date.now()+expiresIn*1000).toISOString(),resourceVersion:`${material.sha256}:${row.processor_version}`}
  }
  async beginDelete(client:PoolClient,projectId:string,materialId:string):Promise<{jobId:string;storageKey:string;derivativeStorageKeys:string[]}>{
    const found=await client.query<{payload:ServerMaterial;storage_key:string}>('SELECT payload,storage_key FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[projectId,materialId]),row=found.rows[0]
    if(!row||!row.storage_key)throw new StorageError(404,'NOT_FOUND','Material not found.')
    const oldJob=await client.query<{id:string;derivative_storage_keys:string[]}>('SELECT id,derivative_storage_keys FROM storage_deletion_jobs WHERE project_id=$1 AND material_id=$2 AND state IN (\'pending\',\'retry\') FOR UPDATE',[projectId,materialId])
    if(row.payload.storageState==='deleted')return {jobId:oldJob.rows[0]?.id??'',storageKey:row.storage_key,derivativeStorageKeys:oldJob.rows[0]?.derivative_storage_keys??[]}
    if(!oldJob.rowCount){const refs=await client.query<{count:string}>(`SELECT (
      (SELECT count(*) FROM asset_version_materials WHERE project_id=$1 AND material_id=$2) +
      (SELECT count(*) FROM asset_versions WHERE project_id=$1 AND material_ref->>'id'=$2) +
      (SELECT count(*) FROM material_references WHERE project_id=$1 AND material_id=$2 AND owner_type<>'upload_session') +
      (SELECT count(*) FROM asset_history_tombstones t,jsonb_array_elements(t.version_snapshots) v WHERE t.project_id=$1 AND v->'material'->>'id'=$2) +
      (SELECT count(*) FROM export_records e,jsonb_array_elements(e.source_snapshot) s WHERE e.project_id=$1 AND s->'material'->>'materialId'=$2)
    )::text count`,[projectId,materialId]);if(Number(refs.rows[0]?.count)>0)throw new StorageError(409,'MATERIAL_REFERENCED','Material is referenced by project history and cannot be deleted.')}
    const jobId=oldJob.rows[0]?.id??randomUUID()
    if(!oldJob.rowCount)await client.query("INSERT INTO storage_deletion_jobs(id,project_id,material_id,storage_key,state) VALUES($1,$2,$3,$4,'pending')",[jobId,projectId,materialId,row.storage_key])
    const payload={...row.payload,storageState:'deletion_pending' as const}
    await client.query("UPDATE material_metadata SET payload=$3 WHERE project_id=$1 AND material_id=$2",[projectId,materialId,payload])
    await client.query(`UPDATE material_derivative_jobs SET state='cancelled',fencing_token=fencing_token+1,lease_owner=NULL,lease_expires_at=NULL,updated_at=now()
      WHERE project_id=$1 AND material_id=$2 AND state<>'cancelled'`,[projectId,materialId])
    await client.query("UPDATE material_derivatives SET state='delete_pending',updated_at=now() WHERE project_id=$1 AND material_id=$2 AND state<>'deleted'",[projectId,materialId])
    const keys=(await client.query<{storage_key:string}>(`SELECT storage_key FROM material_derivatives
      WHERE project_id=$1 AND material_id=$2 AND state='delete_pending' ORDER BY storage_key`,[projectId,materialId])).rows.map(item=>item.storage_key)
    await client.query('UPDATE storage_deletion_jobs SET derivative_storage_keys=$2 WHERE id=$1',[jobId,keys])
    return {jobId,storageKey:row.storage_key,derivativeStorageKeys:keys}
  }
  async finishDelete(client:PoolClient,projectId:string,materialId:string,jobId:string):Promise<void>{const data=await client.query<{payload:ServerMaterial}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[projectId,materialId]);if(!data.rowCount)return;await client.query("UPDATE material_metadata SET payload=$3 WHERE project_id=$1 AND material_id=$2",[projectId,materialId,{...data.rows[0]!.payload,storageState:'deleted'}]);await client.query('DELETE FROM material_derivative_jobs WHERE project_id=$1 AND material_id=$2',[projectId,materialId]);await client.query("UPDATE storage_deletion_jobs SET state='completed',attempts=attempts+1,last_error=NULL,updated_at=now() WHERE project_id=$1 AND material_id=$2 AND ($3='' OR id=$3)",[projectId,materialId,jobId])}
  async failDelete(client:PoolClient,projectId:string,materialId:string,jobId:string):Promise<void>{await client.query("UPDATE storage_deletion_jobs SET state='retry',attempts=attempts+1,last_error='Object provider did not confirm deletion.',updated_at=now() WHERE project_id=$1 AND material_id=$2 AND id=$3",[projectId,materialId,jobId])}
  async linkVersion(client:PoolClient,projectId:string,assetId:string,versionId:string,materialId:string):Promise<{id:string;versionId:string;material:ServerMaterial;createdAt:string}>{
    const version=await client.query('SELECT id FROM asset_versions WHERE project_id=$1 AND asset_id=$2 AND id=$3 FOR SHARE',[projectId,assetId,versionId]);if(!version.rowCount)throw new StorageError(404,'NOT_FOUND','AssetVersion not found in this project.')
    const found=await client.query<{payload:ServerMaterial}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[projectId,materialId]),payload=found.rows[0]?.payload
    if(!payload||!['verified','referenced'].includes(payload.storageState))throw new StorageError(404,'NOT_FOUND','Material is not available in this project.')
    if(payload.mock)throw new StorageError(409,'CAPABILITY_UNAVAILABLE','Simulation Workflow outputs require the C02-04 promotion service.')
    const existing=await client.query<{id:string;created_at:string}>('SELECT id,created_at FROM asset_version_materials WHERE project_id=$1 AND version_id=$2 AND material_id=$3',[projectId,versionId,materialId]);if(existing.rowCount)return {id:existing.rows[0]!.id,versionId,material:payload,createdAt:existing.rows[0]!.created_at}
    const createdAt=new Date().toISOString(),id=randomUUID()
    await client.query('INSERT INTO asset_version_materials(id,project_id,version_id,material_id,snapshot,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,projectId,versionId,materialId,payload,createdAt])
    await client.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'asset_version',$4,$5)",[randomUUID(),projectId,materialId,versionId,{versionId,material:payload,createdAt}])
    await client.query("UPDATE material_metadata SET payload=$3 WHERE project_id=$1 AND material_id=$2",[projectId,materialId,{...payload,storageState:'referenced'}])
    return {id,versionId,material:payload,createdAt}
  }
  static async versionMaterials(client:PoolClient,projectId:string,versionId:string){const rows=await client.query('SELECT id,version_id,material_id,snapshot,created_at FROM asset_version_materials WHERE project_id=$1 AND version_id=$2 ORDER BY created_at,id',[projectId,versionId]);return rows.rows}
}
