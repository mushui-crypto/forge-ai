import { useEffect, useRef, useState } from 'react'
import { Check, GitBranch, History, LockKeyhole, PackageCheck, Play, RotateCcw } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { ApiClientError } from '@/api/client'
import { CanvasTextPromotion } from '@/server-mode/CanvasTextPromotion'
import { OutputCardAssetDialog } from '@/server-mode/OutputCardAssetDialog'
import { OutputPreview } from '@/server-mode/WorkflowOutputCards'
import { WorkflowOutputNode } from '@/server-mode/WorkflowOutputNode'
import type { PromotedAsset } from '@/server-mode/promotion-intent'
import {
  cancelCanvasOutputExecution, canvasOutputIsActive, canvasOutputProblem, canvasOutputResultPath,
  configureCanvasOutput, executeCanvasOutput, readCanvasOutputExecution, readCanvasOutputHistory,
  selectCanvasOutputResult, type CanvasOutput, type CanvasOutputExecution, type CanvasOutputMutation,
  type CanvasOutputResult, type CanvasOutputResultRef, type CanvasOutputType,
} from '@/services/workflow/canvas-output'
import type { RunDetail } from '@/services/workflow/canvas-execution'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import './canvas-managed-output.css'

type Instruction = { id: string; label: string }
type Command = { key: string; input: CanvasOutputExecution }
type ResultTarget = CanvasOutputResultRef & { version: number | null; generationType: CanvasOutputType }
type HistoryView = { key: string; items: CanvasOutputResult[]; next: number | null; error?: string }
type Props = {
  projectId: string
  canvasId: string
  actorId: string
  output: CanvasOutput
  name: string
  selected?: boolean
  disabled?: boolean
  availableTypes?: readonly CanvasOutputType[]
  executionBlocked?: string
  instructions: readonly Instruction[]
  attestCanvas: () => Promise<number>
  onChanged: (mutation?: CanvasOutputMutation) => Promise<void> | void
  onBranch?: (outputInstanceId: string) => void
  onOpenAsset?: (target: PromotedAsset) => void
}

const typeLabels = { text: 'Text', image: 'Image' } as const
const executionLabels: Record<NonNullable<CanvasOutput['executionState']>, string> = {
  queued: '等待执行', running: '生成中', waiting_approval: '等待审核', completed: '已生成',
  failed: '生成失败', cancelled: '已取消', outcome_unknown: '结果待确认',
}
const executionErrors: Record<string, string> = {
  input_validation: '输入不符合此生成类型的要求。请检查连接和输入内容。',
  prompt_too_long: '输入文本过长。请缩短文本后重试。',
  provider_rejected: '当前模型拒绝了这组输入。请调整内容后重试。',
  model_calls_disabled: '当前项目无法调用模型。',
  executor_unavailable: '当前服务未启用此生成类型。',
  output_validation: '生成结果未通过校验。请重试。',
}

function recoverCommand(storageKey: string): Command | null {
  const stored = sessionStorage.getItem(storageKey)
  if (!stored) return null
  const command: Command = JSON.parse(stored)
  const input = command?.input
  if (typeof command?.key !== 'string' || !command.key || !input || !Number.isSafeInteger(input.expectedCanvasRevision) ||
    input.action !== 'generate' && ((input.action !== 'iterate' && input.action !== 'branch') ||
      typeof input.baseResult?.executionId !== 'string' || typeof input.baseResult?.outputId !== 'string' ||
      !Number.isSafeInteger(input.expectedSelectionRevision) || !Array.isArray(input.instructionEdgeIds) ||
      !input.instructionEdgeIds.length || !input.instructionEdgeIds.every(id => typeof id === 'string'))) {
    throw Error('Invalid Output command')
  }
  return command
}

function uncertain(cause: unknown) {
  return cause instanceof ApiClientError && (cause.retryable || cause.code === 'INVALID_RESPONSE')
}

function promotionIdentity(result: CanvasOutputResultRef) {
  return JSON.stringify([result.executionId, result.outputId])
}

