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
  const name='025_production_plans.sql'
  const source=await readFile(new URL('../server/src/persistence/migrations/'+name,import.meta.url))
  assert.deepEqual(after,[...before,{version:name,checksum:createHash('sha256').update(source).digest('hex')}])
  const current=await call(owner,definition+'?revision=1')
  assert.equal(current.status,200)
  assert.equal(current.data.name,graph.name)
  const updated=await call(owner,definition,'PATCH',{name:'Legacy client after schema upgrade',expectedRevision:1})
  assert.equal(updated.status,200,JSON.stringify(updated.error))
  assert.equal(updated.data.revision,2)
  assert.equal((await call(owner,definition+'?revision=1')).data.name,graph.name)
  assert.equal((await call(owner,root+'/production-plans')).status,404)
})
