import { remapCanvasParent, validCanvasHierarchy } from '../../infrastructure/repository/canvas-hierarchy.ts'
import { contractError, fail, type AsyncResult } from '../../infrastructure/result/result.ts'
import type { CanvasDocument, CanvasObject } from '../../infrastructure/repository/domain.ts'
import type { CommandReceipt, ProjectCommandOperation } from '../../infrastructure/repository/contract.ts'
import { materialUri, type MaterialRef } from '../../infrastructure/material/material-storage.ts'
import type { ServiceDependencies, ServiceRuntime } from '../shared.ts'
import { inspectImageMetadata } from '../../infrastructure/material/image-metadata.ts'
import { allocateId, buildRoot, commitStep, completeRoot, findExistingRoot, hashPayload, injectFault, nowIso, operationPayload, prepareRoot, projectScope, runProject, serviceError, stableJson, unwrap } from '../shared.ts'
import { workflowBindingConflict, previewWorkflowBindingUpgrade, findWorkflowNode, readWorkflowBinding, withWorkflowBinding, type WorkflowBinding, type WorkflowBindingProjection } from '../../infrastructure/repository/workflow-binding.ts'

export type CanvasChange = { upsert: CanvasObject[]; removeObjectIds: string[] }
type CanvasData = { document: CanvasDocument; objects: CanvasObject[] }
type ApplyInput = { kind: 'canvas.apply'; projectId: string; documentId: string; document: CanvasDocument; objects: CanvasObject[]; deleteIds: string[]; result: CanvasData }
type CanvasMaterialImportInput={kind:'canvas.materialImport';schemaVersion:1;projectId:string;documentId:string;expectedRevision:number;mode:'create'|'replace';objectId:string;object:CanvasObject;materialRef:MaterialRef;fileName:string|null;mediaType:string|null;sizeBytes:number;sha256:string;mock:boolean;subOperationIds:{materialStage:string;canvasCommit:string};result:CanvasMaterialImportResult}
type CanvasMaterialImportResult={document:CanvasDocument;objects:CanvasObject[];object:CanvasObject;material:MaterialRef;operationId:string}
type CanvasMaterialObjectDraft=Omit<CanvasObject,'id'|'projectId'|'documentId'|'revision'>
type AgentLinkInput={kind:'canvas.agentOutput';projectId:string;documentId:string;objectId:string;taskId:string;runId:string;assetOperationName:'create'|'append_version';assetIdempotencyKey:string;outputId:string;createResult:boolean}

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const imageMimeByFormat:Record<string,string>={png:'image/png',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml'}
async function blobDigest(bytes:Blob):Promise<string>{const digest=await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer());return Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('')}
function cleanImageContent(value:CanvasMaterialObjectDraft['content']):Record<string,import('../../infrastructure/repository/contract.ts').Json>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw serviceError('VALIDATION_ERROR','图片对象内容必须是 JSON 对象。')
  const content={...value} as Record<string,import('../../infrastructure/repository/contract.ts').Json>
  delete content.image;delete content.material
  return content
}

function terminal<T>(operation: ProjectCommandOperation): T | null {
  if (operation.state === 'completed') return operation.resultSnapshot as unknown as T
  if (operation.state === 'aborted') throw serviceError('INVALID_TRANSITION', '画布操作已终止。', false, { recoveryId: operation.id })
  return null
}

async function applyPersisted(runtime: ServiceRuntime, operation: ProjectCommandOperation): Promise<CanvasData> {
  const done = terminal<CanvasData>(operation)
  if (done) return done
  const input = operationPayload<ApplyInput>(operation)
  const receiptSnapshot = input.result
  const write = await commitStep(runtime, operation, 'apply', { result: receiptSnapshot, deleteIds: input.deleteIds }, { repository: 'canvas', aggregateId: input.documentId }, (receipt: CommandReceipt) => runtime.repos.canvas!.commit({ projectId: input.projectId, aggregateId: input.documentId, expectedRevision: input.document.revision === 1 ? null : input.document.revision - 1, receipt: receipt as Extract<CommandReceipt, { commandScope: { kind: 'project' } }>, records: [input.document, ...input.objects], deleteIds: input.deleteIds }), true)
  void write
  await injectFault(runtime,'canvas.after-document-commit', operation.id)
  return completeRoot(runtime, operation, receiptSnapshot)
}

