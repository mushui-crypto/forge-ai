import {createHash,randomUUID} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import type {ProductionTask,WorkflowRef} from '../../../../src/production/domain.ts'
import type {AuthenticatedSession} from '../identity/service.ts'
import {WorkflowExecutionApiError,type WorkflowExecutionApi} from '../workflow-runtime/api.ts'
import {type DbExecutor,type PostgresRepositorySet,PersistenceError} from '../../persistence/postgres.ts'
import {productionOutstandingTasks,satisfiedDependencies,unresolved,type ProductionTaskScope} from './executions.ts'
import {checkFixtureConfiguration,fixtureBindings,readProductionFixtureConfiguration,startProductionFixture,type Binding} from './fixture-execution.ts'

type Scope=Omit<ProductionTaskScope,'taskId'>
type Configuration={title:string;kind:ProductionTask['kind'];dependsOn:string[];workflowRef:WorkflowRef|null;inputs:Binding[]}
type Batch={id:string;project_id:string;plan_id:string;plan_revision:number;actor_id:string;session_id:string|null;
  command_state:'ready'|'active'|'paused'|'cancelled';concurrency:number;expires_at:Date;created_at:Date;current:boolean;authorized?:boolean}
type Item={taskId:string;configuration:Configuration;executionId:string|null;rejection:string|null;
  runState:string|null;executionState:string|null;unknown:boolean;manualDone:boolean}
type ItemState='waiting'|'ready'|'dispatched'|'running'|'succeeded'|'failed'|'cancelled'|'blocked'|'unknown'
type ItemView=Item&{state:ItemState}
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

async function currentTasks(db:DbExecutor,scope:Scope){
  const {rows:[plan]}=await db.query<{head_revision:number;snapshot:{tasks:ProductionTask[]}}>(`
    SELECT p.head_revision,v.snapshot FROM production_plans p JOIN production_plan_revisions v
    ON v.project_id=p.project_id AND v.plan_id=p.id AND v.revision=$3
    WHERE p.project_id=$1 AND p.id=$2 FOR NO KEY UPDATE OF p`,scopeKey(scope))
  if(!plan) return fail(404,'NOT_FOUND','制作计划版本不存在。')
  if(plan.head_revision!==scope.planRevision)fail(409,'PLAN_VERSION_CONFLICT','请选择当前正式计划版本。')
  return plan.snapshot.tasks
}

async function inputsAndDefinition(db:PoolClient,pool:Pool,runtime:WorkflowExecutionApi,scope:Scope,actorId:string,config:Configuration){
  if(!config.workflowRef)return
  const metadata=await readProductionFixtureConfiguration(pool,runtime,scope.projectId,config.workflowRef)
  await checkFixtureConfiguration(pool,runtime,scope.projectId,actorId,config.workflowRef,config.inputs,metadata.ports)
}

async function checkOmitted(db:DbExecutor,scope:Scope,selected:{taskId:string;configuration:Configuration}[]){
  const ids=new Set(selected.map(item=>item.taskId))
  const omitted=[...new Set(selected.flatMap(item=>item.configuration.dependsOn.filter(id=>!ids.has(id))))]
  for(const id of omitted){
    if(!await satisfiedDependencies(db,scope,[id]))fail(422,'BATCH_DEPENDENCY_MISSING',`请补选未完成的前置任务 ${id}。`)
  }
}

