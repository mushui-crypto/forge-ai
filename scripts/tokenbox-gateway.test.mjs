import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createTokenBoxHandler, getTokenBoxConfig, imageRequestTimeout, normalizeTokenBoxBaseUrl } from '../server/tokenbox-gateway.mjs'
import { capabilityRegistry, modelDefinition, providerRegistry } from '../src/ai/registry.ts'

async function withApi({ env, fetchImpl }, run) {
  const usageLog = []
  const handler = createTokenBoxHandler({ env, fetchImpl, usageLog })
  const server = createServer((req, res) => handler(req, res, new URL(req.url, 'http://localhost').pathname))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try { await run(`http://127.0.0.1:${server.address().port}`, usageLog) }
  finally { await new Promise(resolve => server.close(resolve)) }
}

const configured = { TOKENBOX_LLM_API_KEY: 'llm-secret-fixture', TOKENBOX_BASE_URL: 'https://api.example.test/v1/', TOKENBOX_LLM_MODEL_ID: 'gpt-6.1-sol' }
const dualConfigured = { TOKENBOX_LLM_API_KEY: 'llm-secret-fixture', TOKENBOX_IMAGE_API_KEY: 'image-secret-fixture', TOKENBOX_BASE_URL: 'https://api.example.test/v1', TOKENBOX_LLM_MODEL_ID: 'gpt-6.1-sol', TOKENBOX_IMAGE_MODEL_ID: 'gpt-image-2.6' }

test('normalizes TokenBox base URL and validates server-only configuration', () => {
  assert.equal(normalizeTokenBoxBaseUrl('https://api.example.test/v1/'), 'https://api.example.test')
  assert.throws(() => normalizeTokenBoxBaseUrl('file:///tmp'))
  assert.equal(getTokenBoxConfig({}).configured, false)
  assert.equal(getTokenBoxConfig({ MROUTER_API_KEY: 'legacy-key', MROUTER_MODEL_ID: 'legacy-model', MROUTER_BASE_URL: 'https://legacy.example' }).configured, false)
})

test('status omits key; missing config prevents upstream calls', async () => {
  await withApi({ env: {}, fetchImpl: () => { throw new Error('must not call') } }, async base => {
    const response = await fetch(`${base}/api/ai/status`)
    const text = await response.text()
    assert.equal(response.status, 200)
    assert.equal(JSON.parse(text).configured, false)
    assert.equal(text.includes('server-secret-fixture'), false)
    const call = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'hello' }) })
    assert.equal(call.status, 503)
  })
  await withApi({ env: dualConfigured, fetchImpl: () => { throw new Error('status must not call upstream') } }, async base => {
    const response = await fetch(`${base}/api/ai/status`)
    const text = await response.text()
    const status = JSON.parse(text)
    assert.equal(status.providerId, 'tokenbox')
    assert.equal(status.providers.llm.modelId, 'gpt-6.1-sol')
    assert.equal(status.providers.image.modelId, 'gpt-image-2.6')
    assert.equal(text.includes('llm-secret-fixture'), false)
    assert.equal(text.includes('image-secret-fixture'), false)
  })
})

test('streaming call uses server key, returns deltas and stores model usage', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"world"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}\n\n',
    'data: [DONE]\n\n',
  ].join('')
  let request
  await withApi({ env: configured, fetchImpl: async (url, options) => { request = { url, options }; return new Response(chunks, { status: 200, headers: { 'content-type': 'text/event-stream' } }) } }, async (base, usage) => {
    const response = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'project-a', taskId: 'task-a', prompt: 'hello', context: 'Ashfall · dark fantasy' }) })
    const text = await response.text()
    assert.equal(response.status, 200)
    assert.match(text, /event: delta/)
    assert.match(text, /Hello /)
    assert.match(text, /"totalTokens":6/)
    assert.equal(request.url, 'https://api.example.test/v1/chat/completions')
    assert.equal(request.options.headers.authorization, `Bearer ${configured.TOKENBOX_LLM_API_KEY}`)
    assert.equal(JSON.parse(request.options.body).model, configured.TOKENBOX_LLM_MODEL_ID)
    assert.match(JSON.parse(request.options.body).messages[0].content, /Ashfall · dark fantasy/)
    assert.equal(usage[0].projectId, 'project-a')
    assert.equal(usage[0].taskId, 'task-a')
  })
})

