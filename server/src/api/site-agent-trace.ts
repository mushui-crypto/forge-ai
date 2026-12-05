import type { RecordRequestRoute } from './request-route.ts'
import { isAgentTraceEnabled } from '../config/env.ts'
import type { Pool } from 'pg'
import { listGlobalTraces, readTrace, safeTraceId, traceFilters } from '../modules/agent-runtime/trace-read.ts'
import { SecurityAuditService } from '../modules/authorization/security-audit.ts'
import { IdentityError, type IdentityService } from '../modules/identity/service.ts'
import { PersistenceError, withTransaction } from '../persistence/postgres.ts'

export const siteTracePath = '/api/v1/auth/site-admin/agent-traces'

// Store generated identifiers only. Malformed or free-form URL values are not audit metadata.
const auditId = (id: string | null) => id && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ? id : null

export function isSiteAdmin(userId: string) {
  return (process.env.FORGE_SITE_ADMIN_USER_IDS ?? '').split(',').some(id => id.trim() === userId)
}

export async function siteAgentTrace(pool: Pool, identity: IdentityService, token: string | undefined, url: URL, method: string, requestId: string, recordRoute: RecordRequestRoute=()=>{}) {
  recordRoute(siteTracePath)
  const session = await identity.authenticate(token)
  const access = url.pathname === siteTracePath + '/access'
  const detail = url.pathname !== siteTracePath && !access
  const parts = url.pathname.slice(siteTracePath.length + 1).split('/')
  const projectId = safeTraceId(detail ? parts[0] : url.searchParams.get('project'))
  const traceId = detail && parts.length === 3 ? safeTraceId(parts[2]) : null
  const action = access ? 'site.agent-trace.access' : detail ? 'site.agent-trace.detail' : 'site.agent-trace.list'
  const event = { actorId: session?.userId, projectId: auditId(projectId), action, resourceType: detail ? 'agent-trace' : 'agent-trace-list', resourceId: auditId(traceId), requestId }
  const audit = new SecurityAuditService(pool)
  const deny = async (error: IdentityError) => {
    await audit.record({ ...event, result: 'denied' })
    throw error
  }
  if (!session) return deny(new IdentityError('UNAUTHENTICATED', '请先登录。', 401))
  if (!isSiteAdmin(session.userId)) return deny(new IdentityError('FORBIDDEN', '需要站点管理员权限。', 403))
  if (method !== 'GET' || !isAgentTraceEnabled()) {
    return deny(new IdentityError('NOT_FOUND', '执行追踪不可用。', 404))
  }

  const query = new URLSearchParams(url.searchParams)
  const projectFilters = query.getAll('project')
  query.delete('project')
  const filters = !detail && !access ? traceFilters(query) : null
  if ((access && url.searchParams.size) || (!detail && !access && (projectFilters.length > 1 || projectFilters.length === 1 && !projectId || !filters))
      || (detail && (url.searchParams.size || !projectId || !traceId || (parts[1] !== 'runs' && parts[1] !== 'tasks')))) {
    return deny(new IdentityError('VALIDATION', '执行筛选或记录地址无效。', 422))
  }

  try {
    return await withTransaction(pool, async ({client}) => {
      await client.query("SET LOCAL statement_timeout = '3s'")
      await identity.lockActiveSession(client, session)
      const active = await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE", [session.userId])
      if (!active.rowCount) throw new IdentityError('UNAUTHENTICATED', '请先登录。', 401)
      if (!isSiteAdmin(session.userId)) throw new IdentityError('FORBIDDEN', '需要站点管理员权限。', 403)
      const data = access ? {enabled:true} : detail
        ? await readTrace(client, projectId!, parts[1] as 'runs' | 'tasks', traceId!, false, false)
        : await listGlobalTraces(client, projectId, filters!)
      await new SecurityAuditService(client).record({ ...event, result: 'allowed' })
      return data
    })
  } catch (error) {
    const cause = error instanceof PersistenceError ? error.cause : error
    if (cause instanceof IdentityError) return deny(cause)
    throw error
  }
}
