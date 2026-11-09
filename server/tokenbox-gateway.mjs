const MAX_PROMPT_LENGTH = 12000

export function normalizeTokenBoxBaseUrl(value = '') {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('TOKENBOX_BASE_URL must use HTTP or HTTPS')
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

export function getTokenBoxConfig(env = process.env) {
  const llmKey = env.TOKENBOX_LLM_API_KEY?.trim() || ''
  const imageKey = env.TOKENBOX_IMAGE_API_KEY?.trim() || ''
  const llmModelId = env.TOKENBOX_LLM_MODEL_ID?.trim() || ''
  const imageModelId = env.TOKENBOX_IMAGE_MODEL_ID?.trim() || ''
  let baseUrl = ''
  let configError = ''
  const configuredBaseUrl = env.TOKENBOX_BASE_URL?.trim() || ''
  try { if (configuredBaseUrl) baseUrl = normalizeTokenBoxBaseUrl(configuredBaseUrl) }
  catch (error) { configError = error instanceof Error ? error.message : 'Invalid TOKENBOX_BASE_URL' }
  const llm = { key: llmKey, modelId: llmModelId, configured: Boolean(llmKey && llmModelId && baseUrl && !configError) }
  const image = { key: imageKey, modelId: imageModelId, configured: Boolean(imageKey && imageModelId && baseUrl && !configError) }
  return { configured: llm.configured, key: llm.key, modelId: llm.modelId, baseUrl, configError, llm, image,
    toolsEnabled: env.TOKENBOX_ENABLE_TOOLS === 'true' }
}

export function usageFromResponse(usage) {
  if (!usage || typeof usage !== 'object') return { inputTokens: null, outputTokens: null, totalTokens: null }
  const inputTokens = Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : Number.isFinite(usage.input_tokens) ? usage.input_tokens : null
  const outputTokens = Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : Number.isFinite(usage.output_tokens) ? usage.output_tokens : null
  const totalTokens = Number.isFinite(usage.total_tokens) ? usage.total_tokens : inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null
  return { inputTokens, outputTokens, totalTokens }
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(JSON.stringify(value))
}

async function readJson(req) {
  let raw = ''
  for await (const part of req) {
    raw += part
    if (raw.length > 32000) throw Object.assign(new Error('Request is too large'), { statusCode: 413 })
  }
  try { return JSON.parse(raw || '{}') }
  catch { throw Object.assign(new Error('Invalid JSON request'), { statusCode: 400 }) }
}

function validateRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Invalid request body'), { statusCode: 400 })
  if (typeof body.projectId !== 'string' || !body.projectId.trim() || body.projectId.length > 120) throw Object.assign(new Error('A valid projectId is required'), { statusCode: 400 })
  if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > MAX_PROMPT_LENGTH) throw Object.assign(new Error(`Prompt must be between 1 and ${MAX_PROMPT_LENGTH} characters`), { statusCode: 400 })
  if (body.context !== undefined && (typeof body.context !== 'string' || body.context.length > 4000)) throw Object.assign(new Error('Project context must be 4,000 characters or less'), { statusCode: 400 })
  if (body.taskId !== undefined && (typeof body.taskId !== 'string' || body.taskId.length > 160)) throw Object.assign(new Error('Invalid taskId'), { statusCode: 400 })
}

