import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { preflightPhase09Postgres } from './lib/phase09-regression.mjs'

test('real PostgreSQL probe succeeds and unreachable probe fails closed', async () => {
  assert.ok(process.env.DATABASE_URL_TEST, 'DATABASE_URL_TEST required; integration never skips')
  await preflightPhase09Postgres({ readFixture: () => assert.fail('explicit CI env required') })
  const server = net.createServer()
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address()
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  await assert.rejects(preflightPhase09Postgres({ env: {
    DATABASE_URL_TEST: `postgresql://fixture@127.0.0.1:${port}/unreachable`,
  } }), { code: 'PG_UNREACHABLE', message: 'PG_UNREACHABLE' })
})
