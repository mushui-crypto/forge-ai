import type { NodeRegistry } from '../../infrastructure/repository/workflow-node-registry.ts'
import type { CanvasDocument, CanvasObject, WorkflowDefinitionV2 } from '../../infrastructure/repository/domain.ts'
import { readWorkflowBinding } from '../../infrastructure/repository/workflow-binding.ts'
import { validateCanvasInputDraft, validateWorkflowDraft } from '../../infrastructure/repository/workflow-graph.ts'

export type ConnectionEdge = WorkflowDefinitionV2['edges'][number]
export type ConnectionChange = { definitionId: string; before: ConnectionEdge | null; after: ConnectionEdge | null }
export type ConnectionCanvas = { document: CanvasDocument; objects: CanvasObject[] }
export type UpgradeInput = { definitionId: string; sourceRevision: number; targetRevision: number; expectedCanvasRevision: number }
/** Adapters call the existing Definition and G02 services. No graph is persisted in Canvas. */
export interface ConnectionPort {
  scope: string
  projectId: string
  canvasId: string
  canEdit: boolean
  registry?(): Promise<NodeRegistry>
  canvas(): Promise<ConnectionCanvas>
  latest?(id: string): Promise<number>
  definition(id: string, revision: number): Promise<WorkflowDefinitionV2 | null>
  save(definition: WorkflowDefinitionV2, expectedRevision: number, key: string, expectedCanvasRevision?:number): Promise<WorkflowDefinitionV2>
  canvasInputDraft?: boolean
  preview(input: UpgradeInput): Promise<{ allowed: boolean }>
  commit(input: UpgradeInput, key: string): Promise<unknown>
}
export type ConnectionOperation = {
  version: 1; scope: string; id: string; change: ConnectionChange; sourceRevision: number
  expectedCanvasRevision: number; upgradeOnly?: boolean; targetRevision?: number; savedEdge?: ConnectionEdge | null
}
export interface ConnectionJournal { read(): ConnectionOperation | null; write(value: ConnectionOperation): void; clear(): void }
export const connectionError = (message: string) => new Error(message)
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function bindingRevision(canvas: ConnectionCanvas, definitionId: string) {
  const bindings = canvas.objects.flatMap(object => { const b = readWorkflowBinding(object); return b?.workflowDefinitionId === definitionId ? [b] : [] })
  if (!bindings.length || new Set(bindings.map(b => b.definitionRevision)).size !== 1) throw connectionError('绑定已变化或版本不一致，请重新加载画布。')
  return bindings[0].definitionRevision
}
export function applyConnectionChange(definition: WorkflowDefinitionV2, change: ConnectionChange, registry?:NodeRegistry, canvasInputDraft=false): WorkflowDefinitionV2 {
  if (definition.id !== change.definitionId || definition.schemaVersion !== 2) throw connectionError('仅支持当前 Definition v2 的正式连接。')
  const id = change.before?.id ?? change.after?.id
  const current = definition.edges.find(edge => edge.id === id) ?? null
  if (!equal(current, change.before)) throw connectionError('连接已变化，请重新加载后再编辑。')
  if (change.before && change.after && change.before.id !== change.after.id) throw connectionError('修改连接必须保留 Edge ID。')
  if (equal(change.before, change.after)) throw connectionError('连接没有变化。')
  const edges = definition.edges.filter(edge => edge.id !== id)
  if (change.after) {
    if (change.after.from.nodeId === change.after.to.nodeId) throw connectionError('不能连接对象自身。')
    if (edges.some(edge => edge.relationType === change.after!.relationType && equal(edge.from, change.after!.from) && equal(edge.to, change.after!.to))) throw connectionError('这条连接已存在。')
    // Preserve ordering and every unrelated Edge identity.
    const index = definition.edges.findIndex(edge => edge.id === id)
    edges.splice(index < 0 ? edges.length : index, 0, change.after)
  }
  const next = { ...definition, edges }
  const report = canvasInputDraft?validateCanvasInputDraft(next,definition,registry):validateWorkflowDraft(next,registry)
  if (!report.structurallyValid || report.readOnly) {
    const issue = report.issues.find(issue=>issue.severity==='error'&&issue.errorCode!=='REQUIRED_INPUT') ?? report.issues.find(issue=>issue.errorCode!=='NODE_NOT_EXECUTABLE')
    const messages: Record<string,string> = { DEPENDENCY_INVALID: '连接会形成执行循环，请调整方向或使用 Reference。', PORT_TYPE_MISMATCH: '输出与输入端口类型不兼容。', INPUT_CARDINALITY: '目标输入端口已有数据连接。', REQUIRED_INPUT: '该操作会使必填输入缺失，请保留 Data 连接。', MISSING_NODE: '目标节点已不存在。', MISSING_SOURCE_PORT: '请选择有效的输出端口。', MISSING_TARGET_PORT: '请选择有效的输入端口。' }
    throw connectionError(messages[issue?.errorCode ?? ''] ?? `连接校验失败：${issue?.errorCode ?? '未知节点类型'}`)
  }
  return next
}
export function validateConnectionObjects(canvas: ConnectionCanvas, change: ConnectionChange) {
  const edge = change.after ?? change.before
  if (!edge) throw connectionError('没有可保存的连接。')
  const bindings = canvas.objects.flatMap(object => { const b = readWorkflowBinding(object); return b?.workflowDefinitionId === change.definitionId ? [b] : [] })
  if (![edge.from.nodeId, edge.to.nodeId].every(id => bindings.some(b => b.nodeId === id))) throw connectionError('请连接同一 Workflow 中已绑定的两个对象。')
}
/** One recoverable operation per actor/mode/project/canvas. Persist intent BEFORE the first write. */
export function createConnectionCoordinator(port: ConnectionPort, journal: ConnectionJournal, active = () => true) {
  let running: Promise<ConnectionChange> | null = null
  const check = () => { if (!active()) throw connectionError('当前账号或项目已切换。'); if (!port.canEdit) throw connectionError('当前角色只读。') }
  async function execute(change?: ConnectionChange) {
    check()
    let operation = journal.read()
    if (operation && operation.scope !== port.scope) throw connectionError('恢复记录不属于当前作用域。')
    if (operation && change && !equal(change, operation.change)) throw connectionError('请先恢复或重新加载未完成的连接操作。')
    const canvas = await port.canvas(); check()
    const registry=await port.registry?.(); check()
    if (!operation) {
      if (!change) throw connectionError('没有待恢复的连接。')
      validateConnectionObjects(canvas, change)
      operation = { version: 1, scope: port.scope, id: crypto.randomUUID(), change, sourceRevision: bindingRevision(canvas, change.definitionId), expectedCanvasRevision: canvas.document.revision }
      const definition = await port.definition(change.definitionId, operation.sourceRevision); check()
      if (!definition || definition.projectId !== port.projectId) throw connectionError('Definition 不可读或不属于当前项目。')
      applyConnectionChange(definition, change, registry,port.canvasInputDraft)
      journal.write(operation)
    }
    const op = operation
    if (!op.targetRevision) {
      const definition = await port.definition(op.change.definitionId, op.sourceRevision); check()
      if (!definition || definition.projectId !== port.projectId) throw connectionError('固定 Definition 不可读，请重新加载。')
      const next = applyConnectionChange(definition, op.change, registry,port.canvasInputDraft)
      const saved = await port.save(next, op.sourceRevision, `${op.id}:definition`,op.expectedCanvasRevision)
      // Record a successful write even when the initiating view has unmounted.
      const index = next.edges.findIndex(edge => edge.id === op.change.after?.id)
      op.targetRevision = saved.revision; op.savedEdge = index < 0 ? null : saved.edges[index]
      journal.write(op); check()
    }
    const current = await port.canvas(); check()
    const revision = bindingRevision(current, op.change.definitionId)
    if (revision !== op.targetRevision) {
      if (revision !== op.sourceRevision) throw connectionError('绑定已被其他操作升级；请重新加载并核对保留的 Definition。')
      if(!op.upgradeOnly)validateConnectionObjects(current, op.change)
      const input = { definitionId: op.change.definitionId, sourceRevision: op.sourceRevision, targetRevision: op.targetRevision, expectedCanvasRevision: op.expectedCanvasRevision }
      const preview = await port.preview(input); check()
      if (!preview.allowed) throw connectionError('整组绑定无法升级：节点缺失或不兼容。原绑定已保留。')
      await port.commit(input, `${op.id}:binding:${op.expectedCanvasRevision}`); check()
    }
    const result = { ...op.change, after: op.savedEdge ?? null }
    journal.clear()
    return result
  }
  return {
    run(change?: ConnectionChange) { if (running) return running; running = execute(change).finally(() => { running = null }); return running },
    async upgrade(definitionId:string,targetRevision:number) {
      check();if(running||journal.read())throw connectionError('请先处理未完成的连接。')
      const canvas=await port.canvas();check()
      const sourceRevision=bindingRevision(canvas,definitionId)
      if(targetRevision<=sourceRevision)throw connectionError('目标版本必须高于当前绑定。')
      journal.write({version:1,scope:port.scope,id:crypto.randomUUID(),change:{definitionId,before:null,after:null},sourceRevision,targetRevision,expectedCanvasRevision:canvas.document.revision,upgradeOnly:true})
      return this.run()
    },
    async retry() {
      if (running) return running
      check(); const op = journal.read()
      if (op && (op.targetRevision || port.canvasInputDraft)) {
        const current = await port.canvas(); check()
        if(op.targetRevision||bindingRevision(current,op.change.definitionId)===op.sourceRevision){
          op.expectedCanvasRevision=current.document.revision
          journal.write(op)
        }
      }
      return this.run()
    },
  }
}
export function browserConnectionJournal(scope: string, storage: Storage): ConnectionJournal {
  const key = `forge.canvas.connection-operation.v1:${scope}`
  return {
    read() { const text = storage.getItem(key); if (!text) return null; const value = JSON.parse(text) as ConnectionOperation; if (value.version !== 1 || value.scope !== scope || !value.id || !value.change || !Number.isSafeInteger(value.sourceRevision)) throw connectionError('连接恢复记录无效，已保留原记录。'); return value },
    write(value) { storage.setItem(key, JSON.stringify(value)) },
    clear() { storage.removeItem(key) },
  }
}
