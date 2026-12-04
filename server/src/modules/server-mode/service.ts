import {projectionLifetime,withProjectionLifetime} from './canvas-object-lifetime.ts'
import { canvasNodeLifetime, closesCanvasReferenceCycle, isCanvasGenerationNode } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { validCanvasHierarchy } from '../../../../src/infrastructure/repository/canvas-hierarchy.ts'
import { previewWorkflowBindingUpgrade } from '../../../../src/infrastructure/repository/workflow-binding.ts'
import { readWorkflowDefinition, validateCanvasInputDraft, validateWorkflowDraft } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import { workflowNodeRegistry, type NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import type { PersistedWorkflowDefinition, WorkflowDefinitionV2 } from '../../../../src/infrastructure/repository/domain.ts'
import { randomUUID, createHash } from 'node:crypto'
import type { Project, ProjectContext, CanvasDocument, CanvasObject, Asset, AssetSpecification, AssetVersion, WorkflowExecution, ReviewRecord, ApprovalAction, ExportRecord } from '../../../../src/infrastructure/repository/domain.ts'
import type { PostgresRepositorySet } from '../../persistence/postgres.ts'
import { PersistenceError } from '../../persistence/postgres.ts'
import { IdentityError } from '../identity/service.ts'
import { workflowBindingConflict, findWorkflowNode, readWorkflowBinding, withWorkflowBinding, type WorkflowBinding } from '../../../../src/infrastructure/repository/workflow-binding.ts'
import type { ProjectRole } from '../authorization/policy.ts'
import { encodeKeysetCursor, type KeysetCursor } from '../../shared/keyset-cursor.ts'

export type ServerActor = { userId: string; email: string }
export type ProjectScope = { projectId: string; role: 'owner'|'admin'|'editor'|'viewer' }
export type ServerModeStoragePort = Pick<PostgresRepositorySet,'projects'|'contexts'|'gameSpecifications'|'canvases'|'assets'|'assetSpecifications'|'tasks'|'agentPlans'|'agentPlanDetails'|'agentRunDetails'|'invocations'|'materials'|'workflows'|'reviews'|'exports'|'journal'>
const id = () => randomUUID()
const now = () => new Date().toISOString()
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const notFound = (): never => { throw new IdentityError('NOT_FOUND', 'Resource not found in this project.', 404) }
const invalid = (message: string): never => { throw new IdentityError('VALIDATION', message, 422) }
const payload = <T>(row: {payload?: unknown} | null | undefined): T | null => row?.payload ? row.payload as T : null

/** Application services depend on the PG Repository Port; route identity/authorization stays in the API layer. */
export class ServerModeService {
  private readonly repository: ServerModeStoragePort
  private readonly workflowRegistry: NodeRegistry
  constructor(repository: ServerModeStoragePort, workflowRegistry: NodeRegistry = workflowNodeRegistry) {
    this.repository = repository
    this.workflowRegistry = workflowRegistry
  }
  private repos(): ServerModeStoragePort { return this.repository }

  async project(projectId: string) {
    const repos = this.repos(), project = payload<Project>(await repos.projects.getScoped(projectId, projectId))
    if (!project) return notFound()
    const context = payload<ProjectContext>(await repos.contexts.get(projectId, project.currentContextId))
    if (!context) return notFound()
    return { project, context }
  }

  async updateProject(projectId: string, expectedRevision: number, input: {name: unknown; description: unknown; visualStyle: unknown; constraints: unknown}) {
    if (!Number.isInteger(expectedRevision) || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120 || typeof input.description !== 'string' || typeof input.visualStyle !== 'string' || !Array.isArray(input.constraints) || input.constraints.some(x => typeof x !== 'string')) return invalid('Project revision, name, context, or constraints are invalid.')
    const repos = this.repos(), project = payload<Project>(await repos.projects.getScoped(projectId, projectId))
    if (!project) return notFound()
    const oldContext = payload<ProjectContext>(await repos.contexts.get(projectId, project.currentContextId))
    if (!oldContext) return notFound()
    if (project.revision !== expectedRevision) throw new IdentityError('EMAIL_UNAVAILABLE', 'Project revision conflict.', 409)
    const at = now(), context: ProjectContext = { id: id(), projectId, revision: oldContext.revision + 1, description: input.description, visualStyle: input.visualStyle, constraints: input.constraints as string[], createdAt: at }
    const updated: Project = { ...project, name: input.name.trim(), currentContextId: context.id, revision: project.revision + 1, updatedAt: at }
    await repos.contexts.save(projectId, context as unknown as Record<string, unknown>)
    await repos.projects.save(updated as unknown as Record<string, unknown>, expectedRevision)
    return { project: updated, context }
  }

  async listCanvases(projectId: string): Promise<CanvasDocument[]> { return (await this.repos().canvases.listDocuments(projectId)).map(row => row.payload as CanvasDocument) }
  async createCanvas(projectId: string, canvasId: string = id()): Promise<CanvasDocument> {
    const at = now(), doc: CanvasDocument = { id: canvasId, projectId, revision: 1, objectIds: [], createdAt: at, updatedAt: at }
    const row = await this.repos().canvases.getOrCreateDocument(projectId, doc as unknown as Record<string, unknown>)
    return row.payload as CanvasDocument
  }
  async canvas(projectId: string, canvasId: string) {
    const repos = this.repos(), doc = payload<CanvasDocument>(await repos.canvases.getDocument(projectId, canvasId))
    if (!doc) return notFound()
    const objects = (await repos.canvases.listObjects(projectId, canvasId)).map(row => row.payload as CanvasObject)
    return { document: doc, objects }
  }
  async applyCanvas(projectId: string, canvasId: string, expectedRevision: number, input: {upsert: unknown; deleteIds: unknown; objectIds?: unknown; projectionTargets?: ReadonlySet<string>}) {
    if (!Number.isInteger(expectedRevision) || !Array.isArray(input.upsert) || !Array.isArray(input.deleteIds) || input.deleteIds.some(value => typeof value !== 'string')) return invalid('Canvas update is invalid.')
    const current = await this.canvas(projectId, canvasId)
    if (current.document.revision !== expectedRevision) throw new IdentityError('EMAIL_UNAVAILABLE', 'Canvas revision conflict.', 409)
    const upsert = input.upsert as CanvasObject[], removed = new Set(input.deleteIds as string[])
    const playableValid = (object: CanvasObject) => {
      const content = object.content as Record<string, unknown>
      if (content.playPerspective !== undefined && !['side', 'topdown'].includes(String(content.playPerspective))) return false
      if (content.playFacing !== undefined && !['left', 'right'].includes(String(content.playFacing))) return false
      if (content.collisionMode !== undefined && !['background', 'solid', 'none', 'platform'].includes(String(content.collisionMode))) return false
      const frames = content.sequenceFrames
      if (frames !== undefined) {
        if (!frames || typeof frames !== 'object' || Array.isArray(frames) || JSON.stringify(frames).length > 256_000) return false
        const value = frames as Record<string, unknown>
        if (!['side', 'topdown'].includes(String(value.perspective)) || !['left', 'right'].includes(String(value.facing)) || !Number.isInteger(value.frameWidth) || !Number.isInteger(value.frameHeight) || Number(value.frameWidth) < 1 || Number(value.frameWidth) > 2048 || Number(value.frameHeight) < 1 || Number(value.frameHeight) > 2048 || !value.actions || typeof value.actions !== 'object') return false
      }
      return true
    }
    if (upsert.some(object => !object || typeof object.id !== 'string' || object.projectId !== projectId || object.documentId !== canvasId || !object.position || !object.size || !Number.isFinite(object.size.width) || object.size.width < 0 || !Number.isFinite(object.size.height) || object.size.height < 0 || !Array.isArray(object.references) || !playableValid(object)) || new Set(upsert.map(object => object.id)).size !== upsert.length || [...removed].some(objectId => !current.objects.some(object => object.id === objectId)) || upsert.some(object => removed.has(object.id))) return invalid('Canvas objects must belong to this project and document.')
    const objects = new Map(current.objects.filter(object => !removed.has(object.id)).map(object => [object.id, object]))
    for (const object of upsert) {
      const previous = objects.get(object.id)
      let content=object.content
      if(content&&typeof content==='object'&&!Array.isArray(content)){
        const {generationLifetime:_,...fields}=content
        void _
        const lifetime=previous?canvasNodeLifetime(previous.content):isCanvasGenerationNode(content)?randomUUID():undefined
        content=lifetime?{...fields,generationLifetime:lifetime}:fields
      }
      objects.set(object.id,withProjectionLifetime({...object,content,revision:previous?previous.revision+1:1},previous))
    }
    for(const id of input.projectionTargets??[]){
      const object=objects.get(id)
      if(object&&!projectionLifetime(object))objects.set(id,withProjectionLifetime(object,object,true))
    }
    const previousObjects=new Map(current.objects.map(object=>[object.id,object]))
    for(const object of upsert){
      const oldTargets=new Set(previousObjects.get(object.id)?.references.map(ref=>ref.objectId))
      for(const ref of object.references){
        if(ref?.objectId&&!oldTargets.has(ref.objectId)&&closesCanvasReferenceCycle(objects,object.id,ref.objectId))
          return invalid('不能创建循环连线。')
      }
    }
    if(!validCanvasHierarchy([...objects.values()]))return invalid('Canvas hierarchy contains an invalid parent or cycle.')
    const order=input.objectIds??[
      ...current.document.objectIds.filter(id=>!removed.has(id)),
      ...upsert.filter(object=>!previousObjects.has(object.id)).map(object=>object.id),
    ]
    if(!Array.isArray(order)||order.length!==objects.size||new Set(order).size!==objects.size||order.some(id=>typeof id!=='string'||!objects.has(id)))return invalid('Canvas object order is invalid.')
    const at = now(), next: CanvasDocument = { ...current.document, revision: expectedRevision + 1, objectIds: order, updatedAt: at }
    const saved = await this.repos().canvases.apply(projectId, next as unknown as Record<string, unknown>, [...objects.values()] as unknown as Record<string, unknown>[], [...removed], expectedRevision)
    return { document: saved.payload as CanvasDocument, objects: [...objects.values()] }
  }
  async previewCanvasBindingRevisionUpgrade(projectId:string,canvasId:string,input:{definitionId:string;sourceRevision:number;targetRevision:number;expectedCanvasRevision:number}) {
    const current=await this.canvas(projectId,canvasId);if(current.document.revision!==input.expectedCanvasRevision)throw new IdentityError('EMAIL_UNAVAILABLE','Canvas revision conflict; preview again.',409)
    const source=await this.repos().workflows.getDefinition(projectId,input.definitionId,input.sourceRevision),target=await this.repos().workflows.getDefinition(projectId,input.definitionId,input.targetRevision)
    if(!source||!target)return notFound()
    const result=previewWorkflowBindingUpgrade(current.objects,input.definitionId,input.sourceRevision,input.targetRevision,target.nodes)
    return {...result,canvasRevision:current.document.revision}
  }
  async commitCanvasBindingRevisionUpgrade(projectId:string,canvasId:string,input:{definitionId:string;sourceRevision:number;targetRevision:number;expectedCanvasRevision:number;actorId:string;idempotencyKey:string}) {
    const operationName='canvas.bindingRevisionUpgrade',semanticInput={canvasId,definitionId:input.definitionId,sourceRevision:input.sourceRevision,targetRevision:input.targetRevision,expectedCanvasRevision:input.expectedCanvasRevision},payloadHash=digest({projectId,service:'ServerModeApi',operationName,actorId:input.actorId,input:semanticInput})
    const prior=await this.repos().journal.findReceipt(projectId,'ServerModeApi',operationName,input.idempotencyKey)
    if(prior){if(prior.payload_hash!==payloadHash)throw new PersistenceError('CONFLICT','Idempotency key was reused with different binding upgrade input.');return prior.result_snapshot}
    const current=await this.canvas(projectId,canvasId);if(current.document.revision!==input.expectedCanvasRevision)throw new IdentityError('EMAIL_UNAVAILABLE','Canvas revision conflict; preview again.',409)
    const source=await this.repos().workflows.getDefinition(projectId,input.definitionId,input.sourceRevision),target=await this.repos().workflows.getDefinition(projectId,input.definitionId,input.targetRevision);if(!source||!target)return notFound()
    const check=previewWorkflowBindingUpgrade(current.objects,input.definitionId,input.sourceRevision,input.targetRevision,target.nodes);if(!check.allowed)throw new IdentityError('VALIDATION','Binding upgrade is blocked.',422)
    const ids=new Set(check.upgradable),upsert=current.objects.filter(o=>ids.has(o.id)).map(o=>withWorkflowBinding(o,{...readWorkflowBinding(o)!,definitionRevision:input.targetRevision}))
    const result=await this.applyCanvas(projectId,canvasId,input.expectedCanvasRevision,{upsert,deleteIds:[]})
    await this.repos().journal.recordReceipt(projectId,{id:id(),service:'ServerModeApi',operationName,actorId:input.actorId,idempotencyKey:input.idempotencyKey,payloadHash,resultSnapshot:result,committedAt:now()})
    return result
  }
  async listCanvasWorkflowBindings(projectId: string, canvasId: string, role: ProjectRole) {
    const current = await this.canvas(projectId, canvasId)
    const bindings = [] as Record<string, unknown>[]
    for (const object of current.objects) {
      const binding = readWorkflowBinding(object); if (!binding) continue
      const definition = await this.repos().workflows.getDefinition(projectId, binding.workflowDefinitionId, binding.definitionRevision)
      if (!definition) { bindings.push({ objectId: object.id, ...binding, status: 'unavailable' }); continue }
      const node = findWorkflowNode(definition, binding.nodeId)
      const head = await this.repos().workflows.getDefinition(projectId, binding.workflowDefinitionId)
      bindings.push({ objectId: object.id, ...binding, status: node ? 'valid' : 'node_removed', updateAvailable: !!head && head.revision > binding.definitionRevision, ...(head ? { latestDefinitionRevision: head.revision } : {}), ...(role === 'owner' || role === 'editor' ? { definitionName: definition.name, nodeType: node?.type } : {}) })
    }
    return { bindings }
  }
  async bindCanvasWorkflowNode(projectId: string, canvasId: string, expectedRevision: number, objectId: string, binding: WorkflowBinding) {
    if (binding.bindingVersion !== 1 || !binding.workflowDefinitionId || !binding.nodeId || !Number.isSafeInteger(binding.definitionRevision) || binding.definitionRevision < 1) return invalid('Workflow binding is invalid.')
    const current = await this.canvas(projectId, canvasId), object = current.objects.find(item => item.id === objectId)
    if (!object) return notFound()
    if (current.document.revision !== expectedRevision) throw new IdentityError('EMAIL_UNAVAILABLE', 'Canvas revision conflict.', 409)
    const definition = await this.repos().workflows.getDefinition(projectId, binding.workflowDefinitionId, binding.definitionRevision)
    if (!definition || !findWorkflowNode(definition, binding.nodeId)) return invalid('Workflow node is not available in the pinned Definition revision.')
    const conflict = workflowBindingConflict(current.objects, objectId, binding)
    if (conflict) throw new IdentityError('EMAIL_UNAVAILABLE', conflict, 409)
    return this.applyCanvas(projectId, canvasId, expectedRevision, { upsert: [withWorkflowBinding(object, binding)], deleteIds: [] })
  }
  async unbindCanvasWorkflowNode(projectId: string, canvasId: string, expectedRevision: number, objectId: string) {
    const current = await this.canvas(projectId, canvasId), object = current.objects.find(item => item.id === objectId)
    if (!object) return notFound()
    if (current.document.revision !== expectedRevision) throw new IdentityError('EMAIL_UNAVAILABLE', 'Canvas revision conflict.', 409)
    return this.applyCanvas(projectId, canvasId, expectedRevision, { upsert: [withWorkflowBinding(object, null)], deleteIds: [] })
  }

  async listAssets(projectId: string, includeDeleted = false): Promise<Asset[]> {
    const rows = await this.repos().assets.list(projectId), assets = rows.map(row => row.payload as Asset)
    return assets.filter(asset => includeDeleted || !asset.deletedAt)
  }
  private assetPage(rows: Record<string, unknown>[], limit: number) {
    const items = rows.slice(0, limit).map(row => ({
      ...row.payload as Asset,
      ...(row.project_id ? {projectId:row.project_id as string} : {}),
      materialId:row.material_id as string|null,
      materialMediaType:row.material_media_type as string|null,
      materialMock:row.material_mock===true,
      currentMaterial:(row.material_ref??null) as AssetVersion['material']|null,
    }))
    const last = rows.length > limit ? rows[limit - 1] : undefined
    const lastItem = items.at(-1)
    const sortAt = last?.sort_at
    const nextCursor = lastItem && sortAt
      ? encodeKeysetCursor({sortAt:sortAt instanceof Date?sortAt.toISOString():new Date(String(sortAt)).toISOString(),id:lastItem.id})
      : null
    return {items,nextCursor}
  }
  async listActiveAssetPage(projectId: string, after: KeysetCursor | null, limit = 50, query = '') {
    const rows = await this.repos().assets.listActivePage(projectId, after, limit, query.trim())
    return this.assetPage(rows,limit)
  }
  async listWorkspaceAssetPage(userId:string, projectId:string|null, after:KeysetCursor|null, limit=50, query='') {
    const rows=await this.repos().assets.listWorkspacePage(userId,projectId,after,limit,query.trim())
    return this.assetPage(rows,limit)
  }
  async listRecentWorkspaceAssets(userId:string,limit=4) {
    const rows=await this.repos().assets.listRecentWorkspace(userId,limit)
    return this.assetPage(rows,limit).items
  }
  async projectAssetSummary(projectId:string,limit=4) {
    const summary=await this.repos().assets.summarize(projectId,limit)
    return {items:summary.items.map(row=>row.payload as Asset),count:summary.totalCount,typeCounts:summary.typeCounts}
  }

  async asset(projectId: string, assetId: string) {
    const repos = this.repos(), asset = payload<Asset>(await repos.assets.get(projectId, assetId))
    if (!asset) return notFound()
    const versions = (await repos.assets.listVersions(projectId, assetId)).map(row => row.payload)
    const linked=await repos.assets.listVersionMaterials(projectId,assetId)
    const versionMaterials:Record<string,unknown[]>={}
    for(const row of linked)(versionMaterials[String(row.version_id)]??=[]).push(row.snapshot)
    return { asset, versions, versionMaterials }
  }
  async updateAssetMetadata(projectId: string, assetId: string, expectedRevision: number, patch: {name?: unknown; description?: unknown; tags?: unknown}) {
    if (!Number.isInteger(expectedRevision) || (patch.name !== undefined && (typeof patch.name !== 'string' || !patch.name.trim() || patch.name.length > 160)) || (patch.description !== undefined && typeof patch.description !== 'string') || (patch.tags !== undefined && (!Array.isArray(patch.tags) || patch.tags.some(tag => typeof tag !== 'string')))) return invalid('Asset metadata is invalid.')
    const current = await this.asset(projectId, assetId), asset = current.asset
    if (asset.revision !== expectedRevision) throw new IdentityError('EMAIL_UNAVAILABLE', 'Asset revision conflict.', 409)
    if (asset.deletedAt) throw new IdentityError('EMAIL_UNAVAILABLE', 'Restore this Asset before editing it.', 409)
    const updated: Asset = { ...asset, ...(patch.name !== undefined ? { name: (patch.name as string).trim() } : {}), ...(patch.description !== undefined ? { description: patch.description as string } : {}), ...(patch.tags !== undefined ? { tags: patch.tags as string[] } : {}), revision: asset.revision + 1, updatedAt: now() }
    await this.repos().assets.save(projectId, updated as unknown as Record<string, unknown>, expectedRevision)
    return updated
  }
  async setAssetDeleted(projectId: string, assetId: string, expectedRevision: number, deleted: boolean) {
    const current = await this.asset(projectId, assetId), asset = current.asset
    if (asset.revision !== expectedRevision) throw new IdentityError('EMAIL_UNAVAILABLE', 'Asset revision conflict.', 409)
    if (Boolean(asset.deletedAt) === deleted) return asset
    const updated: Asset = { ...asset, deletedAt: deleted ? now() : null, revision: asset.revision + 1, updatedAt: now() }
    await this.repos().assets.save(projectId, updated as unknown as Record<string, unknown>, expectedRevision)
    return updated
  }

  async createAsset(projectId:string,input:{name:string;type:string;description?:string;tags?:string[];material:{id:string;uri:string;mediaType:string;mock:boolean};actual:{width:number|null;height:number|null;format:string|null;sizeBytes:number};source:Record<string,unknown>;specification:{usage:string;visualStyle:string;target:{width:number|null;height:number|null;format:string|null;engine:string|null};constraints:string[];referenceAssetIds:string[]};changeNote:string}){
    const spec=input.specification,target=spec?.target
    if(!input.name.trim()||input.name.length>160||!input.type.trim()||input.type.length>80||input.description!==undefined&&input.description.length>4000||input.tags?.some(tag=>typeof tag!=='string'||tag.length>80)||!input.material.id||!input.material.uri||!input.material.mediaType||!Number.isSafeInteger(input.actual.sizeBytes)||input.actual.sizeBytes<1||!spec||typeof spec.usage!=='string'||!spec.usage.trim()||spec.usage.length>200||typeof spec.visualStyle!=='string'||spec.visualStyle.length>200||!target||![target.width,target.height].every(value=>value===null||Number.isFinite(value)&&value>0)||![target.format,target.engine].every(value=>value===null||typeof value==='string')||!Array.isArray(spec.constraints)||spec.constraints.some(item=>typeof item!=='string'||item.length>200)||!Array.isArray(spec.referenceAssetIds)||spec.referenceAssetIds.some(id=>typeof id!=='string'||!id)||!input.changeNote||input.changeNote.length>500)return invalid('Asset creation input is invalid.')
    const at=now(),assetId=id(),specificationId=id(),versionId=id()
    const specification:AssetSpecification={id:specificationId,projectId,assetId,revision:1,...input.specification,createdAt:at,updatedAt:at}
    const source=input.source as Asset['source']
    const asset:Asset={id:assetId,projectId,name:input.name.trim(),description:input.description??'',tags:input.tags??[],deletedAt:null,type:input.type,specificationId,currentVersionId:versionId,source,revision:1,createdAt:at,updatedAt:at}
    const version:AssetVersion={id:versionId,projectId,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,createdAt:at,specificationSnapshot:specification,material:input.material,actualMetadata:input.actual,source,changeNote:input.changeNote}
    await this.repos().assets.save(projectId,asset as unknown as Record<string,unknown>,null)
    await this.repos().assetSpecifications.save(projectId,specification as unknown as Record<string,unknown>)
    await this.repos().assets.saveVersion(projectId,version as unknown as Record<string,unknown>)
    return{asset,specification,version}
  }

  async appendAssetVersion(projectId:string,assetId:string,expectedRevision:number,input:{material:{id:string;uri:string;mediaType:string;mock:boolean};actual:{width:number|null;height:number|null;format:string|null;sizeBytes:number};source:AssetVersion['source'];changeNote:string;selectCurrent?:boolean;parentVersionId?:string}){
    if(!Number.isInteger(expectedRevision)||!input.material.id||!input.material.uri||!input.material.mediaType||!Number.isSafeInteger(input.actual.sizeBytes)||input.actual.sizeBytes<1||!input.changeNote.trim()||input.changeNote.length>500)return invalid('AssetVersion input is invalid.')
    const repos=this.repos(),current=await this.asset(projectId,assetId),asset=current.asset
    if(asset.deletedAt)throw new IdentityError('EMAIL_UNAVAILABLE','Restore this Asset before adding a version.',409)
    if(asset.revision!==expectedRevision)throw new IdentityError('EMAIL_UNAVAILABLE','Asset revision conflict.',409)
    const specification=payload<AssetSpecification>(await repos.assetSpecifications.get(projectId,asset.id))
    if(!specification)return notFound()
    const parentVersionId=input.parentVersionId??asset.currentVersionId
    if(!current.versions.some(version=>version.id===parentVersionId))return invalid('AssetVersion parent is unavailable.')
    const at=now(),version:AssetVersion={id:id(),projectId,assetId,versionNumber:current.versions.length+1,parentVersionId,restoredFromVersionId:null,createdAt:at,specificationSnapshot:specification,material:input.material,actualMetadata:input.actual,source:input.source,changeNote:input.changeNote.trim()}
    const updated:Asset={...asset,...(input.selectCurrent===false?{}:{currentVersionId:version.id}),revision:asset.revision+1,updatedAt:at}
    await repos.assets.saveVersion(projectId,version as unknown as Record<string,unknown>)
    await repos.assets.save(projectId,updated as unknown as Record<string,unknown>,expectedRevision)
    return{asset:updated,version}
  }
  async selectAssetVersion(projectId:string,assetId:string,expectedRevision:number,versionId:string){
    if(!versionId||versionId.length>160)return invalid('AssetVersion selection is invalid.')
    const repos=this.repos(),current=await this.asset(projectId,assetId),asset=current.asset
    if(asset.deletedAt||asset.revision!==expectedRevision)throw new IdentityError('EMAIL_UNAVAILABLE','Asset revision conflict.',409)
    if(!current.versions.some(version=>version.id===versionId))return notFound()
    const updated:Asset={...asset,currentVersionId:versionId,revision:asset.revision+1,updatedAt:now()}
    await repos.assets.save(projectId,updated as unknown as Record<string,unknown>,expectedRevision)
    return updated
  }

  async assetVersion(projectId:string,assetId:string,versionId:string){
    const asset=await this.repos().assets.get(projectId,assetId)
    if(!asset)return notFound()
    const version=await this.repos().assets.listVersions(projectId,assetId),found=version.find(row=>row.id===versionId)
    return found?.payload??notFound()
  }

  async listTasks(projectId: string) { return (await this.repos().tasks.list(projectId)).map(row => row.payload) }
  async task(projectId: string, taskId: string) {
    const repos = this.repos(), task = payload(await repos.tasks.get(projectId, taskId))
    if (!task) return notFound()
    const planRow=await repos.agentPlans.get(projectId,taskId),plan=planRow?.payload??null
    const detail=planRow?await repos.agentPlanDetails.get(projectId,taskId,Number(planRow.revision))??await repos.agentPlanDetails.get(projectId,taskId,Math.max(1,Number(planRow.revision)-1)):null
    return { task, plan, planDetail:detail?.payload??null, runs: (await repos.tasks.listRuns(projectId, taskId)).map(row => row.payload) }
  }
  async run(projectId: string, runId: string) { const row = await this.repos().tasks.getRun(projectId, runId); return payload(row) ?? notFound() }
  async invocations(projectId: string, taskId: string) { return (await this.repos().invocations.listByTask(projectId, taskId)).map(row => row.payload) }

  async createAgentTask(projectId:string,input:{intent:string;assetVersionIds?:string[];createdByUserId?:string}){
    if(typeof input.intent!=='string'||!input.intent.trim()||input.intent.length>12000||input.assetVersionIds!==undefined&&(!Array.isArray(input.assetVersionIds)||input.assetVersionIds.length>20))return invalid('Task intent or selected AssetVersions are invalid.')
    const current=await this.project(projectId),repos=this.repos(),assets=[] as {asset:Asset;specification:AssetSpecification;version:AssetVersion}[]
    for(const versionId of input.assetVersionIds??[]){
      if(typeof versionId!=='string'||!versionId) return invalid('Selected AssetVersion is invalid.')
      const all=await repos.assets.list(projectId);let found:{asset:Asset;specification:AssetSpecification;version:AssetVersion}|undefined
      for(const row of all){const asset=row.payload as Asset,version=(await repos.assets.listVersions(projectId,asset.id)).map(item=>item.payload as AssetVersion).find(item=>item.id===versionId);if(version){const spec=await repos.assetSpecifications.get(projectId,asset.id);if(spec)found={asset,specification:spec.payload as AssetSpecification,version};break}}
      if(!found)throw new IdentityError('NOT_FOUND','Selected AssetVersion not found in this project.',404)
      if(assets.some(item=>item.version.id===found!.version.id))return invalid('AssetVersion selection contains a duplicate.')
      assets.push(found)
    }
    const row=await repos.projects.getScoped(projectId,projectId),projectPayload=row?.payload as Project|undefined
    const gameSpecification=projectPayload?.currentGameSpecId?(await repos.gameSpecifications.get(projectId,projectPayload.currentGameSpecId))?.payload??null:null
    const at=now(),taskId=id(),planId=id()
    const context={id:id(),projectId,project:current.project,context:current.context,gameSpecification,assets,capturedAt:at}
    const plan={id:planId,taskId,projectId,revision:1,steps:[],workflowSelection:null,status:'draft',confirmation:null,createdAt:at}
    const task={id:taskId,projectId,initiator:'user',...(input.createdByUserId?{createdByUserId:input.createdByUserId}:{}),intent:input.intent.trim(),source:{kind:'manual'},creationContextSnapshot:context,planId,runIds:[],latestRunId:null,createdAt:at,updatedAt:at}
    await repos.tasks.save(projectId,task)
    await repos.agentPlans.save(projectId,plan)
    return{task,plan}
  }

  async workflowDefinition(projectId: string, definitionId: string, revision?: number) { return await this.repos().workflows.getDefinition(projectId, definitionId, revision) ?? notFound() }
  async listWorkflowDefinitions(projectId: string) { return this.repos().workflows.listDefinitions(projectId) }
  async saveWorkflowDefinition(projectId: string, input: Record<string, unknown>, canvasInputDraft = false) {
    if ('kind' in input) throw new PersistenceError('VALIDATION', 'Response projections cannot be saved as definitions.')
    if (input.schemaVersion !== undefined && input.schemaVersion !== 1 && input.schemaVersion !== 2) throw new PersistenceError('UNSUPPORTED_SCHEMA', 'Workflow schema version is not writable through this API.')
    const definitionId = typeof input.id === 'string' ? input.id : id()
    const prior = typeof input.id === 'string' ? await this.repos().workflows.getDefinition(projectId, definitionId) : null
    const expectedRevision = prior ? Number(input.expectedRevision) : null
    if (prior && (!Number.isInteger(expectedRevision) || expectedRevision !== prior.revision)) throw new IdentityError('EMAIL_UNAVAILABLE', 'Workflow definition revision conflict.', 409)
    if (!prior && input.expectedRevision !== undefined && input.expectedRevision !== null) throw new IdentityError('EMAIL_UNAVAILABLE', 'Workflow definition revision conflict.', 409)
    const schemaVersion = input.schemaVersion ?? (prior as {schemaVersion?:number}|null)?.schemaVersion ?? 1
    const declaredOutputs = Object.hasOwn(input,'workflowOutputs') ? {workflowOutputs:input.workflowOutputs}
      : prior && 'workflowOutputs' in prior ? {workflowOutputs:prior.workflowOutputs} : {}
    const definition = { ...(schemaVersion === 2 ? {schemaVersion:2} : {}), ...declaredOutputs, id: definitionId, projectId, revision: prior ? prior.revision + 1 : 1, name: input.name, nodes: Object.hasOwn(input,'nodes') ? input.nodes : prior?.nodes, edges: Object.hasOwn(input,'edges') ? input.edges : prior?.edges, createdAt: prior?.createdAt ?? (typeof input.createdAt === 'string' ? input.createdAt : now()) } as PersistedWorkflowDefinition
    if (schemaVersion === 2) {
      const previous=canvasInputDraft&&prior?readWorkflowDefinition(prior,this.workflowRegistry):null
      const validation = previous?.ok&&previous.value.sourceSchemaVersion===2
        ? validateCanvasInputDraft(definition as WorkflowDefinitionV2,previous.value.definition,this.workflowRegistry)
        : validateWorkflowDraft(definition, this.workflowRegistry)
      if (!validation.structurallyValid || validation.issues.some(issue => ['UNKNOWN_NODE_TYPE','REGISTRY_VERSION_MISMATCH','NODE_SCHEMA_MISMATCH'].includes(issue.errorCode))) throw new PersistenceError('VALIDATION', 'Invalid versioned Workflow graph or registry manifest.')
    }
    const result = await this.repos().workflows.saveDefinition(projectId, definition, expectedRevision, schemaVersion === 2 ? {schemaVersion:2,registry:this.workflowRegistry,canvasInputDraft} : undefined)
    return result.payload as PersistedWorkflowDefinition
  }
  async workflowExecutions(projectId: string) { return this.repos().workflows.listExecutions(projectId) }
  async workflowExecution(projectId: string, executionId: string) {
    const row = await this.repos().workflows.getExecution(projectId, executionId)
    if (!row) return notFound()
    return { execution: row.payload as WorkflowExecution, nodeRuns: await this.repos().workflows.listNodeRuns(projectId, executionId) }
  }
  async listReviews(projectId: string) { return this.repos().reviews.list(projectId) }
  async review(projectId: string, reviewId: string) { return await this.repos().reviews.get(projectId, reviewId) ?? notFound() }

  async listExports(projectId: string) { return this.repos().exports.list(projectId) }
  async export(projectId: string, exportId: string) {
    const record = await this.repos().exports.get(projectId, exportId)
    if (!record) return notFound()
    return { record, history: await this.repos().exports.listRevisions(projectId, exportId) }
  }
  async prepareExport(projectId: string, actor: ServerActor, formatValue: unknown, sourcesValue: unknown, idempotencyKey: string) {
    if (!['original','zip'].includes(String(formatValue)) || !Array.isArray(sourcesValue) || !sourcesValue.length || sourcesValue.some(source => !source || typeof source.assetId !== 'string' || typeof source.assetVersionId !== 'string') || !idempotencyKey) return invalid('Export format, sources, or idempotency key is invalid.')
    const repos = this.repos(), snapshots = [] as ExportRecord['sourceSnapshot'][number][]
    for (const source of sourcesValue as {assetId:string;assetVersionId:string}[]) {
      const { asset, versions } = await this.asset(projectId, source.assetId), version = versions.find(item => (item as {id?:string}).id === source.assetVersionId)
      if (!version || asset.deletedAt) return invalid('Export source Asset or Version is unavailable.')
      const materialId = (version as {material?:{id?:string}}).material?.id
      if (!materialId) return invalid('Export source has no server material metadata.')
      const material = payload<ExportRecord['sourceSnapshot'][number]['material']>(await repos.materials.getMetadata(projectId, materialId))
      if (!material) throw new IdentityError('NOT_FOUND', 'Material metadata not found in this project.', 404)
      const reviewRows = await repos.reviews.list(projectId)
      const reviews: {review:ReviewRecord;actions:ApprovalAction[]}[] = []
      for (const review of reviewRows.filter(item => item.targetVersionId === source.assetVersionId)) {
        const detail = await repos.reviews.get(projectId, review.id)
        if (detail) reviews.push({ review: detail.review, actions: detail.actions })
      }
      snapshots.push({ asset, version: version as never, material, reviews, canvasSource: null })
    }
    const semantic = { format: formatValue, sources: sourcesValue }, record: ExportRecord = { id: id(), projectId, actorId: actor.userId, idempotencyKey, payloadHash: digest(semantic), format: formatValue as 'original'|'zip', sourceSnapshot: snapshots, status: 'prepared', file: null, failure: null, revision: 1, createdAt: now(), updatedAt: now() }
    const saved = await repos.exports.save(projectId, record, null)
    return saved.payload as ExportRecord
  }
}
