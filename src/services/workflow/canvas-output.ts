import { apiClient, ApiClientError } from '@/api/client'
import type { WorkflowImageSize } from '@/infrastructure/repository/workflow-image-sizes'
import type { RunDetail } from './canvas-execution'

export const canvasOutputExecutionErrors: Record<string, string> = {
  input_validation: '输入不符合此生成类型的要求。请检查连接和输入内容。',
  prompt_too_long: '输入文本过长。请缩短文本后重试。',
  provider_rejected: '当前模型拒绝了这组输入。请调整内容后重试。',
  model_calls_disabled: '当前项目无法调用模型。',
  executor_unavailable: '当前服务未启用此生成类型。',
  output_validation: '生成结果未通过校验。请重试。',
}

export type CanvasOutputType = 'text' | 'image'
export type CanvasOutputSourceSummary = {
  portId: string
  sourceKind: 'instruction' | 'definition'|'asset'|'canvas'|'output'
  sourceLabel: string
  revision: number|null
  detail?: string
}
export type CanvasOutputVersionSource = {
  inputRevision: number|null
  action: 'generate'|'iterate'|'branch'|null
  baseResult?: { executionId: string; outputId: string }
  instructionCount: number
  inputs: CanvasOutputSourceSummary[]
}
type CanvasOutputState = 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled' | 'outcome_unknown'

export type CanvasOutput = {
  id: string
  objectId: string
  definitionId: string
  definitionRevision: number
  nodeId: string
  resultPortId: string
  generationType: CanvasOutputType
  imageResult?: { width: number; height: number; aspectRatio?: string }
  imageDefaults?: { size?: WorkflowImageSize; resolutionSelection: boolean }
  typeLocked: boolean
  currentVersion: number | null
  currentExecutionId: string | null
  currentOutputId: string | null
  selectionRevision: number
  lastExecutionId: string | null
  retiredAt: string | null
  executionState: CanvasOutputState | null
  retryIteration?: {baseResult:CanvasOutputResultRef;instruction:string;selectionRevision:number}
  sourcesUpdated: boolean
  source?: CanvasOutputVersionSource|null
}

export type CanvasOutputResultRef = { executionId: string; outputId: string }
export type CanvasOutputResult = CanvasOutputResultRef & {
  version: number
  createdAt: string
  dataType: 'text@1' | 'material.image@1'
  mediaType: 'image/png' | 'image/jpeg' | null
  simulation: boolean
  source?: CanvasOutputVersionSource|null
}

type HistoryPage = { items: CanvasOutputResult[]; nextBeforeVersion: number | null }
export type CanvasOutputMutation = { canvasRevision: number; definitionRevision: number }
type ConfigureReceipt = CanvasOutputMutation & { output: Omit<CanvasOutput, 'executionState' | 'sourcesUpdated'> }
type ConfigureInput = { generationType: CanvasOutputType; expectedCanvasRevision: number }
type CreateInput = ConfigureInput & { definitionId: string; definitionRevision: number; nodeId: string }
type SelectInput = CanvasOutputResultRef & { expectedSelectionRevision: number }
type ContinuationInput = { baseResult: CanvasOutputResultRef; expectedSelectionRevision: number }
export type CanvasOutputExecution = { expectedCanvasRevision: number } & (
  | { action: 'generate' | 'regenerate'; aspectRatio?: string; imageSize?: WorkflowImageSize }
  | ({ action: 'iterate' } & ContinuationInput & ({ instruction: string; instructionEdgeIds?: string[] } | { instruction?: never; instructionEdgeIds: string[] }))
  | ({ action: 'branch'; name?: string; instructionEdgeIds: string[] } & ContinuationInput)
)
export type CanvasOutputExecutionReceipt = CanvasOutputMutation & { executionId: string; outputInstanceId: string; replayed: boolean }

export function canvasOutputIsActive(state: CanvasOutput['executionState']) {
  return state === 'queued' || state === 'running' || state === 'waiting_approval'
}

function outputCollection(projectId: string, canvasId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/workflow-outputs` as const
}

function instancePath(projectId: string, canvasId: string, id: string) {
  return `${outputCollection(projectId, canvasId)}/${encodeURIComponent(id)}` as const
}

function executionPath(projectId: string, executionId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(executionId)}` as const
}

