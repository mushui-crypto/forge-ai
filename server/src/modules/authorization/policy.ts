import type { Pool } from 'pg'
import { IdentityError } from '../identity/service.ts'

export type ProjectRole = 'owner' | 'admin' | 'editor' | 'viewer'
export type ScopedResource='canvases'|'canvas_objects'|'assets'|'asset_versions'|'tasks'|'task_runs'|'workflow_definitions'|'workflow_executions'|'reviews'|'exports'
export type ProjectAction =
  | 'project.read' | 'project.settings.write' | 'project.delete'
  | 'members.read' | 'members.invite' | 'members.manage' | 'ownership.transfer'
  | 'production-plan.read' | 'production-plan.write'
  | 'canvas.read' | 'canvas.write' | 'asset.read' | 'asset.write' | 'asset.delete' | 'asset.permanent_delete'
  | 'agent.read' | 'agent.trace.read' | 'agent.execute' | 'workflow.read' | 'workflow.write' | 'workflow.execute'
  | 'review.read' | 'review.create' | 'review.decide' | 'export.read' | 'export.create' | 'export.download'

const READ = new Set<ProjectAction>(['production-plan.read','project.read','members.read','canvas.read','asset.read','agent.read','workflow.read','review.read','export.read'])
const EDIT = new Set<ProjectAction>(['production-plan.write','canvas.write','asset.write','asset.delete','agent.execute','workflow.write','workflow.execute','review.create','export.create'])
const ADMIN = new Set<ProjectAction>(['agent.trace.read','project.settings.write','members.invite','members.manage'])
export function can(role: ProjectRole, action: ProjectAction): boolean {
  if (role === 'owner') return true
  if (READ.has(action)) return true
  if (role === 'admin') return ADMIN.has(action)
  if (role === 'editor') return EDIT.has(action) || action === 'export.download'
  return false
}

/** Server-derived project scope. Unknown projects and non-members share a 404 response. */
export async function authorizeProject(pool: Pick<Pool, 'query'>, userId: string, projectId: string, action: ProjectAction, holdForWrite = false): Promise<ProjectRole> {
  const result = await pool.query<{ role: ProjectRole; deleting: boolean }>(
    `SELECT m.role, p.payload ? 'deletion' AS deleting FROM project_memberships m JOIN projects p ON p.id=m.project_id
     WHERE m.project_id=$1 AND m.user_id=$2 AND m.status='active'
       AND (NOT (p.payload ? 'canvasDraftOwnerId') OR p.payload->>'canvasDraftOwnerId'=$2)${holdForWrite ? ' FOR SHARE OF m,p' : ''}`,
    [projectId, userId],
  )
  const role = result.rows[0]?.role
  if (!role) throw new IdentityError('NOT_FOUND', 'Project not found.', 404)
  if (!can(role, action)) throw new IdentityError('NOT_FOUND', 'This project action is unavailable.', 404)
  if (result.rows[0]?.deleting) throw new IdentityError('PROJECT_DELETION_PENDING', '项目正在删除或等待重试。', 409)
  return role
}

/** Resolve nested resources by both project scope and parent identity; never look up by public ID alone. */
export async function authorizeScopedResource(
  pool: Pick<Pool, 'query'>,
  projectId: string,
  resource: ScopedResource,
  id: string,
  parentId?: string,
): Promise<boolean> {
  const predicates: Record<ScopedResource, { table: string; parentColumn?: string }> = {
    canvases: { table: 'canvas_documents' }, canvas_objects: { table: 'canvas_objects', parentColumn: 'document_id' },
    assets: { table: 'assets' }, asset_versions: { table: 'asset_versions', parentColumn: 'asset_id' },
    tasks: { table: 'tasks' }, task_runs: { table: 'task_runs' }, workflow_definitions: { table: 'workflow_definitions' },
    workflow_executions: { table: 'workflow_executions' }, reviews: { table: 'reviews' }, exports: { table: 'export_records' },
  }
  const descriptor = predicates[resource]
  const parent = descriptor.parentColumn
  if (parent && !parentId) return false
  const result = parent
    ? await pool.query(`SELECT 1 FROM ${descriptor.table} WHERE project_id=$1 AND id=$2 AND ${parent}=$3`, [projectId,id,parentId])
    : await pool.query(`SELECT 1 FROM ${descriptor.table} WHERE project_id=$1 AND id=$2`, [projectId,id])
  return Boolean(result.rowCount)
}

/** Existing IDs may be updated only inside their exact Canvas; unused IDs may be created. */
export async function authorizeCanvasObjectUpsert(pool: Pick<Pool, 'query'>, projectId: string, documentId: string, objectId: string): Promise<boolean> {
  const existing = await pool.query<{ project_id: string; document_id: string }>('SELECT project_id,document_id FROM canvas_objects WHERE id=$1', [objectId])
  if (!existing.rowCount) return true
  return existing.rows[0]!.project_id === projectId && existing.rows[0]!.document_id === documentId
}

/** Workflow jobs inherit the authenticated actor; private drafts also retain their originating session.
 * Formal-project jobs keep their existing session-independent lifetime. */
export async function authorizeWorkflowActor(db: Pick<Pool, "query">, projectId: string, actorId: string, sessionId?: string, legacyPrivateAdmission=false): Promise<void> {
  await authorizeProject(db, actorId, projectId, "workflow.execute", true)
  const active = await db.query<{private_draft:boolean}>(`SELECT p.payload ? 'canvasDraftOwnerId' AS private_draft
    FROM identity_users u JOIN projects p ON p.id=$1 WHERE u.id=$2 AND u.status='active'
    FOR SHARE OF u,p`, [projectId, actorId])
  if (!active.rowCount) throw new IdentityError("NOT_FOUND", "Workflow actor is no longer active.", 404)
  if(active.rows[0]!.private_draft&&!legacyPrivateAdmission){
    const session=await db.query(`SELECT id FROM identity_sessions WHERE id=$1 AND user_id=$2
      AND revoked_at IS NULL AND expires_at>now() AND idle_expires_at>now() FOR SHARE`,[sessionId??null,actorId])
    if(!session.rowCount)throw new IdentityError("NOT_FOUND", "Workflow actor is no longer active.", 404)
  }
}
