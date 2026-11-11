import type { Pool } from 'pg'

export type SecurityAuditEvent = {
  actorId?: string | null
  projectId?: string | null
  action: string
  resourceType?: string | null
  resourceId?: string | null
  result: 'allowed' | 'denied' | 'success' | 'failure'
  requestId: string
}

/** Append-only audit facts with no field for request bodies, cookies, or credentials. */
export class SecurityAuditService {
  private readonly pool: Pick<Pool, 'query'>
  constructor(pool: Pick<Pool, 'query'>) { this.pool = pool }

  async record(event: SecurityAuditEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO security_audit_events(actor_id,project_id,action,resource_type,resource_id,result,request_id)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [event.actorId ?? null, event.projectId ?? null, event.action, event.resourceType ?? null, event.resourceId ?? null,
        event.result, event.requestId],
    )
  }
}
