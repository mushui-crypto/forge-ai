import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { listProviders, createProvider, updateProvider, listRoutes, setRoute, AdminApiError } from '../server/src/modules/admin/admin-service.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST

test('T6 admin service: provider CRUD, route management, in-use guard, redacted audit', { skip: !connectionString }, async t => {
  process.env.FORGE_PROVIDER_MASTER_KEY = randomBytes(32).toString('base64')
  process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = '1'
  const pool = createPostgresPool(connectionString, { max: 2 })
  await migratePostgres(pool)
  const clean = async () => {
    await pool.query('DELETE FROM model_route')
    await pool.query('DELETE FROM provider')
  }
  await clean()
  t.after(async () => { await clean(); await pool.end() })

  const actor = { actorId: 'admin-test-user' }
  const requestId = 'req-' + randomBytes(6).toString('hex')

  await t.test('creates a provider without exposing the key', async () => {
    const provider = await createProvider(pool, actor, { name: 'Test Provider', baseUrl: 'https://gw.example.com', apiKey: 'sk-secret-1234', enabled: true }, requestId)
    assert.equal(provider.name, 'Test Provider')
    assert.equal(provider.keyPreview, '1234')
    assert.equal(provider.keyVersion, 1)
    assert.equal(provider.enabled, true)
    assert.deepEqual(provider.inUseByRoles, [])
    assert.ok(!('apiKey' in provider))
  })

  await t.test('rejects a non-https baseUrl', async () => {
    await assert.rejects(
      () => createProvider(pool, actor, { name: 'x', baseUrl: 'http://insecure.example.com', apiKey: 'sk-x' }, requestId),
      error => error instanceof AdminApiError && error.code === 'BASE_URL_NOT_HTTPS' && error.status === 422,
    )
  })

  const providerId = (await listProviders(pool))[0].id

  await t.test('sets a route and reflects it in effective', async () => {
    const route = await setRoute(pool, actor, 'llm', { providerId, modelId: 'gpt-6.1-sol' }, requestId)
    assert.equal(route.providerId, providerId)
    assert.equal(route.modelId, 'gpt-6.1-sol')
    const { routes, effective } = await listRoutes(pool)
    assert.equal(routes.length, 1)
    assert.equal(effective.llm.source, 'route_table')
    assert.equal(effective.llm.providerId, providerId)
    assert.equal(effective.llm.modelId, 'gpt-6.1-sol')
    assert.equal(effective.image.providerId, null)
    assert.equal(effective.image.source, 'env_fallback')
  })

  await t.test('rejects disabling a provider still referenced by a route', async () => {
    await assert.rejects(
      () => updateProvider(pool, actor, providerId, { enabled: false }, requestId),
      error => error instanceof AdminApiError && error.code === 'PROVIDER_IN_USE' && error.status === 409,
    )
  })

  await t.test('updates provider name and lists it in-use', async () => {
    const updated = await updateProvider(pool, actor, providerId, { name: 'Renamed Provider' }, requestId)
    assert.equal(updated.name, 'Renamed Provider')
    assert.deepEqual(updated.inUseByRoles, ['llm'])
    assert.equal((await listProviders(pool)).find(p => p.id === providerId).name, 'Renamed Provider')
  })

  await t.test('writes redacted audit rows for every mutation', async () => {
    const { rows } = await pool.query('SELECT action, target_type, result, before, after FROM admin_audit_log WHERE request_id=$1 ORDER BY id', [requestId])
    assert.equal(rows.length, 4, 'create + route.set + failed disable + update')
    const actions = rows.map(row => `${row.action}:${row.result}`).sort()
    assert.deepEqual(actions, ['provider.create:success', 'provider.update:failure', 'provider.update:success', 'route.set:success'])
    for (const row of rows) {
      const text = JSON.stringify({ before: row.before, after: row.after })
      assert.ok(!text.includes('sk-secret'), 'audit must never contain the API key')
    }
  })
})
