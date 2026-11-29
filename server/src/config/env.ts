export type ServerConfig = {
  host: string
  port: number
  environment: 'development' | 'test' | 'production'
  corsOrigins: ReadonlySet<string>
  maxBodyBytes: number
  apiOnly: boolean
  databaseUrl?: string
  sessionTtlSeconds: number
  sessionIdleSeconds: number
  loginFailureLimit: number
  loginFailureWindowSeconds: number
  registrationEnabled: boolean
}

export function isAgentTraceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.FORGE_AGENT_TRACE_ENABLED ?? 'true') === 'true'
}

const DEVELOPMENT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173']

export function parseOrigins(value: string | undefined, environment: ServerConfig['environment']): ReadonlySet<string> {
  const entries = value?.split(',').map(item => item.trim()).filter(Boolean)
  if (!entries?.length) {
    if (environment === 'production') throw new Error('CORS_ORIGINS must list allowed browser origins in production.')
    return new Set(DEVELOPMENT_ORIGINS)
  }
  const origins = entries.map(entry => {
    let parsed: URL
    try { parsed = new URL(entry) } catch { throw new Error('CORS_ORIGINS contains an invalid origin.') }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== entry || parsed.username || parsed.password) {
      throw new Error('CORS_ORIGINS entries must be plain HTTP or HTTPS origins without paths or credentials.')
    }
    return parsed.origin
  })
  return new Set(origins)
}

function positiveInteger(value: string | undefined, fallback: number, name: string, max: number): number {
  if (value === undefined || value === '') return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) throw new Error(`${name} must be an integer between 1 and ${max}.`)
  return parsed
}

function booleanValue(value: string | undefined, fallback: boolean, name: string): boolean {
  if (value === undefined || value === '') return fallback
  if (value === 'true') return true
  if (value === 'false') return false
  throw new Error(`${name} must be true or false.`)
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env, args = process.argv): ServerConfig {
  const environment = env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development'
  const apiOnly = args.includes('--api-only')
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: positiveInteger(env.FORGE_API_PORT || env.PORT, apiOnly ? 8787 : 4173, 'PORT', 65535),
    environment,
    corsOrigins: parseOrigins(env.CORS_ORIGINS, environment),
    maxBodyBytes: positiveInteger(env.API_MAX_BODY_BYTES, 64 * 1024, 'API_MAX_BODY_BYTES', 1024 * 1024),
    apiOnly,
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    sessionTtlSeconds: positiveInteger(env.AUTH_SESSION_TTL_SECONDS, 60 * 60 * 24 * 7, 'AUTH_SESSION_TTL_SECONDS', 60 * 60 * 24 * 30),
    sessionIdleSeconds: positiveInteger(env.AUTH_SESSION_IDLE_SECONDS, 60 * 30, 'AUTH_SESSION_IDLE_SECONDS', 60 * 60 * 24),
    loginFailureLimit: positiveInteger(env.AUTH_LOGIN_FAILURE_LIMIT, 5, 'AUTH_LOGIN_FAILURE_LIMIT', 100),
    loginFailureWindowSeconds: positiveInteger(env.AUTH_LOGIN_FAILURE_WINDOW_SECONDS, 15 * 60, 'AUTH_LOGIN_FAILURE_WINDOW_SECONDS', 24 * 60 * 60),
    registrationEnabled: booleanValue(env.AUTH_REGISTRATION_ENABLED, environment !== 'production', 'AUTH_REGISTRATION_ENABLED'),
  }
}
