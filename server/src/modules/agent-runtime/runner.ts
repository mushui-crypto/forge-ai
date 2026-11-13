import { createHash, randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { createPostgresRepositories, withTransaction } from '../../persistence/postgres.ts'
import { IdentityService } from '../identity/service.ts'
import { AuthorizationService } from '../authorization/service.ts'
import { ServerModeService } from '../server-mode/service.ts'
import { createStorageProviderFromEnvironment } from '../storage/provider.ts'
import { StorageService } from '../storage/service.ts'
import { AgentJobQueue, type AgentJob } from './job-queue.ts'
import { TokenBoxAdapter, ModelProviderError } from './tokenbox-adapter.ts'
import { ServerToolRegistry } from './tool-registry.ts'
import { buildNextStepRequest, validateNextStepDecision, type NextStepCandidate, type NextStepDecisionInput } from './next-step.ts'
import type { AgentRunDetail, AgentInvocation } from '../../../../src/infrastructure/repository/agent-runtime-repository.ts'
import { serverToolSchemaVersion, validateServerToolInput, type ServerPlanDetail, type ServerToolName } from './server-tool-contract.ts'
type RunStepPayload={id:string;title:string;status:string;inputRefs:string[];outputRefs:string[];error:string|null}
type RuntimeRunPayload=Record<string,unknown>&{status:string;startedAt?:string;steps:RunStepPayload[];logs:{id:string;runId:string;at:string;message:string;level:string}[]}
type RuntimeDetail=Omit<AgentRunDetail,'planDetail'>&{serverToolSchemaVersion?:number;planDetail:ServerPlanDetail}

/** Single-process PostgreSQL worker. Tool effects are committed one step at a time and never replayed after an uncertain model call. */
export class ServerAgentRunner {
  readonly queue:AgentJobQueue
  private readonly pool:Pool
  private readonly identity:IdentityService
  private readonly workerId:string
  private readonly provider:TokenBoxAdapter
  private readonly tools:ServerToolRegistry
  private stopped=false
  private readonly activeRuns=new Set<Promise<boolean>>()
  constructor(pool:Pool,identity:IdentityService,options:{workerId?:string;provider?:TokenBoxAdapter;tools?:ServerToolRegistry}={}){
    this.pool=pool;this.identity=identity;this.workerId=options.workerId??`forge-${process.pid}-${randomUUID()}`;this.provider=options.provider??new TokenBoxAdapter();this.queue=new AgentJobQueue(pool)
    const provider=createStorageProviderFromEnvironment(),storage=provider?new StorageService(provider):undefined
    this.tools=options.tools??new ServerToolRegistry(new AuthorizationService(),storage?new StorageService(provider!,pool):undefined)
  }
  runOnce(projectId?:string):Promise<boolean>{
    if(this.stopped)return Promise.resolve(false)
    const active=this.runClaimedOnce(projectId);this.activeRuns.add(active)
    return active.finally(()=>this.activeRuns.delete(active))
  }
  private async runClaimedOnce(projectId?:string):Promise<boolean>{
    await this.queue.recoverExpired(projectId)
    if(this.stopped)return false
    const job=await this.queue.claim(this.workerId,projectId);if(!job)return false
    const controller=new AbortController(),heartbeat=setInterval(()=>{void this.queue.heartbeat(job.id,this.workerId,job.fencing_token).then(async ok=>{if(!ok||await this.queue.controlRequested(job.id,this.workerId))controller.abort()}).catch(()=>controller.abort())},1000);heartbeat.unref()
    try{await this.execute(job,controller.signal);await this.queue.finishExecution(job,this.workerId,'completed');return true}
    catch(error){
      if(controller.signal.aborted){const control=await this.queue.controlRequested(job.id,this.workerId);if(control){const unresolvedModel=await this.pool.query("SELECT 1 FROM agent_invocations WHERE project_id=$1 AND task_run_id=$2 AND kind='model' AND status IN ('pending','outcome_unknown') LIMIT 1",[job.project_id,job.task_run_id]);if(unresolvedModel.rowCount)await this.queue.markOutcomeUnknown(job,this.workerId,'Control arrived while a model request was in flight.');else await this.queue.finishRequestedControl(job,this.workerId)}else await this.queue.markOutcomeUnknown(job,this.workerId,'Worker lost its lease or execution was cancelled.');return true}
      const code=error instanceof Error?error.name:'UnknownError'
      if(error&&typeof error==='object'&&'outcomeUnknown'in error)await this.queue.markOutcomeUnknown(job,this.workerId,code)
      else await this.queue.finishExecution(job,this.workerId,'failed',code)
      return true
    }finally{clearInterval(heartbeat)}
  }
  async drain(maxJobs=20,projectId?:string):Promise<number>{let count=0;while(!this.stopped&&count<maxJobs&&await this.runOnce(projectId))count++;return count}
  stop():void{this.stopped=true}
  get isStopped():boolean{return this.stopped}
  async waitForIdle():Promise<void>{while(this.activeRuns.size)await Promise.allSettled([...this.activeRuns])}
  private async execute(job:AgentJob,signal:AbortSignal):Promise<void>{
    const detail=await withTransaction(this.pool,async({client})=>{
      await this.assertCurrent(client,job);const repos=createPostgresRepositories(this.pool,{client}),row=await repos.agentRunDetails.get(job.project_id,job.task_run_id)
      if(!row)throw new Error('RUN_DETAIL_MISSING');const run=await repos.tasks.getRun(job.project_id,job.task_run_id);if(!run)throw new Error('RUN_NOT_FOUND');return {...row.payload as RuntimeDetail,run:run.payload as RuntimeRunPayload}
    })
    if(detail.schemaVersion!==1||!['mock','tokenbox'].includes(detail.runtimeMode))throw new Error('RUN_DETAIL_VERSION_UNSUPPORTED')
    const runToolVersion=detail.serverToolSchemaVersion??detail.planDetail.serverToolSchemaVersion??serverToolSchemaVersion
    if(runToolVersion!==serverToolSchemaVersion)throw new Error('SERVER_TOOL_SCHEMA_UNSUPPORTED')
    const steps=detail.planDetail.steps
    if(!steps.length||detail.run.steps.length!==steps.length)throw new Error('PLAN_RUN_STEP_MISMATCH')
    if(steps.some((step,index)=>!step||typeof step.id!=='string'||typeof step.title!=='string'||typeof step.expectedOutput!=='string'||typeof step.completionCriteria!=='string'||!Array.isArray(step.dependsOn)||step.dependsOn.some(dependency=>!Number.isInteger(dependency)||dependency<0||dependency>=index)||!validateServerToolInput(step.tool,step.input)))throw new Error('PLAN_DETAIL_INVALID')
    const savedRows=await this.pool.query<{payload:AgentInvocation}>('SELECT payload FROM agent_invocations WHERE project_id=$1 AND task_id=$2 AND task_run_id=$3 ORDER BY started_at,id',[job.project_id,job.task_id,job.task_run_id]),prior=savedRows.rows.map(row=>row.payload),completed=new Set<number>(),outputs:Array<{stepIndex:number;tool:ServerToolName;result:unknown}>=[],matchedTools=new Set<string>()
    for(let index=0;index<steps.length;index++)if(detail.run.steps[index]?.status==='succeeded'){
      const existing=prior.find(item=>{const savedInput=item.input&&typeof item.input==='object'&&!Array.isArray(item.input)?item.input as Record<string,unknown>:{};return item.kind==='tool'&&item.status==='succeeded'&&item.name===steps[index]!.tool&&(savedInput.stepIndex===index||(!('stepIndex'in savedInput)&&!matchedTools.has(item.id)))})
      if(!existing)throw new Error('SUCCEEDED_STEP_INVOCATION_MISSING')
      matchedTools.add(existing.id);completed.add(index);outputs.push({stepIndex:index,tool:steps[index]!.tool,result:existing.output})
    }
    while(completed.size<steps.length){
      if(signal.aborted)throw new Error('LEASE_LOST')
      if(await this.queue.controlRequested(job.id,this.workerId))throw Object.assign(new Error('CONTROL_REQUESTED'),{controlRequested:true})
      const current=await withTransaction(this.pool,async({client})=>{await this.assertCurrent(client,job);const run=await createPostgresRepositories(this.pool,{client}).tasks.getRun(job.project_id,job.task_run_id);if(!run)throw new Error('RUN_NOT_FOUND');return run.payload as RuntimeRunPayload})
      if(!['pending','running'].includes(current.status))throw new Error('RUN_NOT_ACTIVE')
      const ready:NextStepCandidate[]=steps.map((step,index)=>({step,index})).filter(({step,index})=>!completed.has(index)&&step.dependsOn.every(dependency=>completed.has(dependency)))
      if(!ready.length)throw new Error('PLAN_DEPENDENCY_UNSATISFIED')
      const selection=await this.selectStep(job,detail,ready,[...completed].sort((a,b)=>a-b),outputs,prior,signal),index=selection.index,step=steps[index]!,parameters=selection.input,inputHash=JSON.stringify({tool:step.tool,input:parameters}),startedAt=new Date().toISOString()
      const duplicate=prior.find(item=>item.kind==='tool'&&item.name===step.tool&&(item.input as {stepIndex?:number})?.stepIndex===index)
      if(duplicate)throw Object.assign(new Error(duplicate.status==='succeeded'?'TOOL_RUN_STATE_MISMATCH':'TOOL_OUTCOME_UNRESOLVED'),{outcomeUnknown:duplicate.status==='pending'||duplicate.status==='outcome_unknown'})
      const invocation:AgentInvocation={id:randomUUID(),projectId:job.project_id,taskId:job.task_id,taskRunId:job.task_run_id,kind:'tool',name:step.tool,status:'pending',startedAt,completedAt:null,provider:'forge-tool-registry',input:{serverToolSchemaVersion:runToolVersion,stepIndex:index,parameters}}
      await withTransaction(this.pool,async({client})=>{await this.assertCurrent(client,job);const repos=createPostgresRepositories(this.pool,{client});await repos.invocations.save(job.project_id,invocation);const run=await repos.tasks.getRun(job.project_id,job.task_run_id);if(!run)throw new Error('RUN_NOT_FOUND');const payload=run.payload as RuntimeRunPayload;payload.status='running';payload.startedAt??=startedAt;payload.steps[index]={...payload.steps[index]!,status:'running'};await repos.tasks.saveRun(job.project_id,payload)})
      try{
        let generatedImage:{bytes:Uint8Array;revisedPrompt:string|null}|undefined
        if(step.tool==='asset_specification.create'){
          if(detail.runtimeMode!=='tokenbox')throw new Error('REAL_MODEL_REQUIRED')
          if(!this.tools.canStoreGeneratedAsset)throw new Error('STORAGE_UNAVAILABLE')
          const prompt=`Create one production-ready visual asset. Usage: ${String(parameters.usage)}. Visual style: ${String(parameters.visualStyle)}. Constraints: ${JSON.stringify(parameters.constraints??[])}.`
          const generationParameters={size:'1024x1024',n:1,response_format:'b64_json'}
          const modelInvocation:AgentInvocation={id:randomUUID(),projectId:job.project_id,taskId:job.task_id,taskRunId:job.task_run_id,kind:'model',name:'image.generate',status:'pending',startedAt:new Date().toISOString(),completedAt:null,provider:'tokenbox',input:{serverToolSchemaVersion:runToolVersion,stepIndex:index,tool:step.tool,parameters,prompt,generationParameters}}
          await withTransaction(this.pool,async({client})=>{await this.assertCurrent(client,job);await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,modelInvocation)})
          let image:Awaited<ReturnType<TokenBoxAdapter['image']>>
          try{image=await this.provider.image({projectId:job.project_id,taskId:job.task_id,prompt,size:generationParameters.size,signal})}
          catch(error){
            const unknown=error instanceof ModelProviderError&&['timeout','unavailable','rate_limited'].includes(error.kind)
            await withTransaction(this.pool,async({client})=>{await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,{...modelInvocation,status:unknown?'outcome_unknown':'failed',completedAt:new Date().toISOString(),error:error instanceof ModelProviderError?error.kind:'invalid_response'})})
            if(unknown)throw Object.assign(new Error('MODEL_OUTCOME_UNKNOWN'),{outcomeUnknown:true})
            throw error
          }
          generatedImage={bytes:image.bytes,revisedPrompt:image.revisedPrompt}
          const imageRecord={...modelInvocation,status:'succeeded' as const,completedAt:new Date().toISOString(),requestId:image.requestId,model:image.modelId,usage:image.usage,output:{byteLength:image.bytes.byteLength,sha256:createHash('sha256').update(image.bytes).digest('hex')}}
          try{await withTransaction(this.pool,async({client})=>{await this.assertCurrent(client,job);await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,imageRecord)})}
          catch{
            try{await withTransaction(this.pool,async({client})=>{const existing=await client.query<{payload:AgentInvocation}>('SELECT payload FROM agent_invocations WHERE project_id=$1 AND id=$2 FOR UPDATE',[job.project_id,modelInvocation.id]);if(existing.rows[0]?.payload.status==='pending')await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,{...imageRecord,status:'outcome_unknown',error:'Provider response could not be committed safely.'})})}catch{/* keep the durable pending Invocation; the run will also become outcome_unknown */}
            throw Object.assign(new Error('MODEL_RESPONSE_NOT_COMMITTED'),{outcomeUnknown:true})
          }
        }
        const output=await withTransaction(this.pool,async({client})=>{
          await this.assertCurrent(client,job)
          const repos=createPostgresRepositories(this.pool,{client}),service=new ServerModeService(repos),result=await this.tools.execute({tool:step.tool,parameters,scope:{projectId:job.project_id,taskId:job.task_id,taskRunId:job.task_run_id,actorId:job.actor_id,idempotencyKey:`${job.task_run_id}:${index}:${inputHash}`},client,service,...(generatedImage?{generatedImage}:{})}),at=new Date().toISOString()
          await repos.invocations.save(job.project_id,{...invocation,status:'succeeded',completedAt:at,output:result})
          const run=await repos.tasks.getRun(job.project_id,job.task_run_id);if(!run)throw new Error('RUN_NOT_FOUND')
          const payload=run.payload as RuntimeRunPayload,outputId=result&&typeof result==='object'&&'id'in result?String((result as {id:unknown}).id):null
          payload.status='running';payload.steps[index]={...payload.steps[index]!,status:'succeeded',outputRefs:outputId?[outputId]:[],error:null};payload.logs=[...payload.logs,{id:randomUUID(),runId:job.task_run_id,at,message:`Step ${index+1} completed.`,level:'info'}]
          await repos.tasks.saveRun(job.project_id,payload)
          return result
        })
        if(generatedImage&&output&&typeof output==='object'&&'materialId'in output){try{await this.tools.markGeneratedCommitted(job.project_id,String((output as {materialId:unknown}).materialId))}catch{console.warn(JSON.stringify({event:'agent.generated-orphan-marker.retained',projectId:job.project_id,taskRunId:job.task_run_id}))}}
        completed.add(index);outputs.push({stepIndex:index,tool:step.tool,result:output});prior.push({...invocation,status:'succeeded',completedAt:new Date().toISOString(),output})
      }catch(error){
        if(error&&typeof error==='object'&&'outcomeUnknown'in error)throw error
        const at=new Date().toISOString();await withTransaction(this.pool,async({client})=>{const repos=createPostgresRepositories(this.pool,{client});await repos.invocations.save(job.project_id,{...invocation,status:'failed',completedAt:at,error:error instanceof Error?error.name:'UnknownError'});const run=await repos.tasks.getRun(job.project_id,job.task_run_id);if(run){const payload=run.payload as RuntimeRunPayload;payload.steps[index]={...payload.steps[index]!,status:'failed',error:error instanceof Error?error.name:'UnknownError'};await repos.tasks.saveRun(job.project_id,payload)}});throw error
      }
    }
  }
  private async selectStep(job:AgentJob,detail:RuntimeDetail,ready:NextStepCandidate[],completedSteps:number[],results:{stepIndex:number;tool:ServerToolName;result:unknown}[],prior:AgentInvocation[],signal:AbortSignal):Promise<{index:number;input:Record<string,unknown>}>{
    if(completedSteps.length===0||detail.runtimeMode==='mock')return{index:ready[0]!.index,input:ready[0]!.step.input}
    const decisionKey=`${job.task_run_id}:next:${completedSteps.join(',')}`,decisionInput:NextStepDecisionInput={decisionKey,completedSteps,results,candidates:ready.map(({step,index})=>({index,title:step.title,tool:step.tool,input:step.input,expectedOutput:step.expectedOutput,completionCriteria:step.completionCriteria}))}
    const existing=prior.find(item=>item.kind==='model'&&item.name==='agent.next_step'&&(item.input as {decisionKey?:string})?.decisionKey===decisionKey)
    if(existing){if(existing.status!=='succeeded')throw Object.assign(new Error('NEXT_STEP_OUTCOME_UNRESOLVED'),{outcomeUnknown:existing.status==='pending'||existing.status==='outcome_unknown'});const chosen=validateNextStepDecision(existing.output,ready);return{index:chosen.index,input:chosen.input}}
    const versionedInput={serverToolSchemaVersion:detail.serverToolSchemaVersion??detail.planDetail.serverToolSchemaVersion??serverToolSchemaVersion,...decisionInput},invocation:AgentInvocation={id:randomUUID(),projectId:job.project_id,taskId:job.task_id,taskRunId:job.task_run_id,kind:'model',name:'agent.next_step',status:'pending',startedAt:new Date().toISOString(),completedAt:null,provider:'tokenbox',input:versionedInput}
    await withTransaction(this.pool,async({client})=>{await this.assertCurrent(client,job);await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,invocation)})
    let response:Awaited<ReturnType<TokenBoxAdapter['structuredStreaming']>>|null=null
    try{
      const request=buildNextStepRequest(decisionInput),providerResponse=await this.provider.structuredStreaming({projectId:job.project_id,taskId:job.task_id,prompt:request.prompt,context:request.context,schema:request.schema,signal});response=providerResponse;const chosen=validateNextStepDecision(providerResponse.result,ready),output={nextStepIndex:chosen.index,input:chosen.input,reason:(providerResponse.result as {reason:string}).reason}
      try{await withTransaction(this.pool,async({client})=>{await this.assertCurrent(client,job);await createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,{...invocation,status:'succeeded',completedAt:new Date().toISOString(),requestId:providerResponse.requestId,model:providerResponse.usage.modelId,usage:providerResponse.usage,output})})}
      catch{throw Object.assign(new Error('NEXT_STEP_RESPONSE_NOT_COMMITTED'),{outcomeUnknown:true})}
      prior.push({...invocation,status:'succeeded',completedAt:new Date().toISOString(),...(providerResponse.requestId?{requestId:providerResponse.requestId}:{}),model:providerResponse.usage.modelId,usage:providerResponse.usage,output})
      return{index:chosen.index,input:chosen.input}
    }catch(error){
      if(error&&typeof error==='object'&&'outcomeUnknown'in error)throw error
      const unknown=error instanceof ModelProviderError&&['timeout','unavailable'].includes(error.kind)
      const validationError=error instanceof ModelProviderError?undefined:error instanceof Error?error.message:'NEXT_STEP_INVALID'
      try{await withTransaction(this.pool,async({client})=>createPostgresRepositories(this.pool,{client}).invocations.save(job.project_id,{...invocation,status:unknown?'outcome_unknown':'failed',completedAt:new Date().toISOString(),error:error instanceof ModelProviderError?error.kind:validationError,...(response?{requestId:response.requestId,model:response.usage.modelId,usage:response.usage,...(validationError?{validationError}:{})}:{})}))}catch{if(unknown)throw Object.assign(new Error('NEXT_STEP_OUTCOME_UNRESOLVED'),{outcomeUnknown:true})}
      if(unknown)throw Object.assign(new Error('NEXT_STEP_OUTCOME_UNKNOWN'),{outcomeUnknown:true})
      throw error
    }
  }
  private async assertCurrent(client:import('pg').PoolClient,job:AgentJob):Promise<void>{
    const session=await client.query('SELECT 1 FROM identity_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND idle_expires_at>now() AND expires_at>now() FOR SHARE',[job.session_id,job.actor_id]);if(!session.rowCount)throw new Error('SESSION_REVOKED')
    const auth=new AuthorizationService();await auth.authorizeProject(client,job.actor_id,job.project_id,'agent.execute',true)
    const lease=await client.query("SELECT 1 FROM server_agent_jobs WHERE id=$1 AND state='running' AND lease_owner=$2 AND fencing_token=$3 AND lease_expires_at>now() FOR KEY SHARE",[job.id,job.lease_owner,job.fencing_token]);if(!lease.rowCount)throw new Error('LEASE_LOST')
  }
}
