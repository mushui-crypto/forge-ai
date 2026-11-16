import type { NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import { WorkflowExecutionApiError } from './api.ts'
import { safeNodeValue } from './executor.ts'

export const workflowTextTemplateId = 'text.generate.v1'
export const workflowImageTextTemplateId = 'image-text.generate.v1'
export type WorkflowTextIntegration = {
  registry: NodeRegistry
  projectId: string | null
  model: string
  imageModel?: string
  maxPromptBytes: number
  simulation: boolean
  multiImageFixture?: boolean
  dispatchLimits?: {text:number|null;image:number|null}
}

export function readTextTemplateInput(body: Record<string, unknown>, maxPromptBytes: number, imageEnabled=false) {
  const { templateId, prompt } = body
  if (Object.keys(body).some(key => key !== 'templateId' && key !== 'prompt') ||
      (templateId !== workflowTextTemplateId && !(imageEnabled&&templateId===workflowImageTextTemplateId)) || typeof prompt !== 'string' ||
      !prompt.trim() || Buffer.byteLength(prompt) > maxPromptBytes || !safeNodeValue(prompt)) {
    throw new WorkflowExecutionApiError(422, 'VALIDATION', 'A supported template and valid UTF-8 prompt are required.')
  }
  return { templateId, prompt }
}

export function textTemplateDefinition(integration: WorkflowTextIntegration, prompt: string, withImage=false) {
  const version = `forge-workflow-d2-${integration.simulation ? 'stub' : 'tokenbox'}-v1`
  function node(id: string, type: string, parameters: Record<string, string>) {
    const manifest = integration.registry.resolve(type, 1, version)
    if (!manifest?.executable) throw new WorkflowExecutionApiError(503, 'CAPABILITY_UNAVAILABLE', 'Text template is unavailable.')
    return { id, type, nodeSchemaVersion: manifest.nodeSchemaVersion, registryVersion: manifest.registryVersion, parameters, inputs: manifest.inputs, outputs: manifest.outputs }
  }
  return {
    name: withImage ? 'Image and Text Generation' : 'Text Generation',
    schemaVersion: 2,
    nodes: [node('prompt', 'asset.text@1', { text: prompt }), node('generate', 'ai.text.generate@1', { model: integration.model }), ...(withImage?[node('image','ai.image.generate@1',{model:integration.imageModel!})]:[])],
    edges: [{ id: 'prompt-to-generate', relationType: 'data', from: { nodeId: 'prompt', portId: 'text' }, to: { nodeId: 'generate', portId: 'prompt' } }, ...(withImage?[{id:'prompt-to-image',relationType:'data',from:{nodeId:'prompt',portId:'text'},to:{nodeId:'image',portId:'prompt'}}]:[])],
  }
}
