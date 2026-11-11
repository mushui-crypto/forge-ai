import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

if (process.env.P085_D_LIVE_ACCEPTANCE !== '1') throw new Error('Set P085_D_LIVE_ACCEPTANCE=1 to authorize this live acceptance script.')
process.loadEnvFile('.env.postgres')
process.loadEnvFile('.env.p085d-test')

const testDatabaseUrl = process.env.DATABASE_URL_TEST
const databaseUrl = new URL(testDatabaseUrl || '')
const databaseName = databaseUrl.pathname.slice(1)
if (!databaseName.toLowerCase().includes('test')) throw new Error('Refusing a database that is not explicitly named as a test database.')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname)) throw new Error('Refusing a non-local database host for live acceptance.')
if (!process.env.D_TEST_TOKENBOX_BASE_URL || !process.env.D_TEST_TOKENBOX_LLM_API_KEY || !process.env.D_TEST_TOKENBOX_API_KEY) throw new Error('Separate P08.5-D LLM and image test credentials are required.')
if (process.env.D_TEST_TOKENBOX_LLM_API_KEY === process.env.D_TEST_TOKENBOX_API_KEY) throw new Error('LLM and image test credentials must be independent.')

process.env.TOKENBOX_BASE_URL = process.env.D_TEST_TOKENBOX_BASE_URL
process.env.TOKENBOX_LLM_API_KEY = process.env.D_TEST_TOKENBOX_LLM_API_KEY
process.env.TOKENBOX_IMAGE_API_KEY = process.env.D_TEST_TOKENBOX_API_KEY
process.env.TOKENBOX_LLM_MODEL_ID = 'gpt-5.6-terra'
process.env.TOKENBOX_IMAGE_MODEL_ID = 'gpt-image-2.6'
delete process.env.TOKENBOX_MAX_INPUT_BYTES
delete process.env.TOKENBOX_MAX_OUTPUT_TOKENS
process.env.NODE_ENV = 'test'
process.env.FORGE_AGENT_RUNTIME_ENABLED = 'false'
process.env.FORGE_S3_ENDPOINT = 'http://127.0.0.1:9000'
process.env.FORGE_S3_REGION = 'us-east-1'
process.env.FORGE_S3_BUCKET = 'forge-p085d-generated-assets'
process.env.FORGE_S3_ACCESS_KEY_ID = 'forge-local-s3'
process.env.FORGE_S3_SECRET_ACCESS_KEY = 'forge-local-only-secret'
process.env.FORGE_S3_FORCE_PATH_STYLE = 'true'
process.env.FORGE_STORAGE_MAX_FILE_BYTES = '52428800'

const providerDiagnostics = []
const structuredResults = []
const realFetch = globalThis.fetch.bind(globalThis)
globalThis.fetch = async (input, init) => {
  const response = await realFetch(input, init)
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/v1/chat/completions')) {
    const raw = await response.clone().text()
    const content = []
    const deltaKeys = new Set()
    let events = 0
    let usage = null
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue
      const value = line.slice(5).trim()
      if (!value || value === '[DONE]') continue
      try {
        const event = JSON.parse(value)
        events++
        const delta = event.choices?.[0]?.delta
        if (delta && typeof delta === 'object') {
          for (const key of Object.keys(delta)) deltaKeys.add(key)
          if (typeof delta.content === 'string') content.push(delta.content)
        }
        if (event.usage && typeof event.usage === 'object') usage = event.usage
      } catch { /* Do not expose provider stream payloads. */ }
    }
    const text = content.join('').trim()
    let jsonParse = 'not_attempted'
    let resultShape = null
    try {
      const result = JSON.parse(text)
      jsonParse = 'valid_json'
      structuredResults.push(result)
      resultShape = { keys: Object.keys(result), goalType: typeof result.goal, stepCount: Array.isArray(result.steps) ? result.steps.length : null, steps: Array.isArray(result.steps) ? result.steps.map(step => { let inputShape = null; if (typeof step.input === 'string') { try { const input = JSON.parse(step.input); inputShape = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? `string(${value.length})` : Array.isArray(value) ? `array(${value.length})` : value === null ? 'null' : typeof value])) } catch {} } return { keys: Object.keys(step), tool: step.tool, inputType: typeof step.input, inputShape, dependsOn: step.dependsOn, fieldLengths: { title: step.title?.length, expectedOutput: step.expectedOutput?.length, completionCriteria: step.completionCriteria?.length } } }) : null }
    } catch (error) { jsonParse = error instanceof Error ? error.message : 'invalid_json' }
    providerDiagnostics.push({ status: response.status, requestId: response.headers.get('x-request-id') || response.headers.get('request-id'), events, deltaKeys: [...deltaKeys], contentCharacters: text.length, startsWithObject: text.startsWith('{'), jsonParse, resultShape, usage })
  }
  return response
}

