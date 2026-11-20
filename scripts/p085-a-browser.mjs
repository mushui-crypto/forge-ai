import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(value => value && existsSync(value))
if (!chrome) throw Error('Chrome not found; set CHROME_BIN')
const root = process.cwd()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer()
  server.on('error', reject)
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)) })
})
const wait = async (fn, label) => {
  for (let i = 0; i < 120; i++) { try { if (await fn()) return } catch {} await sleep(100) }
  throw Error(`Timed out: ${label}`)
}

const apiPort = await freePort(), webPort = await freePort(), debugPort = await freePort()
const profile = await mkdtemp(path.join(os.tmpdir(), 'forge-p085-a-chrome-'))
const api = spawn(process.execPath, ['--experimental-strip-types', 'server/src/index.ts', '--api-only'], {
  cwd: root, stdio: 'ignore', env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(apiPort), FORGE_API_PORT: String(apiPort), CORS_ORIGINS: `http://127.0.0.1:${webPort}` },
})
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], {
  cwd: root, stdio: 'ignore', env: { ...process.env, FORGE_SERVER_PORT: String(apiPort) },
})
let browser
let socket
try {
  await wait(async () => (await fetch(`http://127.0.0.1:${apiPort}/api/v1/health`)).ok, 'independent API process')
  await wait(async () => (await fetch(`http://127.0.0.1:${webPort}/`)).ok, 'Vite frontend')
  const args = ['--headless=new', '--disable-gpu', `--remote-debugging-port=${debugPort}`, ...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`, `http://127.0.0.1:${webPort}/`]
  if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox')
  browser = spawn(chrome, args, { stdio: 'ignore' })
  await wait(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 'Chrome DevTools')

  const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()
  const tab = tabs.find(item => item.type === 'page' && item.url.startsWith(`http://127.0.0.1:${webPort}/`))
  assert.ok(tab, 'Vite page opened in Chrome')
  socket = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  const pending = new Map(); let commandId = 0
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const item = pending.get(message.id); pending.delete(message.id)
    message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result)
  })
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++commandId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        return result.result.value
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('Execution context was destroyed') || attempt === 3) throw error
        await sleep(150)
      }
    }
    throw Error('Chrome execution context did not stabilize.')
  }
  await call('Runtime.enable')
  await wait(async () => (await evaluate('document.readyState')) === 'complete', 'frontend page')
  const result = await evaluate(`(async()=>{
    const {apiClient,ApiClientError}=await import('http://127.0.0.1:${webPort}/src/api/client.ts');
    const health=await apiClient.get('/api/v1/health');
    let missing=null;try{await apiClient.get('/api/v1/not-implemented')}catch(error){missing={isApiError:error instanceof ApiClientError,code:error.code,status:error.status,requestId:error.requestId}}
    const auth=await fetch('/api/v1/auth/me');const authEnvelope=await auth.json();
    return {health,missing,title:document.title,authStatus:auth.status,authCode:authEnvelope.error?.code};
  })()`)
  assert.deepEqual(result.health, { status: 'ok' })
  assert.equal(result.missing.isApiError, true)
  assert.equal(result.missing.code, 'NOT_FOUND')
  assert.equal(result.missing.status, 404)
  assert.ok(result.missing.requestId)
  assert.ok(result.title)
  assert.equal(result.authStatus, 401)
  assert.equal(result.authCode, 'UNAUTHENTICATED')
  console.log('PASS Chrome: frontend API Client reaches the backend through Vite Proxy; auth storage returns an unauthenticated response.')
} finally {
  socket?.close()
  browser?.kill('SIGTERM')
  vite.kill('SIGTERM')
  api.kill('SIGTERM')
  await sleep(250)
  await rm(profile, { recursive: true, force: true })
}
