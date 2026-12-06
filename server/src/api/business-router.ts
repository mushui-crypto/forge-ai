import type { RecordRequestRoute } from './request-route.ts'
import {handleCanvasOutputs} from './canvas-output-handler.ts'
import {stable} from '../../../src/shared/value-identity.ts'
import {canvasPlans,boardCommand,editCanvasPlans} from '../modules/production-plans/board.ts'
import { readArtifactMessageReference } from '../../../src/agent/artifact.ts'
import { recoveryForRun } from '../modules/agent-runtime/recovery-policy.ts'
import { currentReviewValidation, isTaskCreator } from '../modules/agent-runtime/plan-review.ts'
import type { ServerPlanDetail } from '../modules/agent-runtime/server-tool-contract.ts'
import { handleProjectAgentTrace } from './project-agent-trace.ts'
import { parseProjectContextProposal, parseProjectContextProposalResolution, serializeProjectContextProposalResolution } from '../../../src/agent/project-context-proposal.ts'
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
import { CanvasOutputRepository, requireProjectCanvasOutput } from '../modules/workflow-runtime/canvas-output-repository.ts'
import { WorkflowExecutionApi, WorkflowExecutionApiError } from '../modules/workflow-runtime/api.ts'
import {createCanvasTextWorkflow} from '../modules/workflow-runtime/canvas-text-authoring.ts'
import { readTextTemplateInput, textTemplateDefinition, workflowImageTextTemplateId, workflowImageTemplateId, workflowTextTemplateId, type WorkflowTextIntegration } from '../modules/workflow-runtime/text-template.ts'
import {readOutputContent} from '../modules/workflow-runtime/output-reader.ts'
import {buildCardDownload,previewCanvasOutput,resolveCardExport} from '../modules/workflow-runtime/output-card-export.ts'
import {OutputCards,parseOutputCardItems,parseOutputCardName,parseOutputCardRevision} from '../modules/workflow-runtime/output-cards.ts'
import {promoteOutput,readImagePromotion} from '../modules/workflow-runtime/promotion.ts'
import { generateTextExport, readTextExport } from '../modules/server-mode/text-export.ts'
import { findGameEngine } from '../../../src/game-engines/catalog.ts'
import { gameStarterArchive } from '../modules/game-engines/starter.ts'
import { listWorkflowTemplates, createWorkflowTemplate, useWorkflowTemplate, archiveWorkflowTemplate } from '../modules/workflow-runtime/templates.ts'
import { createCharacterAnchor, deleteVisualAnchor, getVisualAnchors, upsertStyleAnchor } from '../modules/workflow-runtime/visual-anchors.ts'
import { composeSpriteSheet, normalizeSequenceFrame, promptForSequenceFrame, SEQUENCE_LIMITS, validateSequenceRequest, validateTransparentSequenceFrame } from '../modules/workflow-runtime/sequence-frames.ts'
import { cancelSequenceJob, createSequenceJob, listCompletedSequenceJobs, listSequenceJobs, parseSequenceTarget, readSequenceJob, resumeSequenceJob, SequenceJobError, validateCreateSequenceJob } from '../modules/sequence-frames/jobs.ts'
import { inferSequenceViewpoint, readAssetProfile, readProjectViewpoint, saveProjectViewpoint } from '../modules/sequence-frames/profiles.ts'
import { sequenceVisionFrom } from '../modules/sequence-frames/vision.ts'