async function applyChange(runtime: ServiceRuntime, c: { projectId: string; documentId: string; expectedRevision: number; change: CanvasChange; actorId: string; idempotencyKey: string }, identity?:{operationName:'attachAsset'|'bindingRevisionUpgrade';semanticInput:unknown}): Promise<CanvasData> {
  const semanticInput = identity?.semanticInput??{ documentId: c.documentId, expectedRevision: c.expectedRevision, change: c.change }
  const rootArgs = { scope: projectScope(c.projectId), targetProjectId: c.projectId, service: 'CanvasService', operationName: identity?.operationName??'apply', actorId: c.actorId, idempotencyKey: c.idempotencyKey, semanticInput }
  const old = await findExistingRoot(runtime, rootArgs)
  if (old) return applyPersisted(runtime, old.operation)
  const current = unwrap(await runtime.repos.canvas!.get({ projectId: c.projectId, id: c.documentId }))
  if (current.document.revision !== c.expectedRevision) throw serviceError('REVISION_CONFLICT', '画布文档已变化。')
  const aliases:Record<string,string>={}
  const drafts=new Set(c.change.upsert.filter(object=>object.id.startsWith('draft:')).map(object=>object.id))
  if(drafts.size){
    const payloadHash=await hashPayload(semanticInput)
    for(const draft of drafts)aliases[draft]=await allocateId(runtime,projectScope(c.projectId),'canvas_object',c.actorId,`CanvasService:apply:${c.idempotencyKey}:${draft}`,payloadHash)
  }
  const changes=c.change.upsert.map(object=>remapCanvasParent({...object,id:aliases[object.id]??object.id},aliases))
  const removed = new Set(c.change.removeObjectIds)
  if (removed.size !== c.change.removeObjectIds.length || changes.some(object => removed.has(object.id)) || new Set(changes.map(object => object.id)).size !== changes.length) throw serviceError('VALIDATION_ERROR', '画布对象不能重复保存或同时删除。')
  if(removed.size){
    const tasks=[] as import('../../infrastructure/repository/domain.ts').Task[];let cursor:string|undefined
    do{const page=unwrap(await runtime.repos.task.list({projectId:c.projectId,cursor}));tasks.push(...page.items);cursor=page.nextCursor??undefined}while(cursor)
    for(const id of removed){
      for(const task of tasks.filter(item=>item.source.canvasDocumentId===c.documentId&&item.source.canvasObjectId===id)){
        const history=unwrap(await runtime.repos.task.get({projectId:c.projectId,taskId:task.id}))
        if(history.runs.some(run=>!['succeeded','failed','cancelled'].includes(run.status))||(!history.runs.length&&history.plan.status!=='cancelled'))throw serviceError('DEPENDENCY_INVALID','该对象有尚未结束的任务，请先完成或取消任务。')
      }
    }
  }
  const objectMap = new Map(current.objects.map(object => [object.id, object]))
  for (const id of removed) if (!objectMap.has(id)) throw serviceError('NOT_FOUND', '待删除画布对象不存在。')
  removed.forEach(id => objectMap.delete(id))
  for (const object of changes) {
    const previous = objectMap.get(object.id) ?? current.objects.find(candidate => candidate.id === object.id)
    if (!previous) {
      const allocated = unwrap(await runtime.ids.isAllocated({ scope: projectScope(c.projectId), namespace: 'canvas_object', id: object.id }))
      if (!allocated) throw serviceError('ID_ALLOCATION_FAILED', '新画布对象必须由 CanvasService 分配稳定 ID。')
    }
    objectMap.set(object.id, { ...object, projectId: c.projectId, documentId: current.document.id, revision: previous ? previous.revision + (equal(previous, object) ? 0 : 1) : 1 })
  }
  if(removed.size)for(const [id,object] of objectMap){
    if(!object.references.some(reference=>reference.objectId&&removed.has(reference.objectId)))continue
    const references=object.references.flatMap(reference=>{if(!reference.objectId||!removed.has(reference.objectId))return[reference];const {objectId:discarded,...remaining}=reference;void discarded;return remaining.assetId||remaining.versionId?[remaining]:[]})
    const before=current.objects.find(item=>item.id===id);objectMap.set(id,{...object,references,revision:before?before.revision+1:object.revision})
  }
  const objects = changes.length===objectMap.size&&changes.every(object=>objectMap.has(object.id))
    ? changes.map(object=>objectMap.get(object.id)!)
    : [...objectMap.values()]
  if(!validCanvasHierarchy(objects))throw serviceError('VALIDATION_ERROR','画布层级包含无效父级或循环。')
  const document: CanvasDocument = { ...current.document, revision: current.document.revision + 1, objectIds: objects.map(object => object.id), updatedAt: nowIso(runtime.deps) }
  const result = { document, objects }
  const storedInput: ApplyInput = { kind: 'canvas.apply', projectId: c.projectId, documentId: c.documentId, document, objects, deleteIds: [...removed], result }
  const prepared = await prepareRoot(runtime, { ...rootArgs, storedInput, targets: [{ repository: 'canvas', aggregateId: c.documentId }] })
  return applyPersisted(runtime, prepared.operation)
}

async function applyMaterialImport(runtime:ServiceRuntime,operation:ProjectCommandOperation):Promise<CanvasMaterialImportResult>{
  const done=terminal<CanvasMaterialImportResult>(operation);if(done)return done
  if(operation.service!=='CanvasService'||operation.operationName!=='importMaterial'||operation.commandScope.kind!=='project'||operation.projectId!==operation.targetProjectId)throw serviceError('PROJECT_MISMATCH','恢复目标不是当前项目的 Canvas 素材导入操作。',false,{recoveryId:operation.id})
  const input=operationPayload<CanvasMaterialImportInput>(operation)
  if(input.kind!=='canvas.materialImport'||input.schemaVersion!==1||input.projectId!==operation.targetProjectId||input.result.operationId!==operation.id||input.result.material.id!==input.materialRef.id||input.documentId!==input.result.document.id||input.expectedRevision+1!==input.result.document.revision||!input.subOperationIds?.materialStage||!input.subOperationIds?.canvasCommit)throw serviceError('CORRUPT_DATA','Canvas 素材导入日志输入损坏，保留原操作。',false,{recoveryId:operation.id})
  if(!operation.targets.some(target=>target.repository==='material'&&target.aggregateId===input.materialRef.id)||!operation.targets.some(target=>target.repository==='canvas'&&target.aggregateId===input.documentId))throw serviceError('PROJECT_MISMATCH','Canvas 素材导入目标与日志不匹配。',false,{recoveryId:operation.id})
  const staged=unwrap(await runtime.materials.getCanvasImportStage({projectId:input.projectId,operationId:operation.id,subOperationId:input.subOperationIds.materialStage,materialId:input.materialRef.id}))
  const stageHash=await hashPayload(['canvasImportStage',input.projectId,operation.actorId,operation.id,input.subOperationIds.materialStage,input.materialRef.id,input.materialRef.uri,input.fileName,input.mediaType,input.mock,input.sizeBytes,input.sha256])
  if(staged.receipt.payloadHash!==stageHash||staged.receipt.idempotencyKey!==`${operation.id}:materialStage`||staged.saved.ref.id!==input.materialRef.id||staged.saved.metadata.originalFileName!==input.fileName||staged.saved.metadata.mediaType!==input.mediaType||staged.saved.metadata.sizeBytes!==input.sizeBytes||staged.saved.metadata.sha256!==input.sha256||staged.saved.metadata.mock!==input.mock)throw serviceError('CORRUPT_DATA','素材暂存收据与导入日志不一致。',false,{recoveryId:operation.id})
  const actualBytes=unwrap(await runtime.materials.get({projectId:input.projectId,ref:input.materialRef}))
  if(await blobDigest(actualBytes)!==input.sha256)throw serviceError('CORRUPT_DATA','素材摘要校验失败；原素材和恢复日志已保留。',false,{recoveryId:operation.id})
  const receipt=unwrap(await runtime.repos.canvas!.getCommandReceipt({projectId:input.projectId,aggregateId:input.documentId,operationId:operation.id}))
  if(!receipt){
    const current=unwrap(await runtime.repos.canvas!.get({projectId:input.projectId,id:input.documentId}))
    if(current.document.revision!==input.expectedRevision)throw serviceError('REVISION_CONFLICT','画布文档已变化；素材和恢复日志已保留，未覆盖当前内容。',false,{recoveryId:operation.id})
  }
  await injectFault(runtime,'canvas.material.before-canvas-commit',operation.id)
  await commitStep(runtime,operation,'canvasCommit',input.result,{repository:'canvas',aggregateId:input.documentId},(commandReceipt:CommandReceipt)=>runtime.repos.canvas!.commit({projectId:input.projectId,aggregateId:input.documentId,expectedRevision:input.expectedRevision,receipt:commandReceipt as Extract<CommandReceipt,{commandScope:{kind:'project'}}>,records:[input.result.document,input.result.object]}),true)
  await injectFault(runtime,'canvas.material.after-canvas-commit',operation.id)
  return completeRoot(runtime,operation,input.result)
}

