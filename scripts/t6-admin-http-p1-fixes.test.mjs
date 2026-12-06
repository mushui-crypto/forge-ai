import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createForgeServer } from '../server/src/index.ts'
import { createApiHandler } from '../server/src/api/router.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'
import { createRouteResolver, invalidateRouteCache } from '../server/src/modules/admin/route-resolver.ts'
import { encryptProviderKey } from '../server/src/modules/admin/provider-crypto.ts'
import { findActiveRoute, remediateLegacyProviderKeyPreviews } from '../server/src/modules/admin/provider-repository.ts'
import { TokenBoxAdapter } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { createD2TextRuntime } from '../server/src/modules/workflow-runtime/d2-text.ts'
import { WorkflowScheduler } from '../server/src/modules/workflow-runtime/scheduler.ts'
import { until } from './lib/p09-c02-03-fixture.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST
const origin = 'http://127.0.0.1:4173'
const password = 'Admin-P1-Test-Password-2026!'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

async function httpJson(baseUrl, path, { method = 'GET', actor, body, csrf = true, key = randomUUID() } = {}) {
  const headers = {
    origin,
    ...(actor?.cookie ? { cookie: actor.cookie } : {}),
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && actor?.csrfToken && csrf ? { 'x-csrf-token': actor.csrfToken } : {}),
    ...(['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? { 'idempotency-key': key } : {}),
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  const json = text ? JSON.parse(text) : null
  const setCookies = response.headers.getSetCookie().map(v => v.split(';')[0]).join('; ')
  return { status: response.status, json, cookie: setCookies }
}

test('P1-1 & P1-3: Admin HTTP 403 for anonymous & ordinary users, audit logs, short key masking', { skip: !connectionString, timeout: 60000 }, async t => {
  const prevMasterKey = process.env.FORGE_PROVIDER_MASTER_KEY
  const prevMasterVer = process.env.FORGE_PROVIDER_MASTER_KEY_VERSION
  const prevAdmins = process.env.FORGE_SITE_ADMIN_USER_IDS

  process.env.FORGE_PROVIDER_MASTER_KEY = randomBytes(32).toString('base64')
  process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = '1'

  const pool = createPostgresPool(connectionString, { max: 4 })
  await migratePostgres(pool)

  const server = createForgeServer({
    environment: 'test',
    corsOrigins: new Set([origin]),
    maxBodyBytes: 262144,
    apiOnly: true,
    sessionTtlSeconds: 3600,
    sessionIdleSeconds: 1800,
    registrationEnabled: true,
    loginFailureLimit: 5,
    loginFailureWindowSeconds: 60,
  }, pool)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  const createdUserIds = []
  t.after(async () => {
    process.env.FORGE_PROVIDER_MASTER_KEY = prevMasterKey
    process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = prevMasterVer
    process.env.FORGE_SITE_ADMIN_USER_IDS = prevAdmins
    invalidateRouteCache()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    await pool.query('DELETE FROM model_route')
    await pool.query('DELETE FROM provider')
    if (createdUserIds.length) {
      await pool.query('DELETE FROM identity_sessions WHERE user_id = ANY($1::text[])', [createdUserIds])
      await pool.query('DELETE FROM project_memberships WHERE user_id = ANY($1::text[])', [createdUserIds])
      await pool.query('DELETE FROM identity_users WHERE id = ANY($1::text[])', [createdUserIds])
    }
    await pool.end()
  })

  async function registerUser(name) {
    const email = `p1-${randomUUID()}@example.test`
    const res = await httpJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: { displayName: name, email, password },
    })
    assert.equal(res.status, 201)
    createdUserIds.push(res.json.data.user.id)
    return {
      id: res.json.data.user.id,
      cookie: res.cookie,
      csrfToken: res.json.data.csrfToken,
    }
  }

  const adminUser = await registerUser('Site Admin')
  const ordinaryUser = await registerUser('Ordinary User')
  process.env.FORGE_SITE_ADMIN_USER_IDS = adminUser.id

  // Create a provider as admin first so there is real data in the DB to protect against leaks.
  const seed = await httpJson(baseUrl, '/api/v1/admin/providers', {
    method: 'POST',
    actor: adminUser,
    body: { name: 'Seed Provider', baseUrl: 'https://seed.example.com', apiKey: 'sk-seed-secret-9999', enabled: true },
  })
  assert.equal(seed.status, 201)
  const seedId = seed.json.data.provider.id

  // P1-1: Anonymous and ordinary user requests to all /api/v1/admin/* endpoints must return 403, data: null, and write audit rows.
  const endpoints = [
    { method: 'GET', path: '/api/v1/admin/providers' },
    { method: 'POST', path: '/api/v1/admin/providers', body: { name: 'x', baseUrl: 'https://x.example.com', apiKey: 'sk-12345678' } },
    { method: 'PATCH', path: `/api/v1/admin/providers/${seedId}`, body: { name: 'hijack' } },
    { method: 'GET', path: '/api/v1/admin/model-routes' },
    { method: 'PUT', path: '/api/v1/admin/model-routes/llm', body: { providerId: seedId, modelId: 'gpt-6.1-sol' } },
  ]

  for (const identityKind of ['anonymous', 'ordinary']) {
    const actor = identityKind === 'anonymous' ? undefined : ordinaryUser
    for (const ep of endpoints) {
      const res = await httpJson(baseUrl, ep.path, { method: ep.method, actor, body: ep.body })
      assert.equal(res.status, 403, `${identityKind} ${ep.method} ${ep.path} must return 403, got ${res.status}: ${JSON.stringify(res.json)}`)
      assert.equal(res.json.data, null, `${identityKind} ${ep.method} ${ep.path} must not leak data`)
      assert.ok(!JSON.stringify(res.json).includes('Seed Provider'))
      assert.ok(!JSON.stringify(res.json).includes('sk-seed-secret'))
    }
  }

  const deniedAudits = await pool.query(
    `SELECT actor_id, resource_id, result FROM security_audit_events WHERE action = 'admin.access' AND result = 'denied'`,
  )
  assert.ok(deniedAudits.rows.some(r => r.actor_id === null && r.resource_id === '/api/v1/admin/providers'))
  assert.ok(deniedAudits.rows.some(r => r.actor_id === ordinaryUser.id && r.resource_id === '/api/v1/admin/providers'))

  // Regression: Admin CRUD, non-HTTPS 422, missing CSRF 403, in-use disable 409.
  const listRes = await httpJson(baseUrl, '/api/v1/admin/providers', { actor: adminUser })
  assert.equal(listRes.status, 200)
  assert.equal(listRes.json.data.providers.length, 1)

  const nonHttps = await httpJson(baseUrl, '/api/v1/admin/providers', {
    method: 'POST',
    actor: adminUser,
    body: { name: 'Bad', baseUrl: 'http://insecure.example.com', apiKey: 'sk-12345678' },
  })
  assert.equal(nonHttps.status, 422)

  const noCsrf = await httpJson(baseUrl, '/api/v1/admin/providers', {
    method: 'POST',
    actor: adminUser,
    csrf: false,
    body: { name: 'NoCsrf', baseUrl: 'https://ok.example.com', apiKey: 'sk-12345678' },
  })
  assert.equal(noCsrf.status, 403)

  const routeRes = await httpJson(baseUrl, '/api/v1/admin/model-routes/llm', {
    method: 'PUT',
    actor: adminUser,
    body: { providerId: seedId, modelId: 'gpt-6.1-sol' },
  })
  assert.equal(routeRes.status, 200)

  const disableInUse = await httpJson(baseUrl, `/api/v1/admin/providers/${seedId}`, {
    method: 'PATCH',
    actor: adminUser,
    body: { enabled: false },
  })
  assert.equal(disableInUse.status, 409)

  // P1-3: Short key masking across lengths 1, 2, 3, 4, 5, 8, and standard length.
  const keySamples = ['a', 'xy', 'abc', 'abcd', '12345', '12345678', 'sk-live-abcdef1234567890']
  for (const sample of keySamples) {
    const created = await httpJson(baseUrl, '/api/v1/admin/providers', {
      method: 'POST',
      actor: adminUser,
      body: { name: `KeyLen-${sample.length}`, baseUrl: 'https://keys.example.com', apiKey: sample, enabled: true },
    })
    assert.equal(created.status, 201)
    const dto = created.json.data.provider
    assert.notEqual(dto.keyPreview, sample, `create keyPreview must not equal secret of length ${sample.length}`)
    assert.ok(!JSON.stringify(created.json).includes(`"${sample}"`), `create response leaked secret of length ${sample.length}`)

    const updated = await httpJson(baseUrl, `/api/v1/admin/providers/${dto.id}`, {
      method: 'PATCH',
      actor: adminUser,
      body: { apiKey: sample },
    })
    assert.equal(updated.status, 200)
    assert.notEqual(updated.json.data.provider.keyPreview, sample)
    assert.ok(!JSON.stringify(updated.json).includes(`"${sample}"`), `update response leaked secret of length ${sample.length}`)
  }

  const allProviders = await httpJson(baseUrl, '/api/v1/admin/providers', { actor: adminUser })
  assert.equal(allProviders.status, 200)
  for (const sample of keySamples) {
    assert.ok(!JSON.stringify(allProviders.json).includes(`"${sample}"`), `list DTO leaked secret of length ${sample.length}`)
  }
  const auditRows = await pool.query('SELECT before, after FROM admin_audit_log')
  const auditText = JSON.stringify(auditRows.rows)
  for (const sample of keySamples) {
    assert.ok(!auditText.includes(`"${sample}"`), `audit log leaked secret of length ${sample.length}`)
  }
})

