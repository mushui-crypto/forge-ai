import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import test from 'node:test'
import {promotionFixture,singleCounts} from './lib/p09-c02-04a-fixture.mjs'

test('C03-ENG: one Canvas Fake Run produces a pinned UTF-8 export',{timeout:90000},async t=>{
  const f=await promotionFixture()
  t.after(()=>f.close())
  const owner=f.actors.owner
  const runPath=`${f.root}/workflows/executions/${f.executionId}`
  async function api(route,status=200,method='GET',body,key){
    const response=await f.call(owner,route,method,body,key)
    assert.equal(response.status,status,JSON.stringify(response.error))
    return response.data
  }

  const before=await f.snapshot()
  const run=before.payload
  assert.equal(run.status,'succeeded')
  const canvasPath=`${f.root}/canvases/${f.canvasId}`
  const canvas=await api(canvasPath)
  assert.equal(canvas.document.id,f.canvasId)
  assert.equal(canvas.document.revision,f.canvasRevision)
  const bound=canvas.objects.find(object=>object.content.workflowBinding?.workflowDefinitionId===run.workflowDefinitionId)
  assert.equal(bound?.content.workflowBinding.definitionRevision,run.workflowRevision)
  const content=await api(`${runPath}/outputs/${f.slot.outputId}/content`)
  assert.equal(content.outputId,f.slot.outputId)
  assert.equal(typeof content.value,'string')
  const bytes=Buffer.from(content.value,'utf8')
  assert.ok(bytes.length>0)
  assert.ok(bytes.some(byte=>byte>127))
  const sha256=createHash('sha256').update(bytes).digest('hex')

  const key=randomUUID()
  const denied=await f.promote(key,f.actors.viewer)
  assert.equal(denied.status,404)
  const promotion=await api(f.route,201,'POST',f.promotionBody,key)
  const {asset,version,material,sourceOutput}=promotion
  assert.equal(version.source.workflowExecutionId,run.id)
  assert.equal(version.source.taskRunId,run.taskRunId)
  assert.equal(version.material.id,material.materialId)
  assert.equal(sourceOutput.executionId,run.id)
  assert.equal(sourceOutput.outputId,f.slot.outputId)
  assert.equal(sourceOutput.simulation,true)
  assert.equal(version.material.mock,true)
  assert.equal(material.content,content.value)
  assert.equal(material.sha256,sha256)
  assert.equal(material.sizeBytes,bytes.length)
  const slot=(await f.pool.query('SELECT batch_id,node_run_id,attempt FROM workflow_output_slots WHERE project_id=$1 AND output_id=$2',[f.projectId,f.slot.outputId])).rows[0]
  assert.deepEqual([slot.batch_id,slot.node_run_id,slot.attempt],[sourceOutput.batchId,sourceOutput.nodeRunId,sourceOutput.attempt])
  assert.ok(run.nodeRuns.some(node=>node.id===slot.node_run_id&&node.status==='succeeded'))
  const receipt=(await f.pool.query("SELECT id,result_snapshot FROM command_receipts WHERE project_id=$1 AND service='C02-04A-Promotion' AND idempotency_key=$2",[f.projectId,key])).rows[0]
  assert.deepEqual(receipt.result_snapshot,promotion)
  assert.deepEqual(await f.counts(),singleCounts)
  assert.deepEqual(await f.snapshot(),before)

  await api(canvasPath,200,'PATCH',{expectedRevision:f.canvasRevision,upsert:[
    {...bound,revision:bound.revision+1,references:[{assetId:asset.id,versionId:version.id}]}
  ],deleteIds:[]})

  const exportBody={format:'original',sources:[{assetId:asset.id,assetVersionId:version.id}]}
  const prepared=await api(f.root+'/exports',202,'POST',exportBody)
  const exportPath=`${f.root}/exports/${prepared.id}`
  assert.equal(prepared.sourceSnapshot[0].version.id,version.id)

  // Advance the head in the isolated fixture via the Repository. The fixed export must still select v1.
  const next={...version,id:randomUUID(),versionNumber:2,parentVersionId:version.id,changeNote:'C03 head-change fixture'}
  await f.repos.assets.saveVersion(f.projectId,next)
  await f.repos.assets.save(f.projectId,{...asset,currentVersionId:next.id,revision:asset.revision+1},asset.revision)
  const persisted=(await f.repos.assets.get(f.projectId,asset.id)).payload
  assert.equal(persisted.currentVersionId,next.id)
  const ready=await api(exportPath+'/generate',200,'POST',{})
  assert.equal(ready.record.sourceSnapshot[0].version.id,version.id)
  assert.deepEqual(ready.sourceOutput,sourceOutput)
  assert.equal(ready.record.file.sha256,sha256)
  assert.equal(ready.record.file.sizeBytes,bytes.length)

  const oldApi=f.children[0]
  await f.stop(oldApi)
  const restarted=await f.launch('api')
  assert.notEqual(restarted.pid,oldApi.pid)
  assert.deepEqual(await api(`${runPath}/outputs/${f.slot.outputId}/content`),content)
  assert.deepEqual(await api(f.route,201,'POST',f.promotionBody,key),promotion)
  assert.deepEqual((await api(exportPath)).record,ready.record)
  const refreshedCanvas=await api(canvasPath)
  assert.deepEqual(refreshedCanvas.objects.find(object=>object.id===bound.id).references,[{assetId:asset.id,versionId:version.id}])
  assert.deepEqual(await f.snapshot(),before)
  assert.deepEqual(await f.counts(),{...singleCounts,asset_versions:2})

  const response=await fetch(f.base+exportPath+'/download',{headers:{cookie:owner.cookie},signal:AbortSignal.timeout(10000)})
  assert.equal(response.status,200)
  assert.equal(response.headers.get('content-type'),'text/plain; charset=utf-8')
  assert.equal(response.headers.get('x-forge-sha256'),sha256)
  assert.equal(response.headers.get('x-forge-output-id'),f.slot.outputId)
  assert.equal(response.headers.get('x-forge-promotion-id'),receipt.id)
  assert.equal(response.headers.get('x-forge-asset-version'),version.id)
  assert.equal(response.headers.get('x-forge-simulation'),'true')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes)
  t.diagnostic(JSON.stringify({canvasId:f.canvasId,canvasRevision:f.canvasRevision,canvasObjectId:bound.id,executionId:run.id,taskRunId:run.taskRunId,...sourceOutput,
    promotionReceiptId:receipt.id,assetId:asset.id,assetVersionId:version.id,newHeadVersionId:next.id,
    exportId:prepared.id,fileId:ready.record.file.id,byteLength:bytes.length,sha256,simulation:true}))
})
