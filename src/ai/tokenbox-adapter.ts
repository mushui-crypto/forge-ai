export type ModelStatus = { providerId: 'tokenbox'; providerName: string; configured: boolean; modelId: string | null; providers: { llm: { configured: boolean; keyConfigured: boolean; modelConfigured: boolean; modelId: string | null }; image: { configured: boolean; keyConfigured: boolean; modelConfigured: boolean; modelId: string | null } }; capabilities: { textGeneration: boolean; streaming: boolean; structuredOutput: boolean; toolCalling: boolean; imageGeneration: boolean }; configError?: string }
export type ModelUsage = { requestId: string; projectId: string; taskId: string | null; providerId: string; keyRole: 'llm' | 'image'; modelId: string; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; durationMs: number; mode: 'stream' | 'structured' | 'image'; createdAt: string }
export type StreamResult = { modelId: string; requestId: string; usage?: ModelUsage }
export type JsonSchema = Record<string, unknown>

export interface ProviderAdapter {
  status(): Promise<ModelStatus>
  stream(input: { projectId: string; taskId?: string; prompt: string; context?: string; signal?: AbortSignal }, onText: (delta: string) => void): Promise<StreamResult>
  structured(input: { projectId: string; taskId?: string; prompt: string; context?: string; schema: JsonSchema; signal?: AbortSignal }): Promise<{ result: unknown; usage: ModelUsage; requestId: string }>
  image(input: { projectId: string; taskId?: string; prompt: string; context?: string; signal?: AbortSignal }): Promise<{ imageUrl: string; revisedPrompt?: string | null; usage: ModelUsage; requestId: string }>
}

async function parseError(response: Response) {
  try { const body = await response.json(); return body?.error?.message || `AI request failed (${response.status})` }
  catch { return `AI request failed (${response.status})` }
}

export const tokenboxAdapter: ProviderAdapter = {
  async status() {
    const response = await fetch('/api/ai/status')
    if (!response.ok) throw new Error(await parseError(response))
    return response.json()
  },
  async stream(input, onText) {
    const { signal, ...body } = input
    const response = await fetch('/api/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    if (!response.ok) throw new Error(await parseError(response))
    if (!response.body) throw new Error('TokenBox did not return a streaming response')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let result: StreamResult = { modelId: '', requestId: '' }
    const consume = (block: string) => {
      let eventName = 'message'
      const dataLines: string[] = []
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
      }
      if (!dataLines.length) return
      const data = JSON.parse(dataLines.join('\n'))
      if (eventName === 'meta') result = { ...result, modelId: data.modelId, requestId: data.requestId }
      else if (eventName === 'delta') onText(data.text)
      else if (eventName === 'done') result = { ...result, usage: data.usage }
      else if (eventName === 'error') throw new Error(data.message || 'TokenBox stream failed')
    }
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let boundary
        while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
          const block = buffer.slice(0, boundary)
          const delimiter = buffer.slice(boundary).match(/^\r?\n\r?\n/)?.[0] || '\n\n'
          buffer = buffer.slice(boundary + delimiter.length)
          consume(block)
        }
      }
      if (buffer.trim()) consume(buffer)
    } finally { reader.releaseLock() }
    return result
  },
  async structured(input) {
    const { signal, ...body } = input
    const response = await fetch('/api/ai/structured', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    if (!response.ok) throw new Error(await parseError(response))
    return response.json()
  },
  async image(input) {
    const { signal, ...body } = input
    const response = await fetch('/api/ai/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    if (!response.ok) throw new Error(await parseError(response))
    return response.json()
  },
}