test('structured output sends JSON Schema and parses result with usage', async () => {
  let request
  const responseBody = { choices: [{ message: { content: '{"title":"Ashfall","summary":"A world","nextSteps":["Build"]}' } }], usage: { prompt_tokens: 7, completion_tokens: 8, total_tokens: 15 } }
  await withApi({ env: configured, fetchImpl: async (_url, options) => { request = JSON.parse(options.body); return Response.json(responseBody) } }, async base => {
    const response = await fetch(`${base}/api/ai/structured`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'project-a', prompt: 'summarize', schema: { type: 'object', properties: { title: { type: 'string' } } } }) })
    const data = await response.json()
    assert.equal(response.status, 200)
    assert.equal(request.response_format.type, 'json_schema')
    assert.equal(data.result.title, 'Ashfall')
    assert.equal(data.usage.totalTokens, 15)
  })
})

test('tool invocation is rejected until explicitly enabled', async () => {
  await withApi({ env: configured, fetchImpl: () => { throw new Error('must not call') } }, async base => {
    const response = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'call a tool', tools: [{ type: 'function' }] }) })
    assert.equal(response.status, 403)
  })
})

test('rejects cross-origin browser API requests', async () => {
  await withApi({ env: {}, fetchImpl: () => { throw new Error('must not call') } }, async base => {
    const response = await fetch(`${base}/api/ai/status`, { headers: { origin: 'https://attacker.example' } })
    assert.equal(response.status, 403)
  })
})

test('provider and model stay separate in their registries', () => {
  assert.equal(providerRegistry.tokenbox.name, 'TokenBox')
  assert.equal(modelDefinition('gpt-6.1-sol').providerId, 'tokenbox')
  assert.deepEqual(modelDefinition('gpt-image-2.6', 'image').capabilities, ['image-generation'])
  assert.equal(modelDefinition('vendor/model-x').id, 'vendor/model-x')
  assert.equal(capabilityRegistry.streaming.gatewaySupported, true)
  assert.equal(capabilityRegistry['tool-calling'].gatewaySupported, false)
  assert.equal(modelDefinition('vendor/model-x').capabilities.includes('tool-calling'), false)
})

test('upstream error bodies are suppressed so provider messages cannot leak credentials', async () => {
  const providerError = `model unavailable; credential=${configured.TOKENBOX_LLM_API_KEY}; Authorization: Bearer another-secret`
  await withApi({ env: configured, fetchImpl: async () => Response.json({ error: { message: providerError } }, { status: 404 }) }, async base => {
    const response = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'hello' }) })
    const body = await response.text()
    assert.equal(response.status, 404)
    assert.match(body, /TokenBox LLM returned HTTP 404/)
    assert.equal(body.includes('model unavailable'), false)
    assert.equal(body.includes(configured.TOKENBOX_LLM_API_KEY), false)
    assert.equal(body.includes('another-secret'), false)
  })
})

test('upstream timeout is generic and the gateway does not retry', async () => {
  let calls = 0
  await withApi({ env: configured, fetchImpl: async () => {
    calls += 1
    throw Object.assign(new Error(`timeout while using ${configured.TOKENBOX_LLM_API_KEY}`), { name: 'TimeoutError' })
  } }, async base => {
    const response = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'hello' }) })
    const body = await response.text()
    assert.equal(response.status, 502)
    assert.match(body, /request timed out/)
    assert.equal(body.includes(configured.TOKENBOX_LLM_API_KEY), false)
    assert.equal(calls, 1)
  })
})

test('client cancellation aborts the upstream request without retry', async () => {
  let calls = 0
  let resolveStarted
  const started = new Promise(resolve => { resolveStarted = resolve })
  let aborted = false
  await withApi({ env: configured, fetchImpl: async (_url, options) => {
    calls += 1
    resolveStarted()
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => {
      aborted = true
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    }, { once: true }))
  } }, async base => {
    const controller = new AbortController()
    const pending = fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'hello' }), signal: controller.signal })
    await started
    controller.abort()
    await assert.rejects(pending)
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(aborted, true)
    assert.equal(calls, 1)
  })
})

