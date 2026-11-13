// Dedicated fault suite: intentionally outside scripts/*.test.mjs and test:postgres.
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { fork, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createPostgresPool, createPostgresRepositories, migratePostgres } from '../server/src/persistence/postgres.ts'
import { fakeRuntime, origin } from './lib/p09-b05-r1-fixture.mjs'
import { workflowNodeRegistry } from '../src/infrastructure/repository/workflow-node-registry.ts'

const launcher = new URL('./lib/p09-b05-r1-process.mjs', import.meta.url)
const dbPattern = /^forge_r2_[a-f0-9]{32}$/
async function bounded(check, label, diagnostic = async () => ({}), ms = 15000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await delay(20) }
  throw new Error(`${label} timed out: ${JSON.stringify(await diagnostic())}`)
}
async function http(base, path, { actor, method = 'GET', body } = {}) {
  const response = await fetch(`${base}${path}`, { method, signal: AbortSignal.timeout(5000), headers: { origin, ...(actor ? { cookie: actor.cookie, 'x-csrf-token': actor.csrfToken } : {}), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const value = await response.json()
  return { status: response.status, ...value, headers: response.headers }
}
function expect(response, status) { assert.equal(response.status, status, JSON.stringify(response.error)); return response.data }

test('P09-B05-R2 independent OS Workers, fenced leases and crash recovery', { timeout: 300000 }, async t => {
  let fileEnv = {}
  try { fileEnv = parseEnv(await readFile(new URL('../.env.postgres', import.meta.url), 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const connection = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST
  assert.ok(connection, 'R2 requires DATABASE_URL_TEST and never skips')
  const url = new URL(connection)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === '54330' && url.pathname === '/forge_ai_test', 'R2 only accepts the local test cluster')
  const database = `forge_r2_${randomUUID().replaceAll('-', '')}`, admin = createPostgresPool(connection, { max: 2 })
  let owned = false, pool, apiPid, postgresVersion, evidenceReady = false
  const children = new Set(), records = [], signalEvidence = []
  t.after(async () => {
    const stops = await Promise.allSettled([...children].map(child => child.stop()))
    try {
      if (pool && evidenceReady) {
        const forbidden = (await pool.query("SELECT count(*)::int n FROM r2_test.evidence WHERE event='outbound.blocked'")).rows[0].n
        assert.equal(forbidden, 0)
        assert.equal((await pool.query('SELECT count(*)::int n FROM server_agent_jobs')).rows[0].n, 0)
      }
    } finally {
      await pool?.end()
      try {
        if (owned) {
          assert.match(database, dbPattern)
          await admin.query(`DROP DATABASE "${database}"`)
          assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount, 0)
          t.diagnostic(`cleanup: ${database} dropped; all ${children.size} owned children exited`)
        }
      } finally { await admin.end() }
    }
    if (process.env.FORGE_R2_EVIDENCE_PATH) await writeFile(process.env.FORGE_R2_EVIDENCE_PATH, JSON.stringify({ database, cleaned: true, apiPid, postgresVersion, leaseSeconds: 1, heartbeatMs: 100, concurrency: 2, outboundHttpAttempts: 0, records, signals: signalEvidence }, null, 2) + '\n')
    for (const stop of stops) if (stop.status === 'rejected') throw stop.reason
  })
  try { await admin.query('SELECT 1') } catch {
    const started = spawnSync(process.execPath, ['scripts/postgres.mjs', 'test-up'], { cwd: new URL('..', import.meta.url), timeout: 30000, encoding: 'utf8' })
    assert.equal(started.status, 0, 'npm run db:test:up must succeed')
    await bounded(async () => { try { await admin.query('SELECT 1'); return true } catch { return false } }, 'PostgreSQL readiness')
  }
  await admin.query(`CREATE DATABASE "${database}"`); owned = true; url.pathname = `/${database}`
  pool = createPostgresPool(url.toString(), { max: 8 })
  await migratePostgres(pool)
  postgresVersion = (await pool.query('SHOW server_version')).rows[0].server_version
  // Test-only durable evidence. No production migrations or business-table mutations.
  await pool.query('CREATE SCHEMA r2_test')
  await pool.query('CREATE TABLE r2_test.evidence(seq bigserial PRIMARY KEY,at timestamptz NOT NULL DEFAULT clock_timestamp(),worker_id text NOT NULL,pid integer NOT NULL,event text NOT NULL,job_id text,execution_id text,node_id text,data jsonb NOT NULL)')
  evidenceReady = true
  const repos = createPostgresRepositories(pool), { registry, manifest } = fakeRuntime('test')
  function launch(mode, barriers = []) {
    const nonce = randomUUID()
    const processChild = fork(launcher, [], { env: { PATH: process.env.PATH, NODE_ENV: 'test', FORGE_R2_TEST: '1', NODE_NO_WARNINGS: '1' }, execArgv: ['--experimental-strip-types'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    const child = { process: processChild, nonce, mode, messages: [], logs: '', exit: null, killed: false }
    children.add(child)
    processChild.on('message', message => child.messages.push(message))
    processChild.on('exit', (code, signal) => { child.exit = { code, signal } })
    processChild.on('error', error => { child.error = error.name })
    for (const stream of [processChild.stdout, processChild.stderr]) stream.on('data', data => { child.logs = (child.logs + data).slice(-6000) })
    processChild.send({ mode, environment: 'test', databaseUrl: url.toString(), nonce, barriers })
    const diagnostic = () => ({ mode, pid: processChild.pid, exit: child.exit, messages: child.messages.slice(-12), logs: child.logs })
    child.wait = predicate => bounded(() => {
      const found = child.messages.find(predicate)
      if (found) return found
      if (child.exit || child.error || child.messages.some(m => m.event === 'startup.error')) throw new Error(`Worker exited: ${JSON.stringify(diagnostic())}`)
      return false
    }, 'child checkpoint', diagnostic)
    child.ready = async () => {
      const ready = await child.wait(m => m.event === 'ready')
      assert.equal(ready.nonce, nonce); assert.equal(ready.pid, processChild.pid)
      child.workerId = ready.workerId
      return ready
    }
    child.release = async (point, nodeId) => {
      const held = await child.wait(m => m.event === 'checkpoint' && m.point === point && (!nodeId || m.nodeId === nodeId))
      processChild.send({ command: 'release', token: held.token, nonce })
      return held
    }
    child.signal = async signal => {
      assert.ok(children.has(child) && !child.exit && processChild.exitCode === null && processChild.signalCode === null, 'Only a live child created by this run may be signalled')
      const ready = await child.ready()
      assert.equal(ready.nonce, nonce); assert.equal(ready.pid, processChild.pid)
      signalEvidence.push({ pid: processChild.pid, workerId: child.workerId, signal, nonce, at: new Date().toISOString() })
      assert.equal(processChild.kill(signal), true)
      await bounded(() => child.exit, `${signal} exit`, diagnostic, 8000)
      if (signal === 'SIGKILL') { child.killed = true; assert.deepEqual(child.exit, { code: null, signal: 'SIGKILL' }) }
      else assert.deepEqual(child.exit, { code: 0, signal: null })
    }
    child.stop = async () => {
      if (!child.exit) {
        processChild.kill('SIGTERM')
        try { await bounded(() => child.exit, 'child shutdown', diagnostic, 8000) }
        catch (error) { processChild.kill('SIGKILL'); await bounded(() => child.exit, 'forced cleanup', diagnostic, 3000); throw error }
      }
      if (child.killed) assert.deepEqual(child.exit, { code: null, signal: 'SIGKILL' })
      else {
        assert.deepEqual(child.exit, { code: 0, signal: null })
        const stopped = child.messages.find(m => m.event === 'stopped'); assert.ok(stopped); assert.equal(stopped.networkAttempts, 0)
      }
    }
    child.staleWrites = async jobId => {
      const requestId = randomUUID(); processChild.send({ command: 'stale-writes', nonce, requestId, jobId })
      const reply = await child.wait(m => m.event === 'reply' && m.requestId === requestId)
      assert.equal(reply.error, undefined)
      assert.equal(reply.results.length, 6)
      for (const result of reply.results) { assert.equal(result.rejected, true, result.operation); assert.equal(result.classification, 'STALE_LEASE', result.operation) }
      return reply.results
    }
    return child
  }
  const api = launch('api'), apiReady = await api.ready(), base = `http://127.0.0.1:${apiReady.port}`
  apiPid = api.process.pid
  expect(await http(base, '/api/v1/health'), 200)
  const registration = await http(base, '/api/v1/auth/register', { method: 'POST', body: { email: `r2-${randomUUID()}@example.test`, password: 'R2-Isolated-Password-42!', displayName: 'R2 test owner' } })
  const user = expect(registration, 201), actor = { ...user, cookie: registration.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') }
  // A project per scenario also avoids the existing per-actor/project start limiter.
  async function execution(ids = ['A'], edges = [], behavior = {}) {
    const project = expect(await http(base, '/api/v1/projects', { method: 'POST', actor, body: { name: 'R2 isolated scenario' } }), 201)
    const projectId = project.project?.id ?? project.id
    const definition = { id: randomUUID(), projectId, revision: 1, schemaVersion: 2, name: 'R2 fake DAG', createdAt: new Date().toISOString(), nodes: ids.map(id => ({ id, type: manifest.typeId, parameters: { label: id, ...behavior[id] }, nodeSchemaVersion: 1, registryVersion: manifest.registryVersion, inputs: manifest.inputs, outputs: manifest.outputs })), edges: edges.map(([from, to], i) => ({ id: `e${i}`, relationType: 'data', from: { nodeId: from, portId: 'text' }, to: { nodeId: to, portId: 'in' } })) }
    await repos.workflows.saveDefinition(projectId, definition, null, { schemaVersion: 2, registry })
    return { ...expect(await http(base, `/api/v1/projects/${projectId}/workflows/executions`, { method: 'POST', actor, body: { definitionId: definition.id, definitionRevision: 1, scope: { kind: 'all', nodeIds: [] }, inputs: [], modelOverrides: [] } }), 202), projectId, nodeIds: ids }
  }
  async function pair(subtest, a = [], b = []) {
    const A = launch('worker', [{ point: 'before.recover' }, ...a]), B = launch('worker', [{ point: 'before.recover' }, ...b])
    subtest.after(async () => { const results = await Promise.allSettled([A.stop(), B.stop()]); for (const r of results) if (r.status === 'rejected') throw r.reason })
    const ready = await Promise.all([A.ready(), B.ready()])
    assert.equal(new Set([process.pid, api.process.pid, ...ready.map(r => r.pid)]).size, 4)
    assert.notEqual(ready[0].workerId, ready[1].workerId)
    const identities = await Promise.all([A.wait(m => m.event === 'worker.identity'), B.wait(m => m.event === 'worker.identity')])
    assert.notEqual(identities[0].backendPid, identities[1].backendPid)
    A.backendPid = identities[0].backendPid; B.backendPid = identities[1].backendPid
    return { A, B }
  }
  const detail = async e => expect(await http(base, e.pollUrl, { actor }), 200)
  async function read(e) {
    const job = (await pool.query('SELECT *,lease_expires_at<=clock_timestamp() expired FROM server_workflow_jobs WHERE id=$1', [e.jobId])).rows[0]
    const execution = (await pool.query('SELECT status,revision,payload FROM workflow_executions WHERE id=$1', [e.executionId])).rows[0]
    const run = (await pool.query('SELECT status,payload FROM task_runs WHERE id=$1', [e.taskRunId])).rows[0]
    const nodes = (await pool.query('SELECT id,node_id,status,payload FROM workflow_node_runs WHERE execution_id=$1 ORDER BY node_id', [e.executionId])).rows
    const attempts = (await pool.query('SELECT * FROM workflow_node_attempts WHERE execution_id=$1 ORDER BY node_run_id,attempt', [e.executionId])).rows
    const calls = (await pool.query("SELECT worker_id,pid,node_id,data,at FROM r2_test.evidence WHERE execution_id=$1 AND event='executor.enter' ORDER BY seq", [e.executionId])).rows
    return { job, execution, run, nodes, attempts, calls }
  }
  const fingerprint = db => ({ job: { state: db.job.state, owner: db.job.lease_owner, fence: db.job.fencing_token, attempt: db.job.attempt, recovery: db.job.recovery_state, cancel: db.job.cancel_requested_at }, execution: db.execution, run: db.run, nodes: db.nodes, attempts: db.attempts, calls: db.calls })
  const diagnostic = async e => ({ ...(await read(e)), workers: [...children].filter(c => !c.exit).map(c => ({ pid: c.process.pid, workerId: c.workerId, messages: c.messages.slice(-5), logs: c.logs })) })
  async function finished(e, expected) {
    const d = await bounded(async () => { const d = await detail(e); return ['succeeded', 'failed', 'cancelled', 'paused'].includes(d.execution.status) ? d : false }, 'HTTP recovered state', () => diagnostic(e))
    assert.equal(d.execution.status, expected)
    const db = await read(e)
    assert.equal(db.execution.status, expected); assert.equal(db.run.status, expected); assert.equal(db.job.state, expected === 'succeeded' ? 'completed' : expected === 'paused' ? 'outcome_unknown' : expected)
    assert.equal(db.job.lease_owner, null); assert.equal(db.job.lease_expires_at, null)
    assert.equal(db.nodes.length, e.nodeIds.length); assert.equal(new Set(db.nodes.map(n => n.id)).size, e.nodeIds.length)
    assert.equal(new Set(db.attempts.map(a => `${a.node_run_id}:${a.attempt}`)).size, db.attempts.length)
    assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_executions WHERE project_id=$1', [e.projectId])).rows[0].n, 1)
    const queried = expect(await http(base, `${e.pollUrl}/nodes?limit=100`, { actor }), 200).items
    assert.deepEqual(queried.map(n => [n.nodeId, n.status]).sort(), db.nodes.map(n => [n.node_id, n.status]).sort())
    const events = expect(await http(base, `${e.pollUrl}/logs?limit=100`, { actor }), 200).items
    assert.equal(events[0].type, db.job.state); assert.equal(events.at(-1).type, 'queued')
    return db
  }
  async function expired(e) { return bounded(async () => { const db = await read(e); return db.job.expired ? db : false }, 'actual PostgreSQL lease expiration', () => diagnostic(e), 5000) }
  async function cancel(e) { const d = await detail(e); return http(base, `${e.pollUrl}/cancel`, { method: 'POST', actor, body: { expectedRevision: d.revision } }) }
  async function noReplay(e, child) {
    const before = fingerprint(await read(e)), start = child.messages.filter(m => m.event === 'poll.done').length
    await bounded(() => child.messages.filter(m => m.event === 'poll.done').length >= start + 3, 'three actual recovery/claim cycles', () => diagnostic(e))
    assert.deepEqual(fingerprint(await read(e)), before)
  }
  async function capture(scenario, e, workers, before) {
    const db = await read(e)
    if (before) assert.deepEqual(db.nodes.map(n => n.id), before.nodes.map(n => n.id), 'Recovery preserves original NodeRun identities')
    assert.equal((await pool.query('SELECT count(*)::int n FROM server_workflow_jobs WHERE project_id=$1', [e.projectId])).rows[0].n, 1)
    const reportedCalls = [workers.A, workers.B].flatMap(c => c.messages).filter(m => m.event === 'fake.start' && m.executionId === e.executionId)
    assert.equal(reportedCalls.length, db.calls.length, 'Durable invocation count must match actual Fake entry messages')
    for (const call of db.calls) assert.ok(reportedCalls.some(m => m.pid === call.pid && m.nodeRunId === call.data.nodeRunId))
    const controls = (await pool.query("SELECT worker_id,pid,at,event,data FROM r2_test.evidence WHERE execution_id=$1 AND event IN ('stale.results','renew.result') ORDER BY seq", [e.executionId])).rows
    const events = (await pool.query('SELECT event_type,occurred_at,payload FROM server_workflow_job_events WHERE job_id=$1 ORDER BY occurred_at,id', [e.jobId])).rows
    const claims = (await pool.query("SELECT worker_id,pid,at,data FROM r2_test.evidence WHERE event='claim.result' AND (job_id=$1 OR worker_id=ANY($2::text[])) ORDER BY seq", [e.jobId, [workers.A.workerId, workers.B.workerId]])).rows
    const concise = value => ({ job: { state: value.job.state, attempt: value.job.attempt, owner: value.job.lease_owner, fencing: value.job.fencing_token, cancelRequested: Boolean(value.job.cancel_requested_at), leaseExpiresAt: value.job.lease_expires_at, expired: value.job.expired }, execution: value.execution.status, taskRun: value.run.status, nodes: value.nodes.map(n => ({ id: n.id, nodeId: n.node_id, state: n.status })), attempts: value.attempts.map(a => ({ nodeRunId: a.node_run_id, attempt: a.attempt, state: a.state, fence: a.fencing_token, outputs: a.outputs })), calls: value.calls.map(c => ({ nodeId: c.node_id, workerId: c.worker_id, pid: c.pid })) })
    const entry = { scenario, executionId: e.executionId, jobId: e.jobId, taskRunId: e.taskRunId, workers: [workers.A, workers.B].map(c => ({ pid: c.process.pid, workerId: c.workerId, backendPid: c.backendPid })), ...(before ? { before: concise(before) } : {}), after: concise(db), claims, controls, events }
    records.push(entry)
    t.diagnostic(JSON.stringify({ scenario, jobId: e.jobId, workers: entry.workers, before: entry.before?.job, after: entry.after.job, execution: db.execution.status, calls: entry.after.calls }))
  }

  for (let round = 1; round <= 5; round++) await t.test(`R2-02 claim contention round ${round}: one valid owner and one invocation`, async st => {
    const e = await execution(), workers = await pair(st, [{ point: 'before.claim' }, { point: 'before.begin' }], [{ point: 'before.claim' }, { point: 'before.begin' }]), { A, B } = workers
    await Promise.all([A.release('before.recover'), B.release('before.recover')])
    await Promise.all([A.wait(m => m.event === 'checkpoint' && m.point === 'before.claim'), B.wait(m => m.event === 'checkpoint' && m.point === 'before.claim')])
    await Promise.all([A.release('before.claim'), B.release('before.claim')])
    const held = await bounded(() => [A, B].flatMap(c => c.messages.filter(m => m.event === 'checkpoint' && m.point === 'before.begin').map(m => ({ child: c, message: m })))[0], 'claim winner', () => diagnostic(e))
    const loser = held.child === A ? B : A
    await loser.wait(m => m.event === 'claim.result' && !m.claimed)
    const before = await read(e)
    assert.equal(before.job.lease_owner, held.child.workerId); assert.equal(before.job.expired, false); assert.equal(Number(before.job.fencing_token), 1); assert.equal(before.attempts.length, 0)
    assert.equal([A, B].flatMap(c => c.messages).filter(m => m.event === 'claim.result' && m.claimed).length, 1)
    await held.child.release('before.begin')
    const db = await finished(e, 'succeeded'); assert.equal(db.calls.length, 1); assert.equal(db.calls[0].worker_id, held.child.workerId); assert.equal(db.attempts.length, 1)
    await noReplay(e, loser); await capture(`claim-${round}`, e, workers, before)
  })
  await t.test('R2-03 normal renewal stays owned beyond original TTL and excludes contender', async st => {
    const e = await execution(), workers = await pair(st, [{ point: 'executor.running' }]), { A, B } = workers
    await A.release('before.recover'); const checkpoint = await A.wait(m => m.event === 'checkpoint' && m.point === 'executor.running')
    const firstExpiry = new Date(checkpoint.leaseExpiresAt)
    await B.release('before.recover')
    await bounded(async () => { const row = (await pool.query('SELECT clock_timestamp()>$1::timestamptz past,lease_expires_at>$1::timestamptz renewed FROM server_workflow_jobs WHERE id=$2', [firstExpiry, e.jobId])).rows[0]; return row.past && row.renewed }, 'renewal beyond original lease', () => diagnostic(e))
    const before = await read(e); assert.equal(before.job.expired, false); assert.equal(before.job.lease_owner, A.workerId); assert.equal(Number(before.job.fencing_token), 1)
    assert.ok(A.messages.some(m => m.event === 'renew.result' && m.valid)); assert.ok(B.messages.some(m => m.event === 'claim.result' && !m.claimed)); assert.equal(B.messages.filter(m => m.event === 'claim.result' && m.claimed).length, 0)
    await A.release('executor.running'); assert.equal((await finished(e, 'succeeded')).calls.length, 1); await capture('renewal', e, workers, before)
  })
  for (const target of ['failed', 'cancelled']) await t.test(`R2-03/R2-05 expired owner cannot overwrite successor ${target}`, async st => {
    const e = await execution(['A'], [], target === 'failed' ? { A: { fail: true } } : {}), workers = await pair(st, [{ point: 'before.begin' }, { point: 'before.renew' }], [{ point: 'before.begin' }]), { A, B } = workers
    await A.release('before.recover'); await A.wait(m => m.event === 'checkpoint' && m.point === 'before.begin'); await A.wait(m => m.event === 'checkpoint' && m.point === 'before.renew')
    const before = await expired(e)
    const expiredState = fingerprint(await read(e)); await A.staleWrites(e.jobId); assert.deepEqual(fingerprint(await read(e)), expiredState)
    await B.release('before.recover'); await B.wait(m => m.event === 'checkpoint' && m.point === 'before.begin')
    const owned = await read(e); assert.equal(owned.job.lease_owner, B.workerId); assert.equal(Number(owned.job.fencing_token), 2); assert.equal(owned.job.expired, false)
    const current = fingerprint(owned); await A.staleWrites(e.jobId); assert.deepEqual(fingerprint(await read(e)), current)
    if (target === 'cancelled') expect(await cancel(e), 202)
    await B.release('before.begin'); await finished(e, target)
    const final = fingerprint(await read(e)); await A.staleWrites(e.jobId); assert.deepEqual(fingerprint(await read(e)), final)
    await Promise.all([A.release('before.begin'), A.release('before.renew')]); await noReplay(e, A)
    assert.equal((await read(e)).calls.filter(c => c.worker_id === A.workerId).length, 0)
    await capture(`fencing-${target}`, e, workers, before)
  })

  const cases = [
    { id: 'C1', point: 'before.claim', expected: 'succeeded', calls: 1, attempts: 1, fence: 1 },
    { id: 'C2', point: 'after.claim', expected: 'succeeded', calls: 1, attempts: 1, fence: 2 },
    { id: 'C3', point: 'after.begin', expected: 'paused', calls: 0, attempts: 1, fence: 1 },
    { id: 'C4', point: 'executor.running', expected: 'paused', calls: 1, attempts: 1, fence: 1, behavior: { A: { delayMs: 10000 } } },
    { id: 'C5-unstaged', point: 'executor.returned', expected: 'paused', calls: 1, attempts: 1, fence: 1 },
    { id: 'C5', point: 'before.commit', expected: 'succeeded', calls: 1, attempts: 1, fence: 2 },
    { id: 'C6', point: 'after.commit', nodeId: 'A', expected: 'succeeded', calls: 2, attempts: 2, fence: 2, ids: ['A', 'B'], edges: [['A', 'B']] },
    { id: 'C7', point: 'before.finalize', expected: 'succeeded', calls: 1, attempts: 1, fence: 2 },
    { id: 'C8', point: 'executor.running', nodeId: 'Hold', expected: 'paused', calls: 2, attempts: 2, fence: 1, ids: ['Done', 'Hold', 'Never'], edges: [['Done', 'Hold'], ['Hold', 'Never']], behavior: { Hold: { delayMs: 10000 } }, cancel: true },
  ]
  for (const scenario of cases) await t.test(`R2-04 ${scenario.id} SIGKILL at ${scenario.point}`, async st => {
    const e = await execution(scenario.ids, scenario.edges, scenario.behavior), workers = await pair(st, [{ point: scenario.point, ...(scenario.nodeId ? { nodeId: scenario.nodeId } : {}) }]), { A, B } = workers
    await A.release('before.recover'); await A.wait(m => m.event === 'checkpoint' && m.point === scenario.point && (!scenario.nodeId || m.nodeId === scenario.nodeId))
    if (scenario.cancel) expect(await cancel(e), 202)
    const before = await read(e)
    if (scenario.id === 'C3') { assert.equal(before.attempts[0].state, 'running'); assert.equal(before.calls.length, 0) }
    if (scenario.id === 'C5') { assert.ok(A.messages.some(m => m.event === 'executor.return')); assert.equal(before.attempts[0].outputs, null) }
    await A.signal('SIGKILL')
    if (scenario.id !== 'C1') await expired(e)
    await B.release('before.recover')
    const db = await finished(e, scenario.expected)
    assert.equal(db.calls.length, scenario.calls); assert.equal(db.attempts.length, scenario.attempts); assert.equal(Number(db.job.fencing_token), scenario.fence)
    const counts = Object.values(Object.groupBy(db.calls, c => c.node_id)).map(calls => calls.length); assert.ok(counts.every(n => n === 1))
    for (const successful of before.attempts.filter(a => a.state === 'succeeded')) assert.deepEqual(db.attempts.find(a => a.node_run_id === successful.node_run_id), successful)
    if (scenario.expected === 'paused') { assert.ok(db.attempts.some(a => a.state === 'outcome_unknown')); assert.equal(db.calls.filter(c => c.worker_id === B.workerId).length, 0) }
    if (scenario.cancel) { assert.ok(db.job.cancel_requested_at); assert.equal(db.nodes.find(n => n.node_id === 'Never').status, 'pending'); assert.equal(db.nodes.find(n => n.node_id === 'Done').status, 'succeeded') }
    await noReplay(e, B); await capture(scenario.id, e, workers, before)
  })
  for (const safe of [false, true]) await t.test(`R2-07 diamond crash with ${safe ? 'committed B/C checkpoint' : 'unresolved C dispatch'}`, async st => {
    const e = await execution(['A', 'B', 'C', 'D'], [['A', 'B'], ['A', 'C'], ['B', 'D'], ['C', 'D']], { B: { delayMs: 100 }, C: { delayMs: safe ? 100 : 10000 } })
    const rules = safe ? [{ point: 'after.commit', nodeId: 'B' }, { point: 'after.commit', nodeId: 'C' }] : [{ point: 'executor.running', nodeId: 'C' }]
    const workers = await pair(st, rules), { A, B } = workers
    await A.release('before.recover')
    if (safe) await Promise.all(['B', 'C'].map(nodeId => A.wait(m => m.event === 'checkpoint' && m.point === 'after.commit' && m.nodeId === nodeId)))
    else { await A.wait(m => m.event === 'checkpoint' && m.point === 'executor.running' && m.nodeId === 'C'); await bounded(async () => (await read(e)).nodes.find(n => n.node_id === 'B').status === 'succeeded', 'parallel B commit', () => diagnostic(e)) }
    const before = await read(e); assert.equal(before.nodes.find(n => n.node_id === 'D').status, 'pending'); assert.equal(before.calls.length, 3)
    assert.ok(before.calls.every(c => c.data.active <= 2)); assert.equal(Math.max(...before.calls.map(c => c.data.active)), 2)
    await A.signal('SIGKILL'); await expired(e); await B.release('before.recover')
    const db = await finished(e, safe ? 'succeeded' : 'paused')
    for (const committed of before.attempts.filter(a => a.state === 'succeeded')) assert.deepEqual(db.attempts.find(a => a.node_run_id === committed.node_run_id), committed)
    assert.equal(db.calls.length, safe ? 4 : 3); assert.ok(Object.values(Object.groupBy(db.calls, c => c.node_id)).every(calls => calls.length === 1))
    assert.equal(db.calls.filter(c => c.node_id === 'D').length, safe ? 1 : 0)
    if (safe) { const d = db.nodes.find(n => n.node_id === 'D'); assert.deepEqual(db.attempts.find(a => a.node_run_id === d.id).inputs, { in: ['AB', 'AC'] }) }
    await noReplay(e, B); await capture(safe ? 'diamond-safe' : 'diamond-unknown', e, workers, before)
  })
  for (let round = 1; round <= 3; round++) await t.test(`R2-08 HTTP cancel races expired-lease recovery round ${round}`, async st => {
    const e = await execution(['Done', 'Never'], [['Done', 'Never']]), workers = await pair(st, [{ point: 'after.commit', nodeId: 'Done' }], [{ point: 'before.begin' }]), { A, B } = workers
    await A.release('before.recover'); await A.wait(m => m.event === 'checkpoint' && m.point === 'after.commit')
    const before = await read(e); await A.signal('SIGKILL'); await expired(e)
    const [response] = await Promise.all([cancel(e), B.release('before.recover')]); assert.ok([200, 202].includes(response.status), JSON.stringify(response.error))
    await bounded(async () => {
      const db = await read(e)
      if (db.job.state === 'cancelled') return true
      const checkpoint = B.messages.find(m => m.event === 'checkpoint' && m.point === 'before.begin')
      if (checkpoint) { B.process.send({ command: 'release', token: checkpoint.token, nonce: B.nonce }); return true }
      return false
    }, 'cancel/recover checkpoint', () => diagnostic(e))
    const db = await finished(e, 'cancelled'); assert.ok(db.job.cancel_requested_at); assert.equal(db.calls.length, 1); assert.equal(db.attempts.length, 1); assert.equal(db.nodes.find(n => n.node_id === 'Done').status, 'succeeded'); assert.equal(db.nodes.find(n => n.node_id === 'Never').status, 'cancelled')
    assert.deepEqual(db.attempts, before.attempts); await noReplay(e, B); await capture(`cancel-race-${round}`, e, workers, before)
  })
  await t.test('R2-04 owned SIGTERM drains an active Fake and keeps cancellation terminal', async st => {
    const e = await execution(['Hold', 'Never'], [['Hold', 'Never']], { Hold: { delayMs: 10000 } }), workers = await pair(st, [{ point: 'executor.running' }]), { A, B } = workers
    await A.release('before.recover'); await A.wait(m => m.event === 'checkpoint' && m.point === 'executor.running')
    const before = await read(e); await A.signal('SIGTERM'); await B.release('before.recover')
    const db = await finished(e, 'cancelled'); assert.equal(db.calls.length, 1); assert.equal(db.attempts.length, 1); assert.equal(db.attempts[0].state, 'cancelled'); await noReplay(e, B); await capture('SIGTERM', e, workers, before)
  })
  await t.test('R2-09 isolation leaves production Registry closed and has no non-lease Worker errors', async () => {
    assert.equal(workflowNodeRegistry.manifests.length, 9); assert.ok(workflowNodeRegistry.manifests.every(m => !m.executable))
    const errors = (await pool.query("SELECT data FROM r2_test.evidence WHERE event='worker.error'")).rows
    assert.ok(errors.every(row => row.data.classification === 'STALE_LEASE'), JSON.stringify(errors))
    assert.equal((await pool.query("SELECT count(*)::int n FROM server_workflow_jobs WHERE state IN ('queued','running')")).rows[0].n, 0)
    assert.ok(signalEvidence.some(s => s.signal === 'SIGKILL')); assert.ok(signalEvidence.some(s => s.signal === 'SIGTERM'))
    t.diagnostic(`durable executor invocations=${(await pool.query("SELECT count(*)::int n FROM r2_test.evidence WHERE event='executor.enter'")).rows[0].n}; controlled SIGKILL=${signalEvidence.filter(s => s.signal === 'SIGKILL').length}`)
  })
})
