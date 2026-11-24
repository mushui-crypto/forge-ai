import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import argon2 from 'argon2'
import type { Pool, PoolClient } from 'pg'
import { withTransaction, type DbExecutor } from '../../persistence/postgres.ts'

export type PublicUser = { id: string; email: string; displayName: string; status: string; createdAt: string; lastLoginAt: string | null }
export type IssuedSession = { sessionId: string; token: string; csrfToken: string; expiresAt: string; user: PublicUser }
export type AuthenticatedSession = { id: string; userId: string; tokenHash: string; csrfToken: string; expiresAt: string; user: PublicUser }
export class IdentityError extends Error {
  readonly code: 'VALIDATION' | 'EMAIL_UNAVAILABLE' | 'PROJECT_DELETE_RESTRICTED' | 'PROJECT_DELETION_PENDING' | 'LOGIN_REJECTED' | 'RATE_LIMITED' | 'UNAUTHENTICATED' | 'NOT_FOUND' | 'FORBIDDEN' | 'CSRF' | 'DATABASE' | 'REGISTRATION_DISABLED'
  readonly status: number
  readonly retryAfterSeconds?: number
  constructor(code: IdentityError['code'], message: string, status: number, retryAfterSeconds?: number) { super(message); this.code = code; this.status = status; this.retryAfterSeconds = retryAfterSeconds; this.name = 'IdentityError' }
}

const ARGON_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const
// A fixed non-user comparator avoids a second Argon2 hash on unknown-account login paths.
const DUMMY_PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$8Ln/88O3uFLYJFoBBU1X6A$1A0qH3lE1xvWQJrb7Ab2pSovVmfNX6By34u24OJH/A8'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PASSWORD_MAX_BYTES = 1024
const toPublicUser = (row: { id: string; email: string; display_name: string; status: string; created_at: Date | string; last_login_at: Date | string | null }): PublicUser => ({
  id: row.id, email: row.email, displayName: row.display_name, status: row.status,
  createdAt: new Date(row.created_at).toISOString(), lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
})
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const normalizedEmail = (email: string) => email.trim().normalize('NFKC').toLocaleLowerCase('en-US')

export class IdentityService {
  private readonly pool: Pool
  private readonly options: { sessionTtlSeconds: number; sessionIdleSeconds: number; loginFailureLimit: number; loginFailureWindowSeconds: number }
  constructor(pool: Pool, options: IdentityService['options']) { this.pool = pool; this.options = options }

  validateCredentials(emailValue: unknown, passwordValue: unknown, displayNameValue?: unknown) {
    if (typeof emailValue !== 'string' || typeof passwordValue !== 'string') throw new IdentityError('VALIDATION', 'Enter a valid email and password.', 400)
    const email = normalizedEmail(emailValue)
    if (email.length > 254 || !EMAIL_RE.test(email)) throw new IdentityError('VALIDATION', 'Enter a valid email and password.', 400)
    if (Array.from(passwordValue).length < 6 || Buffer.byteLength(passwordValue, 'utf8') > PASSWORD_MAX_BYTES) throw new IdentityError('VALIDATION', 'Password must contain at least 6 characters and at most 1024 UTF-8 bytes.', 400)
    const displayName = typeof displayNameValue === 'string' ? displayNameValue.trim() : ''
    if (displayNameValue !== undefined && (!displayName || displayName.length > 80)) throw new IdentityError('VALIDATION', 'Display name must be between 1 and 80 characters.', 400)
    return { email, password: passwordValue, displayName: displayName || email.slice(0, email.indexOf('@')) }
  }

  async register(emailValue: unknown, passwordValue: unknown, displayNameValue: unknown, provision?: (client: PoolClient, user: PublicUser) => Promise<void>): Promise<IssuedSession> {
    const input = this.validateCredentials(emailValue, passwordValue, displayNameValue)
    const passwordHash = await argon2.hash(input.password, ARGON_OPTIONS)
    const userId = randomUUID()
    const email = String(emailValue).trim().normalize('NFKC')
    try {
      return await withTransaction(this.pool, async ({ client }) => {
        const inserted = await client.query<{ id: string; email: string; display_name: string; status: string; created_at: Date; last_login_at: Date | null }>(
          'INSERT INTO identity_users(id,email,email_normalized,password_hash,display_name,status) VALUES($1,$2,$3,$4,$5,\'active\') RETURNING id,email,display_name,status,created_at,last_login_at',
          [userId, email, input.email, passwordHash, input.displayName])
        const user = toPublicUser(inserted.rows[0]!)
        await provision?.(client, user)
        return this.createSession(user, undefined, client)
      })
    } catch (error) {
      if (isPgCode(error, '23505')) throw new IdentityError('EMAIL_UNAVAILABLE', 'This email cannot be registered.', 409)
      throw error
    }
  }

