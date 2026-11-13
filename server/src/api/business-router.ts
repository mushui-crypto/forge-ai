import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Pool, PoolClient } from 'pg'
import type { ServerConfig } from '../config/env.ts'
import { definitionProjection, relatedProjection, withoutCredentials } from '../modules/workflow-projection/response.ts'
import type { ProjectAction, ProjectRole, ScopedResource } from '../modules/authorization/policy.ts'
import { AuthorizationService } from '../modules/authorization/service.ts'
import { SecurityAuditService } from '../modules/authorization/security-audit.ts'
import { IdentityError, IdentityService } from '../modules/identity/service.ts'
import { ServerModeService } from '../modules/server-mode/service.ts'
import { createPostgresRepositories, PersistenceError, withTransaction } from '../persistence/postgres.ts'
import { resolveAuthContext } from '../middleware/auth.ts'
import { createStorageProviderFromEnvironment } from '../modules/storage/provider.ts'
import { StorageError, StorageService } from '../modules/storage/service.ts'
import { ServerAgentOrchestrator, AgentRuntimeError } from '../modules/agent-runtime/orchestrator.ts'
import { AgentJobQueue } from '../modules/agent-runtime/job-queue.ts'
import { WorkflowExecutionApi, WorkflowExecutionApiError } from '../modules/workflow-runtime/api.ts'
import { readTextTemplateInput, textTemplateDefinition, workflowTextTemplateId, type WorkflowTextIntegration } from '../modules/workflow-runtime/text-template.ts'
import {readOutputContent} from '../modules/workflow-runtime/output-reader.ts'
import {readCommittedInlineOutputs} from '../modules/workflow-runtime/outputs.ts'
import {promoteOutput,readImagePromotion} from '../modules/workflow-runtime/promotion.ts'
import { generateTextExport, readTextExport } from '../modules/server-mode/text-export.ts'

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
function isBusinessPath(path:string):boolean { return /^\/api\/v1\/projects\/[^/]+(?:\/(?:context|canvases|assets|tasks|runs|workflows|reviews|exports|storage)(?:\/.*)?|$)/.test(path) }
function pgError(error:unknown):BusinessApiError {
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
export function createBusinessApiHandler(pool:Pool|undefined, identity:IdentityService|undefined, config:AuthConfig,workflowOptions?:ConstructorParameters<typeof WorkflowExecutionApi>[2],d2?:WorkflowTextIntegration) {
  if (workflowOptions && config.environment !== 'test') throw new Error('Workflow test injection requires environment=test.')
  const authorization=new AuthorizationService()
  const agentRuntime=pool&&identity?new ServerAgentOrchestrator(pool,identity):undefined
  const workflowRuntime=pool&&identity?new WorkflowExecutionApi(pool,identity,d2?{registry:d2.registry,d2ProjectId:d2.projectId,simulation:d2.simulation}:workflowOptions):undefined
  const storageProvider=createStorageProviderFromEnvironment()
  const storage=storageProvider?new StorageService(storageProvider):undefined
  return async function handle(request:IncomingMessage,path:string,body:Record<string,unknown>,requestId:string):Promise<Result|null>{
    if(!isBusinessPath(path))return null
    const method=request.method||'GET'
    if(/^\/api\/v1\/projects\/[^/]+$/.test(path)&&!['GET','PATCH'].includes(method))return null
    let authenticatedUserId:string|undefined
    let readTransaction:PoolClient|undefined
    const finishRead=async(commit:boolean)=>{if(!readTransaction)return;const client=readTransaction;readTransaction=undefined;try{await client.query(commit?'COMMIT':'ROLLBACK')}finally{client.release()}}
    try {
      if(!pool||!identity)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Server project storage is not configured.',true)
      const parts=path.split('/').filter(Boolean).map(decodeURIComponent),projectId=parts[3]
      if(!projectId)throw new BusinessApiError(404,'NOT_FOUND','Resource not found.')
      const sessionToken=decodeCookie(cookie(request,sessionCookie(config.environment))),session=await identity.authenticate(sessionToken),auth=resolveAuthContext(session)
      if(!session||!auth)throw new BusinessApiError(401,'UNAUTHENTICATED','Sign in is required.')
      authenticatedUserId=auth.userId
      if(['POST','PATCH','PUT','DELETE'].includes(method)){
        const origin=request.headers.origin,referer=request.headers.referer
        const originOk=typeof origin==='string'?config.corsOrigins.has(origin):typeof referer==='string'&&(()=>{try{return config.corsOrigins.has(new URL(referer).origin)}catch{return false}})()
        const csrf=request.headers['x-csrf-token'],csrfHeader=typeof csrf==='string'?csrf:undefined
        if(!originOk||!identity.verifyCsrf(session,csrfHeader)||decodeCookie(cookie(request,CSRF_COOKIE))!==csrfHeader)throw new BusinessApiError(403,'CSRF','A valid origin and CSRF token are required.')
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
      const svc=new ServerModeService(createPostgresRepositories(pool,readTransaction?{client:readTransaction}:undefined))
      const read=async(action:ProjectAction,resource?:ScopedResource,resourceId?:string,parentId?:string)=>{
        readRole = await authorization.authorizeProject(authorizationDb,actor.userId,projectId,action,Boolean(readTransaction))
        if(resource&&resourceId&&!await authorization.authorizeResource(authorizationDb,projectId,resource,resourceId,parentId))throw new BusinessApiError(404,'NOT_FOUND','Resource not found in this project.')
        return readRole
      }
      const write=async<T>(action:ProjectAction,resourceType:string,resourceId:string|null,fn:(service:ServerModeService,repositories:ReturnType<typeof createPostgresRepositories>,audit:SecurityAuditService,client:PoolClient)=>Promise<T>):Promise<T>=>{
        try{return await withTransaction(pool,async({client})=>{
          await identity.lockActiveSession(client,session)
          await authorization.authorizeProject(client,actor.userId,projectId,action,true)
          const repositories=createPostgresRepositories(pool,{client}),service=new ServerModeService(repositories,d2?.projectId===projectId?d2.registry:undefined),audit=new SecurityAuditService(client)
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
      const tail=parts.slice(4)
      if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&method==='GET'&&tail.length===4){
        await read('workflow.read','workflow_executions',tail[2])
        const query=new URL(request.url||path,'http://localhost').searchParams,limit=Number(query.get('limit')??20)
        if(!Number.isInteger(limit)||limit<1||limit>50)throw new BusinessApiError(400,'INVALID_LIMIT','Output limit must be from 1 to 50.')
        let after=''
        if(query.has('cursor')){try{const cursor=JSON.parse(Buffer.from(query.get('cursor')!,'base64url').toString('utf8'));if(cursor.projectId!==projectId||cursor.executionId!==tail[2]||typeof cursor.nodeRunId!=='string')throw Error();after=cursor.nodeRunId}catch{throw new BusinessApiError(400,'INVALID_CURSOR','Output cursor does not match this Run.')}}
        const rows=await readCommittedInlineOutputs(readTransaction!,projectId,tail[2]!,after,limit,config.environment!=='production'&&query.get('includeTextPromotion')==='true'),page=rows.slice(0,limit)
        result={items:page.map(row=>({nodeRunId:row.nodeRunId,attempt:row.attempt,batchId:row.batchId,legacy:row.legacy,slots:row.slots})),nextCursor:rows.length>limit?Buffer.from(JSON.stringify({projectId,executionId:tail[2],nodeRunId:page.at(-1)!.nodeRunId})).toString('base64url'):null}
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='content'&&method==='GET'&&tail.length===6){
        const client=readTransaction!
        const active=await client.query("SELECT id FROM identity_users WHERE id=$1 AND status='active' FOR SHARE",[actor.userId])
        if(!active.rowCount)throw new IdentityError('UNAUTHENTICATED','User is no longer active.',401)
        await read('workflow.read','workflow_executions',tail[2])
        result=await readOutputContent(client,projectId,tail[2]!,tail[4]!,actor.userId,()=>finishRead(true))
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
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi','canvas.create',key!)
          if(previous){if(previous.payload_hash!==hash(inputHash))throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return previous.result_snapshot}
          const canvas=await service.createCanvas(projectId)
          const receipt={id:randomUUID(),service:'ServerModeApi',operationName:'canvas.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:hash(inputHash),resultSnapshot:canvas,committedAt:new Date().toISOString()}
          await repositories.journal.recordReceipt(projectId,receipt)
          return canvas
        });status=201
      }
      else if(tail[0]==='canvases'&&tail.length===2&&method==='GET'){await read('canvas.read','canvases',tail[1]);result=await svc.canvas(projectId,tail[1]!)}
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-binding-upgrades'&&tail[3]==='preview'&&method==='POST'){await read('canvas.read','canvases',tail[1]);if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid upgrade preview.');result=await svc.previewCanvasBindingRevisionUpgrade(projectId,tail[1]!,body as never)}
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-binding-upgrades'&&method==='POST'){if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid binding upgrade commit.');result=await write('canvas.write','canvas-binding-upgrade',tail[1]!,service=>service.commitCanvasBindingRevisionUpgrade(projectId,tail[1]!,{...body,actorId:actor.userId,idempotencyKey:key!} as never))}
      else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-bindings'&&method==='GET'){await read('canvas.read','canvases',tail[1]);result=await svc.listCanvasWorkflowBindings(projectId,tail[1]!,readRole)}
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='POST'){
        result=await write('canvas.write','canvas-binding',tail[1]!,async service=>{
          if(Object.keys(body).some(key=>!['expectedRevision','workflowDefinitionId','definitionRevision','nodeId'].includes(key))||typeof body.expectedRevision!=='number'||typeof body.workflowDefinitionId!=='string'||typeof body.nodeId!=='string'||!Number.isSafeInteger(body.definitionRevision))throw new BusinessApiError(422,'VALIDATION','Workflow binding request is invalid.')
          return service.bindCanvasWorkflowNode(projectId,tail[1]!,body.expectedRevision,tail[3]!,{workflowDefinitionId:body.workflowDefinitionId,definitionRevision:Number(body.definitionRevision),nodeId:body.nodeId,bindingVersion:1})
        })
      }
      else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='DELETE'){
        result=await write('canvas.write','canvas-binding',tail[1]!,async service=>{
          if(Object.keys(body).some(key=>key!=='expectedRevision')||typeof body.expectedRevision!=='number')throw new BusinessApiError(422,'VALIDATION','Workflow unbinding request is invalid.')
          return service.unbindCanvasWorkflowNode(projectId,tail[1]!,body.expectedRevision,tail[3]!)
        })
      }
      else if(tail[0]==='canvases'&&tail.length===2&&method==='PATCH'){
        result=await write('canvas.write','canvas',tail[1]!,async(service)=>{
          const deletion=Array.isArray(body.deleteIds)?body.deleteIds.filter(value=>typeof value==='string') as string[]:[]
          if(Array.isArray(body.deleteIds)&&deletion.length!==body.deleteIds.length)throw new BusinessApiError(422,'VALIDATION','Canvas delete IDs are invalid.')
          for(const object of Array.isArray(body.upsert)?body.upsert as Record<string,unknown>[]:[]){
            if(object.id&&!(await authorization.authorizeCanvasObjectUpsert(pool,projectId,tail[1]!,String(object.id))))throw new BusinessApiError(404,'NOT_FOUND','Canvas object not found in this project.')
            for(const reference of Array.isArray(object.references)?object.references as Record<string,unknown>[]:[]){
              if(typeof reference.assetId==='string'&&!await authorization.authorizeResource(pool,projectId,'assets',reference.assetId))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
              if(typeof reference.versionId==='string'&&(!await authorization.authorizeResource(pool,projectId,'asset_versions',reference.versionId,String(reference.assetId??''))))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
              if(typeof reference.objectId==='string'&&!await authorization.authorizeCanvasObjectUpsert(pool,projectId,tail[1]!,reference.objectId))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
            }
          }
          for(const objectId of deletion)if(!(await authorization.authorizeCanvasObjectUpsert(pool,projectId,tail[1]!,objectId)))throw new BusinessApiError(404,'NOT_FOUND','Canvas object not found in this project.')
          return service.applyCanvas(projectId,tail[1]!,Number(body.expectedRevision),{upsert:body.upsert,deleteIds:deletion})
        })
      }
      else if(tail[0]==='assets'&&tail.length===1&&method==='GET'){await read('asset.read');result={assets:await svc.listAssets(projectId,body.includeDeleted===true)}}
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
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='versions'&&method==='POST'){
        const source=body.source&&typeof body.source==='object'&&!Array.isArray(body.source)?body.source as Record<string,unknown>:{kind:'manual'}
        const requestInput={expectedRevision:body.expectedRevision,materialId:body.materialId,source,changeNote:body.changeNote}
        const inputHash=hash(JSON.stringify({assetId:tail[1],...requestInput}))
        result=await write('asset.write','asset-version-create',tail[1]!,async(service,repositories,_audit,client)=>{
          const prior=await repositories.journal.findReceipt(projectId,'ServerModeApi','asset.append-version',key!)
          if(prior){if(prior.payload_hash!==inputHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return prior.result_snapshot}
          if(!Number.isInteger(requestInput.expectedRevision)||typeof requestInput.materialId!=='string'||!requestInput.materialId||typeof requestInput.changeNote!=='string'||!requestInput.changeNote.trim()||requestInput.changeNote.length>500||!['manual','task'].includes(String(source.kind)))throw new BusinessApiError(422,'VALIDATION','AssetVersion input is invalid.')
          const material=(await storageRequired(storage).get(client,projectId,requestInput.materialId)).material
          let safeSource:Record<string,unknown>={kind:'manual'}
          if(source.kind==='task'){
            if(typeof source.taskId!=='string'||typeof source.taskRunId!=='string'||!await authorization.authorizeResource(client,projectId,'tasks',source.taskId))throw new BusinessApiError(404,'NOT_FOUND','Task source not found in this project.')
            const run=await client.query('SELECT 1 FROM task_runs WHERE project_id=$1 AND task_id=$2 AND id=$3',[projectId,source.taskId,source.taskRunId]);if(!run.rowCount)throw new BusinessApiError(404,'NOT_FOUND','TaskRun source not found in this project.')
            safeSource={kind:'task',taskId:source.taskId,taskRunId:source.taskRunId}
          }
          const created=await service.appendAssetVersion(projectId,tail[1]!,Number(requestInput.expectedRevision),{material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:safeSource as import('../../../src/infrastructure/repository/domain.ts').AssetVersion['source'],changeNote:requestInput.changeNote})
          const reference=await storageRequired(storage).linkVersion(client,projectId,tail[1]!,created.version.id,material.materialId),output={...created,material,reference}
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'asset.append-version',actorId:actor.userId,idempotencyKey:key!,payloadHash:inputHash,resultSnapshot:output,committedAt:new Date().toISOString()})
          return output
        });status=201
      }
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='versions'&&method==='GET'){await read('asset.read','assets',tail[1]);result={versions:(await svc.asset(projectId,tail[1]!)).versions}}
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='history'&&method==='GET'){await read('asset.read','assets',tail[1]);result={asset:(await svc.asset(projectId,tail[1]!)).asset,versions:(await svc.asset(projectId,tail[1]!)).versions}}
      else if(tail[0]==='assets'&&tail.length===4&&tail[2]==='versions'&&method==='GET'){await read('asset.read','assets',tail[1]);if(!await authorization.authorizeResource(authorizationDb,projectId,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.');result={version:await svc.assetVersion(projectId,tail[1]!,tail[3]!)} }
      else if(tail[0]==='assets'&&tail.length===2&&method==='PATCH')result=await write('asset.write','asset',tail[1]!,service=>service.updateAssetMetadata(projectId,tail[1]!,Number(body.expectedRevision),body))
      else if(tail[0]==='assets'&&tail.length===2&&method==='DELETE')result=await write('asset.delete','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),true))
      else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='restore'&&method==='POST')result=await write('asset.write','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),false))
      else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='GET'){
        await read('asset.read','assets',tail[1]);if(!await authorization.authorizeResource(authorizationDb,projectId,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
        result={materials:await storageRequired(storage).versionMaterials(readTransaction!,projectId,tail[3]!)}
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
            const check=await storageRequired(storage).verifyAndPromote(begin.row)
            const material=await write('asset.write','storage-upload-complete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).finishComplete(client,projectId,tail[2]!,check))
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
        await read('asset.read');result={materials:await storageRequired(storage).list(readTransaction!,projectId)}
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='GET'){
        await read('asset.read');result={material:(await storageRequired(storage).get(readTransaction!,projectId,tail[2]!)).material}
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===4&&['download','preview'].includes(tail[3]!)&&method==='GET'){
        await read('asset.read');const link=await storageRequired(storage).signedUrl(readTransaction!,projectId,tail[2]!,tail[3]==='preview');result={...link,expiresAt:new Date(Date.now()+link.expiresIn*1000).toISOString()}
      }
      else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='DELETE'){
        const job=await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).beginDelete(client,projectId,tail[2]!))
        try{await storageProvider!.delete(job.storageKey);await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).finishDelete(client,projectId,tail[2]!,job.jobId));result={deleted:true}}
        catch{try{await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>storageRequired(storage).failDelete(client,projectId,tail[2]!,job.jobId))}catch{/* pending job remains recoverable */}throw new BusinessApiError(503,'DELETE_PENDING','Object deletion is pending and can be retried.',true)}
      }
      else if(tail[0]==='tasks'&&tail.length===1&&method==='GET'){await read('agent.read');result={tasks:relatedProjection(await svc.listTasks(projectId),readRole)}}
      else if(tail[0]==='tasks'&&tail.length===2&&method==='GET'){await read('agent.read','tasks',tail[1]);result=relatedProjection(await svc.task(projectId,tail[1]!),readRole)}
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='invocations'&&method==='GET'){await read('agent.read','tasks',tail[1]);result={invocations:relatedProjection(await svc.invocations(projectId,tail[1]!),readRole)}}
      else if(tail[0]==='tasks'&&tail.length===1&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.createTask({projectId,actorId:actor.userId,session,intent:body.intent,assetVersionIds:body.assetVersionIds,idempotencyKey:key!,requestId});status=201}
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='plan'&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.plan({projectId,taskId:tail[1]!,actorId:actor.userId,session,runtimeMode:body.runtimeMode??'tokenbox',idempotencyKey:key!,requestId});status=201}
      else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='confirm'&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.confirmAndQueue({projectId,taskId:tail[1]!,actorId:actor.userId,session,expectedRevision:body.expectedRevision,idempotencyKey:key!,requestId});status=202}
      else if(tail[0]==='runs'&&tail.length===2&&method==='GET'){await read('agent.read','task_runs',tail[1]);result=relatedProjection(await svc.run(projectId,tail[1]!),readRole)}
      else if(tail[0]==='runs'&&tail.length===3&&tail[2]==='control'&&method==='POST'){
        const action=body.action;if(!['pause','resume','cancel'].includes(String(action)))throw new BusinessApiError(422,'VALIDATION','Control action must be pause, resume, or cancel.')
        result=await write('agent.execute','agent-run-control',tail[1]!,async(_service,_repositories,_audit,client)=>{
          const found=await client.query<{id:string}>('SELECT id FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,tail[1]!]);if(!found.rowCount)throw new BusinessApiError(404,'NOT_FOUND','Agent execution not found.')
          return new AgentJobQueue(pool).setControl(projectId,found.rows[0]!.id,actor.userId,action as 'pause'|'resume'|'cancel')
        });status=202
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
        result=await write('workflow.write','workflow-definition',null,async(service,repositories)=>{
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi','workflow.create',key!)
          if(previous){if(previous.payload_hash!==hash(inputHash))throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return previous.result_snapshot}
          const definition=await service.saveWorkflowDefinition(projectId,body)
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'workflow.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:hash(inputHash),resultSnapshot:definition,committedAt:new Date().toISOString()})
          return definition
        });status=201
      }
      else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='PATCH'){
        result=await write('workflow.write','workflow-definition',tail[2]!,async(service,repositories,_audit,client)=>{
          const operationName='workflow.update',payloadHash=hash(JSON.stringify({projectId,actorId:actor.userId,definitionId:tail[2],body}))
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,operationName,key])])
          const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi',operationName,key!)
          if(previous){if(previous.payload_hash!==payloadHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return previous.result_snapshot}
          const definition=await service.saveWorkflowDefinition(projectId,{...body,id:tail[2]})
          await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName,actorId:actor.userId,idempotencyKey:key!,payloadHash,resultSnapshot:definition,committedAt:new Date().toISOString()})
          return definition
        })
      }
      else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='GET'){
        const role=await read('workflow.read')
        const enabled=d2?.projectId===projectId&&(role==='owner'||role==='editor')
        result={enabled,templates:enabled?[{id:workflowTextTemplateId,maxPromptBytes:d2.maxPromptBytes}]:[]}
      }
      else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='POST'){
        await authorization.authorizeProject(pool,actor.userId,projectId,'workflow.execute')
        if(!workflowRuntime||d2?.projectId!==projectId)throw new BusinessApiError(503,'CAPABILITY_UNAVAILABLE','Text generation is unavailable for this project.')
        const input=readTextTemplateInput(body,d2.maxPromptBytes)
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
          const definition=await service.saveWorkflowDefinition(projectId,textTemplateDefinition(d2,input.prompt))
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
      else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&(tail.length===3||tail.length===4&&tail[3]==='preflight')&&method==='POST'){
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true)
        const {expectedCanvasRevision,...command}=body,canvas={canvasId:tail[1]!,expectedCanvasRevision:Number(expectedCanvasRevision)}
        if(typeof expectedCanvasRevision!=='number')throw new BusinessApiError(400,'INVALID_REQUEST','expectedCanvasRevision is required.')
        if(tail[3]==='preflight')result=await workflowRuntime.preflight(projectId,actor.userId,command,canvas)
        else {const created=await workflowRuntime.create(projectId,actor.userId,session,key!,command,requestId,canvas);result={executionId:created.result.execution.id,replayed:created.result.replayed};status=created.status}
      }
      else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.list(projectId,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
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
          return generateTextExport(client,repositories,projectId,tail[1]!)
        })
      }
      else throw new BusinessApiError(404,'NOT_FOUND','API route not found.')
      if(method!=='GET'&&tail[0]==='workflows'&&tail[1]==='definitions')result=definitionProjection(result,'owner')
      await finishRead(true)
      return {status,data:['workflows','tasks','runs'].includes(tail[0]??'')?withoutCredentials(result):result}
    } catch(error) {
      await finishRead(false)
      const mapped=pgError(error)
      if(pool&&mapped.status===404){try{const segment=path.split('/')[4];await new SecurityAuditService(pool).record({actorId:authenticatedUserId,projectId:segment,action:'authorization.denied',resourceType:'project-resource',resourceId:undefined,result:'denied',requestId})}catch{ /* Denial audit failure does not reveal scope or change the safe 404. */}}
      return {status:mapped.status,error:path.includes('/workflows/')?new BusinessApiError(mapped.status,mapped.code,'Workflow request could not be completed.',mapped.retryable,mapped.retryAfterSeconds):mapped}
    }
  }
}

function hash(value:string):string { return createHash('sha256').update(value).digest('hex') }
