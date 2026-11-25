import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'

test('Director reruns retain the original AssetVersion and Material and block unavailable references',{timeout:60000},async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {pool,projectId,root,call,repos,actors:{owner}}=f
  const at=new Date().toISOString(),assetId=randomUUID(),specificationId=randomUUID(),versionId=randomUUID()
  const specification={id:specificationId,projectId,assetId,revision:1,usage:'fixed reference fixture',visualStyle:'',
    target:{width:null,height:null,format:'png',engine:null},constraints:[],referenceAssetIds:[],createdAt:at,updatedAt:at}
  const source={kind:'manual'}
  const material={id:randomUUID(),uri:'local://agent-reference/v1',mediaType:'image/png',mock:true}
  const version={id:versionId,projectId,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,
    specificationSnapshot:specification,material,actualMetadata:{width:null,height:null,format:'png'},source,changeNote:'fixture v1',createdAt:at}
  const asset={id:assetId,projectId,name:'Pinned reference',description:'',tags:[],type:'image',specificationId,
    currentVersionId:versionId,source,revision:1,createdAt:at,updatedAt:at}
  await repos.assets.save(projectId,asset,null)
  await repos.assetSpecifications.save(projectId,specification)
  await repos.assets.saveVersion(projectId,version)
  const latest={...version,id:randomUUID(),versionNumber:2,parentVersionId:versionId,
    material:{...material,id:randomUUID(),uri:'local://agent-reference/v2'},changeNote:'fixture v2'}
  await repos.assets.saveVersion(projectId,latest)
  await repos.assets.save(projectId,{...asset,revision:2,currentVersionId:latest.id},1)
  await pool.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,payload,storage_key)
    VALUES($1,$2,$3,$4,'fixture-hash',8,$5,$6)`,[randomUUID(),projectId,material.id,material.uri,{storageState:'verified'},`fixture/${material.id}`])
  const canvas=(await call(owner,root+'/canvases','POST',{})).data

  async function createUnknown(prompt,selectedVersion,referenceMaterialId){
    const created=await call(owner,root+'/conversations','POST',{canvasId:canvas.id,prompt},randomUUID())
    assert.equal(created.status,202,JSON.stringify(created.error))
    const {conversationId,runId}=created.data
    const runRow=(await pool.query('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2',[projectId,runId])).rows[0]
    const payload=structuredClone(runRow.payload)
    payload.contextSnapshot.assets=[{asset,specification,version:selectedVersion}]
    await pool.query('UPDATE task_runs SET payload=$3 WHERE project_id=$1 AND id=$2',[projectId,runId,payload])
    const detailRow=(await pool.query('SELECT payload FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2',[projectId,runId])).rows[0]
    const detail=structuredClone(detailRow.payload)
    detail.director.referenceMaterialId=referenceMaterialId
    await pool.query('UPDATE agent_run_details SET payload=$3 WHERE project_id=$1 AND task_run_id=$2',[projectId,runId,detail])
    await pool.query("UPDATE server_agent_jobs SET state='outcome_unknown' WHERE project_id=$1 AND task_run_id=$2",[projectId,runId])
    return {conversationId,runId,route:root+'/conversations/'+conversationId}
  }

  const valid=await createUnknown('按固定版本继续角色方案',version,material.id)
  const before=(await call(owner,valid.route)).data
  assert.deepEqual(before.runs[0].recovery.actions,['rerun'])
  const key=randomUUID()
  const rerun=await call(owner,valid.route+'/rerun/'+valid.runId,'POST',{},key)
  assert.equal(rerun.status,202,JSON.stringify(rerun.error))
  assert.equal((await call(owner,valid.route+'/rerun/'+valid.runId,'POST',{},key)).data.runId,rerun.data.runId)
  const saved=(await pool.query('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2',[projectId,rerun.data.runId])).rows[0].payload
  assert.equal(saved.contextSnapshot.assets[0].version.id,version.id)
  assert.notEqual(saved.contextSnapshot.assets[0].version.id,latest.id)
  const detail=(await pool.query('SELECT payload FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2',[projectId,rerun.data.runId])).rows[0].payload
  assert.equal(detail.director.referenceMaterialId,material.id)
  assert.equal((await pool.query("SELECT 1 FROM material_references WHERE project_id=$1 AND owner_type='agent_run' AND owner_id=$2 AND material_id=$3",[projectId,rerun.data.runId,material.id])).rowCount,1)
  const restored=(await call(owner,valid.route)).data
  assert.equal(restored.messages.filter(message=>message.role==='user').length,1)
  assert.equal(restored.runs.length,2)
  assert.ok(restored.runs.every(run=>run.messageId===restored.messages[0].id))

  const missingVersion=await createUnknown('原固定版本已经不存在',{...version,id:randomUUID()},material.id)
  const unavailable=(await call(owner,missingVersion.route)).data
  assert.deepEqual(unavailable.runs[0].recovery.actions,['edit'])
  assert.match(unavailable.runs[0].recovery.reason,/固定资产版本已不可用/)
  const denied=await call(owner,missingVersion.route+'/rerun/'+missingVersion.runId,'POST',{},randomUUID())
  assert.equal(denied.status,409)
  assert.equal((await call(owner,missingVersion.route)).data.runs.length,1)

  const unavailableMaterial=await createUnknown('原参考素材已经失效',version,randomUUID())
  const materialState=(await call(owner,unavailableMaterial.route)).data
  assert.deepEqual(materialState.runs[0].recovery.actions,['edit'])
  assert.match(materialState.runs[0].recovery.reason,/参考素材已不可用/)
  const materialDenied=await call(owner,unavailableMaterial.route+'/rerun/'+unavailableMaterial.runId,'POST',{},randomUUID())
  assert.equal(materialDenied.status,409)
  assert.equal((await call(owner,unavailableMaterial.route)).data.runs.length,1)
})
