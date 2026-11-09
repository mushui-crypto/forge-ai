import { createServer } from 'node:http'
import { existsSync, createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTokenBoxHandler, getTokenBoxConfig } from './tokenbox-gateway.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
if (existsSync(path.join(root, '.env')) && typeof process.loadEnvFile === 'function') process.loadEnvFile(path.join(root, '.env'))
const publicDir = path.join(root, 'dist')
const usageLog = []
const handleAi = createTokenBoxHandler({ usageLog })
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' }

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  if (url.pathname.startsWith('/api/ai/')) return handleAi(req, res, url.pathname)
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end() }
  if (!existsSync(publicDir)) { res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Run npm run build before npm start.') }
  let decoded
  try { decoded = decodeURIComponent(url.pathname) } catch { res.writeHead(400); return res.end() }
  const candidate = path.resolve(publicDir, `.${decoded}`)
  if (candidate !== publicDir && !candidate.startsWith(`${publicDir}${path.sep}`)) { res.writeHead(403); return res.end() }
  let file = candidate
  try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html') }
  catch { file = path.join(publicDir, 'index.html') }
  try {
    const info = await stat(file)
    if (!info.isFile()) throw new Error('not a file')
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'content-length': info.size, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(res)
  } catch { res.writeHead(404); res.end() }
})

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 4173)
server.listen(port, host, () => {
  const config = getTokenBoxConfig()
  const configured = [config.llm.configured && `LLM ${config.llm.modelId}`, config.image.configured && `Image ${config.image.modelId}`].filter(Boolean).join(', ')
  console.log(`FORGE AI server listening on http://${host}:${port} (${configured || 'TokenBox providers not configured'})`)
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)))
