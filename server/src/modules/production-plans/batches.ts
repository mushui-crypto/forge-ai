import {AgentJobQueue} from '../agent-runtime/job-queue.ts'
import {createHash,randomUUID} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {missingTaskCapability,type ProductionTask, type WorkflowRef} from '../../../../src/production/domain.ts'
import type {AuthenticatedSession} from '../identity/service.ts'
import {WorkflowExecutionApiError,type WorkflowExecutionApi} from '../workflow-runtime/api.ts'
import {type DbExecutor,type PostgresRepositorySet,PersistenceError} from '../../persistence/postgres.ts'
import {productionOutstandingTasks,satisfiedDependencies,unresolved,type ProductionTaskScope} from './executions.ts'
import {activeProjectRuns,completedDependencies} from './executions.ts'
import {validBudget} from './batch-budget.ts'
import {currentTaskReviews} from './task-review-state.ts'
import {checkFixtureConfiguration,fixtureBindings,readProductionFixtureConfiguration,startProductionFixture,type Binding} from './fixture-execution.ts'

type Scope=Omit<ProductionTaskScope,'taskId'>
type Configuration={title:string;kind:ProductionTask['kind'];dependsOn:string[];workflowRef:WorkflowRef|null;inputs:Binding[];canvasId:string;reviewRequired:boolean;production?:boolean;budget?:import('./batch-budget.ts').BatchBudget}
type Batch={id:string;project_id:string;plan_id:string;plan_revision:number;actor_id:string;session_id:string|null;
  command_state:'ready'|'active'|'paused'|'cancelled';concurrency:number;expires_at:Date;created_at:Date;current:boolean;authorized?:boolean}
type Item={waitingExternal?:boolean;taskId:string;configuration:Configuration;executionId:string|null;rejection:string|null;
  taskRunId:string|null;runKind:string|null;runState:string|null;executionState:string|null;unknown:boolean;manualDone:boolean;reviewed:boolean;reviewedAttempt:boolean;rejectedAttempt:boolean}
type ItemState='waiting'|'waiting_review'|'ready'|'dispatched'|'running'|'succeeded'|'failed'|'cancelled'|'blocked'|'unknown'
type ItemView=Item&{state:ItemState}
type AgentBatchDispatch=(input:{scope:ProductionTaskScope;batchId:string;actorId:string;session:AuthenticatedSession;canvasId:string;key:string;requestId:string})=>Promise<unknown>
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const scopeOf=(row:Batch):Scope=>({projectId:row.project_id,planId:row.plan_id,planRevision:row.plan_revision})
const scopeKey=(scope:Scope)=>[scope.projectId,scope.planId,scope.planRevision]
const projectCapacity=2
const fail=(status:number,code:string,message:string):never=>{throw new WorkflowExecutionApiError(status,code,message)}
const denied=()=>fail(409,'BATCH_NOT_RUNNABLE','批次状态或授权已变化。')

async function journal<T>(db:PoolClient,repos:PostgresRepositorySet,scope:Scope,actorId:string,operation:string,key:string,body:unknown,work:()=>Promise<T>){
  const service='ProductionBatch',idempotencyKey=digest([actorId,key])
  const payloadHash=digest([scopeKey(scope),operation,body])
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[digest([scope.projectId,service,idempotencyKey])])
  const prior=await repos.journal.findReceipt(scope.projectId,service,'command',idempotencyKey)
  if(prior){
    if(prior.payload_hash!==payloadHash)fail(409,'IDEMPOTENCY_CONFLICT','请求键已用于其他批次命令。')
    return prior.result_snapshot as T
  }
  const result=await work()
  await repos.journal.recordReceipt(scope.projectId,{id:randomUUID(),service,operationName:'command',actorId,idempotencyKey,payloadHash,
    resultSnapshot:result,committedAt:new Date().toISOString()})
  return result
}

