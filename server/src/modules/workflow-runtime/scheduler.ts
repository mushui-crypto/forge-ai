import {ModelProviderError} from '../agent-runtime/tokenbox-adapter.ts'
import {hasMultipleGenerators} from './generation-policy.ts'
import {fixtureMultiReference,isMultiReferenceGenerator,orderedReferenceSources,validReferenceSize,validateMultiReferenceSources} from './multi-reference.ts'
import { withTransaction } from '../../persistence/postgres.ts'
import { getCanvasOutputNodes,projectCanvasOutput,recoverCanvasProjections } from './canvas-projection.ts'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { createNodeRegistry, workflowNodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import { readWorkflowDefinition, resolveWorkflowDependencies, validateWorkflowGraph } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import { WorkflowPersistence, type WorkflowJob } from './persistence.ts'
import { WorkflowStateRepository, WorkflowLeaseLost } from './state.ts'
import { isCanvasImageSource, isCanvasOutputGenerator, NodeExecutorRegistry, NodeExecutionError, validatePortValues, type PortValues, type WorkflowModelResult } from './executor.ts'
import {createStorageProviderFromEnvironment,type ObjectStorageProvider} from '../storage/provider.ts'
import {stageMedia,mediaPolicy,verifyStoredOutput,type MediaEntry} from './output-staging.ts'
import {byteSha256} from '../../shared/byte-sha256.ts'
import {decodeOutputImage} from './media.ts'
import {assertMediaIsolation} from './media-isolation.ts'
import {MediaAdmission} from './media-admission.ts'
import {findAssetImage,isAssetImageSource,readAssetImage} from './asset-image-source.ts'
import {frozenOutputImageLocation,frozenOutputValues} from './canvas-output-inputs.ts'
// Provider jobs can wait beyond the decoder's interactive deadline while their lease is active.
const mediaDispatchAdmission=new MediaAdmission(2,64,null)

class CanvasOutputFinalizationError extends Error {
  constructor(cause:unknown){super('Canvas Output terminal commit could not be confirmed.',{cause})}
}

export class WorkflowScheduler {
  readonly queue:WorkflowPersistence
  readonly state:WorkflowStateRepository
  private readonly workerId:string
  private readonly executors:NodeExecutorRegistry
  private readonly concurrency:number
  private readonly heartbeatMs:number
  private readonly pool:Pool
  private readonly outputStorage:ObjectStorageProvider|undefined
  private stopped=false
  private nextProjectionRecovery=0
  private readonly active=new Set<Promise<boolean>>()
  private readonly controllers=new Set<AbortController>()
  constructor(pool:Pool,options:{workerId?:string;executors?:NodeExecutorRegistry;concurrency?:number;leaseSeconds?:number;heartbeatMs?:number;outputStorage?:ObjectStorageProvider;allowedOrigins?:ReadonlySet<string>}={}) {
    this.pool=pool;this.outputStorage=options.outputStorage??createStorageProviderFromEnvironment(options.allowedOrigins)??undefined
    this.workerId=options.workerId??`workflow-${process.pid}-${randomUUID()}`
    this.concurrency=options.concurrency??4
    const lease=options.leaseSeconds??30
    this.heartbeatMs=options.heartbeatMs??Math.min(1000,lease*250)
    if(!Number.isInteger(this.concurrency)||this.concurrency<1||this.concurrency>64||lease<1||this.heartbeatMs<10||this.heartbeatMs>=lease*1000)throw new Error('Invalid Workflow worker configuration')
    this.queue=new WorkflowPersistence(pool,lease);this.state=new WorkflowStateRepository(pool)
    this.executors=options.executors??new NodeExecutorRegistry(workflowNodeRegistry)
  }
  get isStopped(){return this.stopped}
  stop(){this.stopped=true;for(const controller of this.controllers)controller.abort()}
  async waitForIdle(){await Promise.allSettled([...this.active])}
  runOnce(projectId?:string):Promise<boolean>{
    if(this.stopped)return Promise.resolve(false)
    const task=this.consume(projectId);this.active.add(task)
    return task.finally(()=>this.active.delete(task))
  }
  private async consume(projectId?:string):Promise<boolean>{
    await this.queue.recoverExpired(projectId)
    if(this.stopped)return false
    if(Date.now()>=this.nextProjectionRecovery){
      this.nextProjectionRecovery=Date.now()+2000
      try{await recoverCanvasProjections(this.pool,projectId)}
      catch{console.warn(JSON.stringify({event:'workflow.canvas-projection.recovery_unavailable'}))}
    }
    if(this.stopped)return false
    const job=await this.queue.claim(this.workerId,projectId)
    if(!job)return false
    const controller=new AbortController();this.controllers.add(controller)
    let heartbeat:Promise<void>|undefined,leaseLost=false
    const timer=setInterval(()=>{
      if(heartbeat)return
      heartbeat=this.queue.renew(job,this.workerId).then(async valid=>{
        if(!valid){leaseLost=true;controller.abort();return}
        await this.state.renewOutputRecovery(job,this.workerId)
        if(await this.state.control(job,this.workerId))controller.abort()
      }).catch(()=>{leaseLost=true;controller.abort()}).finally(()=>{heartbeat=undefined})
    },this.heartbeatMs)
    timer.unref()
    try {
      const staged=await this.pool.query<{node_run_id:string;staging_payload:{outputs:PortValues;media:MediaEntry[]}}>("SELECT o.node_run_id,o.staging_payload FROM workflow_output_operations o JOIN workflow_node_attempts a ON a.project_id=o.project_id AND a.node_run_id=o.node_run_id AND a.attempt=o.attempt WHERE o.project_id=$1 AND o.execution_id=$2 AND o.state IN ('frozen','staged') AND a.state='running'",[job.project_id,job.execution_id])
      for(const row of staged.rows){
        const claim=await this.state.claimOutputRecovery(job,this.workerId,row.node_run_id)
        if(claim.cancelled){await this.state.commit(job,this.workerId,row.node_run_id,null,'cancelled',true);continue}
        for(const m of claim.staging_payload.media){
          if(!this.outputStorage?.readObject)throw new NodeExecutionError('executor_unavailable')
          await verifyStoredOutput({readObject:this.outputStorage.readObject.bind(this.outputStorage)},m,controller.signal)
        }
        await this.state.verifyRecoveredOutput(job,this.workerId,row.node_run_id,claim.recovery_epoch,claim.staging_payload)
        await this.state.commit(job,this.workerId,row.node_run_id,claim.staging_payload.outputs,null,true)
      }
      await this.schedule(job,controller)
    } catch(error) {
      if(error instanceof WorkflowLeaseLost || leaseLost)return true
      if(error instanceof CanvasOutputFinalizationError){
        const terminal=await this.pool.query(
          "SELECT 1 FROM server_workflow_jobs WHERE project_id=$1 AND id=$2 AND state IN ('completed','cancelled','failed')",
          [job.project_id,job.id])
        if(terminal.rowCount)return true
        // The succeeded attempt is already durable. Lease recovery can finish publication without a new dispatch.
        throw error
      }
      // A DB error after dispatch must never be converted into a retryable node failure.
      const status=error instanceof NodeExecutionError ? error.classification==='outcome_unknown'?'paused':error.classification==='cancelled'?'cancelled':'failed':error instanceof Error&&error.name==='PersistenceError'?'failed':'paused'
      await this.state.finalize(job,this.workerId,status)
      const {execution}=await this.state.read(job)
      if(hasMultipleGenerators(execution.definitionSnapshot))await this.projectSinks(job,execution.definitionSnapshot)
    } finally {
      clearInterval(timer)
      // No lease renewal from this invocation may outlive the Worker invocation.
      await heartbeat
      this.controllers.delete(controller)
    }
    return true
  }
  private async schedule(job:WorkflowJob,controller:AbortController):Promise<void>{
    const fixed=await this.queue.getSnapshot(job.project_id,job.execution_id),plan=fixed?.snapshot.executionPlan
    if(!fixed||!plan||!plan.selectedNodeIds.length)throw new NodeExecutionError('graph_contract')
    const registry=createNodeRegistry([...new Map(plan.bindings.map(b=>[JSON.stringify([b.type,b.nodeSchemaVersion,b.registryVersion]),b.manifest])).values()])
    if(!registry.ok)throw new NodeExecutionError('graph_contract')
    const parsed=readWorkflowDefinition(fixed.snapshot.normalizedGraph,registry.value)
    if(!parsed.ok)throw new NodeExecutionError('graph_contract')
    const graph=parsed.value.definition
    // Validate the full graph with its persisted manifests. No live Definition reads.
    const report=validateWorkflowGraph(graph,registry.value),deps=resolveWorkflowDependencies(graph,registry.value)
    if(report.issues.some(issue=>issue.severity==='error'&&issue.errorCode!=='REQUIRED_INPUT')||!deps.ok)throw new NodeExecutionError('graph_contract')
    const selected=new Set(plan.selectedNodeIds)
    if(selected.size!==plan.selectedNodeIds.length||plan.bindings.length!==selected.size)throw new NodeExecutionError('graph_contract')
    const canvasOutput=fixed.snapshot.canvasOutput
    const managed=graph.nodes.filter(node=>selected.has(node.id)&&isCanvasOutputGenerator(node))
    if(canvasOutput?(canvasOutput.version!==1||selected.size!==1||managed.length!==1||managed[0]?.id!==canvasOutput.nodeId||
      managed[0].type!==`ai.${canvasOutput.generationType}.generate@1`||
      !managed[0].outputs.some(port=>port.id===canvasOutput.resultPortId&&
        port.dataType===(canvasOutput.generationType==='text'?'text@1':'material.image@1'))):managed.length>0)
      throw new NodeExecutionError('graph_contract')
    for(const b of plan.bindings){const n=graph.nodes.find(n=>n.id===b.nodeId);if(!n||!selected.has(n.id)||n.type!==b.type||n.nodeSchemaVersion!==b.nodeSchemaVersion||n.registryVersion!==b.registryVersion||n.type==='control.condition@1'||b.manifest.executorId!==b.executorId||b.manifest.adapterVersion!==b.executorVersion)throw new NodeExecutionError('graph_contract');this.executors.resolve(b)}
    const initial=await this.state.read(job)
    if(initial.execution.nodeRuns.length!==selected.size||initial.execution.nodeRuns.some(n=>!selected.has(n.nodeId)))throw new NodeExecutionError('graph_contract')
    const independent=!canvasOutput&&hasMultipleGenerators(graph)
    const batch=(await this.pool.query<{id:string}>(`SELECT batch_id id FROM production_batch_items
      WHERE project_id=$1 AND execution_id=$2 AND configuration->>'production'='true'`,[job.project_id,job.execution_id])).rows[0]
    // A batched Workflow occupies one dispatch slot. Let the Coordinator parallelize separate items.
    const concurrency=batch?1:this.concurrency
    const active=new Map<string,Promise<void>>()
    let failure:unknown=null
    const start=async(nodeId:string):Promise<void>=>{
      const latest=await this.state.read(job),node=graph.nodes.find(n=>n.id===nodeId)!,run=latest.execution.nodeRuns.find(n=>n.nodeId===nodeId)!,binding=plan.bindings.find(b=>b.nodeId===nodeId)!,executor=this.executors.resolve(binding)
      const referenceSource=isCanvasImageSource(node)
      const assetSource=isAssetImageSource(node)
      const hasMedia=!referenceSource&&!assetSource&&executor.outputSchema.some(p=>p.dataType==='material.image@1')
      if(hasMedia){if(!mediaPolicy()||!this.outputStorage?.readObject)throw new NodeExecutionError('executor_unavailable');await assertMediaIsolation()}
      const inputs:PortValues=canvasOutput?frozenOutputValues(executor.inputSchema,canvasOutput.inputs):{}
      const canvasInputs=canvasOutput?[]:(fixed.snapshot.canvasInputs??[]).filter(input=>input.nodeId===nodeId)
      if(!canvasOutput){
        for(const b of fixed.snapshot.inputBindings.filter(b=>b.nodeId===nodeId))inputs[b.portId]=b.versionId
        for(const input of canvasInputs){
          const port=node.inputs.find(port=>port.id===input.portId)!
          inputs[input.portId]=port.multiple?[input.value]:input.value
        }
        for(const edge of graph.edges.filter(e=>e.relationType==='data'&&e.to.nodeId===nodeId)) {
          if(!selected.has(edge.from.nodeId)){if(!(edge.to.portId! in inputs))throw new NodeExecutionError('input_validation');continue}
          const source=latest.execution.nodeRuns.find(n=>n.nodeId===edge.from.nodeId),output=latest.attempts.find(a=>a.node_run_id===source?.id&&a.attempt===source?.attempts&&a.state==='succeeded')?.outputs
          if(!output||!(edge.from.portId! in output))throw new NodeExecutionError('input_validation')
          const port=node.inputs.find(p=>p.id===edge.to.portId)!
          if(port.multiple){const values=inputs[port.id]??[];if(!Array.isArray(values))throw new NodeExecutionError('input_validation');const sourcePort=graph.nodes.find(n=>n.id===edge.from.nodeId)?.outputs.find(p=>p.id===edge.from.portId);const value=output[edge.from.portId!]!;if(sourcePort?.multiple){if(!Array.isArray(value))throw new NodeExecutionError('input_validation');values.push(...value)}else values.push(value);inputs[port.id]=values}else inputs[port.id]=output[edge.from.portId!]
        }
      }
      const multi=isMultiReferenceGenerator(node)
      const ordered=node.type==='ai.image.generate@1'&&node.inputs.some(port=>port.id==='reference'&&port.multiple)
      const orderedEdges=ordered&&!canvasOutput?orderedReferenceSources(graph,nodeId):[]
      if(orderedEdges.length>fixtureMultiReference.maxImages)throw new NodeExecutionError('input_validation')
      if(!canvasOutput&&multi&&!validateMultiReferenceSources(graph,nodeId,fixed.snapshot.canvasInputs??[]))
        throw new NodeExecutionError('input_validation')
      const verifiedReferences:{bytes:Uint8Array;mediaType:string}[]=[]
      let referenceBytes=0
      function retainOrdered(bytes:Uint8Array,decoded:{width:number;height:number;mediaType:string}){
        referenceBytes+=bytes.byteLength
        if(!validReferenceSize(bytes.byteLength,decoded.mediaType)||Math.max(decoded.width,decoded.height)>fixtureMultiReference.maxSide||
          referenceBytes>fixtureMultiReference.maxTotalBytes)throw new NodeExecutionError('input_validation')
        verifiedReferences.push({bytes,mediaType:decoded.mediaType})
      }
      const retainReference=node.type==='ai.image.generate@1'&&node.nodeSchemaVersion===2
      const retainImage=(portId:string)=>retainReference&&portId==='reference'||(node.type==='ai.image.describe@1'||node.type==='ai.text.generate@1')&&portId==='image'
      const verifiedImages=new Map<string,{bytes:Uint8Array;mediaType:string}>()
      for(const port of node.inputs.filter(p=>p.dataType==='material.image@1')){
        const value=inputs[port.id];if(value===undefined)continue
        const frozenImages=canvasOutput?.inputs.filter(input=>input.portId===port.id)
        for(const [index,raw] of (port.multiple?value as import('../../../../src/infrastructure/repository/contract.ts').Json[]:[value]).entries()){
          if(!raw||typeof raw!=='object'||Array.isArray(raw)||typeof raw.materialId!=='string'||!this.outputStorage?.readObject)throw new NodeExecutionError('input_validation')
          const orderedPort=ordered&&port.id==='reference'
          if(canvasOutput){
            const frozen=frozenImages?.[index]
            if(!frozen)throw new NodeExecutionError('input_validation')
            const image=await frozenOutputImageLocation(this.pool,job.project_id,canvasOutput.canvasId,graph.id,frozen)
            if(orderedPort&&!validReferenceSize(image.size,image.mediaType))throw new NodeExecutionError('input_validation')
            const verified=await readAssetImage(this.outputStorage,image,controller.signal)
            const decoded=await decodeOutputImage(verified.bytes,controller.signal,false,true)
            if(decoded.mediaType!==image.mediaType)throw new NodeExecutionError('input_validation')
            if(orderedPort)retainOrdered(verified.bytes,decoded)
            else if(retainImage(port.id))verifiedImages.set(port.id,verified)
            continue
          }
          const sourceEdge=orderedPort?orderedEdges[index]:graph.edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===nodeId&&edge.to.portId===port.id)
          const sourceNode=graph.nodes.find(candidate=>candidate.id===sourceEdge?.from.nodeId)
          const sourceIsReference=sourceNode&&isCanvasImageSource(sourceNode)
          const fromCanvas=(sourceIsReference?fixed.snapshot.canvasInputs??[]:canvasInputs).find(input=>
            input.nodeId===(sourceIsReference?sourceNode.id:nodeId)&&input.portId===(sourceIsReference?'source':port.id)&&
            typeof input.value!=='string'&&input.value.materialId===raw.materialId
          )?.value
          if(multi&&port.id==='reference'&&!sourceIsReference)throw new NodeExecutionError('input_validation')
          if(sourceNode&&isAssetImageSource(sourceNode)){
            const image=await findAssetImage(this.pool,job.project_id,sourceNode.parameters)
            if(!image||raw.materialId!==image.ref.materialId||raw.sha256!==image.ref.sha256)throw new NodeExecutionError('input_validation')
            if(orderedPort&&!validReferenceSize(image.size,image.mediaType))throw new NodeExecutionError('input_validation')
            const verified=await readAssetImage(this.outputStorage,image,controller.signal)
            const decoded=await decodeOutputImage(verified.bytes,controller.signal,false,true)
            if(decoded.mediaType!==verified.mediaType)throw new NodeExecutionError('input_validation')
            if(orderedPort)retainOrdered(verified.bytes,decoded)
            else if(retainImage(port.id))verifiedImages.set(port.id,verified)
            continue
          }
          if((sourceIsReference||referenceSource)&&(!fromCanvas||typeof fromCanvas==='string'||raw.sha256!==fromCanvas.sha256))
            throw new NodeExecutionError('input_validation')
          if(fromCanvas&&typeof fromCanvas!=='string'){
            const {rows:[material]}=await this.pool.query<{storage_key:string;state:string}>(
              "SELECT storage_key,payload->>'storageState' state FROM material_metadata WHERE project_id=$1 AND material_id=$2",[job.project_id,fromCanvas.materialId])
            if(!material?.storage_key||!['verified','referenced'].includes(material.state))throw new NodeExecutionError('input_validation')
            const bytes=await this.outputStorage.readObject(material.storage_key,orderedPort?fixtureMultiReference.maxImageBytes:50*1024*1024)
            if(byteSha256(bytes)!==fromCanvas.sha256||bytes.byteLength!==fromCanvas.byteLength)throw new NodeExecutionError('input_validation')
            const decoded=await decodeOutputImage(bytes,controller.signal,false,true)
            if(decoded.mediaType!==fromCanvas.mediaType)throw new NodeExecutionError('input_validation')
            if(orderedPort)retainOrdered(bytes,decoded)
            else if(referenceSource||retainImage(port.id))verifiedImages.set(port.id,{bytes,mediaType:decoded.mediaType})
            continue
          }
          const found=(await this.pool.query<{storage_key:string;sha256:string;byte_length:string;media_type:string;storage_state:string}>(`SELECT m.storage_key,s.sha256,s.byte_length,s.media_type,m.payload->>'storageState' storage_state FROM workflow_output_slots s JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded' WHERE s.project_id=$1 AND s.execution_id=$2 AND s.material_id=$3`,[job.project_id,job.execution_id,raw.materialId])).rows[0]
          if(!found||!['verified','referenced'].includes(found.storage_state))throw new NodeExecutionError('input_validation')
          const bytes=await this.outputStorage.readObject(found.storage_key,orderedPort?fixtureMultiReference.maxImageBytes:50*1024*1024)
          if(byteSha256(bytes)!==found.sha256||bytes.byteLength!==Number(found.byte_length))throw new NodeExecutionError('input_validation')
          if(orderedPort||retainImage(port.id)){
            const decoded=await decodeOutputImage(bytes,controller.signal,false,true)
            if(raw.sha256!==found.sha256||decoded.mediaType!==found.media_type)throw new NodeExecutionError('input_validation')
            if(orderedPort)retainOrdered(bytes,decoded)
            else verifiedImages.set(port.id,{bytes,mediaType:decoded.mediaType})
          }else await decodeOutputImage(bytes,controller.signal,false,true)
        }
      }
      if(controller.signal.aborted||await this.state.control(job,this.workerId))throw new NodeExecutionError('cancelled')
      const release=hasMedia?await mediaDispatchAdmission.acquire(controller.signal):()=>{}
      try{
      if(controller.signal.aborted)throw new NodeExecutionError('cancelled')
      const attempt=await this.state.begin(job,this.workerId,run.id,binding,inputs)
      const operationId=await this.state.outputOperationId(job,run.id,attempt)
      let outputs:PortValues|null=null,error:NodeExecutionError|null=null,modelResult:WorkflowModelResult|undefined
      try {
        validatePortValues(executor.inputSchema,inputs,'input_validation')
        const result=await executor.execute({projectId:job.project_id,executionId:job.execution_id,nodeRunId:run.id,attempt,operationId,fencingToken:String(job.fencing_token),parameters:node.parameters,inputs,signal:controller.signal,
          outputImage:canvasOutput?.generationType==='image'?canvasOutput:undefined,
          verifiedImageInput:portId=>verifiedImages.get(portId),
          readAssetImage:assetSource?async()=>{
            const image=await findAssetImage(this.pool,job.project_id,node.parameters)
            if(!image)throw new NodeExecutionError('input_validation')
            await readAssetImage(this.outputStorage,image,controller.signal)
            return image.ref
          }:undefined,
          verifiedImageInputs:portId=>portId==='reference'?verifiedReferences:[],
          reserveModelDispatch:(limit,provider,kind,tokens)=>this.state.reserveModelDispatch(job,this.workerId,run.id,operationId,limit,provider,kind,tokens),
          recordModelResult:result=>{modelResult=result}})
        outputs=result.media?.length?await stageMedia(this.pool,this.outputStorage,job,this.workerId,run.id,result.outputs,result.media,controller.signal):result.outputs
        validatePortValues(executor.outputSchema,outputs,'output_validation')
        if(!result.media?.length)await this.state.stageInline(job,this.workerId,run.id,outputs,modelResult)
      }catch(e){
        // A staging COMMIT acknowledgement can be lost although the complete result is durable.
        // Reconcile that local write before recording an immutable unknown Attempt.
        const known=(await this.pool.query<{state:string;staging_payload:{outputs:PortValues}}>("SELECT state,staging_payload FROM workflow_output_operations WHERE project_id=$1 AND execution_id=$2 AND node_run_id=$3 AND original_attempt_token=$4 AND state IN ('frozen','staged') AND staging_payload IS NOT NULL",[job.project_id,job.execution_id,run.id,job.fencing_token])).rows[0]
        if(known?.state==='frozen')throw e
        if(known){outputs=known.staging_payload.outputs;validatePortValues(executor.outputSchema,outputs,'output_validation')}
        else if(e instanceof ModelProviderError&&!controller.signal.aborted){
          if(e.modelId)modelResult={model:e.modelId,requestId:e.requestId,usage:e.usage??{inputTokens:null,outputTokens:null,totalTokens:null}}
          error=new NodeExecutionError(e.kind==='disabled'?'model_calls_disabled':e.kind==='not_configured'?'executor_unavailable':
            e.kind==='overloaded'?'model_concurrency_limit':e.kind==='rejected'||(hasMedia&&e.kind==='rate_limited')?'provider_rejected':
            hasMedia&&e.kind==='invalid_response'?'output_validation':'outcome_unknown')
        }
        else error=e instanceof NodeExecutionError?e:new NodeExecutionError('outcome_unknown')
      }
      await this.state.commit(job,this.workerId,run.id,outputs,error?.classification??null,false,modelResult)
      if(error&&(!independent||['outcome_unknown','cancelled'].includes(error.classification)))throw error
      if(await this.state.control(job,this.workerId))throw new NodeExecutionError('cancelled')
      }finally{release()}
    }
    try {
      while(true){
        if(controller.signal.aborted||await this.state.control(job,this.workerId))throw new NodeExecutionError('cancelled')
        if(failure)throw failure
        const {execution,attempts}=await this.state.read(job)
        if(attempts.some(a=>a.state==='outcome_unknown'))throw new NodeExecutionError('outcome_unknown')
        const hasFailure=execution.nodeRuns.some(n=>n.status==='failed')
        if(hasFailure&&!independent)throw new NodeExecutionError('definitive')
        if(execution.nodeRuns.every(n=>n.status==='succeeded'))break
        if(batch&&!active.size){
          const command=(await this.pool.query('SELECT command_state FROM production_batches WHERE project_id=$1 AND id=$2',[job.project_id,batch.id])).rows[0]
          if(command?.command_state==='paused'){
            await this.queue.release(job,this.workerId,'queued','production_batch_paused')
            return
          }
        }
        const ready=deps.value.order.filter(id=>selected.has(id)&&!active.has(id)&&execution.nodeRuns.some(n=>n.nodeId===id&&n.status==='pending')&&deps.value.upstream[id].filter(id=>selected.has(id)).every(id=>execution.nodeRuns.some(n=>n.nodeId===id&&n.status==='succeeded')))
        for(const id of ready.slice(0,concurrency-active.size)) {
          if(failure||controller.signal.aborted)break
          const task=start(id).catch(async error=>{
            failure??=error
            controller.abort()
            if(error instanceof NodeExecutionError&&!['cancelled','outcome_unknown'].includes(error.classification)){
              try{await this.state.notePreDispatchFailure(job,this.workerId,id,error.classification)}
              catch(cause){if(cause instanceof WorkflowLeaseLost)failure=cause}
            }
          }).finally(()=>active.delete(id))
          active.set(id,task)
        }
        if(!active.size)throw new NodeExecutionError(hasFailure?'definitive':'graph_contract')
        await Promise.race(active.values())
      }
    } catch(error){controller.abort();await Promise.allSettled(active.values());throw failure??error}
    try{await this.state.finalize(job,this.workerId,'succeeded')}
    catch(error){
      if(canvasOutput)throw new CanvasOutputFinalizationError(error)
      throw error
    }
    if(!canvasOutput)await this.projectSinks(job,graph)
  }
  private async projectSinks(job:WorkflowJob,graph:Parameters<typeof getCanvasOutputNodes>[0]){
    for(const sink of getCanvasOutputNodes(graph)){
      try{
        await withTransaction(this.pool,({client})=>projectCanvasOutput(this.pool,client,job.project_id,job.execution_id,job.actor_id,undefined,sink.id))
      }catch{
        // Run history retains the committed slot. The projection endpoint can safely retry.
        console.warn(JSON.stringify({event:'workflow.canvas-projection.pending',executionId:job.execution_id,sinkNodeId:sink.id}))
      }
    }
  }
}