async function applyAgentOutput(runtime:ServiceRuntime,operation:ProjectCommandOperation):Promise<CanvasData>{
  const done=terminal<CanvasData>(operation);if(done)return done
  const input=operationPayload<AgentLinkInput>(operation)
  if(operation.service!=='CanvasService'||operation.operationName!=='linkAgentOutput'||operation.projectId!==input.projectId||operation.targetProjectId!==input.projectId||input.kind!=='canvas.agentOutput'||!['create','append_version'].includes(input.assetOperationName)||![input.documentId,input.objectId,input.taskId,input.runId,input.assetIdempotencyKey,input.outputId].every(text)||typeof input.createResult!=='boolean'||!operation.targets.some(target=>target.repository==='canvas'&&target.aggregateId===input.documentId))throw serviceError('CORRUPT_DATA','Agent 结果恢复日志无效。',false,{recoveryId:operation.id})
  const receipt=unwrap(await runtime.repos.canvas!.getCommandReceipt({projectId:input.projectId,aggregateId:input.documentId,operationId:operation.id}))
  if(receipt){
    const snapshot=receipt.resultSnapshot as unknown as {data:CanvasData}
    if(receipt.payloadHash!==operation.payloadHash||!snapshot.data?.document||!Array.isArray(snapshot.data.objects))throw serviceError('CORRUPT_DATA','Agent 结果收据无效。',false,{recoveryId:operation.id})
    return completeRoot(runtime,operation,snapshot.data)
  }
  const assetReceipt=unwrap(await runtime.repos.asset!.findReceipt({projectId:input.projectId,operationName:input.assetOperationName,idempotencyKey:input.assetIdempotencyKey}))
  if(!assetReceipt?.outputVersionId)throw serviceError('RECOVERY_REQUIRED','资产版本尚未提交，保留操作等待恢复。',false,{recoveryId:operation.id})
  const assetId=assetReceipt.assetId,versionId=assetReceipt.outputVersionId
  const run=unwrap(await runtime.repos.task.getRun({projectId:input.projectId,runId:input.runId}))
  if(run.taskId!==input.taskId)throw serviceError('PROJECT_MISMATCH','恢复操作与任务运行不匹配。',false,{recoveryId:operation.id})
  if(run.status!=='succeeded')throw serviceError('RECOVERY_REQUIRED',`资产版本已保存，但 TaskRun 状态为 ${run.status}；保留资产和日志，检查任务后重试，不会自动改为成功。`,false,{recoveryId:operation.id})
  if(!run.steps.some(step=>step.outputRefs.some(ref=>ref.kind==='asset_version'&&ref.id===versionId)))throw serviceError('RECOVERY_REQUIRED','成功的任务运行未记录该资产版本，请人工检查。',false,{recoveryId:operation.id})
  const task=unwrap(await runtime.repos.task.get({projectId:input.projectId,taskId:input.taskId}))
  if(task.task.source.canvasDocumentId!==input.documentId||task.task.source.canvasObjectId!==input.objectId)throw serviceError('PROJECT_MISMATCH','任务与画布来源不匹配。',false,{recoveryId:operation.id})
  const asset=unwrap(await runtime.repos.asset!.get({projectId:input.projectId,assetId})),version=asset.versions.find(item=>item.id===versionId)
  if(!version)throw serviceError('PROJECT_MISMATCH','结果版本不属于该项目资产。',false,{recoveryId:operation.id})
  const current=unwrap(await runtime.repos.canvas!.get({projectId:input.projectId,id:input.documentId})),source=current.objects.find(item=>item.id===input.objectId)
  if(current.objects.some(item=>item.id===input.outputId))throw serviceError('RECOVERY_REQUIRED','结果对象 ID 已存在但缺少操作收据。',false,{recoveryId:operation.id})
  const references=source?(source.references.some(ref=>ref.assetId===assetId&&ref.versionId===versionId)?source.references:[...source.references,{assetId,versionId}]):[]
  const updated:CanvasObject|undefined=source?(references===source.references?source:{...source,references,revision:source.revision+1}):undefined
  const content:Record<string,import('../../infrastructure/repository/contract.ts').Json>={name:'Agent Mock 结果',caption:'Agent Mock 结果',opacity:100,result:true}
  if(version.material.mediaType?.startsWith('image/'))content.material=version.material as unknown as import('../../infrastructure/repository/contract.ts').Json
  else if(version.material.mediaType?.startsWith('text/'))content.text=(await unwrap(await runtime.materials.get({projectId:input.projectId,ref:version.material})).text()).slice(0,2000)
  const placement=source??task.task.creationContextSnapshot.canvasSource?.object
  const output:CanvasObject|undefined=input.createResult&&placement?{id:input.outputId,projectId:input.projectId,documentId:input.documentId,kind:'result',position:{x:placement.position.x+placement.size.width+36,y:placement.position.y},size:{width:240,height:150},content,references:[{assetId,versionId}],source:{kind:'task',taskId:input.taskId,taskRunId:input.runId},revision:1}:undefined
  const document={...current.document,revision:current.document.revision+1,objectIds:output?[...current.document.objectIds,output.id]:current.document.objectIds,updatedAt:nowIso(runtime.deps)}
  const result={document,objects:[...current.objects.map(item=>item.id===updated?.id?updated:item),...(output?[output]:[])]}
  await injectFault(runtime,'canvas.agent-output.before-commit',operation.id)
  await commitStep(runtime,operation,'agentOutput',result,{repository:'canvas',aggregateId:input.documentId},receipt=>runtime.repos.canvas!.commit({projectId:input.projectId,aggregateId:input.documentId,expectedRevision:current.document.revision,receipt:receipt as Extract<CommandReceipt,{commandScope:{kind:'project'}}>,records:[document,...(updated?[updated]:[]),...(output?[output]:[])]}),true)
  await injectFault(runtime,'canvas.agent-output.after-commit',operation.id)
  return completeRoot(runtime,operation,result)
}

