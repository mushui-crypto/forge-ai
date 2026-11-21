import { useEffect, useRef, useState } from 'react'
import { Check, GitBranch, GitCompare, History, LockKeyhole, LoaderCircle, PackageCheck, Play, RotateCcw, SlidersHorizontal } from 'lucide-react'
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
  type CanvasOutputResult, type CanvasOutputResultRef, type CanvasOutputType, type CanvasOutputVersionSource,
} from '@/services/workflow/canvas-output'
import type {WorkflowInputIssue} from '@/server-mode/workflow-output-readiness'
import {displayedWorkflowNodeStatus,runStatusLabels,type RunDetail} from '@/services/workflow/canvas-execution'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import './canvas-managed-output.css'

type Instruction = { id: string; label: string; text?: string; issue?: string; objectId?: string }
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
  generationIssue?: WorkflowInputIssue
  onLocateInput?: (objectId:string)=>void
  instructions: readonly Instruction[]
  inputRevision: number
  attestCanvas: () => Promise<number>
  onChanged: (mutation?: CanvasOutputMutation) => Promise<void> | void
  onDetailsToggle?: (open:boolean) => void
  onOpenSettings?: () => void
  onBranch?: (outputInstanceId: string) => void
  onOpenAsset?: (target: PromotedAsset) => void
}

const typeLabels = { text: '文本', image: '图片' } as const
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

const sourceActionLabels: Record<NonNullable<CanvasOutputVersionSource['action']>, string> = {
  generate: '直接生成', iterate: '基于上一版修改', branch: '从上一版创建分支',
}
function sourceActionLabel(source?: CanvasOutputVersionSource|null) {
  return source?.action ? sourceActionLabels[source.action] : '来源不可用'
}
function sourceRevisionLabel(source?: CanvasOutputVersionSource|null, fallbackRevision?: number) {
  const revision = source?.inputRevision ?? fallbackRevision
  return revision ? `Input v${revision}` : 'Input 版本未知'
}
function sourceChangeLabel(source?: CanvasOutputVersionSource|null) {
  if (!source) return '当前版本没有可读取的来源记录。'
  if (source.action === 'generate') return '首次生成或重新生成，使用当时冻结的 Input。'
  if (source.action === 'branch') return `从基准结果创建分支${source.instructionCount ? `，带入 ${source.instructionCount} 条修改指令。` : '。'}`
  return source.instructionCount ? `沿用基准结果并应用 ${source.instructionCount} 条修改指令。` : '沿用基准结果重新生成。'
}

function VersionSourcePreview({source,history}:{source:CanvasOutputVersionSource;history:readonly CanvasOutputResult[]}) {
  const baseVersion=source.baseResult&&history.find(item=>item.executionId===source.baseResult?.executionId&&item.outputId===source.baseResult?.outputId)?.version
  return <div className="canvas-output-version-source">
    <div className="canvas-output-version-source-heading"><strong>{sourceActionLabel(source)}</strong><span>{sourceRevisionLabel(source)}</span></div>
    <p className="canvas-output-version-change">{sourceChangeLabel(source)}{baseVersion ? ` 基于 v${baseVersion}。` : source.baseResult ? ` 基准结果 ${source.baseResult.executionId.slice(0,8)}…。` : ''}</p>
    {source.inputs.length>0&&<ul aria-label="Input 摘要">{source.inputs.map(input=><li key={`${input.portId}:${input.sourceLabel}`}><span>{input.portId}</span><span>{input.sourceLabel}{input.revision ? ` · v${input.revision}` : ''}</span>{input.detail&&<small>{input.detail}</small>}</li>)}</ul>}
  </div>
}