export function createTokenBoxHandler({ env = process.env, fetchImpl = fetch, usageLog = [] } = {}) {
  return async function handle(req, res, pathname) {
    const origin = req.headers.origin
    const requestHost = req.headers['x-forwarded-host'] || req.headers.host
    if (origin && requestHost) {
      let originHost = ''
      try { originHost = new URL(origin).host } catch { return json(res, 403, { error: { message: 'Invalid request origin' } }) }
      if (originHost.toLowerCase() !== String(requestHost).toLowerCase()) return json(res, 403, { error: { message: 'Cross-origin API requests are not allowed' } })
    }
    const config = getTokenBoxConfig(env)
    if (req.method === 'GET' && pathname === '/api/ai/status') {
      return json(res, 200, { providerId: 'tokenbox', providerName: 'TokenBox', configured: config.configured,
        modelId: config.llm.configured ? config.llm.modelId : null,
        providers: {
          llm: { configured: config.llm.configured, keyConfigured: Boolean(config.llm.key), modelConfigured: Boolean(config.llm.modelId), modelId: config.llm.configured ? config.llm.modelId : null },
          image: { configured: config.image.configured, keyConfigured: Boolean(config.image.key), modelConfigured: Boolean(config.image.modelId), modelId: config.image.configured ? config.image.modelId : null },
        },
        capabilities: { textGeneration: true, streaming: true, structuredOutput: true, toolCalling: config.toolsEnabled, imageGeneration: true },
        configError: config.configError || undefined })
    }
    if (req.method === 'GET' && pathname === '/api/ai/usage') return json(res, 200, { items: usageLog.slice(-100).reverse() })
    if (req.method === 'GET' && pathname === '/api/ai/models') {
      const role = new URL(req.url || '/', 'http://localhost').searchParams.get('role')
      if (role !== 'llm' && role !== 'image') return json(res, 400, { error: { message: 'role must be llm or image' } })
      const provider = config[role]
      if (!provider.key || !config.baseUrl) return json(res, 503, { error: { message: `TokenBox ${role} key and Base URL must be configured on the server.` } })
      try {
        const response = await fetchImpl(`${config.baseUrl}/v1/models`, { headers: { authorization: `Bearer ${provider.key}`, accept: 'application/json' }, signal: AbortSignal.timeout(20000) })
        if (!response.ok) return json(res, response.status >= 400 && response.status < 500 ? response.status : 502, { error: { message: `TokenBox ${role} model catalog returned HTTP ${response.status}` } })
        const data = await response.json()
        return json(res, 200, { role, items: Array.isArray(data.data) ? data.data : [] })
      } catch { return json(res, 502, { error: { message: `Could not load TokenBox ${role} model catalog` } }) }
    }
    if (req.method !== 'POST' || !['/api/ai/chat', '/api/ai/structured', '/api/ai/image'].includes(pathname)) return json(res, 404, { error: { message: 'Not found' } })
    const isImage = pathname === '/api/ai/image'
    const activeProvider = isImage ? config.image : config.llm
    if (!activeProvider.configured) return json(res, 503, { error: { message: `TokenBox ${isImage ? 'Image' : 'LLM'} is not configured. Set its server API key and model ID plus TOKENBOX_BASE_URL.` } })

    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    let body
    try { body = await readJson(req); validateRequest(body) }
    catch (error) { return json(res, error.statusCode || 400, { error: { message: error.message || 'Invalid request' } }) }

    const structured = pathname === '/api/ai/structured'
    if (isImage) {
      const size = typeof body.size === 'string' && /^\d{3,4}x\d{3,4}$/.test(body.size) ? body.size : '1024x1024'
      const payload = { model: activeProvider.modelId, prompt: body.context ? `${body.prompt}\n\nProject context:\n${body.context}` : body.prompt, n: 1, size, response_format: 'b64_json' }
      const abortController = new AbortController()
      res.on('close', () => { if (!res.writableEnded) abortController.abort() })
      let upstream
      try {
        upstream = await fetchImpl(`${config.baseUrl}/v1/images/generations`, { method: 'POST', headers: { authorization: `Bearer ${activeProvider.key}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(180000)]) })
      } catch (error) { return json(res, 502, { error: { message: error?.name === 'TimeoutError' ? 'TokenBox Image request timed out' : 'Could not connect to TokenBox Image' } }) }
      if (!upstream.ok) {
        let message = `TokenBox Image returned HTTP ${upstream.status}`
        try { const data = await upstream.json(); message = data?.error?.message || data?.message || message } catch { /* keep generic error */ }
        return json(res, upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502, { error: { message: String(message).slice(0, 500) } })
      }
      try {
        const data = await upstream.json()
        const item = data.data?.[0]
        const imageUrl = item?.url || (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : '')
        if (!imageUrl) return json(res, 502, { error: { message: 'TokenBox Image returned no image result' } })
        const record = { requestId, projectId: body.projectId, taskId: body.taskId || null, providerId: 'tokenbox', keyRole: 'image', modelId: activeProvider.modelId, ...usageFromResponse(data.usage), durationMs: Date.now() - startedAt, mode: 'image', createdAt: new Date().toISOString() }
        usageLog.push(record); if (usageLog.length > 100) usageLog.shift()
        return json(res, 200, { imageUrl, revisedPrompt: item.revised_prompt || null, usage: record, requestId })
      } catch { return json(res, 502, { error: { message: 'Failed to read TokenBox Image response' } }) }
    }
    if (structured && (!body.schema || typeof body.schema !== 'object' || Array.isArray(body.schema))) return json(res, 400, { error: { message: 'A JSON Schema is required for structured generation' } })
    if (body.tools?.length && !config.toolsEnabled) return json(res, 403, { error: { message: 'Tool calling is disabled until it is verified for the configured model.' } })

    const system = 'You are FORGE AI, a practical game-creation assistant. Answer in the user\'s language. Use project context where relevant. Do not claim to have changed files, assets, or a running game.'
    const messages = [{ role: 'system', content: body.context ? `${system}\n\nProject context:\n${body.context}` : system }, { role: 'user', content: body.prompt }]
    const payload = { model: activeProvider.modelId, messages, stream: !structured, ...(body.tools?.length ? { tools: body.tools } : {}) }
    if (structured) payload.response_format = { type: 'json_schema', json_schema: { name: 'forge_response', strict: true, schema: body.schema } }
    else payload.stream_options = { include_usage: true }

    const abortController = new AbortController()
    res.on('close', () => { if (!res.writableEnded) abortController.abort() })
    let upstream
    try {
      upstream = await fetchImpl(`${config.baseUrl}/v1/chat/completions`, {
        method: 'POST', headers: { authorization: `Bearer ${activeProvider.key}`, 'content-type': 'application/json', accept: structured ? 'application/json' : 'text/event-stream' },
        body: JSON.stringify(payload), signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(120000)]),
      })
    } catch (error) {
      return json(res, 502, { error: { message: error?.name === 'TimeoutError' ? 'TokenBox LLM request timed out' : 'Could not connect to TokenBox LLM' } })
    }

    if (!upstream.ok) {
      let message = `TokenBox LLM returned HTTP ${upstream.status}`
      try { const data = await upstream.json(); message = data?.error?.message || data?.message || message } catch { /* keep generic error */ }
      return json(res, upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502, { error: { message: String(message).slice(0, 500) }, requestId })
    }

    const usageRecord = { requestId, projectId: body.projectId, taskId: body.taskId || null, providerId: 'tokenbox', keyRole: 'llm', modelId: activeProvider.modelId,
      inputTokens: null, outputTokens: null, totalTokens: null, durationMs: 0, mode: structured ? 'structured' : 'stream', createdAt: new Date().toISOString() }
    if (structured) {
      try {
        const data = await upstream.json()
        const content = data.choices?.[0]?.message?.content
        const result = JSON.parse(content)
        Object.assign(usageRecord, usageFromResponse(data.usage), { durationMs: Date.now() - startedAt })
        usageLog.push(usageRecord); if (usageLog.length > 100) usageLog.shift()
        return json(res, 200, { result, usage: usageRecord, requestId })
      } catch (error) {
        if (error instanceof SyntaxError) return json(res, 502, { error: { message: 'TokenBox returned invalid structured JSON', requestId } })
        return json(res, 502, { error: { message: 'Failed to read structured TokenBox LLM response', requestId } })
      }
    }

    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    send('meta', { requestId, providerId: 'tokenbox', keyRole: 'llm', modelId: activeProvider.modelId })
    let buffer = ''
    let complete = false
    const decoder = new TextDecoder()
    try {
      if (!upstream.body) throw new Error('TokenBox returned an empty stream')
      for await (const chunk of upstream.body) {
        buffer += decoder.decode(chunk, { stream: true })
        let boundary
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2)
          for (const line of block.split(/\r?\n/)) {
            if (!line.startsWith('data:')) continue
            const data = line.slice(5).trim()
            if (data === '[DONE]') { complete = true; continue }
            try {
              const event = JSON.parse(data)
              const text = event.choices?.[0]?.delta?.content
              if (typeof text === 'string' && text) send('delta', { text })
              if (event.usage) Object.assign(usageRecord, usageFromResponse(event.usage))
              const toolCalls = event.choices?.[0]?.delta?.tool_calls
              if (toolCalls) send('tool_delta', { toolCalls })
            } catch { /* ignore non-JSON SSE comments */ }
          }
        }
      }
      buffer += decoder.decode()
      if (!complete) throw new Error('TokenBox stream ended before [DONE]')
      usageRecord.durationMs = Date.now() - startedAt
      usageLog.push(usageRecord); if (usageLog.length > 100) usageLog.shift()
      send('done', { usage: usageRecord })
      res.end()
    } catch {
      send('error', { message: 'TokenBox stream ended unexpectedly; received output has been retained.', requestId })
      res.end()
    }
  }
}
