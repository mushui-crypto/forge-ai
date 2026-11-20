import {findAssetImage,isAssetImageSource} from './asset-image-source.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { DbExecutor } from '../../persistence/postgres.ts'
import type { WorkflowPort } from '../../../../src/infrastructure/repository/domain.ts'
import type { Json } from '../../../../src/infrastructure/repository/contract.ts'
import { isCanvasImageSource, isCanvasOutputGenerator, NodeExecutionError, validatePortValues, type PortValues } from './executor.ts'
import type { MediaEntry } from './output-staging.ts'

/** Versioned, deterministic encoding. JSON arrays preserve order; object keys use code-unit ordering. */
export function outputCanonical(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(outputCanonical).join(',')}]`
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${outputCanonical(value[key]!)}`).join(',')}}`
  return JSON.stringify(value)
}
export const outputDigest = (value: Json): string => createHash('sha256').update(outputCanonical(value)).digest('hex')

export function committedInlineText(slot:{port_id:string;item_index:number;value_digest:string;material_id:string|null;
  outputs:Record<string,unknown>|null;binding:{manifest?:{outputs?:{id:string;dataType?:string;multiple?:boolean}[]}}|null}){
  const port=slot.binding?.manifest?.outputs?.find(item=>item.id===slot.port_id)
  if(slot.material_id!==null||port?.dataType!=='text@1')return undefined
  const raw=slot.outputs?.[slot.port_id]
  const value=port.multiple?(Array.isArray(raw)?raw[slot.item_index]:undefined):slot.item_index===0?raw:undefined
  return typeof value==='string'&&outputDigest(value)===slot.value_digest?value:undefined
}

export function createOutputManifest(schema:readonly WorkflowPort[],outputs:PortValues,referenceOnly=false){
  validatePortValues(schema,outputs,'output_validation')
  let total=0
  const entries=(referenceOnly?[]:schema).flatMap(port=>{
    if(!(port.id in outputs))return []
    const value=outputs[port.id]!
    return(port.multiple?value as Json[]:[value]).map((item,itemIndex)=>{
      const size=Buffer.byteLength(outputCanonical(item));total+=size
      if(size>1024*1024)throw new NodeExecutionError('output_validation')
      return{outputId:randomUUID(),portId:port.id,itemIndex,dataType:port.dataType,valueDigest:outputDigest(item),schemaDigest:outputDigest(port as unknown as Json)}
    })
  }).sort((a,b)=>a.portId<b.portId?-1:a.portId>b.portId?1:a.itemIndex-b.itemIndex)
  if(entries.length>64||total>4*1024*1024)throw new NodeExecutionError('output_validation')
  return{batchId:randomUUID(),entries}
}

export async function prepareOutputOperation(tx: DbExecutor, input: { projectId: string; executionId: string; nodeRunId: string; attempt: number; token: string; binding: Json; inputs: PortValues }): Promise<string> {
  const operationId = randomUUID(), digest = outputDigest({ binding: input.binding, inputs: input.inputs })
  await tx.query("INSERT INTO operation_journal(id,project_id,scope_kind,service,operation_name,idempotency_key,payload_hash,state,created_at,updated_at,payload) VALUES($1,$2,'project','WorkflowOutput','publish',$1,$3,'prepared',now(),now(),$4)",[operationId,input.projectId,digest,{operationId,executionId:input.executionId,nodeRunId:input.nodeRunId,attempt:input.attempt,outputContractVersion:1}])
  await tx.query(`INSERT INTO workflow_output_operations(operation_id,project_id,execution_id,node_run_id,attempt,original_attempt_token,intent_digest,output_contract_version)
    VALUES($1,$2,$3,$4,$5,$6,$7,1)`, [operationId,input.projectId,input.executionId,input.nodeRunId,input.attempt,input.token,digest])
  const inherited=await tx.query(`SELECT 1 FROM workflow_execution_snapshots snap
    JOIN workflow_node_runs target ON target.project_id=snap.project_id AND target.execution_id=snap.execution_id AND target.id=$3
    CROSS JOIN LATERAL jsonb_array_elements(snap.payload->'normalizedGraph'->'edges') edge
    JOIN workflow_node_runs source ON source.project_id=snap.project_id AND source.execution_id=snap.execution_id AND source.node_id=edge->'from'->>'nodeId'
    JOIN workflow_output_batches b ON b.project_id=source.project_id AND b.node_run_id=source.id
    WHERE snap.project_id=$1 AND snap.execution_id=$2 AND edge->>'relationType'='data' AND edge->'to'->>'nodeId'=target.node_id AND b.simulation=true LIMIT 1`,[input.projectId,input.executionId,input.nodeRunId])
  // Fixed inputs live in the captured context, not in upstream output batches.
  // Scope inheritance to this node's actual input and fixed version; never read the current Asset head.
  const binding=input.binding as {type:string;registryVersion?:unknown;manifest?:{capability?:string}}
  const inheritedSimulation=binding.manifest?.capability==='local-mock'||Boolean(inherited.rowCount)
  const fixedInherited=inheritedSimulation?null:await tx.query(`SELECT 1 FROM workflow_execution_snapshots snap
    JOIN workflow_executions e ON e.project_id=snap.project_id AND e.id=snap.execution_id
    JOIN workflow_node_runs target ON target.project_id=snap.project_id AND target.execution_id=snap.execution_id AND target.id=$3
    CROSS JOIN LATERAL jsonb_array_elements(snap.payload->'inputBindings') fixed_input
    CROSS JOIN LATERAL jsonb_array_elements(e.payload->'contextSnapshot'->'assets') captured
    WHERE snap.project_id=$1 AND snap.execution_id=$2 AND fixed_input->>'nodeId'=target.node_id
      AND $4::jsonb->(fixed_input->>'portId')=to_jsonb(fixed_input->>'versionId')
      AND captured->'asset'->>'id'=fixed_input->>'assetId'
      AND captured->'version'->>'id'=fixed_input->>'versionId'
      AND captured->'version'->'material'->'mock'='true'::jsonb LIMIT 1`,[input.projectId,input.executionId,input.nodeRunId,input.inputs])
  const canvasInherited=inheritedSimulation||fixedInherited?.rowCount?null:await tx.query(`SELECT 1 FROM workflow_execution_snapshots snap
    JOIN workflow_node_runs target ON target.project_id=snap.project_id AND target.execution_id=snap.execution_id AND target.id=$3
    CROSS JOIN LATERAL jsonb_array_elements(snap.payload->'canvasInputs') fixed_input
    WHERE snap.project_id=$1 AND snap.execution_id=$2 AND fixed_input->>'nodeId'=target.node_id
      AND fixed_input->'value'->'simulation'='true'::jsonb LIMIT 1`,[input.projectId,input.executionId,input.nodeRunId])
  const outputInherited=!isCanvasOutputGenerator(binding)||inheritedSimulation||fixedInherited?.rowCount||canvasInherited?.rowCount?null:await tx.query(`
    SELECT 1 FROM workflow_execution_snapshots snap
    JOIN workflow_node_runs target ON target.project_id=snap.project_id AND target.execution_id=snap.execution_id AND target.id=$3
    CROSS JOIN LATERAL jsonb_array_elements(snap.payload->'canvasOutput'->'inputs') input
    WHERE snap.project_id=$1 AND snap.execution_id=$2 AND snap.payload->'canvasOutput'->>'nodeId'=target.node_id
    AND (input->'source'->'simulation'='true'::jsonb OR input->'value'->'simulation'='true'::jsonb) LIMIT 1`,
  [input.projectId,input.executionId,input.nodeRunId])
  const simulation=inheritedSimulation||Boolean(fixedInherited?.rowCount)||Boolean(canvasInherited?.rowCount)||Boolean(outputInherited?.rowCount)
  await tx.query('UPDATE workflow_output_operations SET simulation=$2 WHERE operation_id=$1',[operationId,simulation])
  return operationId
}

/** Caller holds the current Job and Execution locks. Everything below commits with Attempt/NodeRun. */
export async function publishInlineOutputs(tx: DbExecutor, input: { projectId: string; executionId: string; nodeRunId: string; attempt: number; token: string; outputs: PortValues }): Promise<void> {
  const attempt = (await tx.query<{ binding: { nodeId:string;type:string;nodeSchemaVersion:number;registryVersion:string;manifest: { outputs: WorkflowPort[];capability:string } }; inputs: PortValues; fencing_token: string; state: string }>(
    'SELECT binding,inputs,fencing_token,state FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND attempt=$4 FOR UPDATE',
    [input.projectId,input.executionId,input.nodeRunId,input.attempt])).rows[0]
  if (!attempt || attempt.state !== 'running' || String(attempt.fencing_token) !== input.token) throw new NodeExecutionError('graph_contract')
  const schema = attempt.binding.manifest.outputs
  const canvasSource=isCanvasImageSource(attempt.binding)
  const assetSource=isAssetImageSource(attempt.binding)
  const referenceOnly=canvasSource||assetSource
  const simulation=Boolean((await tx.query<{simulation:boolean}>('SELECT simulation FROM workflow_output_operations WHERE project_id=$1 AND node_run_id=$2 AND attempt=$3',[input.projectId,input.nodeRunId,input.attempt])).rows[0]?.simulation)
  validatePortValues(schema,input.outputs,'output_validation')
  if (schema.some(p => !['text@1','boolean@1','json@1','material.image@1'].includes(p.dataType))) throw new NodeExecutionError('executor_unavailable')
  const staged=(await tx.query<{state:string;staging_payload:{outputs:PortValues;media:MediaEntry[]}|null}>('SELECT state,staging_payload FROM workflow_output_operations WHERE project_id=$1 AND node_run_id=$2 AND attempt=$3',[input.projectId,input.nodeRunId,input.attempt])).rows[0]
  const media=staged?.staging_payload?.media??[]
  if(schema.some(p=>p.dataType==='material.image@1')&&(staged?.state!=='staged'||outputDigest(staged.staging_payload!.outputs)!==outputDigest(input.outputs)))throw new NodeExecutionError('output_validation')
  if(referenceOnly&&media.length)throw new NodeExecutionError('output_validation')
  if(canvasSource&&outputDigest(input.outputs.image??null)!==outputDigest(attempt.inputs.source??null))
    throw new NodeExecutionError('output_validation')
  if(assetSource){
    const {rows:[source]}=await tx.query<{parameters:unknown}>(`
      SELECT node->'parameters' AS parameters
      FROM workflow_execution_snapshots s
      CROSS JOIN LATERAL jsonb_array_elements(s.payload->'normalizedGraph'->'nodes') node
      WHERE s.project_id=$1 AND s.execution_id=$2 AND node->>'id'=$3
    `,[input.projectId,input.executionId,attempt.binding.nodeId])
    const image=await findAssetImage(tx,input.projectId,source?.parameters)
    if(!image||outputDigest(input.outputs.image??null)!==outputDigest(image.ref))
      throw new NodeExecutionError('output_validation')
  }
  let total = 0
  const entries = (referenceOnly?[]:schema).flatMap(port => {
    if (!(port.id in input.outputs)) return []
    const value = input.outputs[port.id]!
    return (port.multiple ? value as Json[] : [value]).map((item,itemIndex) => {
      const size = Buffer.byteLength(outputCanonical(item)); total += size
      if (size > 1024*1024) throw new NodeExecutionError('output_validation')
      return { outputId: randomUUID(), portId: port.id, itemIndex, dataType: port.dataType, valueDigest: outputDigest(item), schemaDigest: outputDigest(port as unknown as Json) }
    })
  }).sort((a,b) => a.portId < b.portId ? -1 : a.portId > b.portId ? 1 : a.itemIndex-b.itemIndex)
  if (entries.length > 64 || total > 4*1024*1024) throw new NodeExecutionError('output_validation')
  const operation = (await tx.query<{ operation_id: string; manifest_state: string;manifest:ReturnType<typeof createOutputManifest>|null }>("SELECT operation_id,manifest_state,manifest FROM workflow_output_operations WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND attempt=$4 AND original_attempt_token=$5 AND state IN ('intended','staged') FOR UPDATE",[input.projectId,input.executionId,input.nodeRunId,input.attempt,input.token])).rows[0]
  if (!operation) throw new NodeExecutionError('graph_contract')
  const manifest=operation.manifest??{batchId:randomUUID(),entries},batchId=manifest.batchId,manifestDigest=outputDigest(manifest)
  if(operation.manifest){
    if(outputDigest(manifest.entries.map(e=>({portId:e.portId,itemIndex:e.itemIndex,valueDigest:e.valueDigest})))!==outputDigest(entries.map(e=>({portId:e.portId,itemIndex:e.itemIndex,valueDigest:e.valueDigest}))))throw new NodeExecutionError('output_validation')
    entries.splice(0,entries.length,...manifest.entries)
  }else await tx.query("UPDATE workflow_output_operations SET manifest_state='frozen',manifest_digest=$2,manifest=$3,state='verified',updated_at=now() WHERE operation_id=$1 AND manifest_state='open'",[operation.operation_id,manifestDigest,manifest])
  const snapshot = (await tx.query<{ content_hash: string; payload: { workflowId: string; definitionRevision: number } }>('SELECT content_hash,payload FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2',[input.projectId,input.executionId])).rows[0]
  if (!snapshot) throw new NodeExecutionError('graph_contract')
  const batchDigest = outputDigest(input.outputs)
  for(const m of media){
    const uri=`forge-material:///p/${Buffer.from(input.projectId).toString('base64url')}/${m.materialId}`
    const payload={projectId:input.projectId,materialId:m.materialId,uri,originalFileName:`${m.materialId}.${m.mediaType==='image/png'?'png':'jpg'}`,mediaType:m.mediaType,sizeBytes:m.byteLength,sha256:m.sha256,actual:{width:m.width,height:m.height,format:m.mediaType==='image/png'?'png':'jpeg',sizeBytes:m.byteLength},mock:simulation,state:'pinned',storageState:'referenced',createdAt:new Date().toISOString()}
    await tx.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6,$7)',[m.materialId,input.projectId,uri,m.key,m.sha256,m.byteLength,payload])
    await tx.query("INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,'workflow_output',$4,$5)",[randomUUID(),input.projectId,m.materialId,operation.operation_id,{executionId:input.executionId,nodeRunId:input.nodeRunId}])
  }
  await tx.query(`INSERT INTO workflow_output_batches(batch_id,operation_id,project_id,execution_id,node_run_id,attempt,definition_id,definition_revision,snapshot_digest,manifest_digest,input_digest,output_contract_version,batch_digest,simulation)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12,$13)`,[batchId,operation.operation_id,input.projectId,input.executionId,input.nodeRunId,input.attempt,snapshot.payload.workflowId,snapshot.payload.definitionRevision,snapshot.content_hash,manifestDigest,outputDigest(attempt.inputs),batchDigest,simulation])
  for (const entry of entries) {
    const m=media.find(m=>m.portId===entry.portId&&m.itemIndex===entry.itemIndex)
    await tx.query(`INSERT INTO workflow_output_slots(output_id,batch_id,operation_id,project_id,execution_id,node_run_id,attempt,port_id,item_index,data_type,value_digest,schema_digest,material_id,sha256,byte_length,media_type,width,height,simulation)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,[entry.outputId,batchId,operation.operation_id,input.projectId,input.executionId,input.nodeRunId,input.attempt,entry.portId,entry.itemIndex,entry.dataType,entry.valueDigest,entry.schemaDigest,m?.materialId??null,m?.sha256??null,m?.byteLength??null,m?.mediaType??null,m?.width??null,m?.height??null,simulation])
  }
  await tx.query("UPDATE workflow_output_operations SET state='published',staging_payload=NULL,updated_at=now() WHERE operation_id=$1",[operation.operation_id])
  await tx.query("UPDATE operation_journal SET state='completed',updated_at=now() WHERE id=$1 AND project_id=$2 AND service='WorkflowOutput'",[operation.operation_id,input.projectId])
  const receipt={id:randomUUID(),service:'WorkflowOutput',operationName:'publish',actorId:null,idempotencyKey:operation.operation_id,payloadHash:batchDigest,resultSnapshot:{operationId:operation.operation_id,batchId},committedAt:new Date().toISOString()}
  await tx.query("INSERT INTO command_receipts(id,project_id,scope_kind,service,operation_name,idempotency_key,payload_hash,result_snapshot,committed_at,payload) VALUES($1,$2,'project',$3,$4,$5,$6,$7,$8,$9)",[receipt.id,input.projectId,receipt.service,receipt.operationName,receipt.idempotencyKey,receipt.payloadHash,receipt.resultSnapshot,receipt.committedAt,receipt])
}

/** Compatible read: legacy successful Attempts remain readable without mutating historical rows. */
export async function readCommittedInlineOutputs(tx: DbExecutor, projectId: string, executionId: string,afterNode='',limit=20,includeTextPromotion=false,includeImageDetails=false) {
  if(!Number.isInteger(limit)||limit<1||limit>50)throw new NodeExecutionError('input_validation')
  const result = await tx.query<{ node_run_id: string; attempt: number; outputs: PortValues; batch_id: string | null;slots:Json }>(`SELECT a.node_run_id,a.attempt,a.outputs,b.batch_id,
    (SELECT coalesce(jsonb_agg(
      jsonb_build_object('outputId',s.output_id,'portId',s.port_id,'itemIndex',s.item_index,'dataType',s.data_type,'mediaType',s.media_type,'simulation',s.simulation,'promotedAssetId',coalesce(r.result_snapshot->'asset'->>'id',text_receipt.asset_id))
      || CASE WHEN $6 AND s.data_type='material.image@1' THEN jsonb_strip_nulls(jsonb_build_object(
        'fileName',m.payload->>'originalFileName','sizeBytes',s.byte_length,'width',s.width,'height',s.height,
        'promotedVersionId',r.result_snapshot->'version'->>'id','promotedVersionNumber',r.result_snapshot->'version'->'versionNumber'
      )) ELSE '{}'::jsonb END
      ORDER BY s.port_id,s.item_index),'[]') FROM workflow_output_slots s
      LEFT JOIN material_metadata m ON $6 AND s.data_type='material.image@1'
        AND m.project_id=s.project_id AND m.material_id=s.material_id
      LEFT JOIN command_receipts r ON s.data_type='material.image@1' AND r.project_id=s.project_id
        AND r.service='C02-04B-Promotion' AND r.operation_name='image-output' AND r.idempotency_key=s.output_id
      LEFT JOIN LATERAL (
        SELECT tr.result_snapshot->'asset'->>'id' asset_id FROM command_receipts tr
        WHERE $5 AND s.data_type='text@1' AND tr.project_id=s.project_id
          AND tr.service='C02-04A-Promotion' AND tr.operation_name='text-output'
          AND tr.result_snapshot->'sourceOutput'->>'executionId'=s.execution_id::text
          AND tr.result_snapshot->'sourceOutput'->>'outputId'=s.output_id::text
        ORDER BY tr.committed_at,tr.id LIMIT 1
      ) text_receipt ON true
      WHERE s.batch_id=b.batch_id) slots FROM workflow_node_attempts a
    LEFT JOIN workflow_output_batches b ON b.project_id=a.project_id AND b.node_run_id=a.node_run_id AND b.attempt=a.attempt
    WHERE a.project_id=$1 AND a.execution_id=$2 AND a.state='succeeded' AND a.node_run_id>$3 ORDER BY a.node_run_id,a.attempt LIMIT $4`,[projectId,executionId,afterNode,limit+1,includeTextPromotion,includeImageDetails])
  return result.rows.map(row => ({ nodeRunId: row.node_run_id, attempt: row.attempt, batchId: row.batch_id, legacy: row.batch_id === null, slots:row.slots, outputs: row.outputs }))
}
