import type { CanvasObject, PersistedWorkflowDefinition } from './domain.ts'

export type WorkflowBinding = {
  workflowDefinitionId: string
  definitionRevision: number
  nodeId: string
  bindingVersion: 1
}

export type WorkflowBindingProjection = WorkflowBinding & {
  objectId?: string
  status: 'valid' | 'node_removed' | 'unavailable' | 'unsupported'
  updateAvailable?: boolean
  latestDefinitionRevision?: number
  definitionName?: string
  nodeType?: string
}

export function readWorkflowBinding(object: CanvasObject): WorkflowBinding | null {
  const content = object.content
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null
  const value = (content as Record<string, unknown>).workflowBinding
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const binding = value as Record<string, unknown>
  if (typeof binding.workflowDefinitionId !== 'string' || !binding.workflowDefinitionId || typeof binding.nodeId !== 'string' || !binding.nodeId || !Number.isSafeInteger(binding.definitionRevision) || Number(binding.definitionRevision) < 1 || binding.bindingVersion !== 1) return null
  return { workflowDefinitionId: binding.workflowDefinitionId, definitionRevision: Number(binding.definitionRevision), nodeId: binding.nodeId, bindingVersion: 1 }
}

export function withWorkflowBinding(object: CanvasObject, binding: WorkflowBinding | null): CanvasObject {
  const content = object.content && typeof object.content === 'object' && !Array.isArray(object.content) ? { ...(object.content as Record<string, unknown>) } : {}
  if (binding) content.workflowBinding = binding
  else delete content.workflowBinding
  return { ...object, content: content as CanvasObject['content'] }
}

export function findWorkflowNode(definition: PersistedWorkflowDefinition, nodeId: string) {
  return definition.nodes.find(node => node.id === nodeId) ?? null
}

/** A Canvas pins each Definition as a group; changing one object cannot upgrade that group. */
export function workflowBindingConflict(objects: readonly CanvasObject[], objectId: string, binding: WorkflowBinding): string | null {
  for (const object of objects) {
    const existing = readWorkflowBinding(object)
    if (!existing || existing.workflowDefinitionId !== binding.workflowDefinitionId) continue
    if (existing.definitionRevision !== binding.definitionRevision) return '同一画布的 Workflow 绑定必须使用相同版本；请先显式处理整组绑定。'
    if (object.id !== objectId && existing.nodeId === binding.nodeId) return '该 Workflow 节点已在当前画布绑定。'
  }
  return null
}

export function previewWorkflowBindingUpgrade(objects: readonly CanvasObject[], definitionId: string, sourceRevision: number, targetRevision: number, targetNodes: readonly {id:string;type:string}[]) {
  const bindings=objects.flatMap(object=>{const binding=readWorkflowBinding(object);return binding?.workflowDefinitionId===definitionId?[{object,binding}]:[]})
  const missing:string[]=[], incompatible:string[]=[]
  for(const {object,binding} of bindings){if(binding.definitionRevision!==sourceRevision)incompatible.push(object.id);const target=targetNodes.find(node=>node.id===binding.nodeId);if(!target)missing.push(object.id);else {const nodeType=(object.source as unknown as {nodeType?:string}|undefined)?.nodeType;if(object.source?.kind==='workflow'&&nodeType&&nodeType!==target.type)incompatible.push(object.id)}}
  return {definitionId,sourceRevision,targetRevision,bindingCount:bindings.length,upgradable:bindings.filter(x=>x.binding.definitionRevision===sourceRevision&&targetNodes.some(n=>n.id===x.binding.nodeId)).map(x=>x.object.id),missingNodeObjectIds:missing,incompatibleObjectIds:[...new Set(incompatible)],allowed:bindings.length>0&&missing.length===0&&incompatible.length===0&&targetRevision>sourceRevision}
}