async function record(db:DbExecutor,scope:Scope,id:string,actorId:string,action:string){
  await db.query('INSERT INTO production_batch_commands(project_id,batch_id,actor_id,action) VALUES($1,$2,$3,$4)',
    [scope.projectId,id,actorId,action])
}

async function currentPlan(db:DbExecutor,scope:Scope){
  const {rows:[plan]}=await db.query<{head_revision:number;snapshot:{tasks:ProductionTask[];board?:{canvasId:string}}}>(`
    SELECT p.head_revision,v.snapshot FROM production_plans p JOIN production_plan_revisions v
    ON v.project_id=p.project_id AND v.plan_id=p.id AND v.revision=$3
    WHERE p.project_id=$1 AND p.id=$2 AND p.archived_at IS NULL FOR NO KEY UPDATE OF p`,scopeKey(scope))
  if(!plan) return fail(404,'NOT_FOUND','制作计划版本不存在。')
  if(plan.head_revision!==scope.planRevision)fail(409,'PLAN_VERSION_CONFLICT','请选择当前正式计划版本。')
  return plan.snapshot
}

async function inputsAndDefinition(db:PoolClient,pool:Pool,runtime:WorkflowExecutionApi,scope:Scope,actorId:string,config:Configuration){
  if(!config.workflowRef)return
  if(runtime.fixtureEnabled()){
    const metadata=await readProductionFixtureConfiguration(pool,runtime,scope.projectId,config.workflowRef)
    await checkFixtureConfiguration(pool,runtime,scope.projectId,actorId,config.workflowRef,config.inputs,metadata.ports)
    return
  }
  const checked=await runtime.preflight(scope.projectId,actorId,{definitionId:config.workflowRef.definitionId,
    definitionRevision:config.workflowRef.revision,scope:{kind:'all',nodeIds:[]},inputs:config.inputs,modelOverrides:[]})
  if(runtime.fixtureEnabled()&&checked.dispatch.maximum!==0)
    fail(503,'CAPABILITY_UNAVAILABLE','隔离 Fixture 不允许运行包含模型节点的 Workflow。')
  if(!runtime.fixtureEnabled()&&checked.dispatch.media.some(item=>item.available!==null&&item.maximum>item.available))
    fail(429,'CAPABILITY_UNAVAILABLE','固定 Workflow 的模型调用额度不足。')
}

async function checkOmitted(db:DbExecutor,scope:Scope,selected:{taskId:string;configuration:Configuration}[]){
  const ids=new Set(selected.map(item=>item.taskId))
  const omitted=[...new Set(selected.flatMap(item=>item.configuration.dependsOn.filter(id=>!ids.has(id))))]
  for(const id of omitted){
    if(!await satisfiedDependencies(db,scope,[id]))fail(422,'BATCH_DEPENDENCY_MISSING',`请补选未完成的前置任务 ${id}。`)
  }
}

