import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { authorizeProject, authorizeScopedResource, can } from '../server/src/modules/authorization/policy.ts'
import { SecurityAuditService } from '../server/src/modules/authorization/security-audit.ts'
import { IdentityError } from '../server/src/modules/identity/service.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* caller may inject an isolated test database */ }
const connectionString = process.env.DATABASE_URL_TEST

test('C3 permission policy follows the frozen C2 role contract', () => {
  const actions = ['project.read','project.settings.write','members.invite','members.manage','ownership.transfer','canvas.read','canvas.write','asset.read','asset.write','agent.execute','workflow.execute','review.create','review.decide','export.create','export.download']
  assert.deepEqual(Object.fromEntries(['owner','admin','editor','viewer'].map(role => [role, actions.filter(action => can(role, action))])), {
    owner: actions,
    admin: ['project.read','project.settings.write','members.invite','members.manage','canvas.read','asset.read'],
    editor: ['project.read','canvas.read','canvas.write','asset.read','asset.write','agent.execute','workflow.execute','review.create','export.create','export.download'],
    viewer: ['project.read','canvas.read','asset.read'],
  })
})

test('C3 project scope, nested resource scope, and append-only audit use PostgreSQL', { skip: !connectionString }, async t => {
  const pool = createPostgresPool(connectionString)
  t.after(() => pool.end())
  await migratePostgres(pool)
  await assert.rejects(() => authorizeProject(pool, randomUUID(), randomUUID(), 'asset.read'), error => error instanceof IdentityError && error.status === 404)
  assert.equal(await authorizeScopedResource(pool, randomUUID(), 'asset_versions', randomUUID(), randomUUID()), false)
  const audit = new SecurityAuditService(pool)
  await audit.record({ action: 'authorization.denied', resourceType: 'asset', resourceId: randomUUID(), result: 'denied', requestId: randomUUID() })
  const row = (await pool.query("SELECT action,result FROM security_audit_events WHERE action='authorization.denied' ORDER BY id DESC LIMIT 1")).rows[0]
  assert.deepEqual(row, { action: 'authorization.denied', result: 'denied' })
  await assert.rejects(() => pool.query('DELETE FROM security_audit_events WHERE action=$1', ['authorization.denied']), error => error.code === '55000')
  await assert.rejects(() => pool.query('TRUNCATE security_audit_events'), error => error.code === '55000')
})
