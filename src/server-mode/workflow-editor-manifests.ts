import type {WorkflowDefinitionV2} from '../infrastructure/repository/domain.ts'
import type {NodeManifest} from '../infrastructure/repository/workflow-node-registry.ts'

type Node = WorkflowDefinitionV2['nodes'][number]
const managedOutputSuffix = '-canvas-output-v1'

export function isManagedOutputVersion(registryVersion: string) {
  return registryVersion.endsWith(managedOutputSuffix)
}

function samePorts(previous: Node['inputs'], next: Node['inputs']) {
  return previous.length === next.length && previous.every((port, index) => {
    const candidate = next[index]!
    return port.id === candidate.id && port.name === candidate.name && port.direction === candidate.direction &&
      port.dataType === candidate.dataType && port.required === candidate.required && !!port.multiple === !!candidate.multiple
  })
}

export function imageResolutionManifest(node: Node, manifests: readonly NodeManifest[]) {
  if (node.type !== 'ai.image.generate@1') return undefined
  const candidates = manifests.filter(item => item.executable && item.availability === 'available' &&
    item.typeId === node.type && item.nodeSchemaVersion === node.nodeSchemaVersion && item.configSchema.properties.size)
  if (!isManagedOutputVersion(node.registryVersion)) {
    return candidates.find(item => !isManagedOutputVersion(item.registryVersion) &&
      item.inputs.length === node.inputs.length && item.inputs.every(port => node.inputs.some(input => input.id === port.id)))
  }

  // The v3 registration adds size to the same v2 managed generator and port contract.
  const sizedVersion = node.registryVersion.replace(/-v2-canvas-output-v1$/, '-v3-canvas-output-v1')
  const compatible = candidates.filter(item => samePorts(node.inputs, item.inputs) && samePorts(node.outputs, item.outputs))
  return compatible.find(item => item.registryVersion === node.registryVersion) ??
    compatible.find(item => item.registryVersion === sizedVersion)
}

export function managedOutputManifest(manifests:readonly NodeManifest[],type:'text'|'image'){
  const typeId=type==='text'?'ai.text.generate@1':'ai.image.generate@1'
  const candidates=manifests.filter(item=>item.typeId===typeId&&item.executable&&item.availability==='available'&&isManagedOutputVersion(item.registryVersion))
  return candidates.find(item=>item.nodeSchemaVersion===2)??candidates[0]
}
