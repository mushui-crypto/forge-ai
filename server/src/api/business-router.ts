import {stable} from '../../../src/infrastructure/repository/shared.ts'
import {canvasPlans,boardCommand,editCanvasPlans} from '../modules/production-plans/board.ts'
import { readArtifactMessageReference } from '../../../src/agent/artifact.ts'
import { recoveryForRun } from '../modules/agent-runtime/recovery-policy.ts'
import { isAgentTraceEnabled } from '../config/env.ts'
import { currentReviewValidation, isTaskCreator } from '../modules/agent-runtime/plan-review.ts'
import type { ServerPlanDetail } from '../modules/agent-runtime/server-tool-contract.ts'
import { listTraces, readTrace, traceFilters } from '../modules/agent-runtime/trace-read.ts'
import { parseCanvasRatio } from '../../../src/infrastructure/repository/canvas-generation.ts'
import { parseProjectContextProposal, parseProjectContextProposalResolution, serializeProjectContextProposalResolution } from '../../../src/agent/project-context-proposal.ts'
import { isWorkflowImageSize } from '../../../src/infrastructure/repository/workflow-image-sizes.ts'
import { isDeepStrictEqual } from 'node:util'
import { isCanvasGenerationNode } from '../../../src/infrastructure/repository/canvas-generation.ts'
import {canvasDraftId,readCanvasDraftOwner,saveCanvasDraft} from '../modules/server-mode/canvas-draft.ts'
import {MembershipService} from '../modules/membership/service.ts'
import { decideProposal, getProposalReview } from '../modules/production-plans/proposal-decisions.ts'
import { getProposal, listProposals } from '../modules/production-plans/proposals.ts'
import { ProductionProposalPreview } from '../modules/agent-runtime/production-proposal.ts'
import { readProposalRequest } from '../modules/agent-runtime/proposal-contract.ts'
import {productionCandidates,saveSelection,selectionHistory} from '../modules/production-plans/results.ts'
import {readProductionTaskOutput} from '../modules/production-plans/task-outputs.ts'
import {saveTaskReview,taskReviewHistory} from '../modules/production-plans/task-reviews.ts'
import {controlBatch,listBatches,prepareBatch} from '../modules/production-plans/batches.ts'
import {manualCompletion,productionExecutionHistory} from '../modules/production-plans/executions.ts'
import {fixtureStartConfirmation,prepareProductionFixture,productionFixtureOptions,saveFixtureConfirmation,startProductionFixture} from '../modules/production-plans/fixture-execution.ts'
import {ProductionPlans,ProductionPlanError} from '../modules/production-plans/service.ts'
import type {PersistedWorkflowDefinition} from '../../../src/infrastructure/repository/domain.ts'
import {readWorkflowDefinition} from '../../../src/infrastructure/repository/workflow-graph.ts'
import {readWorkflowBinding} from '../../../src/infrastructure/repository/workflow-binding.ts'
import {canvasImageSource,isCanvasOutputGenerator} from '../modules/workflow-runtime/executor.ts'
import {canvasProjectionStatus,maxCanvasOutputs,projectCanvasOutput} from '../modules/workflow-runtime/canvas-projection.ts'
import {eligibleWorkflowImages} from '../modules/workflow-runtime/canvas-image-options.ts'
import { copyCanvasOutputWorkflow, initializeBoundCanvasOutput, placeImageWorkflow, saveCanvasWorkflow } from '../modules/workflow-runtime/canvas-authoring.ts'
import {fixtureMultiReference} from '../modules/workflow-runtime/multi-reference.ts'
import {workflowGenerationLimit} from '../modules/workflow-runtime/generation-policy.ts'
import {claimCanvasModelOperation, finishCanvasModelOperation, recordCanvasModelResult} from '../modules/server-mode/canvas-model-operation.ts'
import sharp from 'sharp'
import { ModelProviderError, TokenBoxAdapter, isModelOutcomeUnknown } from '../modules/agent-runtime/tokenbox-adapter.ts'
import { workflowNodeRegistry } from '../../../src/infrastructure/repository/workflow-node-registry.ts'
import {generateZipExport,readZipExport} from '../modules/server-mode/zip-export.ts'
import { DirectorService } from '../modules/agent-runtime/director.ts'
import { ConversationRepository } from '../modules/agent-runtime/conversation-repository.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Pool, PoolClient } from 'pg'
import type { ServerConfig } from '../config/env.ts'
import {listManagedWorkflows,listManagedRevisions,managedCanvasLocations,workflowAssetReferences,workflowCopyInput} from '../modules/workflow-runtime/management.ts'
import { definitionProjection, relatedProjection, withoutCredentials } from '../modules/workflow-projection/response.ts'
import type { ProjectAction, ProjectRole, ScopedResource } from '../modules/authorization/policy.ts'
import { AuthorizationService } from '../modules/authorization/service.ts'
import { SecurityAuditService } from '../modules/authorization/security-audit.ts'
import { IdentityError, IdentityService } from '../modules/identity/service.ts'
import { ServerModeService } from '../modules/server-mode/service.ts'
import { createPostgresRepositories, PersistenceError, withTransaction } from '../persistence/postgres.ts'
import { resolveAuthContext } from '../middleware/auth.ts'
import { createStorageProviderFromEnvironment, type ObjectStorageProvider } from '../modules/storage/provider.ts'
import { StorageError, StorageService } from '../modules/storage/service.ts'
import { ServerAgentOrchestrator, AgentRuntimeError } from '../modules/agent-runtime/orchestrator.ts'
import { AgentJobQueue } from '../modules/agent-runtime/job-queue.ts'
import { outputError } from '../modules/workflow-runtime/canvas-output-authoring.ts'
import { CanvasOutputRepository, requireProjectCanvasOutput } from '../modules/workflow-runtime/canvas-output-repository.ts'
import type { CanvasOutputType } from '../modules/workflow-runtime/canvas-output-repository.ts'
import { WorkflowExecutionApi, WorkflowExecutionApiError, type CanvasOutputCommand } from '../modules/workflow-runtime/api.ts'
import {createCanvasTextWorkflow} from '../modules/workflow-runtime/canvas-text-authoring.ts'
import { readTextTemplateInput, textTemplateDefinition, workflowImageTextTemplateId, workflowImageTemplateId, workflowTextTemplateId, type WorkflowTextIntegration } from '../modules/workflow-runtime/text-template.ts'
import {readOutputContent} from '../modules/workflow-runtime/output-reader.ts'
import {buildCardDownload,previewCanvasOutput,resolveCardExport} from '../modules/workflow-runtime/output-card-export.ts'
import {OutputCards,parseOutputCardItems,parseOutputCardName,parseOutputCardRevision} from '../modules/workflow-runtime/output-cards.ts'
import {readCommittedInlineOutputs} from '../modules/workflow-runtime/outputs.ts'
import {promoteOutput,readImagePromotion} from '../modules/workflow-runtime/promotion.ts'
import { generateTextExport, readTextExport } from '../modules/server-mode/text-export.ts'
import { findGameEngine } from '../../../src/game-engines/catalog.ts'
import { gameStarterArchive } from '../modules/game-engines/starter.ts'
import { decodeKeysetCursor } from '../shared/keyset-cursor.ts'

export class BusinessApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryable: boolean
  readonly retryAfterSeconds?:number
  constructor(status: number, code: string, message: string, retryable = false,retryAfterSeconds?:number) { super(message); this.status=status;this.code=code;this.retryable=retryable;this.retryAfterSeconds=retryAfterSeconds;this.name = 'BusinessApiError' }
}
type AuthConfig = Pick<ServerConfig,'corsOrigins'|'environment'|'sessionTtlSeconds'|'sessionIdleSeconds'|'loginFailureLimit'|'loginFailureWindowSeconds'|'registrationEnabled'>
type Result = { status: number; data?: unknown; error?: BusinessApiError; file?: { bytes: Buffer; headers: Record<string, string> } }
const DEV_COOKIE='forge_session', PROD_COOKIE='__Host-forge_session', CSRF_COOKIE='forge_csrf'
function cookie(request:IncomingMessage,name:string):string|undefined { return request.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(`${name}=`))?.slice(name.length+1) }
function sessionCookie(environment:ServerConfig['environment']):string{return environment==='production'?PROD_COOKIE:DEV_COOKIE}
function decodeCookie(value:string|undefined):string|undefined { if(!value)return undefined;try{return decodeURIComponent(value)}catch{return undefined} }
export function isBusinessPath(path:string):boolean { return /^\/api\/v1\/projects\/[^/]+(?:\/(?:context|canvases|assets|agent-models|agent-traces|conversations|tasks|runs|workflows|reviews|exports|storage|production-plans|game-engines)(?:\/.*)?|$)/.test(path) || /^\/api\/v1\/library\/assets(?:\/recent)?$/.test(path) }
function pageLimit(params:URLSearchParams):number {
  const value=params.get('limit')
  if(value===null)return 50
  if(!/^[1-9]\d*$/.test(value)||Number(value)>50)throw new BusinessApiError(422,'VALIDATION','分页数量须为 1 到 50。')
  return Number(value)
}
function pageCursor(params:URLSearchParams){
  try{return decodeKeysetCursor(params.get('cursor'))}
  catch{throw new BusinessApiError(422,'INVALID_CURSOR','分页游标无效，请刷新列表后重试。')}
}
function assetQuery(params:URLSearchParams):string {
  const query=(params.get('q')??'').trim()
  if(query.length>120)throw new BusinessApiError(422,'VALIDATION','搜索内容过长。')
  return query
}
function pgError(error:unknown):BusinessApiError {
  if(error instanceof ProductionPlanError)return new BusinessApiError(error.status,error.code,error.message)
  if(error instanceof BusinessApiError)return error
  if(error instanceof IdentityError)return new BusinessApiError(error.status,error.code,error.message)
  if(error instanceof StorageError)return new BusinessApiError(error.status,error.code,error.message,error.retryable)
  if(error instanceof AgentRuntimeError)return new BusinessApiError(error.status,error.code,error.message,error.retryable)
  if(error instanceof WorkflowExecutionApiError)return new BusinessApiError(error.status,error.code,error.message,error.retryable,error.retryAfterSeconds)
  if(error instanceof PersistenceError){
    const cause=error.cause as {status?:unknown;code?:unknown;message?:unknown;retryable?:unknown}|undefined
    if(cause&&Number.isInteger(cause.status)&&Number(cause.status)>=400&&Number(cause.status)<=599&&typeof cause.code==='string'&&/^[A-Z][A-Z0-9_]+$/.test(cause.code)&&typeof cause.message==='string')return new BusinessApiError(Number(cause.status),cause.code,cause.message,cause.retryable===true)
    const status=error.code==='NOT_FOUND'?404:error.code==='CONFLICT'||error.code==='UNSUPPORTED_SCHEMA'?409:error.code==='VALIDATION'?422:503;return new BusinessApiError(status,error.code,error.message,error.retryable)
  }
  if(error&&typeof error==='object'){
    const candidate=error as {status?:unknown;code?:unknown;message?:unknown;retryable?:unknown}
    if(Number.isInteger(candidate.status)&&Number(candidate.status)>=400&&Number(candidate.status)<=599&&typeof candidate.code==='string'&&/^[A-Z][A-Z0-9_]+$/.test(candidate.code)&&typeof candidate.message==='string')return new BusinessApiError(Number(candidate.status),candidate.code,candidate.message,candidate.retryable===true)
  }
  return new BusinessApiError(503,'SERVICE_UNAVAILABLE','The project service is temporarily unavailable.',true)
}
function idempotency(request:IncomingMessage):string { const value=request.headers['idempotency-key'];if(typeof value!=='string'||value.length<8||value.length>160)throw new BusinessApiError(422,'VALIDATION','A valid Idempotency-Key header is required.');return value }
function storageRequired(service:StorageService|undefined):StorageService { if(!service)throw new BusinessApiError(503,'STORAGE_UNAVAILABLE','Object storage is not configured on this server.',true);return service }

