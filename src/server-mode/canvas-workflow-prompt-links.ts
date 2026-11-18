import type { WorkflowDefinitionV2 } from '../infrastructure/repository/domain.ts'

type Edge = WorkflowDefinitionV2['edges'][number]

export function canvasMainPromptLink(
  edges: readonly Edge[],
  sourceId: string,
  generatorId: string,
): Edge | undefined {
  return edges.find(edge => edge.relationType === 'data' &&
    edge.from.nodeId === sourceId && edge.from.portId === 'text' &&
    edge.to.nodeId === generatorId && edge.to.portId === 'prompt')
}

export function saveCanvasMainPromptLink(
  previous: Edge | undefined,
  sourceId: string,
  generatorId: string,
  connected: boolean,
): Edge[] {
  if (!connected) return []
  return [previous ?? {
    id: `prompt-${generatorId}`,
    relationType: 'data',
    from: { nodeId: sourceId, portId: 'text' },
    to: { nodeId: generatorId, portId: 'prompt' },
  }]
}