  async login(emailValue: unknown, passwordValue: unknown, ipAddress: string, userAgent: string | undefined): Promise<IssuedSession> {
    if (typeof emailValue !== 'string' || typeof passwordValue !== 'string' || Buffer.byteLength(passwordValue, 'utf8') > PASSWORD_MAX_BYTES) throw new IdentityError('LOGIN_REJECTED', 'Email or password is incorrect.', 401)
    const emailKey = sha256(`email:${normalizedEmail(emailValue)}`)
    const ipKey = sha256(`ip:${ipAddress || 'unknown'}`)
    const keys = [emailKey, ipKey]
    const outcome = await withTransaction(this.pool, async ({ client }) => {
      // Serialize attempts on both account and source IP so concurrent requests cannot race past the failure limit.
      const lockKeys = keys.map(key => BigInt(`0x${key.slice(0, 15)}`).toString()).sort()
      for (const lockKey of lockKeys) await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockKey])
      const blockedFor = await this.getBlockSeconds(keys, client)
      if (blockedFor > 0) return { blockedFor } as const
      const result = await client.query<{ id: string; email: string; display_name: string; status: string; created_at: Date; last_login_at: Date | null; password_hash: string }>('SELECT id,email,display_name,status,created_at,last_login_at,password_hash FROM identity_users WHERE email_normalized=$1', [normalizedEmail(emailValue)])
      const row = result.rows[0]
      const validHash = row?.password_hash || DUMMY_PASSWORD_HASH
      let validPassword: boolean
      try { validPassword = await argon2.verify(validHash, passwordValue) } catch { validPassword = false }
      if (!row || !validPassword || row.status !== 'active') {
        await this.recordFailure(keys, client)
        return { rejected: true } as const
      }
      await client.query('DELETE FROM identity_login_limits WHERE key_hash=ANY($1::char(64)[])', [keys])
      const updated = await client.query<{ last_login_at: Date }>('UPDATE identity_users SET last_login_at=now(), updated_at=now() WHERE id=$1 RETURNING last_login_at', [row.id])
      const user = toPublicUser({ ...row, last_login_at: updated.rows[0]!.last_login_at })
      return { issued: await this.createSession(user, userAgent, client) } as const
    })
    if ('blockedFor' in outcome) throw new IdentityError('RATE_LIMITED', 'Too many sign-in attempts. Try again later.', 429, outcome.blockedFor)
    if ('rejected' in outcome) throw new IdentityError('LOGIN_REJECTED', 'Email or password is incorrect.', 401)
    return outcome.issued
  }

  async authenticate(token: string | undefined): Promise<AuthenticatedSession | null> {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
    const tokenHash = sha256(token)
    const result = await this.pool.query<{ id: string; identity_user_id: string; user_id: string; token_hash: string; csrf_token: string; expires_at: Date; revoked_at: Date | null; email: string; display_name: string; status: string; created_at: Date; last_login_at: Date | null }>(
      `SELECT s.id,u.id AS identity_user_id,s.user_id,s.token_hash,s.csrf_token,s.expires_at,s.revoked_at,u.email,u.display_name,u.status,u.created_at,u.last_login_at
       FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id
       WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.idle_expires_at>now() AND s.expires_at>now() AND u.status='active'`, [tokenHash])
    const row = result.rows[0]
    if (!row) return null
    await this.pool.query('UPDATE identity_sessions SET last_seen_at=now(), idle_expires_at=LEAST(now()+($2::int * interval \'1 second\'),expires_at) WHERE id=$1', [row.id, this.options.sessionIdleSeconds])
    return { id: row.id, userId: row.user_id, tokenHash: row.token_hash, csrfToken: row.csrf_token, expiresAt: new Date(row.expires_at).toISOString(), user: toPublicUser({ ...row, id: row.identity_user_id }) }
  }

  /** Hold the active session row until the caller's business transaction commits.
   * Session revocation then serializes with writes: a revocation committed first
   * rejects the write; a write that acquired this lock first commits before revoke.
   */
  async lockActiveSession(executor: DbExecutor, session: Pick<AuthenticatedSession, 'id'|'userId'|'tokenHash'>): Promise<void> {
    const result = await executor.query(
      `SELECT id FROM identity_sessions
       WHERE id=$1 AND user_id=$2 AND token_hash=$3 AND revoked_at IS NULL
         AND idle_expires_at>now() AND expires_at>now()
       FOR SHARE`, [session.id, session.userId, session.tokenHash])
    if (!result.rowCount) throw new IdentityError('UNAUTHENTICATED', 'Session has expired or been revoked.', 401)
  }

  async listSessions(userId: string, currentSessionId: string) {
    const result = await this.pool.query<{ id: string; created_at: Date; last_seen_at: Date; expires_at: Date; revoked_at: Date | null }>(
      'SELECT id,created_at,last_seen_at,expires_at,revoked_at FROM identity_sessions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [userId])
    return result.rows.map(row => ({ id: row.id, createdAt: new Date(row.created_at).toISOString(), lastSeenAt: new Date(row.last_seen_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(), revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null, isCurrent: row.id === currentSessionId }))
  }

  async revokeSession(userId: string, sessionId: string): Promise<boolean> {
    const result = await this.pool.query('UPDATE identity_sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id', [sessionId, userId])
    return Boolean(result.rowCount)
  }

  async logout(sessionId: string): Promise<void> { await this.pool.query('UPDATE identity_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1', [sessionId]) }

  verifyCsrf(session: AuthenticatedSession, supplied: string | undefined): boolean {
    if (!supplied || supplied.length !== session.csrfToken.length) return false
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(session.csrfToken))
  }

  private async createSession(user: PublicUser, userAgent?: string, executor: DbExecutor = this.pool): Promise<IssuedSession> {
    const token = randomBytes(32).toString('base64url')
    const csrfToken = randomBytes(32).toString('base64url')
    const sessionId = randomUUID()
    const expiresAt = new Date(Date.now() + this.options.sessionTtlSeconds * 1000).toISOString()
    await executor.query('INSERT INTO identity_sessions(id,user_id,token_hash,csrf_token,idle_expires_at,expires_at,user_agent) VALUES($1,$2,$3,$4,LEAST(now()+($5::int * interval \'1 second\'),$6),$6,$7)', [sessionId, user.id, sha256(token), csrfToken, this.options.sessionIdleSeconds, expiresAt, userAgent?.slice(0, 512) ?? null])
    return { sessionId, token, csrfToken, expiresAt, user }
  }

  private async getBlockSeconds(keys: string[], executor: DbExecutor = this.pool): Promise<number> {
    const result = await executor.query<{ seconds: number | null }>('SELECT CEIL(EXTRACT(EPOCH FROM (MAX(locked_until)-now())))::int AS seconds FROM identity_login_limits WHERE key_hash=ANY($1::char(64)[])', [keys])
    return Math.max(0, result.rows[0]?.seconds ?? 0)
  }

  private async recordFailure(keys: string[], executor: DbExecutor = this.pool): Promise<void> {
    await executor.query('DELETE FROM identity_login_limits WHERE window_started_at < now()-interval \'24 hours\'')
    await executor.query(
      `INSERT INTO identity_login_limits(key_hash,window_started_at,failed_count,locked_until)
       SELECT key_hash,now(),1,NULL FROM unnest($1::char(64)[]) AS input(key_hash)
       ON CONFLICT(key_hash) DO UPDATE SET
         failed_count=CASE WHEN identity_login_limits.window_started_at < now()-($2::int * interval '1 second') THEN 1 ELSE identity_login_limits.failed_count+1 END,
         window_started_at=CASE WHEN identity_login_limits.window_started_at < now()-($2::int * interval '1 second') THEN now() ELSE identity_login_limits.window_started_at END,
         locked_until=CASE WHEN (CASE WHEN identity_login_limits.window_started_at < now()-($2::int * interval '1 second') THEN 1 ELSE identity_login_limits.failed_count+1 END) >= $3 THEN now()+($2::int * interval '1 second') ELSE identity_login_limits.locked_until END`,
      [keys, this.options.loginFailureWindowSeconds, this.options.loginFailureLimit])
  }
}

function isPgCode(error: unknown, code: string): boolean {
  if (typeof error !== 'object' || error === null) return false
  if ('code' in error && error.code === code) return true
  return 'cause' in error ? isPgCode(error.cause, code) : false
}
