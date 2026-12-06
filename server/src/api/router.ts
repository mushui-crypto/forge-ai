import type { RecordRequestRoute } from './request-route.ts'
import { isAgentTraceEnabled } from '../config/env.ts'
import { isSiteAdmin, siteAgentTrace, siteTracePath } from './site-agent-trace.ts'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Pool } from 'pg'
import type { ServerConfig } from '../config/env.ts'
import { IdentityError, IdentityService, type IssuedSession } from '../modules/identity/service.ts'
import { resolveAuthContext } from '../middleware/auth.ts'
import { MembershipService } from '../modules/membership/service.ts'
import { apiFailure, apiSuccess } from '../shared/api-response.ts'
import { createBusinessApiHandler, isBusinessPath } from './business-router.ts'
import { BusinessApiError } from './business-error.ts'
import type { ObjectStorageProvider } from '../modules/storage/provider.ts'
import { SecurityAuditService } from '../modules/authorization/security-audit.ts'
import { ADMIN_CAPABILITIES, ADMIN_PREFIX, AdminApiError, adminDispatch } from '../modules/admin/admin-service.ts'

const REQUEST_ID = /^[\w.-]{1,100}$/
const SERVICE_NAME = 'FORGE AI API'
const AUTH_PREFIX = '/api/v1/auth'
const PROJECTS_PREFIX = '/api/v1/projects'
const DEV_SESSION_COOKIE = 'forge_session'
const PROD_SESSION_COOKIE = '__Host-forge_session'
const CSRF_COOKIE = 'forge_csrf'

function send(response: ServerResponse, status: number, body: unknown, requestId: string): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
    'x-request-id': requestId,
  })
  response.end(JSON.stringify(body))
}

function requestIdFor(request: IncomingMessage): string {
  const supplied = request.headers['x-request-id']
  return typeof supplied === 'string' && REQUEST_ID.test(supplied) ? supplied : randomUUID()
}

async function readBoundedBody(request: IncomingMessage, maximum: number): Promise<string | null> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.byteLength
    if (size > maximum) return null
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function parseCookies(request: IncomingMessage): Map<string, string> {
  const result = new Map<string, string>()
  const raw = request.headers.cookie
  if (!raw) return result
  for (const part of raw.split(';')) {
    const index = part.indexOf('=')
    if (index < 1) continue
    const name = part.slice(0, index).trim()
    if (result.has(name)) continue
    try { result.set(name, decodeURIComponent(part.slice(index + 1).trim())) } catch { /* ignore malformed cookie values */ }
  }
  return result
}

function cookieName(environment: ServerConfig['environment']): string { return environment === 'production' ? PROD_SESSION_COOKIE : DEV_SESSION_COOKIE }
function cookieAttributes(environment: ServerConfig['environment'], maxAge: number, httpOnly: boolean): string {
  return `Path=/; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}${httpOnly ? '; HttpOnly' : ''}${environment === 'production' ? '; Secure' : ''}`
}
function setIssuedCookies(response: ServerResponse, issued: IssuedSession, environment: ServerConfig['environment']): void {
  const maxAge = (Date.parse(issued.expiresAt) - Date.now()) / 1000
  response.setHeader('set-cookie', [
    `${cookieName(environment)}=${encodeURIComponent(issued.token)}; ${cookieAttributes(environment, maxAge, true)}`,
    `${CSRF_COOKIE}=${encodeURIComponent(issued.csrfToken)}; ${cookieAttributes(environment, maxAge, false)}`,
  ])
}
function clearCookies(response: ServerResponse, environment: ServerConfig['environment']): void {
  response.setHeader('set-cookie', [
    `${cookieName(environment)}=; ${cookieAttributes(environment, 0, true)}`,
    `${CSRF_COOKIE}=; ${cookieAttributes(environment, 0, false)}`,
  ])
}

function trustedMutationOrigin(request: IncomingMessage, allowedOrigins: ReadonlySet<string>): boolean {
  const origin = request.headers.origin
  if (typeof origin === 'string') return allowedOrigins.has(origin)
  const referer = request.headers.referer
  if (typeof referer !== 'string') return false
  try { return allowedOrigins.has(new URL(referer).origin) } catch { return false }
}

