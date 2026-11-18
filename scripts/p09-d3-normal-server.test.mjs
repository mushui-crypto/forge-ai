import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createForgeServer } from '../server/src/index.ts'
import { config, origin } from './lib/p09-b05-r1-fixture.mjs'
import { executionFixture, until } from './lib/p09-c02-03-fixture.mjs'

test('D3 template API through normal Server with Stub and isolated PostgreSQL', { timeout: 60000 }, async t => {
  const fixture = await executionFixture()
  const { pool, projectId, root, actors: { owner, editor, viewer } } = fixture
  const path = root + '/workflows/text-runs'
  const prompt = '魂契：写一条武器描述。'
  const resultText = '月银短刃在夜色中泛着微光。'
  const usage = { inputTokens: 7, outputTokens: 9, totalTokens: 16 }
  let calls = 0
  let behavior = async () => ({ text: resultText, requestId: 'stub-d3', usage })
  const provider = { async generateText(input) {
    calls++
    assert.equal(input.prompt, prompt)
    assert.equal(input.model, 'gpt-6.1-sol')
    assert.equal(input.maxOutputTokens, 256)
    return behavior(input)
  } }
  const previous = process.env.FORGE_WORKFLOW_TEXT_ENABLED
  let server
  async function stop() {
    if (!server) return
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    server = undefined
  }
  async function start(enabled) {
    await stop()
    if (enabled) process.env.FORGE_WORKFLOW_TEXT_ENABLED = 'true'
    else delete process.env.FORGE_WORKFLOW_TEXT_ENABLED
    server = createForgeServer({ ...config, apiOnly: false }, pool, { provider, projectId, dispatchLimit: 3, timeoutMs: 3000 })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  t.after(async () => {
    if (previous === undefined) delete process.env.FORGE_WORKFLOW_TEXT_ENABLED
    else process.env.FORGE_WORKFLOW_TEXT_ENABLED = previous
    try { await stop() } finally { await fixture.close() }
  })
  async function request(actor, route, body, key = randomUUID()) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, ...(actor ? { cookie: actor.cookie } : {}), ...(body === undefined ? {} : {
        'content-type': 'application/json', 'x-csrf-token': actor?.csrfToken ?? '', 'idempotency-key': key,
      }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, ...await response.json() }
  }
  const input = { templateId: 'text.generate.v1', prompt }
  const run = (actor = owner, key) => request(actor, path, input, key)
  const execution = id => root + '/workflows/executions/' + id
  const invocations = async id => (await pool.query(
    "SELECT payload FROM agent_invocations WHERE project_id=$1 AND payload->'input'->>'executionId'=$2",
    [projectId, id],
  )).rows.map(row => row.payload)
  const settled = id => until(async () => {
    const { data } = await request(owner, execution(id))
    return data?.execution && !['pending', 'running'].includes(data.execution.status) && data.execution
  }, 'execution settlement')

  await start(false)
  assert.deepEqual((await request(owner, path)).data, { enabled: false, templates: [] })
  assert.equal((await run()).status, 503)
  assert.equal(calls, 0)

  await start(true)
  assert.deepEqual((await request(owner, path)).data, { enabled: true, templates: [{ id: input.templateId, maxPromptBytes: 8192 }] })
  assert.equal((await request(null, path, input)).status, 401)
  assert.equal((await run(viewer)).status, 404)
  assert.equal((await request(owner, path, { ...input, prompt: '魂'.repeat(2731) })).status, 422)
  assert.equal((await request(owner, path, { ...input, model: 'other' })).status, 422)
  const other = await fixture.call(owner, '/api/v1/projects', 'POST', { name: 'Outside allowlist' })
  assert.equal(other.status, 201)
  const otherPath = path.replace(projectId, other.data.project.id)
  assert.equal((await request(owner, otherPath)).data.enabled, false)
  assert.equal((await request(owner, otherPath, input)).status, 503)
  assert.equal(calls, 0)

  const key = randomUUID()
  const pair = await Promise.all([run(owner, key), run(owner, key)])
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 202], JSON.stringify(pair))
  const [{ data: first }, { data: replay }] = pair
  assert.equal(first.definitionId, replay.definitionId)
  assert.equal(first.executionId, replay.executionId)
  assert.equal(first.outputNodeId, 'generate')
  assert.equal((await request(owner, path, { ...input, prompt: 'Different' }, key)).status, 409)
  assert.equal((await settled(first.executionId)).status, 'succeeded')
  const [invocation] = await invocations(first.executionId)
  assert.equal(invocation.provider, 'stub')
  assert.equal(invocation.taskRunId, first.taskRunId)
  assert.deepEqual(invocation.usage, usage)
  const output = (await pool.query('SELECT output_id,operation_id,simulation FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3',
    [projectId, first.executionId, invocation.input.nodeRunId])).rows[0]
  assert.equal(output.operation_id, invocation.id)
  assert.equal(output.simulation, true)
  assert.equal((await request(owner, execution(first.executionId) + '/outputs/' + output.output_id + '/content')).data.value, resultText)
  assert.equal((await pool.query('SELECT count(*)::int n FROM asset_versions WHERE project_id=$1', [projectId])).rows[0].n, 0)

  await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2", [projectId, editor.user.id])
  assert.equal((await run(editor)).status, 404)
  await start(true)
  assert.equal((await run(owner, key)).data.executionId, first.executionId)
  assert.equal(calls, 1)

  behavior = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  const timedKey = randomUUID()
  const timed = (await run(owner, timedKey)).data
  assert.equal((await settled(timed.executionId)).status, 'paused')
  const unknown = await invocations(timed.executionId)
  assert.equal(unknown.length, 1)
  assert.equal(unknown[0].status, 'outcome_unknown')
  const persisted = async () => (await pool.query(`SELECT
    (SELECT count(*)::int FROM workflow_definitions WHERE project_id=$1) AS definitions,
    (SELECT count(*)::int FROM workflow_executions WHERE project_id=$1) AS executions,
    (SELECT count(*)::int FROM task_runs WHERE project_id=$1) AS tasks,
    (SELECT count(*)::int FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3) AS outputs
  `, [projectId, timed.executionId, unknown[0].input.nodeRunId])).rows[0]
  const beforeReplay = await persisted()
  assert.equal(beforeReplay.outputs, 0, 'the unresolved model node has no published output')
  await start(true)
  for (const replay of await Promise.all([run(owner, timedKey), run(owner, timedKey)])) {
    assert.equal(replay.status, 200)
    assert.equal(replay.data.executionId, timed.executionId)
    assert.equal(replay.data.definitionId, timed.definitionId)
    assert.equal(replay.data.taskRunId, timed.taskRunId)
  }
  assert.equal((await settled(timed.executionId)).status, 'paused')
  assert.deepEqual(await persisted(), beforeReplay)
  assert.deepEqual(await invocations(timed.executionId), unknown)
  assert.equal(calls, 2)

  let abortName
  let dispatch
  const dispatched = new Promise(resolve => { dispatch = resolve })
  behavior = ({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { abortName = signal.reason.name; reject(signal.reason) }, { once: true })
    dispatch()
  })
  const cancelled = (await run()).data
  await dispatched
  const detail = (await request(owner, execution(cancelled.executionId))).data
  const cancel = await request(owner, execution(cancelled.executionId) + '/cancel', { expectedRevision: detail.revision })
  assert.ok([200, 202].includes(cancel.status), JSON.stringify(cancel))
  await settled(cancelled.executionId)
  assert.equal(abortName, 'AbortError')
  assert.equal((await invocations(cancelled.executionId))[0].status, 'outcome_unknown')

  const limited = (await run()).data
  assert.equal((await settled(limited.executionId)).status, 'failed')
  assert.deepEqual(await invocations(limited.executionId), [])
  assert.equal(calls, 3)
  assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_definitions WHERE project_id=$1', [projectId])).rows[0].n, 4)
})