export function CanvasManagedOutput({
  projectId, canvasId, actorId, output, name, selected, disabled, availableTypes, executionBlocked, generationIssue, onLocateInput, instructions, inputRevision,
  attestCanvas, onChanged, onDetailsToggle, onOpenSettings, onBranch, onOpenAsset,
}: Props) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const [continueOpen, setContinueOpen] = useState(false)
  const [baseResult,setBaseResult]=useState<(ResultTarget & {selectionRevision:number})|null>(null)
  const [preparingInput,setPreparingInput]=useState(false)
  const [instructionIds, setInstructionIds] = useState<string[]>([])
  const [history, setHistory] = useState<HistoryView>()
  const [historyRetry, setHistoryRetry] = useState(0)
  const [expandedHistoryVersion, setExpandedHistoryVersion] = useState<number | null>(null)
  const [paging, setPaging] = useState(false)
  const pageRequest = useRef<AbortController | null>(null)
  const [detail, setDetail] = useState<{ id: string; state: CanvasOutput['executionState']; value: RunDetail }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [errorInputKey, setErrorInputKey] = useState<string>()
  const inputKey = JSON.stringify([output.definitionId, inputRevision, output.generationType, instructions])
  const [promotion, setPromotion] = useState<ResultTarget | null>(null)
  const [saved, setSaved] = useState<Record<string, { version: number; target?: PromotedAsset }>>({})
  const acting = useRef(false)
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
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
  const currentSource = output.source
  const canStart = !disabled && !busy && !active && !pending && !recovery.error &&
    !executionBlocked && output.executionState !== 'outcome_unknown'
  const baseChanged=!!baseResult&&(baseResult.executionId!==current?.executionId||baseResult.outputId!==current?.outputId||baseResult.selectionRevision!==output.selectionRevision)
  const canGenerate=canStart&&!generationIssue
  const continuationIssue=instructions.find(item=>selectedInstructionIds.includes(item.id)&&item.issue)
  const canContinue=canStart&&!!baseResult&&!baseChanged&&!continuationIssue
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
    setErrorInputKey(undefined)
    try { await work() }
    catch (cause) {
      if (cause instanceof ApiClientError && cause.code === 'OUTPUT_SELECTION_CONFLICT') await refresh()
      setError(canvasOutputProblem(cause, fallback))
      if (cause instanceof ApiClientError && ['INVALID_CANVAS_INPUT', 'INVALID_WORKFLOW_GRAPH'].includes(cause.code))
        setErrorInputKey(inputKey)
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
    if (!pending && !(action==='generate'?canGenerate:canContinue) || disabled) return
    await act(async () => {
      let command = pending
      if (!command) {
        if(action!=='generate'&&(!baseResult||baseChanged))throw Error('当前采用版本已更新，请重新选择修改基准。')
        setPreparingInput(true)
        let revision:number
        try{revision=await attestCanvas()}finally{setPreparingInput(false)}
        if(!mounted.current)return
        const base = baseResult && { executionId: baseResult.executionId, outputId: baseResult.outputId }
        const input: CanvasOutputExecution | null = action === 'generate'
          ? { action, expectedCanvasRevision: revision }
          : base && selectedInstructionIds.length ? { action, expectedCanvasRevision: revision, baseResult: base,
            instructionEdgeIds: selectedInstructionIds, expectedSelectionRevision: baseResult!.selectionRevision } : null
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
  const status = preparingInput ? '正在保存输入' : busy && pending ? '正在提交' : busy ? '正在保存' : currentRun?.cancelRequested && active ? '正在取消' : output.executionState
    ? `${branchRun ? '分支' : ''}${executionLabels[output.executionState]}` : ''
  const feedback = (errorInputKey === undefined || errorInputKey === inputKey ? error : '') || recovery.error
  const failure = lastError && executionErrors[lastError]
  const working=busy||active
  const visibleFeedback=!historyOpen&&!continueOpen?feedback:''
  const resultIssue=working?'':visibleFeedback||failure||executionBlocked||generationIssue?.message
  const progress=working?status:output.executionState!=='completed'?status:''
  const stateContent=(progress||resultIssue)?<div className="canvas-managed-output-state" data-error={!!(visibleFeedback||failure)||output.executionState==='failed'||undefined}>
    {working&&<LoaderCircle className="canvas-managed-output-spinner" size={16} aria-hidden="true"/>}
    <p role={visibleFeedback||failure?'alert':progress?'status':undefined}>{resultIssue||progress}</p>
    {!working&&!visibleFeedback&&!failure&&!executionBlocked&&generationIssue?.objectId&&onLocateInput&&
      <Button type="button" size="xs" variant="ghost" onClick={()=>onLocateInput(generationIssue.objectId!)}>定位 Input</Button>}
  </div>:null

  return <WorkflowOutputNode heading={name} hideHeading selected={selected} showPort={false} className="canvas-managed-output"
    status={<div className="canvas-managed-output-type">
      {output.typeLocked ? <span title="结果类型已锁定"><LockKeyhole size={13} aria-hidden="true"/>{typeLabels[output.generationType]}<span className="sr-only"> · 结果类型已锁定</span></span>
        : <Select label="生成结果类型" appearance="workspace" value={output.generationType}
          options={(['text', 'image'] as const).map(type => {
            const unavailable = type !== output.generationType && availableTypes && !availableTypes.includes(type)
            return { value: type, label: `${typeLabels[type]}${unavailable ? ' · 项目未启用' : ''}`, disabled: unavailable }
          })} disabled={disabled || busy || active || !!pending || output.executionState === 'outcome_unknown'} onValueChange={chooseType}/>}

      {current && <span className="canvas-managed-output-version" aria-label={`当前采用版本 ${current.version}`}>v{current.version}</span>}
      {onOpenSettings&&<Button type="button" size="icon-sm" variant="ghost" aria-label="编辑 Output 参数" title="生成参数" onClick={onOpenSettings}><SlidersHorizontal size={14} aria-hidden="true"/></Button>}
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
                  const expanded = expandedHistoryVersion === item.version
                  return <OutputPreview key={promotionIdentity(item)} path={`${canvasOutputResultPath(projectId, item)}/content`}
                    item={{ ...item, mediaType: item.mediaType ?? undefined }} index={index} label={`版本 ${item.version}`} actions={<>
                      <div className="canvas-output-history-entry" data-adopted={adopted || undefined}>
                        <span>v{item.version}</span>
                        <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('zh-CN')}</time>
                        {item.source&&<Button type="button" size="sm" variant="ghost" aria-expanded={expanded}
                          onClick={() => setExpandedHistoryVersion(expanded ? null : item.version)}><GitCompare size={14} aria-hidden="true"/>{expanded ? '收起差异' : '查看来源'}</Button>}
                        <Button type="button" size="sm" variant={adopted ? 'secondary' : 'outline'} aria-pressed={adopted}
                          disabled={disabled || busy} onClick={() => choose(item)}>{adopted && <Check size={14} aria-hidden="true"/>}{adopted ? '当前采用' : '采用此版本'}</Button>
                      </div>
                      {expanded&&item.source&&<VersionSourcePreview source={item.source} history={historyView?.items??[]} />}
                    </>}/>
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
            <Button type="button" size="sm" variant="ghost" title={executionBlocked} disabled={!canGenerate} onClick={() => void run('generate')}>{feedback||output.executionState==='failed'?'重试':'重新生成'}</Button>
            <Dialog.Root open={continueOpen} onOpenChange={open => {
              if (busy || open && !canStart) return
              setContinueOpen(open)
              if (open) { setBaseResult(current?{...current,selectionRevision:output.selectionRevision}:null); setError(''); setInstructionIds(instructions.length === 1 ? [instructions[0]!.id] : []) }
            }}>
              <Dialog.Trigger asChild><Button type="button" size="sm" variant="brand" title={executionBlocked} disabled={!canStart}>基于 v{current.version} 修改</Button></Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="server-project-overlay"/>
                <Dialog.Content className="server-card server-project-dialog output-card-dialog output-card-scroll-dialog canvas-output-continue-dialog" aria-describedby={undefined}>
                  <header className="output-card-dialog-header">
                    <Dialog.Title>基于 v{baseResult?.version} 修改</Dialog.Title>
                    <Dialog.Close asChild><Button type="button" size="sm" variant="ghost" disabled={busy}>关闭</Button></Dialog.Close>
                  </header>
                  <div className="output-card-dialog-body">
                    {baseResult&&<ul className="output-card-items canvas-output-base-preview">
                      <OutputPreview path={`${canvasOutputResultPath(projectId,baseResult)}/content`} item={{...baseResult,dataType:baseResult.generationType==='image'?'material.image@1':'text@1'}} index={0} label={`${name} · v${baseResult.version}`}/>
                    </ul>}
                    {baseChanged&&<p role="alert">当前采用版本已更新，请关闭后重新选择修改基准。</p>}
                    {instructions.length ? <fieldset className="canvas-output-instructions" disabled={busy || !!pending}>
                      <legend>修改指令</legend>
                      {instructions.map(item => <label key={item.id}>
                        <input type="checkbox" checked={selectedInstructionIds.includes(item.id)} onChange={event => setInstructionIds(previous =>
                          event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))}/>
                        <span>{item.label}{item.text&&<span className="canvas-output-instruction-text">{item.text}</span>}</span>
                      </label>)}
                    </fieldset> : <p>连接一个文本 Input 后选择修改指令。</p>}
                    {continuationIssue&&<p role="alert">{continuationIssue.issue}
                      {continuationIssue.objectId&&onLocateInput&&<Button type="button" size="xs" variant="ghost" onClick={()=>{setContinueOpen(false);onLocateInput(continuationIssue.objectId!)}}>定位 Input</Button>}
                    </p>}
                    {feedback && <p role="alert">{feedback}</p>}
                  </div>
                  <footer className="output-card-dialog-footer">
                    {pending ? <Button type="button" variant="brand" disabled={busy || disabled} onClick={() => void run(pending.input.action)}>{busy ? '提交中…' : '重试原提交'}</Button> : <>
                      <Button type="button" variant="outline" disabled={!canContinue || !selectedInstructionIds.length} onClick={() => void run('branch')}>
                        <GitBranch size={16} aria-hidden="true"/>创建新 Output
                      </Button>
                      <Button type="button" variant="brand" disabled={!canContinue || !selectedInstructionIds.length} onClick={() => void run('iterate')}>
                        <RotateCcw size={16} aria-hidden="true"/>{preparingInput?'保存并生成中…':'生成新版本'}
                      </Button>
                    </>}
                  </footer>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </> : <Button type="button" size="sm" variant="brand" title={executionBlocked} disabled={!canGenerate} onClick={() => void run('generate')}>
            <Play size={14} aria-hidden="true"/>{preparingInput?'正在保存…':feedback||output.executionState==='failed'?'重试':output.executionState==='cancelled'?'重新生成':'生成'}
          </Button>}
    </>}>
    <div className="canvas-managed-output-result" aria-busy={working}>
      {current && <ul className="output-card-items canvas-managed-output-preview" data-output-type={current.generationType}>
        <OutputPreview key={promotionIdentity(current)} path={`${canvasOutputResultPath(projectId, current)}/content`} index={0}
          item={{ ...current, dataType: current.generationType === 'image' ? 'material.image@1' : 'text@1' }} label={`${name} · v${current.version}`}/>
      </ul>}
      {!current&&<div className="canvas-managed-output-empty" role="group" aria-label="结果预览（尚未生成）">{stateContent}</div>}
      {current&&stateContent&&<div className="canvas-managed-output-state-overlay">{stateContent}</div>}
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
    </div>
    {currentRun&&<details className="canvas-output-run-detail" onToggle={event=>onDetailsToggle?.(event.currentTarget.open)}>
      <summary>执行详情</summary>
      <ol>{currentRun.nodes.map(node=>{
        const label=currentRun.definition?.nodes.find(item=>item.id===node.nodeId)?.name??(node.nodeId===output.nodeId?name:'Input')
        const state=displayedWorkflowNodeStatus(currentRun,node)
        return <li key={node.id}><span>{label}</span><span>{runStatusLabels[state]??state}</span>
          {node.error&&<p>{executionErrors[node.error]??'此步骤未能完成。'}</p>}</li>
      })}</ol>
    </details>}
    {output.sourcesUpdated && <div className="canvas-managed-output-updated">
      <p role="status">上游 Input 已更新。当前结果已保留，基于 {sourceRevisionLabel(currentSource, inputRevision)}。</p>
      <div className="canvas-managed-output-updated-actions">
        <Button type="button" size="xs" variant="brand" disabled={!canGenerate} onClick={() => void run('generate')}>用最新 Input 重新生成</Button>
        {currentSource&&<Button type="button" size="xs" variant="ghost" onClick={() => { setHistoryOpen(true); setExpandedHistoryVersion(current?.version??null) }}>查看版本差异</Button>}
      </div>
    </div>}
  </WorkflowOutputNode>
}
