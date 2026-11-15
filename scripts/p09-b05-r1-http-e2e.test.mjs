import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { fork, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createPostgresPool, createPostgresRepositories, migratePostgres } from '../server/src/persistence/postgres.ts'
import { createForgeApi } from '../server/src/app.ts'
import { workflowNodeRegistry } from '../src/infrastructure/repository/workflow-node-registry.ts'
import { config, fakeRuntime, origin } from './lib/p09-b05-r1-fixture.mjs'

const launcher = new URL('./lib/p09-b05-r1-process.mjs', import.meta.url)
const childEnvironment = { PATH: process.env.PATH, NODE_ENV: 'test', FORGE_R1_TEST: '1', NODE_NO_WARNINGS: '1' }
const terminal = ['succeeded', 'failed', 'cancelled', 'paused']
const ownedDatabasePattern = /^forge_r1_[a-f0-9]{32}$/

async function bounded(check, label, diagnostics = async () => ({}), ms = 15000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await delay(20)
  }
  throw new Error(`${label} timed out: ${JSON.stringify(await diagnostics())}`)
}

function launch(mode, databaseUrl) {
  const child = fork(launcher, [], { env: childEnvironment, execArgv: ['--experimental-strip-types'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const state = { child, mode, messages: [], logs: '', exit: null, error: null }
  child.on('message', message => state.messages.push(message))
  child.on('error', error => { state.error = error.name })
  child.on('exit', (code, signal) => { state.exit = { code, signal } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { state.logs = (state.logs + data.toString()).slice(-8000) })
  child.send({ mode, environment: 'test', databaseUrl })
  state.ready = () => bounded(() => {
    if (state.exit || state.error || state.messages.some(m => m.event === 'startup.error')) throw new Error(`Child startup failed: ${JSON.stringify({ mode, exit: state.exit, error: state.error, logs: state.logs })}`)
    return state.messages.find(m => m.event === 'ready')
  }, `${mode} readiness`)
  state.stop = async () => {
    if (!state.exit) child.kill('SIGTERM')
    try { await bounded(() => state.exit, `${mode} shutdown`, async () => ({ messages: state.messages.slice(-4), logs: state.logs }), 8000) }
    catch (error) { child.kill('SIGKILL'); await bounded(() => state.exit, 'forced shutdown', undefined, 3000); throw error }
    assert.deepEqual(state.exit, { code: 0, signal: null })
    const stopped = state.messages.find(m => m.event === 'stopped')
    assert.ok(stopped, `${mode} must report a clean drain`)
    assert.equal(stopped.networkAttempts, 0, 'no outbound HTTP or model requests')
  }
  return state
}

async function request(base, path, { actor, method = 'GET', body, key = randomUUID(), csrf = true } = {}) {
  const response = await fetch(`${base}${path}`, { method, signal: AbortSignal.timeout(5000), headers: {
    origin, ...(actor ? { cookie: actor.cookie } : {}), ...(method !== 'GET' ? { 'content-type': 'application/json', 'idempotency-key': key, ...(actor && csrf ? { 'x-csrf-token': actor.csrfToken } : {}) } : {}),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  const json = text ? JSON.parse(text) : null
  return { status: response.status, data: json?.data, error: json?.error, headers: response.headers, text }
}
function expectStatus(response, status) { assert.equal(response.status, status, JSON.stringify(response.error)); return response.data }

test('P09-B05-R1 real HTTP → independent Workflow Worker → PostgreSQL → HTTP', { timeout: 180000 }, async t => {
  // Parse only the test URL. Never mutate process.env or read the application's .env.
  let fileEnv = {}
  try { fileEnv = parseEnv(await readFile(new URL('../.env.postgres', import.meta.url), 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const testUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST
  assert.ok(testUrl, 'DATABASE_URL_TEST is required; R1 does not silently skip')
  const parsed = new URL(testUrl)
  assert.ok(['127.0.0.1', 'localhost'].includes(parsed.hostname) && parsed.port === '54330' && parsed.pathname === '/forge_ai_test', 'R1 only accepts the explicit local PostgreSQL test cluster on port 54330')
  const admin = createPostgresPool(testUrl, { max: 2 })
  const database = `forge_r1_${randomUUID().replaceAll('-', '')}`
  assert.match(database, ownedDatabasePattern)
  let pool, owned = false
  const children = []
  t.after(async () => {
    const stopped = await Promise.allSettled(children.map(child => child.stop()))
    try {
      await pool?.end()
      if (owned) {
        assert.match(database, ownedDatabasePattern)
        await admin.query(`DROP DATABASE "${database}"`)
        assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount, 0)
        t.diagnostic(`cleanup: dropped only owned database ${database}; child processes drained`)
      }
    } finally { await admin.end() }
    for (const result of stopped) if (result.status === 'rejected') throw result.reason
  })
  try { await admin.query('SELECT 1') } catch {
    const started = spawnSync(process.execPath, ['scripts/postgres.mjs', 'test-up'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 30000 })
    assert.equal(started.status, 0, 'Start the configured PostgreSQL test container with npm run db:test:up')
    await bounded(async () => { try { await admin.query('SELECT 1'); return true } catch { return false } }, 'PostgreSQL readiness')
  }
  await admin.query(`CREATE DATABASE "${database}"`); owned = true
  parsed.pathname = `/${database}`
  const databaseUrl = parsed.toString()
  pool = createPostgresPool(databaseUrl, { max: 8 })
  await migratePostgres(pool)
  const migrationDir = new URL('../server/src/persistence/migrations/', import.meta.url)
  const files = (await readdir(migrationDir)).filter(name => /^\d+_.+\.sql$/.test(name)).sort()
  assert.ok(files.length > 0, 'Expected migration files')
  const expectedMigrations = await Promise.all(files.map(async version => ({
    version,
    checksum: createHash('sha256').update(await readFile(new URL(version, migrationDir))).digest('hex'),
  })))
  const applied = await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version')
  assert.deepEqual(applied.rows, expectedMigrations)
  const repos = createPostgresRepositories(pool), { registry, manifest } = fakeRuntime('test')
  const apiChild = launch('api', databaseUrl); children.push(apiChild)
  const apiReady = await apiChild.ready(), base = `http://127.0.0.1:${apiReady.port}`
  expectStatus(await request(base, '/api/v1/health'), 200)
  const actors = {}
  for (const role of ['owner', 'editor', 'admin', 'viewer']) {
    const registered = await request(base, '/api/v1/auth/register', { method: 'POST', body: { email: `r1-${role}-${randomUUID()}@example.test`, password: 'R1-Isolated-Password-42!', displayName: `R1 ${role}` } })
    const data = expectStatus(registered, 201)
    actors[role] = { ...data, cookie: registered.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ') }
  }
  const project = expectStatus(await request(base, '/api/v1/projects', { method: 'POST', actor: actors.owner, body: { name: 'R1 isolated project' } }), 201)
  const projectId = project.project?.id ?? project.id
  assert.ok(projectId)
  for (const role of ['editor', 'admin', 'viewer']) await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')", [randomUUID(), projectId, actors[role].user.id, role])
  const other = expectStatus(await request(base, '/api/v1/projects', { method: 'POST', actor: actors.owner, body: { name: 'R1 second isolated project' } }), 201)
  const otherProjectId = other.project?.id ?? other.id
  const route = `/api/v1/projects/${projectId}/workflows/executions`
  async function definition(ids = ['A'], edges = [], behavior = {}, targetProject = projectId) {
    const value = { id: randomUUID(), projectId: targetProject, revision: 1, name: 'R1 Fake DAG', schemaVersion: 2, createdAt: new Date().toISOString(),
      nodes: ids.map(id => ({ id, type: manifest.typeId, parameters: { label: id, ...behavior[id] }, nodeSchemaVersion: 1, registryVersion: manifest.registryVersion, inputs: manifest.inputs, outputs: manifest.outputs })),
      edges: edges.map(([from, to, relationType = 'data'], i) => ({ id: `e${i}`, from: { nodeId: from, portId: relationType === 'data' ? 'text' : null }, to: { nodeId: to, portId: relationType === 'data' ? 'in' : null }, relationType })) }
    await repos.workflows.saveDefinition(targetProject, value, null, { schemaVersion: 2, registry })
    return value
  }
  const bodyFor = d => ({ definitionId: d.id, definitionRevision: d.revision, scope: { kind: 'all', nodeIds: [] }, inputs: [], modelOverrides: [] })
  async function create(d, actor = actors.owner, extra = {}) { return expectStatus(await request(base, route, { method: 'POST', actor, body: { ...bodyFor(d), ...extra } }), 202) }
  async function detail(e, actor = actors.owner) { return expectStatus(await request(base, e.pollUrl, { actor }), 200) }
  async function evidence(e) {
    const job = (await pool.query('SELECT id,state,attempt,lease_owner,lease_expires_at,fencing_token,cancel_requested_at FROM server_workflow_jobs WHERE id=$1', [e.jobId])).rows[0]
    const nodes = (await pool.query('SELECT node_id,status,payload FROM workflow_node_runs WHERE execution_id=$1 ORDER BY node_id', [e.executionId])).rows
    const attempts = (await pool.query('SELECT node_run_id,attempt,state,inputs,outputs,error_class,fencing_token,started_at,completed_at FROM workflow_node_attempts WHERE execution_id=$1 ORDER BY started_at,node_run_id', [e.executionId])).rows
    const execution = (await pool.query('SELECT status,payload FROM workflow_executions WHERE id=$1', [e.executionId])).rows[0]
    const run = (await pool.query('SELECT status,payload FROM task_runs WHERE id=$1', [e.taskRunId])).rows[0]
    return { job, nodes, attempts, execution, run }
  }
  async function diagnostics(e) { const { job, nodes, attempts } = await evidence(e); return { job, nodes, attempts, workers: children.map(c => ({ mode: c.mode, pid: c.child.pid, exit: c.exit, events: c.messages.slice(-8), logs: c.logs })) } }
  async function finished(e, status = 'succeeded') {
    const result = await bounded(async () => { const d = await detail(e); return terminal.includes(d.execution.status) ? d : false }, 'HTTP terminal status', () => diagnostics(e))
    assert.equal(result.execution.status, status)
    const db = await evidence(e)
    assert.equal(db.execution.status, status); assert.equal(db.run.status, status); assert.equal(db.job.state, status === 'succeeded' ? 'completed' : status)
    assert.equal(db.job.lease_owner, null); assert.equal(db.job.lease_expires_at, null)
    assert.equal(new Set(db.nodes.map(n => n.payload.id)).size, db.nodes.length)
    for (const attempt of db.attempts) assert.equal(String(attempt.fencing_token), String(db.job.fencing_token))
    return db
  }
  async function cancel(e, actor = actors.owner) { const current = await detail(e); return request(base, `${e.pollUrl}/cancel`, { method: 'POST', actor, body: { expectedRevision: current.revision } }) }
  const singleDefinition = await definition(), single = await create(singleDefinition)
  await t.test('R1-02 HTTP creates correlated records in one committed transaction', async () => {
    for (const field of ['executionId', 'jobId', 'taskRunId', 'createdAt', 'pollUrl']) assert.ok(single[field])
    assert.equal(single.definitionRevision, 1); assert.equal(single.status, 'pending'); assert.ok(Number.isFinite(Date.parse(single.createdAt)))
    const rows = await pool.query(`SELECT e.xmin::text ex_tx,s.xmin::text snapshot_tx,j.xmin::text job_tx,r.xmin::text run_tx,t.xmin::text task_tx,p.xmin::text plan_tx,v.xmin::text event_tx,
      e.payload execution,s.payload snapshot,s.content_hash,r.payload run,t.payload task,p.payload plan,j.state,v.event_type
      FROM workflow_executions e JOIN workflow_execution_snapshots s ON s.project_id=e.project_id AND s.execution_id=e.id
      JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id
      JOIN task_runs r ON r.project_id=e.project_id AND r.id=e.task_run_id JOIN tasks t ON t.project_id=r.project_id AND t.id=r.task_id
      JOIN agent_plans p ON p.project_id=t.project_id AND p.id=t.payload->>'planId'
      JOIN server_workflow_job_events v ON v.project_id=j.project_id AND v.job_id=j.id WHERE e.id=$1`, [single.executionId])
    assert.equal(rows.rowCount, 1)
    const row = rows.rows[0]
    assert.equal(new Set(Object.entries(row).filter(([key]) => key.endsWith('_tx')).map(([,value]) => value)).size, 1)
    assert.equal(row.state, 'queued'); assert.equal(row.event_type, 'queued'); assert.equal(row.execution.taskRunId, single.taskRunId)
    assert.equal(row.task.source.workflowExecutionId, single.executionId); assert.deepEqual(row.run.workflowExecutionIds, [single.executionId]); assert.deepEqual(row.plan.steps, [])
    assert.equal(row.snapshot.definitionRevision, 1); assert.match(row.content_hash, /^[a-f0-9]{64}$/)
    assert.equal((await pool.query('SELECT count(*)::int n FROM server_agent_jobs')).rows[0].n, 0)
    t.diagnostic(`single execution=${single.executionId} job=${single.jobId} taskRun=${single.taskRunId}; seven creation records share xmin=${row.ex_tx}`)
  })
  await t.test('R1-02 enqueue failure rolls back Execution/Snapshot/Task/Plan/Run/NodeRun/Job', async () => {
    const tables = ['workflow_executions', 'workflow_execution_snapshots', 'tasks', 'agent_plans', 'task_runs', 'workflow_node_runs', 'server_workflow_jobs', 'server_workflow_job_events']
    const counts = async () => Promise.all(tables.map(async table => (await pool.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n))
    const before = await counts()
    await pool.query(`CREATE FUNCTION r1_reject_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM server_workflow_jobs WHERE id=NEW.job_id AND idempotency_key='r1-rollback') THEN RAISE EXCEPTION 'R1 test rollback'; END IF; RETURN NEW; END $$`)
    await pool.query('CREATE TRIGGER r1_reject_enqueue BEFORE INSERT ON server_workflow_job_events FOR EACH ROW EXECUTE FUNCTION r1_reject_enqueue()')
    try { expectStatus(await request(base, route, { method: 'POST', actor: actors.owner, body: bodyFor(singleDefinition), key: 'r1-rollback' }), 503); assert.deepEqual(await counts(), before) }
    finally { await pool.query('DROP TRIGGER r1_reject_enqueue ON server_workflow_job_events'); await pool.query('DROP FUNCTION r1_reject_enqueue()') }
  })
  await t.test('R1-07 HTTP session, CSRF and approved role matrix', async () => {
    expectStatus(await request(base, route, { method: 'POST', body: bodyFor(singleDefinition) }), 401)
    expectStatus(await request(base, single.pollUrl), 401)
    expectStatus(await request(base, route, { method: 'POST', actor: actors.owner, csrf: false, body: bodyFor(singleDefinition) }), 403)
    for (const role of ['admin', 'viewer']) expectStatus(await request(base, route, { method: 'POST', actor: actors[role], body: bodyFor(singleDefinition) }), 404)
    const editorExecution = await create(singleDefinition, actors.editor)
    expectStatus(await cancel(single, actors.editor), 404)
    expectStatus(await cancel(editorExecution, actors.editor), 200)
  })
  await t.test('R1-02 revision and Graph validation reject before persistence', async () => {
    expectStatus(await request(base, route, { method: 'POST', actor: actors.owner, body: { ...bodyFor(singleDefinition), definitionRevision: 99 } }), 409)
    const invalid = await definition(['Invalid'])
    invalid.edges = [{ id: 'cycle', relationType: 'dependency', from: { nodeId: 'Invalid', portId: null }, to: { nodeId: 'Invalid', portId: null } }]
    // Seed a corrupt stored revision only in this disposable database, to exercise HTTP validation.
    await pool.query('UPDATE workflow_definition_revisions SET payload=$2 WHERE definition_id=$1', [invalid.id, invalid])
    expectStatus(await request(base, route, { method: 'POST', actor: actors.owner, body: bodyFor(invalid) }), 422)
    assert.equal((await pool.query('SELECT 1 FROM workflow_executions WHERE workflow_definition_id=$1', [invalid.id])).rowCount, 0)
  })
  const queued = await create(singleDefinition)
  await t.test('R1-06 cancellation before Worker claim creates no actual attempt', async () => {
    expectStatus(await cancel(queued), 200)
    const db = await finished(queued, 'cancelled')
    assert.equal(db.job.attempt, 0); assert.equal(Number(db.job.fencing_token), 0); assert.equal(db.attempts.length, 0)
  })
  await t.test('R1-03 snapshot remains immutable after definition revision changes', async () => {
    await repos.workflows.saveDefinition(projectId, { ...singleDefinition, revision: 2, nodes: singleDefinition.nodes.map(n => ({ ...n, parameters: { label: 'changed' } })) }, 1, { schemaVersion: 2, registry })
    await assert.rejects(pool.query("UPDATE workflow_execution_snapshots SET payload='{}' WHERE execution_id=$1", [single.executionId]), /immutable/)
  })
  const worker = launch('worker', databaseUrl); children.push(worker)
  await worker.ready()
  await t.test('R1-03 independent background Worker completes single node from immutable snapshot', async () => {
    assert.notEqual(worker.child.pid, apiChild.child.pid); assert.notEqual(worker.child.pid, process.pid)
    const db = await finished(single)
    assert.equal(db.nodes.length, 1); assert.equal(db.nodes[0].status, 'succeeded'); assert.equal(db.attempts.length, 1); assert.deepEqual(db.attempts[0].outputs, { text: 'A' }); assert.equal(db.job.attempt, 1); assert.equal(Number(db.job.fencing_token), 1)
    const cancelled = await evidence(queued); assert.equal(cancelled.attempts.length, 0); assert.equal(cancelled.job.attempt, 0)
    assert.ok(worker.messages.some(m => m.event === 'fake.start' && m.executionId === single.executionId && m.label === 'A'))
  })
  const serialDefinition = await definition(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']])
  let serial
  await t.test('R1-04 serial DAG commits upstream values before each downstream dispatch', async () => {
    serial = await create(serialDefinition)
    const db = await finished(serial)
    assert.equal(db.attempts.length, 3)
    assert.deepEqual(db.attempts.map(a => a.outputs.text), ['A', 'AB', 'ABC'])
    assert.deepEqual(db.attempts.map(a => a.inputs), [{}, { in: ['A'] }, { in: ['AB'] }])
    for (let i = 1; i < 3; i++) assert.ok(db.attempts[i].started_at >= db.attempts[i - 1].completed_at)
    const nodes = expectStatus(await request(base, `${serial.pollUrl}/nodes`, { actor: actors.owner }), 200)
    assert.deepEqual(nodes.items.find(n => n.nodeId === 'C').outputs, { text: 'ABC' })
  })
  await t.test('R1-04 diamond overlaps B/C, gates D and respects concurrency=2', async () => {
    const e = await create(await definition(['A', 'B', 'C', 'D'], [['A', 'B'], ['A', 'C'], ['B', 'D'], ['C', 'D']], { B: { delayMs: 400 }, C: { delayMs: 400 } }))
    const running = await bounded(async () => { const db = await evidence(e); return db.nodes.filter(n => n.status === 'running').length === 2 ? db : false }, 'parallel checkpoint', () => diagnostics(e))
    assert.equal(running.job.lease_owner, `r1-worker-${worker.child.pid}`); assert.ok(new Date(running.job.lease_expires_at).getTime() > Date.now()); assert.equal(Number(running.job.fencing_token), 1)
    assert.equal(running.nodes.find(n => n.node_id === 'D').status, 'pending')
    const db = await finished(e), byId = Object.fromEntries(db.nodes.map(n => [n.node_id, db.attempts.find(a => a.node_run_id === n.payload.id)]))
    assert.ok(byId.B.started_at < byId.C.completed_at && byId.C.started_at < byId.B.completed_at)
    assert.ok(byId.D.started_at >= byId.B.completed_at && byId.D.started_at >= byId.C.completed_at)
    assert.deepEqual(byId.D.inputs, { in: ['AB', 'AC'] }); assert.equal(db.attempts.length, 4)
    assert.equal(Math.max(...worker.messages.filter(m => m.executionId === e.executionId && m.event === 'fake.start').map(m => m.active)), 2)
  })
  await t.test('R1-04 three ready nodes cannot exceed the configured concurrency ceiling', async () => {
    const e = await create(await definition(['A', 'B', 'C'], [], { A: { delayMs: 250 }, B: { delayMs: 250 }, C: { delayMs: 100 } }))
    const db = await finished(e)
    const timeline = db.attempts.flatMap(a => [{ at: a.started_at.getTime(), delta: 1 }, { at: a.completed_at.getTime(), delta: -1 }]).sort((a, b) => a.at - b.at || a.delta - b.delta)
    let active = 0, peak = 0
    for (const event of timeline) { active += event.delta; peak = Math.max(peak, active) }
    assert.equal(peak, 2); assert.equal(db.attempts.length, 3)
    assert.ok(worker.messages.filter(m => m.executionId === e.executionId && m.event === 'fake.start').every(m => m.active <= 2))
  })
  await t.test('R1-04 dependency orders without values; reference imposes no execution gate', async () => {
    const e = await create(await definition(['A', 'B', 'C'], [['A', 'B', 'dependency'], ['A', 'C', 'reference']], { A: { delayMs: 400 } }))
    const db = await finished(e), byId = Object.fromEntries(db.nodes.map(n => [n.node_id, db.attempts.find(a => a.node_run_id === n.payload.id)]))
    assert.deepEqual(byId.B.inputs, {}); assert.deepEqual(byId.C.inputs, {})
    assert.ok(byId.B.started_at >= byId.A.completed_at); assert.ok(byId.C.completed_at < byId.A.completed_at)
  })
  await t.test('R1-05 HTTP detail/nodes/logs match durable state and ordered safe events', async () => {
    const db = await evidence(serial), result = await detail(serial)
    assert.equal(result.execution.status, db.execution.status); assert.equal(result.nodes.length, 3); assert.ok(result.nodes.every(n => n.status === 'succeeded'))
    const logs = expectStatus(await request(base, `${serial.pollUrl}/logs?limit=100`, { actor: actors.owner }), 200).items
    assert.equal(logs.at(-1).type, 'queued'); assert.equal(logs[0].type, 'completed')
    assert.equal(logs.filter(e => e.type === 'node_dispatch_intent').length, 3); assert.equal(logs.filter(e => e.type === 'node_succeeded').length, 3)
    for (let i = 1; i < logs.length; i++) assert.ok(logs[i - 1].occurredAt >= logs[i].occurredAt)
    assert.ok(logs.every(e => Object.keys(e).sort().join(',') === 'id,occurredAt,type'))
    assert.doesNotMatch(JSON.stringify({ result, logs }), /providerKey|apiKey|Bearer\s|sk-[a-z0-9]{8,}/i)
    t.diagnostic(`serial execution=${serial.executionId}; HTTP nodes A/B/C=succeeded; C.outputs.text=ABC; logs=${logs.length}`)
  })
  await t.test('R1-06 definitive Fake failure safely terminates and never dispatches downstream', async () => {
    const e = await create(await definition(['Fail', 'Downstream'], [['Fail', 'Downstream']], { Fail: { fail: true } }))
    const db = await finished(e, 'failed')
    assert.equal(db.attempts.length, 1); assert.equal(db.attempts[0].error_class, 'definitive'); assert.equal(db.nodes.find(n => n.node_id === 'Fail').status, 'failed'); assert.equal(db.nodes.find(n => n.node_id === 'Downstream').status, 'cancelled')
    const nodes = expectStatus(await request(base, `${e.pollUrl}/nodes`, { actor: actors.viewer }), 200).items
    assert.equal(nodes.find(n => n.nodeId === 'Fail').error, 'definitive')
    assert.equal(worker.messages.filter(m => m.executionId === e.executionId && m.label === 'Downstream').length, 0)
  })
  await t.test('R1-06 running HTTP cancellation preserves successful history and stops new nodes', async () => {
    const e = await create(await definition(['Done', 'Hold', 'Never'], [['Done', 'Hold'], ['Hold', 'Never']], { Hold: { delayMs: 10000 } }))
    await bounded(async () => (await detail(e)).nodes.find(n => n.nodeId === 'Hold')?.status === 'running', 'running cancellation checkpoint', () => diagnostics(e))
    const result = expectStatus(await cancel(e), 202); assert.equal(result.cancelRequested, true)
    const db = await finished(e, 'cancelled')
    assert.ok(db.job.cancel_requested_at); assert.equal(db.nodes.find(n => n.node_id === 'Done').status, 'succeeded'); assert.equal(db.attempts.length, 2)
    assert.deepEqual(db.attempts.find(a => a.state === 'succeeded').outputs, { text: 'Done' })
    assert.equal(worker.messages.filter(m => m.executionId === e.executionId && m.event === 'fake.start' && m.label === 'Never').length, 0)
    const logs = expectStatus(await request(base, `${e.pollUrl}/logs`, { actor: actors.owner }), 200).items
    assert.ok(logs.some(l => l.type === 'cancel_requested')); assert.equal(logs[0].type, 'cancelled')
  })
  await t.test('R1-07 cross-project Execution/NodeRun/log queries deny even a member of both projects', async () => {
    for (const suffix of ['', '/nodes', '/logs']) expectStatus(await request(base, `/api/v1/projects/${otherProjectId}/workflows/executions/${single.executionId}${suffix}`, { actor: actors.owner }), 404)
  })
  await t.test('R1-07 Admin/Viewer summaries omit sensitive snapshots and node output values', async () => {
    for (const role of ['admin', 'viewer']) {
      const d = await detail(serial, actors[role]); assert.equal(Object.hasOwn(d, 'definition'), false); assert.equal(Object.hasOwn(d, 'context'), false)
      const nodes = expectStatus(await request(base, `${serial.pollUrl}/nodes`, { actor: actors[role] }), 200).items
      assert.ok(nodes.every(n => !Object.hasOwn(n, 'outputs')))
    }
    const editorNodes = expectStatus(await request(base, `${serial.pollUrl}/nodes`, { actor: actors.editor }), 200).items
    assert.deepEqual(editorNodes.find(n => n.nodeId === 'C').outputs, { text: 'ABC' })
  })
  async function asset(targetProject) {
    const at = new Date().toISOString(), assetId = randomUUID(), versionId = randomUUID(), specificationId = randomUUID()
    await repos.assets.save(targetProject, { id: assetId, projectId: targetProject, name: 'R1 fixture', description: '', tags: [], deletedAt: null, type: 'image', specificationId, currentVersionId: versionId, source: { kind: 'manual' }, revision: 1, createdAt: at, updatedAt: at })
    await repos.assetSpecifications.save(targetProject, { id: specificationId, projectId: targetProject, assetId, revision: 1 })
    await repos.assets.saveVersion(targetProject, { id: versionId, projectId: targetProject, assetId, versionNumber: 1, parentVersionId: null, restoredFromVersionId: null, specificationSnapshot: {}, material: { id: randomUUID(), uri: 'local://r1-fixture', mediaType: 'image/png', mock: true }, actualMetadata: {}, source: { kind: 'manual' }, changeNote: '', createdAt: at })
    return { assetId, versionId }
  }
  await t.test('R1-02/R1-07 fixed AssetVersion passes validation; cross-project/latest references fail', async () => {
    const d = await definition(['Asset']), local = await asset(projectId), foreign = await asset(otherProjectId)
    const binding = value => [{ nodeId: 'Asset', portId: 'asset', ...value }]
    for (const invalid of [foreign, { ...local, versionId: 'latest' }]) {
      const rejected = await request(base, route, { method: 'POST', actor: actors.owner, body: { ...bodyFor(d), inputs: binding(invalid) } })
      expectStatus(rejected, 422); assert.equal(rejected.error.code, 'INVALID_ASSET_REFERENCE')
    }
    const e = await create(d, actors.owner, { inputs: binding(local) }), db = await finished(e)
    assert.equal(db.attempts[0].inputs.asset, local.versionId)
    const snapshot = (await pool.query('SELECT payload FROM workflow_execution_snapshots WHERE execution_id=$1', [e.executionId])).rows[0].payload
    assert.deepEqual(snapshot.inputAssetVersionRefs, [local])
  })
  await t.test('R1-08 test injection rejects production/development; all nine production nodes stay disabled', () => {
    for (const environment of ['production', 'development', undefined]) assert.throws(() => fakeRuntime(environment), /explicit test/)
    for (const environment of ['production', 'development']) assert.throws(() => createForgeApi({ ...config, environment }, undefined, { registry }), /environment=test/)
    assert.equal(workflowNodeRegistry.manifests.length, 9)
    assert.ok(workflowNodeRegistry.manifests.every(m => !m.executable && m.availability === 'unsupported' && m.executorId === null))
    const rejected = spawnSync(process.execPath, ['--experimental-strip-types', fileURLToPath(launcher)], { env: { PATH: process.env.PATH, NODE_ENV: 'production' }, encoding: 'utf8', timeout: 5000 })
    assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /explicit isolated test/)
  })
  await t.test('R1-08 ordinary HTTP API cannot select Fake Registry/Executor via request parameters', async () => {
    const production = launch('production-api', databaseUrl); children.push(production)
    const ready = await production.ready(), productionBase = `http://127.0.0.1:${ready.port}`
    const d = { id: randomUUID(), projectId, revision: 1, name: 'Production disabled', createdAt: new Date().toISOString(), nodes: [{ id: 'text', type: 'asset.text@1', parameters: { text: 'safe' } }], edges: [] }
    await repos.workflows.saveDefinition(projectId, d, null)
    const denied = await request(productionBase, `${route}?executor=fake&registry=fake`, { method: 'POST', actor: actors.owner, body: bodyFor(d) })
    expectStatus(denied, 503); assert.equal(denied.error.code, 'UNSUPPORTED_NODE_CAPABILITY')
    for (const field of ['executor', 'registry', 'fake']) expectStatus(await request(productionBase, route, { method: 'POST', actor: actors.owner, body: { ...bodyFor(d), [field]: 'fake' } }), 400)
    assert.equal((await pool.query('SELECT 1 FROM workflow_executions WHERE workflow_definition_id=$1', [d.id])).rowCount, 0)
    for (const path of ['/__test', '/scripts/lib/p09-b05-r1-process.mjs', '/api/ai/text']) assert.equal((await fetch(`${productionBase}${path}`, { signal: AbortSignal.timeout(5000) })).status, 404)
  })
  await t.test('R1-09 all children shut down cleanly with zero provider HTTP calls', async () => {
    for (const child of children) await child.stop()
    assert.equal((await pool.query('SELECT count(*)::int n FROM server_agent_jobs')).rows[0].n, 0)
    assert.equal((await pool.query("SELECT count(*)::int n FROM server_workflow_jobs WHERE state IN ('queued','running')")).rows[0].n, 0)
  })
})