const { createPostgresPool, migratePostgres } = await import('../server/src/persistence/postgres.ts')
const { createForgeServer } = await import('../server/src/index.ts')
const { IdentityService } = await import('../server/src/modules/identity/service.ts')
const { ServerAgentRunner } = await import('../server/src/modules/agent-runtime/runner.ts')
const { createStorageProviderFromEnvironment } = await import('../server/src/modules/storage/provider.ts')
const pool = createPostgresPool(testDatabaseUrl, { max: 10 })
const config = { host: '127.0.0.1', port: 0, environment: 'test', corsOrigins: new Set(['http://127.0.0.1:4173']), maxBodyBytes: 64 * 1024, apiOnly: true, sessionTtlSeconds: 3600, sessionIdleSeconds: 1800, loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true }
let server
let runner
try {
  await migratePostgres(pool)
  const db = await pool.query('SELECT current_database() AS name')
  assert.equal(db.rows[0].name, databaseName)
  server = createForgeServer(config, pool)
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const base = `http://127.0.0.1:${server.address().port}`
  const origin = 'http://127.0.0.1:4173'
  const cookieJar = response => response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  const request = (route, { method = 'GET', body, cookie, csrf, key = randomUUID() } = {}) => fetch(`${base}${route}`, {
    method,
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(method === 'GET' ? {} : { 'Idempotency-Key': key }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  const suffix = randomUUID()
  const registration = await request('/api/v1/auth/register', { method: 'POST', body: { email: `p085d-live-${suffix}@forge.example`, password: 'Forge-D-Live-Acceptance-Password-42!', displayName: 'D Live Acceptance' } })
  assert.equal(registration.status, 201)
  const auth = (await registration.json()).data
  const actor = { cookie: cookieJar(registration), csrf: auth.csrfToken }
  const projectResponse = await request('/api/v1/projects', { method: 'POST', body: { name: `P08.5-D Live Acceptance ${suffix.slice(0, 8)}` }, cookie: actor.cookie, csrf: actor.csrf })
  assert.equal(projectResponse.status, 201)
  const project = (await projectResponse.json()).data.project
  const projectPath = `/api/v1/projects/${project.id}`
  const intent = 'Create one polished image asset for a fictional dark-industrial creative software dashboard. Make a plan that first reads project context and then uses the registered asset_specification.create tool exactly once. Use compact JSON tool input with fields name, usage, visualStyle, engine, constraints. Produce a single 1024x1024 PNG with no text or logos.'
  const taskResponse = await request(`${projectPath}/tasks`, { method: 'POST', body: { intent }, cookie: actor.cookie, csrf: actor.csrf })
  assert.equal(taskResponse.status, 201)
  const task = (await taskResponse.json()).data.task
  const planResponse = await request(`${projectPath}/tasks/${task.id}/plan`, { method: 'POST', body: { runtimeMode: 'tokenbox' }, cookie: actor.cookie, csrf: actor.csrf })
  const planEnvelope = await planResponse.json()
  const invocationRows = await pool.query("SELECT payload FROM agent_invocations WHERE project_id=$1 AND task_id=$2 AND kind='model' ORDER BY (payload->>'startedAt')", [project.id, task.id])
  if (planResponse.status !== 201) {
    const { validateServerAgentPlan } = await import('../server/src/modules/agent-runtime/server-tool-contract.ts')
    let validationError = null
    try { validateServerAgentPlan(structuredResults.at(-1)) } catch (error) { validationError = error instanceof Error ? error.message : 'invalid_plan' }
    console.log(JSON.stringify({ stage: 'structured_plan', status: planResponse.status, error: planEnvelope.error?.code ?? 'unknown', validationError, providerDiagnostics, invocations: invocationRows.rows.map(({ payload }) => ({ status: payload.status, errorCode: payload.errorCode, requestId: payload.requestId, model: payload.model, usage: payload.usage })) }, null, 2))
    throw new Error('Structured live plan failed; inspect the redacted summary above.')
  }
  const planned = planEnvelope.data
  const tools = planned.planDetail.steps.map(step => step.tool)
  console.log(JSON.stringify({ stage: 'structured_plan', status: planResponse.status, projectId: project.id, taskId: task.id, runtimeMode: planned.runtimeMode, planStatus: planned.plan.status, goal: planned.planDetail.goal, tools, providerDiagnostics, invocations: invocationRows.rows.map(({ payload }) => ({ status: payload.status, requestId: payload.requestId, model: payload.model, usage: payload.usage })) }, null, 2))
  if (!tools.includes('asset_specification.create')) {
    console.log('Asset tool was not selected by the real planner; no image request was made.')
    throw new Error('Real planner did not select asset_specification.create.')
  }

  const startResponse = await request(`${projectPath}/tasks/${task.id}/confirm`, { method: 'POST', body: { expectedRevision: planned.plan.revision }, cookie: actor.cookie, csrf: actor.csrf })
  assert.equal(startResponse.status, 202)
  const run = (await startResponse.json()).data.run
  runner = new ServerAgentRunner(pool, new IdentityService(pool, config))
  await runner.drain(20, project.id)
  const runResponse = await request(`${projectPath}/runs/${run.id}`, { cookie: actor.cookie })
  const runData = await runResponse.json()
  assert.equal(runResponse.status, 200)
  const completed = runData.data.run ?? runData.data.taskRun ?? runData.data
  const toolInvocations = await pool.query('SELECT payload FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 ORDER BY (payload->>\'startedAt\')', [project.id, run.id])
  const assetResult = toolInvocations.rows.map(({ payload }) => payload).find(payload => payload.output?.kind === 'asset_version')
  assert.ok(assetResult, `Expected generated AssetVersion; TaskRun status=${completed.status}`)
  const assetRead = await request(`${projectPath}/assets/${assetResult.output.assetId}`, { cookie: actor.cookie })
  assert.equal(assetRead.status, 200)
  const asset = (await assetRead.json()).data
  const verified = await pool.query("SELECT a.id AS asset_id,a.current_version_id,v.payload AS version_payload,m.material_id,m.storage_key,m.sha256,m.size_bytes,m.payload->>'mediaType' AS media_type FROM assets a JOIN asset_versions v ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id JOIN material_metadata m ON m.project_id=a.project_id AND m.material_id=v.material_ref->>'id' WHERE a.project_id=$1 AND a.id=$2", [project.id, assetResult.output.assetId])
  assert.equal(verified.rowCount, 1)
  const provider = createStorageProviderFromEnvironment()
  assert.ok(provider, 'RustFS-compatible storage provider must be configured')
  const inspection = await provider.inspect(verified.rows[0].storage_key, Number(process.env.FORGE_STORAGE_MAX_FILE_BYTES))
  assert.equal(inspection.sha256, verified.rows[0].sha256)
  assert.equal(inspection.sizeBytes, Number(verified.rows[0].size_bytes))
  assert.equal(verified.rows[0].media_type, 'image/png')
  assert.ok(verified.rows[0].size_bytes > 0)
  assert.equal(verified.rows[0].version_payload.source.taskRunId, run.id)
  const invocations = toolInvocations.rows.map(({ payload }) => ({ kind: payload.kind, name: payload.name, status: payload.status, requestId: payload.requestId, model: payload.model, usage: payload.usage, errorCode: payload.errorCode, output: payload.output }))
  assert.ok(invocations.some(item => item.kind === 'model' && item.name === 'image.generate' && item.status === 'succeeded'))
  assert.ok(invocations.some(item => item.kind === 'tool' && item.name === 'asset_specification.create' && item.status === 'succeeded'))
  console.log(JSON.stringify({ stage: 'generated_asset', projectId: project.id, taskId: task.id, taskRunId: run.id, runStatus: completed.status, assetId: assetResult.output.assetId, assetVersionId: assetResult.output.versionId, materialId: assetResult.output.materialId, assetName: asset.asset?.name, fileBytes: inspection.sizeBytes, mediaType: verified.rows[0].media_type, sha256: inspection.sha256, invocations }, null, 2))
} finally {
  if (runner) await runner.drain(0).catch(() => {})
  if (server) await new Promise(resolve => server.close(resolve))
  await pool.end()
}