function requestIp(request: IncomingMessage, environment: ServerConfig['environment']): string {
  const testIp = request.headers['x-forge-test-client-ip']
  if (environment === 'test' && typeof testIp === 'string' && testIp.length <= 64) return testIp
  return request.socket.remoteAddress || 'unknown'
}
function safeUserAgent(request: IncomingMessage): string | undefined { return typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined }
function csrfHeader(request: IncomingMessage): string | undefined { const value = request.headers['x-csrf-token']; return typeof value === 'string' ? value : undefined }
function parseJsonObject(text: string, contentType: string | undefined): Record<string, unknown> {
  if (!text.trim()) return {}
  if (!contentType?.toLowerCase().startsWith('application/json')) {
    throw new IdentityError('VALIDATION', 'A JSON request body is required.', 415)
  }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { /* Invalid JSON and non-objects share the same public error. */ }
  if (!isRecord(parsed)) throw new IdentityError('VALIDATION', 'Request body must be a valid JSON object.', 400)
  return parsed
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }

function sendApiError(response: ServerResponse, error: IdentityError | BusinessApiError, requestId: string): void {
  if (error.retryAfterSeconds) response.setHeader('retry-after', String(error.retryAfterSeconds))
  const retryable = error instanceof IdentityError ? error.status >= 500 : error.retryable
  send(response, error.status, apiFailure(error.code, error.message, requestId, retryable), requestId)
}

function writeIdentityError(response: ServerResponse, error: unknown, requestId: string): void {
  if (error instanceof IdentityError) {
    if (error.code === 'LOGIN_REJECTED' || error.code === 'RATE_LIMITED') console.warn(JSON.stringify({ event: 'auth.login.rejected', requestId, reason: error.code }))
    sendApiError(response, error, requestId)
    return
  }
  console.error(JSON.stringify({ event: 'auth.operation.failed', requestId, errorType: error instanceof Error ? error.name : 'UnknownError' }))
  send(response, 503, apiFailure('SERVICE_UNAVAILABLE', 'The authentication service is temporarily unavailable.', requestId, true), requestId)
}

