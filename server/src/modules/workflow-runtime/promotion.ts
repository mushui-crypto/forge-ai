import { createHash, randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { ServerModeService } from '../server-mode/service.ts'
import { MediaAdmission } from './media-admission.ts'
import { mediaPolicy } from './output-staging.ts'
import {byteSha256} from '../../shared/byte-sha256.ts'
import { reserveOutputQuota } from './output-quota.ts'
import { committedInlineText, outputDigest } from './outputs.ts'
import { PROMOTION_MEDIA_MAX_BYTES, verifyPromotionMedia } from './promotion-worker.ts'
import type { Json } from '../../../../src/infrastructure/repository/contract.ts'
import type { ObjectStorageProvider } from '../storage/provider.ts'
import { SecurityAuditService } from '../authorization/security-audit.ts'
import { StorageError } from '../storage/service.ts'

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const now=()=>new Date().toISOString()

type PromotionInput={projectId:string;executionId:string;outputId:string;actorId:string;idempotencyKey:string;requestId:string;name:string;description?:string;tags?:string[];card?:{id:string;version:number};target?:{assetId:string;expectedRevision:number}}

const admission=new MediaAdmission(1)
type PromotionTransaction=<T>(fn:(client:PoolClient,service:ServerModeService)=>Promise<T>)=>Promise<T>

async function readOutput(client:PoolClient,input:PromotionInput){
  const row=(await client.query<{output_id:string;batch_id:string;data_type:string;simulation:boolean;value_digest:string;schema_digest:string;material_id:string|null;sha256:string|null;byte_length:string|null;media_type:string|null;width:number|null;height:number|null;operation_id:string;port_id:string;item_index:number;node_run_id:string;attempt:number;execution_id:string;status:string;task_run_id:string;outputs:Record<string,unknown>;binding:{manifest?:{outputs?:{id:string;dataType:string;multiple?:boolean}[]}}}>(`SELECT s.output_id,s.batch_id,s.data_type,s.simulation,s.value_digest,s.schema_digest,s.material_id,s.sha256,s.byte_length,s.media_type,s.width,s.height,s.operation_id,s.port_id,s.item_index,s.node_run_id,s.attempt,s.execution_id,e.status,e.task_run_id,a.outputs,a.binding
    FROM workflow_output_slots s JOIN workflow_executions e ON e.project_id=s.project_id AND e.id=s.execution_id
    JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
    WHERE s.project_id=$1 AND s.execution_id=$2 AND s.output_id=$3 FOR SHARE OF s,a`,[input.projectId,input.executionId,input.outputId])).rows[0]
  return row
}

/** Preflight and commit share the same authorization and database transaction boundary. */
export async function promoteOutput(input:PromotionInput,transaction:PromotionTransaction,storage?:ObjectStorageProvider){
  const enteredMonotonicNs=process.hrtime.bigint().toString()
  const prepared=await transaction(async(client,service)=>{
    const row=await readOutput(client,input)
    if(row?.data_type!=='material.image@1')return {result:await commitPromotion(client,input,service,row)}
    const command=promotionCommand(input,true)
    const prior=await receipt(client,input,command.service,command.operation,command.key,command.hash)
    if(prior!==undefined){await auditPromotion(client,input);return {result:prior}}
    const source=await readImageSource(client,input,row)
    return {source}
  })
  if(!prepared.source)return prepared.result
  console.info(JSON.stringify({event:'media.promotion.request',requestId:input.requestId,enteredMonotonicNs}))
  const source=prepared.source
  if(!storage?.readObject||!mediaPolicy())throw new StorageError(503,'MEDIA_PROMOTION_UNAVAILABLE','Media promotion storage or quota is unavailable.')
  const release=await admission.acquire().catch(()=>{throw new StorageError(503,'MEDIA_WORKER_BUSY','Media verification admission is full.')})
  try{
    const bytes=await storage.readObject(source.key,PROMOTION_MEDIA_MAX_BYTES).catch(()=>{throw invalidMedia()})
    if(bytes.byteLength!==source.byteLength||byteSha256(bytes)!==source.sha256)throw invalidMedia()
    const taskId=randomUUID()
    const correlation={requestId:input.requestId,taskId}
    console.info(JSON.stringify({event:'media.promotion.worker.dispatch',...correlation,
      status:'dispatching',errorType:null,timestamp:now()}))
    const decoded=await verifyPromotionMedia({taskId,sourceDigest:source.digest,sha256:source.sha256,
      byteLength:source.byteLength,mediaType:source.mediaType},bytes).catch((error:unknown)=>{
      console.warn(JSON.stringify({event:'media.promotion.worker.failure',...correlation,
        status:'failed',errorType:error instanceof StorageError?error.code:'UNKNOWN',timestamp:now()}))
      throw error
    })
    if(decoded.width!==source.material.actual.width||decoded.height!==source.material.actual.height)throw invalidMedia()
    return await transaction(async(client,service)=>{
      const row=await readOutput(client,input)
      if(!row||row.data_type!=='material.image@1')throw invalidMedia()
      return commitPromotion(client,input,service,row,source)
    })
  }finally{release()}
}

function mediaCommand(input:PromotionInput){
  const semantic={projectId:input.projectId,executionId:input.executionId,outputId:input.outputId,
    name:input.name.trim(),description:input.description??'',tags:input.tags??[]}
  return {service:'C02-04B-Promotion',operation:'image-output',key:input.outputId,hash:digest(semantic),semantic}
}

function promotionCommand(input:PromotionInput,image:boolean){
  if(!input.card&&image)return mediaCommand(input)
  const semantic={projectId:input.projectId,executionId:input.executionId,outputId:input.outputId,
    name:input.name.trim(),description:input.description??'',tags:input.tags??[],card:input.card,target:input.target}
  return {
    service:input.card&&image?'OutputCards':'C02-04A-Promotion',
    operation:input.card&&image?'image-output':'text-output',
    key:input.idempotencyKey,hash:digest(semantic),semantic,
  }
}

async function receipt(client:PoolClient,input:PromotionInput,service:string,operation:string,key:string,hash:string){
  const prior=(await client.query<{payload_hash:string;result_snapshot:unknown}>(`SELECT payload_hash,result_snapshot
    FROM command_receipts WHERE project_id=$1 AND service=$2 AND operation_name=$3 AND idempotency_key=$4 FOR UPDATE`,
    [input.projectId,service,operation,key])).rows[0]
  if(!prior)return undefined
  if(prior.payload_hash!==hash)throw new StorageError(409,'IDEMPOTENCY_CONFLICT','Promotion input differs from the committed promotion.')
  return prior.result_snapshot
}

/** Read only the asset identity from the existing image receipt. */
export async function readImagePromotion(client:PoolClient,projectId:string,executionId:string,outputId:string){
  const row=(await client.query<{asset_id:string|null}>(`SELECT r.result_snapshot->'asset'->>'id' asset_id
    FROM workflow_output_slots s LEFT JOIN command_receipts r ON r.project_id=s.project_id
      AND r.service='C02-04B-Promotion' AND r.operation_name='image-output' AND r.idempotency_key=s.output_id
    WHERE s.project_id=$1 AND s.execution_id=$2 AND s.output_id=$3 AND s.data_type='material.image@1'`,
    [projectId,executionId,outputId])).rows[0]
  if(!row)throw new StorageError(404,'NOT_FOUND','Committed image Output was not found in this project.')
  return {assetId:row.asset_id}
}

type OutputRow=NonNullable<Awaited<ReturnType<typeof readOutput>>>
type ImageMaterial={
  projectId:string;materialId:string;uri:string;mediaType:'image/png'|'image/jpeg';sizeBytes:number;sha256:string;
  actual:{width:number;height:number;format:'png'|'jpeg';sizeBytes:number};mock:boolean;state:string;storageState:string
}
const invalidMedia=()=>new StorageError(409,'OUTPUT_UNAVAILABLE','Output media could not be verified.')

async function readImageSource(client:PoolClient,input:PromotionInput,row:OutputRow){
  const persisted=(await client.query<{storage_key:string;uri:string;sha256:string;size_bytes:string;snapshot_digest:string;payload:ImageMaterial}>(`
    SELECT m.storage_key,m.uri,m.sha256,m.size_bytes,m.payload,b.snapshot_digest
    FROM material_metadata m
    JOIN workflow_output_batches b ON b.project_id=m.project_id
    JOIN workflow_execution_snapshots x ON x.project_id=b.project_id AND x.execution_id=b.execution_id AND x.content_hash=b.snapshot_digest
    JOIN workflow_output_operations o ON o.project_id=b.project_id AND o.operation_id=b.operation_id AND o.state='published'
    WHERE m.project_id=$1 AND m.material_id=$2 AND EXISTS (SELECT 1 FROM material_references r WHERE r.project_id=m.project_id AND r.material_id=m.material_id
      AND ((r.owner_type='workflow_output' AND r.owner_id=b.operation_id)
        OR ($9::text IS NOT NULL AND r.owner_type='output_card_version' AND r.owner_id=$9)))
      AND b.batch_id=$3 AND b.operation_id=$4
      AND b.execution_id=$5 AND b.node_run_id=$6 AND b.attempt=$7 AND b.simulation=$8 AND b.output_contract_version=1
    FOR SHARE OF m`,[input.projectId,row.material_id,row.batch_id,row.operation_id,input.executionId,row.node_run_id,row.attempt,row.simulation,input.card?`${input.card.id}:${input.card.version}`:null])).rows[0]
  const port=row.binding?.manifest?.outputs?.find(item=>item.id===row.port_id)
  const raw=row.outputs?.[row.port_id],value=port?.multiple&&Array.isArray(raw)?raw[row.item_index]:raw
  const ref=value as {kind?:string;materialId?:string;sha256?:string}|undefined
  const mediaType=row.media_type,byteLength=Number(row.byte_length),sha256=row.sha256
  const material=persisted?.payload
  if(!persisted||!material||!row.material_id||!sha256||!/^[a-f0-9]{64}$/.test(sha256)
    ||(mediaType!=='image/png'&&mediaType!=='image/jpeg')||!Number.isSafeInteger(byteLength)||byteLength<1||byteLength>PROMOTION_MEDIA_MAX_BYTES
    ||port?.dataType!==row.data_type||outputDigest(port as unknown as Json)!==row.schema_digest||ref?.kind!=='material'
    ||ref.materialId!==row.material_id||ref.sha256!==sha256||outputDigest(value as Json)!==row.value_digest
    ||persisted.storage_key!==`projects/${input.projectId}/workflow/${row.material_id}`||persisted.sha256!==sha256||Number(persisted.size_bytes)!==byteLength
    ||material.projectId!==input.projectId||material.materialId!==row.material_id||material.sha256!==sha256||material.sizeBytes!==byteLength
    ||material.uri!==persisted.uri||material.mediaType!==mediaType||material.mock!==row.simulation||material.state!=='pinned'||material.storageState!=='referenced'
    ||material.actual?.width!==row.width||material.actual?.height!==row.height||material.actual?.sizeBytes!==byteLength
    ||material.actual.format!==(mediaType==='image/png'?'png':'jpeg'))throw invalidMedia()
  return {material,key:persisted.storage_key,byteLength,sha256,mediaType:material.mediaType,
    digest:outputDigest({projectId:input.projectId,executionId:input.executionId,outputId:input.outputId,
      batchId:row.batch_id,operationId:row.operation_id,snapshotDigest:persisted.snapshot_digest,schemaDigest:row.schema_digest,valueDigest:row.value_digest,
      binding:row.binding,storageKey:persisted.storage_key,material} as unknown as Json)}
}

async function commitPromotion(client:PoolClient,input:PromotionInput,service:ServerModeService,row:Awaited<ReturnType<typeof readOutput>>,
  verified?:Awaited<ReturnType<typeof readImageSource>>){
  if(!input.target&&(!input.name.trim()||input.name.length>160))throw new StorageError(422,'VALIDATION','Asset name is invalid.')
  const image=row?.data_type==='material.image@1'
  const command=promotionCommand(input,image)
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[image?`${input.projectId}:image-promotion:${command.key}`:`${input.projectId}:promotion:${command.key}`])
  const prior=await receipt(client,input,command.service,command.operation,command.key,command.hash)
  if(prior!==undefined){await auditPromotion(client,input);return prior}
  if(!row)throw new StorageError(404,'NOT_FOUND','Committed Output was not found in this project.')
  if(input.target){
    const {rows:[target]}=await client.query<{revision:number;payload:{type:string;deletedAt?:string|null}}>(
      'SELECT revision,payload FROM assets WHERE project_id=$1 AND id=$2 FOR UPDATE',[input.projectId,input.target.assetId])
    if(!target||target.payload.deletedAt)throw new StorageError(404,'NOT_FOUND','The asset is unavailable.')
    if(target.payload.type!==(image?'image':'text'))throw new StorageError(422,'ASSET_TYPE_MISMATCH','Choose an asset of the same type.')
    if(target.revision!==input.target.expectedRevision)throw new StorageError(409,'ASSET_REVISION_CONFLICT','The target asset has changed.')
  }
  const at=now()
  let material
  if(image){
    const policy=mediaPolicy()
    if(!policy)throw new StorageError(503,'MEDIA_PROMOTION_UNAVAILABLE','Media promotion quota is unavailable.')
    // D1 already counts this object. Recheck existing quota without reserving its bytes twice.
    await reserveOutputQuota(client,input.projectId,input.executionId,0,policy).catch(error=>{
      if(error?.classification==='output_validation')throw new StorageError(409,'MEDIA_QUOTA_EXCEEDED','Workflow media quota is exceeded.')
      throw error
    })
    const source=await readImageSource(client,input,row)
    if(!verified||source.digest!==verified.digest)throw invalidMedia()
    material=source.material
  }else{
    if(row.data_type!=='text@1')throw new StorageError(422,'UNSUPPORTED_TYPE','Only Text and PNG/JPEG Outputs can be promoted.')
    const value=committedInlineText(row)
    if(value===undefined)throw new StorageError(422,'INVALID_OUTPUT','Text Output content is unavailable.')
    const bytes=Buffer.from(value,'utf8'),materialId=randomUUID(),sha256=byteSha256(bytes)
    material={projectId:input.projectId,materialId,uri:`forge-material:///p/${Buffer.from(input.projectId).toString('base64url')}/${materialId}`,originalFileName:`${input.name.trim().replace(/[^\p{L}\p{N}_-]+/gu,'-').slice(0,80)||'material'}.txt`,mediaType:'text/plain',sizeBytes:bytes.byteLength,sha256,actual:{width:null,height:null,format:'txt',sizeBytes:bytes.byteLength},mock:row.simulation,state:'pinned',storageState:'referenced',createdAt:at,content:value}
    await client.query('INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6)',[materialId,input.projectId,material.uri,sha256,bytes.byteLength,material])
  }
  const materialId=material.materialId
  const versionInput={
    material:{id:materialId,uri:material.uri,mediaType:material.mediaType,mock:row.simulation},actual:material.actual,
    source:{kind:'workflow' as const,workflowExecutionId:input.executionId,taskRunId:row.task_run_id},
    changeNote:image?'Promoted from verified Workflow Image Output':'Promoted from committed Workflow Text Output',
  }
  const created=input.target
    ?await service.appendAssetVersion(input.projectId,input.target.assetId,input.target.expectedRevision,versionInput)
    :await service.createAsset(input.projectId,{...versionInput,name:input.name.trim(),type:image?'image':'text',
      description:input.description??'',tags:input.tags??[],specification:{usage:image?'Workflow Image':'Narrative Text',
        visualStyle:image?'':'Plain UTF-8 text',target:{width:material.actual.width,height:material.actual.height,format:material.actual.format,engine:null},
        constraints:[],referenceAssetIds:[]}})

  await client.query('INSERT INTO asset_version_materials(id,project_id,version_id,material_id,snapshot,created_at) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),input.projectId,created.version.id,materialId,material,at])
  await client.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'asset_version',$4,$5)",[randomUUID(),input.projectId,materialId,created.version.id,{versionId:created.version.id,outputId:input.outputId,batchId:row.batch_id,executionId:input.executionId,nodeRunId:row.node_run_id,attempt:row.attempt,simulation:row.simulation}])
  const result={...created,material,sourceOutput:{executionId:input.executionId,batchId:row.batch_id,outputId:input.outputId,nodeRunId:row.node_run_id,attempt:row.attempt,portId:row.port_id,itemIndex:row.item_index,simulation:row.simulation}}
  await client.query(`INSERT INTO command_receipts(id,project_id,scope_kind,service,operation_name,idempotency_key,payload_hash,result_snapshot,committed_at,payload) VALUES($1,$2,'project',$3,$4,$5,$6,$7,$8,$9)`,[randomUUID(),input.projectId,command.service,command.operation,command.key,command.hash,result,at,{semantic:command.semantic,actorId:input.actorId,...(verified?{sourceDigest:verified.digest}: {})}])
  await auditPromotion(client,input)
  return result
}

function auditPromotion(client:PoolClient,input:PromotionInput){
  return new SecurityAuditService(client).record({actorId:input.actorId,projectId:input.projectId,
    action:'post.workflow-output-promotion',resourceType:'workflow-output-promotion',
    resourceId:input.executionId,result:'success',requestId:input.requestId})
}
