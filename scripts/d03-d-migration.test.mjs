import assert from 'node:assert/strict'
import {historicalFixture} from './lib/d03-historical-fixture.mjs'
import {test} from 'node:test'
import {migratePostgres} from '../server/src/persistence/postgres.ts'

test('D03-D migrates a populated 032 database and rolls back an interrupted 033', {timeout:60000},async t=>{
  const f=await historicalFixture('D',{productionTaskFixture:true})
  const {until}=f
  t.after(f.close)
  const {root,pool,actors:{owner}}=f
  const expect=async(status,path,method='GET',body)=>{
    const result=await f.call(owner,path,method,body)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  const workflow=await f.graph(['A'],[])
  const {id}=await expect(201,root+'/production-plans','POST',{title:'Before batch migration'})
  const plan=root+'/production-plans/'+id
  const draft={title:'Before batch migration',brief:{intentText:'Keep history',fields:{},materialIds:[]},tasks:[{
    id:'task',kind:'workflow',phase:'production',title:'Task',instructions:'',required:true,dependsOn:[],
    workflowRef:{definitionId:workflow.id,revision:1},
  }]}
  await expect(200,plan+'/draft','PATCH',{...draft,expectedDraftVersion:1})
  await expect(200,plan+'/brief','POST',{expectedDraftVersion:2})
  await expect(201,plan+'/revisions','POST',{expectedDraftVersion:3})
  const revision=plan+'/revisions/1'
  const runs=revision+'/tasks/task/runs'
  const confirmation=await expect(200,runs+'/preflight','POST',{})
  const first=await expect(202,runs,'POST',{confirmationId:confirmation.id})
  await f.launch('worker')
  await until(async()=> (await expect(200,runs)).runs[0].jobState==='completed','old Workflow completion')
  const history=await expect(200,revision)
  const outputPath=root+'/workflows/executions/'+first.executionId+'/outputs'
  const originalOutput=await expect(200,outputPath)
  assert.ok(originalOutput.items.length)
  const rows=async()=> (await pool.query('SELECT version,checksum FROM schema_migrations ORDER BY version')).rows
  const before=await rows()
  assert.match(before.at(-1).version,/^032_/)
  await pool.query('CREATE TABLE production_task_selection_items(fixture_collision integer)')
  await assert.rejects(()=>migratePostgres(pool))
  assert.deepEqual(await rows(),before)
  assert.deepEqual((await pool.query("SELECT to_regclass('production_task_selection_revisions') selections")).rows[0],
    {selections:null})
  await pool.query('DROP TABLE production_task_selection_items')
  await migratePostgres(pool);await migratePostgres(pool)
  const after=await rows()
  assert.deepEqual(after.slice(0,before.length),before)
  assert.deepEqual(after.slice(before.length).map(row=>row.version),
    ['033_production_task_selections.sql','034_workflow_canvas_outputs.sql','035_immutable_task_creator.sql','037_material_image_derivatives.sql','038_project_deletion.sql','039_director_reply_previews.sql','040_director_conversation_deletion.sql','041_agent_rerun_message.sql','042_director_long_reply_preview.sql','043_agent_message_artifacts.sql','044_director_content_checkpoint.sql','045_production_task_attempts.sql','046_production_task_outputs.sql','047_production_task_reviews.sql','048_production_task_review_material_references.sql','049_production_plan_archive.sql','050_agent_message_suggested_actions.sql','051_resume_partial_image_invocation.sql'])
  assert.deepEqual(await expect(200,revision),history)
  assert.deepEqual(await expect(200,runs,'POST',{confirmationId:confirmation.id}),first)
  await expect(200,plan+'/draft','PATCH',{...draft,title:'Old API still writes',expectedDraftVersion:4})
  assert.deepEqual(await expect(200,outputPath),originalOutput)
  assert.deepEqual(await expect(200,revision),history)
})
