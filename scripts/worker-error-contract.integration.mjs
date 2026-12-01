import test from 'node:test'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {assertWorkerServiceFailure} from './lib/worker-error-service.mjs'

test('derivative service reports its failure with an isolated PostgreSQL database',async t=>{
  const fixture=await executionFixture()
  t.after(()=>fixture.close())
  assertWorkerServiceFailure('derivative',fixture.pool.options.connectionString)
})
