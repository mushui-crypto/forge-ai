import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { directorPrompt } from '../server/src/modules/agent-runtime/director-plan.ts'
import { directorSystemWrapper } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {
  PROMPT_SNAPSHOT_SCHEMA_VERSION,
  DIRECTOR_PROMPT_VERSION,
  WRAPPER_PROMPT_VERSION,
  sha256Hex,
  snapshotText,
  resolveSourceRevision,
  readAuthorizedRunPromptSnapshots,
} from '../server/src/modules/agent-runtime/prompt-snapshot.ts'
import { readTrace } from '../server/src/modules/agent-runtime/trace-read.ts'
import { createPostgresPool, migratePostgres, withTransaction } from '../server/src/persistence/postgres.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST

function normalizeDirectorTemplate(canvasId, generationType, controlOnly, withAsset) {
  return directorPrompt(canvasId, generationType, controlOnly, withAsset)
    .replace(`The current Canvas ID is ${canvasId}.`, 'The current Canvas ID is <CANVAS_ID>.')
}

// Immutable historical version -> canonical digest registry.
// Historical entries must never be edited in-place; template changes require bumping the version constant.
const DIRECTOR_PROMPT_VERSION_REGISTRY = Object.freeze({
  '1': Object.freeze({
    'text:false:false': 'ebfedaaa3d43582cd583da6c4f130768e5182766404325344bc944eb45e0f8bb',
    'image:true:false': '862cacdd7d7974a7f0fb3bb31c17f33ddd9556c2f976a09df3cb1c5852fac5e8',
    'image:false:true': 'f70d32211ff73f9470b5373466c494ace4b7212c79dc07e9712316604cf3dbe8',
  }),
  '2': Object.freeze({
    'text:false:false': 'ca77457d2e78d48c156033a163563fbec1b0ff432c7332a0dd74232d6a2e6b92',
    'image:true:false': '26445824acd4e04a9447559a89b78ae5b76fafb19de084e5f7f600245e5c8db9',
    'image:false:true': 'd5a2e18a9640b3f37f23f88a308b10e81d7dde9dfa28a3d63bc0a557da33885e',
  }),
})

const WRAPPER_PROMPT_VERSION_REGISTRY = Object.freeze({
  '1': Object.freeze({
    'plain=false,summary=false': '97d720fe96b95cfb6e48b6cb759c49fb0427fc7a09bc7d146ab86faa250c28dc',
    'plain=true,summary=false': '9404cc90754de2e19fa5d0fe8b93085a59a64c46e496ad8f7a54cacbb4236760',
    'plain=false,summary=true': 'eb74d2a16b13f7424acff6019c6743fcdf5351646ff7f89cb9c85ff0aa51784a',
    'plain=true,summary=true': 'd6722881c13afd0dc0e846f293c86204505cb97fc47d131cb6310fda417d227f',
  }),
})

function assertDirectorVersionMatchesTemplate(version, canvasId, generationType, controlOnly, withAsset, textOverride) {
  const entry = DIRECTOR_PROMPT_VERSION_REGISTRY[version]
  assert.ok(entry, `DIRECTOR_PROMPT_VERSION=${version} must be registered in DIRECTOR_PROMPT_VERSION_REGISTRY`)
  const key = `${generationType}:${controlOnly}:${withAsset}`
  const expected = entry[key]
  assert.ok(expected, `Missing canonical digest for ${key} under version ${version}`)
  const normalized = textOverride ?? normalizeDirectorTemplate(canvasId, generationType, controlOnly, withAsset)
  assert.equal(sha256Hex(normalized), expected, `Template changed for ${key} without bumping DIRECTOR_PROMPT_VERSION`)
}

