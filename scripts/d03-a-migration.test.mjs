import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {test} from 'node:test'
import {migratePostgres} from '../server/src/persistence/postgres.ts'

test('D03-A migration 025 upgrades a populated 024 database atomically and preserves the old API', {timeout:60000}, async t=>{
  const baseline=process.env.FORGE_D03_A_BASELINE
  assert.ok(baseline,'Provide the isolated pre-D03-A checkout for the upgrade test.')
  const {executionFixture}=await import(pathToFileURL(join(baseline,'scripts/lib/p09-c02-03-fixture.mjs')))
  const f=await executionFixture()
  t.after(f.close)
  const {pool,actors:{owner},root,call}=f
  const graph=await f.graph(['Legacy'],[])
  const definition=root+'/workflows/definitions/'+graph.id
  const {rows:before}=await pool.query('SELECT version,checksum FROM schema_migrations ORDER BY version')
  assert.match(before.at(-1).version,/^024_/)
  assert.equal((await call(owner,definition)).status,200)

  // A late DDL name collision proves rollback of the preceding CREATEs in the same file.
  await pool.query('CREATE TABLE production_plan_revisions (fixture_collision integer)')
  await assert.rejects(()=>migratePostgres(pool))
  assert.deepEqual((await pool.query('SELECT version,checksum FROM schema_migrations ORDER BY version')).rows,before)
  assert.deepEqual((await pool.query("SELECT to_regclass('production_plans') plans,to_regclass('production_brief_revisions') briefs,to_regclass('production_plan_proposals') proposals")).rows[0],
    {plans:null,briefs:null,proposals:null})
  await pool.query('DROP TABLE production_plan_revisions')
  await migratePostgres(pool)
  await migratePostgres(pool)
  const {rows:after}=await pool.query('SELECT version,checksum FROM schema_migrations ORDER BY version')
  const names=['025_production_plans.sql','026_production_task_executions.sql','031_production_manual_task_completions.sql','032_production_batch_control.sql','033_production_task_selections.sql','034_workflow_canvas_outputs.sql','035_immutable_task_creator.sql','037_material_image_derivatives.sql','038_project_deletion.sql','039_director_reply_previews.sql','040_director_conversation_deletion.sql','041_agent_rerun_message.sql','042_director_long_reply_preview.sql','043_agent_message_artifacts.sql']
  const records=await Promise.all(names.map(async name=>{
    const source=await readFile(new URL('../server/src/persistence/migrations/'+name,import.meta.url))
    return {version:name,checksum:createHash('sha256').update(source).digest('hex')}
  }))
  assert.deepEqual(after,[...before,...records])
  const current=await call(owner,definition+'?revision=1')
  assert.equal(current.status,200)
  assert.equal(current.data.name,graph.name)
  const updated=await call(owner,definition,'PATCH',{name:'Legacy client after schema upgrade',expectedRevision:1})
  assert.equal(updated.status,200,JSON.stringify(updated.error))
  assert.equal(updated.data.revision,2)
  assert.equal((await call(owner,definition+'?revision=1')).data.name,graph.name)
  assert.equal((await call(owner,root+'/production-plans')).status,404)
})

test('D03-B upgrades a populated 025 database and preserves D03-A reads and writes', {timeout:60000}, async t=>{
  const baseline=process.env.FORGE_D03_B_BASELINE
  assert.ok(baseline,'Provide the isolated D03-A checkout for the execution-schema upgrade test.')
  const {executionFixture}=await import(pathToFileURL(join(baseline,'scripts/lib/p09-c02-03-fixture.mjs')))
  const f=await executionFixture()
  t.after(f.close)
  const {pool,actors:{owner},root,call}=f
  const expect=async(status,path,method='GET',body)=>{
    const result=await call(owner,path,method,body)
    assert.equal(result.status,status,JSON.stringify(result.error))
    return result.data
  }
  const plans=root+'/production-plans'
  const {id}=await expect(201,plans,'POST',{title:'Existing planning data'})
  const path=plans+'/'+id
  const draft={title:'Existing planning data',brief:{intentText:'Keep history',fields:{},materialIds:[]},
    tasks:[{id:'manual',kind:'manual',phase:'planning',title:'Existing task',instructions:'',required:true,dependsOn:[],workflowRef:null}]}
  await expect(200,path+'/draft','PATCH',{...draft,expectedDraftVersion:1})
  await expect(200,path+'/brief','POST',{expectedDraftVersion:2})
  await expect(201,path+'/revisions','POST',{expectedDraftVersion:3})
  const first=await expect(200,path+'/revisions/1')
  const before=(await pool.query('SELECT version,checksum FROM schema_migrations ORDER BY version')).rows
  assert.match(before.at(-1).version,/^025_/)
  await pool.query('CREATE TABLE production_manual_task_completions (fixture_collision integer)')
  await assert.rejects(()=>migratePostgres(pool))
  assert.deepEqual((await pool.query('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1')).rows,
    [{version:'026_production_task_executions.sql'}])
  assert.deepEqual(await expect(200,path+'/revisions/1'),first)
  await pool.query('DROP TABLE production_manual_task_completions')
  await migratePostgres(pool)
  await migratePostgres(pool)
  const after=(await pool.query('SELECT version,checksum FROM schema_migrations ORDER BY version')).rows
  assert.deepEqual(after.slice(0,before.length),before)
  assert.deepEqual(after.slice(before.length).map(item=>item.version),
    ['026_production_task_executions.sql','031_production_manual_task_completions.sql','032_production_batch_control.sql','033_production_task_selections.sql','034_workflow_canvas_outputs.sql','035_immutable_task_creator.sql','037_material_image_derivatives.sql','038_project_deletion.sql','039_director_reply_previews.sql','040_director_conversation_deletion.sql','041_agent_rerun_message.sql','042_director_long_reply_preview.sql','043_agent_message_artifacts.sql'])
  await expect(200,path+'/draft','PATCH',{...draft,title:'Old application updated after upgrade',expectedDraftVersion:4})
  assert.deepEqual(await expect(200,path+'/revisions/1'),first)
})
