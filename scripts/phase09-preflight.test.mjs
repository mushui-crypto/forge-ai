import test from 'node:test'
import assert from 'node:assert/strict'
import { preflightPhase09Postgres } from './lib/phase09-regression.mjs'

test('missing PG env never creates a client; empty explicit env does not fall back', async () => {
  for (const env of [{ DATABASE_URL_TEST: '' }, { DATABASE_URL_TEST: ' ' }]) {
    let fixtureReads = 0
    await assert.rejects(preflightPhase09Postgres({ env, readFixture: async () => { fixtureReads++; return 'DATABASE_URL_TEST=fallback' },
      createClient: () => assert.fail('must not connect') }), { code: 'PG_ENV_MISSING' })
    assert.equal(fixtureReads, 0)
  }
})

test('PG probe uses SELECT 1 and closes on success, connect failure and query failure', async () => {
  for (const failure of [null, 'connect', 'query', 'end']) {
    const calls = []
    const probe = preflightPhase09Postgres({ env: { DATABASE_URL_TEST: 'private-address' },
      readFixture: () => assert.fail('explicit env wins'),
      createClient: async url => {
        assert.equal(url, 'private-address')
        return Object.fromEntries(['connect', 'query', 'end'].map(method => [method, async sql => {
          calls.push(method)
          if (method === 'query') assert.equal(sql, 'SELECT 1')
          if (method === failure) throw Error('private-address password')
        }]))
      } })
    if (failure) await assert.rejects(probe, error => {
      assert.equal(error.code, 'PG_UNREACHABLE')
      assert.equal(error.message, 'PG_UNREACHABLE')
      assert.equal(error.cause, undefined)
      return true
    })
    else assert.equal(await probe, 'private-address')
    assert.deepEqual(calls, failure === 'connect' ? ['connect', 'end'] : ['connect', 'query', 'end'])
  }
})

test('existing .env.postgres fallback only selects DATABASE_URL_TEST', async () => {
  let selected
  assert.equal(await preflightPhase09Postgres({ env: {},
    readFixture: async () => 'DATABASE_URL_TEST=fixture-db\nOTHER=value',
    createClient: async url => { selected = url; return { connect: async () => {}, query: async () => {}, end: async () => {} } },
  }), 'fixture-db')
  assert.equal(selected, 'fixture-db')
})


test('unreadable fixture is missing configuration; client construction failures are redacted', async () => {
  await assert.rejects(preflightPhase09Postgres({ env: {}, readFixture: async () => { throw Error('private file path') } }),
    { code: 'PG_ENV_MISSING', message: 'PG_ENV_MISSING' })
  await assert.rejects(preflightPhase09Postgres({ env: { DATABASE_URL_TEST: 'private' },
    createClient: async () => { throw Error('private credential') } }),
    { code: 'PG_UNREACHABLE', message: 'PG_UNREACHABLE' })
})
