import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* caller may inject an isolated database */ }
const connectionString = process.env.DATABASE_URL_TEST
const ORIGIN = 'http://127.0.0.1:4173'
const CLIENT_IP = '127.0.0.2' // isolate this file's IP lockout from parallel integration tests
const config = (overrides = {}) => ({ host: '127.0.0.1', port: 0, environment: 'test', corsOrigins: new Set([ORIGIN]), maxBodyBytes: 64 * 1024, apiOnly: true, sessionTtlSeconds: 60 * 60, sessionIdleSeconds: 60 * 30, loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true, ...overrides })

async function withApi(pool, options, callback) {
  const server = createForgeServer(config(options), pool)
  server.on('connection', socket => { Object.defineProperty(socket, 'remoteAddress', { configurable: true, value: CLIENT_IP }) })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const base = `http://127.0.0.1:${server.address().port}`
  try { await callback(base) } finally { await new Promise(resolve => server.close(resolve)) }
}
const parseSetCookies = response => response.headers.getSetCookie().map(value => value.split(';', 1)[0])
const cookieHeader = cookies => cookies.join('; ')
const cookieValue = (cookies, name) => cookies.find(value => value.startsWith(`${name}=`))?.slice(name.length + 1)
const jsonRequest = (base, path, { method = 'GET', body, cookies, csrf, origin = ORIGIN } = {}) => fetch(`${base}${path}`, {
  method,
  headers: { ...(origin === null ? {} : { origin }), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookies ? { cookie: cookieHeader(cookies) } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

test('P08.5-C1 Identity & Session PostgreSQL/API integration', { skip: !connectionString }, async t => {
  const pool = createPostgresPool(connectionString, { max: 8 })
  t.after(() => pool.end())
  await migratePostgres(pool)
  const localIpKeys = [`::ffff:${CLIENT_IP}`, CLIENT_IP].map(value => createHash('sha256').update(`ip:${value}`).digest('hex'))
  await pool.query('DELETE FROM identity_login_limits WHERE key_hash=ANY($1::char(64)[])', [localIpKeys])
  const suffix = randomUUID()
  const emailA = `c1-a-${suffix}@forge.example`
  const emailB = `c1-b-${suffix}@forge.example`
  const password = 'Forge-C1-Test-Password-42!'

  await withApi(pool, {}, async base => {
    const anonymousMe = await jsonRequest(base, '/api/v1/auth/me')
    assert.equal(anonymousMe.status, 401)
    assert.equal((await anonymousMe.json()).error.code, 'UNAUTHENTICATED')
    const anonymousSessions = await jsonRequest(base, '/api/v1/auth/sessions')
    assert.equal(anonymousSessions.status, 401)

    const noOrigin = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: emailA, password, displayName: 'User A' }, origin: null })
    assert.equal(noOrigin.status, 403)
    assert.equal((await noOrigin.json()).error.code, 'CSRF')

    const registerA = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: emailA, password, displayName: 'User A' } })
    assert.equal(registerA.status, 201)
    const registeredA = await registerA.json()
    assert.equal(registeredA.error, null)
    assert.equal(registeredA.data.user.email, emailA)
    assert.equal(JSON.stringify(registeredA).includes(password), false)
    assert.equal(JSON.stringify(registeredA).includes('passwordHash'), false)
    const cookiesA1 = parseSetCookies(registerA)
    const csrfA1 = registeredA.data.csrfToken
    assert.equal(cookiesA1.length, 2)
    assert.match(cookiesA1[0], /^forge_session=/)
    assert.match(cookiesA1[1], /^forge_csrf=/)
    const sessionCookieA1 = cookieValue(cookiesA1, 'forge_session')
    const storedToken = await pool.query('SELECT token_hash,csrf_token,password_hash FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id WHERE u.id=$1', [registeredA.data.user.id])
    assert.notEqual(storedToken.rows[0].token_hash, sessionCookieA1)
    assert.match(storedToken.rows[0].password_hash, /^\$argon2id\$/)

    const duplicate = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: emailA.toUpperCase(), password, displayName: 'User A' } })
    assert.equal(duplicate.status, 409)
    assert.equal((await duplicate.json()).error.code, 'EMAIL_UNAVAILABLE')
    const invalid = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: `bad-${suffix}`, password: 'short' } })
    assert.equal(invalid.status, 400)

    const digestA1 = createHash('sha256').update(sessionCookieA1).digest('hex')
    await pool.query("UPDATE identity_sessions SET idle_expires_at=now()+interval '5 minutes' WHERE token_hash=$1", [digestA1])
    const meA1 = await jsonRequest(base, '/api/v1/auth/me', { cookies: cookiesA1 })
    assert.equal(meA1.status, 200)
    assert.deepEqual((await meA1.json()).data, registeredA.data)
    const refreshed = await pool.query("SELECT idle_expires_at>now()+interval '20 minutes' AS renewed FROM identity_sessions WHERE token_hash=$1", [digestA1])
    assert.equal(refreshed.rows[0].renewed, true)
    const noCsrf = await jsonRequest(base, '/api/v1/auth/logout', { method: 'POST', cookies: cookiesA1 })
    assert.equal(noCsrf.status, 403)
    const evilOrigin = await jsonRequest(base, '/api/v1/auth/logout', { method: 'POST', cookies: cookiesA1, csrf: csrfA1, origin: 'https://attacker.invalid' })
    assert.equal(evilOrigin.status, 403)

    const loginA = await jsonRequest(base, '/api/v1/auth/login', { method: 'POST', body: { email: emailA.toUpperCase(), password } })
    assert.equal(loginA.status, 200)
    const loggedInA = await loginA.json()
    const cookiesA2 = parseSetCookies(loginA)
    const csrfA2 = loggedInA.data.csrfToken
    assert.notEqual(cookieValue(cookiesA1, 'forge_session'), cookieValue(cookiesA2, 'forge_session'))
    const loginWrong = await jsonRequest(base, '/api/v1/auth/login', { method: 'POST', body: { email: emailA, password: 'Wrong-Passphrase-000!' } })
    assert.equal(loginWrong.status, 401)
    assert.equal((await loginWrong.json()).error.message, (await jsonRequest(base, '/api/v1/auth/login', { method: 'POST', body: { email: `missing-${suffix}@forge.example`, password } }).then(r => r.json())).error.message)
    const meA2 = await jsonRequest(base, '/api/v1/auth/me', { cookies: cookiesA2 })
    assert.deepEqual((await meA2.json()).data, loggedInA.data)
    const sessionsA = await (await jsonRequest(base, '/api/v1/auth/sessions', { cookies: cookiesA2 })).json()
    assert.equal(sessionsA.data.sessions.length, 2)
    assert.equal(sessionsA.data.sessions.filter(item => item.isCurrent).length, 1)

    const registerB = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: emailB, password, displayName: 'User B' } })
    assert.equal(registerB.status, 201)
    const registeredB = await registerB.json()
    const cookiesB = parseSetCookies(registerB)
    const csrfB = registeredB.data.csrfToken
    const userBRevokesA = await jsonRequest(base, `/api/v1/auth/sessions/${loggedInA.data.user.id}`, { method: 'DELETE', cookies: cookiesB, csrf: csrfB })
    assert.equal(userBRevokesA.status, 404)
    assert.equal((await jsonRequest(base, '/api/v1/auth/me', { cookies: cookiesA2 })).status, 200)
    const listB = await (await jsonRequest(base, '/api/v1/auth/sessions', { cookies: cookiesB })).json()
    assert.equal(listB.data.sessions.length, 1)
    await pool.query("UPDATE identity_users SET status='suspended' WHERE id=$1", [registeredB.data.user.id])
    assert.equal((await jsonRequest(base, '/api/v1/auth/me', { cookies: cookiesB })).status, 401)
    await pool.query("UPDATE identity_users SET status='active' WHERE id=$1", [registeredB.data.user.id])

    const revokeA1 = await jsonRequest(base, `/api/v1/auth/sessions/${sessionsA.data.sessions.find(item => !item.isCurrent).id}`, { method: 'DELETE', cookies: cookiesA2, csrf: csrfA2 })
    assert.equal(revokeA1.status, 200)
    const sessionsAfterRevoke = await (await jsonRequest(base, '/api/v1/auth/sessions', { cookies: cookiesA2 })).json()
    assert.equal(sessionsAfterRevoke.data.sessions.filter(item => item.revokedAt).length, 1)
    const logoutA = await jsonRequest(base, '/api/v1/auth/logout', { method: 'POST', cookies: cookiesA2, csrf: csrfA2 })
    assert.equal(logoutA.status, 200)
    assert.equal((await jsonRequest(base, '/api/v1/auth/me', { cookies: cookiesA2 })).status, 401)
    assert.ok(parseSetCookies(logoutA).every(value => value.endsWith('=')))

    for (let attempt = 0; attempt < 3; attempt++) {
      const failed = await jsonRequest(base, '/api/v1/auth/login', { method: 'POST', body: { email: emailB, password: `wrong-${attempt}` } })
      assert.equal(failed.status, 401)
    }
    const limited = await jsonRequest(base, '/api/v1/auth/login', { method: 'POST', body: { email: emailB, password } })
    assert.equal(limited.status, 429)
    assert.ok(Number(limited.headers.get('retry-after')) > 0)

    await pool.query('DELETE FROM identity_login_limits WHERE key_hash=ANY($1::char(64)[])', [[...localIpKeys, createHash('sha256').update(`email:${emailB}`).digest('hex')]])
    const concurrentFailures = await Promise.all(Array.from({ length: 10 }, (_, attempt) => jsonRequest(base, '/api/v1/auth/login', { method: 'POST', body: { email: emailB, password: `parallel-wrong-${attempt}` } })))
    assert.equal(concurrentFailures.filter(item => item.status === 401).length, 5)
    assert.equal(concurrentFailures.filter(item => item.status === 429).length, 5)
  })

  await withApi(pool, { sessionTtlSeconds: 1, sessionIdleSeconds: 1 }, async base => {
    const expiringEmail = `c1-expiry-${suffix}@forge.example`
    const registered = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: expiringEmail, password } })
    const cookies = parseSetCookies(registered)
    await new Promise(resolve => setTimeout(resolve, 1200))
    assert.equal((await jsonRequest(base, '/api/v1/auth/me', { cookies })).status, 401)
  })

  await withApi(pool, { environment: 'production', registrationEnabled: false }, async base => {
    const disabled = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: `c1-disabled-${suffix}@forge.example`, password } })
    assert.equal(disabled.status, 403)
    assert.equal((await disabled.json()).error.code, 'REGISTRATION_DISABLED')
  })

  await withApi(pool, { environment: 'production', registrationEnabled: true }, async base => {
    const secure = await jsonRequest(base, '/api/v1/auth/register', { method: 'POST', body: { email: `c1-secure-${suffix}@forge.example`, password } })
    const setCookies = secure.headers.getSetCookie()
    assert.equal(setCookies.length, 2)
    assert.ok(setCookies.some(value => value.startsWith('__Host-forge_session=') && value.includes('HttpOnly') && value.includes('Secure') && value.includes('SameSite=Lax') && value.includes('Path=/')))
    assert.ok(setCookies.some(value => value.startsWith('forge_csrf=') && value.includes('Secure') && !value.includes('HttpOnly')))
  })
})
