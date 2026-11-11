import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createForgeApi } from './app.ts'
import { loadServerConfig } from './config/env.ts'
import { createTokenBoxHandler } from '../tokenbox-gateway.mjs'
import { apiFailure } from './shared/api-response.ts'
import { createPostgresPool } from './persistence/postgres.ts'
import { IdentityService } from './modules/identity/service.ts'
import { ServerAgentRunner } from './modules/agent-runtime/runner.ts'
import type { Pool } from 'pg'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function loadLocalEnvironment(): void {
  if (typeof process.loadEnvFile !== 'function') return
  for (const filename of ['.env', '.env.postgres']) {
    const envPath = path.join(root, filename)
    if (existsSync(envPath)) process.loadEnvFile(envPath)
  }
}

function writeJsonError(response: import('node:http').ServerResponse, status: number, code: string, message: string, requestId: string): void {
  if (response.headersSent) { response.destroy(); return }
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-request-id': requestId })
  response.end(JSON.stringify(apiFailure(code, message, requestId)))
}

function staticHandler(publicDir: string) {
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8',
  }
  return async (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse): Promise<void> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { allow: 'GET, HEAD' }); response.end(); return }
    if (!existsSync(publicDir)) { response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }); response.end('Run npm run build before npm start.'); return }
    let decoded: string
    try { decoded = decodeURIComponent(new URL(request.url || '/', 'http://localhost').pathname) }
    catch { response.writeHead(400); response.end(); return }
    const candidate = path.resolve(publicDir, `.${decoded}`)
    if (candidate !== publicDir && !candidate.startsWith(`${publicDir}${path.sep}`)) { response.writeHead(403); response.end(); return }
    let file = candidate
    try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html') }
    catch { file = path.join(publicDir, 'index.html') }
    try {
      const info = await stat(file)
      if (!info.isFile()) throw new Error('not a file')
      response.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'content-length': info.size, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
      if (request.method === 'HEAD') { response.end(); return }
      createReadStream(file).pipe(response)
    } catch { response.writeHead(404); response.end() }
  }
}

export function createForgeServer(config = loadServerConfig(), injectedPool?: Pool) {
  const ownsPool = !injectedPool
  const pool: Pool | undefined = injectedPool || (config.databaseUrl ? createPostgresPool(config.databaseUrl) : undefined)
  const api = createForgeApi(config, pool)
  const runtimeEnabled = ownsPool && Boolean(pool) && process.env.FORGE_AGENT_RUNTIME_ENABLED !== 'false'
  const runner = runtimeEnabled && pool ? new ServerAgentRunner(pool, new IdentityService(pool, config)) : undefined
  let workerTimer: ReturnType<typeof setTimeout> | undefined
  const pump = () => {
    if (!runner || runner.isStopped) return
    void runner.runOnce().catch(error => console.error(JSON.stringify({ event:'agent.worker.error', errorType:error instanceof Error?error.name:'UnknownError' }))).finally(() => {
      if(!runner.isStopped){workerTimer=setTimeout(pump, 500);workerTimer.unref()}
    })
  }
  const usageLog: unknown[] = []
  const handleTokenBox = createTokenBoxHandler({ usageLog })
  const publicDir = path.join(root, 'dist')
  const serveStatic = staticHandler(publicDir)
  const server: Server = createServer(async (request, response) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname
    try {
      if (await api.handle(request, response)) return
      if (pathname.startsWith('/api/ai/')) { await handleTokenBox(request, response, pathname); return }
      if (config.apiOnly) {
        const requestId = crypto.randomUUID()
        writeJsonError(response, 404, 'NOT_FOUND', 'Route not found.', requestId)
        return
      }
      await serveStatic(request, response)
    } catch (error) {
      const requestId = crypto.randomUUID()
      console.error(JSON.stringify({ event: 'http.request.error', requestId, errorType: error instanceof Error ? error.name : 'UnknownError' }))
      writeJsonError(response, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.', requestId)
    }
  })
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  server.keepAliveTimeout = 5_000
  server.maxHeadersCount = 100
  if (runner) { workerTimer=setTimeout(pump, 500);workerTimer.unref() }
  if (ownsPool) server.on('close', () => {
    if(workerTimer)clearTimeout(workerTimer)
    runner?.stop()
    void (runner?.waitForIdle()??Promise.resolve()).then(()=>pool?.end()).catch(error=>console.error(JSON.stringify({event:'server.shutdown.worker-error',errorType:error instanceof Error?error.name:'UnknownError'})))
  })
  return server
}

export function startServer(): Server {
  loadLocalEnvironment()
  const config = loadServerConfig()
  const server = createForgeServer(config)
  server.listen(config.port, config.host, () => {
    console.info(JSON.stringify({ event: 'server.started', service: 'forge-ai', host: config.host, port: config.port, apiPrefix: '/api/v1', apiOnly: config.apiOnly }))
  })
  let closing = false
  const shutdown = (signal: NodeJS.Signals) => {
    if (closing) { server.closeAllConnections(); return }
    closing = true
    console.info(JSON.stringify({ event: 'server.shutdown', signal }))
    const forceTimer = setTimeout(() => server.closeAllConnections(), 10_000)
    forceTimer.unref()
    server.close(error => {
      clearTimeout(forceTimer)
      if (error) { console.error(JSON.stringify({ event: 'server.shutdown.error', errorType: error.name })); process.exitCode = 1 }
    })
    server.closeIdleConnections()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  return server
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { startServer() }
  catch (error) {
    console.error(JSON.stringify({ event: 'server.start.error', errorType: error instanceof Error ? error.name : 'UnknownError', message: 'Server configuration or startup failed.' }))
    process.exitCode = 1
  }
}