export async function prepareBatch(db:PoolClient,repos:PostgresRepositorySet,pool:Pool,runtime:WorkflowExecutionApi,
  scope:Scope,actorId:string,key:string,body:Record<string,unknown>,productionEnabled=false){
  return journal(db,repos,scope,actorId,'prepare',key,body,async()=>{
    if(Object.keys(body).some(field=>!['taskIds','concurrency','inputs','budget'].includes(field))||
      body.concurrency!==undefined&&(!Number.isInteger(body.concurrency)||Number(body.concurrency)<1||Number(body.concurrency)>projectCapacity)||
      body.taskIds!==null&&(!Array.isArray(body.taskIds)||body.taskIds.some(id=>typeof id!=='string')||
        new Set(body.taskIds).size!==body.taskIds.length))
      return fail(422,'INVALID_BATCH','批次选择或并发上限无效。')
    if(!productionEnabled&&!runtime.fixtureEnabled())return fail(503,'CAPABILITY_UNAVAILABLE','生产批次尚未启用。')
    if(productionEnabled&&(!validBudget(body.budget)||runtime.fixtureEnabled()))return fail(422,'INVALID_BATCH','请确认正式批次模型调用、图片及输出 Token 上限。')
    const concurrency=Number(body.concurrency??1)
    const inputs=body.inputs??{}
    if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))return fail(422,'INVALID_BATCH','批次素材绑定无效。')
    const plan=await currentPlan(db,scope),tasks=plan.tasks
    const ids=new Set(body.taskIds===null?tasks.map(task=>task.id):body.taskIds as string[])
    const selected=tasks.filter(task=>ids.has(task.id)).map(task=>({taskId:task.id,task,configuration:{
      title:task.title,kind:task.kind,dependsOn:task.dependsOn,workflowRef:task.workflowRef,
      canvasId:plan.board?.canvasId??'',production:productionEnabled,...(productionEnabled&&validBudget(body.budget)?{budget:body.budget}:{}),reviewRequired:task.reviewRequired??false,
      inputs:fixtureBindings(Object.hasOwn(inputs,task.id)?(inputs as Record<string,unknown>)[task.id]:[]),
    }}))
    if(!selected.length||selected.length!==ids.size||Object.keys(inputs).some(id=>!ids.has(id))||
      selected.some(item=>item.configuration.kind==='manual'&&item.configuration.inputs.length))
      return fail(422,'INVALID_BATCH','请选择此计划版本中的任务。')
    if(selected.some(item=>missingTaskCapability(item.task)))return fail(422,'CAPABILITY_UNAVAILABLE',`任务「${selected.find(item=>missingTaskCapability(item.task))!.task.title}」缺少所需生产能力。`)
    if(productionEnabled&&selected.some(item=>!item.configuration.workflowRef&&!item.configuration.canvasId))
      return fail(422,'CAPABILITY_UNAVAILABLE','Agent 制作任务需要绑定制作画布。')
    if(selected.some(item=>item.configuration.kind==='workflow'&&!item.configuration.workflowRef))
      return fail(422,'CAPABILITY_UNAVAILABLE','Workflow 任务缺少固定版本绑定。')
    if(!productionEnabled)await checkOmitted(db,scope,selected)
    await checkAvailability(db,pool,runtime,scope,actorId,selected)
    const id=randomUUID(),expiresAt=new Date(Date.now()+5*60_000).toISOString()
    await db.query(`INSERT INTO production_batches(id,project_id,plan_id,plan_revision,actor_id,command_state,concurrency,expires_at)
      VALUES($1,$2,$3,$4,$5,'ready',$6,$7)`,[id,...scopeKey(scope),actorId,concurrency,expiresAt])
    for(const [ordinal,item] of selected.entries())await db.query(`INSERT INTO production_batch_items
      (project_id,batch_id,task_id,ordinal,configuration) VALUES($1,$2,$3,$4,$5)`,
    [scope.projectId,id,item.taskId,ordinal,item.configuration])
    await record(db,scope,id,actorId,'prepare')
    const availableSlots=Math.max(0,projectCapacity-await activeProjectRuns(db,scope.projectId))
    return {id,expiresAt,availableSlots,...(productionEnabled?{budget:body.budget}:{}),estimatedRuns:productionEnabled?selected.length:selected.filter(item=>item.configuration.workflowRef).length,
      tasks:selected.map(({taskId,configuration})=>({taskId,title:configuration.title,dependsOn:configuration.dependsOn,workflowRef:configuration.workflowRef})),
      cost:productionEnabled?null:0,costKnown:!productionEnabled}
  })
}

async function checkAvailability(db:PoolClient,pool:Pool,runtime:WorkflowExecutionApi,scope:Scope,
  actorId:string,items:{taskId:string;configuration:Configuration}[]){
  const outstanding=await productionOutstandingTasks(db,scope.projectId,scope.planId)
  for(const item of items){
    if(outstanding.some(row=>row.task_id===item.taskId))fail(409,'PRODUCTION_EXECUTION_ACTIVE','所选任务已有运行中或待核对的执行。')
    await inputsAndDefinition(db,pool,runtime,scope,actorId,item.configuration)
  }
}

