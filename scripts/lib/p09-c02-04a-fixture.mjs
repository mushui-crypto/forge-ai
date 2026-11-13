import assert from 'node:assert/strict'
import {executionFixture,until} from './p09-c02-03-fixture.mjs'
export async function promotionFixture(options){
 const f=await executionFixture({...options,localStorage:true})
 try{
  const d=await f.graph(['叙事文本'],[]),c=await f.canvas(d)
  const start=await f.call(f.actors.owner,c.path,'POST',f.body(d,c));assert.equal(start.status,202,JSON.stringify(start.error))
  const executionId=start.data.executionId,worker=await f.launch('worker')
  await until(async()=>{const r=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}`);return r.data?.execution.status==='succeeded'},'committed Text Run')
  await f.stop(worker)
  const slots=await f.call(f.actors.owner,`${f.root}/workflows/executions/${executionId}/outputs`),slot=slots.data.items.flatMap(x=>x.slots).find(x=>x.dataType==='text@1')
  assert.ok(slot?.outputId);assert.equal(slot.simulation,true)
  const route=`${f.root}/workflows/executions/${executionId}/outputs/${slot.outputId}/promote`,body={outputId:slot.outputId,name:'L2 叙事资产'}
  const counts=async()=>{const result={};for(const table of ['material_metadata','assets','asset_specifications','asset_versions','asset_version_materials','material_references'])result[table]=(await f.pool.query(`SELECT count(*)::int n FROM ${table} WHERE project_id=$1`,[f.projectId])).rows[0].n;result.receipts=(await f.pool.query("SELECT count(*)::int n FROM command_receipts WHERE project_id=$1 AND service='C02-04A-Promotion'",[f.projectId])).rows[0].n;return result}
  const snapshot=async()=> (await f.pool.query('SELECT payload FROM workflow_executions WHERE id=$1',[executionId])).rows[0]
  return {...f,get base(){return f.base},canvasId:c.document.id,canvasRevision:c.document.revision,executionId,slot,route,promotionBody:body,counts,snapshot,promote:(key,actor=f.actors.owner,b=body)=>f.call(actor,route,'POST',b,key)}
 }catch(e){await f.close();throw e}
}
export const emptyCounts={material_metadata:0,assets:0,asset_specifications:0,asset_versions:0,asset_version_materials:0,material_references:0,receipts:0}
export const singleCounts=Object.fromEntries(Object.keys(emptyCounts).map(k=>[k,1]))
