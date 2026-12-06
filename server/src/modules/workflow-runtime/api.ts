import { isWorkflowImageSize, supportsImageSizeSelection, type WorkflowImageSize } from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import { imageSizeSelectionModels } from '../admin/route-resolver.ts'
import {countWorkflowDispatches,generationMedia,workflowGenerationLimit} from './generation-policy.ts'
import {fixtureMultiReference,isMultiReferenceGenerator,orderedReferenceSources,validateMultiReferenceSources} from './multi-reference.ts'
import { getCanvasOutputNodes,maxCanvasOutputs,readCanvasOutputStrategy } from './canvas-projection.ts'
import { captureCanvasInputs } from './canvas-inputs.ts'
import { CanvasOutputAuthoring, outputError } from './canvas-output-authoring.ts'
import { requireProjectCanvasOutput } from './canvas-output-repository.ts'
import { freezeCanvasOutputInputs, frozenOutputValues, type CanvasOutputExecutionV1 } from './canvas-output-inputs.ts'
import {joinWorkflowPrompts} from './d2-text.ts'
import {createStorageProviderFromEnvironment} from '../storage/provider.ts'
import {mediaPolicy} from './output-staging.ts'
import {assertMediaIsolation} from './media-isolation.ts'
import {findAssetImage,isAssetImageSource} from './asset-image-source.ts'
import { checkCanvasExecution, CanvasExecutionGuardError, type CanvasExecutionGuard } from './canvas-binding.ts'
import { definitionProjection, withoutCredentials } from '../workflow-projection/response.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { IdentityError, type AuthenticatedSession, type IdentityService } from '../identity/service.ts'
import { AuthorizationService } from '../authorization/service.ts'
import type { ProjectRole } from '../authorization/policy.ts'
import { SecurityAuditService } from '../authorization/security-audit.ts'
import { createPostgresRepositories, PersistenceError, withTransaction } from '../../persistence/postgres.ts'
import type { WorkflowDefinitionV2, WorkflowExecution, WorkflowNodeRun, Task, TaskRun, AgentPlan, ExecutionContextSnapshot } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowDefinition, resolveWorkflowDependencies, validateWorkflowGraph } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import { workflowNodeRegistry, type NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import { canvasImageSource,canvasOutputType,isCanvasOutputGenerator,isCanvasImageSource,safeNodeValue } from './executor.ts'
import { WorkflowPersistence, type CreatedWorkflowJob, type CreateWorkflowJobInput, type WorkflowJob } from './persistence.ts'

export class WorkflowExecutionApiError extends Error {
  readonly status:number;readonly code:string;readonly retryable:boolean;readonly retryAfterSeconds?:number
  constructor(status:number,code:string,message:string,retryable=false,retryAfterSeconds?:number){super(message);this.status=status;this.code=code;this.retryable=retryable;this.retryAfterSeconds=retryAfterSeconds;this.name='WorkflowExecutionApiError'}
}
type ProductionFixtureLink={
  fingerprint:{planId:string;planRevision:number;taskId:string}
  beforeCreate:(client:PoolClient)=>Promise<void>
  onCreated:(client:PoolClient,execution:WorkflowExecution,actorId:string)=>Promise<void>
}
type Scope={kind:'all'|'single'|'dependencies';nodeIds:string[]}
type InputBinding={nodeId:string;portId:string;assetId:string;versionId:string}
type CreateRequest={definitionId:string;definitionRevision:number;scope:Scope;inputs:InputBinding[];modelOverrides:unknown[]}
export type CanvasOutputCommand = {
  version: 1
  action: 'generate' | 'regenerate' | 'iterate' | 'branch'
  expectedCanvasRevision: number
  baseResult?: {executionId: string; outputId: string}
  expectedSelectionRevision?: number
  instructionEdgeIds?: string[]
  name?: string
  instruction?: string
  aspectRatio?: string
  imageSize?: WorkflowImageSize
}
type ResolvedInput=InputBinding&{assetSnapshot:ExecutionContextSnapshot['assets'][number]}
type Cursor={projectId:string;createdAt:string;id:string;filter:string;nodeId?:string;attempt?:number}
const executionStates=['pending','running','paused','awaiting_review','needs_revision','succeeded','failed','cancelled'] as const
function mapPersistence(error:unknown):never{if(error instanceof CanvasExecutionGuardError)throw new WorkflowExecutionApiError(error.status,error.code,error.message);if(error instanceof PersistenceError){if(error.cause instanceof IdentityError&&error.cause.code==='PROJECT_DELETION_PENDING')throw error.cause;if(error.code==='CONFLICT')throw new WorkflowExecutionApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key conflicts with an existing Workflow execution.');if(error.code==='UNSUPPORTED_SCHEMA')throw new WorkflowExecutionApiError(422,'UNSUPPORTED_DEFINITION_VERSION','Workflow Definition version is unsupported.');if(error.code==='NOT_FOUND')throw new WorkflowExecutionApiError(404,'NOT_FOUND','Project resource is not available.');if(error.code==='VALIDATION')throw new WorkflowExecutionApiError(401,'UNAUTHENTICATED','Session or project access is no longer active.');throw new WorkflowExecutionApiError(503,'SERVICE_UNAVAILABLE','Workflow execution storage is temporarily unavailable.',true)}throw error}
function stable(value:unknown):string{if(Array.isArray(value))return`[${value.map(stable).join(',')}]`;if(value&&typeof value==='object')return`{${Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;return JSON.stringify(value)??'null'}
function deterministicId(seed:string):string{const bytes=createHash('sha256').update(seed).digest().subarray(0,16);bytes[6]=(bytes[6]!&0x0f)|0x50;bytes[8]=(bytes[8]!&0x3f)|0x80;const hex=bytes.toString('hex');return`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`}
function record(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value)}
function exact(value:Record<string,unknown>,keys:string[]):boolean{return Object.keys(value).every(key=>keys.includes(key))}
function fail(status:number,code:string,message:string):never{throw new WorkflowExecutionApiError(status,code,message)}
function safeNodeError(value:string|null):string|null{if(!value)return null;return ['definitive','retryable','outcome_unknown','cancelled','dependency_failed','dispatch_limit','model_calls_disabled','model_concurrency_limit','blocked_by_recovery','provider_rejected','prompt_too_long','input_validation','output_validation','executor_unavailable','authorization','graph_contract','transient'].includes(value)?value:'Execution detail is hidden.'}
function summary(execution:WorkflowExecution){return{id:execution.id,workflowId:execution.workflowDefinitionId,definitionRevision:execution.workflowRevision,status:execution.status,createdAt:execution.createdAt,completedAt:execution.completedAt,nodeCount:execution.nodeRuns.length}}
function nodeView(node:WorkflowNodeRun,role:ProjectRole){return{id:node.id,nodeId:node.nodeId,status:node.status,attempts:node.attempts,...(role==='owner'||role==='editor'?{inputRefs:node.inputRefs,outputRefs:node.outputRefs}:{} ),error:safeNodeError(node.error)}}
function encodeCursor(cursor:Cursor):string{return Buffer.from(JSON.stringify(cursor)).toString('base64url')}
function decodeCursor(value:string|undefined,projectId:string,filter:string):Cursor|null{if(!value)return null;try{const decoded=JSON.parse(Buffer.from(value,'base64url').toString('utf8')) as Cursor;if(!decoded||decoded.projectId!==projectId||decoded.filter!==filter||typeof decoded.createdAt!=='string'||!Number.isFinite(Date.parse(decoded.createdAt))||typeof decoded.id!=='string')fail(400,'INVALID_CURSOR','Cursor is invalid for this query.');return decoded}catch(error){if(error instanceof WorkflowExecutionApiError)throw error;return fail(400,'INVALID_CURSOR','Cursor is invalid for this query.')}}
function limitValue(value:string|null):number{if(value===null)return 20;if(!/^[0-9]{1,3}$/.test(value))return fail(400,'INVALID_LIMIT','Limit must be an integer from 1 to 100.');const limit=Number(value);if(limit<1||limit>100)return fail(400,'INVALID_LIMIT','Limit must be an integer from 1 to 100.');return limit}
function parseRequest(value:unknown):CreateRequest{if(!record(value)||!exact(value,['definitionId','definitionRevision','scope','inputs','modelOverrides'])||typeof value.definitionId!=='string'||!value.definitionId||!Number.isSafeInteger(value.definitionRevision)||Number(value.definitionRevision)<1||!record(value.scope)||!exact(value.scope,['kind','nodeIds'])||!['all','single','dependencies'].includes(String(value.scope.kind))||!Array.isArray(value.scope.nodeIds)||!Array.isArray(value.inputs)||value.inputs.length>100||!Array.isArray(value.modelOverrides))return fail(400,'INVALID_REQUEST','Workflow execution request is invalid.');const kind=value.scope.kind as Scope['kind'],nodeIds=value.scope.nodeIds;if(nodeIds.some(id=>typeof id!=='string'||!id)||new Set(nodeIds).size!==nodeIds.length||kind==='all'&&nodeIds.length!==0||kind==='single'&&nodeIds.length!==1||kind==='dependencies'&&nodeIds.length<1)return fail(422,'INVALID_EXECUTION_SCOPE','Execution scope does not match its node selection.');const inputs=value.inputs.map(raw=>{if(!record(raw)||!exact(raw,['nodeId','portId','assetId','versionId'])||[raw.nodeId,raw.portId,raw.assetId,raw.versionId].some(item=>typeof item!=='string'||!item))return fail(422,'INVALID_ASSET_REFERENCE','Input AssetVersion binding is invalid.');return raw as unknown as InputBinding});if(new Set(inputs.map(x=>`${x.nodeId}\0${x.portId}`)).size!==inputs.length)return fail(422,'INVALID_ASSET_REFERENCE','Input bindings contain duplicate node ports.');if(value.modelOverrides.length)return fail(503,'CAPABILITY_UNAVAILABLE','Server Workflow model overrides are not available.');return{definitionId:value.definitionId,definitionRevision:Number(value.definitionRevision),scope:{kind,nodeIds:[...nodeIds] as string[]},inputs,modelOverrides:[]}}

/** Project-scoped Workflow execution controls. This service never invokes a node executor or provider. */
export class WorkflowExecutionApi {
  private readonly pool:Pool;private readonly identity:IdentityService;private readonly authorization=new AuthorizationService();private readonly persistence:WorkflowPersistence;private readonly registry:NodeRegistry;private readonly d2ProjectId:string|null|undefined;private readonly windowMs:number;private readonly maxStarts:number;private readonly simulation:boolean;private readonly multiImageFixture:boolean;private readonly productionTaskFixture:boolean;private readonly d2ImageModel?:string;private readonly d2TextModel?:string;private readonly resolveActiveModel?:(role:'llm'|'image')=>Promise<string|null>;private readonly maxPromptBytes?:number;private readonly dispatchLimits?:{text:number|null;image:number|null};private readonly attempts=new Map<string,number[]>()
  constructor(pool:Pool,identity:IdentityService,options:{registry?:NodeRegistry;d2ProjectId?:string|null;windowMs?:number;maxStarts?:number;simulation?:boolean;multiImageFixture?:boolean;productionTaskFixture?:boolean;d2ImageModel?:string;d2TextModel?:string;resolveActiveModel?:(role:'llm'|'image')=>Promise<string|null>;maxPromptBytes?:number;dispatchLimits?:{text:number|null;image:number|null}}={}){this.pool=pool;this.identity=identity;this.simulation=options.simulation===true;this.multiImageFixture=this.simulation&&options.multiImageFixture===true;this.productionTaskFixture=this.simulation&&options.productionTaskFixture===true;this.d2ImageModel=options.d2ImageModel;this.d2TextModel=options.d2TextModel;this.resolveActiveModel=options.resolveActiveModel;this.maxPromptBytes=options.maxPromptBytes;this.dispatchLimits=options.dispatchLimits;this.persistence=new WorkflowPersistence(pool);this.registry=options.registry??workflowNodeRegistry;this.d2ProjectId=options.d2ProjectId;this.windowMs=options.windowMs??60_000;this.maxStarts=options.maxStarts??30}
  private async activeModel(kind:'text'|'image'):Promise<string|undefined>{
    const fallback=kind==='image'?this.d2ImageModel:this.d2TextModel
    if(!fallback)return undefined
    return (await this.resolveActiveModel?.(kind==='image'?'image':'llm'))??fallback
  }
  private async authorize(projectId:string,actorId:string,action:'workflow.read'|'workflow.execute',client?:PoolClient):Promise<ProjectRole>{try{return await this.authorization.authorizeProject(client??this.pool,actorId,projectId,action,Boolean(client))}catch(error){if(error&&typeof error==='object'&&'status'in error)throw new WorkflowExecutionApiError(Number((error as {status:number}).status),String((error as {code?:string}).code??'NOT_FOUND'),'Project resource is not available.');throw error}}
  private checkStartLimit(projectId:string,actorId:string):void{const key=`${projectId}:${actorId}`,now=Date.now(),live=(this.attempts.get(key)??[]).filter(at=>now-at<this.windowMs);if(live.length>=this.maxStarts){this.attempts.set(key,live);const wait=Math.max(1,Math.ceil((live[0]!+this.windowMs-now)/1000));throw new WorkflowExecutionApiError(429,'RATE_LIMITED','Workflow execution requests are temporarily rate limited.',true,wait)}live.push(now);this.attempts.set(key,live);if(this.attempts.size>5000)for(const [id,times] of this.attempts)if(!times.some(at=>now-at<this.windowMs))this.attempts.delete(id)}
  async create(projectId:string,actorId:string,session:Pick<AuthenticatedSession,'id'|'userId'|'tokenHash'>,key:string,raw:unknown,requestId:string,canvas?:CanvasExecutionGuard,fixture?:ProductionFixtureLink,productionTask?:ProductionFixtureLink):Promise<{result:CreatedWorkflowJob;status:number}>{
    if(fixture&&(!this.productionTaskFixture||canvas))fail(503,'CAPABILITY_UNAVAILABLE','Production task execution requires an isolated Fixture.')
    if(fixture&&productionTask)fail(422,'INVALID_REQUEST','Workflow task cannot be both Fixture and production execution.')
    const taskLink=fixture??productionTask
    const request=parseRequest(raw),fingerprint={definitionId:request.definitionId,definitionRevision:request.definitionRevision,scope:{...request.scope,nodeIds:[...request.scope.nodeIds].sort()},inputs:[...request.inputs].sort((a,b)=>a.nodeId.localeCompare(b.nodeId)||a.portId.localeCompare(b.portId)),modelOverrides:request.modelOverrides,...(canvas?{canvas}:{}),...(taskLink?{productionTask:taskLink.fingerprint}:{})}
    let early:CreatedWorkflowJob|null;try{early=await this.persistence.findExisting(projectId,actorId,key,fingerprint,{id:session.id,userId:session.userId,tokenHash:session.tokenHash})}catch(error){mapPersistence(error)}if(early)return{result:early,status:200}
    this.checkStartLimit(projectId,actorId)
    const {definition,selected,bindings}=await this.prepare(projectId,actorId,request,canvas)
    if(fixture)this.fixturePorts(definition)
    const input=await this.buildExecution(projectId,actorId,session,key,definition,selected,bindings,request.scope)
    let result:CreatedWorkflowJob
    try{result=await this.persistence.createExecutionJob({...input,requestFingerprint:fingerprint,
      canvasGuard:canvas,fixtureExternalInputs:Boolean(fixture&&bindings.length)},taskLink?.onCreated,taskLink?.beforeCreate)}catch(error){
      if(error instanceof PersistenceError&&error.cause instanceof WorkflowExecutionApiError)throw error.cause
      mapPersistence(error)
    }
    await new SecurityAuditService(this.pool).record({actorId,projectId,action:'post.workflow-execution',
      resourceType:'workflow-execution',resourceId:result.execution.id,result:'success',requestId})
    return{result,status:result.replayed?200:202}
  }

  canvasOutputs(client: PoolClient, projectId: string, canvasId: string) {
    return new CanvasOutputAuthoring(this.pool,client,this.registry,projectId,canvasId,{text:this.d2TextModel,image:this.d2ImageModel})
  }

  async createCanvasOutputExecution(projectId:string,canvasId:string,instanceId:string,actorId:string,
    session:Pick<AuthenticatedSession,'id'|'userId'|'tokenHash'>,key:string,command:CanvasOutputCommand,requestId:string) {
    const fingerprint={canvasOutput:command,canvasId,instanceId}
    let created:CreatedWorkflowJob
    try {
      const replay=await this.persistence.findExisting(projectId,actorId,key,fingerprint,session)
      if(replay)return this.canvasOutputExecutionResponse(replay,command)
      this.checkStartLimit(projectId,actorId)
      created=await this.persistence.createCanvasOutputJob({projectId,actorId,idempotencyKey:key,session,fingerprint},async client=>{
        await this.authorization.authorizeProject(client,actorId,projectId,'canvas.write',true)
        await requireProjectCanvasOutput(client,projectId,canvasId)
        const authoring=this.canvasOutputs(client,projectId,canvasId)
        await authoring.lockCanvas(command.expectedCanvasRevision,command.action==='branch'||command.action==='regenerate')
        const source=await authoring.instances.get(instanceId,true)
        if(!source)outputError(404,'NOT_FOUND','Output 不可用。')
        const allowUnknown=command.action==='regenerate'||command.action==='iterate'&&!!command.instruction
        await authoring.instances.checkIdle(source,allowUnknown)
        const bound=await authoring.bound(source)
        await authoring.validateRunBinding(bound.definition,command.expectedCanvasRevision)
        const manifest=this.registry.resolve(bound.node.type,bound.node.nodeSchemaVersion,bound.node.registryVersion)
        const model=await this.activeModel(source.generationType)
        if(!manifest?.executable || manifest.availability!=='available' || !model ||
          (bound.node.parameters as {model?:unknown}|null)?.model!==model ||
          this.d2ProjectId!==undefined && this.d2ProjectId!==null && this.d2ProjectId!==projectId){
          outputError(503,'UNSUPPORTED_NODE_CAPABILITY','此项目未开启 Output 的生成能力。')
        }
        if ((command.aspectRatio || command.imageSize) &&
          (source.generationType !== 'image' || command.imageSize && !supportsImageSizeSelection(model, imageSizeSelectionModels()))) {
          outputError(422,'INVALID_REQUEST','当前 Output 不支持所选图片设置。')
        }
        if(source.generationType==='image')await this.requireImageMedia()

        const continuation=command.action==='iterate'||command.action==='branch'?command:undefined
        if(continuation && (!continuation.baseResult ||
          !command.instruction && (continuation.baseResult.outputId!==source.currentOutputId || continuation.baseResult.executionId!==source.currentExecutionId) ||
          continuation.expectedSelectionRevision!==source.selectionRevision)){
          outputError(409,'OUTPUT_SELECTION_CONFLICT','当前结果已更新，请重新选择后再生成。')
        }
        const base=continuation?.baseResult
          ? {instanceId:source.id,nodeId:source.nodeId,...continuation.baseResult}
          : undefined
        const branch=command.action==='branch'||command.action==='regenerate'?await authoring.branch(source,bound.definition,bound.node,{
          ...command,instructionEdgeIds:command.instructionEdgeIds??[],replayInputs:command.action==='regenerate',
        }):undefined
        const definition=branch?.definition??bound.definition
        const target=branch?.target??source
        const node=branch?.node??bound.node
        const inputs=await freezeCanvasOutputInputs(client,{
          projectId,canvasId,graph:definition,targetNodeId:node.id,
          selectedByNode:async nodeId=>{
            const instance=await authoring.instances.findByNode(definition.id,nodeId,true)
            if(!instance || !instance.currentOutputId || !instance.currentExecutionId)return null
            return {instanceId:instance.id,nodeId:instance.nodeId,executionId:instance.currentExecutionId,outputId:instance.currentOutputId}
          },
          ...(base&&{mode:{base,instructionEdgeIds:branch?.instructionEdgeIds??command.instructionEdgeIds??[],
            instruction:command.instruction,...(branch?.baseEdgeId&&{baseEdgeId:branch.baseEdgeId})}}),
        })
        if(source.generationType==='text'&&inputs.some(input=>typeof input.value!=='string'))await this.requireImageMedia(false)
        let {aspectRatio,imageSize}=command
        if(base&&target.generationType==='image'){
          const {rows:[snapshot]}=await client.query<{
            settings:CanvasOutputExecutionV1; graph:WorkflowDefinitionV2
          }>(`
            SELECT s.payload->'canvasOutput' AS settings,s.payload->'normalizedGraph' AS graph
            FROM workflow_canvas_output_results r
            JOIN workflow_execution_snapshots s USING (project_id,execution_id)
            WHERE r.project_id=$1 AND r.canvas_id=$2 AND r.instance_id=$3 AND r.execution_id=$4 AND r.output_id=$5
          `,[projectId,canvasId,source.id,base.executionId,base.outputId])
          aspectRatio=snapshot?.settings?.aspectRatio
          const baseNode=snapshot?.graph?.nodes.find(item=>item.id===snapshot.settings?.nodeId)
          const baseSize=snapshot?.settings?.imageSize??(baseNode?.parameters as {size?:unknown}|null)?.size
          if(supportsImageSizeSelection(model, imageSizeSelectionModels())&&isWorkflowImageSize(baseSize))imageSize=baseSize
        }
        const prompt=joinWorkflowPrompts(frozenOutputValues(node.inputs,inputs).prompt)
        if(typeof prompt==='string'&&this.maxPromptBytes!==undefined&&Buffer.byteLength(prompt)>this.maxPromptBytes){
          outputError(422,'PROMPT_TOO_LONG','Output 使用的提示词太长。请缩短修改指令或更换基准结果。')
        }
        const input=await this.buildExecution(projectId,actorId,session,key,definition,[node.id],[],{kind:'single',nodeIds:[node.id]},client)
        if(command.action!=='regenerate')await authoring.instances.reserve(source.id,input.execution.id,allowUnknown)
        if(branch)await authoring.instances.reserve(target.id,input.execution.id)
        return {...input,canvasOutput:{version:1,action:command.action==='regenerate'?'generate':command.action,
          ...(command.instruction&&{keepSelection:true}),canvasId,instanceId:target.id,nodeId:node.id,
          definitionRevision:definition.revision,generationType:target.generationType,resultPortId:target.resultPortId,
          selectionRevision:target.selectionRevision,inputs,
          ...(aspectRatio && {aspectRatio}),
          ...(imageSize && {imageSize}),
          ...(command.baseResult&&{baseResult:command.baseResult}),
          ...(command.instructionEdgeIds?.length&&{instructionEdgeIds:[...command.instructionEdgeIds]}),
          ...(command.action==='branch'&&{requestedByInstanceId:source.id})}}
      })
    } catch(error) {
      if(error instanceof PersistenceError&&error.cause instanceof CanvasExecutionGuardError)mapPersistence(error.cause)
      if(error instanceof PersistenceError&&error.cause instanceof WorkflowExecutionApiError)throw error.cause
      mapPersistence(error)
    }
    if(!created.replayed)await new SecurityAuditService(this.pool).record({actorId,projectId,action:'post.workflow-output-execution',
      resourceType:'workflow-execution',resourceId:created.execution.id,result:'success',requestId})
    return this.canvasOutputExecutionResponse(created,command)
  }

  private canvasOutputExecutionResponse(created:CreatedWorkflowJob,command:CanvasOutputCommand) {
    const output=created.executionSnapshot.canvasOutput
    if(!output)fail(409,'IDEMPOTENCY_CONFLICT','The existing execution is not an Output command.')
    return {status:created.replayed?200:202,data:{executionId:created.execution.id,outputInstanceId:output.instanceId,
      canvasRevision:command.expectedCanvasRevision+(command.action==='branch'||command.action==='regenerate'?1:0),
      definitionRevision:created.execution.workflowRevision,replayed:created.replayed}}
  }

  private async buildExecution(projectId:string,actorId:string,session:Pick<AuthenticatedSession,'id'|'userId'|'tokenHash'>,
    key:string,definition:WorkflowExecution['definitionSnapshot']|WorkflowDefinitionV2,selected:string[],
    bindings:ResolvedInput[],scope:Scope,client?:PoolClient):Promise<CreateWorkflowJobInput> {
    const repos=createPostgresRepositories(this.pool,client?{client}:undefined)
    const current=await repos.projects.getScoped(projectId,projectId),project=current?.payload as ExecutionContextSnapshot['project']|undefined;if(!project)fail(404,'NOT_FOUND','Project resource is not available.')
    const contextRow=await repos.contexts.get(projectId,project.currentContextId),context=contextRow?.payload as ExecutionContextSnapshot['context']|undefined;if(!context)fail(404,'NOT_FOUND','Project context not found.')
    const game=project.currentGameSpecId?await repos.gameSpecifications.get(projectId,project.currentGameSpecId):null
    const assets=bindings.map(binding=>binding.assetSnapshot),at=new Date().toISOString(),seed=`${projectId}:${actorId}:${key}`,taskId=deterministicId(`${seed}:task`),planId=deterministicId(`${seed}:plan`),runId=deterministicId(`${seed}:run`),executionId=deterministicId(`${seed}:execution`)
    const contextSnapshot:ExecutionContextSnapshot={id:deterministicId(`${seed}:context`),projectId,project,context,gameSpecification:game?.payload??null,assets,capturedAt:at}
    const task:Task={id:taskId,projectId,initiator:'workflow',intent:`Execute workflow: ${definition.name}`,source:{kind:'workflow',workflowExecutionId:executionId,legacyText:'Workflow Compatibility Plan'},creationContextSnapshot:contextSnapshot,planId,runIds:[runId],latestRunId:runId,createdAt:at,updatedAt:at}
    const plan:AgentPlan={id:planId,taskId,projectId,revision:1,steps:[],workflowSelection:definition as WorkflowExecution['definitionSnapshot'],status:'confirmed',confirmation:{actorId,at},createdAt:at}
    const taskRun:TaskRun={id:runId,taskId,projectId,runNumber:1,status:'pending',planSnapshot:plan,contextSnapshot,steps:[],logs:[{id:deterministicId(`${seed}:accepted-log`),runId,at,message:'Workflow Compatibility Plan: empty compatibility snapshot; no Agent planning.',level:'info'}],workflowExecutionIds:[executionId],budgetSnapshot:{},artifactRefs:[],createdAt:at,startedAt:null,completedAt:null,error:null}
    const nodeRuns:WorkflowNodeRun[]=selected.map(nodeId=>({id:deterministicId(`${seed}:node:${nodeId}`),executionId,nodeId,status:'pending',attempts:1,inputRefs:bindings.filter(binding=>binding.nodeId===nodeId).map(binding=>binding.versionId),outputRefs:[],error:null}))
    const execution:WorkflowExecution={id:executionId,projectId,taskRunId:runId,workflowDefinitionId:definition.id,workflowRevision:definition.revision,definitionSnapshot:definition as WorkflowExecution['definitionSnapshot'],contextSnapshot,nodeRuns,status:'pending',createdAt:at,completedAt:null}
    taskRun.workflowExecutionIds=[executionId]
    const inputBindings=bindings.map(({nodeId,portId,assetId,versionId})=>({nodeId,portId,assetId,versionId}))
    return {jobId:deterministicId(`${seed}:job`),actorId,idempotencyKey:key,execution,inputBindings,registry:this.registry,
      scope,task:task as unknown as Record<string,unknown>,plan:plan as unknown as Record<string,unknown>,
      taskRun:taskRun as unknown as Record<string,unknown>,session}
  }
  fixtureEnabled(){return this.productionTaskFixture}
  fixturePorts(definition:WorkflowExecution['definitionSnapshot']){
    const graph=readWorkflowDefinition(definition,this.registry)
    if(!this.productionTaskFixture||!graph.ok)fail(503,'CAPABILITY_UNAVAILABLE','制作任务仅支持隔离 Fixture。')
    const nodes=graph.value.definition.nodes
    if(!nodes.length||nodes.some(node=>{
      const manifest=this.registry.resolve(node.type,node.nodeSchemaVersion,node.registryVersion)
      return manifest?.executorId!=='test.r1.fake'||manifest.providerRequirement!==null||manifest.capability!=='local-mock'||generationMedia(node.type)
    })||getCanvasOutputNodes(definition).length)
      fail(503,'CAPABILITY_UNAVAILABLE','此 Workflow 不符合零费用 Fixture 限制。')
    const ports=nodes.flatMap(node=>node.inputs.filter(port=>port.dataType==='asset-version@1'&&
      !graph.value.definition.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId===port.id))
      .map(port=>({nodeId:node.id,portId:port.id,name:port.name,required:port.required})))
    return {ports,compatible:true}
  }
  async capabilities(projectId:string,actorId:string) {
    const role=await this.authorize(projectId,actorId,'workflow.read')
    return {canExecute:role==='owner'||role==='editor',mode:this.simulation?'simulation':'runtime',runRetry:false,nodeRetry:false,reason:'Safe retry lineage is not available.'}
  }
  private async prepare(projectId:string,actorId:string,request:CreateRequest,canvas?:CanvasExecutionGuard) {
    const role=await this.authorize(projectId,actorId,'workflow.execute');if(!['owner','editor'].includes(role))fail(404,'NOT_FOUND','Project resource is not available.')
    const repos=createPostgresRepositories(this.pool),head=await this.pool.query<{archived_at:Date|string|null;revision:number}>('SELECT archived_at,revision FROM workflow_definitions WHERE project_id=$1 AND id=$2',[projectId,request.definitionId]);if(!head.rowCount||head.rows[0]!.archived_at)fail(404,'NOT_FOUND','Workflow definition not found in this project.')
    const definition=await repos.workflows.getDefinition(projectId,request.definitionId,request.definitionRevision);if(!definition){if(head.rows[0]!.revision!==request.definitionRevision)fail(409,'REVISION_CONFLICT','Requested Workflow revision is unavailable.');fail(404,'NOT_FOUND','Workflow definition not found in this project.')}
    if((definition as unknown as {schemaVersion?:number}).schemaVersion!==undefined&&![1,2].includes((definition as unknown as {schemaVersion:number}).schemaVersion))fail(422,'UNSUPPORTED_DEFINITION_VERSION','This Server Workflow API supports Definition v1 and v2.')
    const parsed=readWorkflowDefinition(definition,this.registry);if(!parsed.ok)fail(422,parsed.error.code==='UNSUPPORTED_SCHEMA'?'UNSUPPORTED_DEFINITION_VERSION':'INVALID_WORKFLOW_GRAPH','Workflow definition is invalid or unsupported.')
    const report=validateWorkflowGraph(definition,this.registry);if(report.issues.some(issue=>issue.severity==='error'&&issue.errorCode!=='REQUIRED_INPUT'))fail(422,'INVALID_WORKFLOW_GRAPH','Workflow graph validation failed.')
    const dependencies=resolveWorkflowDependencies(definition,this.registry);if(!dependencies.ok)fail(422,'INVALID_WORKFLOW_GRAPH','Workflow dependency graph is invalid.')
    const graph=parsed.value.definition,nodeIds=graph.nodes.map(node=>node.id),selected=request.scope.kind==='all'?[...dependencies.value.order]:request.scope.kind==='single'?[...request.scope.nodeIds]:[...new Set(request.scope.nodeIds.flatMap(id=>[id,...(dependencies.value.upstream[id]??[])]))].sort((a,b)=>dependencies.value.order.indexOf(a)-dependencies.value.order.indexOf(b))
    if(selected.some(id=>!nodeIds.includes(id)))fail(422,'INVALID_EXECUTION_SCOPE','Execution scope references a node outside this Definition.')
    if(graph.nodes.some(node=>selected.includes(node.id)&&isCanvasOutputGenerator(node)))
      fail(422,'OUTPUT_COMMAND_REQUIRED','请从 Output 单独发起生成。')
    const selectedSet=new Set(selected),bindings=await this.validateInputs(projectId,request.inputs,selectedSet,graph,dependencies.value.order)
    let canvasInputs:Awaited<ReturnType<typeof captureCanvasInputs>>=[]
    if(canvas)try{
      await checkCanvasExecution(this.pool,projectId,canvas,definition)
      canvasInputs=await captureCanvasInputs(this.pool,projectId,canvas.canvasId,graph,selected)
    }catch(error){mapPersistence(error)}
    if(canvasInputs.some(input=>bindings.some(binding=>binding.nodeId===input.nodeId&&binding.portId===input.portId)))
      fail(422,'INVALID_CANVAS_INPUT','An input port already has an AssetVersion binding.')
    const sinks=getCanvasOutputNodes(definition)
    const multi=graph.nodes.filter(isMultiReferenceGenerator)
    const generators=graph.nodes.filter(node=>generationMedia(node.type))
    const maxGenerators=workflowGenerationLimit()
    if(generators.length>maxGenerators)fail(422,'INVALID_WORKFLOW_GRAPH',`Workflow allows at most ${maxGenerators} AI Generate nodes.`)
    const d01=graph.nodes.some(node=>node.registryVersion===canvasImageSource.registryVersion&&node.type!=='ai.image.generate@1')
    const images=graph.nodes.filter(node=>node.type===canvasImageSource.type)
    const textInputs=graph.nodes.filter(node=>node.type==='asset.text@1')
    if(d01&&(!this.multiImageFixture||!canvas||!sinks.length||sinks.length>maxCanvasOutputs||graph.nodes.length!==textInputs.length+generators.length+images.length+sinks.length||
      !textInputs.length||
      graph.nodes.filter(node=>node.type===canvasOutputType).length!==sinks.length||
      !generators.length||generators.some(node=>node.type!=='ai.image.generate@1')||(!multi.length&&images.length>1)))
      fail(422,'INVALID_WORKFLOW_GRAPH','Canvas Workflow requires image generators and one or more Canvas Outputs.')
    const activeImageModel=multi.length?await this.activeModel('image'):undefined
    if(multi.some(node=>!this.simulation||!activeImageModel||
      (node.parameters as {model?:unknown}|null)?.model!==activeImageModel))
      fail(503,'UNSUPPORTED_NODE_CAPABILITY','Ordered reference images require a qualified fixture model.')
    if(multi.some(node=>!validateMultiReferenceSources(graph,node.id,canvasInputs)))
      fail(422,'INVALID_CANVAS_INPUT','Ordered reference images must each have a valid Canvas input and meet the model limits.')
    for(const sink of sinks){
      const target=readCanvasOutputStrategy(sink.parameters)
      if(!canvas||request.scope.kind!=='all'||!target||target.canvasId!==canvas.canvasId)
        fail(422,'INVALID_EXECUTION_SCOPE','Canvas Output requires a complete Run from its bound Canvas.')
      const source=graph.edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===sink.id&&edge.to.portId==='image')
      if(!graph.nodes.some(node=>node.id===source?.from.nodeId&&node.type==='ai.image.generate@1'&&(node.nodeSchemaVersion===2||isMultiReferenceGenerator(node))))
        fail(422,'INVALID_WORKFLOW_GRAPH','Canvas Output requires a reference image generation result.')
    }
    const missing=graph.nodes.filter(node=>selectedSet.has(node.id)).flatMap(node=>node.inputs.filter(port=>port.required&&!graph.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&selectedSet.has(edge.from.nodeId)&&edge.to.portId===port.id)&&![...bindings,...canvasInputs].some(binding=>binding.nodeId===node.id&&binding.portId===port.id)).map(port=>`${node.id}:${port.id}`))
    if(missing.length)fail(422,'INPUT_UNAVAILABLE','Required Workflow inputs are unavailable.')
    for(const node of generators.filter(node=>selectedSet.has(node.id)&&node.type==='ai.image.generate@1')){
      const references=orderedReferenceSources(graph,node.id).filter(edge=>selectedSet.has(edge.from.nodeId))
      if(references.length>fixtureMultiReference.maxImages)fail(422,'INVALID_WORKFLOW_GRAPH','一个生成节点最多连接 4 张参考图。')
      const prompt=graph.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&
        edge.to.portId==='prompt'&&selectedSet.has(edge.from.nodeId))
      if(!prompt&&!references.length&&node.inputs.some(port=>port.id==='prompt'&&!port.required))
        fail(422,'INPUT_UNAVAILABLE','生成图片需要提示词或至少一张参考图。')
    }
    for(const node of generators.filter(node=>selectedSet.has(node.id)&&
      node.type==='ai.text.generate@1'&&node.inputs.some(port=>port.id==='image'))){
      const connected=graph.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&
        ['prompt','image'].includes(edge.to.portId??'')&&selectedSet.has(edge.from.nodeId))
      const bound=[...bindings,...canvasInputs].some(binding=>binding.nodeId===node.id&&['prompt','image'].includes(binding.portId))
      if(!connected&&!bound)fail(422,'INPUT_UNAVAILABLE','生成文本需要文本或图片输入。')
    }
    const maxPromptBytes=this.maxPromptBytes
    if(maxPromptBytes!==undefined){
      const sources=new Map(graph.nodes.filter(node=>node.type==='asset.text@1').map(node=>[node.id,node]))
      for(const node of generators.filter(node=>selectedSet.has(node.id))){
        const port=node.inputs.find(port=>port.id==='prompt')
        if(!port)continue
        const prompts=graph.edges.flatMap(edge=>{
          if(edge.relationType!=='data'||edge.to.nodeId!==node.id||edge.to.portId!=='prompt'||
            edge.from.portId!=='text'||!selectedSet.has(edge.from.nodeId))return []
          const source=sources.get(edge.from.nodeId)
          const value=(source?.parameters as {text?:unknown}|null)?.text
          return typeof value==='string'&&value.trim()?[value]:[]
        })
        const prompt=joinWorkflowPrompts(port.multiple?prompts:prompts[0])
        const promptBytes=typeof prompt==='string'?Buffer.byteLength(prompt):0
        if(promptBytes>maxPromptBytes){
          const number=String(nodeIds.indexOf(node.id)+1).padStart(2,'0')
          const name=node.name?.trim()||(generationMedia(node.type)==='image'?'生成图片':'生成文本')
          fail(422,'PROMPT_TOO_LONG',`${number}「${name}」的提示词太长。请缩短相连的文本输入，再检查运行条件。`)
        }
      }
    }
    const manifests=graph.nodes.filter(node=>selectedSet.has(node.id)).map(node=>this.registry.resolve(node.type,node.nodeSchemaVersion,node.registryVersion));if(manifests.some(manifest=>!manifest||!manifest.executable||manifest.availability!=='available'||!manifest.executorId||!manifest.adapterVersion)||report.issues.some(issue=>issue.errorCode!=='REQUIRED_INPUT'))fail(503,'UNSUPPORTED_NODE_CAPABILITY','One or more selected Workflow nodes have no enabled server executor.')
    if(this.d2ProjectId!==undefined&&manifests.some(manifest=>manifest?.registryVersion.startsWith('forge-workflow-d2-'))){
      if(this.d2ProjectId!==null&&projectId!==this.d2ProjectId)fail(503,'UNSUPPORTED_NODE_CAPABILITY','Model generation is not enabled for this project.')
    }
    for(const node of graph.nodes.filter(node=>selectedSet.has(node.id)&&isAssetImageSource(node))){
      if(!await findAssetImage(this.pool,projectId,node.parameters))
        fail(422,'INVALID_ASSET_REFERENCE','图片输入需要当前项目中可读取的已验证图片版本。')
    }
    const needsImageOutput=graph.nodes.some(node=>selectedSet.has(node.id)&&
      !isCanvasImageSource(node)&&!isAssetImageSource(node)&&node.outputs.some(port=>port.dataType==='material.image@1'))
    if(needsImageOutput)await this.requireImageMedia()
    return {definition,selected,bindings,generators:generators.filter(node=>selectedSet.has(node.id))}
  }

  private async requireImageMedia(publishesImage=true) {
    const unavailable=()=>fail(503,'WORKFLOW_MEDIA_UNAVAILABLE','当前运行环境不支持 Workflow 图片输出。请在已配置图片处理的服务中运行。')
    if(publishesImage&&!mediaPolicy()||!createStorageProviderFromEnvironment()?.readObject)unavailable()
    try{await assertMediaIsolation()}catch{unavailable()}
  }

  async preflight(projectId:string,actorId:string,raw:unknown,canvas?:CanvasExecutionGuard) {
    const request=parseRequest(raw),prepared=await this.prepare(projectId,actorId,request,canvas)
    const media=await Promise.all((['text','image'] as const).map(async kind=>{
      const maximum=prepared.generators.filter(node=>generationMedia(node.type)===kind).length
      const limit=this.dispatchLimits?.[kind]??null
      const count=maximum&&limit!==null?await countWorkflowDispatches(this.pool,projectId,kind):0
      return {kind,maximum,limit,available:limit===null?null:Math.max(0,limit-count)}
    }))
    const dispatch={generatorCount:prepared.generators.length,maximum:prepared.generators.length,media,
      mayPartiallyComplete:media.some(item=>item.available!==null&&item.maximum>item.available)}
    return {dispatch,definitionId:prepared.definition.id,definitionRevision:prepared.definition.revision,selectedNodeIds:prepared.selected,mode:this.simulation?'simulation':'runtime',runRetry:false,nodeRetry:false}
  }
  private async validateInputs(projectId:string,inputs:InputBinding[],selected:Set<string>,graph:WorkflowDefinitionV2,order:string[]):Promise<Array<InputBinding&{assetSnapshot:ExecutionContextSnapshot['assets'][number]}>>{
    const nodes=new Map(graph.nodes.map(node=>[node.id,node])),revisions=createPostgresRepositories(this.pool);const result=[] as Array<InputBinding&{assetSnapshot:ExecutionContextSnapshot['assets'][number]}>
    for(const binding of inputs){if(!selected.has(binding.nodeId))fail(422,'INVALID_EXECUTION_SCOPE','Input binding targets a node outside the selected execution scope.');const node=nodes.get(binding.nodeId),port=node?.inputs.find(item=>item.id===binding.portId);if(!node||!port)fail(422,'INVALID_ASSET_REFERENCE','Input binding does not match a Workflow input port.');const assetRow=await revisions.assets.get(projectId,binding.assetId);const asset=assetRow?.payload as ExecutionContextSnapshot['assets'][number]['asset']|undefined;if(!asset||asset.deletedAt)fail(422,'INVALID_ASSET_REFERENCE','Input AssetVersion is not available in this project.');const versionRow=(await revisions.assets.listVersions(projectId,binding.assetId)).find(item=>item.id===binding.versionId);const version=versionRow?.payload as ExecutionContextSnapshot['assets'][number]['version']|undefined;if(!version||version.projectId!==projectId||version.assetId!==asset.id)fail(422,'INVALID_ASSET_REFERENCE','Input AssetVersion is not available in this project.');const specRow=await revisions.assetSpecifications.get(projectId,asset.id),specification=specRow?.payload as ExecutionContextSnapshot['assets'][number]['specification']|undefined;if(!specification)fail(422,'INVALID_ASSET_REFERENCE','Input Asset specification is not available.');const mediaType=version.material.mediaType;if(!mediaType)fail(422,'INVALID_ASSET_REFERENCE','AssetVersion media type is unavailable.');const mediaPrefix:Record<string,string>={'material.image@1':'image/','material.video@1':'video/','material.audio@1':'audio/','material.model3d@1':'model/','text@1':'text/'};if(port.dataType!=='asset-version@1'){if(mediaPrefix[port.dataType]){if(!mediaType.startsWith(mediaPrefix[port.dataType]!))fail(422,'INVALID_ASSET_REFERENCE','AssetVersion media type does not match the Workflow input port.')}else fail(422,'INVALID_ASSET_REFERENCE','Workflow input type is not supported for fixed AssetVersions.');}result.push({...binding,assetSnapshot:{asset,specification,version}})}
    return result.sort((a,b)=>order.indexOf(a.nodeId)-order.indexOf(b.nodeId)||a.portId.localeCompare(b.portId))
  }
  async list(projectId:string,actorId:string,query:URLSearchParams){await this.authorize(projectId,actorId,'workflow.read');const limit=limitValue(query.get('limit')),status=query.get('status'),definitionId=query.get('definitionId');if(status&&!executionStates.includes(status as typeof executionStates[number]))fail(400,'INVALID_STATUS_FILTER','Workflow status filter is invalid.');if(definitionId!==null&&(!definitionId||definitionId.length>160))fail(400,'INVALID_DEFINITION_FILTER','Workflow definition filter is invalid.');const filter=stable({status:status??null,definitionId:definitionId??null}),cursor=decodeCursor(query.get('cursor')??undefined,projectId,filter),rows=await this.pool.query<{id:string;created_at:Date|string;payload:WorkflowExecution}>('SELECT id,created_at,payload FROM workflow_executions WHERE project_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR workflow_definition_id=$3) AND ($4::timestamptz IS NULL OR (created_at,id)<($4::timestamptz,$5::text)) ORDER BY created_at DESC,id DESC LIMIT $6',[projectId,status??null,definitionId,cursor?.createdAt??null,cursor?.id??null,limit+1]),items=rows.rows.slice(0,limit).map(row=>summary(row.payload)),last=rows.rows[Math.min(limit,rows.rows.length)-1];const nextCursor=rows.rows.length>limit&&last?encodeCursor({projectId,createdAt:new Date(last.created_at).toISOString(),id:last.id,filter}):null;return{items,executions:items,nextCursor}}
  private async runtimeView(projectId:string,executionId:string) {
    const row=(await this.pool.query<{execution_state:string;recovery_state:string|null;worker_active:boolean}>(
      `SELECT e.status execution_state,j.recovery_state,
        coalesce(j.state='running' AND j.lease_owner IS NOT NULL AND j.lease_expires_at>clock_timestamp(),false) worker_active
       FROM workflow_executions e LEFT JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.execution_id=e.id
       WHERE e.project_id=$1 AND e.id=$2`,[projectId,executionId])).rows[0]
    if(!row)fail(404,'NOT_FOUND','Workflow execution not found in this project.')
    return {executionState:row.execution_state,recoveryState:row.recovery_state??'ready',workerActive:row.worker_active,
      recoveryReason:row.execution_state==='paused'&&row.recovery_state==='outcome_unknown'?'UNRESOLVED_DISPATCH':null}
  }
  async detail(projectId:string,executionId:string,actorId:string){const role=await this.authorize(projectId,actorId,'workflow.read'),row=await this.pool.query<{payload:WorkflowExecution;revision:number}>('SELECT payload,revision FROM workflow_executions WHERE project_id=$1 AND id=$2',[projectId,executionId]);if(!row.rowCount)fail(404,'NOT_FOUND','Workflow execution not found in this project.');const execution=row.rows[0]!.payload,job=(await this.pool.query<{state:string;recovery_state:string;cancel_requested_at:Date|string|null;actor_id:string}>('SELECT state,recovery_state,cancel_requested_at,actor_id FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2',[projectId,executionId])).rows[0];const runtime=await this.runtimeView(projectId,executionId)
    const committed=await this.pool.query<{count:number}>(
      `SELECT count(*)::int AS count FROM workflow_output_slots s
       JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
         AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
       WHERE s.project_id=$1 AND s.execution_id=$2`,[projectId,executionId])
    const data={...runtime,committedOutputCount:committed.rows[0]!.count,canCancel:(role==='owner'||role==='editor'&&job?.actor_id===actorId)&&!!job&&['queued','running','waiting_approval'].includes(job.state),mode:this.simulation?'simulation':'runtime',runRetry:false,nodeRetry:false,execution:summary(execution),revision:row.rows[0]!.revision,recoveryState:job?.recovery_state??'ready',cancelRequested:Boolean(job?.cancel_requested_at),nodes:execution.nodeRuns.map(n=>({...nodeView(n,role),...runtime})),nodeRuns:execution.nodeRuns.map(n=>({...nodeView(n,role),...runtime})),...(role==='owner'||role==='editor'?{definition:definitionProjection(execution.definitionSnapshot,role),context:withoutCredentials(execution.contextSnapshot)}:{})};return data}
  async nodes(projectId:string,executionId:string,actorId:string,query:URLSearchParams){const role=await this.authorize(projectId,actorId,'workflow.read');if(!await this.exists(projectId,executionId))fail(404,'NOT_FOUND','Workflow execution not found in this project.');const runtime=await this.runtimeView(projectId,executionId);const limit=limitValue(query.get('limit')),cursor=decodeCursor(query.get('cursor')??undefined,projectId,`nodes:${executionId}`),rows=await this.pool.query<{id:string;node_id:string;attempts:number;payload:WorkflowNodeRun}>('SELECT id,node_id,attempts,payload FROM workflow_node_runs WHERE project_id=$1 AND execution_id=$2 AND ($3::text IS NULL OR (node_id,attempts,id)>($3::text,$4::int,$5::text)) ORDER BY node_id,attempts,id LIMIT $6',[projectId,executionId,cursor?.nodeId??null,cursor?.attempt??null,cursor?.id??null,limit+1]),items=rows.rows.slice(0,limit).map(row=>({...nodeView(row.payload,role),...runtime})),last=rows.rows[Math.min(limit,rows.rows.length)-1];const nextCursor=rows.rows.length>limit&&last?encodeCursor({projectId,createdAt:new Date(0).toISOString(),id:last.id,filter:`nodes:${executionId}`,nodeId:last.node_id,attempt:last.attempts}):null;
    // Output values have the same sensitive-detail permission as Definition/Context.
    // Summary readers retain the existing projection; only committed successful attempts qualify.
    if (role === 'owner' || role === 'editor') {
      const outputs = await this.pool.query<{node_run_id:string;attempt:number;outputs:unknown}>(
        "SELECT node_run_id,attempt,outputs FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND node_run_id=ANY($3::text[]) AND state='succeeded'",
        [projectId,executionId,items.map(item=>item.id)],
      )
      return {...runtime,items:items.map(item=>{
        const committed=outputs.rows.find(row=>row.node_run_id===item.id&&row.attempt===item.attempts)
        return {...item,outputs:item.status==='succeeded'&&committed&&safeNodeValue(committed.outputs)?withoutCredentials(committed.outputs):null}
      }),nextCursor}
    }
    return{...runtime,items,nextCursor}}

  async events(projectId:string,executionId:string,actorId:string,query:URLSearchParams){await this.authorize(projectId,actorId,'workflow.read');if(!await this.exists(projectId,executionId))fail(404,'NOT_FOUND','Workflow execution not found in this project.');const limit=limitValue(query.get('limit')),filter=`events:${executionId}`,cursor=decodeCursor(query.get('cursor')??undefined,projectId,filter),rows=await this.pool.query<{id:string;event_type:string;occurred_at:Date|string}>('SELECT e.id,e.event_type,e.occurred_at FROM server_workflow_job_events e JOIN server_workflow_jobs j ON j.project_id=e.project_id AND j.id=e.job_id WHERE e.project_id=$1 AND j.execution_id=$2 AND ($3::timestamptz IS NULL OR (e.occurred_at,e.id)<($3::timestamptz,$4::text)) ORDER BY e.occurred_at DESC,e.id DESC LIMIT $5',[projectId,executionId,cursor?.createdAt??null,cursor?.id??null,limit+1]),items=rows.rows.slice(0,limit).map(row=>({id:row.id,type:row.event_type,occurredAt:new Date(row.occurred_at).toISOString()})),last=rows.rows[Math.min(limit,rows.rows.length)-1];const nextCursor=rows.rows.length>limit&&last?encodeCursor({projectId,createdAt:new Date(last.occurred_at).toISOString(),id:last.id,filter}):null;return{items,nextCursor}}
  async cancel(projectId:string,executionId:string,actorId:string,session:AuthenticatedSession,expectedRevision:unknown,requestId:string){
    if(!Number.isSafeInteger(expectedRevision)||Number(expectedRevision)<1)fail(400,'INVALID_REQUEST','expectedRevision must be a positive integer.')
    return withTransaction(this.pool,({client})=>this.cancelInTransaction(client,projectId,executionId,actorId,session,Number(expectedRevision),requestId))
  }
  async cancelInTransaction(client:PoolClient,projectId:string,executionId:string,actorId:string,session:AuthenticatedSession,expectedRevision:number,requestId:string){
      await this.lockActiveUserSession(client,session)
      const role=await this.authorize(projectId,actorId,'workflow.execute',client)
      const locked=await client.query<{job:WorkflowJob;execution:WorkflowExecution;revision:number}>(
        'SELECT to_jsonb(j) job,e.payload execution,e.revision FROM server_workflow_jobs j JOIN workflow_executions e ON e.project_id=j.project_id AND e.id=j.execution_id WHERE j.project_id=$1 AND j.execution_id=$2 FOR UPDATE OF j,e',
        [projectId,executionId])
      if(!locked.rowCount)fail(404,'NOT_FOUND','Workflow execution not found in this project.')
      const {job,execution,revision}=locked.rows[0]!
      if(role!=='owner'&&job.actor_id!==actorId)fail(404,'NOT_FOUND','Workflow execution not found in this project.')

      // A provider call can become outcome_unknown after the user has already
      // requested cancellation. Once its worker lease is gone and no output
      // was staged or published, explicitly closing that cancellation is safe:
      // it releases the Output without replaying the unknown provider call.
      if(job.state==='outcome_unknown'){
        if(!job.cancel_requested_at)fail(409,'OUTCOME_UNKNOWN','Execution outcome requires operator review and cannot be cancelled automatically.')
        const leaseExpires=job.lease_expires_at?new Date(job.lease_expires_at).getTime():0
        if(job.lease_owner&&leaseExpires>Date.now())fail(409,'OUTCOME_UNKNOWN','Execution is still being recovered; try again after the worker stops.')
        const running=await client.query("SELECT 1 FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND state='running' LIMIT 1",[projectId,executionId])
        if(running.rowCount)fail(409,'OUTCOME_UNKNOWN','Execution is still being recovered; try again after the worker stops.')
        const staged=await client.query("SELECT 1 FROM workflow_output_operations WHERE project_id=$1 AND execution_id=$2 AND (state IN ('frozen','staged','recovery_blocked') OR manifest_state='frozen' OR staging_payload IS NOT NULL) LIMIT 1",[projectId,executionId])
        if(staged.rowCount)fail(409,'OUTCOME_UNKNOWN','A result is waiting for recovery and cannot be discarded automatically.')
        const committed=await client.query('SELECT 1 FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 LIMIT 1',[projectId,executionId])
        if(committed.rowCount)fail(409,'OUTCOME_UNKNOWN','A result was committed and requires operator review.')
        const next:WorkflowExecution={...execution,status:'cancelled',completedAt:new Date().toISOString(),nodeRuns:execution.nodeRuns.map(node=>
          node.status==='pending'||node.status==='running'||node.status==='awaiting_review'?{...node,status:'cancelled',error:node.error??'cancelled'}:node)}
        await createPostgresRepositories(this.pool,{client}).workflows.saveExecution(projectId,next,revision)
        const run=(await client.query<{payload:TaskRun}>('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,execution.taskRunId])).rows[0]?.payload
        if(run){const nextRun:TaskRun={...run,status:'cancelled',completedAt:next.completedAt};await createPostgresRepositories(this.pool,{client}).tasks.saveRun(projectId,nextRun as unknown as Record<string,unknown>)}
        // Keep outcome_unknown attempt evidence immutable; the execution envelope is
        // terminalized while the unresolved attempt remains audit-visible.
        await client.query("UPDATE workflow_output_operations SET state='retained',updated_at=now() WHERE project_id=$1 AND execution_id=$2 AND state<>'published'",[projectId,executionId])
        await client.query("UPDATE server_workflow_jobs SET state='cancelled',recovery_state='ready',lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE project_id=$1 AND execution_id=$2",[projectId,executionId])
        await this.event(client,projectId,job.id,'cancelled',actorId,{reason:'user_cancelled_after_unknown'})
        await new SecurityAuditService(client).record({actorId,projectId,action:'post.workflow-execution-cancel',resourceType:'workflow-execution',resourceId:executionId,result:'success',requestId})
        return{executionId,status:'cancelled',cancelRequested:false,revision:Number(revision)+1}
      }

      if(job.state==='cancelled')return{executionId,status:'cancelled',cancelRequested:false,revision:Number(revision)}
      if(['completed','failed'].includes(job.state))fail(409,'EXECUTION_STATE_CONFLICT','A terminal Workflow execution cannot be cancelled.')
      if(Number(revision)!==expectedRevision)fail(409,'REVISION_CONFLICT','Workflow execution revision changed.')
      if(job.state==='running'){
        if(!job.cancel_requested_at){
          await client.query('UPDATE server_workflow_jobs SET cancel_requested_at=now(),cancel_requested_by=$3,updated_at=now() WHERE project_id=$1 AND execution_id=$2',[projectId,executionId,actorId])
          await this.event(client,projectId,job.id,'cancel_requested',actorId,{})
        }
        await new SecurityAuditService(client).record({actorId,projectId,action:'post.workflow-execution-cancel',resourceType:'workflow-execution',resourceId:executionId,result:'success',requestId})
        return{executionId,status:execution.status,cancelRequested:true,revision}
      }
      if(!['queued','waiting_approval'].includes(job.state))fail(409,'EXECUTION_STATE_CONFLICT','Workflow execution cannot be cancelled in its current state.')
      const next:WorkflowExecution={...execution,status:'cancelled',completedAt:new Date().toISOString(),nodeRuns:execution.nodeRuns.map(node=>
        node.status==='pending'||node.status==='running'||node.status==='awaiting_review'?{...node,status:'cancelled'}:node)}
      await createPostgresRepositories(this.pool,{client}).workflows.saveExecution(projectId,next,revision)
      const run=(await client.query<{payload:TaskRun}>('SELECT payload FROM task_runs WHERE project_id=$1 AND id=$2 FOR UPDATE',[projectId,execution.taskRunId])).rows[0]?.payload
      if(run){const nextRun:TaskRun={...run,status:'cancelled',completedAt:next.completedAt};await createPostgresRepositories(this.pool,{client}).tasks.saveRun(projectId,nextRun as unknown as Record<string,unknown>)}
      await client.query("UPDATE server_workflow_jobs SET state='cancelled',lease_owner=NULL,lease_expires_at=NULL,cancel_requested_at=now(),cancel_requested_by=$3,updated_at=now() WHERE project_id=$1 AND execution_id=$2",[projectId,executionId,actorId])
      await this.event(client,projectId,job.id,'cancelled',actorId,{})
      await new SecurityAuditService(client).record({actorId,projectId,action:'post.workflow-execution-cancel',resourceType:'workflow-execution',resourceId:executionId,result:'success',requestId})
      return{executionId,status:'cancelled',cancelRequested:false,revision:Number(revision)+1}
  }
  async retry(projectId:string,executionId:string,actorId:string,expectedRevision:unknown){if(!Number.isSafeInteger(expectedRevision)||Number(expectedRevision)<1)fail(400,'INVALID_REQUEST','expectedRevision must be a positive integer.');const role=await this.authorize(projectId,actorId,'workflow.execute'),row=await this.pool.query<{revision:number;payload:WorkflowExecution}>('SELECT revision,payload FROM workflow_executions WHERE project_id=$1 AND id=$2',[projectId,executionId]),job=(await this.pool.query<{state:string;actor_id:string}>('SELECT state,actor_id FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2',[projectId,executionId])).rows[0];if(!row.rowCount||!job)fail(404,'NOT_FOUND','Workflow execution not found in this project.');if(role!=='owner'&&job.actor_id!==actorId)fail(404,'NOT_FOUND','Workflow execution not found in this project.');if(job.state==='outcome_unknown')fail(409,'OUTCOME_UNKNOWN','Execution outcome requires operator review; retry is blocked.');if(row.rows[0]!.revision!==expectedRevision)fail(409,'REVISION_CONFLICT','Workflow execution revision changed.');if(!['completed','failed','cancelled'].includes(job.state))fail(409,'EXECUTION_STATE_CONFLICT','Only terminal Workflow executions can be retried.');throw new WorkflowExecutionApiError(503,'CAPABILITY_UNAVAILABLE','Safe Workflow retry is unavailable until the scheduler and retry lineage are implemented.')}
  private async lockActiveUserSession(client:PoolClient,session:AuthenticatedSession):Promise<void>{const active=await client.query('SELECT s.id FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id AND u.status=\'active\' WHERE s.id=$1 AND s.user_id=$2 AND s.token_hash=$3 AND s.revoked_at IS NULL AND s.idle_expires_at>now() AND s.expires_at>now() FOR SHARE OF s,u',[session.id,session.userId,session.tokenHash]);if(!active.rowCount)fail(401,'UNAUTHENTICATED','Session expired, revoked, or disabled.')}
  private async exists(projectId:string,executionId:string):Promise<boolean>{return Boolean((await this.pool.query('SELECT 1 FROM workflow_executions WHERE project_id=$1 AND id=$2',[projectId,executionId])).rowCount)}
  private event(client:PoolClient,projectId:string,jobId:string,eventType:string,actorId:string|null,payload:unknown){return client.query('INSERT INTO server_workflow_job_events(id,project_id,job_id,event_type,actor_id,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),projectId,jobId,eventType,actorId,payload])}
}
