import { recoveryForRun } from './recovery-policy.ts'
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { withTransaction } from '../../persistence/postgres.ts'
import { claimNextLease, hasCurrentLease, renewLease } from '../worker/lease.ts'

export type AgentJobState='queued'|'running'|'paused'|'completed'|'failed'|'cancelled'|'outcome_unknown'
export type AgentJob={id:string;project_id:string;task_id:string;task_run_id:string;session_id:string;actor_id:string;payload_hash:string;state:AgentJobState;control_requested:'pause'|'cancel'|null;attempts:number;lease_owner:string|null;lease_expires_at:Date|string|null;fencing_token:number|string}

/** Durable PG queue primitives. Execution remains injected so provider/tool policies stay explicit. */
export class AgentJobQueue {
  private readonly pool:Pool
  private readonly leaseSeconds:number
  constructor(pool:Pool,leaseSeconds=30){this.pool=pool;this.leaseSeconds=leaseSeconds}

  async enqueue(client:PoolClient,input:{id:string;projectId:string;taskId:string;taskRunId:string;sessionId:string;actorId:string;idempotencyKey:string;payloadHash:string}):Promise<AgentJob>{
    const inserted=await client.query<AgentJob>(`INSERT INTO server_agent_jobs(id,project_id,task_id,task_run_id,session_id,actor_id,idempotency_key,payload_hash,state)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued') ON CONFLICT(project_id,idempotency_key) DO NOTHING RETURNING *`,[input.id,input.projectId,input.taskId,input.taskRunId,input.sessionId,input.actorId,input.idempotencyKey,input.payloadHash])
    let job=inserted.rows[0]
    if(!job){const existing=await client.query<AgentJob>('SELECT * FROM server_agent_jobs WHERE project_id=$1 AND idempotency_key=$2 FOR UPDATE',[input.projectId,input.idempotencyKey]);job=existing.rows[0];if(!job||job.task_id!==input.taskId||job.task_run_id!==input.taskRunId||job.payload_hash!==input.payloadHash||job.actor_id!==input.actorId)throw Object.assign(new Error('Agent job idempotency key conflicts with a different execution.'),{status:409,code:'IDEMPOTENCY_CONFLICT'})}
    if(inserted.rowCount)await AgentJobQueue.event(client,input.projectId,job.id,'queued',input.actorId,{taskId:input.taskId,taskRunId:input.taskRunId})
    return job
  }

  async claim(workerId:string,projectId?:string):Promise<AgentJob|null>{return withTransaction(this.pool,async({client})=>{
    const claimed=await claimNextLease<AgentJob>(client,'agent',workerId,this.leaseSeconds,projectId)
    if(!claimed)return null
    await AgentJobQueue.event(client,claimed.project_id,claimed.id,'claimed',claimed.actor_id,{workerId,attempt:claimed.attempts})
    return claimed
  })}

  async heartbeat(jobId:string,workerId:string,fencingToken:number|string):Promise<boolean>{return renewLease(this.pool,'agent',jobId,workerId,fencingToken,this.leaseSeconds)}
  async controlRequested(jobId:string,workerId:string):Promise<'pause'|'cancel'|null>{const result=await this.pool.query<{control_requested:'pause'|'cancel'|null}>("SELECT control_requested FROM server_agent_jobs WHERE id=$1 AND lease_owner=$2 AND state='running'",[jobId,workerId]);return result.rows[0]?.control_requested??null}

