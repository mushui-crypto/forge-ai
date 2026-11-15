import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'

const dir='docs/architecture/phase-09/'
const mapping=JSON.parse(await readFile(dir+'d2-soul-project-mapping.json','utf8'))
assert.equal(mapping.database,'forge_ai_test')
const f=await executionFixture({retainedProjectName:'魂契',resumeProjectId:mapping.serverProjectId,apiManifests:[],inspectExisting:true})
try{
 const owner=f.actors.owner
 async function call(path,status=200,method='GET',body,key){
  const r=await f.call(owner,path,method,body,key)
  assert.equal(r.status,status,JSON.stringify(r.error))
  return r.data
 }
 const {rows:[{payload:invocation}]}=await f.pool.query("SELECT payload FROM agent_invocations WHERE project_id=$1 AND provider='tokenbox'",[f.projectId])
 assert.equal((await f.pool.query("SELECT count(*)::int n FROM agent_invocations WHERE project_id=$1 AND provider='tokenbox'",[f.projectId])).rows[0].n,1)
 assert.equal(invocation.status,'succeeded')
 assert.ok(invocation.requestId)
 assert.ok(Number.isSafeInteger(invocation.usage?.totalTokens))
 const {executionId,nodeRunId,attempt,operationId}=invocation.input
 const runPath=f.root+'/workflows/executions/'+executionId
 assert.equal((await call(runPath)).execution.status,'succeeded')
 const task=(await f.pool.query('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2',[f.projectId,invocation.taskRunId])).rows[0].payload
 assert.deepEqual(task.workflowExecutionIds,[executionId])
 const batch=(await call(runPath+'/outputs')).items.find(item=>item.nodeRunId===nodeRunId&&item.attempt===attempt)
 const [slot]=batch.slots
 assert.equal(slot.simulation,false)
 assert.equal((await f.pool.query('SELECT operation_id FROM workflow_output_slots WHERE output_id=$1',[slot.outputId])).rows[0].operation_id,operationId)
 const outputPath=runPath+'/outputs/'+slot.outputId
 const {value}=await call(outputPath+'/content')
 const prior=(await f.pool.query("SELECT id,result_snapshot FROM command_receipts WHERE project_id=$1 AND service='C02-04A-Promotion' AND result_snapshot->'sourceOutput'->>'outputId'=$2",[f.projectId,slot.outputId])).rows
 assert.ok(prior.length<=1)
 const promotion=prior[0]?.result_snapshot??await call(outputPath+'/promote',201,'POST',{outputId:slot.outputId,name:'魂契 · D2 验收文本'},'d2-real-promotion-'+operationId)
 const {asset,version,material,sourceOutput}=promotion
 assert.deepEqual([sourceOutput.executionId,sourceOutput.batchId,sourceOutput.nodeRunId,sourceOutput.attempt,sourceOutput.outputId],[executionId,batch.batchId,nodeRunId,attempt,slot.outputId])
 assert.equal(version.source.taskRunId,invocation.taskRunId)
 assert.equal(material.content,value)
 assert.equal(version.material.id,material.materialId)
 const receipt=(await f.pool.query("SELECT id FROM command_receipts WHERE project_id=$1 AND service='C02-04A-Promotion' AND result_snapshot->'version'->>'id'=$2",[f.projectId,version.id])).rows[0]
 const prepared=await call(f.root+'/exports',202,'POST',{format:'original',sources:[{assetId:asset.id,assetVersionId:version.id}]},'d2-real-export-'+operationId)
 const exportPath=f.root+'/exports/'+prepared.id
 const {record}=await call(exportPath+'/generate',200,'POST',{},'d2-real-generate-'+operationId)
 assert.equal(record.sourceSnapshot[0].version.id,version.id)
 const download=await fetch(f.base+exportPath+'/download',{headers:{cookie:owner.cookie},signal:AbortSignal.timeout(10000)})
 assert.equal(download.status,200)
 const bytes=Buffer.from(await download.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex')
 assert.deepEqual(bytes,Buffer.from(value,'utf8'))
 assert.equal(bytes.length,material.sizeBytes)
 assert.equal(bytes.length,record.file.sizeBytes)
 assert.equal(sha256,material.sha256)
 assert.equal(sha256,record.file.sha256)
 for(const [header,expected] of Object.entries({'x-forge-output-id':slot.outputId,'x-forge-promotion-id':receipt.id,'x-forge-asset-version':version.id,'x-forge-sha256':sha256}))assert.equal(download.headers.get(header),expected)
 const evidence={...mapping,result:'Pass',invocationId:invocation.id,requestId:invocation.requestId,returnedModel:invocation.model,usage:invocation.usage,executionId,taskRunId:invocation.taskRunId,nodeRunId,attempt,operationId,outputId:slot.outputId,receiptId:receipt.id,materialId:material.materialId,assetId:asset.id,assetVersionId:version.id,exportId:record.id,byteLength:bytes.length,sha256,verification:'Existing Chrome-started Run, explicit Promotion and download via authenticated Server API'}
 await writeFile(dir+'d2-real-text-evidence-2026-11-13.json',JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify(evidence,null,2))
}finally{await f.close()}
