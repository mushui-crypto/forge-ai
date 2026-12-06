import type { NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import { WorkflowExecutionApiError } from './api.ts'
import { safeNodeValue } from './executor.ts'

export const workflowTextTemplateId = 'text.generate.v1'
export const workflowImageTemplateId = 'image.generate.v1'
export const workflowImageTextTemplateId = 'image-text.generate.v1'
export type WorkflowTextIntegration = {
  registry: NodeRegistry
  projectId: string | null
  model: string
  resolveModel?: () => Promise<string | null>
  imageModel?: string
  resolveImageModel?: () => Promise<string | null>
  maxPromptBytes: number
  simulation: boolean
  multiImageFixture?: boolean
  dispatchLimits?: {text:number|null;image:number|null}
}

export function readTextTemplateInput(body: Record<string, unknown>, maxPromptBytes: number, imageEnabled=false, imageModel?:string) {
  const { templateId, prompt, model } = body
  const imageOnly=templateId===workflowImageTemplateId
  if (Object.keys(body).some(key => key !== 'templateId' && key !== 'prompt' && !(imageOnly&&key==='model')) ||
      (templateId !== workflowTextTemplateId && !(imageEnabled&&templateId===workflowImageTextTemplateId) && !(imageOnly&&imageModel&&model===imageModel)) || typeof prompt !== 'string' ||
      !prompt.trim() || Buffer.byteLength(prompt) > maxPromptBytes || !safeNodeValue(prompt)) {
    throw new WorkflowExecutionApiError(422, 'VALIDATION', 'A supported template and valid UTF-8 prompt are required.')
  }
  return { templateId, prompt, ...(imageOnly?{model}:{}) }
}

export function textTemplateDefinition(integration: WorkflowTextIntegration, prompt: string, mode: boolean | 'image'=false) {
  const version = `forge-workflow-d2-${integration.simulation ? 'stub' : 'tokenbox'}-v1`
  function node(id: string, type: string, parameters: Record<string, string>) {
    const unified=integration.registry.manifests.find(item=>item.typeId===type&&item.executable&&
      (type==='ai.image.generate@1'&&item.inputs.some(port=>port.id==='reference'&&!port.required)||
       type==='ai.text.generate@1'&&item.inputs.some(port=>port.id==='image')))
    const manifest = unified??integration.registry.resolve(type, 1, version)
    if (!manifest?.executable) throw new WorkflowExecutionApiError(503, 'CAPABILITY_UNAVAILABLE', 'Text template is unavailable.')
    return { id, type, nodeSchemaVersion: manifest.nodeSchemaVersion, registryVersion: manifest.registryVersion, parameters, inputs: manifest.inputs, outputs: manifest.outputs }
  }
  if(mode==='image'){
    if(!integration.imageModel)throw new WorkflowExecutionApiError(503,'CAPABILITY_UNAVAILABLE','Image generation is unavailable.')
    return {
      name:'图片生成',schemaVersion:2,
      nodes:[node('prompt','asset.text@1',{text:prompt}),node('generate','ai.image.generate@1',{model:integration.imageModel})],
      edges:[{id:'prompt-to-generate',relationType:'data',from:{nodeId:'prompt',portId:'text'},to:{nodeId:'generate',portId:'prompt'}}],
    }
  }
  const withImage=mode
  return {
    name: withImage ? 'Image and Text Generation' : 'Text Generation',
    schemaVersion: 2,
    nodes: [node('prompt', 'asset.text@1', { text: prompt }), node('generate', 'ai.text.generate@1', { model: integration.model }), ...(withImage?[node('image','ai.image.generate@1',{model:integration.imageModel!})]:[])],
    edges: [{ id: 'prompt-to-generate', relationType: 'data', from: { nodeId: 'prompt', portId: 'text' }, to: { nodeId: 'generate', portId: 'prompt' } }, ...(withImage?[{id:'prompt-to-image',relationType:'data',from:{nodeId:'prompt',portId:'text'},to:{nodeId:'image',portId:'prompt'}}]:[])],
  }
}