  /** Requeue only before execution starts or at a fully committed tool-step checkpoint. */
  async recoverExpired(projectId?:string):Promise<number>{return withTransaction(this.pool,async({client})=>{
    const expired=await client.query<AgentJob>(`SELECT * FROM server_agent_jobs WHERE state='running' AND lease_expires_at<=now() AND ($1::text IS NULL OR project_id=$1) FOR UPDATE SKIP LOCKED`,[projectId??null])
    for(const job of expired.rows){
      const invocations=await client.query<{kind:string;status:string;payload:{name?:string}}>('SELECT kind,status,payload FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2',[job.project_id,job.task_run_id])
      const run=await client.query<{steps:unknown[]}>('SELECT COALESCE(payload->\'steps\',\'[]\'::jsonb) AS steps FROM task_runs WHERE project_id=$1 AND id=$2',[job.project_id,job.task_run_id]),steps=Array.isArray(run.rows[0]?.steps)?run.rows[0]!.steps as {status?:unknown}[]:[]
      const completedSteps=steps.filter(step=>step?.status==='succeeded').length
      const stepsAtSafeCheckpoint=steps.every(step=>step?.status==='pending'||step?.status==='succeeded')
      const toolRows=invocations.rows.filter(row=>row.kind==='tool'&&row.status==='succeeded'),toolSuccesses=toolRows.length
      const modelRows=invocations.rows.filter(row=>row.kind==='model'),decisionCalls=modelRows.filter(row=>row.payload?.name==='agent.next_step').length,imageCalls=modelRows.filter(row=>row.payload?.name==='image.generate').length,assetToolSuccesses=toolRows.filter(row=>row.payload?.name==='asset_specification.create'||row.payload?.name==='canvas_object.generate_image').length
      const directorCalls=modelRows.filter(row=>['director.plan','director.reply'].includes(row.payload?.name??''))
      const directorLink=directorCalls.length?await client.query('SELECT 1 FROM agent_conversation_runs WHERE project_id=$1 AND task_run_id=$2',[job.project_id,job.task_run_id]):null
      const committedDirectorCalls=directorLink?.rowCount&&new Set(directorCalls.map(row=>row.payload.name)).size===directorCalls.length?directorCalls.length:0
      const invocationsAtSafeCheckpoint=invocations.rows.every(row=>row.status==='succeeded')&&toolSuccesses===completedSteps&&decisionCalls<=completedSteps&&imageCalls===assetToolSuccesses&&modelRows.length===decisionCalls+imageCalls+committedDirectorCalls
      const safeCheckpoint=stepsAtSafeCheckpoint&&invocationsAtSafeCheckpoint
      if(safeCheckpoint){
        const reason=completedSteps?'lease_expired_after_committed_steps':'lease_expired_before_execution'
        await client.query(`UPDATE server_agent_jobs SET state='queued',lease_owner=NULL,lease_expires_at=NULL,last_error=NULL,updated_at=now() WHERE id=$1`,[job.id])
        await client.query(`UPDATE task_runs SET status='pending',completed_at=NULL,payload=jsonb_set(jsonb_set(payload,'{status}','"pending"'::jsonb,true),'{completedAt}','null'::jsonb,true) WHERE project_id=$1 AND id=$2 AND status IN ('running','paused')`,[job.project_id,job.task_run_id])
        await client.query(`INSERT INTO server_agent_recovery_records(id,project_id,job_id,reason,previous_state,recovered_state,payload) VALUES($1,$2,$3,$4,'running','queued',$5)`,[randomUUID(),job.project_id,job.id,reason,{taskRunId:job.task_run_id,attempt:job.attempts,retrySafe:true,providerReplay:false,completedStepsSkipped:completedSteps}])
        await AgentJobQueue.event(client,job.project_id,job.id,'requeued',null,{reason,attempt:job.attempts,completedStepsSkipped:completedSteps})
        continue
      }
      await client.query(`UPDATE server_agent_jobs SET state='outcome_unknown',control_requested=NULL,lease_owner=NULL,lease_expires_at=NULL,last_error='Worker lease expired; execution was not replayed.',updated_at=now() WHERE id=$1`,[job.id])
      await client.query(`UPDATE task_runs SET status='paused',payload=jsonb_set(payload,'{status}','"paused"'::jsonb,true),completed_at=NULL WHERE project_id=$1 AND id=$2 AND status IN ('pending','running')`,[job.project_id,job.task_run_id])
      await client.query(`UPDATE agent_invocations SET status='outcome_unknown',completed_at=now(),payload=jsonb_set(payload,'{status}','"outcome_unknown"'::jsonb,true) WHERE project_id=$1 AND task_run_id=$2 AND status='pending'`,[job.project_id,job.task_run_id])
      await client.query(`INSERT INTO server_agent_recovery_records(id,project_id,job_id,reason,previous_state,recovered_state,payload) VALUES($1,$2,$3,'lease_expired','running','outcome_unknown',$4)`,[randomUUID(),job.project_id,job.id,{taskRunId:job.task_run_id,attempt:job.attempts,automaticReplay:false}])
      await AgentJobQueue.event(client,job.project_id,job.id,'outcome_unknown',null,{reason:'lease_expired',taskRunId:job.task_run_id})
    }
    return expired.rowCount??0
  })}

