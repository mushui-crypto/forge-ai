import { isWorkflowImageSize, supportsImageSizeSelection } from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import { imageSizeSelectionModels } from '../admin/route-resolver.ts'
import { randomUUID } from 'node:crypto'
import { createPostgresRepositories } from '../../persistence/postgres.ts'
import type { Pool, PoolClient } from 'pg'
import type { PersistedWorkflowDefinition, WorkflowDefinitionV2 } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowBinding } from '../../../../src/infrastructure/repository/workflow-binding.ts'
import { validateWorkflowDraft } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import type { NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import { ServerModeService } from '../server-mode/service.ts'
import { CanvasExecutionGuardError, checkCanvasExecution } from './canvas-binding.ts'
import { CanvasOutputRepository, type CanvasOutputInstance, type CanvasOutputType } from './canvas-output-repository.ts'
import { canvasOutputVersionSource, frozenOutputSourcesUpdated, type CanvasOutputExecutionV1 } from './canvas-output-inputs.ts'
import { placeImageWorkflow } from './canvas-authoring.ts'
import { canvasOutputType, isCanvasOutputGenerator } from './executor.ts'
import { generationMedia, workflowGenerationLimit } from './generation-policy.ts'

type Node = WorkflowDefinitionV2['nodes'][number]
type Edge = WorkflowDefinitionV2['edges'][number]
type ModelNames = { text?: string; image?: string }

export function outputError(status: number, code: string, message: string): never {
  throw new CanvasExecutionGuardError(status, code, message)
}

export class CanvasOutputAuthoring {
  readonly instances: CanvasOutputRepository
  private readonly service: ServerModeService
  private readonly db: PoolClient
  private readonly registry: NodeRegistry
  private readonly projectId: string
  private readonly canvasId: string
  private readonly models: ModelNames

  constructor(pool: Pool, db: PoolClient, registry: NodeRegistry, projectId: string, canvasId: string, models: ModelNames) {
    this.db = db
    this.registry = registry
    this.projectId = projectId
    this.canvasId = canvasId
    this.models = models
    this.instances = new CanvasOutputRepository(db, projectId, canvasId)
    this.service = new ServerModeService(createPostgresRepositories(pool, {client: db}), registry)
  }

  async lockCanvas(expectedRevision: number, changesDefinition: boolean) {
    if (changesDefinition) {
      await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [this.projectId, 'place-image-workflow'])
    }
    const {rows: [canvas]} = await this.db.query<{revision: number}>(`SELECT revision FROM canvas_documents
      WHERE project_id=$1 AND id=$2 FOR NO KEY UPDATE`, [this.projectId, this.canvasId])
    if (!canvas) outputError(404, 'NOT_FOUND', 'Canvas is not available in this project.')
    if (canvas.revision !== expectedRevision) outputError(409, 'CANVAS_REVISION_CONFLICT', '画布已更新，请刷新后重试。')
  }

  private async definition(id: string, revision: number): Promise<WorkflowDefinitionV2> {
    const current = await this.service.workflowDefinition(this.projectId, id, revision) as unknown as PersistedWorkflowDefinition
    if (!('schemaVersion' in current) || current.schemaVersion !== 2 || current.nodes.some(node => node.type === canvasOutputType)) {
      outputError(422, 'INVALID_WORKFLOW_BINDING', '请使用已绑定且没有旧版写回节点的 Workflow。')
    }
    return current
  }

  async bound(instance: CanvasOutputInstance) {
    if (instance.retiredAt) outputError(404, 'NOT_FOUND', 'Output 已从画布解除绑定。')
    const canvas = await this.service.canvas(this.projectId, this.canvasId)
    const object = canvas.objects.find(object => object.id === instance.objectId)
    const binding = object && readWorkflowBinding(object)
    if (!binding || binding.workflowDefinitionId !== instance.definitionId || binding.nodeId !== instance.nodeId) {
      outputError(409, 'INVALID_WORKFLOW_BINDING', 'Output 的画布绑定已更新。')
    }
    const definition = await this.definition(binding.workflowDefinitionId, binding.definitionRevision)
    const node = definition.nodes.find(node => node.id === instance.nodeId)
    if (!node || !isCanvasOutputGenerator(node) || generationMedia(node.type) !== instance.generationType ||
      !node.outputs.some(port => port.id === instance.resultPortId)) {
      outputError(409, 'INVALID_WORKFLOW_BINDING', 'Output 的生成类型或端口与画布绑定不一致。')
    }
    return {definition, node}
  }

  async describe(instance: CanvasOutputInstance) {
    const execution = instance.lastExecutionId
      ? await this.db.query<{state: string}>('SELECT state FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2',
        [this.projectId, instance.lastExecutionId])
      : undefined
    let retryIteration
    if(['queued','running','waiting_approval','outcome_unknown'].includes(execution?.rows[0]?.state??'')&&instance.lastExecutionId){
      const {rows:[latest]}=await this.db.query<{output:CanvasOutputExecutionV1}>(
        "SELECT payload->'canvasOutput' AS output FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2",
        [this.projectId,instance.lastExecutionId])
      const snapshot=latest?.output
      const instruction=snapshot?.inputs.find(input=>input.source.kind==='instruction')?.value
      if(snapshot?.action==='iterate'&&snapshot.baseResult&&typeof instruction==='string'){
        retryIteration={baseResult:snapshot.baseResult,instruction,selectionRevision:snapshot.selectionRevision}
      }
    }
    const binding = instance.generationType === 'image' || instance.currentExecutionId ? await this.bound(instance) : undefined
    const parameters = binding?.node.parameters as {size?: unknown; model?: unknown} | undefined
    const imageDefaults = instance.generationType === 'image' ? {
      resolutionSelection: supportsImageSizeSelection(parameters?.model, imageSizeSelectionModels()),
      ...(isWorkflowImageSize(parameters?.size) && {size: parameters.size}),
    } : undefined
    const settings = imageDefaults ? {imageDefaults} : {}
    if (!instance.currentExecutionId || !binding) return {...instance, ...settings, executionState: execution?.rows[0]?.state ?? null, sourcesUpdated: false, source: null}
    const {definition} = binding
    const {rows: [snapshot]} = await this.db.query<{
      output: CanvasOutputExecutionV1; width: number|null; height: number|null
    }>(`
      SELECT snap.payload->'canvasOutput' AS output, slot.width, slot.height
      FROM workflow_execution_snapshots snap
      LEFT JOIN workflow_output_slots slot ON slot.project_id=snap.project_id
        AND slot.execution_id=snap.execution_id AND slot.output_id=$3 AND slot.data_type='material.image@1'
      WHERE snap.project_id=$1 AND snap.execution_id=$2
    `, [this.projectId, instance.currentExecutionId, instance.currentOutputId])
    const imageResult = instance.generationType==='image' && snapshot?.width && snapshot.height ? {
      width:snapshot.width,height:snapshot.height,aspectRatio:snapshot.output?.aspectRatio,
    } : undefined
    const sourcesUpdated = !!snapshot?.output && await frozenOutputSourcesUpdated(this.db, snapshot.output, definition, async nodeId => {
      const upstream = await this.instances.findByNode(definition.id,nodeId)
      return upstream?.currentExecutionId && upstream.currentOutputId
        ? {instanceId:upstream.id,nodeId,executionId:upstream.currentExecutionId,outputId:upstream.currentOutputId}
        : null
    })
    return {...instance, ...settings, ...(imageResult&&{imageResult}), ...(retryIteration&&{retryIteration}),executionState:execution?.rows[0]?.state ?? null,
      sourcesUpdated, source:canvasOutputVersionSource(snapshot?.output, definition.revision)}
  }

  async validateRunBinding(definition: WorkflowDefinitionV2, revision: number) {
    await checkCanvasExecution(this.db, this.projectId, {canvasId: this.canvasId, expectedCanvasRevision: revision}, definition)
    const graph = validateWorkflowDraft(definition, this.registry)
    if (!graph.structurallyValid || graph.issues.some(issue => issue.errorCode !== 'REQUIRED_INPUT' && issue.severity === 'error')) {
      outputError(422, 'INVALID_WORKFLOW_GRAPH', 'Workflow 连线或端口无效。')
    }
  }

  async create(input: {
    definitionId: string; definitionRevision: number; nodeId: string; generationType: CanvasOutputType; expectedCanvasRevision: number
  }) {
    await this.lockCanvas(input.expectedCanvasRevision, true)
    const definition = await this.definition(input.definitionId, input.definitionRevision)
    const canvas = await this.service.canvas(this.projectId, this.canvasId)
    const bound = canvas.objects.find(object => {
      const binding = readWorkflowBinding(object)
      return binding?.workflowDefinitionId === definition.id && binding.definitionRevision === definition.revision &&
        binding.nodeId === input.nodeId
    })
    const previous = definition.nodes.find(node => node.id === input.nodeId)
    if (!bound || !previous || !['ai.text.generate@1', 'ai.image.generate@1'].includes(previous.type)) {
      outputError(422, 'INVALID_WORKFLOW_BINDING', '请选择绑定在当前画布的文本或图片生成节点。')
    }
    if (await this.instances.findByNode(definition.id, previous.id)) {
      outputError(409, 'OUTPUT_EXISTS', '此生成节点已绑定 Output。')
    }
    const node = this.configure(previous, input.generationType)
    const updated = await this.replaceNode(definition, previous, node, input.expectedCanvasRevision)
    const output = await this.instances.findByNode(updated.id, node.id)
    if (!output) outputError(409, 'INVALID_WORKFLOW_BINDING', '生成节点未能绑定到当前画布。')
    return {output, canvasRevision: input.expectedCanvasRevision + 1, definitionRevision: updated.revision}
  }

  async changeType(id: string, generationType: CanvasOutputType, expectedCanvasRevision: number) {
    await this.lockCanvas(expectedCanvasRevision, true)
    const instance = await this.instances.get(id, true)
    if (!instance) outputError(404, 'NOT_FOUND', 'Output 不可用。')
    const {definition, node} = await this.bound(instance)
    if (generationType === instance.generationType) {
      return {output: {...instance, definitionRevision: definition.revision}, canvasRevision: expectedCanvasRevision, definitionRevision: definition.revision}
    }
    if (instance.typeLocked) outputError(409, 'OUTPUT_TYPE_LOCKED', '首次成功生成后无法更改 Output 的生成类型。')
    await this.instances.checkIdle(instance)
    const replacement = this.configure(node, generationType)
    const updated = await this.replaceNode(definition, node, replacement, expectedCanvasRevision)
    const output = await this.instances.updateBinding(id, {
      definitionRevision: updated.revision, resultPortId: replacement.outputs[0]!.id, generationType,
    })
    return {output, canvasRevision: expectedCanvasRevision + 1, definitionRevision: updated.revision}
  }

  async createRegenerationDraft(id:string, expectedCanvasRevision:number) {
    await this.lockCanvas(expectedCanvasRevision,true)
    const source=await this.instances.get(id,true)
    if(!source)outputError(404,'NOT_FOUND','Output 不可用。')
    await this.instances.checkIdle(source,true)
    const {definition,node}=await this.bound(source)
    await this.validateRunBinding(definition,expectedCanvasRevision)
    const draft=await this.branch(source,definition,node,{
      expectedCanvasRevision,instructionEdgeIds:[],replayInputs:true,
    })
    return {outputInstanceId:draft.target.id,canvasRevision:expectedCanvasRevision+1,definitionRevision:draft.definition.revision}
  }

  async branch(source: CanvasOutputInstance, definition: WorkflowDefinitionV2, node: Node, input: {
    expectedCanvasRevision: number; instructionEdgeIds: readonly string[]; name?: string; replayInputs?: boolean
  }) {
    if (definition.nodes.filter(item => generationMedia(item.type)).length >= workflowGenerationLimit()) {
      outputError(422, 'INVALID_WORKFLOW_GRAPH', '此 Workflow 已达生成节点数量上限。')
    }
    const existingNames = new Set(definition.nodes.map(item => item.name?.trim()).filter(Boolean))
    const sourceName = (node.name?.trim() || 'Output').replace(/\s+\d+$/, '')
    const branchBase = `${sourceName.slice(0, 146)} · ${input.replayInputs?'重新生成':'分支'}`
    let branchName = input.name?.trim() || `${branchBase} 01`
    if (!input.name?.trim()) {
      for (let index = 2; existingNames.has(branchName); index += 1) {
        branchName = `${branchBase} ${String(index).padStart(2, '0')}`
      }
    }
    const branchNode = {...node, id: randomUUID(), name: branchName}
    const baseEdge: Edge | undefined = input.replayInputs ? undefined : {id: randomUUID(), relationType: 'data',
      from: {nodeId: node.id, portId: source.resultPortId},
      to: {nodeId: branchNode.id, portId: source.generationType === 'image' ? 'reference' : 'prompt'}}
    const instructions = input.replayInputs ? definition.edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id)
      .map(edge=>({...edge,id:randomUUID(),to:{...edge.to,nodeId:branchNode.id}})) : input.instructionEdgeIds.map(id => {
      const edge = definition.edges.find(item => item.id === id && item.relationType === 'data' &&
        item.to.nodeId === node.id && item.to.portId === 'prompt')
      if (!edge) outputError(422, 'INVALID_CANVAS_INPUT', '修改指令必须来自已连接的文本输入端口。')
      return {...edge, id: randomUUID(), to: {...edge.to, nodeId: branchNode.id}}
    })
    const updated = await this.save(definition, {
      nodes: [...definition.nodes, branchNode],
      edges: [...definition.edges, ...(baseEdge?[baseEdge]:[]), ...instructions],
    }, input.expectedCanvasRevision, input.replayInputs?{from:node.id,to:branchNode.id}:undefined)
    const target = await this.instances.findByNode(updated.id, branchNode.id)
    if (!target) outputError(409, 'INVALID_WORKFLOW_BINDING', '分支节点未能绑定到当前画布。')
    return {target, definition: updated, node: branchNode,
      baseEdgeId: baseEdge?.id, instructionEdgeIds: instructions.map(edge => edge.id)}
  }

  private configure(previous: Node, generationType: CanvasOutputType): Node {
    const candidates = this.registry.manifests.filter(item => isCanvasOutputGenerator({type:item.typeId, registryVersion:item.registryVersion}) &&
      generationMedia(item.typeId) === generationType && item.executable && item.availability === 'available')
    const manifest = candidates.find(item => item.nodeSchemaVersion === 2) ?? candidates[0]
    const model = this.models[generationType]
    if (!manifest || !model) outputError(503, 'UNSUPPORTED_NODE_CAPABILITY', '此项目未启用所选的生成类型。')
    const parameters = previous.parameters as {size?: unknown} | null
    const values: Record<string,string> = {model}
    if (previous.type === manifest.typeId && manifest.configSchema.properties.size && typeof parameters?.size === 'string') {
      values.size = parameters.size
    }
    return {...previous, type: manifest.typeId, nodeSchemaVersion: manifest.nodeSchemaVersion,
      registryVersion: manifest.registryVersion, inputs: [...manifest.inputs], outputs: [...manifest.outputs],
      parameters: values}
  }

  private async replaceNode(definition: WorkflowDefinitionV2, previous: Node, node: Node, expectedRevision: number) {
    const portId = node.outputs[0]!.id
    const mapPort = <T extends {nodeId: string; portId: string | null}>(endpoint: T): T =>
      endpoint.nodeId === previous.id && previous.outputs.some(port => port.id === endpoint.portId)
        ? {...endpoint, portId} : endpoint
    return this.save(definition, {
      nodes: definition.nodes.map(item => item.id === node.id ? node : item),
      edges: definition.edges.map(edge => ({...edge, from: mapPort(edge.from)})),
      ...(definition.workflowOutputs && {workflowOutputs: definition.workflowOutputs.map(mapPort)}),
    }, expectedRevision)
  }

  private async save(definition: WorkflowDefinitionV2, changes: Partial<Pick<WorkflowDefinitionV2, 'nodes' | 'edges' | 'workflowOutputs'>>, expectedCanvasRevision: number, cloneInputReferences?:{from:string;to:string}) {
    const next = {...definition, ...changes, revision: definition.revision + 1}
    if (!validateWorkflowDraft(next, this.registry).structurallyValid) {
      outputError(422, 'INVALID_WORKFLOW_GRAPH', '生成类型和现有连线不兼容，请调整端口后重试。')
    }
    const updated = await this.service.saveWorkflowDefinition(this.projectId, {...next, expectedRevision: definition.revision})
    if (!('schemaVersion' in updated) || updated.schemaVersion !== 2) {
      outputError(409, 'INVALID_WORKFLOW_BINDING', '保存后的 Workflow 版本无效。')
    }
    await placeImageWorkflow(this.service, this.db, this.registry, this.projectId, updated,
      this.canvasId, definition.revision, expectedCanvasRevision, cloneInputReferences&&{cloneInputReferences})
    return updated
  }
}
