import type { Json } from '../../infrastructure/repository/contract.ts'
import type {
  PersistedWorkflowDefinition,
  WorkflowDefinitionV2,
  WorkflowImageInput,
} from '../../infrastructure/repository/domain.ts'
import { isManagedOutputVersion } from '../../server-mode/workflow-editor-manifests.ts'
import type { CanvasObjectView } from '../../presentation/canvas-mapper.ts'

export type VisualAnchorPromptRef = {
  id: string
  name: string
  promptHint?: string | null
  assetId?: string | null
  versionId?: string | null
}

export type WorkflowVisualAnchorSelection = {
  styleAnchor: VisualAnchorPromptRef | null
  characterAnchors: VisualAnchorPromptRef[]
}

export type WorkflowApplyAnalysis = {
  definition: PersistedWorkflowDefinition
  isV2: boolean
  isLegacyCanvasOutput: boolean
  inputKind: 'text' | 'image'
  matchedInputNodeId: string | null
  matchedInputPortId: string | null
  matchedInputLabel: string | null
  /** True when the matched input is an asset.text@1 or asset.image@1 node rather than a direct AI port. */
  matchedAssetInputNode: boolean
  outputNodeId: string | null
  outputType: 'text' | 'image'
  stepCount: number
  aiCallMax: number
}

export function composeVisualAnchorInstruction(
  anchors?: WorkflowVisualAnchorSelection | null,
): string {
  if (!anchors) return ''
  const parts: string[] = []
  if (anchors.styleAnchor) {
    const detail = anchors.styleAnchor.promptHint?.trim()
    parts.push(
      detail
        ? `整体画风保持 ${anchors.styleAnchor.name}（${detail}）`
        : `整体画风保持 ${anchors.styleAnchor.name}`,
    )
  }
  if (anchors.characterAnchors.length > 0) {
    const chars = anchors.characterAnchors
      .map(item => {
        const detail = item.promptHint?.trim()
        return detail ? `${item.name}（${detail}）` : item.name
      })
      .join('、')
    parts.push(`角色造型参考 ${chars}`)
  }
  return parts.join(' + ')
}

export function composeAnchoredPrompt(
  basePrompt: string,
  anchors?: WorkflowVisualAnchorSelection | null,
): string {
  const instruction = composeVisualAnchorInstruction(anchors)
  if (!instruction) return basePrompt
  const trimmed = basePrompt.trim()
  if (!trimmed) return `[${instruction}]`
  return `[${instruction}]\n${basePrompt}`
}

function isV2Definition(definition: PersistedWorkflowDefinition): definition is WorkflowDefinitionV2 {
  return 'schemaVersion' in definition && definition.schemaVersion === 2
}

export function isCanvasImageApplyTarget(object: CanvasObjectView): boolean {
  return object.textMode !== 'canvas' && Boolean(object.material || object.domainKind === 'image')
}

export function isCanvasTextApplyTarget(object: CanvasObjectView): boolean {
  return (
    !isCanvasImageApplyTarget(object) &&
    (object.textMode === 'canvas' || object.domainKind === 'text' || object.text !== undefined)
  )
}

export function analyzeWorkflowForObject(
  definition: PersistedWorkflowDefinition,
  object: CanvasObjectView,
): WorkflowApplyAnalysis {
  const isV2 = isV2Definition(definition)
  const inputKind: 'text' | 'image' = isCanvasImageApplyTarget(object) ? 'image' : 'text'
  const isLegacyCanvasOutput = definition.nodes.some(node => node.type === 'output.canvas@1')
  const aiCallMax = definition.nodes.filter(node => node.type.startsWith('ai.')).length

  if (!isV2) {
    const outputNode =
      definition.nodes.find(
        node =>
          node.type === 'ai.image.generate@1' ||
          node.type === 'ai.text.generate@1' ||
          node.type === 'ai.image.describe@1',
      ) ??
      definition.nodes.find(node => node.type === 'output.canvas@1') ??
      null
    return {
      definition,
      isV2: false,
      isLegacyCanvasOutput,
      inputKind,
      matchedInputNodeId: null,
      matchedInputPortId: null,
      matchedInputLabel: null,
      matchedAssetInputNode: false,
      outputNodeId: outputNode?.id ?? null,
      outputType:
        outputNode?.type === 'ai.text.generate@1' || outputNode?.type === 'ai.image.describe@1'
          ? 'text'
          : 'image',
      stepCount: definition.nodes.length,
      aiCallMax,
    }
  }

  const { nodes, edges } = definition

  // Primary output node: prefer managed output or AI generation node.
  const outputNode =
    nodes.find(node => isManagedOutputVersion(node.registryVersion)) ??
    nodes.find(
      node =>
        node.type === 'ai.image.generate@1' ||
        node.type === 'ai.text.generate@1' ||
        node.type === 'ai.image.describe@1',
    ) ??
    nodes.find(node => node.type === 'output.canvas@1') ??
    null

  const outputType: 'text' | 'image' =
    outputNode?.type === 'ai.text.generate@1' || outputNode?.type === 'ai.image.describe@1'
      ? 'text'
      : 'image'

  let matchedInputNodeId: string | null = null
  let matchedInputPortId: string | null = null
  let matchedInputLabel: string | null = null
  let matchedAssetInputNode = false

  if (inputKind === 'text') {
    const assetTextNodes = nodes.filter(node => node.type === 'asset.text@1')
    const preferredTextNode =
      assetTextNodes.find(node =>
        edges.some(edge => edge.from.nodeId === node.id && edge.to.portId === 'prompt'),
      ) ?? assetTextNodes[0]

    if (preferredTextNode) {
      matchedInputNodeId = preferredTextNode.id
      matchedInputPortId = preferredTextNode.outputs[0]?.id ?? 'text'
      matchedInputLabel = preferredTextNode.name?.trim() || '提示词输入'
      matchedAssetInputNode = true
    } else if (outputNode) {
      const promptPort = outputNode.inputs.find(port => port.dataType === 'text@1')
      if (promptPort) {
        matchedInputNodeId = outputNode.id
        matchedInputPortId = promptPort.id
        matchedInputLabel = promptPort.name || '提示词'
      }
    }
  } else {
    const assetImageNodes = nodes.filter(node => node.type === 'asset.image@1')
    const preferredImageNode =
      assetImageNodes.find(node =>
        edges.some(
          edge =>
            edge.from.nodeId === node.id &&
            (edge.to.portId === 'reference' || edge.to.portId === 'image'),
        ),
      ) ?? assetImageNodes[0]

    if (preferredImageNode) {
      matchedInputNodeId = preferredImageNode.id
      matchedInputPortId = preferredImageNode.outputs[0]?.id ?? 'image'
      matchedInputLabel = preferredImageNode.name?.trim() || '参考图输入'
      matchedAssetInputNode = true
    } else if (outputNode) {
      const imagePort = outputNode.inputs.find(port => port.dataType === 'material.image@1')
      if (imagePort) {
        matchedInputNodeId = outputNode.id
        matchedInputPortId = imagePort.id
        matchedInputLabel = imagePort.name || '参考图'
      }
    }
  }

  return {
    definition,
    isV2: true,
    isLegacyCanvasOutput,
    inputKind,
    matchedInputNodeId,
    matchedInputPortId,
    matchedInputLabel,
    matchedAssetInputNode,
    outputNodeId: outputNode?.id ?? null,
    outputType,
    stepCount: nodes.length,
    aiCallMax,
  }
}

