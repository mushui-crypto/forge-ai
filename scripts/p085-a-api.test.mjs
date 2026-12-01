import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApiHandler } from '../server/src/api/router.ts'
import { loadServerConfig } from '../server/src/config/env.ts'
import { createApiClient, ApiClientError } from '../src/api/client.ts'

async function withApi(options, run) {
  const server = createServer(async (request, response) => {
    if (!await createApiHandler(options)(request, response)) { response.writeHead(404); response.end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  try { await run(`http://127.0.0.1:${address.port}`) }
  finally { await new Promise(resolve => server.close(resolve)) }
}

const baseConfig = { corsOrigins: new Set(['http://localhost:5173']), maxBodyBytes: 32, environment: 'test' }

test('P08.5-A server configuration separates safe development defaults from production requirements', () => {
  const development = loadServerConfig({ NODE_ENV: 'development' }, ['node', 'server/src/index.ts', '--api-only'])
  assert.equal(development.port, 8787)
  assert.equal(development.corsOrigins.has('http://localhost:5173'), true)
  assert.throws(() => loadServerConfig({ NODE_ENV: 'production' }, ['node', 'server/src/index.ts']), /CORS_ORIGINS/)
  const production = loadServerConfig({ NODE_ENV: 'production', PORT: '9000', CORS_ORIGINS: 'https://forge.example' }, ['node', 'server/src/index.ts'])
  assert.equal(production.port, 9000)
  assert.deepEqual([...production.corsOrigins], ['https://forge.example'])
  assert.throws(() => loadServerConfig({ NODE_ENV: 'production', PORT: '9000', CORS_ORIGINS: '*' }, ['node', 'server/src/index.ts']), /invalid origin/)
})

test('P08.5-A API serves health and safe system metadata in a stable envelope', async () => {
  await withApi(baseConfig, async base => {
    const health = await fetch(`${base}/api/v1/health`)
    assert.equal(health.status, 200)
    assert.match(health.headers.get('x-request-id'), /^[\w.-]+$/)
    assert.deepEqual((await health.json()).data, { status: 'ok' })

    const info = await fetch(`${base}/api/v1/system/info`)
    const payload = await info.json()
    assert.equal(payload.error, null)
    assert.deepEqual(payload.data, { name: 'FORGE AI API', apiVersion: 'v1' })
    assert.equal(JSON.stringify(payload).includes('TOKENBOX_LLM_API_KEY'), false)
  })
})

test('P08.5-A API enforces CORS, preflight, route/method and body-size contracts', async () => {
  await withApi(baseConfig, async base => {
    const allowed = await fetch(`${base}/api/v1/health`, { headers: { origin: 'http://localhost:5173' } })
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173')

    const denied = await fetch(`${base}/api/v1/health`, { headers: { origin: 'https://attacker.example' } })
    assert.equal(denied.status, 403)
    assert.equal((await denied.json()).error.code, 'CORS_ORIGIN_DENIED')

    const preflight = await fetch(`${base}/api/v1/health`, { method: 'OPTIONS', headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'GET' } })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, POST, PATCH, DELETE, OPTIONS')
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true')

    const missing = await fetch(`${base}/api/v1/not-implemented`)
    assert.equal(missing.status, 404)
    assert.equal((await missing.json()).error.code, 'NOT_FOUND')
    const wrongMethod = await fetch(`${base}/api/v1/health`, { method: 'POST', body: '{}' })
    assert.equal(wrongMethod.status, 405)
    assert.equal((await wrongMethod.json()).error.code, 'METHOD_NOT_ALLOWED')

    const oversized = await fetch(`${base}/api/v1/not-implemented`, { method: 'POST', body: 'x'.repeat(64) })
    assert.equal(oversized.status, 413)
    assert.equal((await oversized.json()).error.code, 'PAYLOAD_TOO_LARGE')
  })
})

test('P08.5-A API logs route metadata only and omits query strings', async () => {
  const original = console.info
  const entries = []
  console.info = value => entries.push(value)
  try {
    await withApi(baseConfig, async base => {
      await fetch(`${base}/api/v1/health?token=secret-query-value`)
    })
  } finally { console.info = original }
  assert.equal(entries.length, 1)
  assert.equal(entries[0].includes('secret-query-value'), false)
  assert.match(entries[0], /"route":"\/api\/v1\/health"/)
})

test('frontend API client normalizes successful envelopes and typed API errors', async () => {
  const client = createApiClient({
    baseUrl: 'https://api.example.test/',
    fetcher: async (url, init) => {
      assert.equal(url, 'https://api.example.test/api/v1/health')
      assert.equal(init.credentials, 'same-origin')
      return new Response(JSON.stringify({ data: { status: 'ok' }, error: null, meta: { requestId: 'req-1' } }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  assert.deepEqual(await client.get('/api/v1/health'), { status: 'ok' })

  const failingClient = createApiClient({ fetcher: async () => new Response(JSON.stringify({ data: null, error: { code: 'NOT_FOUND', message: 'API route not found.', retryable: false }, meta: { requestId: 'req-2' } }), { status: 404 }) })
  await assert.rejects(failingClient.get('/api/v1/nope'), error => error instanceof ApiClientError && error.code === 'NOT_FOUND' && error.status === 404 && error.requestId === 'req-2')
  const malformedClient = createApiClient({ fetcher: async () => new Response('null', { status: 200 }) })
  await assert.rejects(malformedClient.get('/api/v1/health'), error => error instanceof ApiClientError && error.code === 'INVALID_RESPONSE')
})

test('frontend API client applies timeout and honors caller abort', async () => {
  const waitingFetcher = (_url, { signal }) => new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
  })
  const client = createApiClient({ timeoutMs: 10, fetcher: waitingFetcher })
  const keepAlive = setTimeout(() => {}, 50)
  await assert.rejects(client.get('/api/v1/health'), error => error instanceof ApiClientError && error.code === 'REQUEST_TIMEOUT')

  const controller = new AbortController()
  const promise = createApiClient({ timeoutMs: 1000, fetcher: waitingFetcher }).get('/api/v1/health', controller.signal)
  controller.abort()
  await assert.rejects(promise, error => error.name === 'AbortError')
  clearTimeout(keepAlive)
})

test('JSON read cancellation, deadlines and malformed responses remain distinguishable after headers', async t => {
  const server = createServer((request, response) => {
    response.writeHead(200, {'content-type':'application/json', 'x-request-id':'body-fixture'})
    response.write('{"data":')
    if (request.url.endsWith('/malformed')) response.end('}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const scenario of ['deadline', 'cancel', 'malformed', 'write']) {
      await t.test(scenario, async t => {
        const caller = new AbortController(), deadline = new AbortController()
        t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
        const client = createApiClient({ baseUrl:'http://127.0.0.1:'+server.address().port, fetcher: async (...args) => {
          const response = await fetch(...args)
          const read = response.json.bind(response)
          response.json = () => {
            const result = read()
            if (scenario === 'cancel') caller.abort()
            if (scenario === 'deadline' || scenario === 'write') deadline.abort(new DOMException('deadline', 'TimeoutError'))
            return result
          }
          return response
        }})
        const result = scenario === 'write'
          ? client.post('/api/v1/auth/login', {})
          : client.get('/api/v1/'+scenario, caller.signal)
        await assert.rejects(result, error => {
          if (scenario === 'deadline') return error instanceof ApiClientError && error.code === 'REQUEST_TIMEOUT' && error.retryable && error.status === 0
          if (scenario === 'cancel') return error.name === 'AbortError' && !(error instanceof ApiClientError)
          return error instanceof ApiClientError && error.code === 'INVALID_RESPONSE' && !error.retryable && error.requestId === 'body-fixture'
        })
      })
    }
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
})
