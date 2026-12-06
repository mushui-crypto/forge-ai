import type { Pool } from 'pg'
import { getTokenBoxConfig } from '../../../tokenbox-gateway.mjs'
import { findActiveRoute } from './provider-repository.ts'
import { decryptProviderKey } from './provider-crypto.ts'

export type ModelRole = 'llm' | 'image'

export type ResolvedRoute = {
  providerId: string
  source: 'route_table' | 'env'
  baseUrl: string
  apiKey: string
  modelId: string
}

export type RouteResolver = (role: ModelRole, env?: NodeJS.ProcessEnv) => Promise<ResolvedRoute | null>

const TTL_MS = 5_000
const cache = new Map<ModelRole, { value: ResolvedRoute | null; at: number }>()

/** 路由变更后调用，主动失效缓存（T6 管理 API 会调用）。 */
export function invalidateRouteCache(role?: ModelRole): void {
  if (role) cache.delete(role)
  else cache.clear()
}

/** 支持分辨率选择（2048/4096）的图片模型，可由环境变量扩展，默认含 gpt-image-2.6。 */
export function imageSizeSelectionModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.FORGE_IMAGE_SIZE_SELECTION_MODELS
  if (!raw) return []
  return raw.split(',').map(item => item.trim()).filter(Boolean)
}

/**
 * 每次派发解析一次路由：优先读 model_route（短 TTL 缓存），无可用路由时回退环境变量。
 * 返回的配置在本次请求内固定（含整个流式过程）。
 */
export function createRouteResolver(pool: Pool): RouteResolver {
  return async function resolveRoute(role, env = process.env): Promise<ResolvedRoute | null> {
    const now = Date.now()
    const cached = cache.get(role)
    if (cached && now - cached.at < TTL_MS) return cached.value

    let value: ResolvedRoute | null = null
    const route = await findActiveRoute(pool, role)
    if (route) {
      value = {
        providerId: route.provider.id,
        source: 'route_table',
        baseUrl: route.provider.baseUrl,
        apiKey: decryptProviderKey(route.provider.apiKeyEncrypted),
        modelId: route.route.modelId,
      }
    } else {
      const config = getTokenBoxConfig(env)
      const part = role === 'llm' ? config.llm : config.image
      if (part.configured) {
        value = { providerId: 'env', source: 'env', baseUrl: config.baseUrl, apiKey: part.key, modelId: part.modelId }
      }
    }
    cache.set(role, { value, at: now })
    return value
  }
}