  async setControl(projectId:string,jobId:string,actorId:string,action:'pause'|'resume'|'cancel'):Promise<AgentJob>{return withTransaction(this.pool,({client})=>this.setControlInTransaction(client,projectId,jobId,actorId,action))}

  setControlInTransaction(...args:Parameters<typeof AgentJobQueue.setControlInTransaction>){
    return AgentJobQueue.setControlInTransaction(...args)
  }

  static async setControlInTransaction(client:PoolClient,projectId:string,jobId:string,actorId:string,action:'pause'|'resume'|'cancel'):Promise<AgentJob>{
    const result=await client.query<AgentJob>(`SELECT * FROM server_agent_jobs WHERE project_id=$1 AND id=$2 FOR NO KEY UPDATE`,[projectId,jobId]),job=result.rows[0]
    if(!job)throw Object.assign(new Error('Agent execution not found.'),{status:404,code:'NOT_FOUND'})
    if(action==='pause'&&job.state==='running'&&job.control_requested!=='cancel'){await client.query(`UPDATE server_agent_jobs SET control_requested='pause',updated_at=now() WHERE id=$1`,[jobId])}
    else if(action==='pause'&&job.state==='queued'){
      await client.query("UPDATE server_agent_jobs SET state='paused',updated_at=now() WHERE id=$1",[jobId])
      await client.query("UPDATE task_runs SET status='paused',payload=jsonb_set(payload,'{status}', '\"paused\"') WHERE project_id=$1 AND id=$2",[projectId,job.task_run_id])
    }else if(action==='resume'&&job.state==='paused'){
      if(!(await recoveryForRun(client,projectId,job.task_run_id)).actions.includes('resume'))
        throw Object.assign(new Error('An unresolved Invocation prevents safe resume.'),{status:409,code:'OUTCOME_UNRESOLVED'})
      await client.query(`UPDATE server_agent_jobs SET state='queued',control_requested=NULL,last_error=NULL,updated_at=now() WHERE id=$1`,[jobId]);await client.query(`UPDATE task_runs SET status='pending',payload=jsonb_set(payload,'{status}','"pending"'::jsonb,true) WHERE project_id=$1 AND id=$2 AND status='paused'`,[projectId,job.task_run_id])}
    else if(action==='cancel'&&job.state==='running'){await client.query(`UPDATE server_agent_jobs SET control_requested='cancel',updated_at=now() WHERE id=$1`,[jobId])}
    else if(action==='cancel'&&['queued','paused'].includes(job.state)){await client.query(`UPDATE server_agent_jobs SET state='cancelled',control_requested=NULL,updated_at=now() WHERE id=$1`,[jobId]);await client.query(`UPDATE task_runs SET status='cancelled',completed_at=now(),payload=jsonb_set(jsonb_set(jsonb_set(payload,'{status}','"cancelled"'::jsonb,true),'{completedAt}',to_jsonb(now()::text),true),'{steps}',COALESCE((SELECT jsonb_agg(CASE WHEN step->>'status' IN ('pending','running') THEN jsonb_set(jsonb_set(step,'{status}','"cancelled"'::jsonb,true),'{error}',to_jsonb('Execution cancelled before the step completed.'::text),true) ELSE step END ORDER BY ordinal) FROM jsonb_array_elements(COALESCE(payload->'steps','[]'::jsonb)) WITH ORDINALITY AS steps(step,ordinal)),'[]'::jsonb),true) WHERE project_id=$1 AND id=$2 AND status IN ('pending','paused')`,[projectId,job.task_run_id])}
    else throw Object.assign(new Error('Execution cannot transition to the requested state.'),{status:409,code:'INVALID_TRANSITION'})
    await AgentJobQueue.event(client,projectId,jobId,action,actorId,{from:job.state})
    const changed=await client.query<AgentJob>('SELECT * FROM server_agent_jobs WHERE project_id=$1 AND id=$2',[projectId,jobId]);return changed.rows[0]!
  }

