import {ProductionBatchCoordinator} from '../../server/src/modules/production-plans/batches.ts'
import {WorkflowExecutionApi} from '../../server/src/modules/workflow-runtime/api.ts'
import {IdentityService} from '../../server/src/modules/identity/service.ts'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createForgeApi} from '../../server/src/app.ts'
import {createPostgresPool,migratePostgres} from '../../server/src/persistence/postgres.ts'
import {WorkflowScheduler} from '../../server/src/modules/workflow-runtime/scheduler.ts'
import {startWorkerLoop} from '../../server/src/modules/worker/poll-loop.ts'

import {fakeRuntime} from './p09-b05-r1-fixture.mjs'

const address=new URL(process.env.FORGE_D03_B_BROWSER_DATABASE)
assert.equal(process.env.NODE_ENV,'test')
assert.equal(address.hostname,'127.0.0.1')
assert.match(address.pathname,/^\/forge_d03_b_browser_[a-f0-9]{12}$/)
assert.notEqual(address.port,'5432')
const pool=createPostgresPool(address.href,{max:8})
await migratePostgres(pool)
const fake=fakeRuntime('test')
const config={environment:'test',corsOrigins:new Set(['http://127.0.0.1:4179']),maxBodyBytes:262144,
  sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
const options={registry:fake.registry,simulation:true,productionTaskFixture:true}
const api=createForgeApi(config,pool,options)
const batch=startWorkerLoop(new ProductionBatchCoordinator(pool,new WorkflowExecutionApi(pool,new IdentityService(pool,config),options)),
  {intervalMs:50,onError:error=>console.error(error)})
const worker=new WorkflowScheduler(pool,{executors:fake.executors,workerId:'d03-b-chrome',concurrency:1,leaseSeconds:5,heartbeatMs:100})
const loop=startWorkerLoop(worker,{intervalMs:50,onError:error=>console.error(error)})
const server=createServer((req,res)=>{
  void api.handle(req,res).then(handled=>{if(!handled){res.writeHead(404);res.end()}}).catch(error=>{
    console.error(error);if(!res.headersSent)res.writeHead(500);res.end()
  })
})
server.listen(4187,'127.0.0.1',()=>console.log('d03-b.chrome.ready'))
process.once('SIGTERM',()=>{server.close(()=>void Promise.all([loop.stop(),batch.stop()]).finally(()=>pool.end()))})
