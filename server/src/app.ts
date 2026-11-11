import { createApiHandler } from './api/router.ts'
import type { ServerConfig } from './config/env.ts'
import type { Pool } from 'pg'

export function createForgeApi(config: Pick<ServerConfig, 'corsOrigins' | 'maxBodyBytes' | 'environment' | 'sessionTtlSeconds' | 'sessionIdleSeconds' | 'loginFailureLimit' | 'loginFailureWindowSeconds' | 'registrationEnabled'>, pool?: Pool) {
  return { handle: createApiHandler(config, pool) }
}
