// Fault controls live exclusively in the IPC test child. All business operations delegate
// to the existing Scheduler/Repository; this module cannot be selected by HTTP requests.
import { randomUUID } from 'node:crypto'
import { WorkflowLeaseLost } from '../../server/src/modules/workflow-runtime/state.ts'

export async function installR2Hooks({ pool, worker, fake, report, workerId, nonce, barriers }) {
  if (process.env.NODE_ENV !== 'test' || process.env.FORGE_R2_TEST !== '1' || !process.send || typeof nonce !== 'string') throw new Error('R2 hooks require explicit test child isolation')
  const pending = new Map(), rules = [...barriers], writes = new Set()
  const jobs = new Map()
  let closing = false, active = 0
  const classify = error => {
    for (let cause = error; cause; cause = cause.cause) if (cause instanceof WorkflowLeaseLost) return 'STALE_LEASE'
    return error?.classification ?? error?.code ?? error?.name ?? 'UNKNOWN'
  }
  const record = async (event, data = {}) => {
    const row = (await pool.query('INSERT INTO r2_test.evidence(worker_id,pid,event,job_id,execution_id,node_id,data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING seq,at', [workerId, process.pid, event, data.jobId ?? null, data.executionId ?? null, data.nodeId ?? null, data])).rows[0]
    report({ event, ...data, workerId, nonce, seq: row.seq, at: row.at })
  }
  const tracked = promise => { writes.add(promise); void promise.finally(() => writes.delete(promise)).catch(() => {}); return promise }
  const jobInfo = job => ({ jobId: job.id, executionId: job.execution_id, fencingToken: String(job.fencing_token), leaseOwner: job.lease_owner, leaseExpiresAt: job.lease_expires_at })
  const nodeId = async (job, id) => (await pool.query('SELECT node_id FROM workflow_node_runs WHERE project_id=$1 AND execution_id=$2 AND id=$3', [job.project_id, job.execution_id, id])).rows[0]?.node_id
  async function checkpoint(point, data = {}) {
    if (closing) return
    const index = rules.findIndex(rule => rule.point === point && (!rule.nodeId || rule.nodeId === data.nodeId))
    if (index < 0) return
    rules.splice(index, 1)
    const token = randomUUID()
    let release
    const held = new Promise(resolve => { release = resolve })
    pending.set(token, release)
    await record('checkpoint', { ...data, point, token })
    await held
    pending.delete(token)
  }
  const original = {
    claim: worker.queue.claim.bind(worker.queue), renew: worker.queue.renew.bind(worker.queue), recover: worker.queue.recoverExpired.bind(worker.queue),
    begin: worker.state.begin.bind(worker.state), commit: worker.state.commit.bind(worker.state), finalize: worker.state.finalize.bind(worker.state),
  }
  worker.queue.recoverExpired = async (...args) => {
    await checkpoint('before.recover')
    const count = await original.recover(...args)
    if (count) await record('recovered', { count })
    await checkpoint('after.recover', { count })
    return count
  }
  worker.queue.claim = async (...args) => {
    await checkpoint('before.claim')
    await record('claim.attempt')
    const job = await original.claim(...args)
    if (job) jobs.set(job.id, job)
    await record('claim.result', { claimed: Boolean(job), ...(job ? jobInfo(job) : {}) })
    if (job) await checkpoint('after.claim', jobInfo(job))
    return job
  }
  worker.queue.renew = async (job, id) => {
    await checkpoint('before.renew', jobInfo(job))
    const valid = await original.renew(job, id)
    await record('renew.result', { ...jobInfo(job), valid })
    return valid
  }
  worker.state.begin = async (job, id, runId, binding, inputs) => {
    const data = { ...jobInfo(job), nodeId: binding.nodeId, nodeRunId: runId }
    await checkpoint('before.begin', data)
    const attempt = await original.begin(job, id, runId, binding, inputs)
    await record('begin.committed', { ...data, attempt })
    await checkpoint('after.begin', { ...data, attempt })
    return attempt
  }
  worker.state.commit = async (job, id, runId, outputs, error, recovery=false) => {
    const data = { ...jobInfo(job), nodeId: await nodeId(job, runId), nodeRunId: runId }
    await checkpoint('before.commit', data)
    await original.commit(job, id, runId, outputs, error, recovery)
    await record('node.committed', { ...data, error })
    await checkpoint('after.commit', data)
  }
  worker.state.finalize = async (job, id, status) => {
    await checkpoint('before.finalize', { ...jobInfo(job), status })
    await original.finalize(job, id, status)
    await record('finalized', { ...jobInfo(job), status })
  }
  const manifest = fake.manifest
  const executor = fake.executors.resolve({ type: manifest.typeId, nodeSchemaVersion: manifest.nodeSchemaVersion, registryVersion: manifest.registryVersion, executorId: manifest.executorId, executorVersion: manifest.adapterVersion, manifest })
  const execute = executor.execute.bind(executor)
  executor.execute = async context => {
    const job = [...jobs.values()].find(job => job.execution_id === context.executionId)
    const data = { ...jobInfo(job), nodeId: context.parameters.label, nodeRunId: context.nodeRunId, attempt: context.attempt, operationId: context.operationId }
    active++
    await record('executor.enter', { ...data, active })
    const result = execute(context)
    // A cancelled fake may reject while an IPC checkpoint is held.
    void result.catch(() => {})
    try {
      await checkpoint('executor.running', data)
      const value = await result
      await record('executor.return', { ...data, outputs: value.outputs })
      await checkpoint('executor.returned', data)
      return value
    } finally { active--; await record('executor.exit', { ...data, active }) }
  }
  const runOnce = worker.runOnce.bind(worker)
  worker.runOnce = async (...args) => {
    try { return await runOnce(...args) }
    finally { await record('poll.done') }
  }
  async function staleWrites(jobId) {
    const job = jobs.get(jobId)
    if (!job) throw new Error('No claim owned by this test Worker')
    const snapshot = await worker.queue.getSnapshot(job.project_id, job.execution_id)
    const read = await worker.state.read(job), run = read.execution.nodeRuns[0], binding = snapshot.snapshot.executionPlan.bindings.find(b => b.nodeId === run.nodeId)
    const operations = {
      'node.begin': () => original.begin(job, workerId, run.id, binding, {}),
      'node.commit': () => original.commit(job, workerId, run.id, { text: 'stale-overwrite' }, null),
      'execution.finalize': () => original.finalize(job, workerId, 'succeeded'),
      'job.finish': () => worker.queue.finish(job, workerId, 'completed'),
      'job.release': () => worker.queue.release(job, workerId),
      'job.renew': () => original.renew(job, workerId),
    }
    const results = []
    for (const [operation, write] of Object.entries(operations)) {
      try { const value = await write(); results.push({ operation, rejected: value === false, classification: value === false ? 'STALE_LEASE' : 'UNEXPECTED_WRITE' }) }
      catch (error) { results.push({ operation, rejected: true, classification: classify(error) }) }
    }
    await record('stale.results', { ...jobInfo(job), results })
    return results
  }
  const renewWithHooks = worker.queue.renew
  worker.queue.renew = (...args) => tracked(renewWithHooks(...args))
  const handler = message => {
    if (message.nonce !== nonce) return
    if (message.command === 'release') { pending.get(message.token)?.(); return }
    if (message.command === 'stale-writes') {
      void tracked(staleWrites(message.jobId).then(results => report({ event: 'reply', requestId: message.requestId, results, nonce })).catch(error => report({ event: 'reply', requestId: message.requestId, error: classify(error), nonce })))
    }
  }
  process.on('message', handler)
  await record('worker.identity', { backendPid: (await pool.query('SELECT pg_backend_pid() pid')).rows[0].pid })
  return {
    releaseAll() { closing = true; for (const release of pending.values()) release() },
    async drain() { while (writes.size) await Promise.allSettled([...writes]); process.off('message', handler) },
    recordError(error) { void tracked(record('worker.error', { classification: classify(error) })).catch(() => { process.exitCode = 1 }) },
  }
}