test('image provider errors are generic and image timeout is not retried', async () => {
  const imageError = `image failed; credential=${dualConfigured.TOKENBOX_IMAGE_API_KEY}`
  let calls = 0
  await withApi({ env: dualConfigured, fetchImpl: async () => {
    calls += 1
    return Response.json({ error: { message: imageError } }, { status: 503 })
  } }, async base => {
    const response = await fetch(`${base}/api/ai/image`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'blue square' }) })
    const body = await response.text()
    assert.equal(response.status, 502)
    assert.match(body, /TokenBox Image returned HTTP 503/)
    assert.equal(body.includes(imageError), false)
    assert.equal(body.includes(dualConfigured.TOKENBOX_IMAGE_API_KEY), false)
    assert.equal(calls, 1)
  })

  calls = 0
  await withApi({ env: dualConfigured, fetchImpl: async () => {
    calls += 1
    throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
  } }, async base => {
    const response = await fetch(`${base}/api/ai/image`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', prompt: 'blue square' }) })
    const body = await response.text()
    assert.equal(response.status, 502)
    assert.match(body, /TokenBox Image request timed out/)
    assert.equal(calls, 1)
  })
})

test('LLM and Image routes use their own server key and model', async () => {
  const requests = []
  const fetchImpl = async (url, options) => {
    requests.push({ url, authorization: options.headers.authorization, body: JSON.parse(options.body) })
    if (url.endsWith('/images/generations')) return Response.json({ data: [{ b64_json: 'Zm9yZ2U=', revised_prompt: 'A stone arch' }] })
    return new Response('data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  await withApi({ env: dualConfigured, fetchImpl }, async (base, usage) => {
    const chat = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', taskId: 't1', prompt: 'describe a level' }) })
    assert.equal(chat.status, 200)
    await chat.text()
    const image = await fetch(`${base}/api/ai/image`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'p1', taskId: 't1', prompt: 'stone arch' }) })
    const imageData = await image.json()
    assert.equal(image.status, 200)
    assert.equal(imageData.imageUrl, 'data:image/png;base64,Zm9yZ2U=')
    assert.deepEqual(requests.map(({ authorization, body }) => [authorization, body.model]), [
      ['Bearer llm-secret-fixture', 'gpt-6.1-sol'],
      ['Bearer image-secret-fixture', 'gpt-image-2.6'],
    ])
    assert.deepEqual(usage.map(({ keyRole, modelId, taskId }) => [keyRole, modelId, taskId]), [
      ['llm', 'gpt-6.1-sol', 't1'],
      ['image', 'gpt-image-2.6', 't1'],
    ])
  })
})

test('model catalog proxy selects key by requested role and never returns keys', async () => {
  const seen = []
  await withApi({ env: dualConfigured, fetchImpl: async (_url, options) => { seen.push(options.headers.authorization); return Response.json({ data: [{ id: 'catalog-model' }] }) } }, async base => {
    const llm = await fetch(`${base}/api/ai/models?role=llm`)
    const image = await fetch(`${base}/api/ai/models?role=image`)
    assert.equal((await llm.json()).items[0].id, 'catalog-model')
    assert.equal((await image.json()).items[0].id, 'catalog-model')
    assert.deepEqual(seen, ['Bearer llm-secret-fixture', 'Bearer image-secret-fixture'])
  })
})


test('image timeout defaults to ten minutes and accepts bounded server configuration', () => {
  assert.equal(imageRequestTimeout({}),600000)
  assert.equal(imageRequestTimeout({TOKENBOX_IMAGE_TIMEOUT_MS:'900000'}),900000)
  for(const value of ['0','NaN','1800001','1.5']) {
    assert.equal(imageRequestTimeout({TOKENBOX_IMAGE_TIMEOUT_MS:value}),600000)
  }
})