export function resolveCanvasObjectImageAsset(object: CanvasObjectView): WorkflowImageInput | null {
  const ref = object.references?.find(item => item.assetId && item.versionId)
  return ref?.assetId && ref.versionId ? { assetId: ref.assetId, versionId: ref.versionId } : null
}

function asRecord(value: unknown): Record<string, Json> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : {}
}

export function applyCanvasInputToWorkflowNodes(
  nodes: WorkflowDefinitionV2['nodes'],
  analysis: WorkflowApplyAnalysis,
  input: { text?: string; image?: WorkflowImageInput; anchors?: WorkflowVisualAnchorSelection },
): WorkflowDefinitionV2['nodes'] {
  const anchorInstruction = composeVisualAnchorInstruction(input.anchors)
  const shouldInjectImageAnchorPrompt =
    analysis.inputKind === 'image' && Boolean(anchorInstruction) && Boolean(analysis.outputNodeId)
  if (!analysis.matchedInputNodeId && !shouldInjectImageAnchorPrompt) return nodes

  return nodes.map(node => {
    if (node.id === analysis.matchedInputNodeId) {
      const existingParams = asRecord(node.parameters)
      const existingSettings = node.inputSettings ?? {}

      if (analysis.inputKind === 'text' && input.text !== undefined) {
        const resolvedText = composeAnchoredPrompt(input.text, input.anchors)
        if (analysis.matchedAssetInputNode) {
          return {
            ...node,
            parameters: { ...existingParams, text: resolvedText },
            inputSettings: { ...existingSettings, text: resolvedText },
          }
        }
        return {
          ...node,
          parameters: {
            ...existingParams,
            [analysis.matchedInputPortId || 'prompt']: resolvedText,
          },
        }
      }

      if (analysis.inputKind === 'image' && input.image) {
        if (analysis.matchedAssetInputNode) {
          return {
            ...node,
            parameters: {
              ...existingParams,
              assetId: input.image.assetId,
              versionId: input.image.versionId,
            },
            inputSettings: {
              ...existingSettings,
              image: { assetId: input.image.assetId, versionId: input.image.versionId },
            },
          }
        }
        const existingPrompt = typeof existingParams.prompt === 'string' ? existingParams.prompt : ''
        return {
          ...node,
          parameters: {
            ...existingParams,
            assetId: input.image.assetId,
            versionId: input.image.versionId,
            ...(anchorInstruction
              ? { prompt: composeAnchoredPrompt(existingPrompt, input.anchors) }
              : {}),
          },
        }
      }
    }

    if (shouldInjectImageAnchorPrompt && node.id === analysis.outputNodeId) {
      const existingParams = asRecord(node.parameters)
      const existingPrompt = typeof existingParams.prompt === 'string' ? existingParams.prompt : ''
      return {
        ...node,
        parameters: {
          ...existingParams,
          prompt: composeAnchoredPrompt(existingPrompt, input.anchors),
        },
      }
    }

    return node
  })
}

export function buildCanvasInputReferences(
  object: CanvasObjectView,
  outputObjectId: string,
  definitionId: string,
  analysis: WorkflowApplyAnalysis,
) {
  const targetNodeId = analysis.matchedAssetInputNode ? analysis.outputNodeId : analysis.matchedInputNodeId
  if (!targetNodeId) return null
  const targetPortId = analysis.matchedAssetInputNode
    ? analysis.inputKind === 'image'
      ? 'reference'
      : 'prompt'
    : (analysis.matchedInputPortId ?? (analysis.inputKind === 'image' ? 'reference' : 'prompt'))

  const currentRefs = object.references ?? []
  const exists = currentRefs.some(
    ref =>
      ref.objectId === outputObjectId &&
      ref.workflowInput?.definitionId === definitionId &&
      ref.workflowInput.nodeId === targetNodeId,
  )
  if (exists) return null

  return [
    ...currentRefs,
    {
      objectId: outputObjectId,
      workflowInput: { definitionId, nodeId: targetNodeId, portId: targetPortId },
    },
  ]
}