export async function prepareBatch(db:PoolClient,repos:PostgresRepositorySet,pool:Pool,runtime:WorkflowExecutionApi,
  scope:Scope,actorId:string,key:string,body:Record<string,unknown>){
  return journal(db,repos,scope,actorId,'prepare',key,body,async()=>{
    if(Object.keys(body).some(field=>!['taskIds','concurrency','inputs'].includes(field))||
      !Number.isInteger(body.concurrency)||Number(body.concurrency)<1||Number(body.concurrency)>projectCapacity||
      body.taskIds!==null&&(!Array.isArray(body.taskIds)||body.taskIds.some(id=>typeof id!=='string')||
        new Set(body.taskIds).size!==body.taskIds.length))
      return fail(422,'INVALID_BATCH','批次选择或并发上限无效。')
    const inputs=body.inputs??{}
    if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))return fail(422,'INVALID_BATCH','批次素材绑定无效。')
    const tasks=await currentTasks(db,scope)
    const ids=new Set(body.taskIds===null?tasks.map(task=>task.id):body.taskIds as string[])
    const selected=tasks.filter(task=>ids.has(task.id)).map(task=>({taskId:task.id,configuration:{
      title:task.title,kind:task.kind,dependsOn:task.dependsOn,workflowRef:task.workflowRef,
      inputs:fixtureBindings(Object.hasOwn(inputs,task.id)?(inputs as Record<string,unknown>)[task.id]:[]),
    }}))
    if(!selected.length||selected.length!==ids.size||Object.keys(inputs).some(id=>!ids.has(id))||
      selected.some(item=>item.configuration.kind==='manual'&&item.configuration.inputs.length))
      return fail(422,'INVALID_BATCH','请选择此计划版本中的任务。')
    await checkOmitted(db,scope,selected)
    await checkAvailability(db,pool,runtime,scope,actorId,selected)
    const id=randomUUID(),expiresAt=new Date(Date.now()+5*60_000).toISOString()
    await db.query(`INSERT INTO production_batches(id,project_id,plan_id,plan_revision,actor_id,command_state,concurrency,expires_at)
      VALUES($1,$2,$3,$4,$5,'ready',$6,$7)`,[id,...scopeKey(scope),actorId,body.concurrency,expiresAt])
    for(const [ordinal,item] of selected.entries())await db.query(`INSERT INTO production_batch_items
      (project_id,batch_id,task_id,ordinal,configuration) VALUES($1,$2,$3,$4,$5)`,
    [scope.projectId,id,item.taskId,ordinal,item.configuration])
    await record(db,scope,id,actorId,'prepare')
    const availableSlots=Math.max(0,projectCapacity-await activeProjectRuns(db,scope.projectId))
    return {id,expiresAt,availableSlots,estimatedRuns:selected.filter(item=>item.configuration.kind==='workflow').length,cost:0,
      tasks:selected.map(({taskId,configuration})=>({taskId,title:configuration.title,dependsOn:configuration.dependsOn,workflowRef:configuration.workflowRef}))}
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

async function activeProjectRuns(db:DbExecutor,projectId:string){
  const {rows:[count]}=await db.query<{n:number}>(`SELECT count(*)::int n FROM server_workflow_jobs
    WHERE project_id=$1 AND state IN ('queued','running','waiting_approval')`,[projectId])
  return count!.n
}

const source=`FROM production_batches b JOIN production_plans p ON p.project_id=b.project_id AND p.id=b.plan_id`
async function getBatch(db:DbExecutor,scope:Scope,id:string,lock=false){
  const {rows:[batch]}=await db.query<Batch>(`SELECT b.*,p.head_revision=b.plan_revision "current" ${source}
    WHERE b.project_id=$1 AND b.plan_id=$2 AND b.plan_revision=$3 AND b.id=$4${lock?' FOR UPDATE OF b':''}`,[...scopeKey(scope),id])
  return batch??fail(404,'NOT_FOUND','批次不存在。')
}

async function loadItems(db:DbExecutor,batch:Batch){
  return (await db.query<Item>(`SELECT i.task_id "taskId",i.configuration,i.execution_id "executionId",i.rejection_code rejection,
    j.state "runState",e.status "executionState",coalesce(j.recovery_state='outcome_unknown' OR (j.state<>'running' AND ${unresolved}),false) unknown,
    c.task_id IS NOT NULL "manualDone"
    FROM production_batch_items i
    LEFT JOIN production_task_executions l ON l.project_id=i.project_id AND l.execution_id=i.execution_id
    LEFT JOIN workflow_executions e ON e.project_id=i.project_id AND e.id=i.execution_id
    LEFT JOIN server_workflow_jobs j ON j.project_id=i.project_id AND j.execution_id=i.execution_id
    LEFT JOIN production_manual_task_completions c ON c.project_id=i.project_id AND c.plan_id=$3 AND c.plan_revision=$4 AND c.task_id=i.task_id
    WHERE i.project_id=$1 AND i.batch_id=$2 ORDER BY i.ordinal`,
  [batch.project_id,batch.id,batch.plan_id,batch.plan_revision])).rows
}

function itemViews(batch:Batch,items:Item[]){
  const states=new Map<string,ItemState>()
  function state(item:Item):ItemState{
    const prior=states.get(item.taskId)
    if(prior)return prior
    const value:ItemState=item.unknown?'unknown':item.rejection?'failed':item.manualDone||item.runState==='completed'&&item.executionState==='succeeded'?'succeeded':
      item.runState==='cancelled'?'cancelled':item.runState==='failed'||item.runState==='completed'?'failed':item.runState==='queued'?'dispatched':
      item.executionId?'running':batch.command_state==='cancelled'?'cancelled':dependencyState(item)
    states.set(item.taskId,value);return value
  }
  function dependencyState(item:Item):ItemState{
    const parents=item.configuration.dependsOn.flatMap(id=>{const related=items.find(row=>row.taskId===id);return related?[state(related)]:[]})
    if(parents.some(parent=>['failed','unknown','cancelled','blocked'].includes(parent)))return 'blocked'
    if(item.configuration.kind==='manual'||parents.some(parent=>parent!=='succeeded'))return 'waiting'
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

export async function listBatches(db:DbExecutor,scope:Scope,actorId:string,enabled:boolean){
  const {rows}=await db.query<Batch>(`SELECT b.*,p.head_revision=b.plan_revision "current",
    EXISTS (SELECT 1 FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id AND u.status='active'
      JOIN project_memberships m ON m.project_id=b.project_id AND m.user_id=s.user_id
        AND m.status='active' AND m.role IN ('owner','editor')
      WHERE s.id=b.session_id AND s.user_id=b.actor_id AND s.revoked_at IS NULL
        AND s.expires_at>now() AND s.idle_expires_at>now() AND b.expires_at>now()) authorized ${source}
    WHERE b.project_id=$1 AND b.plan_id=$2 AND b.plan_revision=$3 ORDER BY b.created_at DESC,b.id LIMIT 40`,scopeKey(scope))
  const batches=await Promise.all(rows.map(async batch=>{
    const items=itemViews(batch,await loadItems(db,batch))
    const {rows:commands}=await db.query(`SELECT action,actor_id "actorId",created_at "createdAt" FROM production_batch_commands
      WHERE project_id=$1 AND batch_id=$2 ORDER BY id DESC LIMIT 30`,[scope.projectId,batch.id])
    return {id:batch.id,createdAt:batch.created_at,actorId:batch.actor_id,concurrency:batch.concurrency,expiresAt:batch.expires_at,
      commandState:batch.command_state,state:batchState(batch,items),current:batch.current,authorized:batch.authorized,canControl:enabled&&actorId===batch.actor_id,commands,
      items:items.map(({taskId,configuration,executionId,rejection,runState,state})=>({taskId,title:configuration.title,
        workflowRef:configuration.workflowRef,executionId,rejection,runState,state}))}
  }))
  return {enabled,projectCapacity,batches}
}

export async function controlBatch(db:PoolClient,repos:PostgresRepositorySet,pool:Pool,runtime:WorkflowExecutionApi,
  scope:Scope,session:AuthenticatedSession,id:string,key:string,body:Record<string,unknown>){
  const action=body.action
  if(Object.keys(body).length!==1||typeof action!=='string'||!['start','pause','resume','cancel'].includes(action))
    return fail(422,'INVALID_BATCH','批次控制命令无效。')
  return journal(db,repos,scope,session.userId,action,key,id,async()=>{
    if(action==='start'||action==='resume') await currentTasks(db,scope)
    const batch=await getBatch(db,scope,id,true)
    if(batch.actor_id!==session.userId)fail(404,'NOT_FOUND','批次不存在。')
    if(action==='start'&&batch.command_state==='active'||action==='cancel'&&batch.command_state==='cancelled')return {id}
    const items=await loadItems(db,batch)
    if(action==='start'){
      if(batch.command_state!=='ready'||batch.expires_at.getTime()<=Date.now())denied()
      await checkOmitted(db,scope,items)
      await checkAvailability(db,pool,runtime,scope,session.userId,items)
    }else if(action==='resume'){
      if(batch.command_state!=='paused')denied()
    }else if(action==='pause'){
      if(batch.command_state!=='active'||['completed','failed'].includes(batchState(batch,itemViews(batch,items))))denied()
    }else if(['completed','failed'].includes(batchState(batch,itemViews(batch,items))))denied()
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
  constructor(pool:Pool,runtime:WorkflowExecutionApi){
    if(!runtime.fixtureEnabled())throw Error('Batch scheduling requires an explicit isolated Fixture.')
    this.pool=pool
    this.runtime=runtime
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
    const {rows}=await this.pool.query<Batch & {token_hash:string}>(`SELECT b.*,true "current",s.token_hash ${source}
      JOIN identity_sessions s ON s.id=b.session_id AND s.user_id=b.actor_id AND s.revoked_at IS NULL
      JOIN identity_users u ON u.id=b.actor_id AND u.status='active'
      JOIN project_memberships m ON m.project_id=b.project_id AND m.user_id=b.actor_id AND m.status='active' AND m.role IN ('owner','editor')
      WHERE b.command_state='active' AND b.expires_at>now() AND s.expires_at>now() AND s.idle_expires_at>now()
      AND p.head_revision=b.plan_revision AND EXISTS (SELECT 1 FROM production_batch_items i
        WHERE i.project_id=b.project_id AND i.batch_id=b.id AND i.execution_id IS NULL AND i.rejection_code IS NULL AND i.configuration->>'kind'='workflow')
      ORDER BY b.created_at,b.id`)
    let advanced=false
    for(const batch of rows){
      const items=itemViews(batch,await loadItems(this.pool,batch))
      for(const item of items.filter(item=>item.state==='ready'&&item.configuration.workflowRef)){
        if(this.stopped)return advanced
        const scope={...scopeOf(batch),taskId:item.taskId}
        const ref=item.configuration.workflowRef!
        try{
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
                if(await activeProjectRuns(db,scope.projectId)>=projectCapacity)denied()
              },
              associate:async(db,executionId)=>{
                const inserted=await db.query(`UPDATE production_batch_items SET execution_id=$4
                  WHERE project_id=$1 AND batch_id=$2 AND task_id=$3 AND execution_id IS NULL AND rejection_code IS NULL`,
                [scope.projectId,batch.id,item.taskId,executionId])
                if(inserted.rowCount!==1)denied()
              },
            })
          advanced ||= created.status===202
        }catch(error){
          const cause=error instanceof PersistenceError?error.cause:error
          if(!(cause instanceof WorkflowExecutionApiError)||cause.status>=500&&cause.retryable)throw error
          // A failed validation never retries execution. Temporary authorization and dependency gates remain pending.
          if(['INVALID_ASSET_REFERENCE','INPUT_UNAVAILABLE','NOT_FOUND','INVALID_WORKFLOW_GRAPH','UNSUPPORTED_NODE_CAPABILITY','INVALID_CANVAS_INPUT','CAPABILITY_UNAVAILABLE'].includes(cause.code)){
            await this.pool.query(`UPDATE production_batch_items SET rejection_code=$4 WHERE project_id=$1 AND batch_id=$2
              AND task_id=$3 AND execution_id IS NULL AND rejection_code IS NULL`,[scope.projectId,batch.id,item.taskId,cause.code])
          }
        }
      }
    }
    return advanced
  }
}
