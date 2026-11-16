import { getProposal, insertProposal, type ProposalSnapshot } from '../production-plans/proposals.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { createPostgresRepositories, PersistenceError, withTransaction } from '../../persistence/postgres.ts'
import { AuthorizationService } from '../authorization/service.ts'
import type { AuthenticatedSession, IdentityService } from '../identity/service.ts'
import type { ProductionTask } from '../../../../src/production/domain.ts'
import type { ProductionPlans } from '../production-plans/service.ts'
import { ServerModeService } from '../server-mode/service.ts'
import { withoutCredentials } from '../workflow-projection/response.ts'
import type { productionWorkflowContext } from './production-context.ts'
import { productionProposalSchema, proposalError, validateProposal, type ProposalRequest } from './proposal-contract.ts'
import { ModelProviderError, type TokenBoxAdapter } from './tokenbox-adapter.ts'
import { ServerToolRegistry, type ServerToolScope } from './tool-registry.ts'
import type { ServerToolName } from './server-tool-contract.ts'

type Preview=ReturnType<typeof validateProposal>&{briefRevision:number;requestId:string}
type WorkflowContext=Awaited<ReturnType<typeof productionWorkflowContext>>
const serviceName='ProductionProposalPreview'
const operationName='model-dispatch'
const successOperation='proposal-committed'
const cacheTtlMs=5*60_000
const maxCache=128
const maxContextBytes=96*1024

export class ProductionProposalPreview {
  private readonly authorization=new AuthorizationService()
  private readonly registry=new ServerToolRegistry(this.authorization)
  private readonly previews=new Map<string,{expires:number;value:Preview}>()

  constructor(privatePool:Pool,identityService:IdentityService,adapter:TokenBoxAdapter){
    this.pool=privatePool
    this.identity=identityService
    this.adapter=adapter
  }

  private readonly pool:Pool
  private readonly identity:IdentityService
  private readonly adapter:TokenBoxAdapter

  private async authorized<T>(projectId:string,session:AuthenticatedSession,read:(client:PoolClient)=>Promise<T>):Promise<T>{
    try{return await withTransaction(this.pool,async({client})=>{
      await this.identity.lockActiveSession(client,session)
      const role=await this.authorization.authorizeProject(client,session.userId,projectId,'agent.execute',true)
      if(role!=='owner'&&role!=='editor')throw proposalError(404,'NOT_FOUND','Production context is unavailable.')
      return read(client)
    })}catch(error){
      if(error instanceof PersistenceError)throw error.cause??error
      throw error
    }
  }