  async withAuthorizedActor<T>(job:AgentJob,work:(client:PoolClient)=>Promise<T>):Promise<T>{return withTransaction(this.pool,async({client})=>{
    const session=await client.query(`SELECT 1 FROM identity_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND idle_expires_at>now() AND expires_at>now() FOR SHARE`,[job.session_id,job.actor_id])
    if(!session.rowCount)throw Object.assign(new Error('The execution session expired or was revoked.'),{status:401,code:'UNAUTHENTICATED'})
    const membership=await client.query(`SELECT 1 FROM project_memberships WHERE project_id=$1 AND user_id=$2 AND status='active' FOR SHARE`,[job.project_id,job.actor_id])
    if(!membership.rowCount)throw Object.assign(new Error('Project access was revoked.'),{status:404,code:'NOT_FOUND'})
    const lease=await hasCurrentLease(client,'agent',job.id,job.lease_owner!,job.fencing_token,true)
    if(!lease)throw Object.assign(new Error('Execution lease is no longer active.'),{status:409,code:'LEASE_LOST'})
    return work(client)
  })}

  async finish(job:AgentJob,workerId:string,state:'completed'|'failed',error?:string):Promise<boolean>{return withTransaction(this.pool,async({client})=>{
    const updated=await client.query(`UPDATE server_agent_jobs SET state=$3,last_error=$4,lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1 AND state='running' AND lease_owner=$2 AND fencing_token=$5 AND lease_expires_at>now() RETURNING id`,[job.id,workerId,state,error??null,job.fencing_token])
    if(!updated.rowCount)return false
    await AgentJobQueue.event(client,job.project_id,job.id,state,job.actor_id,error?{error}:{});return true
  })}

  async finishExecution(job:AgentJob,workerId:string,state:'completed'|'failed',error?:string,imageBatchFailed=false):Promise<boolean>{return withTransaction(this.pool,async({client})=>{
    const current=await client.query<{control_requested:'pause'|'cancel'|null}>('SELECT control_requested FROM server_agent_jobs WHERE id=$1 AND lease_owner=$2 AND fencing_token=$3 AND lease_expires_at>now() AND state=\'running\' FOR UPDATE',[job.id,workerId,job.fencing_token]);if(!current.rowCount)return false
    let control=current.rows[0]!.control_requested
    if(control==='pause'&&imageBatchFailed)control=null
    if(control==='pause'&&state==='failed'){
      const direct=await client.query("SELECT 1 FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2 AND payload->'director' ? 'directSkill'",[job.project_id,job.task_run_id])
      if(direct.rowCount)control=null
    }
    const nextJobState=control==='pause'?'paused':control==='cancel'?'cancelled':state
    const nextRunState=nextJobState==='completed'?'succeeded':nextJobState
    const changed=await client.query(`UPDATE server_agent_jobs SET state=$3,control_requested=NULL,last_error=$4,lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1 AND state='running' AND lease_owner=$2 AND fencing_token=$5 AND lease_expires_at>now() RETURNING id`,[job.id,workerId,nextJobState,error??null,job.fencing_token])
    if(!changed.rowCount)return false
    await client.query(`UPDATE task_runs SET status=$3,completed_at=CASE WHEN $3 IN ('succeeded','failed','cancelled') THEN now() ELSE NULL END,payload=jsonb_set(jsonb_set(jsonb_set(payload,'{status}',to_jsonb($3::text),true),'{completedAt}',CASE WHEN $3 IN ('succeeded','failed','cancelled') THEN to_jsonb(now()::text) ELSE 'null'::jsonb END,true),'{steps}',COALESCE((SELECT jsonb_agg(CASE WHEN $3 IN ('failed','cancelled') AND step->>'status' IN ('pending','running') THEN jsonb_set(jsonb_set(step,'{status}','"cancelled"'::jsonb,true),'{error}',to_jsonb(CASE WHEN $3='cancelled' THEN 'Execution cancelled before the step completed.' ELSE 'Step was not started because execution failed.' END),true) ELSE step END ORDER BY ordinal) FROM jsonb_array_elements(COALESCE(payload->'steps','[]'::jsonb)) WITH ORDINALITY AS steps(step,ordinal)),'[]'::jsonb),true) WHERE project_id=$1 AND id=$2`,[job.project_id,job.task_run_id,nextRunState])
    await AgentJobQueue.event(client,job.project_id,job.id,nextJobState,job.actor_id,error?{error}:{});return true
  })}