function assertWrapperVersionMatchesTemplate(version, options, textOverride) {
  const entry = WRAPPER_PROMPT_VERSION_REGISTRY[version]
  assert.ok(entry, `WRAPPER_PROMPT_VERSION=${version} must be registered in WRAPPER_PROMPT_VERSION_REGISTRY`)
  const key = `plain=${Boolean(options.plainText)},summary=${Boolean(options.verifiedDeliverySummary)}`
  const actual = sha256Hex(textOverride ?? directorSystemWrapper(options))
  assert.equal(actual, entry[key], `Wrapper changed for ${key} without bumping WRAPPER_PROMPT_VERSION`)
}

test('T5 directorPrompt version-to-template guard: immutable mapping & runtime parameter invariance', () => {
  assert.ok(Object.isFrozen(DIRECTOR_PROMPT_VERSION_REGISTRY))
  assert.ok(Object.isFrozen(DIRECTOR_PROMPT_VERSION_REGISTRY['1']))

  // Runtime parameters (canvasId, generationType, controlOnly, withAsset) do not require version bump.
  for (const canvasId of ['canvas-fixture', 'canvas-alpha-01', 'c_999']) {
    assertDirectorVersionMatchesTemplate(DIRECTOR_PROMPT_VERSION, canvasId, 'text', false, false)
    assertDirectorVersionMatchesTemplate(DIRECTOR_PROMPT_VERSION, canvasId, 'image', true, false)
    assertDirectorVersionMatchesTemplate(DIRECTOR_PROMPT_VERSION, canvasId, 'image', false, true)
  }

  // Full-text SHA-256 still tracks actual canvasId verbatim.
  const a = snapshotText(directorPrompt('canvas-a', 'image', true, false), DIRECTOR_PROMPT_VERSION)
  const b = snapshotText(directorPrompt('canvas-b', 'image', true, false), DIRECTOR_PROMPT_VERSION)
  assert.equal(a.promptVersion, b.promptVersion)
  assert.notEqual(a.sha256, b.sha256)
  assert.ok(a.text.includes('The current Canvas ID is canvas-a.'))
  assert.ok(b.text.includes('The current Canvas ID is canvas-b.'))

  // Modifying template without bumping DIRECTOR_PROMPT_VERSION must fail.
  assert.throws(
    () => assertDirectorVersionMatchesTemplate(
      DIRECTOR_PROMPT_VERSION,
      'canvas-fixture',
      'image',
      true,
      false,
      normalizeDirectorTemplate('canvas-fixture', 'image', true, false) + '\nExtra rule.',
    ),
    /Template changed/,
  )
})

test('T5 directorSystemWrapper version-to-template guard: four branches & unbumped change fails', () => {
  assert.ok(Object.isFrozen(WRAPPER_PROMPT_VERSION_REGISTRY))
  assert.ok(Object.isFrozen(WRAPPER_PROMPT_VERSION_REGISTRY['1']))

  for (const options of [
    {},
    { plainText: true },
    { verifiedDeliverySummary: true },
    { plainText: true, verifiedDeliverySummary: true },
  ]) {
    assertWrapperVersionMatchesTemplate(WRAPPER_PROMPT_VERSION, options)
  }

  assert.throws(
    () => assertWrapperVersionMatchesTemplate(WRAPPER_PROMPT_VERSION, {}, directorSystemWrapper({}) + ' '),
    /Wrapper changed/,
  )
})