export function createCanvasService(deps: ServiceDependencies): {
  create(c: { projectId: string; actorId: string; idempotencyKey: string }): AsyncResult<CanvasDocument>
  createDocument(c: { projectId: string; actorId: string; idempotencyKey: string }): AsyncResult<CanvasDocument>
  get(q: { projectId: string; documentId: string }): AsyncResult<CanvasData>
  list(q: { projectId: string; cursor?: string }): AsyncResult<import('../../infrastructure/repository/contract.ts').Page<CanvasDocument>>
  apply(c: { projectId: string; documentId: string; expectedRevision: number; change: CanvasChange; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData>
  saveDocument(c: { projectId: string; documentId: string; expectedRevision: number; change: CanvasChange; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData>
  saveObject(c: { projectId: string; documentId: string; expectedRevision: number; object: Omit<CanvasObject, 'id' | 'projectId' | 'documentId' | 'revision'>; actorId: string; idempotencyKey: string }): AsyncResult<CanvasObject>
  importMaterial(c:{projectId:string;documentId:string;expectedRevision:number;mode:'create'|'replace';objectId:string|null;object:CanvasMaterialObjectDraft;bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean;actorId:string;idempotencyKey:string}):AsyncResult<CanvasMaterialImportResult>
  recoverMaterialImport(q:{projectId:string;operationId:string}):AsyncResult<CanvasMaterialImportResult>
  deleteObject(c: { projectId: string; documentId: string; objectId: string; expectedRevision: number; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData>
  attachAsset(c: { projectId: string; documentId: string; objectId: string; assetId: string; versionId: string; expectedRevision: number; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData>
  bindWorkflowNode(c: { projectId: string; documentId: string; objectId: string; binding: WorkflowBinding; expectedRevision: number; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData>
  unbindWorkflowNode(c: { projectId: string; documentId: string; objectId: string; expectedRevision: number; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData>
  listWorkflowBindings(q: { projectId: string; documentId: string }): AsyncResult<WorkflowBindingProjection[]>
  previewBindingRevisionUpgrade(q:{projectId:string;documentId:string;definitionId:string;sourceRevision:number;targetRevision:number;expectedCanvasRevision:number}):AsyncResult<unknown>
  commitBindingRevisionUpgrade(c:{projectId:string;documentId:string;definitionId:string;sourceRevision:number;targetRevision:number;expectedCanvasRevision:number;actorId:string;idempotencyKey:string}):AsyncResult<CanvasData>
  prepareAgentOutput(c:{projectId:string;documentId:string;objectId:string;taskId:string;runId:string;assetOperationName:'create'|'append_version';assetIdempotencyKey:string;createResult:boolean;actorId:string;idempotencyKey:string}):AsyncResult<{operationId:string}>
  recoverAgentOutput(q:{projectId:string;operationId:string}):AsyncResult<CanvasData>
  retainAgentAsset(c:{projectId:string;operationId:string;actorId:string;idempotencyKey:string}):AsyncResult<CanvasData>
  resolveMaterialReferences(q: { projectId: string; documentId: string }): AsyncResult<Record<string, Blob>>
  recoverOperation(q: { projectId: string; operationId: string }): AsyncResult<CanvasData>
} {
  return {
    create(c: { projectId: string; actorId: string; idempotencyKey: string }): AsyncResult<CanvasDocument> {
      if (!text(c.projectId) || !text(c.actorId) || !text(c.idempotencyKey)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '画布命令参数无效。', false)))
      return runProject(deps, c.projectId, async runtime => {
        const semanticInput = { projectId: c.projectId }
        const service = 'CanvasService', operationName = 'create'
        const existing = await findExistingRoot(runtime, { scope: projectScope(c.projectId), service, operationName, actorId: c.actorId, idempotencyKey: c.idempotencyKey, semanticInput })
        if (existing) {
          const completed = terminal<CanvasDocument>(existing.operation)
          if (completed) return completed
          const input = operationPayload<{ document: CanvasDocument; allocatedIds: Record<string, string> }>(existing.operation)
          const document = input.document
          const data = { document, objects: [] }
          await commitStep(runtime, existing.operation, 'create', data, { repository: 'canvas', aggregateId: document.id }, receipt => runtime.repos.canvas!.commit({ projectId: c.projectId, aggregateId: document.id, expectedRevision: null, receipt: receipt as Extract<CommandReceipt, { commandScope: { kind: 'project' } }>, records: [document] }), true)
          return completeRoot(runtime, existing.operation, document)
        }
        const payloadHash = await hashPayload({ scope: projectScope(c.projectId), service, operationName, actorId: c.actorId, input: semanticInput })
        const documentId = await allocateId(runtime, projectScope(c.projectId), 'canvas_document', c.actorId, `${service}:${operationName}:${c.idempotencyKey}:document`, payloadHash)
        const createdAt = nowIso(deps)
        const document: CanvasDocument = { id: documentId, projectId: c.projectId, revision: 1, objectIds: [], createdAt, updatedAt: createdAt }
        const prepared = await prepareRoot(runtime, { scope: projectScope(c.projectId), targetProjectId: c.projectId, service, operationName, actorId: c.actorId, idempotencyKey: c.idempotencyKey, semanticInput, storedInput: { kind: 'canvas.create', projectId: c.projectId, document, createdAt }, targets: [{ repository: 'canvas', aggregateId: documentId }] })
        const completed = terminal<CanvasDocument>(prepared.operation)
        if (completed) return completed
        await commitStep(runtime, prepared.operation, 'create', { document }, { repository: 'canvas', aggregateId: documentId }, receipt => runtime.repos.canvas!.commit({ projectId: c.projectId, aggregateId: documentId, expectedRevision: null, receipt: receipt as Extract<CommandReceipt, { commandScope: { kind: 'project' } }>, records: [document] }), true)
        return completeRoot(runtime, prepared.operation, document)
      })
    },
    createDocument(c: { projectId: string; actorId: string; idempotencyKey: string }) { return this.create(c) },
    get(q: { projectId: string; documentId: string }): AsyncResult<CanvasData> {
      if (!text(q.projectId) || !text(q.documentId)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '画布查询参数无效。', false)))
      return runProject(deps, q.projectId, async runtime => unwrap(await runtime.repos.canvas!.get({ projectId: q.projectId, id: q.documentId })))
    },
    list(q: { projectId: string; cursor?: string }) {
      return runProject(deps, q.projectId, async runtime => unwrap(await runtime.repos.canvas!.listDocuments(q)))
    },
    apply(c: { projectId: string; documentId: string; expectedRevision: number; change: CanvasChange; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData> {
      if (!text(c.projectId) || !text(c.documentId) || !text(c.actorId) || !text(c.idempotencyKey) || !Number.isInteger(c.expectedRevision) || !c.change || !Array.isArray(c.change.upsert) || !Array.isArray(c.change.removeObjectIds)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '画布变更无效。', false)))
      return runProject(deps, c.projectId, runtime => applyChange(runtime, c))
    },
    saveDocument(c: { projectId: string; documentId: string; expectedRevision: number; change: CanvasChange; actorId: string; idempotencyKey: string }) { return this.apply(c) },
    bindWorkflowNode(c) {
      if (!text(c.projectId) || !text(c.documentId) || !text(c.objectId) || !text(c.actorId) || !text(c.idempotencyKey) || !Number.isInteger(c.expectedRevision) || c.binding?.bindingVersion !== 1 || !text(c.binding.workflowDefinitionId) || !text(c.binding.nodeId) || !Number.isSafeInteger(c.binding.definitionRevision)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', 'Workflow 绑定参数无效。', false)))
      return runProject(deps, c.projectId, async runtime => {
        const current = unwrap(await runtime.repos.canvas!.get({ projectId: c.projectId, id: c.documentId })), object = current.objects.find(item => item.id === c.objectId)
        if (!object) throw serviceError('NOT_FOUND', '画布对象不存在。')
        if (current.document.revision !== c.expectedRevision) throw serviceError('REVISION_CONFLICT', '画布文档已变化，请刷新后重试。')
        const definition = unwrap(await runtime.repos.workflow.getDefinition({ projectId: c.projectId, id: c.binding.workflowDefinitionId, revision: c.binding.definitionRevision }))
        if (!findWorkflowNode(definition, c.binding.nodeId)) throw serviceError('VALIDATION_ERROR', 'Workflow 节点不存在于固定 Definition revision。')
        const conflict = workflowBindingConflict(current.objects, object.id, c.binding)
        if (conflict) throw serviceError('IDEMPOTENCY_CONFLICT', conflict)
        return applyChange(runtime, { projectId: c.projectId, documentId: c.documentId, expectedRevision: c.expectedRevision, actorId: c.actorId, idempotencyKey: c.idempotencyKey, change: { upsert: [withWorkflowBinding(object, c.binding)], removeObjectIds: [] } })
      })
    },
    unbindWorkflowNode(c) {
      if (!text(c.projectId) || !text(c.documentId) || !text(c.objectId) || !text(c.actorId) || !text(c.idempotencyKey) || !Number.isInteger(c.expectedRevision)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', 'Workflow 解绑参数无效。', false)))
      return runProject(deps, c.projectId, async runtime => {
        const current = unwrap(await runtime.repos.canvas!.get({ projectId: c.projectId, id: c.documentId })), object = current.objects.find(item => item.id === c.objectId)
        if (!object) throw serviceError('NOT_FOUND', '画布对象不存在。')
        if (current.document.revision !== c.expectedRevision) throw serviceError('REVISION_CONFLICT', '画布文档已变化，请刷新后重试。')
        return applyChange(runtime, { projectId: c.projectId, documentId: c.documentId, expectedRevision: c.expectedRevision, actorId: c.actorId, idempotencyKey: c.idempotencyKey, change: { upsert: [withWorkflowBinding(object, null)], removeObjectIds: [] } })
      })
    },
    previewBindingRevisionUpgrade(q:{projectId:string;documentId:string;definitionId:string;sourceRevision:number;targetRevision:number;expectedCanvasRevision:number}) {
      return runProject(deps,q.projectId,async runtime=>{
        const current=unwrap(await runtime.repos.canvas!.get({projectId:q.projectId,id:q.documentId}));
        if(current.document.revision!==q.expectedCanvasRevision)throw serviceError('REVISION_CONFLICT','Canvas 已变化，请重新预览。')
        const source=unwrap(await runtime.repos.workflow.getDefinition({projectId:q.projectId,id:q.definitionId,revision:q.sourceRevision}));
        const target=unwrap(await runtime.repos.workflow.getDefinition({projectId:q.projectId,id:q.definitionId,revision:q.targetRevision}));
        if(source.projectId!==q.projectId||target.projectId!==q.projectId)throw serviceError('PROJECT_MISMATCH','Workflow Definition 项目不匹配。')
        const result=previewWorkflowBindingUpgrade(current.objects,q.definitionId,q.sourceRevision,q.targetRevision,target.nodes.map(node=>({id:node.id,type:node.type})));
        return {...result,canvasRevision:current.document.revision,sourceDefinitionId:source.id,targetDefinitionId:target.id}
      })
    },
    commitBindingRevisionUpgrade(c:{projectId:string;documentId:string;definitionId:string;sourceRevision:number;targetRevision:number;expectedCanvasRevision:number;actorId:string;idempotencyKey:string}) {
      return runProject(deps,c.projectId,async runtime=>{
        const semanticInput={documentId:c.documentId,definitionId:c.definitionId,sourceRevision:c.sourceRevision,targetRevision:c.targetRevision,expectedCanvasRevision:c.expectedCanvasRevision}
        const prior=await findExistingRoot(runtime,{scope:projectScope(c.projectId),service:'CanvasService',operationName:'bindingRevisionUpgrade',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput})
        if(prior)return applyPersisted(runtime,prior.operation)
        const current=unwrap(await runtime.repos.canvas!.get({projectId:c.projectId,id:c.documentId}));
        if(current.document.revision!==c.expectedCanvasRevision)throw serviceError('REVISION_CONFLICT','Canvas 已变化，请重新预览。')
        const source=unwrap(await runtime.repos.workflow.getDefinition({projectId:c.projectId,id:c.definitionId,revision:c.sourceRevision}));
        const target=unwrap(await runtime.repos.workflow.getDefinition({projectId:c.projectId,id:c.definitionId,revision:c.targetRevision}));
        const preview=previewWorkflowBindingUpgrade(current.objects,c.definitionId,c.sourceRevision,c.targetRevision,target.nodes.map(node=>({id:node.id,type:node.type})));
        if(!preview.allowed||source.id!==target.id||source.projectId!==c.projectId||target.projectId!==c.projectId)throw serviceError('VALIDATION_ERROR','Binding 整组升级校验失败。')
        const ids=new Set(preview.upgradable),upsert=current.objects.filter(object=>ids.has(object.id)).map(object=>withWorkflowBinding(object,{...readWorkflowBinding(object)!,definitionRevision:c.targetRevision}));
        return applyChange(runtime,{projectId:c.projectId,documentId:c.documentId,expectedRevision:c.expectedCanvasRevision,actorId:c.actorId,idempotencyKey:c.idempotencyKey,change:{upsert,removeObjectIds:[]}}, {operationName:'bindingRevisionUpgrade',semanticInput})
      })
    },
    listWorkflowBindings(q) {
      if (!text(q.projectId) || !text(q.documentId)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', 'Workflow 绑定查询参数无效。', false)))
      return runProject(deps, q.projectId, async runtime => {
        const current = unwrap(await runtime.repos.canvas!.get({ projectId: q.projectId, id: q.documentId })), result: WorkflowBindingProjection[] = []
        for (const object of current.objects) {
          const binding = readWorkflowBinding(object); if (!binding) continue
          const definition = await runtime.repos.workflow.getDefinition({ projectId: q.projectId, id: binding.workflowDefinitionId, revision: binding.definitionRevision })
          if (!definition.ok) { result.push({ objectId: object.id, ...binding, status: 'unavailable' }); continue }
          const node = findWorkflowNode(definition.value, binding.nodeId)
          const head = await runtime.repos.workflow.getDefinitionRevision({ projectId: q.projectId, aggregateId: binding.workflowDefinitionId })
          result.push({ objectId: object.id, ...binding, status: node ? 'valid' : 'node_removed', ...(head.ok && head.value !== null ? { updateAvailable: head.value > binding.definitionRevision, latestDefinitionRevision: head.value } : {}), definitionName: definition.value.name, ...(node ? { nodeType: node.type } : {}) })
        }
        return result
      })
    },
    importMaterial(c:{projectId:string;documentId:string;expectedRevision:number;mode:'create'|'replace';objectId:string|null;object:CanvasMaterialObjectDraft;bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean;actorId:string;idempotencyKey:string}):AsyncResult<CanvasMaterialImportResult>{
      if(!text(c.projectId)||!text(c.documentId)||!text(c.actorId)||!text(c.idempotencyKey)||!(c.bytes instanceof Blob)||!c.bytes.size||!(c.fileName===null||text(c.fileName))||!(c.mediaType===null||text(c.mediaType))||typeof c.mock!=='boolean'||!Number.isInteger(c.expectedRevision)||!['create','replace'].includes(c.mode)||c.mode==='create'&&c.objectId!==null||c.mode==='replace'&&!text(c.objectId))return Promise.resolve(fail(contractError('VALIDATION_ERROR','图片导入参数无效。',false)))
      return runProject(deps,c.projectId,async runtime=>{
        const bytes=await c.bytes.arrayBuffer(),digest=await blobDigest(c.bytes),actual=inspectImageMetadata(new Uint8Array(bytes),c.bytes.size),format=actual.format
        if(!format||!imageMimeByFormat[format]||c.mediaType&&c.mediaType!==imageMimeByFormat[format])throw serviceError('VALIDATION_ERROR','文件内容不是受支持的 PNG、JPEG、WEBP、GIF 或 SVG 图片。')
        const mediaType=imageMimeByFormat[format]
        const semanticInput={documentId:c.documentId,expectedRevision:c.expectedRevision,mode:c.mode,objectId:c.objectId,object:c.object,bytes:{size:c.bytes.size,type:c.bytes.type},fileName:c.fileName,mediaType,mock:c.mock,sha256:digest}
        const rootArgs={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'CanvasService',operationName:'importMaterial',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput}
        const existing=await findExistingRoot(runtime,rootArgs)
        if(existing)return applyMaterialImport(runtime,existing.operation)
        const current=unwrap(await runtime.repos.canvas!.get({projectId:c.projectId,id:c.documentId}))
        if(current.document.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','画布已变化，请重新选择后再导入。')
        const target=c.mode==='replace'?current.objects.find(object=>object.id===c.objectId):null
        if(c.mode==='replace'&&!target)throw serviceError('NOT_FOUND','要替换的画布对象不存在。')
        if(c.mode==='create'&&c.objectId!==null)throw serviceError('VALIDATION_ERROR','新建图片对象不能指定对象 ID。')
        const prepared=await buildRoot(runtime,{
          ...rootArgs,
          ids:{material:{namespace:'material'},materialStage:{namespace:'operation'},canvasCommit:{namespace:'operation'},...(c.mode==='create'?{object:{namespace:'canvas_object' as const}}:{})},
          storedInput:null,
          storedInputFactory:(allocatedIds,operationId)=>{
            const materialRef:MaterialRef={id:allocatedIds.material,uri:materialUri(c.projectId,allocatedIds.material),mediaType,mock:c.mock}
            const id=c.mode==='replace'?target!.id:allocatedIds.object
            const base=c.mode==='replace'?target!:null
            const nextObject:CanvasObject={...c.object,id,projectId:c.projectId,documentId:c.documentId,revision:base?base.revision+1:1,content:{...cleanImageContent(c.object.content),material:materialRef}}
            const objects=c.mode==='replace'?current.objects.map(object=>object.id===id?nextObject:object):[...current.objects,nextObject]
            const document:CanvasDocument={...current.document,revision:current.document.revision+1,objectIds:objects.map(object=>object.id),updatedAt:nowIso(deps)}
            const result:CanvasMaterialImportResult={document,objects,object:nextObject,material:materialRef,operationId}
            const input:CanvasMaterialImportInput={kind:'canvas.materialImport',schemaVersion:1,projectId:c.projectId,documentId:c.documentId,expectedRevision:c.expectedRevision,mode:c.mode,objectId:id,object:nextObject,materialRef,fileName:c.fileName,mediaType,mock:c.mock,sizeBytes:c.bytes.size,sha256:digest,subOperationIds:{materialStage:allocatedIds.materialStage,canvasCommit:allocatedIds.canvasCommit},result}
            return input
          },
          targets:[{repository:'material',aggregateId:'pending-material'},{repository:'canvas',aggregateId:c.documentId}],
        })
        if(!prepared.created)return applyMaterialImport(runtime,prepared.operation)
        const input=operationPayload<CanvasMaterialImportInput>(prepared.operation)
        const operation={...prepared.operation,targets:[{repository:'material' as const,aggregateId:input.materialRef.id},{repository:'canvas' as const,aggregateId:c.documentId}]}
        const stage=unwrap(await runtime.materials.prepareCanvasImportStage({projectId:c.projectId,actorId:c.actorId,idempotencyKey:operation.id,bytes:c.bytes,fileName:c.fileName,mediaType,mock:c.mock,ref:input.materialRef,rootOperationId:operation.id,subOperationId:input.subOperationIds.materialStage}))
        const journal=unwrap(await runtime.repos.journal.prepareWithMaterialStage({scope:projectScope(c.projectId),operation,stage}))
        await injectFault(runtime,'canvas.material.after-stage',journal.id)
        return applyMaterialImport(runtime,journal)
      })
    },
    recoverMaterialImport(q:{projectId:string;operationId:string}):AsyncResult<CanvasMaterialImportResult>{
      if(!text(q.projectId)||!text(q.operationId))return Promise.resolve(fail(contractError('VALIDATION_ERROR','素材导入恢复参数无效。',false)))
      return runProject(deps,q.projectId,async runtime=>{
        const operation=unwrap(await runtime.repos.journal.get({scope:projectScope(q.projectId),operationId:q.operationId}))
        if(operation.service!=='CanvasService'||operation.operationName!=='importMaterial'||operation.targetProjectId!==q.projectId)throw serviceError('PROJECT_MISMATCH','恢复目标不是当前项目的素材导入操作。',false,{recoveryId:q.operationId})
        return applyMaterialImport(runtime,operation)
      },q.operationId)
    },
    saveObject(c: { projectId: string; documentId: string; expectedRevision: number; object: Omit<CanvasObject, 'id' | 'projectId' | 'documentId' | 'revision'>; actorId: string; idempotencyKey: string }): AsyncResult<CanvasObject> {
      if (!text(c.projectId) || !text(c.documentId)) return Promise.resolve(fail(contractError('VALIDATION_ERROR', '画布对象命令无效。', false)))
      return runProject(deps, c.projectId, async runtime => {
        const snapshot = unwrap(await runtime.repos.canvas!.get({ projectId: c.projectId, id: c.documentId }))
        const payloadHash = await hashPayload({ documentId: c.documentId, object: c.object, expectedRevision: c.expectedRevision })
        const id = await allocateId(runtime, projectScope(c.projectId), 'canvas_object', c.actorId, `CanvasService:saveObject:${c.idempotencyKey}:object`, payloadHash)
        const object: CanvasObject = { ...c.object, id, projectId: c.projectId, documentId: c.documentId, revision: 1 }
        const prior = unwrap(await runtime.repos.journal.findByKey({scope:projectScope(c.projectId),service:'CanvasService',operationName:'apply',idempotencyKey:c.idempotencyKey}))
        if (prior) {
          const input=operationPayload<ApplyInput>(prior),saved=input.result?.objects.find(item=>item.id===id)
          if (prior.actorId!==c.actorId || input.documentId!==c.documentId || input.document.revision!==c.expectedRevision+1 || !saved || stableJson(saved)!==stableJson(object)) throw serviceError('IDEMPOTENCY_CONFLICT','画布对象幂等键已用于不同操作。',false,{recoveryId:prior.id})
          const replayed=await applyPersisted(runtime,prior)
          const result=replayed.objects.find(item=>item.id===id)
          if(!result)throw serviceError('RECOVERY_REQUIRED','画布对象收据缺少原始结果。',false,{recoveryId:prior.id})
          return result
        }
        await applyChange(runtime, { projectId: c.projectId, documentId: c.documentId, expectedRevision: c.expectedRevision, change: { upsert: [...snapshot.objects, object], removeObjectIds: [] }, actorId: c.actorId, idempotencyKey: c.idempotencyKey })
        return object
      })
    },
    deleteObject(c: { projectId: string; documentId: string; objectId: string; expectedRevision: number; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData> {
      return runProject(deps, c.projectId, async runtime => {
        return applyChange(runtime, { projectId: c.projectId, documentId: c.documentId, expectedRevision: c.expectedRevision, change: { upsert: [], removeObjectIds: [c.objectId] }, actorId: c.actorId, idempotencyKey: c.idempotencyKey })
      })
    },
    attachAsset(c: { projectId: string; documentId: string; objectId: string; assetId: string; versionId: string; expectedRevision: number; actorId: string; idempotencyKey: string }): AsyncResult<CanvasData> {
      return runProject(deps, c.projectId, async runtime => {
        const semanticInput={documentId:c.documentId,objectId:c.objectId,assetId:c.assetId,versionId:c.versionId,expectedRevision:c.expectedRevision}
        const prior=await findExistingRoot(runtime,{scope:projectScope(c.projectId),service:'CanvasService',operationName:'attachAsset',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput})
        if(prior)return applyPersisted(runtime,prior.operation)
        const asset = unwrap(await runtime.repos.asset!.get({ projectId: c.projectId, assetId: c.assetId }))
        if (!asset.versions.some(version => version.id === c.versionId)) throw serviceError('PROJECT_MISMATCH', '资产版本不属于当前项目或资产。')
        const document = unwrap(await runtime.repos.canvas!.get({ projectId: c.projectId, id: c.documentId }))
        const object = document.objects.find(value => value.id === c.objectId)
        if (!object) throw serviceError('NOT_FOUND', '画布对象不存在。')
        const upsert = object.references.some(reference=>reference.assetId===c.assetId&&reference.versionId===c.versionId)?object:{ ...object, references: [...object.references, { assetId: c.assetId, versionId: c.versionId }] }
        return applyChange(runtime, { projectId: c.projectId, documentId: c.documentId, expectedRevision: c.expectedRevision, change: { upsert: [upsert], removeObjectIds: [] }, actorId: c.actorId, idempotencyKey: c.idempotencyKey },{operationName:'attachAsset',semanticInput})
      })
    },
    prepareAgentOutput(c){
      return runProject(deps,c.projectId,async runtime=>{
        const semanticInput={documentId:c.documentId,objectId:c.objectId,taskId:c.taskId,runId:c.runId,assetOperationName:c.assetOperationName,assetIdempotencyKey:c.assetIdempotencyKey,createResult:c.createResult}
        const root=await prepareRoot(runtime,{scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'CanvasService',operationName:'linkAgentOutput',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput,storedInput:{},ids:{output:{namespace:'canvas_object'}},storedInputFactory:ids=>({kind:'canvas.agentOutput',projectId:c.projectId,...semanticInput,outputId:ids.output}),targets:[{repository:'canvas',aggregateId:c.documentId},{repository:'task',aggregateId:c.taskId}]})
        return {operationId:root.operation.id}
      })
    },
    recoverAgentOutput(q){return runProject(deps,q.projectId,async runtime=>applyAgentOutput(runtime,unwrap(await runtime.repos.journal.get({scope:projectScope(q.projectId),operationId:q.operationId}))),q.operationId)},
    retainAgentAsset(c){return runProject(deps,c.projectId,async runtime=>{
      if(!text(c.actorId)||!text(c.idempotencyKey))throw serviceError('VALIDATION_ERROR','保留资产需要操作人和幂等键。')
      const op=unwrap(await runtime.repos.journal.get({scope:projectScope(c.projectId),operationId:c.operationId})),input=operationPayload<AgentLinkInput>(op)
      if(op.service!=='CanvasService'||op.operationName!=='linkAgentOutput'||op.targetProjectId!==c.projectId||input.projectId!==c.projectId||input.kind!=='canvas.agentOutput')throw serviceError('PROJECT_MISMATCH','不是当前项目的 Agent 结果操作。',false,{recoveryId:op.id})
      if(op.state==='completed'){const result=op.resultSnapshot as unknown as CanvasData&{resolution?:{actorId:string;idempotencyKey:string}};if(result.resolution?.actorId===c.actorId&&result.resolution.idempotencyKey===c.idempotencyKey)return result;throw serviceError('IDEMPOTENCY_CONFLICT','该操作已经以其他方式结束。',false,{recoveryId:op.id})}
      if(op.state!=='prepared')throw serviceError('RECOVERY_REQUIRED','画布提交已开始，只能继续原恢复流程。',false,{recoveryId:op.id})
      const run=unwrap(await runtime.repos.task.getRun({projectId:c.projectId,runId:input.runId}))
      if(run.taskId!==input.taskId||!['failed','cancelled'].includes(run.status))throw serviceError('INVALID_TRANSITION','仅失败或取消的任务可选择保留资产并结束画布关联。',false,{recoveryId:op.id})
      const asset=unwrap(await runtime.repos.asset!.findReceipt({projectId:c.projectId,operationName:input.assetOperationName,idempotencyKey:input.assetIdempotencyKey}))
      if(!asset?.outputVersionId)throw serviceError('RECOVERY_REQUIRED','尚无可验证的资产版本收据。',false,{recoveryId:op.id})
      const existing=unwrap(await runtime.repos.canvas!.getCommandReceipt({projectId:c.projectId,aggregateId:input.documentId,operationId:op.id}))
      if(existing)throw serviceError('RECOVERY_REQUIRED','画布提交已有收据，请继续原恢复流程。',false,{recoveryId:op.id})
      const current=unwrap(await runtime.repos.canvas!.get({projectId:c.projectId,id:input.documentId})),document={...current.document,revision:current.document.revision+1,updatedAt:nowIso(runtime.deps)},result={document,objects:current.objects,resolution:{action:'retain_asset',actorId:c.actorId,idempotencyKey:c.idempotencyKey,assetId:asset.assetId,versionId:asset.outputVersionId,runStatus:run.status}}
      await commitStep(runtime,op,'retainAsset',result,{repository:'canvas',aggregateId:input.documentId},receipt=>runtime.repos.canvas!.commit({projectId:c.projectId,aggregateId:input.documentId,expectedRevision:current.document.revision,receipt:receipt as Extract<CommandReceipt,{commandScope:{kind:'project'}}>,records:[document]}),true)
      return completeRoot(runtime,op,result)
    },c.operationId)},
    resolveMaterialReferences(q: { projectId: string; documentId: string }): AsyncResult<Record<string, Blob>> {
      return runProject(deps, q.projectId, async runtime => {
        const canvas = unwrap(await runtime.repos.canvas!.get({ projectId: q.projectId, id: q.documentId }))
        const refs: MaterialRef[] = []
        const visit = (value: unknown): void => {
          if (Array.isArray(value)) { value.forEach(visit); return }
          if (!value || typeof value !== 'object') return
          const record = value as Record<string, unknown>
          if (typeof record.uri === 'string' && record.uri.startsWith('forge-material:///')) { refs.push(record as MaterialRef); return }
          Object.values(record).forEach(visit)
        }
        canvas.objects.forEach(object => visit(object.content))
        const result: Record<string, Blob> = {}
        for (const ref of refs) result[ref.id] = unwrap(await runtime.materials.get({ projectId: q.projectId, ref }))
        return result
      })
    },
    recoverOperation(q: { projectId: string; operationId: string }): AsyncResult<CanvasData> {
      return runProject(deps,q.projectId,async runtime=>{
        const operation=unwrap(await runtime.repos.journal.get({scope:projectScope(q.projectId),operationId:q.operationId}))
        if(operation.service!=='CanvasService'||!['apply','attachAsset'].includes(operation.operationName)||operation.targetProjectId!==q.projectId)throw serviceError('PROJECT_MISMATCH','恢复目标不是当前项目的 Canvas 操作。',false,{recoveryId:q.operationId})
        return applyPersisted(runtime,operation)
      },q.operationId)
    },
  }
}

export type CanvasService = ReturnType<typeof createCanvasService>
