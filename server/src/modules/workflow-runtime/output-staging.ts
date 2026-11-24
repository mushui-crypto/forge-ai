import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import type {Pool} from 'pg'
import {withTransaction} from '../../persistence/postgres.ts'
import type {WorkflowJob} from './persistence.ts'
import type {PortValues} from './executor.ts'
import {NodeExecutionError} from './executor.ts'
import {outputDigest,createOutputManifest} from './outputs.ts'
import {decodeOutputImage} from './media.ts'
import {reserveOutputQuota} from './output-quota.ts'
import {assertMediaIsolation} from './media-isolation.ts'
import type {ObjectStorageProvider} from '../storage/provider.ts'

export type OutputMedia={portId:string;itemIndex:number;bytes:Uint8Array;mediaType:'image/png'|'image/jpeg'}
export type MediaEntry={portId:string;itemIndex:number;materialId:string;key:string;sha256:string;byteLength:number;mediaType:string;width:number;height:number}
export const mediaSha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex')
export function mediaPolicy(){
  const run=Number(process.env.FORGE_OUTPUT_RUN_MEDIA_BYTES),project=Number(process.env.FORGE_OUTPUT_PROJECT_MEDIA_BYTES),staged=Number(process.env.FORGE_OUTPUT_PROJECT_STAGING_BYTES)
  if(![run,project,staged].every(n=>Number.isSafeInteger(n)&&n>0)||run>500*1024*1024||project>5*1024**3)return null
  return{run,project,staged}
}
export async function verifyStoredOutput(
  provider:Required<Pick<ObjectStorageProvider,'readObject'>>,
  entry:MediaEntry,
  signal?:AbortSignal,
  decode=decodeOutputImage,
):Promise<void>{
  const bytes=await provider.readObject(entry.key,50*1024*1024)
  if(bytes.byteLength!==entry.byteLength||mediaSha(bytes)!==entry.sha256)
    throw new NodeExecutionError('output_validation')
  for(let attempt=0;;attempt++){
    if(signal?.aborted)throw new NodeExecutionError('cancelled')
    try{
      const decoded=await decode(bytes,signal)
      if(decoded.mediaType!==entry.mediaType)throw new NodeExecutionError('output_validation')
      Object.assign(entry,decoded)
      return
    }catch(error){
      if(attempt>=2||!(error instanceof NodeExecutionError)||error.classification!=='executor_unavailable')throw error
      // Retry only verification of the same verified bytes, never the provider dispatch.
      console.warn(JSON.stringify({event:'workflow.output.verification_retry',attempt:attempt+1,reason:error.classification}))
      try{await delay(100*(attempt+1),undefined,{signal})}
      catch{throw new NodeExecutionError('cancelled')}
    }
  }
}
export async function stageMedia(pool:Pool,provider:ObjectStorageProvider|undefined,job:WorkflowJob,worker:string,nodeRunId:string,outputs:PortValues,media:OutputMedia[],signal?:AbortSignal){
  const policy=mediaPolicy();if(!provider?.readObject||!policy)throw new NodeExecutionError('executor_unavailable')
  await assertMediaIsolation()
  const entries:MediaEntry[]=[]
  for(const item of media){
    if(!item.bytes.byteLength||item.bytes.byteLength>50*1024*1024)throw new NodeExecutionError('output_validation')
    const materialId=randomUUID();entries.push({portId:item.portId,itemIndex:item.itemIndex,width:0,height:0,mediaType:item.mediaType,materialId,key:`projects/${job.project_id}/workflow/${materialId}`,sha256:mediaSha(item.bytes),byteLength:item.bytes.byteLength})
  }
  if(new Set(entries.map(e=>`${e.portId}:${e.itemIndex}`)).size!==entries.length||entries.length>64)throw new NodeExecutionError('output_validation')
  const transformed=structuredClone(outputs)
  for(const e of entries){const ref={kind:'material',materialId:e.materialId,sha256:e.sha256};if(Array.isArray(transformed[e.portId]))(transformed[e.portId] as unknown[])[e.itemIndex]=ref;else{if(e.itemIndex!==0)throw new NodeExecutionError('output_validation');transformed[e.portId]=ref}}
  await withTransaction(pool,async({client})=>{
    const lease=await client.query("SELECT 1 FROM server_workflow_jobs WHERE id=$1 AND project_id=$2 AND state='running' AND lease_owner=$3 AND fencing_token=$4 AND lease_expires_at>now() AND cancel_requested_at IS NULL FOR UPDATE",[job.id,job.project_id,worker,job.fencing_token]);if(!lease.rowCount)throw new NodeExecutionError('cancelled')
    await reserveOutputQuota(client,job.project_id,job.execution_id,entries.reduce((n,e)=>n+e.byteLength,0),policy)
    const attempt=(await client.query('SELECT binding FROM workflow_node_attempts WHERE project_id=$1 AND node_run_id=$2 AND state=\'running\'',[job.project_id,nodeRunId])).rows[0]
    if(!attempt)throw new NodeExecutionError('graph_contract')
    const manifest=createOutputManifest(attempt.binding.manifest.outputs,transformed)
    const updated=await client.query("UPDATE workflow_output_operations SET staging_payload=$4,state='frozen',manifest_state='frozen',manifest=$5,manifest_digest=$6,updated_at=now() WHERE project_id=$1 AND node_run_id=$2 AND original_attempt_token=$3 AND state='intended' RETURNING operation_id",[job.project_id,nodeRunId,job.fencing_token,{outputs:transformed,media:entries,digest:outputDigest(transformed)},manifest,outputDigest(manifest)]);if(updated.rowCount!==1)throw new NodeExecutionError('graph_contract')
  })
  for(const [index,entry] of entries.entries()){
    await withTransaction(pool,async({client})=>{
      const active=await client.query("SELECT 1 FROM projects WHERE id=$1 AND NOT (payload ? 'deletion') FOR SHARE",[job.project_id])
      if(!active.rowCount||signal?.aborted)throw new NodeExecutionError('cancelled')
      try{await provider.putObject(entry.key,media[index]!.bytes,entry.mediaType)}
      catch{/* Reconcile a lost PUT acknowledgement against the frozen digest. */}
    })
    await verifyStoredOutput({readObject:provider.readObject.bind(provider)},entry,signal)
  }
  await withTransaction(pool,async({client})=>{const result=await client.query("UPDATE workflow_output_operations o SET state='staged',staging_payload=$6,updated_at=now() FROM server_workflow_jobs j WHERE o.project_id=$1 AND o.node_run_id=$2 AND j.id=$3 AND j.project_id=o.project_id AND j.state='running' AND j.lease_owner=$4 AND j.fencing_token=$5 AND j.lease_expires_at>now() AND o.original_attempt_token=$5 AND o.state='frozen'",[job.project_id,nodeRunId,job.id,worker,job.fencing_token,{outputs:transformed,media:entries,digest:outputDigest(transformed)}]);if(result.rowCount!==1)throw new NodeExecutionError('outcome_unknown')})
  return transformed
}