export function createApiHandler(config: Pick<ServerConfig, 'corsOrigins' | 'maxBodyBytes' | 'environment' | 'sessionTtlSeconds' | 'sessionIdleSeconds' | 'loginFailureLimit' | 'loginFailureWindowSeconds' | 'registrationEnabled'>, pool?: Pool, workflowOptions?: Parameters<typeof createBusinessApiHandler>[3], d2?: Parameters<typeof createBusinessApiHandler>[4],adapter?:Parameters<typeof createBusinessApiHandler>[5], proposalFixture=false,storageProvider?:ObjectStorageProvider,productionBatchEnabled=false) {
  if (workflowOptions && config.environment !== 'test') throw new Error('Workflow test injection requires environment=test.')
  const identity = pool ? new IdentityService(pool, config) : undefined
  const memberships = pool ? new MembershipService(pool) : undefined
  const businessApi = createBusinessApiHandler(pool, identity, config, workflowOptions,d2,adapter,proposalFixture,storageProvider,productionBatchEnabled)
  return async function handleApi(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    const requestUrl = new URL(request.url || '/', 'http://localhost')
    if (requestUrl.pathname !== '/api/v1' && !requestUrl.pathname.startsWith('/api/v1/')) return false

    let route = "unmatched"
    const traceRoute = /^\/api\/v1\/projects\/[^/]+\/agent-traces(?:\/|$)/.test(requestUrl.pathname)
      ? '/api/v1/projects/:projectId/agent-traces'
      : requestUrl.pathname === siteTracePath || requestUrl.pathname.startsWith(siteTracePath + '/') ? siteTracePath : undefined
    const recordRoute: RecordRequestRoute = template => { route = traceRoute ?? template }
    if (traceRoute) recordRoute(traceRoute)
    const startedAt = performance.now()
    const requestId = requestIdFor(request)
    response.setHeader('x-request-id', requestId)
    response.setHeader('vary', 'Origin')
    const origin = request.headers.origin
    if (origin) {
      if (!config.corsOrigins.has(origin)) {
        recordRoute("cors")
        send(response, 403, apiFailure('CORS_ORIGIN_DENIED', 'This browser origin is not allowed.', requestId), requestId)
        logRequest(request, response, requestId, startedAt, route)
        return true
      }
      response.setHeader('access-control-allow-origin', origin)
      response.setHeader('access-control-allow-credentials', 'true')
    }
    if (request.method === 'OPTIONS') {
      recordRoute("preflight")
      response.writeHead(204, {
        'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': 'Content-Type, X-Request-Id, X-CSRF-Token, Idempotency-Key',
        'access-control-max-age': '600', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      })
      response.end()
      logRequest(request, response, requestId, startedAt, route)
      return true
    }

    const draftImage=/^\/api\/v1\/canvas-drafts\/[0-9a-f-]{36}\/image$/.test(requestUrl.pathname)
    const directorText=request.method==='POST'&&/^\/api\/v1\/projects\/[^/]+\/conversations(?:\/[^/]+\/messages)?$/.test(requestUrl.pathname)
    const maxBodyBytes=directorText?Math.max(config.maxBodyBytes,256*1024):draftImage?Math.max(config.maxBodyBytes,3*1024*1024):config.maxBodyBytes
    const declaredLength = Number(request.headers['content-length'] || 0)
    if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
      recordRoute("body-limit")
      send(response, 413, apiFailure('PAYLOAD_TOO_LARGE', 'Request body exceeds the configured limit.', requestId), requestId)
      logRequest(request, response, requestId, startedAt, route)
      return true
    }
    let bodyText = ''
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const body = await readBoundedBody(request, maxBodyBytes)
      if (body === null) {
        recordRoute("body-limit")
        send(response, 413, apiFailure('PAYLOAD_TOO_LARGE', 'Request body exceeds the configured limit.', requestId), requestId)
        logRequest(request, response, requestId, startedAt, route)
        return true
      }
      bodyText = body
    }

    if (requestUrl.pathname === '/api/v1/health' || requestUrl.pathname === '/api/v1/system/info') {
      recordRoute(requestUrl.pathname === '/api/v1/health' ? '/api/v1/health' : '/api/v1/system/info')
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET, OPTIONS')
        send(response, 405, apiFailure('METHOD_NOT_ALLOWED', 'This endpoint accepts GET requests only.', requestId), requestId)
      } else if (requestUrl.pathname === '/api/v1/health') {
        send(response, 200, apiSuccess({ status: 'ok' as const }, requestId), requestId)
      } else {
        send(response, 200, apiSuccess({ name: SERVICE_NAME, apiVersion: 'v1' }, requestId), requestId)
      }
      logRequest(request, response, requestId, startedAt, route)
      return true
    }

    if (requestUrl.pathname === AUTH_PREFIX || requestUrl.pathname.startsWith(`${AUTH_PREFIX}/`)) {
      recordRoute("auth-storage")
      if (!identity) {
        send(response, 503, apiFailure('SERVICE_UNAVAILABLE', 'Authentication storage is not configured.', requestId, true), requestId)
        logRequest(request, response, requestId, startedAt, route)
        return true
      }
      try {
        recordRoute("body-parse")
        const body = parseJsonObject(bodyText, request.headers['content-type'])
        const method = request.method || 'GET'
        const pathname = requestUrl.pathname
        const cookies = parseCookies(request)
        const token = cookies.get(cookieName(config.environment))
        const csrfCookie = cookies.get(CSRF_COOKIE)
        const csrfToken = csrfHeader(request)
        const needsOrigin = ['POST', 'DELETE', 'PATCH', 'PUT'].includes(method)
        recordRoute('auth-origin')
        if (needsOrigin && !trustedMutationOrigin(request, config.corsOrigins)) throw new IdentityError('CSRF', 'Request origin could not be verified.', 403)

        if (pathname === siteTracePath || pathname.startsWith(siteTracePath + '/')) {
          const data = await siteAgentTrace(pool!, identity, token, requestUrl, method, requestId, recordRoute)
          if (data === null) throw new IdentityError('NOT_FOUND', '执行记录不可用。', 404)
          send(response, 200, apiSuccess(data, requestId), requestId)
        } else if (method === 'POST' && pathname === `${AUTH_PREFIX}/register`) {recordRoute("/api/v1/auth/register");
          if (!config.registrationEnabled) throw new IdentityError('REGISTRATION_DISABLED', 'Registration is currently unavailable.', 403)
          const issued = await identity.register(body.email, body.password, body.displayName, (client, user) =>
            memberships!.insertDefaultProject(client, { userId: user.id }))
          setIssuedCookies(response, issued, config.environment)
          send(response, 201, apiSuccess({ user: issued.user, csrfToken: issued.csrfToken, expiresAt: issued.expiresAt }, requestId), requestId)
        } else if (method === 'POST' && pathname === `${AUTH_PREFIX}/login`) {recordRoute("/api/v1/auth/login");
          const issued = await identity.login(body.email, body.password, requestIp(request, config.environment), safeUserAgent(request))
          setIssuedCookies(response, issued, config.environment)
          send(response, 200, apiSuccess({ user: issued.user, csrfToken: issued.csrfToken, expiresAt: issued.expiresAt }, requestId), requestId)
        } else if (method === 'POST' && pathname === `${AUTH_PREFIX}/logout`) {recordRoute("/api/v1/auth/logout");
          const session = await identity.authenticate(token)
          if (session && (!identity.verifyCsrf(session, csrfToken) || csrfToken !== csrfCookie)) throw new IdentityError('CSRF', 'A valid CSRF token is required.', 403)
          if (session) await identity.logout(session.id)
          clearCookies(response, config.environment)
          send(response, 200, apiSuccess({ loggedOut: true }, requestId), requestId)
        } else if (method === 'GET' && pathname === `${AUTH_PREFIX}/me`) {recordRoute("/api/v1/auth/me");
          const session = await identity.authenticate(token)
          if (!session) throw new IdentityError('UNAUTHENTICATED', 'Sign in is required.', 401)
          response.setHeader('set-cookie', `${CSRF_COOKIE}=${encodeURIComponent(session.csrfToken)}; ${cookieAttributes(config.environment, (Date.parse(session.expiresAt) - Date.now()) / 1000, false)}`)
          send(response, 200, apiSuccess({ user: session.user, csrfToken: session.csrfToken, expiresAt: session.expiresAt }, requestId), requestId)
        } else if (method === 'GET' && pathname === `${AUTH_PREFIX}/site-admin`) {recordRoute("/api/v1/auth/site-admin");
          response.setHeader('cache-control', 'no-store')
          const session = await identity.authenticate(token)
          if (!session) throw new IdentityError('UNAUTHENTICATED', '请先登录。', 401)
          if (!isSiteAdmin(session.user.id)) {
            send(response, 403, apiFailure('FORBIDDEN', '需要站点管理员权限。', requestId), requestId)
            logRequest(request, response, requestId, startedAt, route)
            return true
          }
          const page = Number(requestUrl.searchParams.get('page') ?? 1)
          if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new IdentityError('VALIDATION', '页码无效。', 400)
          const limit = 25
          const [counts, users] = await Promise.all([
            pool!.query('SELECT (SELECT count(*)::int FROM identity_users) AS users, (SELECT count(*)::int FROM projects) AS projects'),
            pool!.query('SELECT id, email, display_name, status, created_at FROM identity_users ORDER BY created_at DESC, id DESC LIMIT $1 OFFSET $2', [limit, (page - 1) * limit]),
          ])
          send(response, 200, apiSuccess({ counts: counts.rows[0], users: users.rows, page, limit, registrationEnabled: config.registrationEnabled, agentTraceEnabled: isAgentTraceEnabled() }, requestId), requestId)
        } else if (method === 'GET' && pathname === `${AUTH_PREFIX}/sessions`) {recordRoute("/api/v1/auth/sessions");
          const session = await identity.authenticate(token)
          const auth = resolveAuthContext(session)
          if (!auth) throw new IdentityError('UNAUTHENTICATED', 'Sign in is required.', 401)
          send(response, 200, apiSuccess({ sessions: await identity.listSessions(auth.userId, auth.sessionId) }, requestId), requestId)
        } else if (method === 'DELETE' && pathname.startsWith(`${AUTH_PREFIX}/sessions/`)) {recordRoute("/api/v1/auth/sessions/:sessionId");
          const session = await identity.authenticate(token)
          if (!session) throw new IdentityError('UNAUTHENTICATED', 'Sign in is required.', 401)
          const auth = resolveAuthContext(session)!
          if (!identity.verifyCsrf(session, csrfToken) || csrfToken !== csrfCookie) throw new IdentityError('CSRF', 'A valid CSRF token is required.', 403)
          const targetId = decodeURIComponent(pathname.slice(`${AUTH_PREFIX}/sessions/`.length))
          if (!targetId || targetId.includes('/')) throw new IdentityError('NOT_FOUND', 'Session not found.', 404)
          if (!await identity.revokeSession(auth.userId, targetId)) throw new IdentityError('NOT_FOUND', 'Session not found.', 404)
          if (targetId === auth.sessionId) clearCookies(response, config.environment)
          send(response, 200, apiSuccess({ revoked: true }, requestId), requestId)
        } else {
          recordRoute('unmatched')
          const allowed = pathname === `${AUTH_PREFIX}/me` || pathname === `${AUTH_PREFIX}/sessions` ? 'GET, OPTIONS' : pathname.startsWith(`${AUTH_PREFIX}/sessions/`) ? 'DELETE, OPTIONS' : 'POST, GET, DELETE, OPTIONS'
          response.setHeader('allow', allowed)
          send(response, 405, apiFailure('METHOD_NOT_ALLOWED', 'This method is not allowed for the authentication endpoint.', requestId), requestId)
        }
      } catch (error) { writeIdentityError(response, error, requestId) }
      logRequest(request, response, requestId, startedAt, route)
      return true
    }

    const rootProjectPath=/^\/api\/v1\/projects\/[^/]+$/.test(requestUrl.pathname)
    const businessPath = isBusinessPath(requestUrl.pathname)&&(!rootProjectPath||['GET','PATCH'].includes(request.method||'GET'))
    if (businessPath||requestUrl.pathname==='/api/v1/canvas-drafts'||requestUrl.pathname.startsWith('/api/v1/canvas-drafts/')) {
      try {
        recordRoute("body-parse")
        const body = parseJsonObject(bodyText, request.headers['content-type'])
        const result = await businessApi(request, requestUrl.pathname, body, requestId, recordRoute)
        if (result) {
          if (result.error) sendApiError(response, result.error, requestId)
          else if(result.file){
            response.writeHead(result.status,{'cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','content-security-policy':"sandbox; default-src 'none'",'referrer-policy':'no-referrer','x-request-id':requestId,...result.file.headers})
            response.end(result.file.bytes)
          }
          else send(response, result.status, apiSuccess(result.data, requestId), requestId)
        }
      } catch (error) {
        const failure = error instanceof IdentityError || error instanceof BusinessApiError
          ? error : new BusinessApiError(503, 'SERVICE_UNAVAILABLE', 'The project service is temporarily unavailable.', true)
        sendApiError(response, failure, requestId)
      }
      logRequest(request, response, requestId, startedAt, route)
      return true
    }

    if (requestUrl.pathname === PROJECTS_PREFIX || requestUrl.pathname.startsWith(`${PROJECTS_PREFIX}/`) || requestUrl.pathname.startsWith('/api/v1/invitations/')) {
      recordRoute("membership-storage")
      if (!identity || !memberships) {
        send(response,503,apiFailure('SERVICE_UNAVAILABLE','Membership storage is not configured.',requestId,true),requestId)
        logRequest(request,response,requestId,startedAt,route);return true
      }
      try {
        const method=request.method||'GET', pathname=requestUrl.pathname
        recordRoute('body-parse')
        const body = parseJsonObject(bodyText, request.headers['content-type'])
        recordRoute('membership-auth')
        const cookies=parseCookies(request), session=await identity.authenticate(cookies.get(cookieName(config.environment))), auth=resolveAuthContext(session)
        if(!session||!auth)throw new IdentityError('UNAUTHENTICATED','Sign in is required.',401)
        if(['POST','PATCH','DELETE','PUT'].includes(method)){
          recordRoute('membership-csrf')
          if(!trustedMutationOrigin(request,config.corsOrigins))throw new IdentityError('CSRF','Request origin could not be verified.',403)
          const csrf=csrfHeader(request)
          if(!identity.verifyCsrf(session,csrf)||csrf!==cookies.get(CSRF_COOKIE))throw new IdentityError('CSRF','A valid CSRF token is required.',403)
        }
        recordRoute('membership-decode')
        const actor={userId:auth.userId,email:auth.email}, parts=pathname.split('/').filter(Boolean).map(part=>decodeURIComponent(part))
        let result:unknown,status=200
        if(pathname===PROJECTS_PREFIX&&method==='GET'){recordRoute("/api/v1/projects");result={projects:await memberships.listProjects(actor)}}
        else if(pathname===`${PROJECTS_PREFIX}/default`&&method==='POST'){recordRoute("/api/v1/projects/default");result=await memberships.ensureDefaultProject(actor)}
        else if(pathname===PROJECTS_PREFIX&&method==='POST'){recordRoute("/api/v1/projects");const key=request.headers['idempotency-key'];if(key!==undefined&&(typeof key!=='string'||key.length<8||key.length>160))throw new IdentityError('VALIDATION','A valid Idempotency-Key header is required.',422);result=await memberships.createProject(actor,body.name,typeof key==='string'?key:undefined);status=201}
        else if(parts[2]==='projects'&&parts.length===4&&method==='DELETE'){recordRoute("/api/v1/projects/:projectId");result=await memberships.deleteProject(actor,parts[3]!,requestId);status=202}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts.length===5&&method==='GET'){recordRoute("/api/v1/projects/:projectId/members");result={members:await memberships.listMembers(actor,parts[3]!)}}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===6&&method==='GET'){recordRoute("/api/v1/projects/:projectId/members/invitations");result={invitations:await memberships.listInvitations(actor,parts[3]!)}}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===6&&method==='POST'){recordRoute("/api/v1/projects/:projectId/members/invitations");result=await memberships.invite(actor,parts[3]!,body.email,body.role);status=201}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===8&&parts[7]==='resend'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/members/invitations/:invitationId/resend");result=await memberships.resend(actor,parts[3]!,parts[6]!)}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===7&&method==='DELETE'){recordRoute("/api/v1/projects/:projectId/members/invitations/:invitationId");result=await memberships.revoke(actor,parts[3]!,parts[6]!)}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts[6]==='role'&&parts.length===7&&method==='PATCH'){recordRoute("/api/v1/projects/:projectId/members/:membershipId/role");result={membership:await memberships.changeRole(actor,parts[3]!,parts[5]!,body.role)}}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='me'&&parts.length===6&&method==='DELETE'){recordRoute("/api/v1/projects/:projectId/members/me");result=await memberships.leave(actor,parts[3]!)}
        else if(parts[2]==='projects'&&parts[4]==='members'&&parts.length===6&&method==='DELETE'){recordRoute("/api/v1/projects/:projectId/members/:membershipId");result=await memberships.remove(actor,parts[3]!,parts[5]!)}
        else if(parts[2]==='projects'&&parts[4]==='ownership'&&parts[5]==='transfer'&&parts.length===6&&method==='POST'){recordRoute("/api/v1/projects/:projectId/ownership/transfer");result=await memberships.transfer(actor,parts[3]!,String(body.membershipId||''))}
        else if(parts[2]==='projects'&&parts[4]==='ownership'&&parts[5]==='history'&&parts.length===6&&method==='GET'){recordRoute("/api/v1/projects/:projectId/ownership/history");result={transfers:await memberships.history(actor,parts[3]!)}}
        else if(parts[2]==='invitations'&&parts.length===4&&method==='POST'&&parts[3]==='accept'){recordRoute("/api/v1/invitations/accept");result=await memberships.respond(actor,body.token,true)}
        else if(parts[2]==='invitations'&&parts.length===4&&method==='POST'&&parts[3]==='decline'){recordRoute("/api/v1/invitations/decline");result=await memberships.respond(actor,body.token,false)}
        else {recordRoute('unmatched');throw new IdentityError('NOT_FOUND','API route not found.',404)}
        send(response,status,apiSuccess(result,requestId),requestId)
      }catch(error){writeIdentityError(response,error,requestId)}
      logRequest(request,response,requestId,startedAt,route);return true
    }

    if (requestUrl.pathname === ADMIN_PREFIX || requestUrl.pathname.startsWith(`${ADMIN_PREFIX}/`)) {
      recordRoute('/api/v1/admin')
      if (!identity || !pool) {
        send(response, 503, apiFailure('SERVICE_UNAVAILABLE', 'Admin storage is not configured.', requestId, true), requestId)
        logRequest(request, response, requestId, startedAt, route)
        return true
      }
      try {
        const method = request.method || 'GET'
        const cookies = parseCookies(request)
        const token = cookies.get(cookieName(config.environment))
        const session = await identity.authenticate(token)
        const audit = new SecurityAuditService(pool)

        if (method === 'GET' && requestUrl.pathname === `${ADMIN_PREFIX}/session`) {
          recordRoute('/api/v1/admin/session')
          if (!session) throw new IdentityError('UNAUTHENTICATED', '请先登录。', 401)
          const admin = isSiteAdmin(session.userId)
          send(response, 200, apiSuccess({ user: session.user, isSiteAdmin: admin, capabilities: admin ? [...ADMIN_CAPABILITIES] : [] }, requestId), requestId)
          logRequest(request, response, requestId, startedAt, route)
          return true
        }

        const deny = async (error: IdentityError): Promise<never> => {
          if (error.code === 'UNAUTHENTICATED' || error.code === 'FORBIDDEN') {
            await audit.record({ actorId: session?.userId ?? null, action: 'admin.access', resourceType: 'admin', resourceId: requestUrl.pathname, result: 'denied', requestId })
          }
          throw error
        }
        if (!session) return await deny(new IdentityError('FORBIDDEN', '需要站点管理员权限。', 403))
        if (!isSiteAdmin(session.userId)) return await deny(new IdentityError('FORBIDDEN', '需要站点管理员权限。', 403))

        let body: Record<string, unknown> = {}
        if (bodyText.trim()) {
          if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw new IdentityError('VALIDATION', 'A JSON request body is required.', 415)
          try { const parsed: unknown = JSON.parse(bodyText); if (!isRecord(parsed)) throw new Error(); body = parsed }
          catch { throw new IdentityError('VALIDATION', 'Request body must be a valid JSON object.', 400) }
        }
        if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
          if (!trustedMutationOrigin(request, config.corsOrigins)) throw new IdentityError('CSRF', 'Request origin could not be verified.', 403)
          const csrf = csrfHeader(request)
          if (!identity.verifyCsrf(session, csrf) || csrf !== cookies.get(CSRF_COOKIE)) throw new IdentityError('CSRF', 'A valid CSRF token is required.', 403)
          const key = request.headers['idempotency-key']
          if (key === undefined || typeof key !== 'string' || key.length < 8 || key.length > 160) throw new IdentityError('VALIDATION', 'A valid Idempotency-Key header is required.', 422)
        }
        const actor = { actorId: session.userId, ip: requestIp(request, config.environment), userAgent: safeUserAgent(request) }
        const result = await adminDispatch(pool, actor, requestUrl, method, body, requestId)
        send(response, result.status, apiSuccess(result.data, requestId), requestId)
      } catch (error) {
        if (error instanceof AdminApiError) send(response, error.status, apiFailure(error.code, error.message, requestId, error.retryable), requestId)
        else writeIdentityError(response, error, requestId)
      }
      logRequest(request, response, requestId, startedAt, route)
      return true
    }

    response.setHeader('allow', 'GET, OPTIONS')
    send(response, request.method === 'GET' ? 404 : 405, apiFailure(request.method === 'GET' ? 'NOT_FOUND' : 'METHOD_NOT_ALLOWED', request.method === 'GET' ? 'API route not found.' : 'This endpoint accepts GET requests only.', requestId), requestId)
    logRequest(request, response, requestId, startedAt, route)
    return true
  }
}

function logRequest(request: IncomingMessage, response: ServerResponse, requestId: string, startedAt: number, route: string): void {
  console.info(JSON.stringify({ event: 'http.request', requestId, method: request.method || 'UNKNOWN', route, status: response.statusCode, durationMs: Math.round(performance.now() - startedAt) }))
}
