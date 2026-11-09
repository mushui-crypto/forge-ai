export type Capability = 'text-generation' | 'streaming' | 'structured-output' | 'tool-calling' | 'image-generation'
export type ProviderDefinition = { id: string; name: string; adapter: 'tokenbox'; protocols: string[] }
export type ModelDefinition = { id: string; providerId: string; capabilities: Capability[] }
export type ModelRole = 'llm' | 'image'

export const providerRegistry: Record<string, ProviderDefinition> = {
  tokenbox: { id: 'tokenbox', name: 'TokenBox', adapter: 'tokenbox', protocols: ['openai-chat-completions', 'openai-images'] },
}

export const capabilityRegistry: Record<Capability, { label: string; gatewaySupported: boolean }> = {
  'text-generation': { label: '文本生成', gatewaySupported: true },
  streaming: { label: '流式响应', gatewaySupported: true },
  'structured-output': { label: '结构化输出', gatewaySupported: true },
  'tool-calling': { label: '工具调用', gatewaySupported: false },
  'image-generation': { label: '图片生成', gatewaySupported: true },
}

export function modelDefinition(modelId: string, role: ModelRole = 'llm'): ModelDefinition {
  return { id: modelId, providerId: 'tokenbox', capabilities: role === 'image' ? ['image-generation'] : ['text-generation', 'streaming', 'structured-output'] }
}
