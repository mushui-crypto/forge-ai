import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { createRouteResolver, invalidateRouteCache } from '../server/src/modules/admin/route-resolver.ts'
import { encryptProviderKey } from '../server/src/modules/admin/provider-crypto.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST

test('T3 route resolver: route table with env fallback and cache invalidation', { skip: !connectionString }, async t => {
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

  const env = {
    TOKENBOX_BASE_URL: 'https://tokenbox.you/v1',
    TOKENBOX_LLM_API_KEY: 'sk-env-llm-key',
    TOKENBOX_LLM_MODEL_ID: 'gpt-6.1-sol',
    TOKENBOX_IMAGE_API_KEY: 'sk-env-image-key',
    TOKENBOX_IMAGE_MODEL_ID: 'gpt-image-2.6',
  }

  await t.test('resolves from route table and decrypts the key', async () => {
    invalidateRouteCache()
    const ciphertext = encryptProviderKey('sk-route-test-key-9999')
    await pool.query(
      "INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview) VALUES ('test-prov', 'test-prov', 'https://gw.example.com', $1, 1, '9999')",
      [ciphertext],
    )
    await pool.query("INSERT INTO model_route(role, provider_id, model_id) VALUES ('llm', 'test-prov', 'gpt-6.1-sol')")

    const resolveRoute = createRouteResolver(pool)
    const route = await resolveRoute('llm', env)
    assert.ok(route)
    assert.equal(route.providerId, 'test-prov')
    assert.equal(route.source, 'route_table')
    assert.equal(route.modelId, 'gpt-6.1-sol')
    assert.equal(route.apiKey, 'sk-route-test-key-9999')
    assert.equal(route.baseUrl, 'https://gw.example.com')
  })

  await t.test('falls back to env when no active route remains', async () => {
    await pool.query('DELETE FROM model_route')
    invalidateRouteCache('llm')
    const resolveRoute = createRouteResolver(pool)
    const route = await resolveRoute('llm', env)
    assert.ok(route)
    assert.equal(route.source, 'env')
    assert.equal(route.providerId, 'env')
    assert.equal(route.modelId, 'gpt-6.1-sol')
    assert.equal(route.apiKey, 'sk-env-llm-key')
  })

  await t.test('returns null when neither route nor env is configured', async () => {
    invalidateRouteCache()
    const resolveRoute = createRouteResolver(pool)
    const route = await resolveRoute('image', {})
    assert.equal(route, null)
  })
})