const source=`FROM production_batches b JOIN production_plans p ON p.project_id=b.project_id AND p.id=b.plan_id`
async function getBatch(db:DbExecutor,scope:Scope,id:string,lock=false){
  const {rows:[batch]}=await db.query<Batch>(`SELECT b.*,p.head_revision=b.plan_revision "current" ${source}
    WHERE b.project_id=$1 AND b.plan_id=$2 AND b.plan_revision=$3 AND b.id=$4${lock?' FOR UPDATE OF b':''}`,[...scopeKey(scope),id])
  return batch??fail(404,'NOT_FOUND','批次不存在。')
}

async function loadItems(db:DbExecutor,batch:Batch){
  const {rows}=await db.query<Omit<Item,'reviewed'|'reviewedAttempt'>>(`SELECT i.task_id "taskId",i.configuration,i.execution_id "executionId",i.task_run_id "taskRunId",i.rejection_code rejection,
    l.run_kind "runKind",coalesce(aj.state,j.state) "runState",e.status "executionState",
    coalesce(aj.state='outcome_unknown' OR (aj.state<>'running' AND EXISTS(SELECT 1 FROM agent_invocations ai
      WHERE ai.project_id=l.project_id AND ai.task_run_id=l.task_run_id AND ai.status IN ('pending','outcome_unknown')))
      OR j.recovery_state='outcome_unknown' OR (j.state<>'running' AND ${unresolved}),false) unknown,
    c.task_id IS NOT NULL "manualDone",
    EXISTS(SELECT 1 FROM production_task_outputs o WHERE o.project_id=l.project_id AND o.task_run_id=l.task_run_id)
      AND NOT EXISTS(SELECT 1 FROM production_task_outputs o WHERE o.project_id=l.project_id AND o.task_run_id=l.task_run_id
        AND NOT EXISTS(SELECT 1 FROM production_task_review_revisions r WHERE r.project_id=o.project_id AND r.subject_output_id=o.id AND r.decision='reject')) "rejectedAttempt"
    FROM production_batch_items i
    LEFT JOIN production_task_executions l ON l.project_id=i.project_id AND (l.task_run_id=i.task_run_id OR (i.task_run_id IS NULL AND l.execution_id=i.execution_id))
    LEFT JOIN workflow_executions e ON e.project_id=l.project_id AND e.id=l.execution_id
    LEFT JOIN server_workflow_jobs j ON j.project_id=l.project_id AND j.execution_id=l.execution_id
    LEFT JOIN server_agent_jobs aj ON aj.project_id=l.project_id AND aj.task_run_id=l.task_run_id
    LEFT JOIN production_manual_task_completions c ON c.project_id=i.project_id AND c.plan_id=$3 AND c.plan_revision=$4 AND c.task_id=i.task_id
    WHERE i.project_id=$1 AND i.batch_id=$2 ORDER BY i.ordinal`,
  [batch.project_id,batch.id,batch.plan_id,batch.plan_revision])
  const reviews=await currentTaskReviews(db,batch.project_id,batch.plan_id,batch.plan_revision,rows.map(row=>row.taskId))
  const approved=new Map(reviews.filter(row=>row.compatible&&row.decision==='approve'&&row.output_id).map(row=>[row.task_id,row.task_run_id]))
  const internal=new Set(rows.map(row=>row.taskId))
  const external=[...new Set(rows.flatMap(row=>row.configuration.production?row.configuration.dependsOn.filter(id=>!internal.has(id)):[]))]
  const completed=external.length?await completedDependencies(db,scopeOf(batch),external):new Set<string>()
  return rows.map(row=>({...row,waitingExternal:row.configuration.production&&row.configuration.dependsOn.some(id=>!internal.has(id)&&!completed.has(id)),reviewed:approved.has(row.taskId),reviewedAttempt:!!row.taskRunId&&row.taskRunId===approved.get(row.taskId)}))
}