test('P1-2: Workflow text and image execution succeed after switching llm and image routes to new models', { skip: !connectionString, timeout: 60000 }, async t => {
  const prevMasterKey = process.env.FORGE_PROVIDER_MASTER_KEY
  const prevMasterVer = process.env.FORGE_PROVIDER_MASTER_KEY_VERSION
  const prevAdmins = process.env.FORGE_SITE_ADMIN_USER_IDS
  const prevWorkflowText = process.env.FORGE_WORKFLOW_TEXT_ENABLED
  const prevWorkflowImage = process.env.FORGE_WORKFLOW_IMAGE_ENABLED
  const prevStorage = process.env.FORGE_STORAGE_PROVIDER
  const prevTokenboxLimit = process.env.TOKENBOX_MAX_CONCURRENCY

  const prevRunBytes = process.env.FORGE_OUTPUT_RUN_MEDIA_BYTES
  const prevProjBytes = process.env.FORGE_OUTPUT_PROJECT_MEDIA_BYTES
  const prevStageBytes = process.env.FORGE_OUTPUT_PROJECT_STAGING_BYTES
  const prevLocalMedia = process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA
  const prevS3Endpoint = process.env.FORGE_S3_ENDPOINT
  const prevS3Bucket = process.env.FORGE_S3_BUCKET
  const prevS3Key = process.env.FORGE_S3_ACCESS_KEY_ID
  const prevS3Secret = process.env.FORGE_S3_SECRET_ACCESS_KEY

  process.env.FORGE_PROVIDER_MASTER_KEY = randomBytes(32).toString('base64')
  process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = '1'
  process.env.FORGE_WORKFLOW_TEXT_ENABLED = 'true'
  process.env.FORGE_WORKFLOW_IMAGE_ENABLED = 'true'
  process.env.TOKENBOX_MAX_CONCURRENCY = '8'
  process.env.FORGE_OUTPUT_RUN_MEDIA_BYTES = String(20 * 1024 * 1024)
  process.env.FORGE_OUTPUT_PROJECT_MEDIA_BYTES = String(200 * 1024 * 1024)
  process.env.FORGE_OUTPUT_PROJECT_STAGING_BYTES = String(200 * 1024 * 1024)
  process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA = 'true'
  process.env.FORGE_S3_ENDPOINT = 'http://127.0.0.1:9000'
  process.env.FORGE_S3_BUCKET = 'forge-test'
  process.env.FORGE_S3_ACCESS_KEY_ID = 'test-key'
  process.env.FORGE_S3_SECRET_ACCESS_KEY = 'test-secret'

  const pool = createPostgresPool(connectionString, { max: 4 })
  await migratePostgres(pool)

  const observedRequests = []
  const stubFetch = async (url, init) => {
    const target = String(url)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
    observedRequests.push({ url: target, model: body.model })
    if (target.endsWith('/v1/chat/completions')) {
      return new Response(JSON.stringify({
        id: 'chat-p12',
        model: body.model,
        choices: [{ message: { content: `ok-from-${body.model}` }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (target.endsWith('/v1/images/generations')) {
      return new Response(JSON.stringify({
        data: [{ b64_json: TINY_PNG.toString('base64') }],
        usage: { input_tokens: 2, output_tokens: 2, total_tokens: 4 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    throw new Error(`Unexpected fetch URL: ${target}`)
  }

  const env = {
    ...process.env,
    FORGE_AI_ENABLED: 'true',
    FORGE_AI_MAX_CONCURRENT: '8',
    TOKENBOX_BASE_URL: 'https://initial.example.test',
    TOKENBOX_API_KEY: 'sk-initial-12345678',
    TOKENBOX_MODEL: 'gpt-6.1-sol',
    TOKENBOX_IMAGE_MODEL: 'gpt-image-2.6',
  }
  const adapter = new TokenBoxAdapter(env, stubFetch, createRouteResolver(pool))
  const d2 = createD2TextRuntime(adapter, {
    projectId: null,
    model: 'gpt-6.1-sol',
    resolveModel: () => adapter.currentModel('llm'),
    dispatchLimit: 10,
    maxPromptBytes: 8192,
    maxOutputTokens: 256,
    timeoutMs: 10000,
  }, 'tokenbox', {
    model: 'gpt-image-2.6',
    resolveModel: () => adapter.currentModel('image'),
    dispatchLimit: 10,
    referenceImages: true,
    resolutionSelection: false,
    supportsResolutionSelection: () => false,
    timeoutMs: 10000,
    generate: input => adapter.image({ ...input, source: 'workflow.image', invocationId: input.taskId }),
  })

  // Minimal in-memory ObjectStorageProvider for workflow image execution.
  const objects = new Map()
  const storageProvider = {
    async ensureBucket() {},
    async createUploadUrl(key) { return `https://storage.example.test/${key}` },
    async createDownloadUrl(key) { return `https://storage.example.test/${key}` },
    async inspect(key) { const buf = objects.get(key); if (!buf) throw new Error('missing'); return { sizeBytes: buf.byteLength, sha256: '0'.repeat(64), header: buf.subarray(0, 16) } },
    async readObject(key) { const buf = objects.get(key); if (!buf) throw new Error('missing'); return buf },
    async putObject(key, bytes) { objects.set(key, Buffer.from(bytes)) },
    async promote(sourceKey, targetKey) { const buf = objects.get(sourceKey); if (!buf) throw new Error('missing'); objects.set(targetKey, Buffer.from(buf)) },
    async delete(key) { objects.delete(key) },
  }

  const config = {
    environment: 'test',
    corsOrigins: new Set([origin]),
    maxBodyBytes: 262144,
    apiOnly: true,
    sessionTtlSeconds: 3600,
    sessionIdleSeconds: 1800,
    registrationEnabled: true,
    loginFailureLimit: 5,
    loginFailureWindowSeconds: 60,
  }
  const api = createApiHandler(config, pool, undefined, {
    registry: d2.registry,
    projectId: null,
    model: 'gpt-6.1-sol',
    resolveModel: () => adapter.currentModel('llm'),
    imageModel: 'gpt-image-2.6',
    resolveImageModel: () => adapter.currentModel('image'),
    maxPromptBytes: 8192,
    dispatchLimits: { text: 10, image: 10 },
    simulation: false,
  }, adapter, true, storageProvider, false)

  const server = createServer((req, res) => { void api(req, res) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const scheduler = new WorkflowScheduler(pool, { executors: d2.executors, concurrency: 2, outputStorage: storageProvider })

  const createdUserIds = []
  let projectId = ''
  t.after(async () => {
    process.env.FORGE_PROVIDER_MASTER_KEY = prevMasterKey
    process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = prevMasterVer
    process.env.FORGE_SITE_ADMIN_USER_IDS = prevAdmins
    process.env.FORGE_WORKFLOW_TEXT_ENABLED = prevWorkflowText
    process.env.FORGE_WORKFLOW_IMAGE_ENABLED = prevWorkflowImage
    process.env.FORGE_STORAGE_PROVIDER = prevStorage
    process.env.TOKENBOX_MAX_CONCURRENCY = prevTokenboxLimit
    process.env.FORGE_OUTPUT_RUN_MEDIA_BYTES = prevRunBytes
    process.env.FORGE_OUTPUT_PROJECT_MEDIA_BYTES = prevProjBytes
    process.env.FORGE_OUTPUT_PROJECT_STAGING_BYTES = prevStageBytes
    process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA = prevLocalMedia
    process.env.FORGE_S3_ENDPOINT = prevS3Endpoint
    process.env.FORGE_S3_BUCKET = prevS3Bucket
    process.env.FORGE_S3_ACCESS_KEY_ID = prevS3Key
    process.env.FORGE_S3_SECRET_ACCESS_KEY = prevS3Secret
    invalidateRouteCache()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    await pool.end()
  })

  const reg = await httpJson(baseUrl, '/api/v1/auth/register', {
    method: 'POST',
    body: { displayName: 'P1-2 Admin', email: `p12-${randomUUID()}@example.test`, password },
  })
  assert.equal(reg.status, 201)
  const admin = { id: reg.json.data.user.id, cookie: reg.cookie, csrfToken: reg.json.data.csrfToken }
  createdUserIds.push(admin.id)
  process.env.FORGE_SITE_ADMIN_USER_IDS = admin.id

  const proj = await httpJson(baseUrl, '/api/v1/projects', {
    method: 'POST',
    actor: admin,
    body: { name: 'P1-2 Workflow Route Test' },
  })
  assert.equal(proj.status, 201)
  projectId = proj.json.data.project.id

  // Create Provider B and switch both llm and image routes away from startup env models.
  const provB = await httpJson(baseUrl, '/api/v1/admin/providers', {
    method: 'POST',
    actor: admin,
    body: { name: 'Provider B', baseUrl: 'https://provider-b.example.test', apiKey: 'sk-prov-b-12345678', enabled: true },
  })
  assert.equal(provB.status, 201)
  const providerBId = provB.json.data.provider.id

  const setLlm = await httpJson(baseUrl, '/api/v1/admin/model-routes/llm', {
    method: 'PUT',
    actor: admin,
    body: { providerId: providerBId, modelId: 'new-llm-model' },
  })
  assert.equal(setLlm.status, 200)

  const setImg = await httpJson(baseUrl, '/api/v1/admin/model-routes/image', {
    method: 'PUT',
    actor: admin,
    body: { providerId: providerBId, modelId: 'new-image-model' },
  })
  assert.equal(setImg.status, 200)

  // Normal Workflow entrypoint GET /workflows/text-runs reflects the new image route model.
  const caps = await httpJson(baseUrl, `/api/v1/projects/${projectId}/workflows/text-runs`, { actor: admin })
  assert.equal(caps.status, 200)
  const imageTpl = caps.json.data.templates.find(tpl => tpl.id === 'image.generate.v1')
  assert.equal(imageTpl?.model, 'new-image-model')

  // Illegal / unconfigured model must still be rejected.
  const badImageRun = await httpJson(baseUrl, `/api/v1/projects/${projectId}/workflows/text-runs`, {
    method: 'POST',
    actor: admin,
    body: { templateId: 'image.generate.v1', prompt: 'A crystal sword', model: 'illegal-model' },
  })
  assert.equal(badImageRun.status, 422)

  // Execute Workflow Text through normal entrypoint POST /workflows/text-runs.
  const textRun = await httpJson(baseUrl, `/api/v1/projects/${projectId}/workflows/text-runs`, {
    method: 'POST',
    actor: admin,
    body: { templateId: 'text.generate.v1', prompt: 'Describe a glowing lantern' },
  })
  assert.equal(textRun.status, 202, JSON.stringify(textRun.json))

  const settledText = await until(async () => {
    await scheduler.runOnce(projectId)
    const detail = await httpJson(baseUrl, `/api/v1/projects/${projectId}/workflows/executions/${textRun.json.data.executionId}`, { actor: admin })
    const st = detail.json.data?.execution?.status
    return st && !['pending', 'running'].includes(st) ? detail.json.data : false
  }, 'workflow text execution settlement')
  assert.equal(settledText.execution.status, 'succeeded', JSON.stringify(settledText))

  assert.ok(observedRequests.some(r => r.url === 'https://provider-b.example.test/v1/chat/completions' && r.model === 'new-llm-model'))

  // Execute Workflow Image through normal entrypoint POST /workflows/text-runs.
  const imgRun = await httpJson(baseUrl, `/api/v1/projects/${projectId}/workflows/text-runs`, {
    method: 'POST',
    actor: admin,
    body: { templateId: 'image.generate.v1', prompt: 'A glowing lantern', model: 'new-image-model' },
  })
  assert.equal(imgRun.status, 202, JSON.stringify(imgRun.json))

  const settledImg = await until(async () => {
    await scheduler.runOnce(projectId)
    const detail = await httpJson(baseUrl, `/api/v1/projects/${projectId}/workflows/executions/${imgRun.json.data.executionId}`, { actor: admin })
    const st = detail.json.data?.execution?.status
    return st && !['pending', 'running'].includes(st) ? detail.json.data : false
  }, 'workflow image execution settlement')
  assert.equal(settledImg.execution.status, 'succeeded', JSON.stringify(settledImg))

  assert.ok(observedRequests.some(r => r.url === 'https://provider-b.example.test/v1/images/generations' && r.model === 'new-image-model'))

  // Historical trace with an old model name must still be readable.
  const oldTaskId = `old-task-${randomUUID().slice(0, 8)}`
  const oldRunId = `old-run-${randomUUID().slice(0, 8)}`
  await pool.query(
    `INSERT INTO tasks(id, project_id, revision, created_at, updated_at, creation_context_snapshot, payload)
     VALUES($1, $2, 1, now(), now(), '{}'::jsonb, $3::jsonb)`,
    [oldTaskId, projectId, JSON.stringify({ id: oldTaskId, projectId, title: 'Legacy', status: 'succeeded', createdAt: new Date().toISOString() })],
  )
  await pool.query(
    `INSERT INTO task_runs(id, project_id, task_id, run_number, status, created_at, plan_snapshot, context_snapshot, payload)
     VALUES($1, $2, $3, 1, 'succeeded', now(), '{}'::jsonb, '{}'::jsonb, $4::jsonb)`,
    [oldRunId, projectId, oldTaskId, JSON.stringify({ id: oldRunId, taskId: oldTaskId, projectId, status: 'succeeded', startedAt: new Date().toISOString() })],
  )
  await pool.query(`INSERT INTO agent_invocations(id, project_id, task_id, task_run_id, kind, model, status, started_at, payload) VALUES($1, $2, $3, $4, 'model', 'legacy-model-v0', 'succeeded', now(), $5::jsonb)`, [
    randomUUID(), projectId, oldTaskId, oldRunId, JSON.stringify({ kind: 'model', name: 'director.plan', status: 'succeeded', model: 'legacy-model-v0' }),
  ])
  const traceRes = await httpJson(baseUrl, `/api/v1/projects/${projectId}/agent-traces/runs/${oldRunId}`, { actor: admin })
  assert.equal(traceRes.status, 200)
  assert.ok(traceRes.json.data.execution.models.includes('legacy-model-v0'))
})

test('Upgrade compatibility: legacy persisted short-key previews are masked on read and degrade safely when undecryptable', { skip: !connectionString, timeout: 60000 }, async t => {
  const prevMasterKey = process.env.FORGE_PROVIDER_MASTER_KEY
  const prevMasterVer = process.env.FORGE_PROVIDER_MASTER_KEY_VERSION
  const prevAdmins = process.env.FORGE_SITE_ADMIN_USER_IDS

  process.env.FORGE_PROVIDER_MASTER_KEY = randomBytes(32).toString('base64')
  process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = '1'

  const pool = createPostgresPool(connectionString, { max: 4 })
  await migratePostgres(pool)

  const server = createForgeServer({
    environment: 'test',
    corsOrigins: new Set([origin]),
    maxBodyBytes: 262144,
    apiOnly: true,
    sessionTtlSeconds: 3600,
    sessionIdleSeconds: 1800,
    registrationEnabled: true,
    loginFailureLimit: 5,
    loginFailureWindowSeconds: 60,
  }, pool)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`

  const createdUserIds = []
  t.after(async () => {
    invalidateRouteCache()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    await pool.query('DELETE FROM model_route')
    await pool.query('DELETE FROM provider')
    if (createdUserIds.length) {
      await pool.query('DELETE FROM identity_sessions WHERE user_id = ANY($1::text[])', [createdUserIds])
      await pool.query('DELETE FROM project_memberships WHERE user_id = ANY($1::text[])', [createdUserIds])
      await pool.query('DELETE FROM identity_users WHERE id = ANY($1::text[])', [createdUserIds])
    }
    await pool.end()
    if (prevMasterKey === undefined) delete process.env.FORGE_PROVIDER_MASTER_KEY
    else process.env.FORGE_PROVIDER_MASTER_KEY = prevMasterKey
    if (prevMasterVer === undefined) delete process.env.FORGE_PROVIDER_MASTER_KEY_VERSION
    else process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = prevMasterVer
    if (prevAdmins === undefined) delete process.env.FORGE_SITE_ADMIN_USER_IDS
    else process.env.FORGE_SITE_ADMIN_USER_IDS = prevAdmins
  })

  const adminEmail = `legacy-admin-${randomUUID()}@example.com`
  const reg = await httpJson(baseUrl, '/api/v1/auth/register', { method: 'POST', body: { displayName: 'Legacy Admin', email: adminEmail, password } })
  assert.equal(reg.status, 201)
  createdUserIds.push(reg.json.data.user.id)
  process.env.FORGE_SITE_ADMIN_USER_IDS = reg.json.data.user.id
  const login = await httpJson(baseUrl, '/api/v1/auth/login', { method: 'POST', body: { email: adminEmail, password } })
  assert.equal(login.status, 200)
  const admin = { cookie: login.cookie, csrfToken: login.json.data.csrfToken }

  const legacyCases = [
    { id: `legacy-1-${randomUUID().slice(0, 8)}`, secret: 'a', storedPreview: 'a' },
    { id: `legacy-2-${randomUUID().slice(0, 8)}`, secret: 'xy', storedPreview: 'xy' },
    { id: `legacy-3-${randomUUID().slice(0, 8)}`, secret: 'abc', storedPreview: 'abc' },
    { id: `legacy-4-${randomUUID().slice(0, 8)}`, secret: 'abcd', storedPreview: 'abcd' },
    { id: `legacy-5-${randomUUID().slice(0, 8)}`, secret: '12345', storedPreview: '2345' },
    { id: `legacy-7-${randomUUID().slice(0, 8)}`, secret: '1234567', storedPreview: '4567' },
    { id: `legacy-stars-${randomUUID().slice(0, 8)}`, secret: '****', storedPreview: '****' },
  ]
  const legacyLong = { id: `legacy-20-${randomUUID().slice(0, 8)}`, secret: 'sk-legacy-1234567890', storedPreview: '7890' }

  for (const item of [...legacyCases, legacyLong]) {
    await pool.query(
      `INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview, enabled)
       VALUES($1, $2, 'https://legacy.example.com', $3, 1, $4, true)`,
      [item.id, `Name-${item.id}`, encryptProviderKey(item.secret), item.storedPreview],
    )
  }

  // Corrupted / undecryptable rows must not cause 500 or leak storedPreview.
  const corruptAbcdId = `corrupt-abcd-${randomUUID().slice(0, 8)}`
  const corruptStarsId = `corrupt-stars-${randomUUID().slice(0, 8)}`
  await pool.query(
    `INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview, enabled)
     VALUES($1, 'CorruptAbcd', 'https://legacy.example.com', 'v1.bad.cipher.data', 1, 'abcd', true),
           ($2, 'CorruptStars', 'https://legacy.example.com', 'v99.bad.cipher.data', 99, '****', true)`,
    [corruptAbcdId, corruptStarsId],
  )

  // Read directly via GET /api/v1/admin/providers without calling PATCH.
  const listRes = await httpJson(baseUrl, '/api/v1/admin/providers', { actor: admin })
  assert.equal(listRes.status, 200)
  const byId = new Map(listRes.json.data.providers.map(p => [p.id, p]))

  for (const item of legacyCases) {
    const dto = byId.get(item.id)
    assert.ok(dto, `missing ${item.id}`)
    assert.notEqual(dto.keyPreview, item.secret, `list DTO leaked legacy secret for ${item.id}`)
    assert.ok(!dto.keyPreview.includes(item.secret), `list DTO contains legacy secret for ${item.id}`)
  }
  assert.equal(byId.get(legacyLong.id).keyPreview, '7890')
  assert.equal(byId.get(corruptAbcdId).keyPreview, '****')
  assert.equal(byId.get(corruptStarsId).keyPreview, '••••')

  // Verify repository mapProvider also masks legacy preview when bound to an active route.
  const fourCharRow = legacyCases.find(c => c.secret === 'abcd')
  await pool.query(
    `INSERT INTO model_route(role, provider_id, model_id, active) VALUES('llm', $1, 'legacy-model', true)
     ON CONFLICT (role) DO UPDATE SET provider_id=EXCLUDED.provider_id, model_id=EXCLUDED.model_id, active=true`,
    [fourCharRow.id],
  )
  const activeRoute = await findActiveRoute(pool, 'llm')
  assert.ok(activeRoute)
  assert.equal(activeRoute.provider.keyPreview, '****')

  // Verify PATCH without apiKey on a legacy short-key row neither leaks in response nor in audit log.
  const patchRes = await httpJson(baseUrl, `/api/v1/admin/providers/${fourCharRow.id}`, {
    method: 'PATCH',
    actor: admin,
    body: { name: 'Renamed Legacy' },
  })
  assert.equal(patchRes.status, 200)
  assert.equal(patchRes.json.data.provider.keyPreview, '****')
  const patchAudit = await pool.query(
    `SELECT before, after FROM admin_audit_log WHERE target_type='provider' AND target_id=$1 ORDER BY id DESC LIMIT 1`,
    [fourCharRow.id],
  )
  assert.equal(patchAudit.rows[0].before.keyPreview, '****')
  assert.equal(patchAudit.rows[0].after.keyPreview, '****')

  // When master key is missing, list endpoint still returns 200 and safely degrades all rows.
  delete process.env.FORGE_PROVIDER_MASTER_KEY
  const noKeyList = await httpJson(baseUrl, '/api/v1/admin/providers', { actor: admin })
  assert.equal(noKeyList.status, 200)
  const noKeyById = new Map(noKeyList.json.data.providers.map(p => [p.id, p]))
  for (const item of legacyCases) {
    const dto = noKeyById.get(item.id)
    assert.notEqual(dto.keyPreview, item.secret)
    assert.ok(!dto.keyPreview.includes(item.secret))
  }
  assert.equal(noKeyById.get(corruptStarsId).keyPreview, '••••')
})

test('P1-3 upgrade remediation: legacy provider.key_preview and admin_audit_log are idempotently scrubbed without PATCH', { skip: !connectionString, timeout: 60000 }, async t => {
  const prevMasterKey = process.env.FORGE_PROVIDER_MASTER_KEY
  const prevMasterVer = process.env.FORGE_PROVIDER_MASTER_KEY_VERSION
  process.env.FORGE_PROVIDER_MASTER_KEY = randomBytes(32).toString('base64')
  process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = '1'

  const pool = createPostgresPool(connectionString, { max: 4 })
  await migratePostgres(pool)

  const insertedIds = []
  t.after(async () => {
    if (insertedIds.length) {
      await pool.query('DELETE FROM provider WHERE id = ANY($1::text[])', [insertedIds])
    }
    await pool.end()
    if (prevMasterKey === undefined) delete process.env.FORGE_PROVIDER_MASTER_KEY
    else process.env.FORGE_PROVIDER_MASTER_KEY = prevMasterKey
    if (prevMasterVer === undefined) delete process.env.FORGE_PROVIDER_MASTER_KEY_VERSION
    else process.env.FORGE_PROVIDER_MASTER_KEY_VERSION = prevMasterVer
  })

  const tag = randomUUID().slice(0, 8)
  const legacyShortCases = [
    { id: `upg-1-${tag}`, secret: 'a', oldPreview: 'a' },
    { id: `upg-2-${tag}`, secret: 'xy', oldPreview: 'xy' },
    { id: `upg-3-${tag}`, secret: 'abc', oldPreview: 'abc' },
    { id: `upg-4-${tag}`, secret: 'abcd', oldPreview: 'abcd' },
    { id: `upg-5-${tag}`, secret: '12345', oldPreview: '2345' },
    { id: `upg-7-${tag}`, secret: '1234567', oldPreview: '4567' },
    { id: `upg-stars-${tag}`, secret: '****', oldPreview: '****' },
  ]
  const legacyLong = { id: `upg-20-${tag}`, secret: 'sk-legacy-0000007890', oldPreview: '7890' }

  for (const item of [...legacyShortCases, legacyLong]) {
    insertedIds.push(item.id)
    await pool.query(
      `INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview, enabled)
       VALUES($1, $2, 'https://legacy-upgrade.example.com', $3, 1, $4, true)`,
      [item.id, `Legacy-${item.id}`, encryptProviderKey(item.secret), item.oldPreview],
    )
    await pool.query(
      `INSERT INTO admin_audit_log(actor_id, action, target_type, target_id, before, after, result, request_id)
       VALUES
         ('legacy-admin', 'provider.create', 'provider', $1, NULL, $2::jsonb, 'success', $4),
         ('legacy-admin', 'provider.update', 'provider', $1, $2::jsonb, $3::jsonb, 'success', $5)`,
      [
        item.id,
        JSON.stringify({ name: `Legacy-${item.id}`, baseUrl: 'https://legacy-upgrade.example.com', keyPreview: item.oldPreview, keyVersion: 1, enabled: true }),
        JSON.stringify({ name: `Legacy-${item.id}-v2`, baseUrl: 'https://legacy-upgrade.example.com', keyPreview: item.oldPreview, keyVersion: 1, enabled: true }),
        `req-create-${item.id}`,
        `req-update-${item.id}`,
      ],
    )
  }

  // Pre-upgrade boolean assertions: confirm legacy plaintext short previews exist in DB before upgrade.
  const preProviders = await pool.query('SELECT id, key_preview FROM provider WHERE id = ANY($1::text[])', [insertedIds])
  const preAudits = await pool.query(
    `SELECT target_id, before->>'keyPreview' AS before_preview, after->>'keyPreview' AS after_preview
     FROM admin_audit_log WHERE target_type = 'provider' AND target_id = ANY($1::text[])`,
    [insertedIds],
  )
  const shortSecrets = legacyShortCases.map(c => c.secret)
  const hasPreProviderPlaintext = preProviders.rows.some(r => shortSecrets.includes(String(r.key_preview)))
  const hasPreAuditPlaintext = preAudits.rows.some(
    r => shortSecrets.includes(String(r.before_preview ?? '')) || shortSecrets.includes(String(r.after_preview ?? '')),
  )
  assert.equal(hasPreProviderPlaintext, true, 'expected legacy plaintext short key_preview in provider before upgrade')
  assert.equal(hasPreAuditPlaintext, true, 'expected legacy plaintext short keyPreview in admin_audit_log before upgrade')

  const auditCountBefore = Number((await pool.query('SELECT count(*)::int AS n FROM admin_audit_log')).rows[0].n)

  // Upgrade pass 1: migratePostgres + startup remediation (no PATCH called).
  await migratePostgres(pool)
  const pass1AfterMigrate = await remediateLegacyProviderKeyPreviews(pool)
  assert.equal(pass1AfterMigrate.providersUpdated, 0)
  assert.equal(pass1AfterMigrate.auditLogsUpdated, 0)

  // Upgrade pass 2: repeat migratePostgres + remediation to verify strict idempotency.
  await migratePostgres(pool)
  const pass2Result = await remediateLegacyProviderKeyPreviews(pool)
  assert.equal(pass2Result.skipped, false)
  assert.equal(pass2Result.providersUpdated, 0)
  assert.equal(pass2Result.auditLogsUpdated, 0)

  const auditCountAfter = Number((await pool.query('SELECT count(*)::int AS n FROM admin_audit_log')).rows[0].n)
  assert.equal(auditCountAfter, auditCountBefore, 'remediation must not insert additional audit rows')

  // Post-upgrade boolean assertions directly against DB.
  const postProviders = await pool.query('SELECT id, key_preview FROM provider WHERE id = ANY($1::text[])', [insertedIds])
  const postAudits = await pool.query(
    `SELECT target_id, before->>'keyPreview' AS before_preview, after->>'keyPreview' AS after_preview
     FROM admin_audit_log WHERE target_type = 'provider' AND target_id = ANY($1::text[])`,
    [insertedIds],
  )

  const nonMaskShortSecrets = legacyShortCases.filter(c => c.secret !== '****').map(c => c.secret)
  const starsCase = legacyShortCases.find(c => c.secret === '****')

  const hasPostProviderLeak = postProviders.rows.some(r => {
    const preview = String(r.key_preview)
    if (r.id === starsCase.id && preview === '****') return true
    return nonMaskShortSecrets.some(s => preview === s || preview.includes(s))
  })
  const hasPostAuditLeak = postAudits.rows.some(r => {
    const bp = r.before_preview === null ? '' : String(r.before_preview)
    const ap = r.after_preview === null ? '' : String(r.after_preview)
    if (r.target_id === starsCase.id && (bp === '****' || ap === '****')) return true
    return nonMaskShortSecrets.some(s => bp === s || bp.includes(s) || ap === s || ap.includes(s))
  })
  assert.equal(hasPostProviderLeak, false, 'provider.key_preview must not contain any legacy short secret after upgrade')
  assert.equal(hasPostAuditLeak, false, 'admin_audit_log must not contain any legacy short secret after upgrade')
  assert.equal(postProviders.rows.find(r => r.id === starsCase.id)?.key_preview, '••••')

  // Normal 20-char key preview must remain intact ('7890') in both provider and audit log.
  const longProviderRow = postProviders.rows.find(r => r.id === legacyLong.id)
  assert.ok(longProviderRow)
  assert.equal(longProviderRow.key_preview, '7890')
  const longAuditRows = postAudits.rows.filter(r => r.target_id === legacyLong.id)
  assert.equal(longAuditRows.length, 2)
  assert.equal(longAuditRows.every(r => r.after_preview === '7890' && (r.before_preview === null || r.before_preview === '7890')), true)
})