export function CanvasManagedOutput({
  projectId, canvasId, actorId, output, name, selected, disabled, availableTypes, executionBlocked, instructions,
  attestCanvas, onChanged, onBranch, onOpenAsset,
}: Props) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const [continueOpen, setContinueOpen] = useState(false)
  const [instructionIds, setInstructionIds] = useState<string[]>([])
  const [history, setHistory] = useState<HistoryView>()
  const [historyRetry, setHistoryRetry] = useState(0)
  const [paging, setPaging] = useState(false)
  const pageRequest = useRef<AbortController | null>(null)
  const [detail, setDetail] = useState<{ id: string; state: CanvasOutput['executionState']; value: RunDetail }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [promotion, setPromotion] = useState<ResultTarget | null>(null)
  const [saved, setSaved] = useState<Record<string, { version: number; target?: PromotedAsset }>>({})
  const acting = useRef(false)
  const commandStorageKey = `forge.canvas-output.command.v1:${JSON.stringify([actorId, projectId, canvasId, output.id])}`
  const [recovery] = useState(() => {
    try { return { command: recoverCommand(commandStorageKey), error: '' } }
    catch { return { command: null, error: '无法读取生成恢复记录。请检查浏览器存储。' } }
  })
  const [pending, setPending] = useState(recovery.command)
  const active = canvasOutputIsActive(output.executionState)
  const currentRun = detail?.id === output.lastExecutionId && detail.state === output.executionState ? detail.value : null
  const historyKey = JSON.stringify([output.id, output.lastExecutionId, output.executionState, historyRetry])
  const historyView = history?.key === historyKey ? history : null
  const current: ResultTarget | null = output.currentExecutionId && output.currentOutputId ? {
    executionId: output.currentExecutionId, outputId: output.currentOutputId,
    version: output.currentVersion, generationType: output.generationType,
  } : null
  const promotionResult = promotion ?? current
  const selectedInstructionIds = instructions.filter(item => instructionIds.includes(item.id)).map(item => item.id)
  const canStart = !disabled && !busy && !active && !pending && !recovery.error &&
    !executionBlocked && output.executionState !== 'outcome_unknown'
  const branchRun = !!currentRun?.nodes.length && !currentRun.nodes.some(node => node.nodeId === output.nodeId)
  const lastError = output.executionState === 'failed'
    ? currentRun?.nodes.find(node => node.nodeId === output.nodeId)?.error ?? currentRun?.nodes.find(node => node.error)?.error
    : null

  useEffect(() => {
    if (!historyOpen) return
    const controller = new AbortController()
    void readCanvasOutputHistory(projectId, canvasId, output.id, controller.signal).then(page => {
      if (!controller.signal.aborted) setHistory({ key: historyKey, items: page.items, next: page.nextBeforeVersion })
    }).catch(cause => {
      if (!controller.signal.aborted) setHistory({ key: historyKey, items: [], next: null, error: canvasOutputProblem(cause, '读取历史失败。') })
    })
    return () => {
      controller.abort()
      pageRequest.current?.abort()
      pageRequest.current = null
    }
  }, [projectId, canvasId, output.id, historyKey, historyOpen])

  useEffect(() => {
    const id = output.lastExecutionId
    if (!id) return
    const controller = new AbortController()
    void readCanvasOutputExecution(projectId, id, controller.signal).then(value => {
      if (!controller.signal.aborted) setDetail({ id, state: output.executionState, value })
    }).catch(() => { /* The instance remains the source of displayed execution state. */ })
    return () => controller.abort()
  }, [projectId, output.lastExecutionId, output.executionState])

  async function loadOlder() {
    if (!historyView?.next || pageRequest.current) return
    const request = new AbortController()
    pageRequest.current = request
    setPaging(true)
    try {
      const page = await readCanvasOutputHistory(projectId, canvasId, output.id, request.signal, historyView.next)
      if (!request.signal.aborted) setHistory({ key: historyKey, items: [...historyView.items, ...page.items], next: page.nextBeforeVersion })
    } catch (cause) {
      if (!request.signal.aborted) setHistory({ ...historyView, error: canvasOutputProblem(cause, '读取较早的结果失败。') })
    } finally {
      if (pageRequest.current === request) pageRequest.current = null
      setPaging(false)
    }
  }

  async function refresh(mutation?: CanvasOutputMutation) {
    try { await onChanged(mutation) }
    catch { setError('操作已提交。重新打开画布可读取最新状态。') }
  }

  async function act(work: () => Promise<void>, fallback: string) {
    if (acting.current) return
    acting.current = true
    setBusy(true)
    setError('')
    try { await work() }
    catch (cause) {
      if (cause instanceof ApiClientError && cause.code === 'OUTPUT_SELECTION_CONFLICT') await refresh()
      setError(canvasOutputProblem(cause, fallback))
    } finally {
      acting.current = false
      setBusy(false)
    }
  }

  function clearPending() {
    sessionStorage.removeItem(commandStorageKey)
    setPending(null)
  }

  async function run(action: CanvasOutputExecution['action']) {
    if (!pending && !canStart || disabled) return
    await act(async () => {
      let command = pending
      if (!command) {
        const revision = await attestCanvas()
        const base = current && { executionId: current.executionId, outputId: current.outputId }
        const input: CanvasOutputExecution | null = action === 'generate'
          ? { action, expectedCanvasRevision: revision }
          : base && selectedInstructionIds.length ? { action, expectedCanvasRevision: revision, baseResult: base,
            instructionEdgeIds: selectedInstructionIds, expectedSelectionRevision: output.selectionRevision,
            ...(action === 'branch' && { name: `${name.slice(0, 152)} · 分支` }) } : null
        if (!input) return
        command = { key: crypto.randomUUID(), input }
        sessionStorage.setItem(commandStorageKey, JSON.stringify(command))
        setPending(command)
      }
      let receipt
      try { receipt = await executeCanvasOutput(projectId, canvasId, output.id, command.input, command.key) }
      catch (cause) {
        if (!uncertain(cause)) clearPending()
        throw cause
      }
      clearPending()
      setContinueOpen(false)
      await refresh(command.input.action === 'branch' ? receipt : undefined)
      if (command.input.action === 'branch') onBranch?.(receipt.outputInstanceId)
    }, '提交生成失败。请检查输入后重试。')
  }

  function choose(result: CanvasOutputResult) {
    if (disabled || result.outputId === current?.outputId && result.executionId === current.executionId) return
    void act(async () => {
      await selectCanvasOutputResult(projectId, canvasId, output.id, { executionId: result.executionId,
        outputId: result.outputId, expectedSelectionRevision: output.selectionRevision })
      await refresh()
    }, '采用结果失败。')
  }

  function chooseType(type: string) {
    if (disabled || active || pending || output.typeLocked || type === output.generationType || type !== 'text' && type !== 'image') return
    if (availableTypes && !availableTypes.includes(type)) return
    void act(async () => {
      const receipt = await configureCanvasOutput(projectId, canvasId, output.id, {
        generationType: type, expectedCanvasRevision: await attestCanvas(),
      })
      await refresh(receipt)
    }, '更改生成类型失败。')
  }

  const promotionKey = promotionResult ? promotionIdentity(promotionResult) : null
  const savedImage = promotionKey ? saved[promotionKey] : undefined
  const onPromotionOpen = (open: boolean) => setPromotion(open ? promotionResult : null)
  const promotionVersion = promotionResult && historyView?.items.find(item => promotionIdentity(item) === promotionKey)
  const promotionFinishedAt = promotionVersion?.createdAt ?? (promotionResult?.executionId === currentRun?.execution.id
    ? currentRun?.execution.completedAt ?? undefined : undefined)
  const projectPath = `/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const status = busy && pending ? '提交中' : currentRun?.cancelRequested && active ? '正在取消' : output.executionState
    ? `${branchRun ? '分支' : ''}${executionLabels[output.executionState]}` : ''
  const feedback = error || recovery.error
  const failure = lastError && executionErrors[lastError]

  return <WorkflowOutputNode heading={name} hideHeading selected={selected} showPort={false} className="canvas-managed-output"
    status={<div className="canvas-managed-output-type">
      {output.typeLocked ? <span title="结果类型已锁定"><LockKeyhole size={13} aria-hidden="true"/>{typeLabels[output.generationType]}<span className="sr-only"> · 结果类型已锁定</span></span>
        : <Select label="生成结果类型" appearance="workspace" value={output.generationType}
          options={(['text', 'image'] as const).map(type => {
            const unavailable = type !== output.generationType && availableTypes && !availableTypes.includes(type)
            return { value: type, label: `${typeLabels[type]}${unavailable ? ' · 项目未启用' : ''}`, disabled: unavailable }
          })} disabled={disabled || busy || active || !!pending || output.executionState === 'outcome_unknown'} onValueChange={chooseType}/>}
      {status && <span className={`workflow-output-status${current && output.executionState === 'completed' ? ' sr-only' : ''}${output.executionState === 'failed' ? ' is-failed' : ''}`} role="status">{status}</span>}
      {current && <span className="canvas-managed-output-version" aria-label={`当前采用版本 ${current.version}`}>v{current.version}</span>}
    </div>}
    actions={<>
      {current && <Dialog.Root open={historyOpen} onOpenChange={open => { setHistoryOpen(open); if (open) { setError(''); setHistoryRetry(value => value + 1) } }}>
        <Dialog.Trigger asChild><Button type="button" size="sm" variant="ghost" disabled={!current}><History size={14} aria-hidden="true"/>历史</Button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="server-project-overlay"/>
          <Dialog.Content className="server-card server-project-dialog output-card-dialog output-card-scroll-dialog canvas-output-history-dialog" aria-describedby={undefined}>
            <header className="output-card-dialog-header">
              <Dialog.Title>{name} · 结果历史</Dialog.Title>
              <Dialog.Close asChild><Button type="button" size="sm" variant="ghost">关闭</Button></Dialog.Close>
            </header>
            <div className="output-card-dialog-body">
              {!historyView && <p role="status">正在读取历史…</p>}
              {historyView && !historyView.error && !historyView.items.length && <p>暂无已生成的结果。</p>}
              {historyView?.error && <div className="canvas-managed-output-feedback"><p role="alert">{historyView.error}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => setHistoryRetry(value => value + 1)}>重试读取</Button></div>}
              {feedback && <p role="alert">{feedback}</p>}
              <ul className="output-card-items canvas-output-history-list">
                {historyView?.items.map((item, index) => {
                  const adopted = item.outputId === current?.outputId && item.executionId === current.executionId
                  return <OutputPreview key={promotionIdentity(item)} path={`${canvasOutputResultPath(projectId, item)}/content`}
                    item={{ ...item, mediaType: item.mediaType ?? undefined }} index={index} label={`版本 ${item.version}`} actions={<div className="canvas-output-history-entry" data-adopted={adopted || undefined}>
                      <span>v{item.version}</span>
                      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('zh-CN')}</time>
                      <Button type="button" size="sm" variant={adopted ? 'secondary' : 'outline'} aria-pressed={adopted}
                        disabled={disabled || busy} onClick={() => choose(item)}>{adopted && <Check size={14} aria-hidden="true"/>}{adopted ? '当前采用' : '采用此版本'}</Button>
                    </div>}/>
                })}
              </ul>
              {historyView?.next && <Button type="button" size="sm" variant="ghost" onClick={() => void loadOlder()} disabled={paging}>{paging ? '正在读取…' : '加载更早的结果'}</Button>}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>}
      {pending && !continueOpen ? <Button type="button" size="sm" variant="brand" disabled={disabled || busy} onClick={() => void run(pending.input.action)}>{busy ? '提交中…' : '重试原提交'}</Button>
        : active && !continueOpen ? currentRun?.canCancel && <Button type="button" size="sm" variant="ghost" disabled={disabled || busy || currentRun.cancelRequested}
          onClick={() => output.lastExecutionId && void act(async () => {
            await cancelCanvasOutputExecution(projectId, output.lastExecutionId!)
            const value = await readCanvasOutputExecution(projectId, output.lastExecutionId!)
            setDetail({ id: output.lastExecutionId!, state: output.executionState, value })
            await refresh()
          }, '取消请求失败。')}>取消执行</Button>
          : current ? <>
            <Button type="button" size="sm" variant="ghost" title={executionBlocked} disabled={!canStart} onClick={() => void run('generate')}>重新执行</Button>
            <Dialog.Root open={continueOpen} onOpenChange={open => {
              if (busy) return
              setContinueOpen(open)
              if (open) { setError(''); setInstructionIds(instructions.length === 1 ? [instructions[0]!.id] : []) }
            }}>
              <Dialog.Trigger asChild><Button type="button" size="sm" variant="brand" title={executionBlocked} disabled={!canStart}>继续创作</Button></Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="server-project-overlay"/>
                <Dialog.Content className="server-card server-project-dialog output-card-dialog output-card-scroll-dialog canvas-output-continue-dialog" aria-describedby={undefined}>
                  <header className="output-card-dialog-header">
                    <Dialog.Title>继续创作</Dialog.Title>
                    <Dialog.Close asChild><Button type="button" size="sm" variant="ghost" disabled={busy}>关闭</Button></Dialog.Close>
                  </header>
                  <div className="output-card-dialog-body">
                    <p className="canvas-output-base">{name} · 基准 v{current.version}</p>
                    {instructions.length ? <fieldset className="canvas-output-instructions" disabled={busy || !!pending}>
                      <legend>修改指令</legend>
                      {instructions.map(item => <label key={item.id}>
                        <input type="checkbox" checked={selectedInstructionIds.includes(item.id)} onChange={event => setInstructionIds(previous =>
                          event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))}/>
                        <span>{item.label}</span>
                      </label>)}
                    </fieldset> : <p>连接一个文本 Input 后选择修改指令。</p>}
                    {feedback && <p role="alert">{feedback}</p>}
                  </div>
                  <footer className="output-card-dialog-footer">
                    {pending ? <Button type="button" variant="brand" disabled={busy || disabled} onClick={() => void run(pending.input.action)}>{busy ? '提交中…' : '重试原提交'}</Button> : <>
                      <Button type="button" variant="outline" disabled={!canStart || !selectedInstructionIds.length} onClick={() => void run('branch')}>
                        <GitBranch size={16} aria-hidden="true"/>创建新 Output
                      </Button>
                      <Button type="button" variant="brand" disabled={!canStart || !selectedInstructionIds.length} onClick={() => void run('iterate')}>
                        <RotateCcw size={16} aria-hidden="true"/>继续迭代
                      </Button>
                    </>}
                  </footer>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </> : <Button type="button" size="sm" variant="brand" title={executionBlocked} disabled={!canStart} onClick={() => void run('generate')}>
            <Play size={14} aria-hidden="true"/>{['failed', 'cancelled'].includes(output.executionState ?? '') ? '重新生成' : '生成'}
          </Button>}
    </>}>
    {(current || promotionResult) && <div className="canvas-managed-output-result">
      {current && <ul className="output-card-items canvas-managed-output-preview" data-output-type={current.generationType}>
        <OutputPreview key={promotionIdentity(current)} path={`${canvasOutputResultPath(projectId, current)}/content`} index={0}
          item={{ ...current, dataType: current.generationType === 'image' ? 'material.image@1' : 'text@1' }} label={`${name} · v${current.version}`}/>
      </ul>}
      {(!disabled || promotion) && promotionResult && <div className="canvas-managed-output-promotion" key={promotionKey}>
        {promotionResult.generationType === 'text' ? <CanvasTextPromotion projectId={projectId} actorId={actorId}
          runId={promotionResult.executionId} outputId={promotionResult.outputId} workflowName={name} finishedAt={promotionFinishedAt}
          onOpenAsset={onOpenAsset} onDialogOpenChange={onPromotionOpen} sourceLabel="来源节点" iconOnly/> : promotionKey && savedImage ? <>
            <span className="sr-only" role="status">已保存为资产 · v{savedImage.version}</span>
            {savedImage.target && onOpenAsset ? <Button type="button" size="icon-sm" variant="outline" aria-label="查看资产" title="查看资产"
              onClick={() => onOpenAsset(savedImage.target!)}><PackageCheck aria-hidden="true"/></Button>:<PackageCheck size={16} aria-hidden="true"/>}
          </> : <OutputCardAssetDialog path={`${canvasOutputResultPath(projectId, promotionResult)}/promote`} projectPath={projectPath}
            userId={actorId} outputId={promotionResult.outputId} image disabled={!!disabled} onDialogOpenChange={onPromotionOpen} iconOnly
            onSaved={(version, target) => promotionKey && setSaved(previous => ({ ...previous, [promotionKey]: { version, target } }))}/>}
      </div>}
    </div>}
    {!current && !status && !executionBlocked && !failure && !feedback && <p className="canvas-managed-output-empty">暂无结果</p>}
    {output.sourcesUpdated && <p className="canvas-managed-output-updated" role="status">上游输入已更新。当前结果已保留。</p>}
    {executionBlocked && <p className="canvas-managed-output-feedback" role="status">{executionBlocked}</p>}
    {failure && <p className="canvas-managed-output-feedback">{failure}</p>}
    {feedback && !historyOpen && !continueOpen && <p className="canvas-managed-output-feedback" role="alert">{feedback}</p>}
  </WorkflowOutputNode>
}