function itemViews(batch:Batch,items:Item[]){
  const states=new Map<string,ItemState>()
  function state(item:Item):ItemState{
    const prior=states.get(item.taskId)
    if(prior)return prior
    const manualDone=item.manualDone&&!item.configuration.production
    const completed=manualDone||item.runState==='completed'&&(item.runKind==='agent'||item.executionState==='succeeded')
    const value:ItemState=item.unknown?'unknown':item.rejection?'failed':completed?
      !manualDone&&item.configuration.reviewRequired&&!item.reviewedAttempt?(item.rejectedAttempt?'failed':'waiting_review'):'succeeded':
      item.runState==='cancelled'?'cancelled':item.runState==='failed'||item.runState==='completed'?'failed':item.runState==='queued'?'dispatched':
      item.taskRunId||item.executionId?'running':batch.command_state==='cancelled'?'cancelled':dependencyState(item)
    states.set(item.taskId,value);return value
  }
  function dependencyState(item:Item):ItemState{
    const parents=item.configuration.dependsOn.flatMap(id=>{const related=items.find(row=>row.taskId===id);return related?[related.reviewed?'succeeded':state(related)]:[]})
    if(parents.some(parent=>['failed','unknown','cancelled','blocked'].includes(parent)))return 'blocked'
    if(item.waitingExternal||!item.configuration.production&&item.configuration.kind==='manual'||parents.some(parent=>parent!=='succeeded'))return 'waiting'
    return 'ready'
  }
  return items.map(item=>({...item,state:state(item)}))
}

function batchState(batch:Batch,items:ItemView[]){
  if(items.some(item=>item.state==='unknown'))return 'recovery_required'
  const inflight=items.some(item=>item.state==='dispatched'||item.state==='running')
  if(batch.command_state==='cancelled')return inflight?'cancelling':'cancelled'
  if(items.every(item=>item.state==='succeeded'))return 'completed'
  if(batch.command_state==='ready'||batch.command_state==='paused')return batch.command_state
  if((!batch.current||batch.authorized===false)&&!inflight)return 'paused'
  if(!inflight&&items.every(item=>['succeeded','blocked','failed','cancelled'].includes(item.state)))return 'failed'
  return 'running'
}

export async function listBatches(db:DbExecutor,scope:Scope,actorId:string,enabled:boolean,productionEnabled=false){
  const {rows}=await db.query<Batch>(`SELECT b.*,p.head_revision=b.plan_revision "current",
    EXISTS (SELECT 1 FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id AND u.status='active'
      JOIN project_memberships m ON m.project_id=b.project_id AND m.user_id=s.user_id
        AND m.status='active' AND m.role IN ('owner','editor')
      WHERE s.id=b.session_id AND s.user_id=b.actor_id AND s.revoked_at IS NULL
        AND s.expires_at>now() AND s.idle_expires_at>now() AND b.expires_at>now()) authorized ${source}
    WHERE b.project_id=$1 AND b.plan_id=$2 AND b.plan_revision=$3 ORDER BY b.created_at DESC,b.id LIMIT 40`,scopeKey(scope))
  const batches=[]
  for(const batch of rows){
    const items=itemViews(batch,await loadItems(db,batch))
    const {rows:commands}=await db.query(`SELECT action,actor_id "actorId",created_at "createdAt" FROM production_batch_commands
      WHERE project_id=$1 AND batch_id=$2 ORDER BY id DESC LIMIT 30`,[scope.projectId,batch.id])
    const {rows:[usage]}=await db.query(`SELECT count(*)::int calls,
      count(*) FILTER (WHERE a.payload->'usage'->>'totalTokens' IS NULL)::int unknown,
      coalesce(sum((a.payload->'usage'->>'totalTokens')::bigint),0)::text tokens
      FROM production_batch_items i JOIN agent_invocations a ON a.project_id=i.project_id AND a.task_run_id=i.task_run_id
      WHERE i.project_id=$1 AND i.batch_id=$2 AND a.kind='model'`,[scope.projectId,batch.id])
    batches.push({id:batch.id,usage,createdAt:batch.created_at,actorId:batch.actor_id,concurrency:batch.concurrency,expiresAt:batch.expires_at,
      commandState:batch.command_state,state:batchState(batch,items),current:batch.current,authorized:batch.authorized,production:items.some(i=>i.configuration.production),budget:items[0]?.configuration.budget,canControl:enabled&&items.every(i=>Boolean(i.configuration.production)===productionEnabled)&&actorId===batch.actor_id,commands,
      items:items.map(({taskId,configuration,executionId,taskRunId,rejection,runState,state})=>({taskId,title:configuration.title,
        workflowRef:configuration.workflowRef,executionId,taskRunId,rejection,runState,state}))})
  }
  return {enabled,productionEnabled,projectCapacity,batches}
}

