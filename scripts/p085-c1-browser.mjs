import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile('.env.postgres') } catch { /* caller may provide isolated test config */ }
const connectionString = process.env.DATABASE_URL_TEST
if (!connectionString) throw Error('DATABASE_URL_TEST is required for the C1 browser regression.')
const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(value => value && existsSync(value))
if (!chrome) throw Error('Chrome not found; set CHROME_BIN')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const freePort = () => new Promise((resolve, reject) => { const server = net.createServer(); server.on('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)) }) })
const wait = async (fn, label) => { for (let i = 0; i < 120; i++) { try { if (await fn()) return } catch {} await sleep(100) } throw Error(`Timed out: ${label}`) }
const pool = createPostgresPool(connectionString)
await migratePostgres(pool)
await pool.query('DELETE FROM identity_login_limits WHERE key_hash=ANY($1::char(64)[])', [['::ffff:127.0.0.1', '127.0.0.1'].map(value => createHash('sha256').update(`ip:${value}`).digest('hex'))])
await pool.end()

const apiPort = await freePort(), debugPort = await freePort()
const profile = await mkdtemp(path.join(os.tmpdir(), 'forge-p085-c1-chrome-'))
const origin = `http://127.0.0.1:${apiPort}`
const api = spawn(process.execPath, ['--experimental-strip-types', 'server/src/index.ts', '--api-only'], {
  cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'test', NODE_OPTIONS: '', HOST: '127.0.0.1', PORT: String(apiPort), FORGE_API_PORT: String(apiPort), CORS_ORIGINS: origin, DATABASE_URL: connectionString },
})
let logs = ''
api.stdout.setEncoding('utf8').on('data', chunk => { logs += chunk })
api.stderr.setEncoding('utf8').on('data', chunk => { logs += chunk })
let browser, socket
try {
  await wait(async () => (await fetch(`${origin}/api/v1/health`)).ok, 'PostgreSQL-backed auth API')
  const args = ['--headless=new', '--disable-gpu', `--remote-debugging-port=${debugPort}`, ...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`, `${origin}/api/v1/health`]
  if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox')
  browser = spawn(chrome, args, { stdio: 'ignore' })
  await wait(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 'Chrome DevTools')
  const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()
  const tab = tabs.find(item => item.type === 'page' && item.url.startsWith(`${origin}/`))
  assert.ok(tab, 'Chrome opened the API origin')
  socket = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  const pending = new Map(); let commandId = 0
  socket.addEventListener('message', event => { const message = JSON.parse(event.data); if (!message.id || !pending.has(message.id)) return; const item = pending.get(message.id); pending.delete(message.id); message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result) })
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++commandId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value }
  await call('Page.enable')
  await call('Page.navigate', { url: `${origin}/api/v1/health` })
  await wait(async () => (await evaluate('location.href')).startsWith(`${origin}/api/v1/health`), 'Chrome API origin navigation')
  await call('Runtime.enable')
  await call('Network.enable')
  const result = await evaluate(`(async()=>{
    const email='c1-browser-'+Date.now()+'-'+Math.random().toString(36).slice(2)+'@forge.example';
    const password='Browser-Test-Strong-Password-9!';
    const register=await fetch('/api/v1/auth/register',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,displayName:'Chrome Test'})});
    const registered=await register.json();
    const cookieReadable=document.cookie;
    const me=await fetch('/api/v1/auth/me',{credentials:'include'});
    const who=await me.json();
    const rejected=await fetch('/api/v1/auth/logout',{method:'POST',credentials:'include'});
    const rejectedBody=await rejected.json();
    return {registerStatus:register.status,userId:registered.data.user.id,csrfToken:registered.data.csrfToken,cookieReadable,meStatus:me.status,meUserId:who.data.user.id,rejectedStatus:rejected.status,rejectedCode:rejectedBody.error.code};
  })()`)
  assert.equal(result.registerStatus, 201)
  assert.ok(result.userId)
  assert.equal(result.meStatus, 200)
  assert.equal(result.meUserId, result.userId)
  assert.match(result.cookieReadable, /forge_csrf=/)
  assert.equal(result.cookieReadable.includes('forge_session='), false)
  assert.equal(result.rejectedStatus, 403)
  assert.equal(result.rejectedCode, 'CSRF')
  const cookies = await call('Network.getAllCookies')
  const sessionCookie = cookies.cookies.find(item => item.name === 'forge_session')
  const csrfCookie = cookies.cookies.find(item => item.name === 'forge_csrf')
  assert.ok(sessionCookie)
  assert.equal(sessionCookie.httpOnly, true)
  assert.equal(sessionCookie.sameSite, 'Lax')
  assert.ok(csrfCookie)
  assert.equal(csrfCookie.httpOnly, false)
  const logout = await evaluate(`(async()=>{const response=await fetch('/api/v1/auth/logout',{method:'POST',credentials:'include',headers:{'x-csrf-token':${JSON.stringify(result.csrfToken)}}});const body=await response.json();const after=await fetch('/api/v1/auth/me',{credentials:'include'});return {status:response.status,loggedOut:body.data.loggedOut,afterStatus:after.status}})()`)
  assert.equal(logout.status, 200)
  assert.equal(logout.loggedOut, true)
  assert.equal(logout.afterStatus, 401)
  assert.equal(logs.includes('Browser-Test-Strong-Password-9!'), false)
  assert.equal(logs.includes(result.csrfToken), false)
  console.log('PASS Chrome: registration, HttpOnly session, CSRF rejection, logout revocation, and private cookie behavior.')
} finally {
  socket?.close()
  browser?.kill('SIGTERM')
  api.kill('SIGTERM')
  await sleep(250)
  await rm(profile, { recursive: true, force: true })
}