/** Authenticated, scoped business APIs. Every write locks the active membership row through commit. */
export function createBusinessApiHandler(pool:Pool|undefined, identity:IdentityService|undefined, config:AuthConfig,workflowOptions?:ConstructorParameters<typeof WorkflowExecutionApi>[2],d2?:WorkflowTextIntegration,suppliedAdapter?:TokenBoxAdapter,proposalFixture=false,providedStorageProvider?:ObjectStorageProvider,productionBatchEnabled=false) {
  if (workflowOptions && config.environment !== 'test') throw new Error('Workflow test injection requires environment=test.')
  if(proposalFixture&&(config.environment!=='test'||!suppliedAdapter))throw new Error('Proposal preview requires an isolated Fixture adapter.')
  const adapter=suppliedAdapter??new TokenBoxAdapter()
  const proposals=proposalFixture&&suppliedAdapter&&pool&&identity?new ProductionProposalPreview(pool,identity,suppliedAdapter):undefined
  const authorization=new AuthorizationService()
  const agentRuntime=pool&&identity?new ServerAgentOrchestrator(pool,identity,adapter):undefined
  const textForProject=(projectId:string)=>d2&&(d2.projectId===null||d2.projectId===projectId)?d2:undefined
  const workflowRuntime=pool&&identity?new WorkflowExecutionApi(pool,identity,d2?{registry:d2.registry,d2ProjectId:d2.projectId,d2ImageModel:d2.imageModel,d2TextModel:d2.model,maxPromptBytes:d2.maxPromptBytes,dispatchLimits:d2.dispatchLimits,simulation:d2.simulation,multiImageFixture:d2.multiImageFixture}:workflowOptions):undefined
  const storageProvider=providedStorageProvider??createStorageProviderFromEnvironment()
  const storage=storageProvider?new StorageService(storageProvider,pool):undefined
  const agentModels=()=>{
    const {text,image}=adapter.availableModels
    return {text,image:storage?image:null}
  }
  const imageModelFor=(integration:WorkflowTextIntegration|undefined)=>storage?integration?.imageModel:undefined
  const canvasWorkflowCapability=(integration:WorkflowTextIntegration|undefined)=>integration
    ?{enabled:true,model:integration.model,maxPromptBytes:integration.maxPromptBytes,...(imageModelFor(integration)?{imageModel:integration.imageModel}:{})}
    :{enabled:false}
  return async function handle(request:IncomingMessage,path:string,body:Record<string,unknown>,requestId:string):Promise<Result|null>{
    const draftRoute=path==='/api/v1/canvas-drafts'||path.startsWith('/api/v1/canvas-drafts/')
    if(!draftRoute&&!isBusinessPath(path))return null
    const method=request.method||'GET'
    if(/^\/api\/v1\/projects\/[^/]+$/.test(path)&&!['GET','PATCH'].includes(method))return null
    let authenticatedUserId:string|undefined
    let readTransaction:PoolClient|undefined
    const finishRead=async(commit:boolean)=>{if(!readTransaction)return;const client=readTransaction;readTransaction=undefined;try{await client.query(commit?'COMMIT':'ROLLBACK')}finally{client.release()}}
    try {
      if(!pool||!identity)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Server project storage is not configured.',true)
      const workspaceAssetsRoute=/^\/api\/v1\/library\/assets(?:\/recent)?$/.test(path)
      const parts=path.split('/').filter(Boolean).map(decodeURIComponent),projectId=workspaceAssetsRoute?'':(parts[3]??'')
      if(!draftRoute&&!workspaceAssetsRoute&&!projectId)throw new BusinessApiError(404,'NOT_FOUND','Resource not found.')
      const sessionToken=decodeCookie(cookie(request,sessionCookie(config.environment))),session=await identity.authenticate(sessionToken),auth=resolveAuthContext(session)
      if(!session||!auth)throw new BusinessApiError(401,'UNAUTHENTICATED','Sign in is required.')
      authenticatedUserId=auth.userId
      if(['POST','PATCH','PUT','DELETE'].includes(method)){
        const origin=request.headers.origin,referer=request.headers.referer
        const originOk=typeof origin==='string'?config.corsOrigins.has(origin):typeof referer==='string'&&(()=>{try{return config.corsOrigins.has(new URL(referer).origin)}catch{return false}})()
        const csrf=request.headers['x-csrf-token'],csrfHeader=typeof csrf==='string'?csrf:undefined
        if(!originOk||!identity.verifyCsrf(session,csrfHeader)||decodeCookie(cookie(request,CSRF_COOKIE))!==csrfHeader)throw new BusinessApiError(403,'CSRF','A valid origin and CSRF token are required.')
      }
      if(draftRoute){
        const actor={userId:auth.userId,email:auth.email}
        const suffix=parts[4]
        if(!projectId&&method==='GET')return {status:200,data:{drafts:await new MembershipService(pool).listProjects(actor,pool,true)}}
        if(!projectId||!canvasDraftId.test(projectId))throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
        const integration=textForProject(projectId)
        if((suffix==='capabilities'||suffix==='agent-models')&&parts.length===5&&method==='GET'){
          const owner=await readCanvasDraftOwner(pool,projectId)
          if(owner&&owner.owner!==actor.userId)throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
          return {status:200,data:suffix==='agent-models'?agentModels():canvasWorkflowCapability(integration)}
        }
        if(!suffix&&method==='GET'){
          const owner=await readCanvasDraftOwner(pool,projectId)
          if(owner?.owner!==actor.userId)throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
          await authorization.authorizeProject(pool,actor.userId,projectId,'canvas.read')
          return {status:200,data:await new ServerModeService(createPostgresRepositories(pool)).canvas(projectId,projectId)}
        }
        if(method==='POST'&&(!suffix||suffix==='image')&&parts.length===(suffix?5:4)){
          const key=idempotency(request)
          const data=await withTransaction(pool,async({client})=>{
            await identity.lockActiveSession(client,session)
            const active=await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actor.userId])
            if(!active.rowCount)throw new BusinessApiError(401,'UNAUTHENTICATED','Sign in is required.')
            return saveCanvasDraft(pool,client,{id:projectId,actor,key,body,image:suffix==='image',integration:integration&&{...integration,imageModel:imageModelFor(integration)},
              storage:storageProvider?new StorageService(storageProvider):undefined})
          })
          return {status:201,data}
        }
        throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
      }
      if(method==='GET'){
        const client=await pool.connect()
        readTransaction=client
        await client.query('BEGIN')
        await identity.lockActiveSession(client,session)
      }
      let readRole: ProjectRole = 'viewer'
      const actor={userId:auth.userId,email:auth.email},key=method==='GET'?undefined:idempotency(request)
      const authorizationDb=readTransaction??pool
      const registry=textForProject(projectId)?.registry??workflowOptions?.registry??workflowNodeRegistry
      const svc=new ServerModeService(createPostgresRepositories(pool,readTransaction?{client:readTransaction}:undefined),registry)
      if(workspaceAssetsRoute){
        if(method!=='GET')throw new BusinessApiError(404,'NOT_FOUND','Resource not found.')
        const params=new URL(request.url||path,'http://localhost').searchParams
        const scopedProject=params.get('projectId')
        if(scopedProject)await authorization.authorizeProject(authorizationDb,actor.userId,scopedProject,'asset.read',Boolean(readTransaction))
        const result=parts[4]==='recent'
          ? {items:await svc.listRecentWorkspaceAssets(actor.userId,4)}
          : await svc.listWorkspaceAssetPage(actor.userId,scopedProject,pageCursor(params),pageLimit(params),assetQuery(params))
        await finishRead(true)
        return {status:200,data:result}
      }
      const read=async(action:ProjectAction,resource?:ScopedResource,resourceId?:string,parentId?:string)=>{
        readRole = await authorization.authorizeProject(authorizationDb,actor.userId,projectId,action,Boolean(readTransaction))
        if(resource&&resourceId&&!await authorization.authorizeResource(authorizationDb,projectId,resource,resourceId,parentId))throw new BusinessApiError(404,'NOT_FOUND','Resource not found in this project.')
        return readRole
      }
      const authorizeWorkflowAssetReferences=async(client:PoolClient,nodes:PersistedWorkflowDefinition['nodes'])=>{
        const references=workflowAssetReferences(nodes)
        if(!references.length)return
        await authorization.authorizeProject(client,actor.userId,projectId,'asset.read',true)
        for(const {assetId,versionId} of references){
          if(!await authorization.authorizeResource(client,projectId,'asset_versions',versionId,assetId))
            throw new BusinessApiError(404,'NOT_FOUND','图片资产版本在当前项目不可用。')
        }
      }
      const write=async<T>(action:ProjectAction,resourceType:string,resourceId:string|null,fn:(service:ServerModeService,repositories:ReturnType<typeof createPostgresRepositories>,audit:SecurityAuditService,client:PoolClient)=>Promise<T>):Promise<T>=>{
        try{return await withTransaction(pool,async({client})=>{
          await identity.lockActiveSession(client,session)
          await authorization.authorizeProject(client,actor.userId,projectId,action,true)
          const repositories=createPostgresRepositories(pool,{client}),service=new ServerModeService(repositories,registry),audit=new SecurityAuditService(client)
          const result=await fn(service,repositories,audit,client)
          await audit.record({actorId:actor.userId,projectId,action:`${method.toLowerCase()}.${resourceType}`,resourceType,resourceId,result:'success',requestId})
          return result
        })}catch(error){if(error instanceof PersistenceError&&(error.cause instanceof IdentityError||error.cause instanceof BusinessApiError||error.cause instanceof StorageError))throw error.cause;throw error}
      }
      const unavailable=async(action:ProjectAction,resourceType:string):Promise<Result>=>{
        await authorization.authorizeProject(pool,actor.userId,projectId,action)
        await new SecurityAuditService(pool).record({actorId:actor.userId,projectId,action:`${method.toLowerCase()}.${resourceType}`,resourceType,result:'failure',requestId})
        return {status:501,error:new BusinessApiError(501,'CAPABILITY_UNAVAILABLE','This operation requires a server runtime that is not available in this phase.')}
      }
      let result:unknown, status=200
      const route=parts.slice(4)
      if(route[0]==='agent-traces'){
        if(method!=='GET'||!isAgentTraceEnabled())
          throw new BusinessApiError(404,'NOT_FOUND','执行追踪不可用。')
        try { await read('agent.trace.read') }
        catch (error) {
          if(error instanceof IdentityError&&error.status===404)throw new BusinessApiError(404,'NOT_FOUND','执行追踪不可用。')
          throw error
        }
        const db=readTransaction!
        await db.query("SET LOCAL statement_timeout = '3s'")
        const params=new URL(request.url||path,'http://localhost').searchParams
        if(route.length>1&&params.size)throw new BusinessApiError(422,'VALIDATION','该接口不接受查询参数。')
        if(route.length===2&&route[1]==='access'){
          result={enabled:true}
        }else if(route.length===1){
          const filters=traceFilters(params)
          if(!filters)throw new BusinessApiError(422,'VALIDATION','筛选条件或分页游标无效。')
          result=await listTraces(db,projectId,filters)
        }else if(route.length===3&&(route[1]==='runs'||route[1]==='tasks')){
          result=await readTrace(db,projectId,route[1],route[2]!,Boolean(storage))
        }
        if(!result)throw new BusinessApiError(404,'NOT_FOUND','执行追踪不可用。')
        await finishRead(true)
        return {status:200,data:result}
      }
      const scopedWorkflow=route[0]==='canvases'&&route[2]==='workflows'&&
        (method==='POST'&&route.length===3||method==='PATCH'&&route.length===4)
      const workflowCanvasId=scopedWorkflow?route[1]:undefined
      if(workflowCanvasId){
        if(body.placeOnCanvas!==undefined||!Number.isSafeInteger(body.expectedCanvasRevision)||Number(body.expectedCanvasRevision)<1)
          throw new BusinessApiError(422,'VALIDATION','画布或画布版本无效。')
        body={...body,placeOnCanvas:workflowCanvasId}
      }
      const tail=workflowCanvasId?['workflows','definitions',...route.slice(3)]:route
      if(tail[0]==='game-engines'&&tail[2]==='starter'&&tail.length===3&&method==='GET'){
        await read('project.read')
        const engine=findGameEngine(tail[1]!)
        if(!engine)throw new BusinessApiError(404,'NOT_FOUND','游戏引擎不存在。')
        await finishRead(true)
        const {bytes,fileName}=await gameStarterArchive(engine)
        return {status:200,file:{bytes,headers:{
          'content-type':'application/zip',
          'content-disposition':`attachment; filename*=UTF-8''${fileName}`,
          'content-length':String(bytes.length),
          'cache-control':'private, no-store',
        }}}
      }
      else if(tail[0]==='production-plans'){
        const [,planId,resource,version]=tail
        if(planId==='canvas'&&resource&&tail.length===3){
          if(method==='GET'){
            const role=await read('production-plan.read')
            if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','制作草稿不可用。')
            await read('canvas.read','canvases',resource)
            result={productionBatchEnabled,plans:await canvasPlans(readTransaction!,projectId,resource,actor.userId)}
          }else if(method==='POST'){
            result=await write('production-plan.write','production-canvas',resource,async(_svc,repos,_audit,client)=>{
              await authorization.authorizeProject(client,actor.userId,projectId,'canvas.write',true)
              return boardCommand(client,repos,projectId,resource,actor.userId,key!,body)
            })
          }else throw new BusinessApiError(405,'METHOD_NOT_ALLOWED','不支持此操作。')
        }else if(method==='GET'&&planId&&(resource==='draft'&&version==='lineage'&&tail.length===4||
          resource==='revisions'&&tail[4]==='lineage'&&tail.length===5)){
          const role=await read('production-plan.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Plan lineage unavailable.')
          const plans=new ProductionPlans(readTransaction!,projectId)
          if(resource==='draft')result=await plans.draftLineage(planId)
          else {
            const revision=Number(version)
            if(!version||!/^[1-9]\d*$/.test(version)||revision>2147483647)
              throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
            result=await plans.revisionLineage(planId,revision)
          }
        }else if(resource==='proposals'&&planId&&version&&tail.length===5&&method==='GET'&&tail[4]==='review'){
          const role=await read('production-plan.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Production proposal unavailable.')
          result=await getProposalReview(readTransaction!,{projectId,planId,proposalId:version},Boolean(proposals))
        }else if(resource==='proposals'&&planId&&version&&tail.length===5&&method==='POST'&&proposals&&(tail[4]==='apply'||tail[4]==='reject')){
          const action=tail[4]
          result=await write('production-plan.write',`proposal-${action}`,version,(_service,repos,_audit,client)=>
            decideProposal(client,repos,{projectId,planId,proposalId:version},actor.userId,key!,action,body))
        }else if(method==='GET'&&resource==='proposals'&&planId&&tail.length<=4){
          const role=await read('production-plan.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Production proposal unavailable.')
          const after=new URL(request.url??path,'http://localhost').searchParams.get('after')
          if(after!==null&&(!after||after.length>160))throw new BusinessApiError(422,'VALIDATION','Invalid proposal cursor.')
          const scope={projectId,planId}
          result=version?await getProposal(readTransaction!,scope,version):await listProposals(readTransaction!,scope,after)
        }else if(method==='POST'&&(resource==='proposal-preview'||resource==='proposals'&&proposals)&&tail.length===3&&planId){
          await read('agent.execute')
          if(!proposals)throw new BusinessApiError(503,'PROPOSAL_FIXTURE_ONLY','Proposal preview requires an isolated Fixture.')
          const input=readProposalRequest(planId,body)
          if(input.requestId!==key)throw new BusinessApiError(422,'PROPOSAL_INPUT','Request ID must match Idempotency-Key.')
          const disconnect=new AbortController()
          const abort=()=>disconnect.abort()
          request.socket.once('close',abort)
          if(request.socket.destroyed)abort()
          try{result=await proposals.generate(projectId,session,input,disconnect.signal,resource==='proposals')}
          finally{request.socket.removeListener('close',abort)}
        }else if(resource==='revisions'&&tail[4]==='batches'){
          const revision=Number(version)
          if(!version||!/^[1-9]\d*$/.test(version)||revision>2147483647)
            throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
          const scope={projectId,planId:planId!,planRevision:revision}
          await read('workflow.execute')
          if(method==='GET'&&tail.length===5)
            result=await listBatches(readTransaction!,scope,actor.userId,productionBatchEnabled||workflowRuntime?.fixtureEnabled()===true,productionBatchEnabled)
          else if(method==='POST'&&workflowRuntime&&(productionBatchEnabled||workflowRuntime.fixtureEnabled())&&tail.length===6&&tail[5]==='prepare'){
            result=await write('workflow.execute','production-batch',planId!,(_svc,repos,_audit,client)=>
              prepareBatch(client,repos,pool,workflowRuntime!,scope,actor.userId,key!,body,productionBatchEnabled))
          }else if(method==='POST'&&workflowRuntime&&(productionBatchEnabled||workflowRuntime.fixtureEnabled())&&tail.length===7&&tail[6]==='control'){
            result=await write('workflow.execute','production-batch-control',tail[5]!,(_svc,repos,_audit,client)=>
              controlBatch(client,repos,pool,workflowRuntime,scope,session,tail[5]!,key!,body,productionBatchEnabled))
          }else throw new BusinessApiError(404,'NOT_FOUND','批次接口不存在。')
        }else if(resource==='revisions'&&tail[4]==='tasks'&&tail.length>=7){
          const revision=Number(version)
          if(!version||!/^[1-9]\d*$/.test(version)||revision>2147483647)
            throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
          const scope={projectId,planId:planId!,planRevision:revision,taskId:tail[5]!}
          const operation=tail[6],command=tail[7]
          if(operation==='results'){
            if(method==='GET'&&tail.length===7){
              await read('workflow.execute')
              const after=new URL(request.url||path,'http://localhost').searchParams.get('after')
              result=await productionCandidates(readTransaction!,scope,actor.userId,after)
            }else if(method==='GET'&&tail.length===8&&command==='selection'){
              await read('workflow.execute')
              const raw=new URL(request.url||path,'http://localhost').searchParams.get('before')
              if(raw!==null&&(!/^[1-9]\d*$/.test(raw)||Number(raw)>2147483647))
                throw new BusinessApiError(422,'VALIDATION','选择历史页码无效。')
              result=await selectionHistory(readTransaction!,scope,raw===null?null:Number(raw))
            }else if(method==='GET'&&tail.length===8&&command==='review'){
              await read('production-plan.read')
              const raw=new URL(request.url||path,'http://localhost').searchParams.get('before')
              if(raw!==null&&(!/^[1-9]\d*$/.test(raw)||Number(raw)>2147483647))
                throw new BusinessApiError(422,'VALIDATION','审查历史页码无效。')
              result=await taskReviewHistory(readTransaction!,scope,raw===null?null:Number(raw))
            }else if(method==='POST'&&tail.length===8&&command==='selection'){
              result=await write('production-plan.write','production-task-selection',scope.taskId,(_svc,repos,_audit,client)=>
                saveSelection(client,repos,scope,actor.userId,key!,body))
            }else if(method==='POST'&&tail.length===8&&command==='review'){
              result=await write('production-plan.write','production-task-review',scope.taskId,(_svc,repos,_audit,client)=>
                saveTaskReview(client,repos,scope,actor.userId,key!,body))
            }else throw new BusinessApiError(404,'NOT_FOUND','制作任务成果接口不存在。')
          }else if(operation==='completion'&&tail.length===7&&method==='GET'){
            await read('workflow.execute')
            result=await manualCompletion(readTransaction!,scope)
          }else if(operation==='completion'&&tail.length===7&&method==='POST'){
            if(Object.keys(body).length)throw new BusinessApiError(422,'VALIDATION','确认无需输入。')
            result=await write('production-plan.write','production-task-completion',scope.taskId,(_svc,_repo,_audit,client)=>
              manualCompletion(client,scope,actor.userId))
          }else if(operation==='runs'&&tail.length===7&&method==='GET'){
            const role=await read('production-plan.read')
            const full=role==='owner'||role==='editor'
            const before=new URL(request.url||path,'http://localhost').searchParams.get('before')
            result={...await productionExecutionHistory(readTransaction!,scope,full,before),canReadOutput:full,
              fixtureEnabled:full&&workflowRuntime?.fixtureEnabled()===true}
          }else if(operation==='runs'&&tail.length===11&&tail[8]==='outputs'&&tail[10]==='content'&&method==='GET'){
            const role=await read('production-plan.read')
            if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','制作成果不可用。')
            result=await readProductionTaskOutput(readTransaction!,scope,tail[9]!,tail[7]!,actor.userId)
          }else if(operation==='runs'&&(tail.length===7&&method==='POST'||tail.length===8&&
            (command==='preflight'&&method==='POST'||command==='options'&&method==='GET'))){
            await read('workflow.execute')
            if(!workflowRuntime?.fixtureEnabled())throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','制作任务执行仅在隔离 Fixture 开放。')
            if(method==='GET')result=await productionFixtureOptions(pool,workflowRuntime,scope,actor.userId,readTransaction!)
            else if(command==='preflight'){
              if(Object.keys(body).some(key=>key!=='inputs'))throw new BusinessApiError(422,'VALIDATION','预检仅接受输入绑定。')
              const confirmation=await prepareProductionFixture(pool,workflowRuntime,scope,actor.userId,body.inputs??[])
              result=await write('workflow.execute','production-task-preflight',scope.taskId,(_svc,_repo,_audit,client)=>
                saveFixtureConfirmation(client,pool,confirmation,key!))
            }else{
              if(Object.keys(body).some(key=>key!=='confirmationId'))throw new BusinessApiError(422,'VALIDATION','启动仅接受确认 ID。')
              const confirmation=await write('workflow.execute','production-task-start-request',scope.taskId,(_svc,repo,_audit,client)=>
                fixtureStartConfirmation(client,repo,scope,actor.userId,body.confirmationId,key!))
              const execution=await startProductionFixture(pool,workflowRuntime,scope,session,confirmation,requestId)
              result=execution.data
              status=execution.status
            }
          }else throw new BusinessApiError(404,'NOT_FOUND','制作任务接口不存在。')
        }else if(method==='GET'){
          const role=await read('production-plan.read')
          const plans=new ProductionPlans(readTransaction!,projectId)
          const full=role==='owner'||role==='editor'
          if(tail.length===1)result=await plans.list()
          else if(tail.length===2)result=await plans.detail(planId!,full)
          else if(resource==='revisions'&&tail.length<=4){
            const revision=version===undefined?null:Number(version)
            if(version!==undefined&&(!/^[1-9]\d*$/.test(version)||Number(revision)>2147483647))
              throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
            result=await plans.revisions(planId!,revision,full)
          }else throw new BusinessApiError(404,'NOT_FOUND','制作计划接口不存在。')
        }else{
          const action=method==='POST'&&tail.length===1?'create'
            :method==='PATCH'&&tail.length===3&&resource==='draft'?'draft'
            :method==='POST'&&tail.length===3&&resource==='brief'?'confirm-brief'
            :method==='POST'&&tail.length===3&&resource==='revisions'?'commit':null
          if(!action)throw new BusinessApiError(404,'NOT_FOUND','制作计划接口不存在。')
          result=await write('production-plan.write','production-plan',planId??null,(_svc,repos,_audit,client)=>
            new ProductionPlans(client,projectId).command(repos,actor.userId,key!,action,planId??null,body))
          status=action==='create'||action==='commit'?201:200
        }
      }
      else if(tail[0]==='workflows'&&tail[1]==='output-cards'){
        const cardId=tail[2],section=tail[3]
        if(method==='GET'){
          const role=await read('workflow.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Output Card not found.')
          const cards=new OutputCards(readTransaction!,projectId)
          if(tail.length===2){
            const after=new URL(request.url||path,'http://localhost').searchParams.get('after')
            result=await cards.list(after,50)
          }else if(cardId&&tail.length===3)result=await cards.get(cardId)
          else if(cardId&&section==='draft'&&tail.length===7&&tail[4]==='items'&&tail[6]==='content'){
            const item=await cards.draftItem(cardId,tail[5]!)
            if(item.executionId!==null)throw new BusinessApiError(404,'NOT_FOUND','Canvas result not found.')
            const [source]=await resolveCardExport(readTransaction!,projectId,[item])
            await finishRead(true)
            result=await previewCanvasOutput(source!,new URL(request.url||path,'http://localhost').searchParams.get('preview')==='true',storageProvider)
          }
          else if(cardId&&section==='versions'&&tail.length===4){
            const query=new URL(request.url||path,'http://localhost').searchParams
            const after=Number(query.get('after')??0),limit=Number(query.get('limit')??20)
            if(!Number.isInteger(after)||after<0||after>2147483647||!Number.isInteger(limit)||limit<1||limit>50){
              throw new BusinessApiError(422,'VALIDATION','Invalid Output Card history page.')
            }
            result=await cards.versions(cardId,after,limit)
          }else if(cardId&&section==='versions'&&(
            tail.length===6&&tail[5]==='zip'||tail.length===8&&tail[5]==='items'&&tail[7]==='download'
          )){
            await read('export.download')
            const version=parseOutputCardRevision(Number(tail[4]))
            const archive=tail.length===6
            const ids=archive?new URL(request.url||path,'http://localhost').searchParams.getAll('outputId'):[tail[6]!]
            if(!ids.length||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>!id||id.length>160)){
              throw new BusinessApiError(422,'VALIDATION','Select between 1 and 100 distinct results.')
            }
            const snapshot=await cards.version(cardId,version)
            const selected=new Set(ids)
            const items=snapshot.items.filter(item=>selected.has(item.outputId))
            if(items.length!==ids.length)throw new BusinessApiError(404,'NOT_FOUND','A selected result is not part of this version.')
            const sources=await resolveCardExport(readTransaction!,projectId,items)
            await finishRead(true)
            return {status:200,file:await buildCardDownload(sources,archive?`output-card-${cardId}-v${version}`:null,storageProvider)}
          }else if(cardId&&section==='versions'&&(tail.length===5||tail.length===8&&tail[5]==='items'&&tail[7]==='content')){
            const version=parseOutputCardRevision(Number(tail[4]))
            if(tail.length===5)result=await cards.version(cardId,version)
            else{
              const item=await cards.versionItem(cardId,version,tail[6]!)
              const preview=new URL(request.url||path,'http://localhost').searchParams.get('preview')==='true'
              if(item.executionId===null){
                const [source]=await resolveCardExport(readTransaction!,projectId,[item])
                await finishRead(true)
                result=await previewCanvasOutput(source!,preview,storageProvider)
              }else result=await readOutputContent(readTransaction!,projectId,item.executionId,item.outputId,actor.userId,()=>finishRead(true),preview)
            }
          }else throw new BusinessApiError(404,'NOT_FOUND','Output Card route not found.')
        }else if(method==='POST'&&cardId&&section==='versions'&&tail.length===8&&tail[5]==='items'&&tail[7]==='promote'){
          const version=parseOutputCardRevision(Number(tail[4]))
          const outputId=tail[6]!
          const target=body.assetId===undefined?undefined:{
            assetId:parseOutputCardName(body.assetId),expectedRevision:body.expectedRevision===0?0:parseOutputCardRevision(body.expectedRevision),
          }
          const name=target?'':parseOutputCardName(body.name)
          const source=await withTransaction(pool,async({client})=>{
            await identity.lockActiveSession(client,session)
            await authorization.authorizeProject(client,actor.userId,projectId,'asset.write',true)
            return new OutputCards(client,projectId).versionItem(cardId,version,outputId)
          })
          if(source.executionId===null)throw new BusinessApiError(422,'UNSUPPORTED_TYPE','Select a Workflow result to promote.')
          const promoted=await promoteOutput({projectId,...source,executionId:source.executionId,actorId:actor.userId,requestId,idempotencyKey:key!,
            name,card:{id:cardId,version},target},fn=>withTransaction(pool,async({client})=>{
            await identity.lockActiveSession(client,session)
            await authorization.authorizeProject(client,actor.userId,projectId,'workflow.read',true)
            await authorization.authorizeProject(client,actor.userId,projectId,'asset.write',true)
            return fn(client,new ServerModeService(createPostgresRepositories(pool,{client})))
          }),storageProvider??undefined) as {asset:{id:string};version:{id:string;versionNumber:number}}
          result={assetId:promoted.asset.id,versionId:promoted.version.id,versionNumber:promoted.version.versionNumber}
          status=201
        }else{
          const addCanvas=method==='POST'&&(tail.length===3&&cardId==='canvas-items'||tail.length===4&&section==='canvas-items')
          const addWorkflow=method==='POST'&&(tail.length===3&&cardId==='workflow-items'||tail.length===4&&section==='workflow-items')
          const createWithItems=(addCanvas||addWorkflow)&&tail.length===3
          const create=method==='POST'&&tail.length===2
          const save=method==='PATCH'&&cardId&&section==='draft'&&tail.length===4
          const confirm=method==='POST'&&cardId&&section==='versions'&&tail.length===4
          if(!create&&!save&&!confirm&&!addCanvas&&!addWorkflow)throw new BusinessApiError(404,'NOT_FOUND','Output Card route not found.')
          const name=create||createWithItems?parseOutputCardName(body.name):''
          const revision=create||addWorkflow?0:parseOutputCardRevision(addCanvas?body.expectedCanvasRevision:body.expectedDraftRevision)
          const canvasId=addCanvas?parseOutputCardName(body.canvasId):null
          const objectIds=addCanvas&&Array.isArray(body.objectIds)?body.objectIds.map(parseOutputCardName):[]
          if(addCanvas&&(!objectIds.length||objectIds.length>100||new Set(objectIds).size!==objectIds.length)){
            throw new BusinessApiError(422,'VALIDATION','Choose up to 100 distinct canvas objects.')
          }
          const items=save||addWorkflow?parseOutputCardItems(body.items):[]
          if(addWorkflow&&(!items.length||items.some(item=>item.executionId===null)))
            throw new BusinessApiError(422,'VALIDATION','Choose committed Workflow results.')
          const operationName=addWorkflow?'addWorkflow':addCanvas?'addCanvas':create?'create':save?'saveDraft':'confirm'
          const payloadHash=hash(JSON.stringify(addCanvas?{cardId,name,revision,canvasId,objectIds}:{cardId,name,revision,items}))
          result=await write('workflow.write','workflow-output-card',cardId??null,async(_service,repositories,_audit,client)=>{
            const operationKey=key!
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify(['OutputCards',projectId,operationName,operationKey])])
            const prior=await repositories.journal.findReceipt(projectId,'OutputCards',operationName,operationKey)
            if(prior){
              if(prior.payload_hash!==payloadHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.')
              return prior.result_snapshot
            }
            const cards=new OutputCards(client,projectId)
            if(addCanvas)await authorization.authorizeProject(client,actor.userId,projectId,'canvas.read',true)
            const targetId=createWithItems?(await cards.create(name,actor.userId)).id:cardId
            const resultSnapshot=canvasId?await cards.addCanvasItems(targetId!,canvasId,revision,objectIds):addWorkflow?await cards.addWorkflowItems(targetId!,items):create?await cards.create(name,actor.userId):save?await cards.saveDraft(cardId!,revision,items):await cards.confirm(cardId!,revision,actor.userId)
            await repositories.journal.recordReceipt(projectId,{
              id:randomUUID(),service:'OutputCards',operationName,actorId:actor.userId,idempotencyKey:operationKey,
              payloadHash,resultSnapshot,committedAt:new Date().toISOString(),
            })
            return resultSnapshot
          })
          if(create||confirm||createWithItems)status=201
        }
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&method==='GET'&&tail.length===4){
        const role=await read('workflow.read','workflow_executions',tail[2])
        const query=new URL(request.url||path,'http://localhost').searchParams,limit=Number(query.get('limit')??20)
        if(!Number.isInteger(limit)||limit<1||limit>50)throw new BusinessApiError(400,'INVALID_LIMIT','Output limit must be from 1 to 50.')
        let after=''
        if(query.has('cursor')){try{const cursor=JSON.parse(Buffer.from(query.get('cursor')!,'base64url').toString('utf8'));if(cursor.projectId!==projectId||cursor.executionId!==tail[2]||typeof cursor.nodeRunId!=='string')throw Error();after=cursor.nodeRunId}catch{throw new BusinessApiError(400,'INVALID_CURSOR','Output cursor does not match this Run.')}}
        const rows=await readCommittedInlineOutputs(readTransaction!,projectId,tail[2]!,after,limit,
          config.environment!=='production'&&query.get('includeTextPromotion')==='true',role==='owner'||role==='editor'),page=rows.slice(0,limit)
        result={items:page.map(row=>({nodeRunId:row.nodeRunId,attempt:row.attempt,batchId:row.batchId,legacy:row.legacy,slots:row.slots})),nextCursor:rows.length>limit?Buffer.from(JSON.stringify({projectId,executionId:tail[2],nodeRunId:page.at(-1)!.nodeRunId})).toString('base64url'):null}
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='content'&&method==='GET'&&tail.length===6){
        const client=readTransaction!
        const active=await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actor.userId])
        if(!active.rowCount)throw new IdentityError('UNAUTHENTICATED','User is no longer active.',401)
        await read('workflow.read','workflow_executions',tail[2])
        result=await readOutputContent(client,projectId,tail[2]!,tail[4]!,actor.userId,()=>finishRead(true),new URL(request.url||path,'http://localhost').searchParams.get('preview')==='true')
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='promote'&&method==='GET'&&tail.length===6){
        await read('workflow.read','workflow_executions',tail[2])
        await read('asset.read')
        result=await readImagePromotion(readTransaction!,projectId,tail[2]!,tail[4]!)
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='promote'&&method==='POST'&&tail.length===6){
        if(typeof body.name!=='string'||!body.name.trim()||body.name.length>160||typeof body.outputId!=='string'||body.outputId!==tail[4])throw new BusinessApiError(422,'VALIDATION','Output promotion input is invalid.')
        const tags=body.tags===undefined?[]:Array.isArray(body.tags)&&body.tags.every(tag=>typeof tag==='string')?body.tags as string[]:null
        if(!tags||body.description!==undefined&&typeof body.description!=='string')throw new BusinessApiError(422,'VALIDATION','Asset description or tags are invalid.')
        const input={projectId,executionId:tail[2]!,outputId:tail[4]!,actorId:actor.userId,idempotencyKey:key!,requestId,name:body.name,description:body.description as string|undefined,tags}
        try{
          result=await promoteOutput(input,fn=>withTransaction(pool,async({client})=>{
            await identity.lockActiveSession(client,session)
            const active=await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actor.userId])
            if(!active.rowCount)throw new IdentityError('UNAUTHENTICATED','User is no longer active.',401)
            await authorization.authorizeProject(client,actor.userId,projectId,'asset.write',true)
            return fn(client,new ServerModeService(createPostgresRepositories(pool,{client})))
          }),storageProvider??undefined)
        }catch(error){
          if(error instanceof PersistenceError&&(error.cause instanceof IdentityError||error.cause instanceof StorageError))throw error.cause
          throw error
        }
        status=201
      }
      else if(tail.length===0&&method==='GET'){await read('project.read');result=await svc.project(projectId)}
      else if(tail[0]==='context'&&tail.length===1&&method==='GET'){await read('project.read');result=(await svc.project(projectId)).context}
      else if(tail.length===0&&method==='PATCH'){
        const output=await write('project.settings.write','project',projectId,(service)=>service.updateProject(projectId,Number(body.expectedRevision),body as {name:unknown;description:unknown;visualStyle:unknown;constraints:unknown}))
        result=output
      }
      else if(tail[0]==='canvases'&&tail.length===1&&method==='GET'){await read('canvas.read');result={canvases:await svc.listCanvases(projectId)}}
      else if(tail[0]==='canvases'&&tail.length===1&&method==='POST'){
        const inputHash=JSON.stringify({projectId,operation:'canvas.create'})
        result=await write('canvas.write','canvas',null,async(service,repositories)=>{
          const canvas=await service.createCanvas(projectId)
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi','canvas.create',key!)
          if(previous){if(previous.payload_hash!==hash(inputHash))throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return canvas}
          const receipt={id:randomUUID(),service:'ServerModeApi',operationName:'canvas.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:hash(inputHash),resultSnapshot:canvas,committedAt:new Date().toISOString()}
          await repositories.journal.recordReceipt(projectId,receipt)
          return canvas
        });status=201
      }
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='generations'&&method==='GET'){
        await read('canvas.read','canvases',tail[1])
        const conversations=new ConversationRepository(authorizationDb)
        const [runs,nodeRuns]=await Promise.all([
          conversations.pendingCanvasGenerations(projectId,tail[1]!),
          conversations.canvasNodeRuns(projectId,tail[1]!,true),
        ])
        result={runs,nodeRuns}
      }
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='generations'&&method==='POST'){
        const canvasId=tail[1]!,runId=tail[3]!,ids=body.ids
        if(!Array.isArray(ids)||!ids.length||ids.length>4||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'))throw new BusinessApiError(422,'VALIDATION','请选择候选图片。')
        result=await write('canvas.write','canvas',canvasId,async(service,repositories,_audit,client)=>{
          await client.query('SELECT task_run_id FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2 FOR UPDATE',[projectId,runId])
          const inputHash=hash(JSON.stringify([...ids].sort()))
          const receipt=await repositories.journal.findReceipt(projectId,'CanvasGeneration','accept',runId)
          if(receipt){
            if(receipt.payload_hash!==inputHash)throw new BusinessApiError(409,'CONFLICT','这组候选已确认。')
            return service.canvas(projectId,canvasId)
          }
          const pending=await new ConversationRepository(client).pendingCanvasGenerations(projectId,canvasId)
          const run=pending.find(item=>item.runId===runId)
          const task=await repositories.tasks.getRun(projectId,runId)
          if(!run?.candidates||!task||ids.some(id=>!run.candidates?.some(candidate=>candidate.id===id)))throw new BusinessApiError(404,'NOT_FOUND','找不到候选图片。')
          if(!run.ready)throw new BusinessApiError(409,'CONFLICT','请等整组图片生成完成后再确认。')
          const canvas=await service.canvas(projectId,canvasId)
          const upsert=await Promise.all(run.candidates.flatMap((candidate,index)=>ids.includes(candidate.id)?[(async()=>{
            const {material}=await storageRequired(storage).get(client,projectId,candidate.materialId)
            const {x,y,width,height}=run.generation.slots[candidate.slotIndex??index]!
            return {id:candidate.id,projectId,documentId:canvasId,kind:'image',position:{x,y},size:{width,height},
              content:{name:candidate.name,material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},result:true},
              references:[],source:{kind:'task',taskRunId:runId,taskId:task.task_id},revision:1}
          })()]:[]))
          const saved=await service.applyCanvas(projectId,canvasId,canvas.document.revision,{upsert,deleteIds:[]})
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'CanvasGeneration',operationName:'accept',idempotencyKey:runId,payloadHash:inputHash,resultSnapshot:{canvasId,ids},committedAt:new Date().toISOString()})
          return saved
        })
      }
      else if(tail[0]==='canvases'&&tail.length===2&&method==='GET'){await read('canvas.read','canvases',tail[1]);result=await svc.canvas(projectId,tail[1]!)}
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-binding-upgrades'&&tail[3]==='preview'&&method==='POST'){await read('canvas.read','canvases',tail[1]);if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid upgrade preview.');result=await svc.previewCanvasBindingRevisionUpgrade(projectId,tail[1]!,body as never)}
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-binding-upgrades'&&method==='POST'){if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid binding upgrade commit.');result=await write('canvas.write','canvas-binding-upgrade',tail[1]!,service=>service.commitCanvasBindingRevisionUpgrade(projectId,tail[1]!,{...body,actorId:actor.userId,idempotencyKey:key!} as never))}
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-placement'&&method==='POST'){
        const {definitionId,definitionRevision,expectedCanvasRevision,position,reuseLegacyDefinition}=body
        const point=position as {x:number;y:number}|undefined
        if(Object.keys(body).some(field=>!['definitionId','definitionRevision','expectedCanvasRevision','position','reuseLegacyDefinition'].includes(field))||
          typeof definitionId!=='string'||!definitionId||![definitionRevision,expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0)||
          (reuseLegacyDefinition!==undefined&&typeof reuseLegacyDefinition!=='boolean')||
          (position!==undefined&&(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||Math.abs(point.x)>1e6||Math.abs(point.y)>1e6)))
          throw new BusinessApiError(422,'VALIDATION','Workflow 或画布位置无效。')
        const canvasId=tail[1]!
        result=await write('canvas.write','canvas-workflow-placement',canvasId,async(service,repositories,_audit,client)=>{
          await authorization.authorizeProject(client,actor.userId,projectId,'workflow.read',true)
          const operationName='workflow.place',payloadHash=hash(JSON.stringify([actor.userId,canvasId,definitionId,definitionRevision,expectedCanvasRevision,point?.x,point?.y,
            ...(reuseLegacyDefinition?[true]:[])]))
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,operationName,key])])
          const prior=await repositories.journal.findReceipt(projectId,'ServerModeApi',operationName,key!)
          if(prior){
            if(prior.payload_hash!==payloadHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','请求已变更。')
            return prior.result_snapshot
          }
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,'place-image-workflow'])
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,canvasId])
          const {rows:[head]}=await client.query<{revision:number}>(
            'SELECT revision FROM workflow_definitions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL FOR SHARE',[projectId,definitionId])
          if(!head)throw new BusinessApiError(404,'NOT_FOUND','项目中没有此 Workflow。')
          if(head.revision!==definitionRevision)throw new BusinessApiError(409,'REVISION_CONFLICT','Workflow 已更新，请刷新后重试。')
          const definition=await service.workflowDefinition(projectId,definitionId,head.revision)
          const graph=readWorkflowDefinition(definition,registry)
          if(!graph.ok||graph.value.sourceSchemaVersion!==2||!graph.value.definition.nodes.length)
            throw new BusinessApiError(422,'VALIDATION','此 Workflow 无法放到画布。')
          const existing=await service.canvas(projectId,canvasId)
          if(existing.document.revision!==expectedCanvasRevision)
            throw new BusinessApiError(409,'REVISION_CONFLICT','画布已更新，请刷新后重试。')
          const placeDefinition=async()=>{
            let placed=graph.value.definition
            const fixedOutput=placed.nodes.some(node=>node.type==='output.canvas@1')
            if(!fixedOutput)await authorizeWorkflowAssetReferences(client,placed.nodes)
            const bound=existing.objects.some(object=>readWorkflowBinding(object)?.workflowDefinitionId===definitionId)
            if(fixedOutput&&reuseLegacyDefinition&&bound)return {...existing,definitionId}
            if(!(fixedOutput&&reuseLegacyDefinition)&&(fixedOutput||bound)){
              await authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true)
              const baseName=`${placed.name.slice(0,148)} · 副本`
              const {rows}=await client.query<{name:string}>(
                "SELECT payload->>'name' AS name FROM workflow_definitions WHERE project_id=$1 AND archived_at IS NULL AND starts_with(payload->>'name',$2)",[projectId,baseName])
              const names=new Set(rows.map(row=>row.name))
              let name=baseName
              for(let number=2;names.has(name);number++)name=`${baseName} ${number}`
              if(fixedOutput){
                const copied=await copyCanvasOutputWorkflow(service,repositories,client,registry,placed,existing,actor.userId,key!,name,point)
                return {...copied.canvas,definitionId:copied.definition.id}
              }
              const {schemaVersion,nodes,edges,workflowOutputs}=placed
              const copy=await service.saveWorkflowDefinition(projectId,{schemaVersion,nodes,edges,name,...(workflowOutputs?{workflowOutputs}:{})})
              const parsed=readWorkflowDefinition(copy,registry)
              if(!parsed.ok)throw new BusinessApiError(422,'VALIDATION','无法复制此 Workflow。')
              placed=parsed.value.definition
            }
            await placeImageWorkflow(service,client,registry,projectId,placed,canvasId,undefined,expectedCanvasRevision,
              {position:point,reuseLegacyDefinition:reuseLegacyDefinition===true})
            return {...await service.canvas(projectId,canvasId),definitionId:placed.id}
          }
          const saved=await placeDefinition()
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName,actorId:actor.userId,idempotencyKey:key!,payloadHash,resultSnapshot:saved,committedAt:new Date().toISOString()})
          return saved
        })
      }
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-bindings'&&method==='GET'){await read('canvas.read','canvases',tail[1]);result=await svc.listCanvasWorkflowBindings(projectId,tail[1]!,readRole)}
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='POST'){
        result=await write('canvas.write','canvas-binding',tail[1]!,async(service,repositories,_audit,client)=>{
          if(Object.keys(body).some(key=>!['expectedRevision','workflowDefinitionId','definitionRevision','nodeId'].includes(key))||typeof body.expectedRevision!=='number'||typeof body.workflowDefinitionId!=='string'||typeof body.nodeId!=='string'||!Number.isSafeInteger(body.definitionRevision))throw new BusinessApiError(422,'VALIDATION','Workflow binding request is invalid.')
          const canvasId=tail[1]!,objectId=tail[3]!,definitionId=body.workflowDefinitionId,definitionRevision=Number(body.definitionRevision),nodeId=body.nodeId
          const definition=await repositories.workflows.getDefinition(projectId,definitionId,definitionRevision)
          const parsed=definition&&'schemaVersion' in definition&&definition.schemaVersion===2
            ?readWorkflowDefinition(definition,registry):undefined
          if(parsed&&!parsed.ok)throw new BusinessApiError(422,'VALIDATION','Workflow binding definition is invalid.')
          const graph=parsed?.ok?parsed.value.definition:undefined
          const node=graph?.nodes.find(node=>node.id===nodeId&&isCanvasOutputGenerator(node))
          if(node){
            await authorization.authorizeProject(client,actor.userId,projectId,'workflow.read',true)
            await requireProjectCanvasOutput(client,projectId,canvasId)
          }
          const canvas=await service.bindCanvasWorkflowNode(projectId,canvasId,body.expectedRevision,objectId,
            {workflowDefinitionId:definitionId,definitionRevision,nodeId,bindingVersion:1})
          if(graph&&node)await initializeBoundCanvasOutput(new CanvasOutputRepository(client,projectId,canvasId),graph,node,objectId)
          return canvas
        })
      }
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='DELETE'){
        result=await write('canvas.write','canvas-binding',tail[1]!,async service=>{
          if(Object.keys(body).some(key=>key!=='expectedRevision')||typeof body.expectedRevision!=='number')throw new BusinessApiError(422,'VALIDATION','Workflow unbinding request is invalid.')
          return service.unbindCanvasWorkflowNode(projectId,tail[1]!,body.expectedRevision,tail[3]!)
        })
      }
      else if(tail[0]==='canvases'&&tail.length===5&&tail[2]==='objects'&&(tail[4]==='remove-background'||tail[4]==='text-to-image')&&method==='POST'){
        const canvasId=tail[1]!,objectId=tail[3]!,expectedRevision=Number(body.expectedRevision)
        const textToImage=tail[4]==='text-to-image'
        const kind=textToImage?'text-image':'background'
        const operationLabel=textToImage?'文本转图片':'去背景'
        const resourceType=textToImage?'canvas-text-to-image':'canvas-remove-background'
        await read('canvas.write','canvases',canvasId)
        if(Object.keys(body).some(field=>field!=='expectedRevision')||!Number.isSafeInteger(body.expectedRevision)||expectedRevision<1)throw new BusinessApiError(422,'VALIDATION','画布版本无效。')
        if(!storage)throw new BusinessApiError(503,'STORAGE_UNAVAILABLE','图片存储暂不可用。')
        const loadTarget=async(service:ServerModeService)=>{
          const canvas=await service.canvas(projectId,canvasId)
          if(canvas.document.revision!==expectedRevision)throw new BusinessApiError(409,'CANVAS_REVISION_CONFLICT','画布已更新，请刷新后重试。')
          const target=canvas.objects.find(object=>object.id===objectId)
          const content=target?.content
          if(!target||!content||typeof content!=='object'||Array.isArray(content))throw new BusinessApiError(404,'NOT_FOUND','图层已不存在。')
          const layers=new Map(canvas.objects.map(object=>[object.id,object.content]))
          const visited=new Set<string>()
          let layer=content
          while(true){
            if(layer.locked===true)throw new BusinessApiError(409,'LAYER_LOCKED','图层已锁定。')
            if(typeof layer.parentId!=='string'||visited.has(layer.parentId))break
            visited.add(layer.parentId)
            const parent=layers.get(layer.parentId)
            if(!parent||typeof parent!=='object'||Array.isArray(parent))break
            layer=parent
          }
          const prompt=typeof content.text==='string'?content.text.trim():''
          if(textToImage&&(target.kind!=='text'||!prompt||prompt.length>12000||content.workflowBinding||isCanvasGenerationNode(content)))
            throw new BusinessApiError(422,'VALIDATION','请选择未绑定工作流且包含有效文本的图层。')
          return {target,content,prompt,objectIds:canvas.document.objectIds}
        }
        const operation={projectId,actorId:actor.userId,canvasId,objectId,revision:expectedRevision,key:key!,kind} as const
        // Commit the claim before any provider I/O, under the same session and project checks as other writes.
        const claim=await write('canvas.write',`${resourceType}-claim`,objectId,async(service,repositories,_audit,client)=>{
          const claimed=await claimCanvasModelOperation(client,repositories.journal,operation)
          if(claimed.kind==='claimed')await loadTarget(service)
          return claimed
        })
        if(claim.kind==='conflict')throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT',`该请求标识已用于不同的${operationLabel}操作。`)
        if(claim.kind==='unresolved')throw new BusinessApiError(409,'MODEL_OPERATION_FINAL',`该版本的${operationLabel}请求已登记，请刷新画布查看结果。`)
        if(claim.kind==='replay'){
          await storage.markGeneratedCommitted(projectId,claim.materialId).catch(()=>{})
          result=claim.snapshot
        }else{
          const invocationId=claim.id
          let dispatched=false
          let edited:Awaited<ReturnType<TokenBoxAdapter['image']>>|undefined
          try{
            const {content,prompt}=await loadTarget(svc)
            const source=content.material
            let reference:Awaited<ReturnType<StorageService['readImage']>>|undefined
            let sourceMaterialId:string|undefined
            if(!textToImage){
              if(!source||typeof source!=='object'||Array.isArray(source)||typeof source.id!=='string')
                throw new BusinessApiError(422,'VALIDATION','请选择已保存的图片图层。')
              sourceMaterialId=source.id
              const client=await pool.connect()
              try{reference=await storage.readImage(client,projectId,sourceMaterialId)}finally{client.release()}
            }
            edited=await adapter.image({projectId,taskId:requestId,invocationId,source:textToImage?'canvas.textToImage':'canvas.removeBackground',reference,
              beforeDispatch:async()=>{
                await withTransaction(pool,async({client})=>{
                  await identity.lockActiveSession(client,session)
                  await authorization.authorizeProject(client,actor.userId,projectId,'canvas.write',true)
                  const dispatchService=new ServerModeService(createPostgresRepositories(pool,{client}),registry)
                  await loadTarget(dispatchService)
                })
                dispatched=true
              },
              prompt:textToImage?prompt:'Remove only the background. Preserve the subject, framing, aspect ratio, and details. Return a PNG with a real transparent alpha channel. Do not draw a checkerboard or a solid background.'})
            const image=sharp(edited.bytes,{limitInputPixels:16_777_216,failOn:'warning'})
            if(!textToImage){
              const metadata=await image.metadata()
              if(!metadata.hasAlpha)throw new Error('Missing alpha channel')
              const {channels}=await image.stats()
              if(channels.at(-1)!.min>=255||channels.at(-1)!.max===0)throw new Error('Missing transparent background or subject')
            }
            const bytes=await image.png().toBuffer()
            const modelResult=edited
            const saved=await write('canvas.write',resourceType,objectId,async(service,repositories,_audit,client)=>{
              const {target,content,objectIds}=await loadTarget(service)
              const material=await storage.saveGenerated(client,{projectId,fileName:textToImage?'text-to-image.png':'background-removed.png',mediaType:'image/png',bytes,
                source:{operation:tail[4],requestId,...(sourceMaterialId?{sourceMaterialId}:{})},owner:{type:'canvas_object',id:objectId}})
              const ref={id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false}
              const nextContent=textToImage?{...Object.fromEntries(Object.entries(content).filter(([field])=>!field.startsWith('text'))),
                imageFillMode:'fit',material:ref}:{...content,transparentImageMaterialId:material.materialId,material:ref}
              const canvas=await service.applyCanvas(projectId,canvasId,expectedRevision,{upsert:[{...target,
                kind:textToImage?'image':target.kind,content:nextContent}],deleteIds:[],objectIds:textToImage?objectIds:undefined})
              await finishCanvasModelOperation(client,projectId,invocationId,'succeeded',{model:modelResult.modelId,
                requestId:modelResult.requestId,usage:modelResult.usage,materialId:material.materialId},kind)
              await recordCanvasModelResult(repositories.journal,operation,claim.payloadHash,canvas)
              return {canvas,materialId:material.materialId}
            })
            await storage.markGeneratedCommitted(projectId,saved.materialId).catch(()=>{})
            result=saved.canvas
          }catch(error){
            const providerError=error instanceof ModelProviderError?error:undefined
            const blocked=providerError?.kind==='disabled'||providerError?.kind==='overloaded'
            const knownUnsent=!dispatched||blocked||providerError?.kind==='not_configured'
            const state=knownUnsent?'not_dispatched':edited||isModelOutcomeUnknown(error)?'outcome_unknown':'failed'
            await withTransaction(pool,({client})=>finishCanvasModelOperation(client,projectId,invocationId,state,{
              model:edited?.modelId??providerError?.modelId??null,
              requestId:edited?.requestId??providerError?.requestId??null,
              usage:edited?.usage??providerError?.usage??null,
              errorCode:providerError?.kind??'canvas_result_unavailable',
            },kind)).catch(()=>{/* A durable pending claim still prevents another dispatch. */})
            if(blocked)throw new BusinessApiError(providerError.kind==='overloaded'?429:503,
              providerError.kind==='overloaded'?'MODEL_CONCURRENCY_LIMIT':'MODEL_CALLS_DISABLED','AI 模型调用当前不可用。')
            if(!dispatched)throw error
            if(state==='outcome_unknown')throw new BusinessApiError(409,'MODEL_OUTCOME_UNKNOWN',`${operationLabel}结果暂无法确认，请刷新画布查看。`)
            if(textToImage)throw new BusinessApiError(502,'TEXT_IMAGE_FAILED','未能生成图片，原文本未修改。')
            throw new BusinessApiError(502,'BACKGROUND_REMOVAL_FAILED','未能生成带透明背景的图片。')
          }
        }
      }
      else if(tail[0]==='canvases'&&tail.length===2&&method==='PATCH'){
        result=await write('canvas.write','canvas',tail[1]!,async(service,repos,_audit,client)=>{
          const canvasId=tail[1]!
          const receiptKey=JSON.stringify([actor.userId,canvasId,key])
          const mixed=body.planEdit!==undefined
          if(mixed)await authorization.authorizeProject(client,actor.userId,projectId,'production-plan.write',true)
          const payloadHash=hash(stable(body))
          // Draft creation and image insertion share a project lock. Other canvases only serialize duplicate commands.
          const lock=canvasId===projectId?'canvas-draft:'+projectId:'canvas-patch:'+JSON.stringify([projectId,receiptKey])
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[lock])
          const prior=await repos.journal.findReceipt(projectId,'CanvasDraft','patch',receiptKey)
          if(prior){
            // Previously committed draft and plan receipts hashed the original JSON field order.
            if(prior.payload_hash!==payloadHash&&prior.payload_hash!==hash(JSON.stringify(body)))throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','保存命令已用于其他编辑。')
            return prior.result_snapshot
          }
          const deletion=Array.isArray(body.deleteIds)?body.deleteIds.filter(value=>typeof value==='string') as string[]:[]
          if(Array.isArray(body.deleteIds)&&deletion.length!==body.deleteIds.length)throw new BusinessApiError(422,'VALIDATION','Canvas delete IDs are invalid.')
          for(const object of Array.isArray(body.upsert)?body.upsert as Record<string,unknown>[]:[]){
            if(object.id&&!(await authorization.authorizeCanvasObjectUpsert(client,projectId,tail[1]!,String(object.id))))throw new BusinessApiError(404,'NOT_FOUND','Canvas object not found in this project.')
            const content=object.content
            if(content&&typeof content==='object'&&'artifactReference'in content){
              const ref=readArtifactMessageReference(content)
              if(!ref||object.kind!=='text'||'text'in content)throw new BusinessApiError(422,'VALIDATION','画布文本引用无效。')
              const linked=await client.query(`SELECT 1 FROM agent_messages m JOIN agent_conversations c
                ON c.project_id=m.project_id AND c.id=m.conversation_id
                WHERE m.project_id=$1 AND c.canvas_id=$2 AND c.id=$3 AND m.id=$4 AND m.role='assistant' AND c.deleted_at IS NULL`,
                [projectId,tail[1],ref.conversationId,ref.messageId])
              if(!linked.rowCount){
                const existing=await client.query(`SELECT 1 FROM canvas_objects WHERE project_id=$1 AND document_id=$2 AND id=$3
                  AND payload->'content'->'artifactReference'=$4::jsonb`,[projectId,tail[1],object.id,JSON.stringify(ref)])
                if(!existing.rowCount)throw new BusinessApiError(404,'NOT_FOUND','引用正文不可用。')
              }
            }
            for(const reference of Array.isArray(object.references)?object.references as Record<string,unknown>[]:[]){
              if(typeof reference.assetId==='string'&&!await authorization.authorizeResource(client,projectId,'assets',reference.assetId))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
              if(typeof reference.versionId==='string'&&(!await authorization.authorizeResource(client,projectId,'asset_versions',reference.versionId,String(reference.assetId??''))))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
              if(typeof reference.objectId==='string'&&!await authorization.authorizeCanvasObjectUpsert(client,projectId,tail[1]!,reference.objectId))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
            }
          }
          for(const objectId of deletion)if(!(await authorization.authorizeCanvasObjectUpsert(client,projectId,tail[1]!,objectId)))throw new BusinessApiError(404,'NOT_FOUND','Canvas object not found in this project.')
          const planInverse=mixed?await editCanvasPlans(client,repos,projectId,tail[1]!,actor.userId,key!,body.planEdit):undefined
          const canvas=await service.applyCanvas(projectId,tail[1]!,Number(body.expectedRevision),{upsert:body.upsert,deleteIds:deletion,objectIds:body.objectIds})
          const saved={...canvas,...(planInverse?{planInverse}:{})}
          await repos.journal.recordReceipt(projectId,{id:randomUUID(),service:'CanvasDraft',operationName:'patch',
            idempotencyKey:receiptKey,payloadHash,actorId:actor.userId,resultSnapshot:saved,committedAt:new Date().toISOString()})
          return saved
        })
      }
      else if(tail[0]==='assets'&&tail[1]==='summary'&&tail.length===2&&method==='GET'){
        await read('asset.read')
        result=await svc.projectAssetSummary(projectId,4)
      }
      else if(tail[0]==='assets'&&tail.length===1&&method==='GET'){
        await read('asset.read')
        const params=new URL(request.url||path,'http://localhost').searchParams
        const page=await svc.listActiveAssetPage(projectId,pageCursor(params),pageLimit(params),assetQuery(params))
        result=params.has('paged')||!params.has('limit')&&!params.has('cursor')?{...page,assets:page.items}:page
      }
      else if(tail[0]==='assets'&&tail.length===1&&method==='POST'){
        const source=body.source&&typeof body.source==='object'&&!Array.isArray(body.source)?body.source as Record<string,unknown>:{kind:'manual'}
        const specification=body.specification&&typeof body.specification==='object'&&!Array.isArray(body.specification)?body.specification as Record<string,unknown>:{}
        const requestInput={name:body.name,type:body.type??'generated',description:body.description,tags:body.tags,materialId:body.materialId,source,specification,changeNote:body.changeNote??'Asset created'}
        const inputHash=hash(JSON.stringify(requestInput))
        result=await write('asset.write','asset-create',null,async(service,repositories,_audit,client)=>{
          const prior=await repositories.journal.findReceipt(projectId,'ServerModeApi','asset.create',key!)
          if(prior){if(prior.payload_hash!==inputHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return prior.result_snapshot}
          if(typeof requestInput.materialId!=='string'||typeof requestInput.name!=='string'||!requestInput.name.trim())throw new BusinessApiError(422,'VALIDATION','Asset name and project Material ID are required.')
          if(requestInput.type!==undefined&&typeof requestInput.type!=='string'||requestInput.description!==undefined&&typeof requestInput.description!=='string'||requestInput.tags!==undefined&&(!Array.isArray(requestInput.tags)||requestInput.tags.some(tag=>typeof tag!=='string'))||typeof requestInput.changeNote!=='string'||!['manual','task'].includes(String(source.kind)))throw new BusinessApiError(422,'VALIDATION','Asset metadata or source is invalid.')
          const material=(await storageRequired(storage).get(client,projectId,requestInput.materialId)).material
          const target:Record<string,unknown>=specification.target&&typeof specification.target==='object'&&!Array.isArray(specification.target)?specification.target as Record<string,unknown>:{}
          const spec={usage:specification.usage,visualStyle:specification.visualStyle,target:{width:target.width,height:target.height,format:target.format,engine:target.engine},constraints:specification.constraints,referenceAssetIds:specification.referenceAssetIds}
          const validDimension=(value:unknown)=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>0
          if(typeof spec.usage!=='string'||typeof spec.visualStyle!=='string'||!validDimension(target.width)||!validDimension(target.height)||!(target.format===null||typeof target.format==='string')||!(target.engine===null||typeof target.engine==='string')||!Array.isArray(spec.constraints)||spec.constraints.some(item=>typeof item!=='string')||!Array.isArray(spec.referenceAssetIds))throw new BusinessApiError(422,'VALIDATION','Asset specification is invalid.')
          for(const referenceId of spec.referenceAssetIds)if(typeof referenceId!=='string'||!await authorization.authorizeResource(client,projectId,'assets',referenceId))throw new BusinessApiError(404,'NOT_FOUND','Referenced Asset not found in this project.')
          let safeSource:Record<string,unknown>={kind:'manual'}
          if(source.kind==='task'){
            if(typeof source.taskId!=='string'||typeof source.taskRunId!=='string'||!await authorization.authorizeResource(client,projectId,'tasks',source.taskId))throw new BusinessApiError(404,'NOT_FOUND','Task source not found in this project.')
            const run=await client.query('SELECT 1 FROM task_runs WHERE project_id=$1 AND task_id=$2 AND id=$3',[projectId,source.taskId,source.taskRunId]);if(!run.rowCount)throw new BusinessApiError(404,'NOT_FOUND','TaskRun source not found in this project.')
            safeSource={kind:'task',taskId:source.taskId,taskRunId:source.taskRunId}
          }
          const created=await service.createAsset(projectId,{name:requestInput.name,type:String(requestInput.type),...(typeof requestInput.description==='string'?{description:requestInput.description}:{}),...(Array.isArray(requestInput.tags)?{tags:requestInput.tags.filter((tag):tag is string=>typeof tag==='string')}:{}),material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:safeSource,specification:spec as never,changeNote:String(requestInput.changeNote)})
          await storageRequired(storage).linkVersion(client,projectId,created.asset.id,created.version.id,material.materialId)
          const output={...created,material}
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'asset.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:inputHash,resultSnapshot:output,committedAt:new Date().toISOString()})
          return output
        });status=201
      }
      else if(tail[0]==='assets'&&tail.length===2&&method==='GET'){await read('asset.read','assets',tail[1]);result=await svc.asset(projectId,tail[1]!)}
      else if(tail[0]==='assets'&&tail[2]==='versions'&&method==='POST'&&(tail.length===3||tail.length===4&&tail[3]==='material-set')){
        const replaceMaterials=tail[3]==='material-set'
        const source=body.source&&typeof body.source==='object'&&!Array.isArray(body.source)?body.source as Record<string,unknown>:{kind:'manual'}
        const requestInput={expectedRevision:body.expectedRevision,materialId:body.materialId,source,changeNote:body.changeNote,...(replaceMaterials?{materialIds:body.materialIds}:{})}
        const inputHash=hash(JSON.stringify({assetId:tail[1],...requestInput}))
        result=await write('asset.write','asset-version-create',tail[1]!,async(service,repositories,_audit,client)=>{
          const prior=await repositories.journal.findReceipt(projectId,'ServerModeApi','asset.append-version',key!)
          if(prior){if(prior.payload_hash!==inputHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return prior.result_snapshot}
          if(!Number.isInteger(requestInput.expectedRevision)||typeof requestInput.materialId!=='string'||!requestInput.materialId||typeof requestInput.changeNote!=='string'||!requestInput.changeNote.trim()||requestInput.changeNote.length>500||!['manual','task'].includes(String(source.kind)))throw new BusinessApiError(422,'VALIDATION','AssetVersion input is invalid.')
          const materialIds=requestInput.materialIds
          if(replaceMaterials&&(!Array.isArray(materialIds)||materialIds.length<1||materialIds.length>100||materialIds[0]!==requestInput.materialId||materialIds.some(id=>typeof id!=='string'||!id)||new Set(materialIds).size!==materialIds.length))throw new BusinessApiError(422,'VALIDATION','Invalid version material list.')
          const material=(await storageRequired(storage).get(client,projectId,requestInput.materialId)).material
          let safeSource:Record<string,unknown>={kind:'manual'}
          if(source.kind==='task'){
            if(typeof source.taskId!=='string'||typeof source.taskRunId!=='string'||!await authorization.authorizeResource(client,projectId,'tasks',source.taskId))throw new BusinessApiError(404,'NOT_FOUND','Task source not found in this project.')
            const run=await client.query('SELECT 1 FROM task_runs WHERE project_id=$1 AND task_id=$2 AND id=$3',[projectId,source.taskId,source.taskRunId]);if(!run.rowCount)throw new BusinessApiError(404,'NOT_FOUND','TaskRun source not found in this project.')
            safeSource={kind:'task',taskId:source.taskId,taskRunId:source.taskRunId}
          }
          const created=await service.appendAssetVersion(projectId,tail[1]!,Number(requestInput.expectedRevision),{material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:safeSource as import('../../../src/infrastructure/repository/domain.ts').AssetVersion['source'],changeNote:requestInput.changeNote})
          const reference=await storageRequired(storage).linkVersion(client,projectId,tail[1]!,created.version.id,material.materialId),output={...created,material,reference}
          for(const materialId of (materialIds as string[]|undefined)?.slice(1)??[]){
            await storageRequired(storage).linkVersion(client,projectId,tail[1]!,created.version.id,materialId)
          }
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'asset.append-version',actorId:actor.userId,idempotencyKey:key!,payloadHash:inputHash,resultSnapshot:output,committedAt:new Date().toISOString()})
          return output
        });status=201
      }
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='versions'&&method==='GET'){await read('asset.read','assets',tail[1]);result={versions:(await svc.asset(projectId,tail[1]!)).versions}}
      else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='select'&&method==='POST'){
        const requestInput={expectedRevision:Number(body.expectedRevision),canvasId:String(body.canvasId??''),groupId:String(body.groupId??''),direction:String(body.direction??'')}
        result=await write('asset.write','asset-version-select',tail[1]!,async(service,_repositories,_audit,client)=>{
          if(!await authorization.authorizeProject(client,actor.userId,projectId,'canvas.write',true))throw new BusinessApiError(404,'NOT_FOUND','Canvas not found.')
          if(!requestInput.canvasId||!requestInput.groupId||!['front','front_right','right','back_right','back','back_left','left','front_left'].includes(requestInput.direction))throw new BusinessApiError(422,'VALIDATION','Direction selection input is invalid.')
          const canvas=await service.canvas(projectId,requestInput.canvasId),group=canvas.objects.find(item=>item.id===requestInput.groupId)
          const groupContent=group?.content&&typeof group.content==='object'&&!Array.isArray(group.content)?group.content as Record<string,unknown>:{}
          const preview=groupContent.characterPreview&&typeof groupContent.characterPreview==='object'&&!Array.isArray(groupContent.characterPreview)?groupContent.characterPreview as Record<string,unknown>:{}
          const candidateLists=preview.candidates&&typeof preview.candidates==='object'&&!Array.isArray(preview.candidates)?preview.candidates as Record<string,unknown[]>:{}
          const list=Array.isArray(candidateLists[requestInput.direction])?candidateLists[requestInput.direction] as Array<Record<string,unknown>>:[]
          const candidate=list.find(item=>item.version_id===tail[3]&&item.direction===requestInput.direction)
          if(!group||preview.output_asset_id!==tail[1]||!candidate||typeof candidate.direction_material_id!=='string')throw new BusinessApiError(404,'NOT_FOUND','Candidate version is unavailable for this Canvas direction.')
          const {material}=await storageRequired(storage).get(client,projectId,candidate.direction_material_id)
          const child=canvas.objects.find(item=>{
            const content=item.content&&typeof item.content==='object'&&!Array.isArray(item.content)?item.content as Record<string,unknown>:{}
            return content.parentId===requestInput.groupId&&content.characterDirection===requestInput.direction
          })
          if(!child)throw new BusinessApiError(404,'NOT_FOUND','Canvas direction layer was not found.')
          await service.selectAssetVersion(projectId,tail[1]!,requestInput.expectedRevision,tail[3]!)
          const childContent=child.content&&typeof child.content==='object'&&!Array.isArray(child.content)?child.content as Record<string,unknown>:{}
          const adoptedList=list.map(item=>({...item,adopted:item.version_id===tail[3]}))
          candidateLists[requestInput.direction]=adoptedList
          const baseline=preview.baseline_report&&typeof preview.baseline_report==='object'&&!Array.isArray(preview.baseline_report)?preview.baseline_report as Record<string,unknown>:{}
          const selectedReport=candidate.baseline===true?baseline:candidate
          const updatedPreview={...preview,candidates:candidateLists,output_version_id:tail[3],
            consistency_report:selectedReport.consistency_report??preview.consistency_report,
            checks:selectedReport.checks??preview.checks,issues:selectedReport.issues??preview.issues}
          const updatedChild={...child,references:[{assetId:tail[1],versionId:tail[3]}],content:{...childContent,material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},characterReviewStatus:candidate.status,
            characterKeypoints:candidate.keypoints??childContent.characterKeypoints,characterNormalizedBounds:candidate.normalized_bounds??childContent.characterNormalizedBounds,characterModelChecks:candidate.model_checks??childContent.characterModelChecks}}
          const updatedGroup={...group,content:{...groupContent,characterPreview:updatedPreview}}
          const saved=await service.applyCanvas(projectId,requestInput.canvasId,canvas.document.revision,{upsert:[updatedChild,updatedGroup],deleteIds:[]})
          return{assetId:tail[1],versionId:tail[3],direction:requestInput.direction,canvasRevision:saved.document.revision}
        })
      }
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='history'&&method==='GET'){await read('asset.read','assets',tail[1]);result={asset:(await svc.asset(projectId,tail[1]!)).asset,versions:(await svc.asset(projectId,tail[1]!)).versions}}
      else if(tail[0]==='assets'&&tail.length===4&&tail[2]==='versions'&&method==='GET'){await read('asset.read','assets',tail[1]);if(!await authorization.authorizeResource(authorizationDb,projectId,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.');result={version:await svc.assetVersion(projectId,tail[1]!,tail[3]!)} }
      else if(tail[0]==='assets'&&tail.length===2&&method==='PATCH')result=await write('asset.write','asset',tail[1]!,service=>service.updateAssetMetadata(projectId,tail[1]!,Number(body.expectedRevision),body))
      else if(tail[0]==='assets'&&tail.length===2&&method==='DELETE')result=await write('asset.delete','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),true))
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='restore'&&method==='POST')result=await write('asset.write','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),false))
      else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='GET'){
        await read('asset.read','assets',tail[1]);if(!await authorization.authorizeResource(authorizationDb,projectId,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
        result={materials:await StorageService.versionMaterials(readTransaction!,projectId,tail[3]!)}
      }
      else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='POST'){
        result=await write('asset.write','asset-version-material',tail[3]!,async(_service,_repositories,_audit,client)=>{
          if(!await authorization.authorizeResource(client,projectId,'assets',tail[1]!)||!await authorization.authorizeResource(client,projectId,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
          return storageRequired(storage).linkVersion(client,projectId,tail[1]!,tail[3]!,String(body.materialId??''))
        });status=201
      }
      else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===2&&method==='POST'){
        const upload=await write('asset.write','storage-upload',null,async(_service,_repositories,_audit,client)=>storageRequired(storage).createUpload(client,{fileName:body.fileName,mediaType:body.mediaType,sizeBytes:body.sizeBytes},projectId,actor.userId,key!))
        result={uploadId:upload.session.id,expiresAt:upload.session.expires_at,...(upload.material?{}:{uploadUrl:await storageRequired(storage).createUploadUrl(upload.session)}),headers:{'Content-Type':upload.session.declared_media_type,'If-None-Match':'*'},material:upload.material};status=upload.material?200:201
      }
      else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===2&&method==='GET'){
        await read('asset.write');result={uploads:await storageRequired(storage).listUploads(readTransaction!,projectId,actor.userId)}
      }
      else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='retry'&&method==='POST'){
        result=await write('asset.write','storage-upload-retry',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).retryUploadUrl(client,projectId,tail[2]!,actor.userId))
      }
      else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='complete'&&method==='POST'){
        const begin=await write('asset.write','storage-upload-complete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).beginComplete(client,projectId,tail[2]!))
        if(begin.existing){result={material:begin.existing};status=200}
        else {
          try {
            const material=await write('asset.write','storage-upload-complete',tail[2]!,async(_service,_repositories,_audit,client)=>{
              const service=storageRequired(storage)
              const check=await service.verifyAndPromote(begin.row)
              return service.finishComplete(client,projectId,tail[2]!,check)
            })
            try{await storageProvider!.delete(begin.row.staging_key);await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).finishCleanup(client,projectId,tail[2]!,actor.userId))}catch{/* completed metadata remains authoritative; cleanup can be retried explicitly */}
            result={material};status=201
          } catch(error) {
            if(error instanceof StorageError&&[422,404].includes(error.status)) {
              try{await storageProvider!.delete(begin.row.staging_key);if(begin.row.final_key)await storageProvider!.delete(begin.row.final_key)}catch{/* cancelled sessions can be retried */}
              try{await write('asset.write','storage-upload-cancel',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).cancelUpload(client,projectId,tail[2]!,actor.userId))}catch{/* preserve the verification error */}
            }
            throw error
          }
        }
      }
      else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===3&&method==='DELETE'){
        const keys=await write('asset.write','storage-upload-cancel',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).cancelUpload(client,projectId,tail[2]!,actor.userId))
        for(const storageKey of keys.split('\n'))if(storageKey)await storageProvider!.delete(storageKey)
        await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).finishCleanup(client,projectId,tail[2]!,actor.userId))
        result={cancelled:true}
      }
      else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='cleanup'&&method==='POST'){
        const cleanup=await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).beginCleanup(client,projectId,tail[2]!,actor.userId))
        for(const storageKey of cleanup.keys)await storageProvider!.delete(storageKey)
        await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).finishCleanup(client,projectId,tail[2]!,actor.userId))
        result={cleaned:true}
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===2&&method==='GET'){
        await read('asset.read')
        const params=new URL(request.url||path,'http://localhost').searchParams
        const page=await storageRequired(storage).listMaterialsPage(readTransaction!,projectId,pageCursor(params),pageLimit(params))
        result=params.has('limit')||params.has('cursor')?page:{...page,materials:page.items}
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='GET'){
        await read('asset.read');result={material:(await storageRequired(storage).get(readTransaction!,projectId,tail[2]!)).material}
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===4&&['download','preview'].includes(tail[3]!)&&method==='GET'){
        await read('asset.read')
        const params=new URL(request.url||path,'http://localhost').searchParams,requested=params.get('variant')
        if(tail[3]==='preview'&&requested!==null){
          if(!['thumbnail','preview','original'].includes(requested))throw new BusinessApiError(422,'VALIDATION','图片资源规格无效。')
          result=await storageRequired(storage).imageResource(readTransaction!,projectId,tail[2]!,requested as 'thumbnail'|'preview'|'original')
        }else{
          const link=await storageRequired(storage).signedUrl(readTransaction!,projectId,tail[2]!,tail[3]==='preview')
          result={...link,expiresAt:new Date(Date.now()+link.expiresIn*1000).toISOString()}
        }
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='DELETE'){
        const job=await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).beginDelete(client,projectId,tail[2]!))
        try{await storageProvider!.delete(job.storageKey);for(const key of job.derivativeStorageKeys)await storageProvider!.delete(key);await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).finishDelete(client,projectId,tail[2]!,job.jobId));result={deleted:true}}
        catch{try{await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).failDelete(client,projectId,tail[2]!,job.jobId))}catch{/* pending job remains recoverable */}throw new BusinessApiError(503,'DELETE_PENDING','Object deletion is pending and can be retried.',true)}
      }
      else if(tail[0]==='agent-models'&&tail.length===1&&method==='GET'){
        await read('agent.read')
        result=agentModels()
      }
      else if(tail[0]==='conversations'&&method==='GET'&&tail.length<=2){
        await read('agent.read')
        const conversations=new ConversationRepository(authorizationDb)
        if(tail.length===1){
          const before=new URL(request.url||path,'http://localhost').searchParams.get('cursor')??undefined
          if(before!==undefined&&(!before||before.length>160))throw new BusinessApiError(400,'INVALID_CURSOR','Invalid conversation cursor.')
          result=await conversations.list(projectId,before)
        }else{
          const detail=await conversations.detail(projectId,tail[1]!)
          if(!detail)throw new BusinessApiError(404,'NOT_FOUND','Conversation not found.')
          result={...detail,runs:await Promise.all(detail.runs.map(async run=>{
            const row=run as {id:string}
            return {...row,recovery:await recoveryForRun(authorizationDb,projectId,row.id)}
          }))}
        }
      }
      else if(tail[0]==='conversations'&&tail.length===4&&['rerun','continue'].includes(tail[2]!)&&method==='POST'){
        if(body.directSkill!==undefined)throw new BusinessApiError(422,'VALIDATION','恢复任务沿用原始资产工具参数。')
        await authorization.authorizeProject(pool,actor.userId,projectId,'agent.execute')
        const {rows:[original]}=await pool.query<{content:string}>(`
          SELECT m.content FROM agent_conversation_runs r JOIN agent_messages m ON m.id=r.message_id
          WHERE r.project_id=$1 AND r.conversation_id=$2 AND r.task_run_id=$3`,[projectId,tail[1]!,tail[3]!])
        if(!original)throw new BusinessApiError(404,'NOT_FOUND','原始执行不存在。')
        result=await new DirectorService(pool,identity).submit({projectId,conversationId:tail[1]!,...(tail[2]==='continue'?{continueFrom:tail[3]!}:{rerunId:tail[3]!}),prompt:original.content,actorId:actor.userId,session,key:key!,requestId})
        status=202
      }
      else if(tail[0]==='conversations'&&tail.length===2&&(method==='PATCH'||method==='DELETE')){
        const id=tail[1]!,title=method==='PATCH'&&typeof body.title==='string'?body.title.trim():null
        if(method==='PATCH'&&(!title||title.length>80||/[\r\n]/.test(title)))
          throw new BusinessApiError(422,'VALIDATION','会话名称须为 1–80 个字符，且为单行。')
        result=await write('agent.execute','agent-conversation',id,async(_service,_repositories,_audit,client)=>{
          if(!await new ConversationRepository(client).updateHistory(projectId,id,title))
            throw new BusinessApiError(404,'NOT_FOUND','对话不存在。')
          return {id}
        })
      }
      else if(tail[0]==='conversations'&&tail[2]==='context-proposals'&&tail.length===4&&method==='POST'){
        const conversationId=tail[1]!,proposalRunId=tail[3]!,action=body.action
        if(!conversationId||!proposalRunId||action!=='confirm'&&action!=='cancel')throw new BusinessApiError(422,'VALIDATION','上下文草稿操作无效。')
        const authorizationAction=action==='confirm'?'project.settings.write':'agent.execute'
        result=await write(authorizationAction,'project-context-proposal',proposalRunId,async(service,_repositories,_audit,client)=>{
          const conversations=new ConversationRepository(client),conversation=await conversations.get(projectId,conversationId,true)
          if(!conversation)throw new BusinessApiError(404,'NOT_FOUND','对话不存在。')
          const linked=await client.query('SELECT 1 FROM agent_conversation_runs WHERE project_id=$1 AND conversation_id=$2 AND task_run_id=$3',[projectId,conversationId,proposalRunId])
          if(!linked.rowCount)throw new BusinessApiError(404,'NOT_FOUND','上下文草稿不存在。')
          const messages=await conversations.messages(projectId,conversationId)
          const proposalMessage=messages.find(message=>message.role==='assistant'&&parseProjectContextProposal(message.content)?.proposal.proposalRunId===proposalRunId)
          const parsedProposal=proposalMessage?parseProjectContextProposal(proposalMessage.content):null
          if(!parsedProposal)throw new BusinessApiError(404,'NOT_FOUND','上下文草稿不存在。')
          const existingResolution=messages.map(message=>parseProjectContextProposalResolution(message.content)?.resolution)
            .find(resolution=>resolution?.proposalRunId===proposalRunId)
          if(existingResolution){
            if(existingResolution.status==='stale'&&action==='confirm')return {status:existingResolution.status,projectRevision:existingResolution.projectRevision}
            if(existingResolution.status!==(action==='confirm'?'applied':'cancelled'))
              throw new BusinessApiError(409,'CONTEXT_PROPOSAL_RESOLVED','这份上下文草稿已处理。')
            return {status:existingResolution.status,projectRevision:existingResolution.projectRevision}
          }
          await conversations.append(projectId,conversationId,'user','prompt',action==='confirm'?'确认替换这份项目上下文草稿。':'取消这份项目上下文草稿。')
          let projectRevision:number|undefined
          if(action==='confirm'){
            const current=await service.project(projectId)
            const markStale=async()=>{
              const resolution={version:1 as const,proposalRunId,status:'stale' as const,projectRevision:current.project.revision}
              const message='项目上下文已变化，这份草稿已失效。请重新生成后再确认。'
              await conversations.append(projectId,conversationId,'assistant','reply',serializeProjectContextProposalResolution(message,resolution))
              return {status:resolution.status,projectRevision:resolution.projectRevision}
            }
            if(current.project.revision!==parsedProposal.proposal.baseProjectRevision)return markStale()
            const next={description:current.context.description,visualStyle:current.context.visualStyle,constraints:[...current.context.constraints]}
            for(const change of parsedProposal.proposal.changes){
              if(!isDeepStrictEqual(current.context[change.field],change.before))return markStale()
              if(change.field==='constraints')next.constraints=[...change.after as string[]]
              else next[change.field]=change.after as string
            }
            const saved=await service.updateProject(projectId,parsedProposal.proposal.baseProjectRevision,{name:current.project.name,...next})
            projectRevision=saved.project.revision
          }
          const resolution={version:1 as const,proposalRunId,status:action==='confirm'?'applied' as const:'cancelled' as const,...(projectRevision?{projectRevision}:{})}
          const message=action==='confirm'?'已将草稿写回项目上下文。':'已取消这次上下文替换。'
          await conversations.append(projectId,conversationId,'assistant','reply',serializeProjectContextProposalResolution(message,resolution))
          return {status:resolution.status,projectRevision}
        })
      }
      else if(tail[0]==='conversations'&&method==='POST'&&(tail.length===1||tail.length===3&&tail[2]==='messages')){
        if(process.env.FORGE_AGENT_RUNTIME_ENABLED==='false'&&config.environment!=='test')throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true)
        if(body.directSkill!==undefined && Object.keys(body).some(key=>!['directSkill','canvasId','prompt','imageCount'].includes(key)))
          throw new BusinessApiError(422,'VALIDATION','资产工具需单独提交。')
        result=await new DirectorService(pool,identity).submit({projectId,conversationId:tail[1],canvasId:body.canvasId,
          directSkill:body.directSkill,prompt:body.prompt,productionTask:body.productionTask,productionSource:body.productionSource,imageCount:body.imageCount,generationType:body.generationType,modelId:body.modelId,referenceObjectId:body.referenceObjectId,referenceMaterialId:body.referenceMaterialId,contextObjectId:body.contextObjectId,quotedReplyId:body.quotedReplyId,aspectRatio:body.aspectRatio,imageSize:body.imageSize,output:body.output,actorId:actor.userId,session,key:key!,requestId})
        status=202
      }
      else if(tail[0]==='tasks'&&tail.length===1&&method==='GET'){await read('agent.read');result={tasks:relatedProjection(await svc.listTasks(projectId),readRole)}}
      else if(tail[0]==='tasks'&&tail.length===2&&method==='GET'){
        const role=await read('agent.read','tasks',tail[1])
        const detail=await svc.task(projectId,tail[1]!),plan=detail.plan as {status?:string;revision?:number}|null
        const planDetail=detail.planDetail as ServerPlanDetail|null
        const reviewValidation=(role==='owner'||role==='editor')&&isTaskCreator(detail.task,actor.userId)&&
          plan?.status==='awaiting_confirmation'&&plan.revision===planDetail?.planRevision&&planDetail?.review?.validatedAt
          ?await currentReviewValidation(readTransaction!,svc,projectId,actor.userId,planDetail):undefined
        result=relatedProjection({...detail,reviewValidation},role)
      }
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='invocations'&&method==='GET'){await read('agent.read','tasks',tail[1]);result={invocations:relatedProjection(await svc.invocations(projectId,tail[1]!),readRole)}}
      else if(tail[0]==='tasks'&&tail.length===1&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.createTask({projectId,actorId:actor.userId,session,intent:body.intent,assetVersionIds:body.assetVersionIds,idempotencyKey:key!,requestId});status=201}
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='plan'&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.plan({projectId,taskId:tail[1]!,actorId:actor.userId,session,runtimeMode:body.runtimeMode??'tokenbox',idempotencyKey:key!,requestId});status=201}
      else if(tail[0]==='tasks'&&tail.length===3&&['revise','validate'].includes(tail[2]!)&&method==='POST'){
        if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true)
        result=await agentRuntime.reviewPlan({projectId,taskId:tail[1]!,actorId:actor.userId,session,expectedRevision:body.expectedRevision,
          idempotencyKey:key!,requestId,edit:tail[2]==='revise'?{goal:body.goal,steps:body.steps}:undefined})
      }
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='confirm'&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.confirmAndQueue({projectId,taskId:tail[1]!,actorId:actor.userId,session,expectedRevision:body.expectedRevision,idempotencyKey:key!,requestId});status=202}
      else if(tail[0]==='runs'&&tail.length===2&&method==='GET'){await read('agent.read','task_runs',tail[1]);result=relatedProjection(await svc.run(projectId,tail[1]!),readRole)}
      else if(tail[0]==='runs'&&tail.length===3&&tail[2]==='control'&&method==='POST'){
        const action=body.action;if(!['pause','resume','cancel'].includes(String(action)))throw new BusinessApiError(422,'VALIDATION','Control action must be pause, resume, or cancel.')
        result=await write('agent.execute','agent-run-control',tail[1]!,async(_service,_repositories,_audit,client)=>{
          const found=await client.query<{id:string}>('SELECT id FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,tail[1]!]);if(!found.rowCount)throw new BusinessApiError(404,'NOT_FOUND','Agent execution not found.')
          return new AgentJobQueue(pool).setControl(projectId,found.rows[0]!.id,actor.userId,action as 'pause'|'resume'|'cancel')
        });status=202
      }
      else if(tail[0]==='workflows'&&tail[1]==='node-manifests'&&tail.length===2&&method==='GET'){
        await read('workflow.read')
        const integration=textForProject(projectId)
        result={manifests:registry.manifests,maxPromptBytes:integration?.maxPromptBytes,models:{
          text:integration?[integration.model]:[],
          vision:integration?.registry.manifests.some(item=>item.typeId==='ai.text.generate@1'&&item.executable&&
            item.inputs.some(port=>port.id==='image'))?[integration.model]:[],
          image:integration?.imageModel?[integration.imageModel]:[],
        }}
      }
      else if(tail[0]==='workflows'&&tail[1]==='catalog'&&tail.length===2&&method==='GET'){
        const role=await read('workflow.read')
        result=await listManagedWorkflows(authorizationDb,projectId,role==='owner'||role==='editor',new URL(request.url||path,'http://localhost').searchParams)
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===4&&method==='GET'&&['revisions','canvas-locations'].includes(tail[3]!)){
        const role=await read('workflow.read','workflow_definitions',tail[2])
        const query=new URL(request.url||path,'http://localhost').searchParams
        if(tail[3]==='revisions')result=await listManagedRevisions(authorizationDb,projectId,tail[2]!,query)
        else {
          await read('canvas.read')
          result=role==='owner'||role==='editor'?await managedCanvasLocations(authorizationDb,projectId,tail[2]!,query):{items:[]}
        }
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===4&&method==='POST'&&['copy','archive'].includes(tail[3]!)){
        const definitionId=tail[2]!,copy=tail[3]==='copy',name=typeof body.name==='string'?body.name.trim():''
        if(!Number.isSafeInteger(body.expectedRevision)||Number(body.expectedRevision)<1||
          Object.keys(body).some(field=>field!=='expectedRevision'&&!(copy&&field==='name'))||
          (copy&&(!name||name.length>160)))
          throw new BusinessApiError(422,'VALIDATION','Invalid Workflow management command.')
        result=await write('workflow.write','workflow-definition',definitionId,async(service,repositories,_audit,client)=>{
          const operationName=copy?'workflow.copy':'workflow.archive'
          const payloadHash=hash(JSON.stringify([actor.userId,definitionId,body.expectedRevision,name]))
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,operationName,key])])
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi',operationName,key!)
          if(previous){
            if(previous.payload_hash!==payloadHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.')
            return previous.result_snapshot
          }
          const {rows:[head]}=await client.query<{revision:number;archive_revision:number;archived_at:Date|null}>(
            'SELECT revision,archive_revision,archived_at FROM workflow_definitions WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,definitionId])
          if(!head||head.archived_at)throw new BusinessApiError(404,'NOT_FOUND','Active Workflow definition not found in this project.')
          if(head.revision!==body.expectedRevision)throw new BusinessApiError(409,'REVISION_CONFLICT','Workflow definition revision conflict.')
          const source=await service.workflowDefinition(projectId,definitionId)
          let definition:PersistedWorkflowDefinition=source
          if(copy){
            const input=workflowCopyInput(source,name)
            if(input.nodes.some(node=>node.type==='output.canvas@1'||'inputs' in node&&node.inputs.some(port=>port.id==='source')&&
              (node.type==='asset.image@1'||node.type==='asset.text@1'&&!node.parameters.text)))
              throw new BusinessApiError(422,'WORKFLOW_COPY_REQUIRES_REBINDING','此 Workflow 引用了画布来源或写回目标，请在画布中重新绑定。')
            await authorizeWorkflowAssetReferences(client,input.nodes)
            definition=await service.saveWorkflowDefinition(projectId,input)
          }else await repositories.workflows.archiveDefinition(projectId,definitionId,head.archive_revision)
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName,actorId:actor.userId,idempotencyKey:key!,payloadHash,resultSnapshot:definition,committedAt:new Date().toISOString()})
          return definition
        })
        if(copy)status=201
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===2&&method==='GET'){await read('workflow.read');result={definitions:(await svc.listWorkflowDefinitions(projectId)).map(value=>definitionProjection(value,readRole))}}
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='GET'){
        await read('workflow.read','workflow_definitions',tail[2])
        const query=new URL(request.url||path,'http://localhost').searchParams,rawRevision=query.get('revision')
        if(rawRevision!==null&&(!/^[1-9]\d*$/.test(rawRevision)||!Number.isSafeInteger(Number(rawRevision))))throw new BusinessApiError(400,'INVALID_REVISION','Revision must be a positive integer.')
        const definition=await svc.workflowDefinition(projectId,tail[2]!,rawRevision===null?undefined:Number(rawRevision))
        result=definitionProjection(definition,readRole)
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===2&&method==='POST'){
        const inputHash=JSON.stringify(body)
        result=await write('workflow.write','workflow-definition',null,async(service,repositories,_audit,client)=>{
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,'workflow.create',key])])
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi','workflow.create',key!)
          if(previous){if(previous.payload_hash!==hash(inputHash))throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return previous.result_snapshot}
          const canvasId=typeof body.placeOnCanvas==='string'?body.placeOnCanvas:undefined
          if(body.placeOnCanvas===true||canvasId!==undefined){
            if(body.id!==undefined||body.schemaVersion!==2)throw new BusinessApiError(422,'VALIDATION','请使用新版 Workflow 创建画布节点。')
            if(canvasId!==undefined&&(!canvasId||!Number.isSafeInteger(body.expectedCanvasRevision)||Number(body.expectedCanvasRevision)<1))
              throw new BusinessApiError(422,'VALIDATION','画布或画布版本无效。')
            await authorization.authorizeProject(client,actor.userId,projectId,'canvas.write',true)
          }
          const definition=await service.saveWorkflowDefinition(projectId,body)
          const saved=(body.placeOnCanvas===true||canvasId!==undefined)&&'schemaVersion' in definition&&definition.schemaVersion===2
            ?{...definition,canvasId:await placeImageWorkflow(service,client,registry,projectId,definition,canvasId,undefined,
              canvasId!==undefined?body.expectedCanvasRevision:undefined,workflowCanvasId?{allowInputOnly:true}:undefined)}:definition
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'workflow.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:hash(inputHash),resultSnapshot:saved,committedAt:new Date().toISOString()})
          return saved
        });status=201
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='PATCH'){
        result=await write('workflow.write','workflow-definition',tail[2]!,async(service,repositories,_audit,client)=>{
          const operationName='workflow.update',payloadHash=hash(JSON.stringify({projectId,actorId:actor.userId,definitionId:tail[2],body}))
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,operationName,key])])
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi',operationName,key!)
          if(previous){if(previous.payload_hash!==payloadHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return previous.result_snapshot}
          const canvasId=typeof body.placeOnCanvas==='string'?body.placeOnCanvas:undefined
          const metadataOnly=Boolean(workflowCanvasId)&&Object.keys(body).every(field=>
            ['name','workflowOutputs','expectedRevision','expectedCanvasRevision','placeOnCanvas'].includes(field))
          if(metadataOnly&&(typeof body.name!=='string'||!body.name.trim()||body.name.trim().length>160))
            throw new BusinessApiError(422,'VALIDATION','请输入有效的 Workflow 名称。')
          let previousRevision:number|undefined
          if(canvasId){
            await authorization.authorizeProject(client,actor.userId,projectId,'canvas.write',true)
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,'place-image-workflow'])
            if(metadataOnly)await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,canvasId])
            const current=await service.workflowDefinition(projectId,tail[2]!)
            if(!('schemaVersion' in current)||current.schemaVersion!==2||current.revision!==body.expectedRevision||
              (!metadataOnly&&(!Array.isArray(body.nodes)||!Array.isArray(body.edges)))||
              (!workflowCanvasId&&(!current.nodes.every(node=>(body.nodes as unknown[]).some(item=>isDeepStrictEqual(item,node)))||
              !current.edges.every(edge=>(body.edges as unknown[]).some(item=>isDeepStrictEqual(item,edge))))))
              throw new BusinessApiError(409,'WORKFLOW_CHANGED','只可向当前画布 Workflow 追加变体。')
            await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,canvasId])
            previousRevision=current.revision
          }
          const definition=await service.saveWorkflowDefinition(projectId,{...body,id:tail[2]},Boolean(workflowCanvasId))
          let saved:PersistedWorkflowDefinition & {canvasId?:string}=definition
          if(canvasId&&'schemaVersion' in definition&&definition.schemaVersion===2){
            if(metadataOnly){
              await service.commitCanvasBindingRevisionUpgrade(projectId,canvasId,{
                definitionId:definition.id,sourceRevision:previousRevision!,targetRevision:definition.revision,
                expectedCanvasRevision:Number(body.expectedCanvasRevision),actorId:actor.userId,idempotencyKey:`rename:${key}`,
              })
              saved={...definition,canvasId}
            }else saved={...definition,canvasId:await placeImageWorkflow(service,client,registry,projectId,definition,
              canvasId,previousRevision,workflowCanvasId?body.expectedCanvasRevision:undefined,workflowCanvasId?{allowInputOnly:true}:undefined)}
          }
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName,actorId:actor.userId,idempotencyKey:key!,payloadHash,resultSnapshot:saved,committedAt:new Date().toISOString()})
          return saved
        })
      }
      else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='GET'){
        const role=await read('workflow.read')
        const integration=textForProject(projectId)
        const enabled=Boolean(integration&&(role==='owner'||role==='editor'))
        result={enabled,templates:enabled&&integration?[
          {id:workflowTextTemplateId,maxPromptBytes:integration.maxPromptBytes},
          ...(integration.imageModel?[{id:workflowImageTextTemplateId,maxPromptBytes:integration.maxPromptBytes}]:[]),
          ...(imageModelFor(integration)?[{id:workflowImageTemplateId,maxPromptBytes:integration.maxPromptBytes,model:integration.imageModel}]:[]),
        ]:[]}
      }
      else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='POST'){
        await authorization.authorizeProject(pool,actor.userId,projectId,'workflow.execute')
        const integration=textForProject(projectId)
        if(!workflowRuntime||!integration)throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Text generation is unavailable for this project.')
        if(body.templateId===workflowImageTemplateId&&!imageModelFor(integration))
          throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Image generation is unavailable for this project.')
        const input=readTextTemplateInput(body,integration.maxPromptBytes,Boolean(integration.imageModel),imageModelFor(integration))
        const payloadHash=hash(JSON.stringify(input))
        const operation='workflow.text-template.prepare'
        const actorKey=hash(JSON.stringify([actor.userId,key]))
        const prepared=await write('workflow.execute','workflow-text-template',null,async(service,repositories,_audit,client)=>{
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,`${operation}:${actorKey}`])
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi',operation,actorKey)
          if(previous){
            if(previous.payload_hash!==payloadHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different template input.')
            return previous.result_snapshot as {definitionId:string;definitionRevision:number}
          }
          const definition=await service.saveWorkflowDefinition(projectId,textTemplateDefinition(integration,input.prompt,input.templateId===workflowImageTemplateId?'image':input.templateId===workflowImageTextTemplateId))
          const snapshot={definitionId:definition.id,definitionRevision:definition.revision}
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:operation,actorId:actor.userId,idempotencyKey:actorKey,payloadHash,resultSnapshot:snapshot,committedAt:new Date().toISOString()})
          return snapshot
        })
        const created=await workflowRuntime.create(projectId,actor.userId,session,`text-template:${actorKey}`,{...prepared,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},requestId)
        const execution=created.result.execution
        result={templateId:input.templateId,...prepared,executionId:execution.id,taskRunId:execution.taskRunId,outputNodeId:'generate',pollUrl:`/api/v1/projects/${projectId}/workflows/executions/${execution.id}`,replayed:created.result.replayed}
        status=created.status
      }
      else if(tail[0]==='workflows'&&tail[1]==='execution-capabilities'&&tail.length===2&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true);result=await workflowRuntime.capabilities(projectId,actor.userId)}
      else if(tail[0]==='canvases'&&tail[2]==='workflow-input-options'&&tail.length===3&&method==='GET'){
        const role=await read('canvas.read','canvases',tail[1])
        await read('workflow.read')
        if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Workflow input options not found.')
        result={images:await eligibleWorkflowImages(authorizationDb,projectId,tail[1]!)}
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail[3]==='text'&&tail.length===4&&method==='GET'){
        const role=await read('canvas.read','canvases',tail[1])
        const integration=textForProject(projectId)
        result=canvasWorkflowCapability(role==='owner'||role==='editor'?integration:undefined)
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail[3]==='text'&&tail.length===4&&method==='POST'){
        result=await write('canvas.write','canvas-text-workflow',tail[1]!,async(service,repos,_audit,client)=>{
          await authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true)
          const integration=textForProject(projectId)
          if(!integration)throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','此项目尚未启用文本 Workflow。')
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,tail[1]])
          return createCanvasTextWorkflow(service,repos,{...integration,imageModel:imageModelFor(integration)},projectId,tail[1]!,actor.userId,key!,body)
        })
        status=201
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail.length===3&&method==='GET'){
        const role=await read('canvas.read','canvases',tail[1])
        const model=textForProject(projectId)?.imageModel
        const manifests=registry.manifests.filter(manifest=>manifest.registryVersion===canvasImageSource.registryVersion||manifest.registryVersion===fixtureMultiReference.registryVersion||
          manifest.typeId==='asset.text@1'&&manifest.executable)
        result={enabled:Boolean(d2?.multiImageFixture&&model&&manifests.length>=4&&(role==='owner'||role==='editor')),model,manifests,
          maxCanvasOutputs,maxGenerators:workflowGenerationLimit(),maxReferenceImages:manifests.some(manifest=>manifest.registryVersion===fixtureMultiReference.registryVersion)?fixtureMultiReference.maxImages:1}
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail.length===3&&method==='POST'){
        result=await write('canvas.write','canvas',tail[1]!,async(service,repos,_audit,client)=>{
          await authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true)
          if(!d2?.multiImageFixture||!textForProject(projectId)?.imageModel||!registry.resolve(canvasImageSource.type,2,canvasImageSource.registryVersion))
            throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Canvas Workflow authoring is unavailable.')
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,tail[1]])
          return saveCanvasWorkflow(service,repos,client,registry,projectId,tail[1]!,actor.userId,key!,body)
        })
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-outputs'){
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true)
        const canvasId=tail[1]!,instanceId=tail[3],section=tail[4]
        if(method==='GET'&&tail.length<=5&&(!section||section==='history')){
          await read('canvas.read')
          const role=await read('workflow.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Output is not available in this project.')
          await requireProjectCanvasOutput(authorizationDb,projectId,canvasId)
          const outputs=workflowRuntime.canvasOutputs(readTransaction!,projectId,canvasId)
          if(!instanceId)result={items:await Promise.all((await outputs.instances.list()).map(output=>outputs.describe(output)))}
          else if(section==='history'){
            const query=new URL(request.url||path,'http://localhost').searchParams
            const before=query.get('beforeVersion'),limit=query.get('limit')
            result=await outputs.instances.history(instanceId,{
              ...(before!==null&&{beforeVersion:Number(before)}),...(limit!==null&&{limit:Number(limit)}),
            })
          }else{
            const output=await outputs.instances.get(instanceId)
            if(!output)outputError(404,'NOT_FOUND','Output 不可用。')
            result=await outputs.describe(output)
          }
        }else if(method==='POST'&&tail.length===5&&instanceId&&section==='executions'){
          const command=parseCanvasOutputCommand(body)
          const created=await workflowRuntime.createCanvasOutputExecution(projectId,canvasId,instanceId,actor.userId,session,key!,command,requestId)
          status=created.status
          result=created.data
        }else if(method==='POST'&&(tail.length===3||tail.length===5&&instanceId&&section==='regeneration-draft')||
          method==='PATCH'&&instanceId&&(tail.length===4||tail.length===5&&section==='selection')){
          const operation=section==='regeneration-draft'?'canvas-output.regeneration-draft':
            method==='POST'?'canvas-output.create':section==='selection'?'canvas-output.select':'canvas-output.type'
          result=await write('canvas.write','workflow-output',instanceId??canvasId,async(_service,repositories,_audit,client)=>{
            await authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true)
            await requireProjectCanvasOutput(client,projectId,canvasId)
            if(section!=='selection'&&d2&&!textForProject(projectId))
              outputError(503,'UNSUPPORTED_NODE_CAPABILITY','此项目未启用 Output 的生成能力。')
            const digest=hash(JSON.stringify({canvasId,instanceId:instanceId??null,actorId:actor.userId,body:Object.fromEntries(Object.entries(body).sort(([a],[b])=>a.localeCompare(b)))}))
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,operation,key])])
            const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi',operation,key!)
            if(previous){
              if(previous.payload_hash!==digest)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key conflicts with a different request.')
              return previous.result_snapshot
            }
            const outputs=workflowRuntime.canvasOutputs(client,projectId,canvasId)
            let value
            if(section==='regeneration-draft'){
              requireOutputFields(body,['expectedCanvasRevision'])
              value=await outputs.createRegenerationDraft(instanceId!,outputRevision(body.expectedCanvasRevision))
            }else if(method==='POST'){
              requireOutputFields(body,['definitionId','definitionRevision','nodeId','generationType','expectedCanvasRevision'])
              value=await outputs.create({definitionId:outputIdField(body.definitionId),definitionRevision:outputRevision(body.definitionRevision),
                nodeId:outputIdField(body.nodeId),generationType:parseOutputGenerationType(body.generationType),expectedCanvasRevision:outputRevision(body.expectedCanvasRevision)})
            }else if(section==='selection'){
              requireOutputFields(body,['expectedSelectionRevision','executionId','outputId'])
              value=await outputs.instances.select(instanceId!,{executionId:outputIdField(body.executionId),outputId:outputIdField(body.outputId),
                expectedSelectionRevision:outputRevision(body.expectedSelectionRevision,true)})
            }else{
              requireOutputFields(body,['generationType','expectedCanvasRevision'])
              value=await outputs.changeType(instanceId!,parseOutputGenerationType(body.generationType),outputRevision(body.expectedCanvasRevision))
            }
            await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:operation,
              actorId:actor.userId,idempotencyKey:key!,payloadHash:digest,resultSnapshot:value,committedAt:new Date().toISOString()})
            return value
          })
          if(method==='POST')status=201
        }else throw new BusinessApiError(404,'NOT_FOUND','Workflow Output route not found.')
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&tail[4]==='projection'&&tail.length===5&&method==='GET'){
        await read('canvas.read','canvases',tail[1])
        await read('workflow.read')
        result=await canvasProjectionStatus(authorizationDb,projectId,tail[1]!,tail[3]!)
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&tail[4]==='projection'&&tail.length===5&&method==='POST'){
        if(Object.keys(body).some(key=>key!=='sinkNodeId')||
          body.sinkNodeId!==undefined&&(typeof body.sinkNodeId!=='string'||!body.sinkNodeId))
          throw new BusinessApiError(400,'INVALID_REQUEST','Canvas projection only accepts a sink node ID.')
        result=await write('canvas.write','canvas',tail[1]!,async(_service,_repos,_audit,client)=>
          projectCanvasOutput(pool,client,projectId,tail[3]!,actor.userId,tail[1]!,body.sinkNodeId as string|undefined))
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&(tail.length===3||tail.length===4&&tail[3]==='preflight')&&method==='POST'){
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true)
        const {expectedCanvasRevision,...command}=body,canvas={canvasId:tail[1]!,expectedCanvasRevision:Number(expectedCanvasRevision)}
        if(typeof expectedCanvasRevision!=='number')throw new BusinessApiError(400,'INVALID_REQUEST','expectedCanvasRevision is required.')
        if(tail[3]==='preflight')result=await workflowRuntime.preflight(projectId,actor.userId,command,canvas)
        else {const created=await workflowRuntime.create(projectId,actor.userId,session,key!,command,requestId,canvas);result={executionId:created.result.execution.id,replayed:created.result.replayed};status=created.status}
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.list(projectId,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===3&&tail[2]==='preflight'&&method==='POST'){
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true)
        result=await workflowRuntime.preflight(projectId,actor.userId,body)
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='POST'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);const created=await workflowRuntime.create(projectId,actor.userId,session,key!,body,requestId);result={executionId:created.result.execution.id,jobId:created.result.job.id,taskRunId:created.result.execution.taskRunId,workflowId:created.result.execution.workflowDefinitionId,definitionRevision:created.result.execution.workflowRevision,status:created.result.execution.status,revision:1,selectedNodeIds:created.result.execution.nodeRuns.map(node=>node.nodeId),createdAt:created.result.execution.createdAt,pollUrl:`/api/v1/projects/${projectId}/workflows/executions/${created.result.execution.id}`,replayed:created.result.replayed};status=created.status}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===3&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.detail(projectId,tail[2]!,actor.userId)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='nodes'&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.nodes(projectId,tail[2]!,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='logs'&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.events(projectId,tail[2]!,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='cancel'&&method==='POST'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);if(Object.keys(body).some(name=>name!=='expectedRevision')||!Object.hasOwn(body,'expectedRevision'))throw new BusinessApiError(400,'INVALID_REQUEST','Cancel request only accepts expectedRevision.');result=await workflowRuntime.cancel(projectId,tail[2]!,actor.userId,session,body.expectedRevision,requestId);status=result&&typeof result==='object'&&'cancelRequested'in result&&(result as {cancelRequested:boolean}).cancelRequested?202:200}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='retry'&&method==='POST'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);if(Object.keys(body).some(name=>!['expectedRevision','reuseSuccessfulOutputs'].includes(name))||!Object.hasOwn(body,'expectedRevision')||typeof body.reuseSuccessfulOutputs!=='boolean')throw new BusinessApiError(400,'INVALID_REQUEST','Retry request is invalid.');result=await workflowRuntime.retry(projectId,tail[2]!,actor.userId,body.expectedRevision)}
      else if(tail[0]==='reviews'&&tail.length===1&&method==='GET'){await read('review.read');result={reviews:await svc.listReviews(projectId)}}
      else if(tail[0]==='reviews'&&tail.length===2&&method==='GET'){await read('review.read','reviews',tail[1]);result=await svc.review(projectId,tail[1]!)}
      else if(tail[0]==='reviews'&&tail.length===3&&tail[2]==='decision'&&method==='POST')return unavailable('review.decide','review-decision')
      else if(tail[0]==='reviews'&&method==='POST')return unavailable('review.create','review')
      else if(tail[0]==='exports'&&tail.length===1&&method==='GET'){await read('export.read');result={exports:await svc.listExports(projectId)}}
      else if(tail[0]==='exports'&&tail.length===1&&method==='POST'){
        const inputHash=JSON.stringify({format:body.format,sources:body.sources})
        result=await write('export.create','export',null,async(service,repositories,_audit,client)=>{
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${projectId}:export.create:${key}`])
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi','export.create',key!)
          if(previous){if(previous.payload_hash!==hash(inputHash))throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return previous.result_snapshot}
          const record=await service.prepareExport(projectId,actor,body.format,body.sources,key!)
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'export.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:hash(inputHash),resultSnapshot:record,committedAt:new Date().toISOString()})
          return record
        });status=202
      }
      else if(tail[0]==='exports'&&tail.length===2&&method==='GET'){await read('export.read','exports',tail[1]);result=await svc.export(projectId,tail[1]!)}
      else if(tail[0]==='exports'&&tail.length===3&&tail[2]==='download'&&method==='GET'){
        await read('export.download','exports',tail[1])
        const {record}=await svc.export(projectId,tail[1]!)
        if(record.status!=='ready'||!record.file)throw new BusinessApiError(409,'EXPORT_NOT_READY','导出尚未就绪，请先生成文件。')
        if(record.format==='zip'){
          for(const source of record.sourceSnapshot)await read('asset.read','asset_versions',source.version.id,source.asset.id)
          const file=await readZipExport(readTransaction!,record,storageProvider)
          if(record.file.sha256!==file.sha256||record.file.sizeBytes!==file.bytes.byteLength||record.file.mediaType!==file.mediaType||record.file.fileName!==file.fileName)throw new BusinessApiError(409,'ZIP_SOURCE_UNAVAILABLE','素材包校验失败。')
          await finishRead(true)
          return {status:200,file:{bytes:file.bytes,headers:{'content-type':file.mediaType,'content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.fileName),'content-length':String(file.bytes.byteLength),'x-forge-sha256':file.sha256}}}
        }
        await read('asset.read','asset_versions',record.sourceSnapshot[0]?.version.id,record.sourceSnapshot[0]?.asset.id)
        const text=await readTextExport(readTransaction!,projectId,record)
        if(record.file.sha256!==text.sha256||record.file.sizeBytes!==text.bytes.byteLength||record.file.mediaType!=='text/plain'||record.file.fileName!==text.fileName)throw new BusinessApiError(409,'TEXT_EXPORT_UNAVAILABLE','导出文件校验失败。')
        const encoded=encodeURIComponent(record.file.fileName).replace(/[!'()*]/g,char=>`%${char.charCodeAt(0).toString(16).toUpperCase()}`)
        await finishRead(true)
        return {status:200,file:{bytes:text.bytes,headers:{'content-type':'text/plain; charset=utf-8','content-disposition':`attachment; filename="text-${record.id}.txt"; filename*=UTF-8''${encoded}`,'content-length':String(text.bytes.byteLength),'x-forge-sha256':text.sha256,'x-forge-simulation':String(text.simulation),'x-forge-asset-version':text.versionId,'x-forge-output-id':String(text.sourceOutput.outputId),'x-forge-promotion-id':text.promotionId}}}
      }
      else if(tail[0]==='exports'&&tail.length===3&&tail[2]==='generate'&&method==='POST'){
        if(Object.keys(body).length)throw new BusinessApiError(400,'INVALID_REQUEST','Text export generation does not accept file or source overrides.')
        result=await write('export.create','export-generation',tail[1]!,async(_service,repositories,_audit,client)=>{
          if(!await authorization.authorizeResource(client,projectId,'exports',tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','Export not found in this project.')
          const record=await repositories.exports.get(projectId,tail[1]!)
          return record?.format==='zip' ? generateZipExport(client,repositories,projectId,tail[1]!,storageProvider) : generateTextExport(client,repositories,projectId,tail[1]!)
        })
      }
      else throw new BusinessApiError(404,'NOT_FOUND','API route not found.')
      if(method!=='GET'&&tail[0]==='workflows'&&tail[1]==='definitions'){
        const projected=definitionProjection(result,'owner')
        const canvasId=(result as {canvasId?:unknown}|null)?.canvasId
        result=typeof canvasId==='string'?{...projected,canvasId}:projected
      }
      await finishRead(true)
      return {status,data:['workflows','tasks','runs'].includes(tail[0]??'')?withoutCredentials(result):result}
    } catch(error) {
      await finishRead(false)
      const mapped=pgError(error)
      if(pool&&mapped.status===404){try{const segment=path.split('/')[4];await new SecurityAuditService(pool).record({actorId:authenticatedUserId,projectId:segment,action:'authorization.denied',resourceType:'project-resource',resourceId:undefined,result:'denied',requestId})}catch{ /* Denial audit failure does not reveal scope or change the safe 404. */}}
      return {status:mapped.status,error:path.includes('/workflows/')&&mapped.code!=='PROMPT_TOO_LONG'?new BusinessApiError(mapped.status,mapped.code,'Workflow request could not be completed.',mapped.retryable,mapped.retryAfterSeconds):mapped}
    }
  }
}

function requireOutputFields(body:Record<string,unknown>,fields:readonly string[]) {
  if(body.version!==1||Object.keys(body).some(key=>key!=='version'&&!fields.includes(key))){
    outputError(400,'INVALID_REQUEST','Output 请求版本或字段无效。')
  }
}
function outputRevision(value:unknown,allowZero=false):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<(allowZero?0:1)||value>2147483647){
    outputError(400,'INVALID_REQUEST','Output 请求中的版本号无效。')
  }
  return value
}
function outputIdField(value:unknown):string {
  if(typeof value!=='string'||!value||value.length>200||value.includes('\0')){
    outputError(400,'INVALID_REQUEST','Output 请求中的标识无效。')
  }
  return value
}
function parseOutputGenerationType(value:unknown):CanvasOutputType {
  if(value!=='text'&&value!=='image')outputError(422,'UNSUPPORTED_NODE_CAPABILITY','Output 只支持文本或图片生成。')
  return value
}
function parseCanvasOutputCommand(body:Record<string,unknown>):CanvasOutputCommand {
  const {action,baseResult,name,instruction}=body
  const instructionEdgeIds=body.instructionEdgeIds===undefined&&typeof instruction==='string'?[]:body.instructionEdgeIds
  if(action!=='generate'&&action!=='regenerate'&&action!=='iterate'&&action!=='branch')outputError(400,'INVALID_REQUEST','Output 执行操作无效。')
  const expectedCanvasRevision=outputRevision(body.expectedCanvasRevision)
  if(action==='generate'||action==='regenerate'){
    requireOutputFields(body,['action','expectedCanvasRevision','aspectRatio','imageSize'])
    const {aspectRatio,imageSize}=body
    if (aspectRatio !== undefined && (typeof aspectRatio !== 'string' || parseCanvasRatio(aspectRatio) === null) ||
      imageSize !== undefined && !isWorkflowImageSize(imageSize)) {
      outputError(422,'INVALID_REQUEST','图片比例或清晰度无效。')
    }
    return {version:1,action,expectedCanvasRevision,...(aspectRatio && {aspectRatio}),...(imageSize && {imageSize})}
  }
  requireOutputFields(body,['action','expectedCanvasRevision','expectedSelectionRevision','baseResult','instructionEdgeIds',
    ...(action==='branch'?['name']:['instruction'])])
  if(!baseResult||typeof baseResult!=='object'||Array.isArray(baseResult)||
    Object.keys(baseResult).some(key=>key!=='executionId'&&key!=='outputId')||
    !Array.isArray(instructionEdgeIds)||(!instructionEdgeIds.length&&instruction===undefined)||instructionEdgeIds.length>100||
    instruction!==undefined&&(typeof instruction!=='string'||!instruction.trim()||Buffer.byteLength(instruction)>1024*1024)||
    new Set(instructionEdgeIds).size!==instructionEdgeIds.length||
    name!==undefined&&(typeof name!=='string'||!name.trim()||name.trim().length>160)){
    outputError(400,'INVALID_REQUEST','请选择基准结果，并提供有效的修改指令。')
  }
  const base=baseResult as Record<string,unknown>
  return {version:1,action,expectedCanvasRevision,expectedSelectionRevision:outputRevision(body.expectedSelectionRevision,true),
    baseResult:{executionId:outputIdField(base.executionId),outputId:outputIdField(base.outputId)},
    instructionEdgeIds:instructionEdgeIds.map(outputIdField),...(typeof instruction==='string'&&{instruction:instruction.trim()}),...(typeof name==='string'&&{name:name.trim()})}
}
function hash(value:string):string { return createHash('sha256').update(value).digest('hex') }