  async generate(projectId:string,session:AuthenticatedSession,input:ProposalRequest,disconnect:AbortSignal,persist=false){
    const timeout=AbortSignal.timeout(20_000),signal=AbortSignal.any([timeout,disconnect])
    const actorId=session.userId, scopedKey=JSON.stringify([projectId,actorId,input.requestId])
    const key=createHash('sha256').update(scopedKey).digest('hex')
    const fingerprint=createHash('sha256').update(JSON.stringify([
      input.planId,input.baseRevision,input.operation,input.userInstruction,[...input.targetTaskIds].sort(),
    ])).digest('hex')
    const invocationId=randomUUID()
    const proposalScope={projectId,planId:input.planId}
    const scope:ServerToolScope={projectId,actorId,taskId:invocationId,taskRunId:invocationId,idempotencyKey:key}
    const runTool=(client:PoolClient,tool:ServerToolName,parameters:unknown)=>this.registry.execute({
      tool,parameters,scope,client,service:new ServerModeService(createPostgresRepositories(this.pool,{client})),
    })
    const started=await this.authorized(projectId,session,async client=>{
      const repos=createPostgresRepositories(this.pool,{client})
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key])
      const prior=await repos.journal.findReceipt(projectId,serviceName,operationName,key)
      if(prior){
        if(prior.payload_hash!==fingerprint)throw proposalError(409,'IDEMPOTENCY_CONFLICT','Request ID already belongs to different input.')
        const committed=await repos.journal.findReceipt(projectId,serviceName,successOperation,key)
        if(committed?.result_snapshot.proposalId){
          return {cached:await getProposal(client,proposalScope,String(committed.result_snapshot.proposalId))} as const
        }
        const cached=persist?undefined:this.previews.get(key)
        if(cached && cached.expires>Date.now())return {cached:cached.value} as const
        throw proposalError(409,'PROPOSAL_REQUEST_RESERVED','This request has already started. It will not be dispatched again; use a new request ID for a new preview.')
      }
      const plan=await runTool(client,'production_plan.get',{planId:input.planId,revision:input.baseRevision}) as Awaited<ReturnType<ProductionPlans['revisionContext']>>
      const ids=new Set(plan.tasks.map(task=>task.id))
      if(input.targetTaskIds.some(task=>!ids.has(task)))throw proposalError(422,'PROPOSAL_TARGET','A selected task is absent from the base revision.')
      const brief=await runTool(client,'production_brief.get',{planId:input.planId,revision:plan.briefRevision})
      const workflows=await runTool(client,'production_workflow.list',{mode:'catalog',archived:false,after:null})
      const context=JSON.stringify(withoutCredentials({brief,plan,workflows,requestedTaskIds:input.targetTaskIds,userInstruction:input.userInstruction}))
      if(Buffer.byteLength(context,'utf8')>maxContextBytes)throw proposalError(422,'PROPOSAL_CONTEXT_LIMIT','Production context exceeds the preview size limit.')
      if(signal.aborted)throw proposalError(409,'PROPOSAL_CANCELLED','Preview was cancelled before generation.')
      await repos.journal.recordReceipt(projectId,{id:invocationId,service:serviceName,operationName,
        idempotencyKey:key,payloadHash:fingerprint,resultSnapshot:{reserved:true},actorId,committedAt:new Date().toISOString()})
      return {plan,context} as const
    }).catch(error=>{
      if(error instanceof Error&&'code'in error&&['NOT_FOUND','PLAN_UNSUBMITTED','BRIEF_UNCONFIRMED'].includes(String(error.code))&& !('status'in error))
        throw proposalError(error.code==='NOT_FOUND'?404:409,String(error.code),error.message)
      throw error
    })
    if('cached'in started)return started.cached

    let raw:unknown
    try{
      const reply=await this.adapter.structured({projectId,taskId:invocationId,invocationId,source:'agent.production-proposal',signal,
        schema:productionProposalSchema,context:started.context,maxOutputTokens:4096,
        prompt:input.operation==='create'
          ? 'Suggest tasks to add to the base plan. Use only add and use unique proposal:NAME IDs. Existing tasks stay unchanged. No execution or tools.'
          : 'Suggest updates or removals only to the explicitly listed requestedTaskIds. Preserve IDs. Other tasks stay unchanged. No execution or tools.',
        beforeDispatch:()=>this.authorized(projectId,session,async()=>{signal.throwIfAborted()})})
      raw=reply.result
    }catch(error){
      if(disconnect.aborted)throw proposalError(409,'PROPOSAL_CANCELLED','Preview was cancelled.')
      if(timeout.aborted||error instanceof ModelProviderError&&error.kind==='timeout')throw proposalError(504,'PROPOSAL_TIMEOUT','Preview generation timed out.')
      if(error instanceof ModelProviderError){
        if(error.kind==='invalid_response')throw proposalError(422,'PROPOSAL_INVALID','Model response was not valid JSON.')
        throw proposalError(503,'PROPOSAL_GENERATION_FAILED','Preview generation did not complete.')
      }
      throw error
    }

    return this.authorized(projectId,session,async client=>{
      if(signal.aborted)throw proposalError(disconnect.aborted?409:504,disconnect.aborted?'PROPOSAL_CANCELLED':'PROPOSAL_TIMEOUT','Preview is no longer active.')
      const preview=validateProposal(raw,input,started.plan.tasks)
      const known=new Set<string>()
      for(const change of preview.changes){
        const ref=change.after?.workflowRef
        if(!ref||sameWorkflow(ref,change.before?.workflowRef))continue
        const refKey=JSON.stringify(ref)
        if(known.has(refKey))continue
        try{
          if(persist)await client.query('SELECT id FROM workflow_definitions WHERE project_id=$1 AND id=$2 FOR SHARE',[projectId,ref.definitionId])
          const workflow=await runTool(client,'production_workflow.list',{mode:'revision',...ref}) as WorkflowContext
          if(!('item'in workflow)||!workflow.item||workflow.item.availability!=='active')
            throw proposalError(422,'PROPOSAL_WORKFLOW','A new Workflow reference is unavailable.')
        }catch(error){
          if(error instanceof Error&&'code'in error&&error.code==='NOT_FOUND')
            throw proposalError(422,'PROPOSAL_WORKFLOW','A new Workflow reference is unavailable.')
          throw error
        }
        known.add(refKey)
      }
      const value={...preview,briefRevision:started.plan.briefRevision,requestId:input.requestId}
      if(!persist)return value
      signal.throwIfAborted()
      const id=randomUUID()
      const snapshot=withoutCredentials({...value,source:'agent',schemaVersion:1,createdBy:actorId,
        contextFingerprint:createHash('sha256').update(started.context).digest('hex')}) as ProposalSnapshot
      const record=await insertProposal(client,proposalScope,id,snapshot)
      const repos=createPostgresRepositories(this.pool,{client})
      const receipt=await repos.journal.recordReceipt(projectId,{id:randomUUID(),service:serviceName,operationName:successOperation,
        idempotencyKey:key,payloadHash:fingerprint,resultSnapshot:{proposalId:id},actorId,committedAt:new Date().toISOString()})
      if(receipt.replayed)throw proposalError(409,'PROPOSAL_REQUEST_RESERVED','Proposal request has already been committed.')
      return record
    }).then(value=>{
      if(persist)return value
      while(this.previews.size>=maxCache)this.previews.delete(this.previews.keys().next().value!)
      this.previews.set(key,{expires:Date.now()+cacheTtlMs,value})
      return value
    })
  }
}

function sameWorkflow(left:NonNullable<ProductionTask['workflowRef']>,right:ProductionTask['workflowRef']|undefined){
  return left.definitionId===right?.definitionId&&left.revision===right.revision
}
