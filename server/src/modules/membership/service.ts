import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { createPostgresRepositories } from '../../persistence/postgres.ts'
import { ServerModeService } from '../server-mode/service.ts'
import { deleteProjectObjects, deleteProjectRows, projectObjectKeys } from './project-purge.ts'
import type { ObjectStorageProvider } from '../storage/provider.ts'
import { SecurityAuditService } from '../authorization/security-audit.ts'
import { IdentityError } from '../identity/service.ts'

type Role = 'owner' | 'admin' | 'editor' | 'viewer'
type Actor = { userId: string; email: string }
type InvitationRow = { id:string;project_id:string;invited_email_normalized:string;role:Role;status:string;invited_by:string;expires_at:Date;email_normalized:string|null }
type OwnerRow = { id:string;user_id:string }
type MemberRow = { id:string;user_id:string;role:Role;status:string }
const normalizeEmail = (value: string) => value.trim().normalize('NFKC').toLocaleLowerCase('en-US')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const pendingToken = () => randomBytes(32).toString('base64url')
const fail = (code: ConstructorParameters<typeof IdentityError>[0], message: string, status: number): never => { throw new IdentityError(code, message, status) }
const isPg = (e: unknown, code: string) => typeof e === 'object' && e !== null && 'code' in e && e.code === code

export class MembershipService {
  private readonly pool: Pool
  private readonly invitationTtlSeconds: number
  constructor(pool: Pool, invitationTtlSeconds = 7 * 86400) { this.pool=pool;this.invitationTtlSeconds=invitationTtlSeconds }

  async createProject(actor: Actor, nameValue: unknown, idempotencyKey?: string) {
    if (typeof nameValue !== 'string' || !nameValue.trim() || nameValue.trim().length > 120) fail('VALIDATION','Project name must be between 1 and 120 characters.',400)
    return this.transaction(async client => {
      await this.lockProjectCreation(client, actor)
      return this.insertProject(client, actor, String(nameValue).trim(), idempotencyKey)
    })
  }

  async ensureDefaultProject(actor: Actor) {
    return this.transaction(async client => {
      await this.lockProjectCreation(client, actor)
      const projects = await this.listProjects(actor, client)
      if (projects.length === 0) await this.insertDefaultProject(client, actor)
      return { projects: projects.length ? projects : await this.listProjects(actor, client) }
    })
  }

  private async lockProjectCreation(client: PoolClient, actor: Actor) {
    await client.query('SELECT id FROM identity_users WHERE id=$1 FOR NO KEY UPDATE', [actor.userId])
  }

  async insertDefaultProject(client: PoolClient, actor: Pick<Actor,'userId'>) {
    const result = await this.insertProject(client, actor, 'My First Project')
    const repositories = createPostgresRepositories(this.pool, { client })
    await new ServerModeService(repositories).createCanvas(result.project.id)
    await repositories.journal.recordReceipt(result.project.id, {
      id: randomUUID(), service: 'MembershipService', operationName: 'project.default',
      idempotencyKey: result.project.id, payloadHash: hash(result.project.id),
      resultSnapshot: { projectId: result.project.id }, committedAt: result.project.createdAt,
    })
  }

  async insertCanvasDraft(client: PoolClient, actor: Actor, draftId: string) {
    return this.insertProject(client, actor, '未命名创作', undefined, draftId)
  }