  async finishRequestedControl(job:AgentJob,workerId:string):Promise<boolean>{return withTransaction(this.pool,async({client})=>{
    const current=await client.query<{control_requested:'pause'|'cancel'|null}>('SELECT control_requested FROM server_agent_jobs WHERE id=$1 AND lease_owner=$2 AND fencing_token=$3 AND lease_expires_at>now() AND state=\'running\' FOR UPDATE',[job.id,workerId,job.fencing_token]),action=current.rows[0]?.control_requested;if(!action)return false
    const state=action==='pause'?'paused':'cancelled',runStatus=state==='paused'?'paused':'cancelled'
    const changed=await client.query('UPDATE server_agent_jobs SET state=$3,control_requested=NULL,lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1 AND lease_owner=$2 AND fencing_token=$4 AND lease_expires_at>now() RETURNING id',[job.id,workerId,state,job.fencing_token]);if(!changed.rowCount)return false
    await client.query("UPDATE task_runs SET status=$3,completed_at=CASE WHEN $3='cancelled' THEN now() ELSE NULL END,payload=jsonb_set(jsonb_set(jsonb_set(payload,'{status}',to_jsonb($3::text),true),'{completedAt}',CASE WHEN $3='cancelled' THEN to_jsonb(now()::text) ELSE 'null'::jsonb END,true),'{steps}',COALESCE((SELECT jsonb_agg(CASE WHEN $3='cancelled' AND step->>'status' IN ('pending','running') THEN jsonb_set(jsonb_set(step,'{status}','\"cancelled\"'::jsonb,true),'{error}',to_jsonb('Execution cancelled before the step completed.'::text),true) ELSE step END ORDER BY ordinal) FROM jsonb_array_elements(COALESCE(payload->'steps','[]'::jsonb)) WITH ORDINALITY AS steps(step,ordinal)),'[]'::jsonb),true) WHERE project_id=$1 AND id=$2",[job.project_id,job.task_run_id,runStatus])
    await AgentJobQueue.event(client,job.project_id,job.id,state,job.actor_id,{requested:action});return true
  })}

  async markOutcomeUnknown(job:AgentJob,workerId:string,reason:string):Promise<boolean>{return withTransaction(this.pool,async({client})=>{
    const changed=await client.query(`UPDATE server_agent_jobs SET state='outcome_unknown',control_requested=NULL,lease_owner=NULL,lease_expires_at=NULL,last_error=$3,updated_at=now() WHERE id=$1 AND state='running' AND lease_owner=$2 AND fencing_token=$4 AND lease_expires_at>now() RETURNING id`,[job.id,workerId,reason.slice(0,240),job.fencing_token])
    if(!changed.rowCount)return false
    await client.query(`UPDATE task_runs SET status='paused',completed_at=NULL,payload=jsonb_set(jsonb_set(payload,'{status}','"paused"'::jsonb,true),'{error}',to_jsonb($3::text),true) WHERE project_id=$1 AND id=$2`,[job.project_id,job.task_run_id,reason.slice(0,240)])
    await client.query(`UPDATE agent_invocations SET status='outcome_unknown',completed_at=now(),payload=jsonb_set(jsonb_set(payload,'{status}','"outcome_unknown"'::jsonb,true),'{error}',to_jsonb($3::text),true) WHERE project_id=$1 AND task_run_id=$2 AND status='pending'`,[job.project_id,job.task_run_id,reason.slice(0,240)])
    await client.query(`INSERT INTO server_agent_recovery_records(id,project_id,job_id,reason,previous_state,recovered_state,payload) VALUES($1,$2,$3,'provider_outcome_unknown','running','outcome_unknown',$4)`,[randomUUID(),job.project_id,job.id,{taskRunId:job.task_run_id,automaticReplay:false,reason:reason.slice(0,240)}])
    await AgentJobQueue.event(client,job.project_id,job.id,'outcome_unknown',null,{reason:'provider_outcome_unknown'});return true
  })}

  async history(projectId:string,jobId:string){return this.pool.query(`SELECT id,event_type,actor_id,occurred_at,payload FROM server_agent_job_events WHERE project_id=$1 AND job_id=$2 ORDER BY occurred_at,id`,[projectId,jobId]).then(r=>r.rows)}
  async directorProgress(client:PoolClient,job:AgentJob,type:'director_context_read'|'director_knowledge_started'|'director_knowledge_finished'){
    await AgentJobQueue.event(client,job.project_id,job.id,type,job.actor_id,{})
  }
  private static async event(client:PoolClient,projectId:string,jobId:string,type:string,actorId:string|null,payload:Record<string,unknown>){await client.query(`INSERT INTO server_agent_job_events(id,project_id,job_id,event_type,actor_id,payload) VALUES($1,$2,$3,$4,$5,$6)`,[randomUUID(),projectId,jobId,type,actorId,payload])}
}
