import {ProductionBatchCoordinator} from '../../server/src/modules/production-plans/batches.ts'
import {WorkflowExecutionApi} from '../../server/src/modules/workflow-runtime/api.ts'
import {IdentityService} from '../../server/src/modules/identity/service.ts'
import {createNodeRegistry} from '../../src/infrastructure/repository/workflow-node-registry.ts'
// Test launcher only. No production imports reference scripts/lib or this entry point.
import { createServer } from 'node:http'
import { createForgeApi } from '../../server/src/app.ts'
import { createPostgresPool } from '../../server/src/persistence/postgres.ts'
import { WorkflowScheduler } from '../../server/src/modules/workflow-runtime/scheduler.ts'
import { startWorkerLoop } from '../../server/src/modules/worker/poll-loop.ts'
import { config, fakeRuntime } from './p09-b05-r1-fixture.mjs'

const r2 = process.env.FORGE_R2_TEST === '1'
if (process.env.NODE_ENV !== 'test' || (process.env.FORGE_R1_TEST !== '1' && !r2) || !process.send) throw new Error('R1 launcher requires an explicit isolated test child process.')
let pool, server, loop, testHooks, closing = false, networkAttempts = 0
const report = message => process.send?.({ ...message, pid: process.pid })
// Provider HTTP calls are forbidden in either child, including accidental future calls.
globalThis.fetch = async () => {
  networkAttempts++
  report({ event: 'outbound.blocked' })
  if (r2 && pool) await pool.query("INSERT INTO r2_test.evidence(worker_id,pid,event,data) VALUES($1,$2,'outbound.blocked','{}')", [`r2-process-${process.pid}`, process.pid])
  throw new Error('Outbound HTTP is forbidden in test children.')
}
async function close() {
  if (closing) return
  closing = true
  testHooks?.releaseAll()
  await loop?.stop()
  await testHooks?.drain()
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
  await pool?.end()
  report({ event: 'stopped', networkAttempts })
  process.disconnect?.()
}
process.once('SIGTERM', () => { void close() })
process.once('disconnect', () => { void close() })
process.once('message', async message => {
  try {
    if (message.environment !== 'test' || !['api', 'production-api', 'worker', 'batch'].includes(message.mode)) throw new Error('Invalid R1 process mode')
    const url = new URL(message.databaseUrl)
    const retainedD2 = !r2 && message.mode==='api' && Array.isArray(message.apiManifests) && url.port==='54330' && url.pathname==='/forge_ai_test'
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || (!retainedD2 && !(r2 ? /^\/forge_r2_[a-f0-9]{32}$/ : /^\/forge_r1_[a-f0-9]{32}$/).test(url.pathname)) || (r2 && url.port !== '54330')) throw new Error('R1 requires its own local database')
    pool = createPostgresPool(message.databaseUrl, { max: 6 })
    await pool.query('SELECT 1')
    if(message.mode==='batch'){
      if(r2||!message.productionTaskFixture)throw new Error('Batch mode requires Production Fixture.')
      const runtime=new WorkflowExecutionApi(pool,new IdentityService(pool,config),
        {registry:fakeRuntime('test').registry,simulation:true,productionTaskFixture:true})
      loop=startWorkerLoop(new ProductionBatchCoordinator(pool,runtime),{intervalMs:40,onError:error=>report({event:'batch.error',message:error.message})})
      report({event:'ready',mode:'batch'})
    } else if (message.mode === 'worker') {
      const fake = fakeRuntime(message.environment, report)
      const workerId = `${r2 ? 'r2' : 'r1'}-worker-${process.pid}`
      const leaseSeconds = r2 ? 1 : 5, heartbeatMs = r2 ? 100 : 50
      const worker = new WorkflowScheduler(pool, { executors: fake.executors, workerId, concurrency: 2, leaseSeconds, heartbeatMs })
      if (r2) {
        const { installR2Hooks } = await import('./p09-b05-r2-hooks.mjs')
        testHooks = await installR2Hooks({ pool, worker, fake, report, workerId, nonce: message.nonce, barriers: message.barriers ?? [] })
      }
      loop = startWorkerLoop(worker, { intervalMs: 20, onError: error => {
        if (testHooks) { testHooks.recordError(error); return }
        report({ event: 'worker.error', errorType: error.name }); process.exitCode = 1; void close()
      } })
      report({ event: 'ready', mode: message.mode, workerId, nonce: message.nonce, concurrency: 2, leaseSeconds, heartbeatMs })
    } else {
      if(message.origin&&!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(message.origin))throw Error('Invalid test origin')
      const custom=message.apiManifests?createNodeRegistry(message.apiManifests):null
      if(custom&&!custom.ok)throw new Error('Invalid test API registry')
      const api = createForgeApi(message.origin?{...config,corsOrigins:new Set([message.origin])}:config, pool, message.mode === 'api' ? { registry: custom?.value??fakeRuntime(message.environment).registry, simulation: !custom,productionTaskFixture:!custom&&message.productionTaskFixture===true } : undefined)
      server = createServer((request, response) => {
        void api.handle(request, response).then(handled => { if (!handled) { response.writeHead(404); response.end() } }).catch(() => { response.writeHead(500); response.end() })
      })
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
      report({ event: 'ready', mode: message.mode, port: server.address().port, nonce: message.nonce })
    }
  } catch (error) { report({ event: 'startup.error', errorType: error.name }); process.exitCode = 1; await close() }
})