import { BusinessApiError } from './business-error.ts'
export { BusinessApiError } from './business-error.ts'
import { handleProjectResources, handleWorkspaceAssets } from './resource-handler.ts'
type AuthConfig = Pick<ServerConfig,'corsOrigins'|'environment'|'sessionTtlSeconds'|'sessionIdleSeconds'|'loginFailureLimit'|'loginFailureWindowSeconds'|'registrationEnabled'>
type Result = { status: number; data?: unknown; error?: BusinessApiError; file?: { bytes: Buffer; headers: Record<string, string> } }
const DEV_COOKIE='forge_session', PROD_COOKIE='__Host-forge_session', CSRF_COOKIE='forge_csrf'
const SEQUENCE_ACTIONS = new Set(['idle','move','run','action','default','interact'])
export function validateSequenceFrameInput(value: Record<string, unknown>, kind: 'generate'|'remove-background'): void {
  const id = kind === 'generate' ? value.assetId : value.assetRef
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) throw new BusinessApiError(400,'VALIDATION','A valid asset reference is required.')
  if (kind === 'generate') {
    if (typeof value.anchorId !== 'string' || value.anchorId.length === 0 || value.anchorId.length > 128) throw new BusinessApiError(400,'VALIDATION','A valid anchor reference is required.')
    if (typeof value.action !== 'string' || !SEQUENCE_ACTIONS.has(value.action)) throw new BusinessApiError(400,'VALIDATION','Sequence action is invalid.')
    if (!Number.isInteger(value.frameIndex) || Number(value.frameIndex) < 0 || Number(value.frameIndex) > 15) throw new BusinessApiError(400,'VALIDATION','Frame index must be an integer from 0 to 15.')
  }
}
function cookie(request:IncomingMessage,name:string):string|undefined { return request.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(`${name}=`))?.slice(name.length+1) }
function sessionCookie(environment:ServerConfig['environment']):string{return environment==='production'?PROD_COOKIE:DEV_COOKIE}
function decodeCookie(value:string|undefined):string|undefined { if(!value)return undefined;try{return decodeURIComponent(value)}catch{return undefined} }
const projectBusinessResources = new Set(['context','canvases','assets','agent-models','agent-traces','conversations','tasks','runs','workflows','reviews','exports','storage','production-plans','game-engines','workflow-templates','visual-anchors','sequence-frames'])
export function isBusinessPath(path:string):boolean {
  if (/^\/api\/v1\/workflow-templates(?:\/.*)?$/.test(path) || /^\/api\/v1\/library\/assets(?:\/recent)?$/.test(path)) return true
  const parts=path.split('/').filter(Boolean)
  return parts[0]==='api' && parts[1]==='v1' && parts[2]==='projects' && Boolean(parts[3]) && (parts.length===4 || projectBusinessResources.has(parts[4]!))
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
  const workflowRuntime=pool&&identity?new WorkflowExecutionApi(pool,identity,d2?{registry:d2.registry,d2ProjectId:d2.projectId,d2ImageModel:d2.imageModel,d2TextModel:d2.model,resolveActiveModel:d2.simulation?undefined:role=>adapter.currentModel(role),maxPromptBytes:d2.maxPromptBytes,dispatchLimits:d2.dispatchLimits,simulation:d2.simulation,multiImageFixture:d2.multiImageFixture}:workflowOptions):undefined
  const storageProvider=providedStorageProvider??createStorageProviderFromEnvironment(config.corsOrigins)
  const storage=storageProvider?new StorageService(storageProvider,pool):undefined
  const agentModels=()=>{
    const {text,image}=adapter.availableModels
    return {text,image:storage?image:null}
  }
  const imageModelFor=async(integration:WorkflowTextIntegration|undefined)=>storage&&integration?.imageModel
    ?((await integration.resolveImageModel?.())??integration.imageModel)
    :undefined
  const textModelFor=async(integration:WorkflowTextIntegration|undefined)=>integration
    ?((await integration.resolveModel?.())??integration.model)
    :undefined
  const canvasWorkflowCapability=async(integration:WorkflowTextIntegration|undefined)=>{
    if(!integration)return {enabled:false}
    const model=await textModelFor(integration)
    const imageModel=await imageModelFor(integration)
    return {enabled:true,model,maxPromptBytes:integration.maxPromptBytes,...(imageModel?{imageModel}:{})}
  }
  return async function handle(request:IncomingMessage,path:string,body:Record<string,unknown>,requestId:string,recordRoute:RecordRequestRoute=()=>{}):Promise<Result|null>{
    const draftRoute=path==='/api/v1/canvas-drafts'||path.startsWith('/api/v1/canvas-drafts/')
    if(!draftRoute&&!isBusinessPath(path))return null
    const method=request.method||'GET'
    if(/^\/api\/v1\/projects\/[^/]+$/.test(path)&&!['GET','PATCH'].includes(method))return null
    let authenticatedUserId:string|undefined
    let readTransaction:PoolClient|undefined
    const finishRead=async(commit:boolean)=>{if(!readTransaction)return;const client=readTransaction;readTransaction=undefined;try{await client.query(commit?'COMMIT':'ROLLBACK')}finally{client.release()}}
    try {
      recordRoute("business-storage")
      if(!pool||!identity)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Server project storage is not configured.',true)
      const workspaceAssetsRoute=/^\/api\/v1\/library\/assets(?:\/recent)?$/.test(path)
      recordRoute("business-decode")
      const parts=path.split('/').filter(Boolean).map(decodeURIComponent),projectId=workspaceAssetsRoute?'':(parts[3]??'')
      const globalTemplatesRoute=path === '/api/v1/workflow-templates' || /^\/api\/v1\/workflow-templates\//.test(path)
      if(!draftRoute&&!workspaceAssetsRoute&&!globalTemplatesRoute&&!projectId)throw new BusinessApiError(404,'NOT_FOUND','Resource not found.')
      recordRoute("business-auth")
      const sessionToken=decodeCookie(cookie(request,sessionCookie(config.environment))),session=await identity.authenticate(sessionToken),auth=resolveAuthContext(session)
      if(!session||!auth)throw new BusinessApiError(401,'UNAUTHENTICATED','Sign in is required.')
      authenticatedUserId=auth.userId
      if(['POST','PATCH','PUT','DELETE'].includes(method)){
        recordRoute("business-csrf")
        const origin=request.headers.origin,referer=request.headers.referer
        const originOk=typeof origin==='string'?config.corsOrigins.has(origin):typeof referer==='string'&&(()=>{try{return config.corsOrigins.has(new URL(referer).origin)}catch{return false}})()
        const csrf=request.headers['x-csrf-token'],csrfHeader=typeof csrf==='string'?csrf:undefined
        if(!originOk||!identity.verifyCsrf(session,csrfHeader)||decodeCookie(cookie(request,CSRF_COOKIE))!==csrfHeader)throw new BusinessApiError(403,'CSRF','A valid origin and CSRF token are required.')
      }
      if(draftRoute){
        const actor={userId:auth.userId,email:auth.email}
        const suffix=parts[4]
        if(!projectId&&method==='GET'){recordRoute('/api/v1/canvas-drafts');return {status:200,data:{drafts:await new MembershipService(pool).listProjects(actor,pool,true)}}}
        recordRoute('canvas-draft-validate')
        if(!projectId||!canvasDraftId.test(projectId))throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
        const integration=textForProject(projectId)
        if((suffix==='capabilities'||suffix==='agent-models')&&parts.length===5&&method==='GET'){
          recordRoute(suffix==='capabilities'?'/api/v1/canvas-drafts/:draftId/capabilities':'/api/v1/canvas-drafts/:draftId/agent-models')
          const owner=await readCanvasDraftOwner(pool,projectId)
          if(owner&&owner.owner!==actor.userId)throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
          return {status:200,data:suffix==='agent-models'?agentModels():await canvasWorkflowCapability(integration)}
        }
        if(!suffix&&method==='GET'){
          recordRoute('/api/v1/canvas-drafts/:draftId')
          const owner=await readCanvasDraftOwner(pool,projectId)
          if(owner?.owner!==actor.userId)throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
          await authorization.authorizeProject(pool,actor.userId,projectId,'canvas.read')
          return {status:200,data:await new ServerModeService(createPostgresRepositories(pool)).canvas(projectId,projectId)}
        }
        if(method==='POST'&&(!suffix||suffix==='image')&&parts.length===(suffix?5:4)){
          recordRoute(suffix==='image'?'/api/v1/canvas-drafts/:draftId/image':'/api/v1/canvas-drafts/:draftId')
          const key=idempotency(request)
          const data=await withTransaction(pool,async({client})=>{
            await identity.lockActiveSession(client,session)
            const active=await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actor.userId])
            if(!active.rowCount)throw new BusinessApiError(401,'UNAUTHENTICATED','Sign in is required.')
            const resolvedImageModel=await imageModelFor(integration)
            return saveCanvasDraft(pool,client,{id:projectId,actor,key,body,image:suffix==='image',integration:integration&&{...integration,imageModel:resolvedImageModel},
              storage:storageProvider?new StorageService(storageProvider):undefined})
          })
          return {status:201,data}
        }
        recordRoute('unmatched')
        throw new BusinessApiError(404,'NOT_FOUND','草稿不存在。')
      }
      if(method==='GET'){
        recordRoute("business-read-init")
        const client=await pool.connect()
        readTransaction=client
        await client.query('BEGIN')
        await identity.lockActiveSession(client,session)
      }
      recordRoute('business-route-setup')
      let readRole: ProjectRole = 'viewer'
      const actor={userId:auth.userId,email:auth.email},key=method==='GET'?undefined:idempotency(request)
      const findAssetMaterial=async(assetId:string)=>{
        const repositories=createPostgresRepositories(pool)
        for(const document of await repositories.canvases.listDocuments(projectId)){
          const owner=(await repositories.canvases.listObjects(projectId,String(document.id))).map(row=>row.payload as Record<string,unknown>).find(object=>object.id===assetId)
          const material=owner?.material as Record<string,unknown>|undefined
          if(typeof material?.id==='string'&&material.id.trim())return material.id
        }
        return undefined
      }
      const sequenceViewRoute=/^\/api\/v1\/projects\/[^/]+\/sequence-frames\/viewpoint$/.test(path)
      if(sequenceViewRoute){
        recordRoute('/api/v1/projects/:projectId/sequence-frames/viewpoint')
        if(method==='GET'){
          await authorization.authorizeProject(readTransaction!,actor.userId,projectId,'asset.read',true)
          const viewpoint=await readProjectViewpoint(readTransaction!,projectId)
          await finishRead(true)
          return {status:200,data:{viewpoint}}
        }
        if(method!=='POST')throw new BusinessApiError(405,'METHOD_NOT_ALLOWED','GET or POST is required.')
        await authorization.authorizeProject(pool,actor.userId,projectId,'asset.write')
        if(body.perspective!=='side'&&body.perspective!=='topdown')throw new BusinessApiError(422,'VALIDATION','Invalid perspective.')
        return {status:200,data:{viewpoint:await saveProjectViewpoint(pool,{projectId,perspective:body.perspective,source:'manual',actorId:actor.userId})}}
      }
      const sequenceJobRoute=/^\/api\/v1\/projects\/[^/]+\/sequence-frames\/jobs(?:\/([^/]+)(\/resume|\/cancel)?)?$/.exec(path)
      if(sequenceJobRoute){
        const [,jobId,command]=sequenceJobRoute
        try{
          if(method==='GET'&&!command){
            recordRoute(jobId?'/api/v1/projects/:projectId/sequence-frames/jobs/:jobId':'/api/v1/projects/:projectId/sequence-frames/jobs')
            await authorization.authorizeProject(readTransaction!,actor.userId,projectId,'asset.read',true)
            const assetId=new URL(request.url||path,'http://localhost').searchParams.get('assetId')??undefined
            const data=jobId?{job:await readSequenceJob(readTransaction!,projectId,decodeURIComponent(jobId))}
              :assetId?{jobs:[...await listSequenceJobs(readTransaction!,projectId,assetId),...await listCompletedSequenceJobs(readTransaction!,projectId,assetId)]}
              :{jobs:await listSequenceJobs(readTransaction!,projectId)}
            await finishRead(true)
            return {status:200,data}
          }
          if(method!=='POST'||(jobId&&!command))throw new BusinessApiError(405,'METHOD_NOT_ALLOWED','POST is required.')
          await authorization.authorizeProject(pool,actor.userId,projectId,'asset.write')
          if(command==='/cancel'){
            recordRoute('/api/v1/projects/:projectId/sequence-frames/jobs/:jobId/cancel')
            return {status:200,data:{job:await cancelSequenceJob(pool,projectId,decodeURIComponent(jobId!))}}
          }
          if(command){
            recordRoute('/api/v1/projects/:projectId/sequence-frames/jobs/:jobId/resume')
            const target=body.direction!==undefined||body.action!==undefined?parseSequenceTarget(body):undefined
            return {status:200,data:{job:await resumeSequenceJob(pool,projectId,decodeURIComponent(jobId!),target)}}
          }
          recordRoute('/api/v1/projects/:projectId/sequence-frames/jobs')
          if(!storage)throw new BusinessApiError(503,'STORAGE_UNAVAILABLE','图片存储暂不可用。',true)
          const input=validateCreateSequenceJob(body)
          const referenceMaterialId=input.referenceMaterialId??await findAssetMaterial(input.assetId)
          // Mirroring follows what the vision model saw in this character image; unknown keeps mirroring.
          const profile=referenceMaterialId?await readAssetProfile(pool,projectId,input.assetId,referenceMaterialId.replace(/^material:/,'')):null
          const result=await createSequenceJob(pool,{...input,referenceMaterialId,mirrored:profile?.symmetric??true,projectId,actorId:actor.userId,idempotencyKey:key!})
          return {status:result.created?201:200,data:result}
        }catch(error){
          if(error instanceof SequenceJobError)throw new BusinessApiError(error.status,error.code,error.message)
          throw error
        }
      }
      const sequenceRoute = /^\/api\/v1\/projects\/[^/]+\/sequence-frames\/(generate|remove-background|export-asset|infer-viewpoint)$/.exec(path)
      if (sequenceRoute) {
        if (method !== 'POST') throw new BusinessApiError(405,'METHOD_NOT_ALLOWED','POST is required.')
        await authorization.authorizeProject(pool, actor.userId, projectId, 'asset.write')
        try { validateSequenceRequest(body, sequenceRoute[1] as 'generate'|'remove-background'|'export-asset'|'infer-viewpoint') } catch (error) { throw new BusinessApiError(422, 'VALIDATION', error instanceof Error ? error.message : 'Invalid sequence frame request.') }
        if (sequenceRoute[1] === 'generate') {
          try {
            if (!storage) throw new BusinessApiError(503,'STORAGE_UNAVAILABLE','图片存储暂不可用。',true)
            const client = await pool.connect()
            try {
              let reference: { bytes: Uint8Array; mediaType: string } | undefined
              const referenceMaterialId = typeof body.referenceMaterialId === 'string' && body.referenceMaterialId.trim() ? body.referenceMaterialId : await findAssetMaterial(String(body.assetId))
              if (referenceMaterialId) reference = await storage.readImage(client, projectId, referenceMaterialId.replace(/^material:/, ''))
              const result = await adapter.image({projectId,taskId:key!,prompt:promptForSequenceFrame({action:String(body.action),frameIndex:Number(body.frameIndex),anchorId:String(body.anchorId),perspective:typeof body.perspective==='string'?body.perspective:undefined,facing:typeof body.facing==='string'?body.facing:undefined,mode:typeof body.mode==='string'?body.mode:undefined,direction:typeof body.direction==='string'?body.direction:undefined,totalFrames:Number.isInteger(body.totalFrames)?Number(body.totalFrames):undefined,loopPhase:typeof body.loopPhase==='string'?body.loopPhase:undefined,referenceFrameRefs:Array.isArray(body.referenceFrameRefs)?body.referenceFrameRefs.filter((item):item is string=>typeof item==='string').slice(0,3):undefined,appearanceHint:typeof body.appearanceHint==='string'?body.appearanceHint:undefined}),source:'sequence-frame',invocationId:key!,transparent:true,...(reference ? { reference } : {})})
              let normalized
              try {
                await validateTransparentSequenceFrame(result.bytes)
                normalized = await normalizeSequenceFrame(result.bytes, Number(body.frameWidth) || 128, Number(body.frameHeight) || 128)
              } catch (error) {
                if (!(error instanceof Error) || !/alpha channel|transparent subject/.test(error.message)) throw error
                const fallback = await adapter.image({projectId,taskId:key!,prompt:'Remove only the background from this generated frame. Preserve the subject exactly and return a PNG with a real transparent alpha channel.',reference:{bytes:result.bytes,mediaType:'image/png'},source:'sequence-frame.removeBackground-fallback',invocationId:key!})
                await validateTransparentSequenceFrame(fallback.bytes)
                normalized = await normalizeSequenceFrame(fallback.bytes, Number(body.frameWidth) || 128, Number(body.frameHeight) || 128)
              }
              const material = await storage.saveGenerated(client,{projectId,fileName:`sequence-frame-${body.action}-${body.frameIndex}.png`,mediaType:'image/png',bytes:normalized.bytes,source:{operation:'sequence-frame-generate',requestId:result.requestId},owner:{type:'canvas_object',id:String(body.assetId)}})
              await storage.markGeneratedCommitted(projectId,material.materialId).catch(()=>{})
              return {status:201,data:{assetRef:`material:${material.materialId}`,materialId:material.materialId,requestId:result.requestId,transparent:true,frameWidth:normalized.frameWidth,frameHeight:normalized.frameHeight,pivot:normalized.pivot}}
            } finally { client.release() }
          } catch (error) {
            if(error instanceof ModelProviderError&&error.kind==='policy_rejected')throw new BusinessApiError(422,'IMAGE_POLICY_REJECTED','图片服务因第三方内容相似性限制拒绝了请求。请使用原创角色或素材，并调整描述后再试。')
            throw error instanceof ModelProviderError ? new BusinessApiError(503,'MODEL_UNAVAILABLE','图像模型暂时不可用，请重试。',true) : error
          }
        }
        if (sequenceRoute[1] === 'remove-background') {
          if (!storage) throw new BusinessApiError(503,'STORAGE_UNAVAILABLE','图片存储暂不可用。',true)
        const sourceRef = String(body.assetRef)
        const client = await pool.connect()
        try {
          const reference = await storage.readImage(client, projectId, sourceRef.replace(/^material:/,''))
          const edited = await adapter.image({projectId,taskId:key!,source:'sequence-frame.removeBackground',reference,prompt:'Remove only the background. Preserve the subject and return a PNG with a real transparent alpha channel.'})
          await validateTransparentSequenceFrame(edited.bytes)
          const normalized = await normalizeSequenceFrame(edited.bytes, Number(body.frameWidth) || 128, Number(body.frameHeight) || 128)
          const material = await storage.saveGenerated(client,{projectId,fileName:'sequence-frame-transparent.png',mediaType:'image/png',bytes:normalized.bytes,source:{operation:'sequence-frame-remove-background',requestId:edited.requestId},owner:{type:'canvas_object',id:String(body.assetId ?? sourceRef)}})
          await storage.markGeneratedCommitted(projectId,material.materialId).catch(()=>{})
          return {status:201,data:{assetRef:`material:${material.materialId}`,materialId:material.materialId,versionIncremented:false,frameWidth:normalized.frameWidth,frameHeight:normalized.frameHeight,pivot:normalized.pivot}}
        } catch (error) {
          if(error instanceof ModelProviderError&&error.kind==='policy_rejected')throw new BusinessApiError(422,'IMAGE_POLICY_REJECTED','图片服务因第三方内容相似性限制拒绝了请求。请使用原创角色或素材，并调整描述后再试。')
          if (error instanceof ModelProviderError) throw new BusinessApiError(503,'BACKGROUND_REMOVAL_FAILED','未能生成带透明背景的图片，请重试。',true)
          if (error instanceof Error && /alpha channel|transparent subject/.test(error.message)) throw new BusinessApiError(502,'BACKGROUND_REMOVAL_INVALID_OUTPUT','图片服务返回的结果没有可用透明背景，请重试。',true)
          throw error
        } finally { client.release() }
        } else if (sequenceRoute[1] === 'infer-viewpoint') {
        // The vision model looks at the character image together with the project's game type; the project keeps the answer.
        const assetId = String(body.assetId)
        const materialId = typeof body.referenceMaterialId === 'string' && body.referenceMaterialId.trim() ? body.referenceMaterialId : await findAssetMaterial(assetId)
        const viewpoint = await inferSequenceViewpoint(pool, { projectId, assetId, materialId, context: typeof body.context === 'string' ? body.context : undefined, actorId: actor.userId,
          vision: sequenceVisionFrom(adapter), storage: storage ?? undefined, onError: error => console.warn(JSON.stringify({ event: 'sequence-frame.classify.failed', projectId, assetId, error: error instanceof Error ? error.name : 'unknown' })) })
        return { status: 200, data: viewpoint }
      }
      else if (sequenceRoute[1] === 'export-asset') {
        if (!storage) throw new BusinessApiError(503,'STORAGE_UNAVAILABLE','图片存储暂不可用。',true)
        const actions = body.actions as Record<string, { frameIds?: unknown; frameCount?: unknown }>
        const frames: Array<{bytes:Uint8Array;action:string;frameIndex:number}> = []
        const client = await pool.connect()
        try {
          for (const [action, group] of Object.entries(actions)) {
            if (!Array.isArray(group.frameIds) || group.frameIds.length !== group.frameCount || group.frameIds.length > SEQUENCE_LIMITS.maxFramesPerAction) throw new BusinessApiError(422,'VALIDATION','Invalid action frame count.')
            for (let index = 0; index < group.frameIds.length; index++) { const ref = String(group.frameIds[index]); const image = await storage.readImage(client, projectId, ref.replace(/^material:/,'')); const normalized = await normalizeSequenceFrame(image.bytes, Number(body.frameWidth), Number(body.frameHeight)); frames.push({ bytes: normalized.bytes, action, frameIndex: index }) }
          }
          const sheet = await composeSpriteSheet(frames, Number(body.frameWidth), Number(body.frameHeight))
          const material = await storage.saveGenerated(client,{projectId,fileName:`${String(body.name).trim()}.png`,mediaType:'image/png',bytes:sheet,source:{operation:'sequence-frame-export'},owner:{type:'canvas_object',id:String(body.assetId)}})
          await storage.markGeneratedCommitted(projectId,material.materialId).catch(()=>{})
          const asset = await new ServerModeService(createPostgresRepositories(pool), workflowNodeRegistry).createAsset(projectId,{name:String(body.name).trim(),type:'image',material:{id:material.materialId,uri:material.uri,mediaType:'image/png',mock:false},actual:{width:Number(body.frameWidth),height:Number(body.frameHeight),format:'png',sizeBytes:sheet.byteLength},source:{kind:'canvas'},specification:{usage:'sprite-sheet',visualStyle:'',target:{width:Number(body.frameWidth),height:Number(body.frameHeight),format:'png',engine:null},constraints:[],referenceAssetIds:[]},changeNote:'Exported sequence frame sprite sheet'})
          return {status:201,data:{asset:asset.asset,version:asset.version,spriteSheetRef:`material:${material.materialId}`,manifest:{frameWidth:Number(body.frameWidth),frameHeight:Number(body.frameHeight),actions}}}
        } finally { client.release() }
      }

      }
      const authorizationDb=readTransaction??pool
      if (globalTemplatesRoute) {
        if (method === 'GET') {
          const query = new URL(request.url || path, 'http://localhost').searchParams
          const scope = query.get('scope')
          if (scope !== null && scope !== 'builtin' && scope !== 'user') throw new BusinessApiError(422, 'VALIDATION', 'Invalid template scope.')
          const data = await listWorkflowTemplates(pool, actor.userId, scope ?? undefined)
          await finishRead(true)
          return { status: 200, data }
        }
        if (method === 'DELETE' && parts.length === 4) {
          const deleted = await withTransaction(pool, async ({client}) => {
            await identity.lockActiveSession(client, session)
            return archiveWorkflowTemplate(client, actor.userId, parts[3]!)
          })
          return { status: 200, data: deleted }
        }
        throw new BusinessApiError(404, 'NOT_FOUND', 'Resource not found.')
      }
      const registry=textForProject(projectId)?.registry??workflowOptions?.registry??workflowNodeRegistry
      const svc=new ServerModeService(createPostgresRepositories(pool,readTransaction?{client:readTransaction}:undefined),registry)
      if(workspaceAssetsRoute){
        const handled=await handleWorkspaceAssets({request,path,method,parts,userId:actor.userId},svc,
          scopedProject=>authorization.authorizeProject(authorizationDb,actor.userId,scopedProject,'asset.read',Boolean(readTransaction)),recordRoute)
        await finishRead(true)
        return {status:handled.status,data:handled.data}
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
      if(route[0]==='agent-traces')return await handleProjectAgentTrace(
        {method,route,path,url:request.url,projectId,storageAvailable:Boolean(storage)},
        readTransaction!,()=>read('agent.trace.read'),()=>finishRead(true),recordRoute,
      )
      const scopedWorkflow=route[0]==='canvases'&&route[2]==='workflows'&&
        (method==='POST'&&route.length===3||method==='PATCH'&&route.length===4)
      const workflowCanvasId=scopedWorkflow?route[1]:undefined
      if(workflowCanvasId){
        if(body.placeOnCanvas!==undefined||!Number.isSafeInteger(body.expectedCanvasRevision)||Number(body.expectedCanvasRevision)<1)
          throw new BusinessApiError(422,'VALIDATION','画布或画布版本无效。')
        body={...body,placeOnCanvas:workflowCanvasId}
      }
      const recordInlineRoute=recordRoute
      recordRoute=template=>recordInlineRoute(workflowCanvasId&&template.startsWith('/api/v1/projects/:projectId/workflows/definitions')?(route.length===3?'/api/v1/projects/:projectId/canvases/:canvasId/workflows':'/api/v1/projects/:projectId/canvases/:canvasId/workflows/:definitionId'):template)
      const tail=workflowCanvasId?['workflows','definitions',...route.slice(3)]:route
      if(tail[0]==='visual-anchors'&&tail.length===1&&method==='GET'){recordRoute('/api/v1/projects/:projectId/visual-anchors');await read('workflow.read');result=await getVisualAnchors(readTransaction!,projectId);}
      else if(tail[0]==='visual-anchors'&&tail[1]==='style'&&tail.length===2&&method==='PUT'){recordRoute('/api/v1/projects/:projectId/visual-anchors/style');
        result=await write('workflow.write','visual-anchor-style',null,async(_service,_repositories,_audit,client)=>upsertStyleAnchor(client,projectId,actor.userId,body));
      }
      else if(tail[0]==='visual-anchors'&&tail[1]==='characters'&&tail.length===2&&method==='POST'){recordRoute('/api/v1/projects/:projectId/visual-anchors/characters');
        result=await write('workflow.write','visual-anchor-character',null,async(_service,_repositories,_audit,client)=>createCharacterAnchor(client,projectId,actor.userId,body)); status=201
      }
      else if(tail[0]==='visual-anchors'&&tail.length===2&&method==='DELETE'){recordRoute('/api/v1/projects/:projectId/visual-anchors/:anchorId');
        result=await write('workflow.write','visual-anchor',tail[1]!,async(_service,_repositories,_audit,client)=>deleteVisualAnchor(client,projectId,tail[1]!));
      }
      else if(tail[0]==='workflow-templates'&&tail.length===1&&method==='POST'){recordRoute('/api/v1/projects/:projectId/workflow-templates')
        result=await write('workflow.write','workflow-template',null,async(service,_repositories,_audit,client)=>{
          if(typeof body.definitionId!=='string'||!body.definitionId.trim())throw new BusinessApiError(422,'VALIDATION','definitionId is required.')
          const definition=await service.workflowDefinition(projectId,body.definitionId)
          const name=typeof body.name==='string'&&body.name.trim()?body.name.trim():definition.name
          const description=typeof body.description==='string'?body.description:''
          return {template:await createWorkflowTemplate(client,actor.userId,definition as unknown as import('../../../src/infrastructure/repository/domain.ts').WorkflowDefinitionV2,name,description)}
        }); status=201
      }
      else if(tail[0]==='workflow-templates'&&tail.length===3&&tail[2]==='use'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/workflow-templates/:templateId/use')
        result=await write('workflow.write','workflow-template',tail[1]!,async(service,_repositories,_audit,client)=>({definition:await useWorkflowTemplate(client,service,projectId,actor.userId,tail[1]!,typeof body.name==='string'?body.name:undefined,typeof body.genrePresetId==='string'?body.genrePresetId:undefined)})); status=201
      }
      else if(tail[0]==='game-engines'&&tail[2]==='starter'&&tail.length===3&&method==='GET'){recordRoute("/api/v1/projects/:projectId/game-engines/:engineId/starter");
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
      else if(tail[0]==='production-plans'){recordRoute("production-plan-match");
        const [,planId,resource,version]=tail
        if(planId==='canvas'&&resource&&tail.length===3){recordRoute("/api/v1/projects/:projectId/production-plans/canvas/:canvasId");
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
          resource==='revisions'&&tail[4]==='lineage'&&tail.length===5)){recordRoute(resource==='draft'?"/api/v1/projects/:projectId/production-plans/:planId/draft/lineage":"/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/lineage");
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
        }else if(resource==='proposals'&&planId&&version&&tail.length===5&&method==='GET'&&tail[4]==='review'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/proposals/:proposalId/review");
          const role=await read('production-plan.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Production proposal unavailable.')
          result=await getProposalReview(readTransaction!,{projectId,planId,proposalId:version},Boolean(proposals))
        }else if(resource==='proposals'&&planId&&version&&tail.length===5&&method==='POST'&&proposals&&(tail[4]==='apply'||tail[4]==='reject')){recordRoute(tail[4]==='apply'?"/api/v1/projects/:projectId/production-plans/:planId/proposals/:proposalId/apply":"/api/v1/projects/:projectId/production-plans/:planId/proposals/:proposalId/reject");
          const action=tail[4]
          result=await write('production-plan.write',`proposal-${action}`,version,(_service,repos,_audit,client)=>
            decideProposal(client,repos,{projectId,planId,proposalId:version},actor.userId,key!,action,body))
        }else if(method==='GET'&&resource==='proposals'&&planId&&tail.length<=4){recordRoute(version===undefined?"/api/v1/projects/:projectId/production-plans/:planId/proposals":"/api/v1/projects/:projectId/production-plans/:planId/proposals/:proposalId");
          const role=await read('production-plan.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Production proposal unavailable.')
          const after=new URL(request.url??path,'http://localhost').searchParams.get('after')
          if(after!==null&&(!after||after.length>160))throw new BusinessApiError(422,'VALIDATION','Invalid proposal cursor.')
          const scope={projectId,planId}
          result=version?await getProposal(readTransaction!,scope,version):await listProposals(readTransaction!,scope,after)
        }else if(method==='POST'&&(resource==='proposal-preview'||resource==='proposals'&&proposals)&&tail.length===3&&planId){recordRoute(resource==='proposal-preview'?"/api/v1/projects/:projectId/production-plans/:planId/proposal-preview":"/api/v1/projects/:projectId/production-plans/:planId/proposals");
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
        }else if(resource==='revisions'&&tail[4]==='batches'){recordRoute("production-batch-parse");
          const revision=Number(version)
          if(!version||!/^[1-9]\d*$/.test(version)||revision>2147483647)
            throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
          const scope={projectId,planId:planId!,planRevision:revision}
          await read('workflow.execute')
          if(method==='GET'&&tail.length===5)
            {recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/batches");result=await listBatches(readTransaction!,scope,actor.userId,productionBatchEnabled||workflowRuntime?.fixtureEnabled()===true,productionBatchEnabled)}
          else if(method==='POST'&&workflowRuntime&&(productionBatchEnabled||workflowRuntime.fixtureEnabled())&&tail.length===6&&tail[5]==='prepare'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/batches/prepare");
            result=await write('workflow.execute','production-batch',planId!,(_svc,repos,_audit,client)=>
              prepareBatch(client,repos,pool,workflowRuntime!,scope,actor.userId,key!,body,productionBatchEnabled))
          }else if(method==='POST'&&workflowRuntime&&(productionBatchEnabled||workflowRuntime.fixtureEnabled())&&tail.length===7&&tail[6]==='control'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/batches/:batchId/control");
            result=await write('workflow.execute','production-batch-control',tail[5]!,(_svc,repos,_audit,client)=>
              controlBatch(client,repos,pool,workflowRuntime,scope,session,tail[5]!,key!,body,productionBatchEnabled))
          }else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','批次接口不存在。')}
        }else if(resource==='revisions'&&tail[4]==='tasks'&&tail.length>=7){recordRoute("production-task-parse");
          const revision=Number(version)
          if(!version||!/^[1-9]\d*$/.test(version)||revision>2147483647)
            throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
          const scope={projectId,planId:planId!,planRevision:revision,taskId:tail[5]!}
          const operation=tail[6],command=tail[7]
          if(operation==='results'){recordRoute("production-results-match");
            if(method==='GET'&&tail.length===7){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/results");
              await read('workflow.execute')
              const after=new URL(request.url||path,'http://localhost').searchParams.get('after')
              result=await productionCandidates(readTransaction!,scope,actor.userId,after)
            }else if(method==='GET'&&tail.length===8&&command==='selection'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/results/selection");
              await read('workflow.execute')
              const raw=new URL(request.url||path,'http://localhost').searchParams.get('before')
              if(raw!==null&&(!/^[1-9]\d*$/.test(raw)||Number(raw)>2147483647))
                throw new BusinessApiError(422,'VALIDATION','选择历史页码无效。')
              result=await selectionHistory(readTransaction!,scope,raw===null?null:Number(raw))
            }else if(method==='GET'&&tail.length===8&&command==='review'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/results/review");
              await read('production-plan.read')
              const raw=new URL(request.url||path,'http://localhost').searchParams.get('before')
              if(raw!==null&&(!/^[1-9]\d*$/.test(raw)||Number(raw)>2147483647))
                throw new BusinessApiError(422,'VALIDATION','审查历史页码无效。')
              result=await taskReviewHistory(readTransaction!,scope,raw===null?null:Number(raw))
            }else if(method==='POST'&&tail.length===8&&command==='selection'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/results/selection");
              result=await write('production-plan.write','production-task-selection',scope.taskId,(_svc,repos,_audit,client)=>
                saveSelection(client,repos,scope,actor.userId,key!,body))
            }else if(method==='POST'&&tail.length===8&&command==='review'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/results/review");
              result=await write('production-plan.write','production-task-review',scope.taskId,(_svc,repos,_audit,client)=>
                saveTaskReview(client,repos,scope,actor.userId,key!,body))
            }else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','制作任务成果接口不存在。')}
          }else if(operation==='completion'&&tail.length===7&&method==='GET'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/completion");
            await read('workflow.execute')
            result=await manualCompletion(readTransaction!,scope)
          }else if(operation==='completion'&&tail.length===7&&method==='POST'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/completion");
            if(Object.keys(body).length)throw new BusinessApiError(422,'VALIDATION','确认无需输入。')
            result=await write('production-plan.write','production-task-completion',scope.taskId,(_svc,_repo,_audit,client)=>
              manualCompletion(client,scope,actor.userId))
          }else if(operation==='runs'&&tail.length===7&&method==='GET'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/runs");
            const role=await read('production-plan.read')
            const full=role==='owner'||role==='editor'
            const before=new URL(request.url||path,'http://localhost').searchParams.get('before')
            result={...await productionExecutionHistory(readTransaction!,scope,full,before),canReadOutput:full,
              fixtureEnabled:full&&workflowRuntime?.fixtureEnabled()===true}
          }else if(operation==='runs'&&tail.length===11&&tail[8]==='outputs'&&tail[10]==='content'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/runs/:runId/outputs/:outputId/content");
            const role=await read('production-plan.read')
            if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','制作成果不可用。')
            result=await readProductionTaskOutput(readTransaction!,scope,tail[9]!,tail[7]!,actor.userId)
          }else if(operation==='runs'&&(tail.length===7&&method==='POST'||tail.length===8&&
            (command==='preflight'&&method==='POST'||command==='options'&&method==='GET'))){recordRoute(command==='preflight'?"/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/runs/preflight":command==='options'?"/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/runs/options":"/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision/tasks/:taskId/runs");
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
          }else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','制作任务接口不存在。')}
        }else if(method==='GET'){
          const role=await read('production-plan.read')
          const plans=new ProductionPlans(readTransaction!,projectId)
          const full=role==='owner'||role==='editor'
          if(tail.length===1){recordRoute("/api/v1/projects/:projectId/production-plans");result=await plans.list()}
          else if(tail.length===2){recordRoute("/api/v1/projects/:projectId/production-plans/:planId");result=await plans.detail(planId!,full)}
          else if(resource==='revisions'&&tail.length<=4){recordRoute(version===undefined?"/api/v1/projects/:projectId/production-plans/:planId/revisions":"/api/v1/projects/:projectId/production-plans/:planId/revisions/:revision");
            const revision=version===undefined?null:Number(version)
            if(version!==undefined&&(!/^[1-9]\d*$/.test(version)||Number(revision)>2147483647))
              throw new BusinessApiError(422,'VALIDATION','制作计划版本无效。')
            result=await plans.revisions(planId!,revision,full)
          }else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','制作计划接口不存在。')}
        }else{
          const action=method==='POST'&&tail.length===1?'create'
            :method==='PATCH'&&tail.length===3&&resource==='draft'?'draft'
            :method==='POST'&&tail.length===3&&resource==='brief'?'confirm-brief'
            :method==='POST'&&tail.length===3&&resource==='revisions'?'commit':null
          if(!action){recordRoute('unmatched');{recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','制作计划接口不存在。')}}
          recordRoute(action==='create'?'/api/v1/projects/:projectId/production-plans':action==='draft'?'/api/v1/projects/:projectId/production-plans/:planId/draft':action==='confirm-brief'?'/api/v1/projects/:projectId/production-plans/:planId/brief':'/api/v1/projects/:projectId/production-plans/:planId/revisions')
          result=await write('production-plan.write','production-plan',planId??null,(_svc,repos,_audit,client)=>
            new ProductionPlans(client,projectId).command(repos,actor.userId,key!,action,planId??null,body))
          status=action==='create'||action==='commit'?201:200
        }
      }
      else if(tail[0]==='workflows'&&tail[1]==='output-cards'){recordRoute("output-card-match");
        const cardId=tail[2],section=tail[3]
        if(method==='GET'){
          const role=await read('workflow.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Output Card not found.')
          const cards=new OutputCards(readTransaction!,projectId)
          if(tail.length===2){recordRoute("/api/v1/projects/:projectId/workflows/output-cards");
            const after=new URL(request.url||path,'http://localhost').searchParams.get('after')
            result=await cards.list(after,50)
          }else if(cardId&&tail.length===3){recordRoute("/api/v1/projects/:projectId/workflows/output-cards/:cardId");result=await cards.get(cardId)}
          else if(cardId&&section==='draft'&&tail.length===7&&tail[4]==='items'&&tail[6]==='content'){recordRoute("/api/v1/projects/:projectId/workflows/output-cards/:cardId/draft/items/:itemId/content");
            const item=await cards.draftItem(cardId,tail[5]!)
            if(item.executionId!==null)throw new BusinessApiError(404,'NOT_FOUND','Canvas result not found.')
            const [source]=await resolveCardExport(readTransaction!,projectId,[item])
            await finishRead(true)
            result=await previewCanvasOutput(source!,new URL(request.url||path,'http://localhost').searchParams.get('preview')==='true',storageProvider)
          }
          else if(cardId&&section==='versions'&&tail.length===4){recordRoute("/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions");
            const query=new URL(request.url||path,'http://localhost').searchParams
            const after=Number(query.get('after')??0),limit=Number(query.get('limit')??20)
            if(!Number.isInteger(after)||after<0||after>2147483647||!Number.isInteger(limit)||limit<1||limit>50){
              throw new BusinessApiError(422,'VALIDATION','Invalid Output Card history page.')
            }
            result=await cards.versions(cardId,after,limit)
          }else if(cardId&&section==='versions'&&(
            tail.length===6&&tail[5]==='zip'||tail.length===8&&tail[5]==='items'&&tail[7]==='download'
          )){recordRoute(tail.length===6?"/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions/:version/zip":"/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions/:version/items/:itemId/download");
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
          }else if(cardId&&section==='versions'&&(tail.length===5||tail.length===8&&tail[5]==='items'&&tail[7]==='content')){recordRoute(tail.length===5?"/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions/:version":"/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions/:version/items/:itemId/content");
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
          }else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','Output Card route not found.')}
        }else if(method==='POST'&&cardId&&section==='versions'&&tail.length===8&&tail[5]==='items'&&tail[7]==='promote'){recordRoute("/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions/:version/items/:itemId/promote");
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
          if(!create&&!save&&!confirm&&!addCanvas&&!addWorkflow){recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','Output Card route not found.')}
          recordRoute(create?'/api/v1/projects/:projectId/workflows/output-cards':save?'/api/v1/projects/:projectId/workflows/output-cards/:cardId/draft':confirm?'/api/v1/projects/:projectId/workflows/output-cards/:cardId/versions':addCanvas?(createWithItems?'/api/v1/projects/:projectId/workflows/output-cards/canvas-items':'/api/v1/projects/:projectId/workflows/output-cards/:cardId/canvas-items'):(createWithItems?'/api/v1/projects/:projectId/workflows/output-cards/workflow-items':'/api/v1/projects/:projectId/workflows/output-cards/:cardId/workflow-items'))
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
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&method==='GET'&&tail.length===4){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/outputs");
        await read('workflow.read','workflow_executions',tail[2])
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true)
        const query=new URL(request.url||path,'http://localhost').searchParams
        result=await workflowRuntime.outputs(projectId,tail[2]!,actor.userId,readTransaction!,query,
          config.environment!=='production'&&query.get('includeTextPromotion')==='true')
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='content'&&method==='GET'&&tail.length===6){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/content");
        const client=readTransaction!
        const active=await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actor.userId])
        if(!active.rowCount)throw new IdentityError('UNAUTHENTICATED','User is no longer active.',401)
        await read('workflow.read','workflow_executions',tail[2])
        result=await readOutputContent(client,projectId,tail[2]!,tail[4]!,actor.userId,()=>finishRead(true),new URL(request.url||path,'http://localhost').searchParams.get('preview')==='true')
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='promote'&&method==='GET'&&tail.length===6){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promote");
        await read('workflow.read','workflow_executions',tail[2])
        await read('asset.read')
        result=await readImagePromotion(readTransaction!,projectId,tail[2]!,tail[4]!)
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='promote'&&method==='POST'&&tail.length===6){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promote");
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
      else if(tail.length===0&&method==='GET'){recordRoute("/api/v1/projects/:projectId");await read('project.read');result=await svc.project(projectId)}
      else if(tail[0]==='context'&&tail.length===1&&method==='GET'){recordRoute("/api/v1/projects/:projectId/context");await read('project.read');result=(await svc.project(projectId)).context}
      else if(tail.length===0&&method==='PATCH'){recordRoute("/api/v1/projects/:projectId");
        const output=await write('project.settings.write','project',projectId,(service)=>service.updateProject(projectId,Number(body.expectedRevision),body as {name:unknown;description:unknown;visualStyle:unknown;constraints:unknown}))
        result=output
      }
      else if(tail[0]==='canvases'&&tail.length===1&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases");await read('canvas.read');result={canvases:await svc.listCanvases(projectId)}}
      else if(tail[0]==='canvases'&&tail.length===1&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases");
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
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='generations'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/generations");
        await read('canvas.read','canvases',tail[1])
        const conversations=new ConversationRepository(authorizationDb)
        const [runs,nodeRuns]=await Promise.all([
          conversations.pendingCanvasGenerations(projectId,tail[1]!),
          conversations.canvasNodeRuns(projectId,tail[1]!,true),
        ])
        result={runs,nodeRuns}
      }
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='generations'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/generations/:generationId");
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
      else if(tail[0]==='canvases'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId");await read('canvas.read','canvases',tail[1]);result=await svc.canvas(projectId,tail[1]!)}
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-binding-upgrades'&&tail[3]==='preview'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-binding-upgrades/preview");await read('canvas.read','canvases',tail[1]);if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid upgrade preview.');result=await svc.previewCanvasBindingRevisionUpgrade(projectId,tail[1]!,body as never)}
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-binding-upgrades'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-binding-upgrades");if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid binding upgrade commit.');result=await write('canvas.write','canvas-binding-upgrade',tail[1]!,service=>service.commitCanvasBindingRevisionUpgrade(projectId,tail[1]!,{...body,actorId:actor.userId,idempotencyKey:key!} as never))}
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-placement'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-placement");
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
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-bindings'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-bindings");await read('canvas.read','canvases',tail[1]);result=await svc.listCanvasWorkflowBindings(projectId,tail[1]!,readRole)}
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-bindings/:bindingId");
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
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='DELETE'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-bindings/:bindingId");
        result=await write('canvas.write','canvas-binding',tail[1]!,async service=>{
          if(Object.keys(body).some(key=>key!=='expectedRevision')||typeof body.expectedRevision!=='number')throw new BusinessApiError(422,'VALIDATION','Workflow unbinding request is invalid.')
          return service.unbindCanvasWorkflowNode(projectId,tail[1]!,body.expectedRevision,tail[3]!)
        })
      }
      else if(tail[0]==='canvases'&&tail.length===5&&tail[2]==='objects'&&(tail[4]==='remove-background'||tail[4]==='text-to-image')&&method==='POST'){recordRoute(tail[4]==='remove-background'?"/api/v1/projects/:projectId/canvases/:canvasId/objects/:objectId/remove-background":"/api/v1/projects/:projectId/canvases/:canvasId/objects/:objectId/text-to-image");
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
      else if(tail[0]==='canvases'&&tail.length===2&&method==='PATCH'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId");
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
      else if(tail[0]==='assets'||tail[0]==='storage'){
        recordRoute('resource-match')
        const handled=await handleProjectResources({request,path,method,tail,body,projectId,actor,key}, {
          svc,read,write,readClient:readTransaction,requireStorage:()=>storageRequired(storage),storageProvider,
          authorizeResource:(client,resource,id,parentId)=>authorization.authorizeResource(client,projectId,resource,id,parentId),
          authorizeCanvasWrite:client=>authorization.authorizeProject(client,actor.userId,projectId,'canvas.write',true),
        },recordRoute)
        if(!handled.matched){recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','API route not found.')}
        result=handled.data;status=handled.status
      }
      else if(tail[0]==='agent-models'&&tail.length===1&&method==='GET'){recordRoute("/api/v1/projects/:projectId/agent-models");
        await read('agent.read')
        result=agentModels()
      }
      else if(tail[0]==='conversations'&&method==='GET'&&tail.length<=2){recordRoute(tail.length===1?"/api/v1/projects/:projectId/conversations":"/api/v1/projects/:projectId/conversations/:conversationId");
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
      else if(tail[0]==='conversations'&&tail.length===4&&['rerun','continue'].includes(tail[2]!)&&method==='POST'){recordRoute(tail[2]==='rerun'?"/api/v1/projects/:projectId/conversations/:conversationId/rerun/:runId":"/api/v1/projects/:projectId/conversations/:conversationId/continue/:runId");
        if(body.directSkill!==undefined)throw new BusinessApiError(422,'VALIDATION','恢复任务沿用原始资产工具参数。')
        await authorization.authorizeProject(pool,actor.userId,projectId,'agent.execute')
        const {rows:[original]}=await pool.query<{content:string}>(`
          SELECT m.content FROM agent_conversation_runs r JOIN agent_messages m ON m.id=r.message_id
          WHERE r.project_id=$1 AND r.conversation_id=$2 AND r.task_run_id=$3`,[projectId,tail[1]!,tail[3]!])
        if(!original)throw new BusinessApiError(404,'NOT_FOUND','原始执行不存在。')
        result=await new DirectorService(pool,identity).submit({projectId,conversationId:tail[1]!,...(tail[2]==='continue'?{continueFrom:tail[3]!}:{rerunId:tail[3]!}),prompt:original.content,actorId:actor.userId,session,key:key!,requestId})
        status=202
      }
      else if(tail[0]==='conversations'&&tail.length===2&&(method==='PATCH'||method==='DELETE')){recordRoute("/api/v1/projects/:projectId/conversations/:conversationId");
        const id=tail[1]!,title=method==='PATCH'&&typeof body.title==='string'?body.title.trim():null
        if(method==='PATCH'&&(!title||title.length>80||/[\r\n]/.test(title)))
          throw new BusinessApiError(422,'VALIDATION','会话名称须为 1–80 个字符，且为单行。')
        result=await write('agent.execute','agent-conversation',id,async(_service,_repositories,_audit,client)=>{
          if(!await new ConversationRepository(client).updateHistory(projectId,id,title))
            throw new BusinessApiError(404,'NOT_FOUND','对话不存在。')
          return {id}
        })
      }
      else if(tail[0]==='conversations'&&tail[2]==='context-proposals'&&tail.length===4&&method==='POST'){recordRoute("/api/v1/projects/:projectId/conversations/:conversationId/context-proposals/:proposalId");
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
      else if(tail[0]==='conversations'&&method==='POST'&&(tail.length===1||tail.length===3&&tail[2]==='messages')){recordRoute(tail.length===1?"/api/v1/projects/:projectId/conversations":"/api/v1/projects/:projectId/conversations/:conversationId/messages");
        if(process.env.FORGE_AGENT_RUNTIME_ENABLED==='false'&&config.environment!=='test')throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true)
        if(body.directSkill!==undefined && Object.keys(body).some(key=>!['directSkill','canvasId','prompt','imageCount'].includes(key)))
          throw new BusinessApiError(422,'VALIDATION','资产工具需单独提交。')
        result=await new DirectorService(pool,identity).submit({projectId,conversationId:tail[1],canvasId:body.canvasId,
          directSkill:body.directSkill,prompt:body.prompt,productionTask:body.productionTask,productionSource:body.productionSource,imageCount:body.imageCount,generationType:body.generationType,modelId:body.modelId,referenceObjectId:body.referenceObjectId,referenceMaterialId:body.referenceMaterialId,contextObjectId:body.contextObjectId,quotedReplyId:body.quotedReplyId,aspectRatio:body.aspectRatio,imageSize:body.imageSize,output:body.output,actorId:actor.userId,session,key:key!,requestId})
        status=202
      }
      else if(tail[0]==='tasks'&&tail.length===1&&method==='GET'){recordRoute("/api/v1/projects/:projectId/tasks");await read('agent.read');result={tasks:relatedProjection(await svc.listTasks(projectId),readRole)}}
      else if(tail[0]==='tasks'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/tasks/:taskId");
        const role=await read('agent.read','tasks',tail[1])
        const detail=await svc.task(projectId,tail[1]!),plan=detail.plan as {status?:string;revision?:number}|null
        const planDetail=detail.planDetail as ServerPlanDetail|null
        const reviewValidation=(role==='owner'||role==='editor')&&isTaskCreator(detail.task,actor.userId)&&
          plan?.status==='awaiting_confirmation'&&plan.revision===planDetail?.planRevision&&planDetail?.review?.validatedAt
          ?await currentReviewValidation(readTransaction!,svc,projectId,actor.userId,planDetail):undefined
        result=relatedProjection({...detail,reviewValidation},role)
      }
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='invocations'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/tasks/:taskId/invocations");await read('agent.read','tasks',tail[1]);result={invocations:relatedProjection(await svc.invocations(projectId,tail[1]!),readRole)}}
      else if(tail[0]==='tasks'&&tail.length===1&&method==='POST'){recordRoute("/api/v1/projects/:projectId/tasks");if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.createTask({projectId,actorId:actor.userId,session,intent:body.intent,assetVersionIds:body.assetVersionIds,idempotencyKey:key!,requestId});status=201}
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='plan'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/tasks/:taskId/plan");if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.plan({projectId,taskId:tail[1]!,actorId:actor.userId,session,runtimeMode:body.runtimeMode??'tokenbox',idempotencyKey:key!,requestId});status=201}
      else if(tail[0]==='tasks'&&tail.length===3&&['revise','validate'].includes(tail[2]!)&&method==='POST'){recordRoute(tail[2]==='revise'?"/api/v1/projects/:projectId/tasks/:taskId/revise":"/api/v1/projects/:projectId/tasks/:taskId/validate");
        if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true)
        result=await agentRuntime.reviewPlan({projectId,taskId:tail[1]!,actorId:actor.userId,session,expectedRevision:body.expectedRevision,
          idempotencyKey:key!,requestId,edit:tail[2]==='revise'?{goal:body.goal,steps:body.steps}:undefined})
      }
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='confirm'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/tasks/:taskId/confirm");if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.confirmAndQueue({projectId,taskId:tail[1]!,actorId:actor.userId,session,expectedRevision:body.expectedRevision,idempotencyKey:key!,requestId});status=202}
      else if(tail[0]==='runs'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/runs/:runId");await read('agent.read','task_runs',tail[1]);result=relatedProjection(await svc.run(projectId,tail[1]!),readRole)}
      else if(tail[0]==='runs'&&tail.length===3&&tail[2]==='control'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/runs/:runId/control");
        const action=body.action;if(!['pause','resume','cancel'].includes(String(action)))throw new BusinessApiError(422,'VALIDATION','Control action must be pause, resume, or cancel.')
        result=await write('agent.execute','agent-run-control',tail[1]!,async(_service,_repositories,_audit,client)=>{
          const found=await client.query<{id:string}>('SELECT id FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,tail[1]!]);if(!found.rowCount)throw new BusinessApiError(404,'NOT_FOUND','Agent execution not found.')
          return new AgentJobQueue(pool).setControl(projectId,found.rows[0]!.id,actor.userId,action as 'pause'|'resume'|'cancel')
        });status=202
      }
      else if(tail[0]==='workflows'&&tail[1]==='node-manifests'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/node-manifests");
        await read('workflow.read')
        const integration=textForProject(projectId)
        result={manifests:registry.manifests,maxPromptBytes:integration?.maxPromptBytes,models:{
          text:integration?[integration.model]:[],
          vision:integration?.registry.manifests.some(item=>item.typeId==='ai.text.generate@1'&&item.executable&&
            item.inputs.some(port=>port.id==='image'))?[integration.model]:[],
          image:integration?.imageModel?[integration.imageModel]:[],
        }}
      }
      else if(tail[0]==='workflows'&&tail[1]==='catalog'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/catalog");
        const role=await read('workflow.read')
        result=await listManagedWorkflows(authorizationDb,projectId,role==='owner'||role==='editor',new URL(request.url||path,'http://localhost').searchParams)
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===4&&method==='GET'&&['revisions','canvas-locations'].includes(tail[3]!)){recordRoute(tail[3]==='revisions'?"/api/v1/projects/:projectId/workflows/definitions/:definitionId/revisions":"/api/v1/projects/:projectId/workflows/definitions/:definitionId/canvas-locations");
        const role=await read('workflow.read','workflow_definitions',tail[2])
        const query=new URL(request.url||path,'http://localhost').searchParams
        if(tail[3]==='revisions')result=await listManagedRevisions(authorizationDb,projectId,tail[2]!,query)
        else {
          await read('canvas.read')
          result=role==='owner'||role==='editor'?await managedCanvasLocations(authorizationDb,projectId,tail[2]!,query):{items:[]}
        }
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===4&&method==='POST'&&['copy','archive'].includes(tail[3]!)){recordRoute(tail[3]==='copy'?"/api/v1/projects/:projectId/workflows/definitions/:definitionId/copy":"/api/v1/projects/:projectId/workflows/definitions/:definitionId/archive");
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
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/definitions");await read('workflow.read');result={definitions:(await svc.listWorkflowDefinitions(projectId)).map(value=>definitionProjection(value,readRole))}}
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/definitions/:definitionId");
        await read('workflow.read','workflow_definitions',tail[2])
        const query=new URL(request.url||path,'http://localhost').searchParams,rawRevision=query.get('revision')
        if(rawRevision!==null&&(!/^[1-9]\d*$/.test(rawRevision)||!Number.isSafeInteger(Number(rawRevision))))throw new BusinessApiError(400,'INVALID_REVISION','Revision must be a positive integer.')
        const definition=await svc.workflowDefinition(projectId,tail[2]!,rawRevision===null?undefined:Number(rawRevision))
        result=definitionProjection(definition,readRole)
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===2&&method==='POST'){recordRoute("/api/v1/projects/:projectId/workflows/definitions");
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
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='PATCH'){recordRoute("/api/v1/projects/:projectId/workflows/definitions/:definitionId");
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
      else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/text-runs");
        const role=await read('workflow.read')
        const integration=textForProject(projectId)
        const enabled=Boolean(integration&&(role==='owner'||role==='editor'))
        const currentImageModel=enabled?await imageModelFor(integration):undefined
        result={enabled,templates:enabled&&integration?[
          {id:workflowTextTemplateId,maxPromptBytes:integration.maxPromptBytes},
          ...(integration.imageModel?[{id:workflowImageTextTemplateId,maxPromptBytes:integration.maxPromptBytes}]:[]),
          ...(currentImageModel?[{id:workflowImageTemplateId,maxPromptBytes:integration.maxPromptBytes,model:currentImageModel}]:[]),
        ]:[]}
      }
      else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='POST'){recordRoute("/api/v1/projects/:projectId/workflows/text-runs");
        await authorization.authorizeProject(pool,actor.userId,projectId,'workflow.execute')
        const integration=textForProject(projectId)
        if(!workflowRuntime||!integration)throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Text generation is unavailable for this project.')
        const currentTextModel=(await textModelFor(integration))??integration.model
        const currentImageModel=await imageModelFor(integration)
        if(body.templateId===workflowImageTemplateId&&!currentImageModel)
          throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Image generation is unavailable for this project.')
        const input=readTextTemplateInput(body,integration.maxPromptBytes,Boolean(currentImageModel),currentImageModel)
        const resolvedIntegration={...integration,model:currentTextModel,...(currentImageModel?{imageModel:currentImageModel}:{})}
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
          const definition=await service.saveWorkflowDefinition(projectId,textTemplateDefinition(resolvedIntegration,input.prompt,input.templateId===workflowImageTemplateId?'image':input.templateId===workflowImageTextTemplateId))
          const snapshot={definitionId:definition.id,definitionRevision:definition.revision}
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:operation,actorId:actor.userId,idempotencyKey:actorKey,payloadHash,resultSnapshot:snapshot,committedAt:new Date().toISOString()})
          return snapshot
        })
        const created=await workflowRuntime.create(projectId,actor.userId,session,`text-template:${actorKey}`,{...prepared,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]},requestId)
        const execution=created.result.execution
        result={templateId:input.templateId,...prepared,executionId:execution.id,taskRunId:execution.taskRunId,outputNodeId:'generate',pollUrl:`/api/v1/projects/${projectId}/workflows/executions/${execution.id}`,replayed:created.result.replayed}
        status=created.status
      }
      else if(tail[0]==='workflows'&&tail[1]==='execution-capabilities'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/execution-capabilities");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true);result=await workflowRuntime.capabilities(projectId,actor.userId)}
      else if(tail[0]==='canvases'&&tail[2]==='workflow-input-options'&&tail.length===3&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-input-options");
        const role=await read('canvas.read','canvases',tail[1])
        await read('workflow.read')
        if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Workflow input options not found.')
        result={images:await eligibleWorkflowImages(authorizationDb,projectId,tail[1]!)}
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail[3]==='text'&&tail.length===4&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-authoring/text");
        const role=await read('canvas.read','canvases',tail[1])
        const integration=textForProject(projectId)
        result=await canvasWorkflowCapability(role==='owner'||role==='editor'?integration:undefined)
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail[3]==='text'&&tail.length===4&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-authoring/text");
        result=await write('canvas.write','canvas-text-workflow',tail[1]!,async(service,repos,_audit,client)=>{
          await authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true)
          const integration=textForProject(projectId)
          if(!integration)throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','此项目尚未启用文本 Workflow。')
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,tail[1]])
          const imageModel=await imageModelFor(integration)
          return createCanvasTextWorkflow(service,repos,{...integration,imageModel},projectId,tail[1]!,actor.userId,key!,body)
        })
        status=201
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail.length===3&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-authoring");
        const role=await read('canvas.read','canvases',tail[1])
        const model=textForProject(projectId)?.imageModel
        const manifests=registry.manifests.filter(manifest=>manifest.registryVersion===canvasImageSource.registryVersion||manifest.registryVersion===fixtureMultiReference.registryVersion||
          manifest.typeId==='asset.text@1'&&manifest.executable)
        result={enabled:Boolean(d2?.multiImageFixture&&model&&manifests.length>=4&&(role==='owner'||role==='editor')),model,manifests,
          maxCanvasOutputs,maxGenerators:workflowGenerationLimit(),maxReferenceImages:manifests.some(manifest=>manifest.registryVersion===fixtureMultiReference.registryVersion)?fixtureMultiReference.maxImages:1}
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail.length===3&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-authoring");
        result=await write('canvas.write','canvas',tail[1]!,async(service,repos,_audit,client)=>{
          await authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true)
          if(!d2?.multiImageFixture||!textForProject(projectId)?.imageModel||!registry.resolve(canvasImageSource.type,2,canvasImageSource.registryVersion))
            throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Canvas Workflow authoring is unavailable.')
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[projectId,tail[1]])
          return saveCanvasWorkflow(service,repos,client,registry,projectId,tail[1]!,actor.userId,key!,body)
        })
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-outputs'){
        recordRoute('canvas-output-match')
        const handled=await handleCanvasOutputs(method,tail,body,request.url,path,projectId,actor.userId,session,key,requestId,
          workflowRuntime,readTransaction,read,write,
          client=>authorization.authorizeProject(client,actor.userId,projectId,'workflow.write',true),
          ()=>Boolean(d2&&!textForProject(projectId)),recordRoute)
        status=handled.status
        result=handled.data
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&tail[4]==='projection'&&tail.length===5&&method==='GET'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-executions/:executionId/projection");
        await read('canvas.read','canvases',tail[1])
        await read('workflow.read')
        result=await canvasProjectionStatus(authorizationDb,projectId,tail[1]!,tail[3]!)
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&tail[4]==='projection'&&tail.length===5&&method==='POST'){recordRoute("/api/v1/projects/:projectId/canvases/:canvasId/workflow-executions/:executionId/projection");
        if(Object.keys(body).some(key=>key!=='sinkNodeId')||
          body.sinkNodeId!==undefined&&(typeof body.sinkNodeId!=='string'||!body.sinkNodeId))
          throw new BusinessApiError(400,'INVALID_REQUEST','Canvas projection only accepts a sink node ID.')
        result=await write('canvas.write','canvas',tail[1]!,async(_service,_repos,_audit,client)=>
          projectCanvasOutput(pool,client,projectId,tail[3]!,actor.userId,tail[1]!,body.sinkNodeId as string|undefined))
      }
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&(tail.length===3||tail.length===4&&tail[3]==='preflight')&&method==='POST'){recordRoute(tail.length===4?"/api/v1/projects/:projectId/canvases/:canvasId/workflow-executions/preflight":"/api/v1/projects/:projectId/canvases/:canvasId/workflow-executions");
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true)
        const {expectedCanvasRevision,...command}=body,canvas={canvasId:tail[1]!,expectedCanvasRevision:Number(expectedCanvasRevision)}
        if(typeof expectedCanvasRevision!=='number')throw new BusinessApiError(400,'INVALID_REQUEST','expectedCanvasRevision is required.')
        if(tail[3]==='preflight')result=await workflowRuntime.preflight(projectId,actor.userId,command,canvas)
        else {const created=await workflowRuntime.create(projectId,actor.userId,session,key!,command,requestId,canvas);result={executionId:created.result.execution.id,replayed:created.result.replayed};status=created.status}
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/executions");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.list(projectId,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===3&&tail[2]==='preflight'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/workflows/executions/preflight");
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true)
        result=await workflowRuntime.preflight(projectId,actor.userId,body)
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='POST'){recordRoute("/api/v1/projects/:projectId/workflows/executions");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);const created=await workflowRuntime.create(projectId,actor.userId,session,key!,body,requestId);result={executionId:created.result.execution.id,jobId:created.result.job.id,taskRunId:created.result.execution.taskRunId,workflowId:created.result.execution.workflowDefinitionId,definitionRevision:created.result.execution.workflowRevision,status:created.result.execution.status,revision:1,selectedNodeIds:created.result.execution.nodeRuns.map(node=>node.nodeId),createdAt:created.result.execution.createdAt,pollUrl:`/api/v1/projects/${projectId}/workflows/executions/${created.result.execution.id}`,replayed:created.result.replayed};status=created.status}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===3&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.detail(projectId,tail[2]!,actor.userId)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='nodes'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/nodes");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.nodes(projectId,tail[2]!,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='logs'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/logs");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.events(projectId,tail[2]!,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='cancel'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/cancel");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);if(Object.keys(body).some(name=>name!=='expectedRevision')||!Object.hasOwn(body,'expectedRevision'))throw new BusinessApiError(400,'INVALID_REQUEST','Cancel request only accepts expectedRevision.');result=await workflowRuntime.cancel(projectId,tail[2]!,actor.userId,session,body.expectedRevision,requestId);status=result&&typeof result==='object'&&'cancelRequested'in result&&(result as {cancelRequested:boolean}).cancelRequested?202:200}
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='retry'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/workflows/executions/:executionId/retry");if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);if(Object.keys(body).some(name=>!['expectedRevision','reuseSuccessfulOutputs'].includes(name))||!Object.hasOwn(body,'expectedRevision')||typeof body.reuseSuccessfulOutputs!=='boolean')throw new BusinessApiError(400,'INVALID_REQUEST','Retry request is invalid.');result=await workflowRuntime.retry(projectId,tail[2]!,actor.userId,body.expectedRevision)}
      else if(tail[0]==='reviews'&&tail.length===1&&method==='GET'){recordRoute("/api/v1/projects/:projectId/reviews");await read('review.read');result={reviews:await svc.listReviews(projectId)}}
      else if(tail[0]==='reviews'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/reviews/:reviewId");await read('review.read','reviews',tail[1]);result=await svc.review(projectId,tail[1]!)}
      else if(tail[0]==='reviews'&&tail.length===3&&tail[2]==='decision'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/reviews/:reviewId/decision");return unavailable('review.decide','review-decision')}
      else if(tail[0]==='reviews'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/reviews");return unavailable('review.create','review')}
      else if(tail[0]==='exports'&&tail.length===1&&method==='GET'){recordRoute("/api/v1/projects/:projectId/exports");await read('export.read');result={exports:await svc.listExports(projectId)}}
      else if(tail[0]==='exports'&&tail.length===1&&method==='POST'){recordRoute("/api/v1/projects/:projectId/exports");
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
      else if(tail[0]==='exports'&&tail.length===2&&method==='GET'){recordRoute("/api/v1/projects/:projectId/exports/:exportId");await read('export.read','exports',tail[1]);result=await svc.export(projectId,tail[1]!)}
      else if(tail[0]==='exports'&&tail.length===3&&tail[2]==='download'&&method==='GET'){recordRoute("/api/v1/projects/:projectId/exports/:exportId/download");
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
      else if(tail[0]==='exports'&&tail.length===3&&tail[2]==='generate'&&method==='POST'){recordRoute("/api/v1/projects/:projectId/exports/:exportId/generate");
        if(Object.keys(body).length)throw new BusinessApiError(400,'INVALID_REQUEST','Text export generation does not accept file or source overrides.')
        result=await write('export.create','export-generation',tail[1]!,async(_service,repositories,_audit,client)=>{
          if(!await authorization.authorizeResource(client,projectId,'exports',tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','Export not found in this project.')
          const record=await repositories.exports.get(projectId,tail[1]!)
          return record?.format==='zip' ? generateZipExport(client,repositories,projectId,tail[1]!,storageProvider) : generateTextExport(client,repositories,projectId,tail[1]!)
        })
      }
      else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','API route not found.')}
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

function hash(value:string):string { return createHash('sha256').update(value).digest('hex') }
