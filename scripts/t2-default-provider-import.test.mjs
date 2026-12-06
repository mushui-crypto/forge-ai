import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { importDefaultProvidersFromEnv, findActiveRoute, listActiveRoutes } from '../server/src/modules/admin/provider-repository.ts'
import { decryptProviderKey } from '../server/src/modules/admin/provider-crypto.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST

const MASTER_KEY = randomBytes(32).toString('base64')

function tokenboxEnv(overrides = {}) {
  return {
    TOKENBOX_BASE_URL: 'https://tokenbox.you/v1',
    TOKENBOX_LLM_API_KEY: 'sk-llm-unit-test-key-1234',
    TOKENBOX_LLM_MODEL_ID: 'gpt-6.1-sol',
    TOKENBOX_IMAGE_API_KEY: 'sk-image-unit-test-key-5678',
    TOKENBOX_IMAGE_MODEL_ID: 'gpt-image-2.6',
    ...overrides,
  }
}

test('T2 default provider import', { skip: !connectionString }, async t => {
  process.env.FORGE_PROVIDER_MASTER_KEY = MASTER_KEY
  process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = '1'
  const pool = createPostgresPool(connectionString, { max: 2 })
  await migratePostgres(pool)

  const clean = async () => {
    await pool.query('DELETE FROM model_route')
    await pool.query('DELETE FROM provider')
  }
  await clean()
  t.after(async () => {
    await clean()
    await pool.end()
  })

  await t.test('same llm/image key imports a single default provider with two routes', async () => {
    await clean()
    const env = tokenboxEnv({ TOKENBOX_IMAGE_API_KEY: tokenboxEnv().TOKENBOX_LLM_API_KEY })
    const result = await importDefaultProvidersFromEnv(pool, env)
    assert.equal(result.imported, true)
    assert.deepEqual(result.providerIds, ['default'])

    const providers = await pool.query('SELECT * FROM provider')
    assert.equal(providers.rowCount, 1)
    const row = providers.rows[0]
    assert.equal(row.base_url, 'https://tokenbox.you')
    assert.equal(row.key_preview, '1234')
    assert.equal(row.enabled, true)
    assert.ok(!row.api_key_encrypted.includes(env.TOKENBOX_LLM_API_KEY), 'ciphertext must not contain plaintext key')
    assert.equal(decryptProviderKey(row.api_key_encrypted), env.TOKENBOX_LLM_API_KEY)

    const routes = await listActiveRoutes(pool)
    assert.deepEqual(routes.map(r => r.role).sort(), ['image', 'llm'])
    const llm = await findActiveRoute(pool, 'llm')
    assert.equal(llm.route.modelId, 'gpt-6.1-sol')
    assert.equal(llm.provider.id, 'default')
    const image = await findActiveRoute(pool, 'image')
    assert.equal(image.route.modelId, 'gpt-image-2.6')
  })

  await t.test('different llm/image keys import default-llm and default-image', async () => {
    await clean()
    const result = await importDefaultProvidersFromEnv(pool, tokenboxEnv())
    assert.equal(result.imported, true)
    assert.deepEqual(result.providerIds.sort(), ['default-image', 'default-llm'])

    const llm = await findActiveRoute(pool, 'llm')
    const image = await findActiveRoute(pool, 'image')
    assert.equal(llm.provider.id, 'default-llm')
    assert.equal(image.provider.id, 'default-image')
    assert.equal(decryptProviderKey(llm.provider.apiKeyEncrypted), tokenboxEnv().TOKENBOX_LLM_API_KEY)
    assert.equal(decryptProviderKey(image.provider.apiKeyEncrypted), tokenboxEnv().TOKENBOX_IMAGE_API_KEY)
    assert.equal(llm.provider.keyPreview, '1234')
    assert.equal(image.provider.keyPreview, '5678')
  })

  await t.test('import is idempotent: repeated runs do not create duplicate rows', async () => {
    await clean()
    await importDefaultProvidersFromEnv(pool, tokenboxEnv())
    const second = await importDefaultProvidersFromEnv(pool, tokenboxEnv())
    assert.equal(second.imported, false)
    assert.equal(second.reason, 'provider_table_not_empty')
    const providers = await pool.query('SELECT count(*)::int AS n FROM provider')
    const routes = await pool.query('SELECT count(*)::int AS n FROM model_route')
    assert.equal(providers.rows[0].n, 2)
    assert.equal(routes.rows[0].n, 2)
  })

  await t.test('missing master key skips import without side effects', async () => {
    await clean()
    const saved = process.env.FORGE_PROVIDER_MASTER_KEY
    delete process.env.FORGE_PROVIDER_MASTER_KEY
    try {
      const result = await importDefaultProvidersFromEnv(pool, tokenboxEnv())
      assert.equal(result.imported, false)
      assert.equal(result.reason, 'MASTER_KEY_MISSING')
      const providers = await pool.query('SELECT count(*)::int AS n FROM provider')
      assert.equal(providers.rows[0].n, 0)
    } finally {
      process.env.FORGE_PROVIDER_MASTER_KEY = saved
    }
  })

  await t.test('unconfigured TokenBox env skips import', async () => {
    await clean()
    const result = await importDefaultProvidersFromEnv(pool, { TOKENBOX_BASE_URL: 'https://tokenbox.you' })
    assert.equal(result.imported, false)
    assert.equal(result.reason, 'tokenbox_not_configured')
  })

  await t.test('non-empty provider table is never overwritten', async () => {
    await clean()
    await pool.query(
      "INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview) VALUES ('custom', 'custom', 'https://example.com', 'v1.x.y.z', 1, '0000')",
    )
    const result = await importDefaultProvidersFromEnv(pool, tokenboxEnv())
    assert.equal(result.imported, false)
    assert.equal(result.reason, 'provider_table_not_empty')
    const providers = await pool.query('SELECT id FROM provider')
    assert.deepEqual(providers.rows.map(r => r.id), ['custom'])
  })
})