export function canvasOutputResultPath(projectId: string, result: CanvasOutputResultRef) {
  return `${executionPath(projectId, result.executionId)}/outputs/${encodeURIComponent(result.outputId)}` as const
}

export async function listCanvasOutputs(projectId: string, canvasId: string, signal?: AbortSignal) {
  const { items } = await apiClient.get<{ items: CanvasOutput[] }>(outputCollection(projectId, canvasId), signal)
  return items.filter(item => !item.retiredAt)
}

export function createCanvasOutput(projectId: string, canvasId: string, input: CreateInput) {
  return apiClient.post<ConfigureReceipt>(outputCollection(projectId, canvasId), { version: 1, ...input })
}

export function configureCanvasOutput(projectId: string, canvasId: string, id: string, input: ConfigureInput) {
  return apiClient.patch<ConfigureReceipt>(instancePath(projectId, canvasId, id), { version: 1, ...input })
}

export function readCanvasOutputHistory(projectId: string, canvasId: string, id: string, signal: AbortSignal, beforeVersion?: number) {
  const page = beforeVersion === undefined ? '' : `?beforeVersion=${beforeVersion}`
  return apiClient.get<HistoryPage>(`${instancePath(projectId, canvasId, id)}/history${page}`, signal)
}

export function selectCanvasOutputResult(projectId: string, canvasId: string, id: string, input: SelectInput) {
  return apiClient.patch(`${instancePath(projectId, canvasId, id)}/selection`, { version: 1, ...input })
}

export function createCanvasOutputRegenerationDraft(projectId: string, canvasId: string, id: string, expectedCanvasRevision: number) {
  return apiClient.post<CanvasOutputMutation & { outputInstanceId: string }>(
    `${instancePath(projectId, canvasId, id)}/regeneration-draft`, { version: 1, expectedCanvasRevision },
  )
}

export function executeCanvasOutput(projectId: string, canvasId: string, id: string, input: CanvasOutputExecution, key?: string) {
  return apiClient.post<CanvasOutputExecutionReceipt>(`${instancePath(projectId, canvasId, id)}/executions`, { version: 1, ...input }, key)
}

export function readCanvasOutputExecution(projectId: string, executionId: string, signal?: AbortSignal) {
  return apiClient.get<RunDetail>(executionPath(projectId, executionId), signal)
}

export async function cancelCanvasOutputExecution(projectId: string, executionId: string) {
  const run = await readCanvasOutputExecution(projectId, executionId)
  const canCloseUnknownCancellation = run.recoveryState === 'outcome_unknown' && run.cancelRequested
  if (!canCloseUnknownCancellation && (!run.canCancel || run.cancelRequested)) return
  await apiClient.post(`${executionPath(projectId, executionId)}/cancel`, { expectedRevision: run.revision })
}

export function canvasOutputProblem(cause: unknown, fallback: string) {
  if (!(cause instanceof ApiClientError)) return cause instanceof Error && /\p{Script=Han}/u.test(cause.message) ? cause.message : fallback
  const messages: Record<string, string> = {
    CANVAS_REVISION_CONFLICT: '画布已更新，请读取最新版本后重试。',
    OUTPUT_SELECTION_CONFLICT: '当前采用结果已更新，请核对后重试。',
    OUTPUT_TYPE_LOCKED: '首次成功后，结果类型已锁定。',
    OUTPUT_BUSY: '已有生成正在处理或等待确认。',
    OUTPUT_BINDING_CONFLICT: '画布绑定已更新，请重新打开画布后重试。',
    INVALID_WORKFLOW_BINDING: 'Output 与当前画布绑定不一致，请重新打开画布后重试。',
    WORKFLOW_MEDIA_UNAVAILABLE: '图片服务已启用，但当前运行环境缺少 Linux 媒体 Worker，暂不能输出图片。',
    WORKFLOW_IMAGE_QUOTA_EXCEEDED: '项目的图片额度不足。',
    UNSUPPORTED_NODE_CAPABILITY: '当前项目未启用所选结果类型的生成能力。',
    INVALID_WORKFLOW_GRAPH: '现有连线与端口类型或连接数量不匹配。请检查连线。',
    NETWORK_ERROR: '连接中断，请重试。',
    REQUEST_TIMEOUT: '请求超时，请重试。',
  }
  return messages[cause.code] ?? (/\p{Script=Han}/u.test(cause.message) ? cause.message : fallback)
}