export async function controlBatch(db:PoolClient,repos:PostgresRepositorySet,pool:Pool,runtime:WorkflowExecutionApi,
  scope:Scope,session:AuthenticatedSession,id:string,key:string,body:Record<string,unknown>,productionEnabled=false){
  const action=body.action
  if(Object.keys(body).length!==1||typeof action!=='string'||!['start','pause','resume','cancel'].includes(action))
    return fail(422,'INVALID_BATCH','批次控制命令无效。')
  return journal(db,repos,scope,session.userId,action,key,id,async()=>{
    if(action==='start'||action==='resume') await currentPlan(db,scope)
    const batch=await getBatch(db,scope,id,true)
    if(batch.actor_id!==session.userId)fail(404,'NOT_FOUND','批次不存在。')
    const items=await loadItems(db,batch)
    if(items.some(i=>Boolean(i.configuration.production)!==productionEnabled))denied()
    if(action==='start'&&batch.command_state==='active'||action==='cancel'&&batch.command_state==='cancelled')return {id}
    if(action==='start'){
      if(batch.command_state!=='ready'||batch.expires_at.getTime()<=Date.now())denied()
      if(!productionEnabled)await checkOmitted(db,scope,items)
      await checkAvailability(db,pool,runtime,scope,session.userId,items)
    }else if(action==='resume'){
      if(batch.command_state!=='paused')denied()
    }else if(action==='pause'){
      if(batch.command_state!=='active'||['completed','failed'].includes(batchState(batch,itemViews(batch,items))))denied()
    }else if(['completed','failed'].includes(batchState(batch,itemViews(batch,items))))denied()
    if(productionEnabled&&(action==='pause'||action==='resume'||action==='cancel')){
      const queue=new AgentJobQueue(pool)
      for(const item of items){
        if(!item.taskRunId||item.unknown)continue
        if(item.runKind==='agent'){
          const {rows:[job]}=await db.query<{id:string;state:string;control_requested:string|null}>(`SELECT id,state,control_requested
            FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2 FOR UPDATE`,[scope.projectId,item.taskRunId])
          if(!job)continue
          if(action==='resume'&&job.control_requested==='pause')return fail(409,'CONTROL_PENDING','请等待任务到达暂停点。')
          if(action==='resume'?job.state==='paused':['queued','running',...(action==='cancel'?['paused']:[])].includes(job.state))
            await queue.setControlInTransaction(db,scope.projectId,job.id,session.userId,action)
        }else if(action==='cancel'&&item.executionId&&['running','queued','waiting_approval'].includes(item.runState??'')){
          const revision=(await db.query('SELECT revision FROM workflow_executions WHERE project_id=$1 AND id=$2',[scope.projectId,item.executionId])).rows[0]?.revision
          await runtime.cancelInTransaction(db,scope.projectId,item.executionId,session.userId,session,revision,randomUUID())
        }
      }
    }
    const next=action==='pause'?'paused':action==='cancel'?'cancelled':'active'
    await db.query(`UPDATE production_batches SET command_state=$3,
      session_id=CASE WHEN $3='active' THEN $4 ELSE session_id END,
      expires_at=CASE WHEN $3='active' THEN $5::timestamptz ELSE expires_at END WHERE project_id=$1 AND id=$2`,
    [scope.projectId,id,next,session.id,session.expiresAt])
    await record(db,scope,id,session.userId,action)
    return {id}
  })
}