  private async insertProject(client: PoolClient, actor: Pick<Actor,'userId'>, projectName: string, idempotencyKey?: string, draftId?: string) {
    const projectId=draftId??randomUUID(), contextId=randomUUID(), now=new Date().toISOString(), membershipId=randomUUID()
    const project={id:projectId,name:projectName,currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:now,updatedAt:now,...(draftId?{canvasDraftOwnerId:actor.userId}:{})}
    const result={project,membership:{id:membershipId,projectId,userId:actor.userId,role:'owner',status:'active',createdAt:now,updatedAt:now}}
    const inputHash=hash(JSON.stringify({userId:actor.userId,name:projectName})),service=`MembershipService:${actor.userId}`
    if (idempotencyKey) {
      const previous = await client.query(
        'SELECT payload_hash,result_snapshot FROM command_receipts WHERE project_id IS NULL AND service=$1 AND operation_name=$2 AND idempotency_key=$3',
        [service, 'project.create', idempotencyKey],
      )
      if (previous.rowCount) {
        if (previous.rows[0]!.payload_hash !== inputHash) fail('EMAIL_UNAVAILABLE','Idempotency key was reused with different project data.',409)
        const replay=previous.rows[0]!.result_snapshot as typeof result
        // Keep the receipt as a replay fence, but do not expose a retired project.
        const existing=await client.query("SELECT payload ? 'deletion' AS deleting FROM projects WHERE id=$1 FOR SHARE",[replay.project.id])
        if(!existing.rowCount)fail('NOT_FOUND','项目不存在或没有访问权限。',404)
        if(existing.rows[0]!.deleting)fail('PROJECT_DELETION_PENDING','项目正在删除或等待重试。',409)
        return replay
      }
    }
    await client.query('INSERT INTO projects(id,name,current_context_id,current_game_spec_id,revision,created_at,updated_at,payload) VALUES($1,$2,$3,NULL,1,$4,$4,$5)',[projectId,project.name,contextId,now,project])
    await client.query('INSERT INTO project_contexts(id,project_id,revision,created_at,payload) VALUES($1,$2,1,$3,$4)',[contextId,projectId,now,{id:contextId,projectId,revision:1,description:'',visualStyle:'',constraints:[],createdAt:now}])
    await client.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[membershipId,projectId,actor.userId])
    if (idempotencyKey) await client.query(
      "INSERT INTO command_receipts(id,project_id,scope_kind,service,operation_name,idempotency_key,payload_hash,result_snapshot,committed_at,payload) VALUES($1,NULL,'global',$2,$3,$4,$5,$6,$7,$6)",
      [randomUUID(),service,'project.create',idempotencyKey,inputHash,result,now],
    )
    return result
  }

  async listProjects(actor: Actor, client: Pool | PoolClient = this.pool, drafts = false) {
    const result = await client.query(`
      SELECT p.id,p.name,p.current_context_id,p.current_game_spec_id,p.revision,p.created_at,p.updated_at,m.role,p.payload#>>'{deletion,state}' AS deletion_state,
        GREATEST(
          p.updated_at,
          (SELECT max(updated_at) FROM canvas_documents WHERE project_id=p.id),
          (SELECT max(updated_at) FROM assets WHERE project_id=p.id),
          (SELECT max(updated_at) FROM tasks WHERE project_id=p.id),
          (SELECT max(coalesce(completed_at,created_at)) FROM workflow_executions WHERE project_id=p.id)
        ) AS last_activity_at
      FROM projects p JOIN project_memberships m ON m.project_id=p.id
      WHERE m.user_id=$1 AND m.status='active'
        AND (CASE WHEN $2 THEN p.payload->>'canvasDraftOwnerId'=$1 ELSE NOT (p.payload ? 'canvasDraftOwnerId') END)
      ORDER BY CASE WHEN $2 THEN GREATEST(p.updated_at,(SELECT max(updated_at) FROM canvas_documents WHERE project_id=p.id)) ELSE p.updated_at END DESC,p.id
    `, [actor.userId,drafts])
    return result.rows.map(row => ({
      id: row.id, name: row.name, currentContextId: row.current_context_id,
      currentGameSpecId: row.current_game_spec_id, revision: row.revision, role: row.role, deletionState: row.deletion_state ?? undefined,
      createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
      lastActivityAt: new Date(row.last_activity_at).toISOString(),
    }))
  }

  async deleteProject(actor: Actor, projectId: string, requestId: string = randomUUID()) {
    return this.transaction(async c => {
      await this.lockProjectCreation(c, actor)
      const project = await c.query<{state: string | null}>(`SELECT p.payload#>>'{deletion,state}' AS state
        FROM projects p JOIN project_memberships m ON m.project_id=p.id
        WHERE p.id=$1 AND NOT (p.payload ? 'canvasDraftOwnerId')
          AND m.user_id=$2 AND m.role='owner' AND m.status='active' FOR UPDATE OF p,m`, [projectId, actor.userId])
      if (!project.rowCount) fail('NOT_FOUND', '项目不存在或没有删除权限。', 404)
      const history = await c.query('SELECT 1 FROM project_ownership_transfers WHERE project_id=$1 LIMIT 1', [projectId])
      if (history.rowCount) fail('PROJECT_DELETE_RESTRICTED', '项目有所有权转移记录，无法永久删除。', 409)
      if (project.rows[0]?.state !== 'pending') {
        await c.query("UPDATE projects SET payload=jsonb_set(payload,'{deletion}',$2::jsonb) WHERE id=$1",
          [projectId, {state:'pending', actorId:actor.userId, requestId, attempts:0, nextAttemptAt:new Date().toISOString()}])
        await new SecurityAuditService(c).record({actorId:actor.userId,projectId,action:'project.delete.request',
          resourceType:'project',resourceId:projectId,result:'allowed',requestId})
      }
      return {projectId, state:'pending' as const}
    })
  }

  async processProjectDeletion(provider?: Pick<ObjectStorageProvider, 'delete'>): Promise<boolean> {
    return this.transaction(async c => {
      // Re-evaluate shared object ownership only after the preceding purge commits.
      const lock = await c.query<{acquired:boolean}>(
        "SELECT pg_try_advisory_xact_lock(hashtext('forge.project-deletion')) AS acquired",
      )
      if (!lock.rows[0]?.acquired) return false
      const {rows:[job]} = await c.query<{id:string; deletion:{actorId:string; requestId?:string; attempts:number}}>(`
        SELECT p.id,p.payload->'deletion' AS deletion FROM projects p
        WHERE p.payload#>>'{deletion,state}'='pending'
          AND p.payload#>>'{deletion,nextAttemptAt}' <= $1
          AND NOT EXISTS (SELECT 1 FROM server_agent_jobs j WHERE j.project_id=p.id AND j.state='running')
          AND NOT EXISTS (SELECT 1 FROM server_workflow_jobs j WHERE j.project_id=p.id AND j.state='running')
          AND NOT EXISTS (SELECT 1 FROM storage_upload_sessions u WHERE u.project_id=p.id
            AND u.expires_at+CASE WHEN u.presign_bounded THEN interval '1 minute' ELSE interval '31 minutes' END>now())
        ORDER BY p.payload#>>'{deletion,nextAttemptAt}',p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED
      `, [new Date().toISOString()])
      if (!job) return false
      const running = await c.query(`SELECT 1 FROM server_agent_jobs WHERE project_id=$1 AND state='running'
        UNION ALL SELECT 1 FROM server_workflow_jobs WHERE project_id=$1 AND state='running' LIMIT 1`, [job.id])
      if (running.rowCount) return false
      const {id, deletion} = job
      const audit=new SecurityAuditService(c)
      const event={actorId:deletion.actorId,projectId:id,action:'project.delete.execute',
        resourceType:'project',resourceId:id,requestId:deletion.requestId??randomUUID()}
      await c.query('SAVEPOINT project_purge')
      try {
        const keys = await projectObjectKeys(c, id)
        const provisioned = await createPostgresRepositories(this.pool, {client:c}).journal.findReceipt(
          id, 'MembershipService', 'project.default', id,
        )
        await deleteProjectRows(c, id, deletion.actorId)
        if (provisioned) await this.insertDefaultProject(c, {userId:deletion.actorId})
        await audit.record({...event,result:'success'})
        await deleteProjectObjects(provider, keys)
      } catch (error) {
        await c.query('ROLLBACK TO SAVEPOINT project_purge')
        const attempts = deletion.attempts + 1
        const state = attempts < 3 ? 'pending' : 'failed'
        await c.query("UPDATE projects SET payload=jsonb_set(payload,'{deletion}',$2::jsonb) WHERE id=$1",
          [id, {...deletion, state, attempts, nextAttemptAt:new Date(Date.now()+5000*attempts).toISOString()}])
        await audit.record({...event,result:'failure'})
        console.error(JSON.stringify({event:'project.deletion.failed', projectId:id, attempts,
          errorType:error instanceof Error?error.name:'UnknownError', code:typeof error==='object'&&error&&'code' in error?error.code:undefined}))
      }
      return true
    })
  }

  async listMembers(actor: Actor, projectId: string) {
    await this.requireMember(actor.userId,projectId)
    const r=await this.pool.query(`SELECT m.id,m.project_id,m.user_id,m.role,m.status,m.created_at,m.updated_at,u.email,u.display_name
      FROM project_memberships m JOIN identity_users u ON u.id=m.user_id WHERE m.project_id=$1 AND m.status='active' ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END,u.display_name`,[projectId])
    return r.rows.map(x=>({id:x.id,projectId:x.project_id,userId:x.user_id,email:x.email,displayName:x.display_name,role:x.role,status:x.status,createdAt:new Date(x.created_at).toISOString(),updatedAt:new Date(x.updated_at).toISOString()}))
  }

  async listInvitations(actor: Actor, projectId: string) {
    await this.requireManager(actor.userId,projectId)
    const r=await this.pool.query(`SELECT id,project_id,invited_email_normalized,role,status,invited_by,created_at,expires_at,responded_at FROM project_invitations WHERE project_id=$1 ORDER BY created_at DESC`,[projectId])
    return r.rows.map(x=>({id:x.id,projectId:x.project_id,email:x.invited_email_normalized,role:x.role,status:x.status==='pending'&&new Date(x.expires_at)<=new Date()?'expired':x.status,invitedBy:x.invited_by,createdAt:new Date(x.created_at).toISOString(),expiresAt:new Date(x.expires_at).toISOString(),respondedAt:x.responded_at?new Date(x.responded_at).toISOString():null}))
  }

  async invite(actor: Actor, projectId: string, emailValue: unknown, roleValue: unknown, rotate=false) {
    const actorRole=await this.requireManager(actor.userId,projectId)
    if (typeof emailValue!=='string'||typeof roleValue!=='string'||!['admin','editor','viewer'].includes(roleValue)) fail('VALIDATION','Provide an email and an Admin, Editor, or Viewer role.',400)
    const email=normalizeEmail(String(emailValue)), role=String(roleValue) as Exclude<Role,'owner'>
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('VALIDATION','Enter a valid email address.',400)
    if(actorRole==='admin'&&role==='admin') fail('NOT_FOUND','This member action is unavailable.',404)
    const user=await this.pool.query<{id:string}>('SELECT id FROM identity_users WHERE email_normalized=$1 AND status=\'active\'',[email])
    if(user.rowCount){const existing=await this.pool.query("SELECT 1 FROM project_memberships WHERE project_id=$1 AND user_id=$2 AND status='active'",[projectId,user.rows[0]!.id]);if(existing.rowCount)fail('EMAIL_UNAVAILABLE','This user already belongs to the project.',409)}
    await this.pool.query("UPDATE project_invitations SET status='expired',responded_at=now() WHERE project_id=$1 AND invited_email_normalized=$2 AND status='pending' AND expires_at<=now()",[projectId,email])
    const token=pendingToken(),id=randomUUID(),expiry=new Date(Date.now()+this.invitationTtlSeconds*1000)
    try {
      if(rotate){const r=await this.pool.query("UPDATE project_invitations SET token_hash=$3,expires_at=$4,created_at=now() WHERE project_id=$1 AND invited_email_normalized=$2 AND status='pending' RETURNING id",[projectId,email,hash(token),expiry]);if(!r.rowCount)fail('NOT_FOUND','Pending invitation not found.',404);return {id:r.rows[0]!.id,token,expiresAt:expiry.toISOString()}}
      await this.pool.query("INSERT INTO project_invitations(id,project_id,invited_email_normalized,role,token_hash,status,invited_by,expires_at) VALUES($1,$2,$3,$4,$5,'pending',$6,$7)",[id,projectId,email,role,hash(token),actor.userId,expiry])
      return {id,token,expiresAt:expiry.toISOString()}
    } catch(error){if(isPg(error,'23505'))fail('EMAIL_UNAVAILABLE','A pending invitation already exists for this email.',409);throw error}
  }

  async respond(actor: Actor, tokenValue: unknown, accept: boolean) {
    if(typeof tokenValue!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(tokenValue))fail('NOT_FOUND','Invitation not found.',404)
    const outcome=await this.transaction(async c=>{
      const r=await c.query<InvitationRow>(`SELECT i.*,u.email_normalized FROM project_invitations i LEFT JOIN identity_users u ON u.id=$2 WHERE i.token_hash=$1 FOR UPDATE OF i`,[hash(String(tokenValue)),actor.userId])
      const invite=r.rows[0];if(!invite)fail('NOT_FOUND','Invitation not found.',404)
      const deleting = await c.query("SELECT 1 FROM projects WHERE id=$1 AND payload ? 'deletion'", [invite.project_id])
      if (deleting.rowCount) fail('PROJECT_DELETION_PENDING', '项目正在删除或等待重试。', 409)
      if(invite.status!=='pending')fail('EMAIL_UNAVAILABLE','Invitation is no longer pending.',409)
      if(new Date(invite.expires_at)<=new Date()){await c.query("UPDATE project_invitations SET status='expired',responded_at=now() WHERE id=$1",[invite.id]);return {expired:true} as const}
      if(invite.invited_email_normalized!==normalizeEmail(actor.email)||invite.email_normalized!==invite.invited_email_normalized)fail('CSRF','Sign in with the email address this invitation was sent to.',403)
      if(!accept){await c.query("UPDATE project_invitations SET status='declined',accepted_by=$2,responded_at=now() WHERE id=$1",[invite.id,actor.userId]);return {declined:true} as const}
      const existing=await c.query("SELECT 1 FROM project_memberships WHERE project_id=$1 AND user_id=$2 AND status='active'",[invite.project_id,actor.userId]);if(existing.rowCount)fail('EMAIL_UNAVAILABLE','This user already belongs to the project.',409)
      const now=new Date().toISOString(),membershipId=randomUUID()
      await c.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')",[membershipId,invite.project_id,actor.userId,invite.role])
      await c.query("UPDATE project_invitations SET status='accepted',accepted_by=$2,responded_at=now() WHERE id=$1",[invite.id,actor.userId])
      return {membership:{id:membershipId,projectId:invite.project_id,userId:actor.userId,role:invite.role,status:'active',createdAt:now,updatedAt:now}} as const
    })
    if('expired' in outcome)fail('EMAIL_UNAVAILABLE','Invitation has expired.',410)
    return outcome
  }

  async revoke(actor: Actor, projectId: string, invitationId: string) {
    await this.requireManager(actor.userId,projectId)
    const r=await this.pool.query("UPDATE project_invitations SET status='revoked',responded_at=now() WHERE id=$1 AND project_id=$2 AND status='pending' RETURNING id",[invitationId,projectId]);if(!r.rowCount)fail('NOT_FOUND','Pending invitation not found.',404);return {revoked:true}
  }

  async resend(actor: Actor, projectId: string, invitationId: string) {
    await this.requireManager(actor.userId,projectId)
    const invitation=(await this.pool.query<{invited_email_normalized:string;role:Role}>("SELECT invited_email_normalized,role FROM project_invitations WHERE id=$1 AND project_id=$2 AND status='pending'",[invitationId,projectId])).rows[0]
    if(!invitation)fail('NOT_FOUND','Pending invitation not found.',404)
    const token=pendingToken(),expiresAt=new Date(Date.now()+this.invitationTtlSeconds*1000)
    await this.pool.query("UPDATE project_invitations SET token_hash=$3,expires_at=$4,created_at=now() WHERE id=$1 AND project_id=$2",[invitationId,projectId,hash(token),expiresAt])
    return {id:invitationId,token,expiresAt:expiresAt.toISOString()}
  }

  async changeRole(actor: Actor, projectId: string, membershipId: string, roleValue: unknown) {
    const actorRole=await this.requireManager(actor.userId,projectId)
    if(!['admin','editor','viewer'].includes(String(roleValue)))fail('VALIDATION','Role must be Admin, Editor, or Viewer.',400)
    const target=(await this.pool.query<{user_id:string;role:Role;status:string}>('SELECT user_id,role,status FROM project_memberships WHERE id=$1 AND project_id=$2',[membershipId,projectId])).rows[0]
    if(!target||target.status!=='active')fail('NOT_FOUND','Project member not found.',404)
    if(target.role==='owner'||(actorRole==='admin'&&(target.role==='admin'||roleValue==='admin')))fail('NOT_FOUND','This member action is unavailable.',404)
    const r=await this.pool.query("UPDATE project_memberships SET role=$3,updated_at=now() WHERE id=$1 AND project_id=$2 AND status='active' AND role<>'owner' RETURNING id,project_id,user_id,role,status,created_at,updated_at",[membershipId,projectId,roleValue]);if(!r.rowCount)fail('NOT_FOUND','Project member not found.',404);return r.rows[0]
  }

  async remove(actor: Actor, projectId: string, membershipId: string, leave=false) {
    const actorRole=await this.requireManager(actor.userId,projectId)
    const target=(await this.pool.query<{user_id:string;role:Role;status:string}>('SELECT user_id,role,status FROM project_memberships WHERE id=$1 AND project_id=$2',[membershipId,projectId])).rows[0]
    if(!target||target.status!=='active')fail('NOT_FOUND','Project member not found.',404)
    if(target.role==='owner')fail('EMAIL_UNAVAILABLE','Transfer ownership before leaving or removing the Owner.',409)
    if(leave?target.user_id!==actor.userId:actorRole==='admin'&&target.role==='admin')fail('NOT_FOUND','This member action is unavailable.',404)
    const changed=await this.pool.query("UPDATE project_memberships SET status=$3,updated_at=now() WHERE id=$1 AND project_id=$2 AND status='active' AND role<>'owner' RETURNING id",[membershipId,projectId,leave?'left':'removed']);if(!changed.rowCount)fail('NOT_FOUND','Project member not found.',404);return {removed:!leave,left:leave}
  }

  async leave(actor: Actor, projectId: string) {
    return this.transaction(async c=>{
      const {rows:[project]}=await c.query<{deleting:boolean}>(
        "SELECT payload ? 'deletion' AS deleting FROM projects WHERE id=$1 FOR SHARE",[projectId])
      const row=(await c.query<{id:string;role:Role}>("SELECT id,role FROM project_memberships WHERE project_id=$1 AND user_id=$2 AND status='active'",[projectId,actor.userId])).rows[0]
      if(!project||!row)fail('NOT_FOUND','Project not found.',404)
      if(project?.deleting)fail('PROJECT_DELETION_PENDING','项目正在删除或等待重试。',409)
      if(row.role==='owner')fail('EMAIL_UNAVAILABLE','Transfer ownership before leaving the project.',409)
      await c.query("UPDATE project_memberships SET status='left',updated_at=now() WHERE id=$1 AND project_id=$2 AND user_id=$3 AND status='active' AND role<>'owner'",[row.id,projectId,actor.userId])
      return {left:true}
    })
  }

  async transfer(actor: Actor, projectId: string, targetMembershipId: string) {
    return this.transaction(async c=>{
      const project=await c.query("SELECT id FROM projects WHERE id=$1 AND NOT (payload ? 'canvasDraftOwnerId') AND NOT (payload ? 'deletion') FOR UPDATE",[projectId]);if(!project.rowCount)fail('NOT_FOUND','Project not found.',404)
      const old=(await c.query<OwnerRow>("SELECT id,user_id FROM project_memberships WHERE project_id=$1 AND user_id=$2 AND role='owner' AND status='active' FOR UPDATE",[projectId,actor.userId])).rows[0];if(!old)fail('NOT_FOUND','This owner action is unavailable.',404)
      const next=(await c.query<MemberRow>("SELECT id,user_id,role,status FROM project_memberships WHERE id=$1 AND project_id=$2 AND status='active' FOR UPDATE",[targetMembershipId,projectId])).rows[0]
      if(!next||next.user_id===actor.userId)fail('VALIDATION','Choose another active project member.',400)
      await c.query("UPDATE project_memberships SET role='admin',updated_at=now() WHERE id=$1",[old.id])
      await c.query("UPDATE project_memberships SET role='owner',updated_at=now() WHERE id=$1",[next.id])
      await c.query('INSERT INTO project_ownership_transfers(id,project_id,from_user_id,to_user_id) VALUES($1,$2,$3,$4)',[randomUUID(),projectId,actor.userId,next.user_id])
      return {fromUserId:actor.userId,toUserId:next.user_id,transferredAt:new Date().toISOString()}
    })
  }

  async history(actor: Actor, projectId: string) {
    await this.requireMember(actor.userId,projectId)
    const r=await this.pool.query(`SELECT t.id,t.from_user_id,t.to_user_id,t.occurred_at,f.email AS from_email,f.display_name AS from_name,u.email AS to_email,u.display_name AS to_name FROM project_ownership_transfers t JOIN identity_users f ON f.id=t.from_user_id JOIN identity_users u ON u.id=t.to_user_id WHERE t.project_id=$1 ORDER BY t.occurred_at DESC`,[projectId])
    return r.rows.map(x=>({id:x.id,from:{userId:x.from_user_id,email:x.from_email,displayName:x.from_name},to:{userId:x.to_user_id,email:x.to_email,displayName:x.to_name},occurredAt:new Date(x.occurred_at).toISOString()}))
  }

  async requireMember(userId:string,projectId:string):Promise<Role>{const r=await this.pool.query<{role:Role;deleting:boolean}>('SELECT m.role,p.payload ? \'deletion\' AS deleting FROM project_memberships m JOIN projects p ON p.id=m.project_id WHERE m.project_id=$1 AND m.user_id=$2 AND m.status=\'active\' AND NOT (p.payload ? \'canvasDraftOwnerId\')',[projectId,userId]);if(!r.rowCount)fail('NOT_FOUND','Project not found.',404);if(r.rows[0]!.deleting)fail('PROJECT_DELETION_PENDING','项目正在删除或等待重试。',409);return r.rows[0]!.role}
  private async requireManager(userId:string,projectId:string):Promise<'owner'|'admin'>{const role=await this.requireMember(userId,projectId);if(role!=='owner'&&role!=='admin')fail('NOT_FOUND','This member action is unavailable.',404);return role as 'owner'|'admin'}
  private async transaction<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{const c=await this.pool.connect();try{await c.query('BEGIN');const value=await work(c);await c.query('COMMIT');return value}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
}
