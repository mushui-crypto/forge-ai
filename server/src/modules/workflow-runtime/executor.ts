import type { WorkflowImageSize } from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import type { Json } from '../../../../src/infrastructure/repository/contract.ts'
import type { DeepReadonly, WorkflowPort } from '../../../../src/infrastructure/repository/domain.ts'
import type { NodeManifest, NodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'

export type NodeErrorClass = 'graph_contract' | 'executor_unavailable' | 'input_validation' | 'prompt_too_long' | 'output_validation' | 'transient' | 'dispatch_limit' | 'model_calls_disabled' | 'model_concurrency_limit' | 'provider_rejected' | 'definitive' | 'outcome_unknown' | 'cancelled' | 'authorization'
export class NodeExecutionError extends Error {
  readonly classification: NodeErrorClass
  constructor(classification: NodeErrorClass) { super(classification); this.name = 'NodeExecutionError'; this.classification = classification }
}
export type PortValues = Record<string, Json>
export type ExecutorBinding = { nodeId: string; type: string; nodeSchemaVersion: number; registryVersion: string; executorId: string; executorVersion: string; manifest: NodeManifest }
export type WorkflowModelResult = {model:string;requestId:string|null;usage:Record<string,number|null>}
export const canvasOutputType='output.canvas@1'

export const canvasImageSource = {
  type:'asset.image@1',
  nodeSchemaVersion:2,
  registryVersion:'forge-workflow-d2-tokenbox-reference-v1',
} as const

export const canvasOutputExecutorSuffix = '-canvas-output-v1'

export function isCanvasOutputGenerator(node: { type: string; registryVersion?: unknown }): boolean {
  return (node.type === 'ai.text.generate@1' || node.type === 'ai.image.generate@1') &&
    typeof node.registryVersion === 'string' && node.registryVersion.endsWith(canvasOutputExecutorSuffix)
}

export function isCanvasImageSource(node:{type:string;nodeSchemaVersion:number;registryVersion:string}):boolean {
  return node.type===canvasImageSource.type&&node.nodeSchemaVersion===canvasImageSource.nodeSchemaVersion&&node.registryVersion===canvasImageSource.registryVersion
}

export type VerifiedImageInput = {bytes: Uint8Array; mediaType: string}
export type NodeExecutionContext = { projectId: string; executionId: string; nodeRunId: string; attempt: number; operationId: string; fencingToken: string; parameters: DeepReadonly<Json>; outputImage?: {aspectRatio?: string; imageSize?: WorkflowImageSize}; inputs: PortValues; verifiedImageInput?:(portId:string)=>VerifiedImageInput|undefined; verifiedImageInputs?:(portId:string)=>readonly VerifiedImageInput[]; readAssetImage?:()=>Promise<Json>; signal: AbortSignal; reserveModelDispatch?:(limit:number|null,provider?:'stub'|'tokenbox',kind?:'text'|'image',maxOutputTokens?:number)=>Promise<void>; recordModelResult?:(result:WorkflowModelResult)=>void }
export interface NodeExecutor {
  type: string; nodeSchemaVersion: number; registryVersion: string; executorId: string; executorVersion: string
  inputSchema: readonly WorkflowPort[]; outputSchema: readonly WorkflowPort[]
  execute(context: NodeExecutionContext): Promise<{ outputs: PortValues; media?: import('./output-staging.ts').OutputMedia[] }>
}
export function safeNodeValue(value: unknown, depth = 0): value is Json {
  if (depth > 32) return false
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return !/^(data:|blob:|javascript:)|\bBearer\s+|\bsk-[a-z0-9]{8,}/i.test(value)
  if (Array.isArray(value)) return value.every(v => safeNodeValue(v, depth + 1))
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.entries(value).every(([k,v]) => !/(apikey|accesstoken|authorization|credential|password|privatekey)/i.test(k.replace(/[^a-z]/gi,'')) && safeNodeValue(v,depth+1))
}
export function validatePortValues(schema: readonly WorkflowPort[], values: PortValues, kind: 'input_validation'|'output_validation'): void {
  if (!safeNodeValue(values) || Array.isArray(values) || !values || Object.keys(values).some(k => !schema.some(p => p.id === k))) throw new NodeExecutionError(kind)
  for (const p of schema) {
    if (!(p.id in values)) { if (p.required) throw new NodeExecutionError(kind); continue }
    const valid = (v: Json) => p.dataType === 'text@1' ? typeof v === 'string' : p.dataType === 'boolean@1' ? typeof v === 'boolean' : p.dataType === 'json@1' ? safeNodeValue(v) : p.dataType === 'asset-version@1' ? typeof v === 'string' && v.length > 0 : p.dataType==='material.image@1' ? !!v&&typeof v==='object'&&!Array.isArray(v)&&v.kind==='material'&&typeof v.materialId==='string'&&typeof v.sha256==='string' : false
    if (p.multiple ? !Array.isArray(values[p.id]) || !(values[p.id] as Json[]).every(valid) : !valid(values[p.id])) throw new NodeExecutionError(kind)
  }
}
function schemaKey(value:unknown):string { if(Array.isArray(value))return '['+value.map(schemaKey).join(',')+']';if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+schemaKey(v)).join(',')+'}';return JSON.stringify(value) }
export class NodeExecutorRegistry {
  private readonly executors: readonly NodeExecutor[]
  constructor(definitions: NodeRegistry, executors: readonly NodeExecutor[] = [], historical: readonly NodeExecutor[] = []) {
    const keys = new Set<string>()
    for (const e of executors) {
      const m = definitions.resolve(e.type,e.nodeSchemaVersion,e.registryVersion), key = JSON.stringify([e.type,e.nodeSchemaVersion,e.registryVersion,e.executorVersion])
      if (!m || !m.executable || m.executorId !== e.executorId || m.adapterVersion !== e.executorVersion || schemaKey(m.inputs) !== schemaKey(e.inputSchema) || schemaKey(m.outputs) !== schemaKey(e.outputSchema) || keys.has(key)) throw new NodeExecutionError('executor_unavailable')
      keys.add(key)
    }
    this.executors = [...executors,...historical]
  }
  resolve(b: ExecutorBinding): NodeExecutor {
    const e = this.executors.find(e => e.type===b.type && e.nodeSchemaVersion===b.nodeSchemaVersion && e.registryVersion===b.registryVersion && e.executorId===b.executorId && e.executorVersion===b.executorVersion &&
      schemaKey(e.inputSchema)===schemaKey(b.manifest.inputs) && schemaKey(e.outputSchema)===schemaKey(b.manifest.outputs))
    if (!e) throw new NodeExecutionError('executor_unavailable')
    return e
  }
}
/** Test-only injected executor; never registered by the production composition root. */
export function createFakeExecutor(manifest: NodeManifest, behavior: { delayMs?: number; fail?: NodeErrorClass; outputs?: PortValues; transform?: (context: NodeExecutionContext) => PortValues } = {}) {
  const calls: NodeExecutionContext[] = []
  const executor: NodeExecutor = {
    type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,executorId:manifest.executorId!,executorVersion:manifest.adapterVersion!,inputSchema:manifest.inputs,outputSchema:manifest.outputs,
    async execute(context) {
      calls.push(context)
      if (context.signal.aborted) throw new NodeExecutionError('cancelled')
      if (behavior.delayMs) await new Promise<void>((resolve,reject) => {
        const abort = () => { clearTimeout(timer); context.signal.removeEventListener('abort',abort); reject(new NodeExecutionError('cancelled')) }
        const timer = setTimeout(() => { context.signal.removeEventListener('abort',abort); resolve() },behavior.delayMs)
        context.signal.addEventListener('abort',abort,{once:true})
      })
      if (behavior.fail) throw new NodeExecutionError(behavior.fail)
      return { outputs: structuredClone(behavior.transform?.(context) ?? behavior.outputs ?? {}) }
    },
  }
  return {executor,calls}
}