test('T5 sha256Hex known vector', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('T5 snapshot shape', () => {
  assert.equal(PROMPT_SNAPSHOT_SCHEMA_VERSION, 1)
  const rules = snapshotText(directorPrompt('canvas-fixture', 'text', false, false), DIRECTOR_PROMPT_VERSION)
  const wrapper = snapshotText(directorSystemWrapper({}), WRAPPER_PROMPT_VERSION)
  const snapshot = { schemaVersion: PROMPT_SNAPSHOT_SCHEMA_VERSION, sourceRevision: 'unknown', systemRules: rules, wrapper }
  assert.deepEqual(Object.keys(snapshot).sort(), ['schemaVersion', 'sourceRevision', 'systemRules', 'wrapper'])
  assert.ok(snapshot.systemRules.sha256)
  assert.ok(snapshot.wrapper.sha256)
  assert.ok(snapshot.systemRules.text.length > 0)
  assert.ok(snapshot.wrapper.text.length > 0)
})

test('T5 resolveSourceRevision: injected env wins and is trimmed', () => {
  assert.equal(resolveSourceRevision({ FORGE_SOURCE_REVISION: '  abc123  ' }, () => { throw new Error('git must not run') }), 'abc123')
})

test('T5 resolveSourceRevision: production never shells out to git', () => {
  assert.equal(resolveSourceRevision({}, () => { throw new Error('git must not run') }, true), 'unknown')
})

test('T5 resolveSourceRevision: local dev reads git and marks dirty', () => {
  assert.equal(resolveSourceRevision({}, (args) => args === 'status --porcelain' ? '' : 'deadbeef'), 'deadbeef')
  assert.equal(resolveSourceRevision({}, (args) => args === 'status --porcelain' ? 'M file.ts\n' : 'deadbeef'), 'deadbeef-dirty')
  assert.equal(resolveSourceRevision({}, () => ''), 'unknown')
})

test('T5 resolveSourceRevision: git failure falls back to unknown', () => {
  assert.equal(resolveSourceRevision({}, () => { throw new Error('no git') }), 'unknown')
})

test('T5 PG: authorized Run snapshot restore, cross-project isolation, and trace redaction', { skip: !connectionString }, async t => {
  const pool = createPostgresPool(connectionString, { max: 2 })
  await migratePostgres(pool)
  const suffix = randomUUID().slice(0, 8)
  const userA = randomUUID()
  const userB = randomUUID()
  const projectA = `proj-t5-a-${suffix}`
  const projectB = `proj-t5-b-${suffix}`
  const taskId = `task-t5-${suffix}`
  const runId = `run-t5-${suffix}`
  const canvasId = `canvas-t5-${suffix}`
  const invId = randomUUID()

  t.after(async () => {
    await pool.query('DELETE FROM agent_invocations WHERE project_id = ANY($1::text[])', [[projectA, projectB]])
    await pool.query('DELETE FROM task_runs WHERE project_id = ANY($1::text[])', [[projectA, projectB]])
    await pool.query('DELETE FROM tasks WHERE project_id = ANY($1::text[])', [[projectA, projectB]])
    await pool.query('DELETE FROM project_memberships WHERE project_id = ANY($1::text[])', [[projectA, projectB]])
    await pool.query('DELETE FROM projects WHERE id = ANY($1::text[])', [[projectA, projectB]])
    await pool.query('DELETE FROM identity_users WHERE id = ANY($1::text[])', [[userA, userB]])
    await pool.end()
  })

  await pool.query(
    `INSERT INTO identity_users(id, email, email_normalized, display_name, password_hash, status)
     VALUES ($1, $2, $2, 'T5 User A', 'hash', 'active'), ($3, $4, $4, 'T5 User B', 'hash', 'active')`,
    [userA, `t5-a-${suffix}@example.test`, userB, `t5-b-${suffix}@example.test`],
  )
  await pool.query(
    `INSERT INTO projects(id, name, current_context_id, revision, created_at, updated_at, payload)
     VALUES ($1, 'T5 A', $3, 1, now(), now(), '{}'::jsonb), ($2, 'T5 B', $4, 1, now(), now(), '{}'::jsonb)`,
    [projectA, projectB, `ctx-a-${suffix}`, `ctx-b-${suffix}`],
  )
  await pool.query(
    `INSERT INTO project_memberships(id, project_id, user_id, role, status)
     VALUES ($1, $2, $3, 'owner', 'active'), ($4, $5, $6, 'owner', 'active')`,
    [randomUUID(), projectA, userA, randomUUID(), projectB, userB],
  )
  await pool.query(
    `INSERT INTO tasks(id, project_id, revision, created_at, updated_at, creation_context_snapshot, payload)
     VALUES($1, $2, 1, now(), now(), '{}'::jsonb, $3::jsonb)`,
    [taskId, projectA, JSON.stringify({ id: taskId, projectId: projectA, title: 'T5 Task', status: 'running', createdAt: new Date().toISOString() })],
  )
  await pool.query(
    `INSERT INTO task_runs(id, project_id, task_id, run_number, status, created_at, plan_snapshot, context_snapshot, payload)
     VALUES($1, $2, $3, 1, 'succeeded', now(), '{}'::jsonb, '{}'::jsonb, $4::jsonb)`,
    [runId, projectA, taskId, JSON.stringify({ id: runId, taskId, projectId: projectA, status: 'succeeded', startedAt: new Date().toISOString() })],
  )

  const rulesText = directorPrompt(canvasId, 'image', true, false)
  const wrapperText = directorSystemWrapper({ plainText: false, verifiedDeliverySummary: false })
  const snapshot = {
    schemaVersion: PROMPT_SNAPSHOT_SCHEMA_VERSION,
    sourceRevision: 'deadbeef1234567890',
    systemRules: snapshotText(rulesText, DIRECTOR_PROMPT_VERSION),
    wrapper: snapshotText(wrapperText, WRAPPER_PROMPT_VERSION),
  }

  await pool.query(
    `INSERT INTO agent_invocations(id, project_id, task_id, task_run_id, kind, model, status, started_at, payload)
     VALUES ($1, $2, $3, $4, 'model', 'gpt-6.1-sol', 'succeeded', now(), $5::jsonb)`,
    [invId, projectA, taskId, runId, JSON.stringify({
      id: invId,
      projectId: projectA,
      taskId,
      taskRunId: runId,
      kind: 'model',
      name: 'director.plan',
      status: 'succeeded',
      model: 'gpt-6.1-sol',
      promptSnapshot: snapshot,
    })],
  )

  // 1. Authorized project member restores exact Run PromptSnapshot.
  const restored = await withTransaction(pool, ({ client }) =>
    readAuthorizedRunPromptSnapshots(client, userA, projectA, runId))
  assert.equal(restored.length, 1)
  assert.equal(restored[0].invocationId, invId)
  assert.equal(restored[0].name, 'director.plan')
  assert.equal(restored[0].promptSnapshot.sourceRevision, 'deadbeef1234567890')
  assert.equal(restored[0].promptSnapshot.systemRules.promptVersion, DIRECTOR_PROMPT_VERSION)
  assert.equal(restored[0].promptSnapshot.systemRules.sha256, sha256Hex(rulesText))
  assert.ok(restored[0].promptSnapshot.systemRules.text.includes(`The current Canvas ID is ${canvasId}.`))
  assert.equal(restored[0].promptSnapshot.wrapper.promptVersion, WRAPPER_PROMPT_VERSION)
  assert.equal(restored[0].promptSnapshot.wrapper.sha256, sha256Hex(wrapperText))

  // 2. Unauthorized / cross-project user is rejected.
  await assert.rejects(
    () => withTransaction(pool, ({ client }) => readAuthorizedRunPromptSnapshots(client, userB, projectA, runId)),
    error => Boolean(error),
  )
  const crossProject = await withTransaction(pool, ({ client }) =>
    readAuthorizedRunPromptSnapshots(client, userB, projectB, runId))
  assert.equal(crossProject.length, 0)

  // 3. Trace output must remain redacted (never expose promptSnapshot or prompt text).
  const trace = await withTransaction(pool, ({ client }) => readTrace(client, projectA, 'runs', runId, false, false))
  assert.ok(trace)
  const serialized = JSON.stringify(trace)
  assert.ok(!serialized.includes('promptSnapshot'))
  assert.ok(!serialized.includes('systemRules'))
  assert.ok(!serialized.includes(`The current Canvas ID is ${canvasId}.`))
  assert.ok(!serialized.includes(wrapperText))
})