export class ProductionBatchCoordinator {
  private stopped=false
  private running:Promise<boolean>|null=null
  private readonly pool:Pool
  private readonly runtime:WorkflowExecutionApi
  private readonly productionEnabled:boolean
  private readonly dispatchAgent?:AgentBatchDispatch
  constructor(pool:Pool,runtime:WorkflowExecutionApi,options:{productionEnabled?:boolean;dispatchAgent?:AgentBatchDispatch}={}){
    if(runtime.fixtureEnabled()&&options.productionEnabled)throw Error('Fixture and production coordinators require distinct runtimes.')
    if(!runtime.fixtureEnabled()&&!options.productionEnabled)throw Error('Batch scheduling requires an explicit isolated Fixture or enabled production capability.')
    if(options.productionEnabled&&!options.dispatchAgent)throw Error('Enabled Production Batch requires the existing Agent dispatch adapter.')
    this.pool=pool
    this.runtime=runtime
    this.productionEnabled=options.productionEnabled===true
    this.dispatchAgent=options.dispatchAgent
  }
  get isStopped(){return this.stopped}
  stop(){this.stopped=true}
  async waitForIdle(){await this.running}
  runOnce(){
    if(this.stopped)return Promise.resolve(false)
    if(!this.running)this.running=this.scan().finally(()=>{this.running=null})
    return this.running
  }
  private async scan(){
    const {rows}=await this.pool.query<Batch & {token_hash:string;csrf_token:string;session_expires_at:Date;email:string;display_name:string;status:string;user_created_at:Date;last_login_at:Date|null}>(`SELECT b.*,true "current",s.token_hash,s.csrf_token,s.expires_at session_expires_at,
      u.email,u.display_name,u.status,u.created_at user_created_at,u.last_login_at ${source}
      JOIN identity_sessions s ON s.id=b.session_id AND s.user_id=b.actor_id AND s.revoked_at IS NULL
      JOIN identity_users u ON u.id=b.actor_id AND u.status='active'
      JOIN project_memberships m ON m.project_id=b.project_id AND m.user_id=b.actor_id AND m.status='active' AND m.role IN ('owner','editor')
      WHERE b.command_state='active' AND b.expires_at>now() AND s.expires_at>now() AND s.idle_expires_at>now()
      AND p.archived_at IS NULL AND p.archived_at IS NULL AND p.head_revision=b.plan_revision AND EXISTS (SELECT 1 FROM production_batch_items i
        WHERE i.project_id=b.project_id AND i.batch_id=b.id AND coalesce((i.configuration->>'production')::boolean,false)=$1 AND i.execution_id IS NULL AND i.task_run_id IS NULL AND i.rejection_code IS NULL)
      ORDER BY b.created_at,b.id`,[this.productionEnabled])
    let advanced=false
    for(const batch of rows){
      const items=itemViews(batch,await loadItems(this.pool,batch))
      for(const item of items.filter(item=>item.state==='ready')){
        if(this.stopped)return advanced
        const scope={...scopeOf(batch),taskId:item.taskId}
        if(item.configuration.dependsOn.length&&!await satisfiedDependencies(this.pool,scope,[...item.configuration.dependsOn]))continue
        try{
          if(item.configuration.workflowRef){
            const ref=item.configuration.workflowRef
            const created=await startProductionFixture(this.pool,this.runtime,scope,
              {id:batch.session_id!,userId:batch.actor_id,tokenHash:batch.token_hash},
              {id:digest(['batch',batch.id,item.taskId]),definitionId:ref.definitionId,definitionRevision:ref.revision,inputs:item.configuration.inputs,
                expiresAt:batch.expires_at.toISOString()},randomUUID(),{
              check:async db=>{
                await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[digest(['production-batch-capacity',scope.projectId])])
                const fresh=await getBatch(db,scope,batch.id,true)
                if(fresh.command_state!=='active'||!fresh.current||fresh.session_id!==batch.session_id||fresh.expires_at.getTime()<=Date.now())denied()
                const views=itemViews(fresh,await loadItems(db,fresh))
                if(views.find(row=>row.taskId===item.taskId)?.state!=='ready')denied()
                if(views.filter(row=>row.state==='running'||row.state==='dispatched').length>=fresh.concurrency)denied()
                if(!await satisfiedDependencies(db,scope,item.configuration.dependsOn))denied()
                if(await activeProjectRuns(db,scope.projectId)>=projectCapacity)denied()
              },
              associate:async(db,executionId)=>{
                const inserted=await db.query(`UPDATE production_batch_items i SET execution_id=$4,task_run_id=l.task_run_id
                  FROM production_task_executions l WHERE i.project_id=$1 AND i.batch_id=$2 AND i.task_id=$3 AND i.execution_id IS NULL
                    AND i.task_run_id IS NULL AND i.rejection_code IS NULL AND l.project_id=i.project_id AND l.execution_id=$4`,
                [scope.projectId,batch.id,item.taskId,executionId])
                if(inserted.rowCount!==1)denied()
              },
            },this.productionEnabled)
            advanced ||= created.status===202
          }else if(this.dispatchAgent){
            const session:AuthenticatedSession={id:batch.session_id!,userId:batch.actor_id,tokenHash:batch.token_hash,csrfToken:batch.csrf_token,
              expiresAt:new Date(batch.session_expires_at).toISOString(),user:{id:batch.actor_id,email:batch.email,displayName:batch.display_name,
                status:batch.status,createdAt:new Date(batch.user_created_at).toISOString(),lastLoginAt:batch.last_login_at?new Date(batch.last_login_at).toISOString():null}}
            await this.dispatchAgent({scope,batchId:batch.id,actorId:batch.actor_id,session,canvasId:item.configuration.canvasId,
              key:`production-batch:${batch.id}:${item.taskId}`,requestId:randomUUID()})
            advanced=true
          }else throw new WorkflowExecutionApiError(503,'CAPABILITY_UNAVAILABLE','Agent Production Batch 能力不可用。')
        }catch(error){
          const cause=error instanceof PersistenceError?error.cause:error
          if(!(cause instanceof WorkflowExecutionApiError)&&!(cause&&typeof cause==='object'&&'code'in cause))throw error
          const code=String((cause as {code?:unknown}).code??''),status=Number((cause as {status?:unknown}).status??500),retryable=(cause as {retryable?:unknown}).retryable===true
          if(status>=500&&retryable||['BATCH_CAPACITY','BATCH_NOT_RUNNABLE','PRODUCTION_DEPENDENCY_PENDING','PRODUCTION_TASK_ACTIVE','TASK_ACTIVE','DEPENDENCY_PENDING'].includes(code))continue
          // A failed validation never retries execution. Temporary authorization and dependency gates remain pending.
          if(['INVALID_ASSET_REFERENCE','INPUT_UNAVAILABLE','NOT_FOUND','INVALID_WORKFLOW_GRAPH','UNSUPPORTED_NODE_CAPABILITY','INVALID_CANVAS_INPUT','CAPABILITY_UNAVAILABLE','TASK_CAPABILITY','TASK_UNPUBLISHED','UPSTREAM_UNAVAILABLE','PLAN_VERSION_CONFLICT'].includes(code)){
            await this.pool.query(`UPDATE production_batch_items SET rejection_code=$4 WHERE project_id=$1 AND batch_id=$2
              AND task_id=$3 AND execution_id IS NULL AND task_run_id IS NULL AND rejection_code IS NULL`,[scope.projectId,batch.id,item.taskId,code])
          }else if(!['BATCH_ITEM_ALREADY_DISPATCHED','RATE_LIMITED'].includes(code))throw error
        }
      }
    }
    return advanced
  }
}
