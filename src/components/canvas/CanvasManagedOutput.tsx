import {ModalDialog, ModalHeader, ModalBody} from '@/components/ui/modal'
import { useEffect, useRef, useState } from 'react'
import { Square, Check, GitCompare, History, LocateFixed, PackageCheck, Palette, Play, RotateCcw, UserPlus, WandSparkles } from 'lucide-react'
import { parseCanvasRatio } from '@/infrastructure/repository/canvas-generation'
import {
  isWorkflowImageSize, workflowImageQualityOptions, workflowImageRatioOptions, workflowImageRatios,
  workflowImageSizes, type WorkflowImageSize,
} from '@/infrastructure/repository/workflow-image-sizes'
import { ApiClientError } from '@/api/client'
import { CanvasTextPromotion } from '@/server-mode/CanvasTextPromotion'
import { OutputCardAssetDialog } from '@/server-mode/OutputCardAssetDialog'
import { OutputPreview } from '@/server-mode/WorkflowOutputCards'
import { WorkflowOutputNode } from '@/server-mode/WorkflowOutputNode'
import type { PromotedAsset } from '@/server-mode/promotion-intent'
import {
  cancelCanvasOutputExecution, canvasOutputExecutionErrors, canvasOutputIsActive, canvasOutputProblem, canvasOutputResultPath,
  configureCanvasOutput, createCanvasOutputRegenerationDraft, executeCanvasOutput, readCanvasOutputHistory,
  selectCanvasOutputResult, type CanvasOutput, type CanvasOutputExecution, type CanvasOutputMutation,
  type CanvasOutputResult, type CanvasOutputResultRef, type CanvasOutputType, type CanvasOutputVersionSource,
} from '@/services/workflow/canvas-output'
import type {WorkflowInputIssue} from '@/server-mode/workflow-output-readiness'
import {useCanvasOutputExecution} from './useCanvasOutputExecution'
import { Button } from '../ui/button'
import { GenerationSpinner } from '../ui/generation-spinner'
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
  onBranch?: (outputInstanceId: string,sourceId:string) => void
  onOpenAsset?: (target: PromotedAsset) => void
  onSetStyleAnchor?: (target: { name: string; imageUrl?: string | null; materialId?: string }) => void
  onSetCharacterAnchor?: (target: { name: string; imageUrl?: string | null; materialId?: string }) => void
}

const typeLabels = { text: '文本', image: '图片' } as const
const executionLabels: Record<NonNullable<CanvasOutput['executionState']>, string> = {
  queued: '等待执行', running: '生成中', waiting_approval: '等待审核', completed: '已生成',
  failed: '生成失败', cancelled: '已取消', outcome_unknown: '结果待确认',
}


function actualImageSpec(result: CanvasOutput['imageResult']) {
  if (!result) return {ratio: '—', quality: '—'}
  const {width,height,aspectRatio}=result
  const matchesDimensions=(value:string)=>{
    const ratio=parseCanvasRatio(value)
    return ratio!==null&&(width>=height?Math.round(width/ratio)===height:Math.round(height*ratio)===width)
  }
  let divisor=width, remainder=height
  while(remainder) [divisor,remainder]=[remainder,divisor%remainder]
  const ratio=[...(aspectRatio?[aspectRatio]:[]),...workflowImageRatios].find(matchesDimensions)??`${width/divisor}:${height/divisor}`
  const edge=Math.max(width,height)
  const quality=workflowImageQualityOptions.find(option=>option.value===`${edge}x${edge}`)?.label??`${edge} px`
  return {ratio,quality}
}

function recoverCommand(storageKey: string): Command | null {
  const stored = sessionStorage.getItem(storageKey)
  if (!stored) return null
  const command: Command = JSON.parse(stored)
  const input = command?.input
  if (typeof command?.key !== 'string' || !command.key || !input || !Number.isSafeInteger(input.expectedCanvasRevision) ||
    input.action !== 'generate' && input.action !== 'regenerate' && ((input.action !== 'iterate' && input.action !== 'branch') ||
      typeof input.baseResult?.executionId !== 'string' || typeof input.baseResult?.outputId !== 'string' ||
      !Number.isSafeInteger(input.expectedSelectionRevision) ||
      (input.instructionEdgeIds !== undefined && (!Array.isArray(input.instructionEdgeIds) || !input.instructionEdgeIds.every(id => typeof id === 'string'))) ||
      (!input.instructionEdgeIds?.length && (input.action !== 'iterate' || typeof input.instruction !== 'string' || !input.instruction.trim())))) {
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
  attestCanvas, onChanged, onBranch, onOpenAsset, onSetStyleAnchor, onSetCharacterAnchor,
}: Props) {
  const iterationStorageKey=`forge.canvas-output.command.v1:${JSON.stringify([actorId,projectId,canvasId,output.id])}:iteration`
  const [lastIteration]=useState(()=>{
    try{return recoverCommand(iterationStorageKey)?.input}catch{return null}
  })
  const restoredIteration=lastIteration?.action==='iterate'?lastIteration:null
  const iterationOpener=useRef<HTMLButtonElement>(null)
  const iterateButton=useRef<HTMLButtonElement>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [continueOpen, setContinueOpen] = useState(false)
  const [localBaseResult,setBaseResult]=useState<(ResultTarget & {selectionRevision:number})|null>(()=>restoredIteration?{...restoredIteration.baseResult,selectionRevision:restoredIteration.expectedSelectionRevision,generationType:output.generationType,version:null}:null)
  const [preparingInput,setPreparingInput]=useState(false)
  const [submittingGeneration,setSubmittingGeneration]=useState(false)
  const [draftInstruction, setInstruction] = useState<string|undefined>(restoredIteration?.instruction)
  const instruction=draftInstruction??output.retryIteration?.instruction??''
  const baseResult=localBaseResult??(output.retryIteration?{...output.retryIteration.baseResult,selectionRevision:output.retryIteration.selectionRevision,generationType:output.generationType,version:null}:null)
  const [iterationId, setIterationId] = useState<string|undefined>(()=>output.retryIteration?output.lastExecutionId??undefined:undefined)
  const [candidates, setCandidates] = useState<CanvasOutputResult[]>([])
  const [candidate, setCandidate] = useState<CanvasOutputResult>()
  const [compareLeft,setCompareLeft]=useState<ResultTarget|null>(null)
  const [comparisonSide,setComparisonSide]=useState<'left'|'right'>('right')
  const [history, setHistory] = useState<HistoryView>()
  const [historyRetry, setHistoryRetry] = useState(0)
  const [expandedHistoryVersion, setExpandedHistoryVersion] = useState<number | null>(null)
  const [paging, setPaging] = useState(false)
  const pageRequest = useRef<AbortController | null>(null)
  const {run:currentRun,retry:refreshExecution}=useCanvasOutputExecution(projectId,output)
  const [aspectRatio, setAspectRatio] = useState('1:1')
  const [imageSize, setImageSize] = useState<WorkflowImageSize>()
  const image = output.generationType === 'image'
  const customRatio = !workflowImageRatios.includes(aspectRatio)
  const invalidRatio = image && parseCanvasRatio(aspectRatio) === null
  const selectedSize = imageSize ?? output.imageDefaults?.size ?? workflowImageSizes[0]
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
  const historyKey = JSON.stringify([output.id, output.lastExecutionId, output.executionState, historyRetry])
  const historyView = history?.key === historyKey ? history : null
  const current: ResultTarget | null = output.currentExecutionId && output.currentOutputId ? {
    executionId: output.currentExecutionId, outputId: output.currentOutputId,
    version: output.currentVersion, generationType: output.generationType,
  } : null
  const promotionResult = promotion ?? current
  const currentSource = output.source
  const cancellationPending = output.executionState === 'outcome_unknown' && !!currentRun?.cancelRequested
  const canSubmit = !disabled && !busy && !active && !pending && !recovery.error &&
    !executionBlocked
  const unresolved=output.executionState==='outcome_unknown'
  const canStart=canSubmit&&!unresolved
  const baseChanged=!!baseResult&&baseResult.selectionRevision!==output.selectionRevision
  const iterationPending=!!iterationId&&output.lastExecutionId!==iterationId
  const canGenerate=canSubmit&&!generationIssue&&!invalidRatio
  const canPrepareRegeneration=!disabled&&!busy&&!active&&!pending&&!cancellationPending&&!recovery.error
  const canContinue=canSubmit&&!unresolved&&!!baseResult&&!baseChanged&&!!instruction.trim()&&!iterationPending
  const ongoingIteration=iterationPending||active&&!!baseResult&&
    (iterationId===output.lastExecutionId||!!output.retryIteration)
  const canOpenIteration=!!current&&!busy
  const comparedSelection=comparisonSide==='left'?compareLeft??baseResult:candidate
  const versionFor=(result:CanvasOutputResultRef&{version:number|null}|null|undefined)=>
    result?.version??historyView?.items.find(item=>result&&promotionIdentity(item)===promotionIdentity(result))?.version
  const candidateIsCurrent=!!candidate&&!!current&&promotionIdentity(candidate)===promotionIdentity(current)

  useEffect(()=>{
    if(!output.retryIteration||iterationId)return
    setBaseResult({...output.retryIteration.baseResult,selectionRevision:output.retryIteration.selectionRevision,
      generationType:output.generationType,version:null})
    setInstruction(output.retryIteration.instruction)
    setIterationId(output.lastExecutionId??undefined)
  },[output.retryIteration,output.generationType,output.lastExecutionId,iterationId])


  useEffect(() => {
    if (!continueOpen || !iterationId || output.lastExecutionId !== iterationId || output.executionState !== 'completed') return
    const controller = new AbortController()
    void readCanvasOutputHistory(projectId, canvasId, output.id, controller.signal).then(page => {
      const result=page.items.find(item=>item.executionId===iterationId)
      if(controller.signal.aborted||!result)return
      setCandidates(previous=>previous.some(item=>item.executionId===result.executionId)?previous:[...previous,result])
      setCandidate(result)
    }).catch(cause => {
      if (!controller.signal.aborted) setError(canvasOutputProblem(cause, '读取新版本失败。请从结果历史查看。'))
    })
    return () => controller.abort()
  }, [continueOpen, iterationId, output.lastExecutionId, output.executionState, projectId, canvasId, output.id])

  function openIteration(result: ResultTarget) {
    setBaseResult({...result,selectionRevision:output.selectionRevision})
    setInstruction('')
    setIterationId(undefined)
    setCandidate(undefined)
    setCandidates([])
    setCompareLeft(result)
    setComparisonSide('right')
    setError('')
    setContinueOpen(true)
  }

  const branchRun = !!currentRun?.nodes.length && !currentRun.nodes.some(node => node.nodeId === output.nodeId)
  const lastError = output.executionState === 'failed'
    ? currentRun?.nodes.find(node => node.nodeId === output.nodeId)?.error ?? currentRun?.nodes.find(node => node.error)?.error
    : null

  useEffect(() => {
    if (!historyOpen&&!continueOpen) return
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
  }, [projectId, canvasId, output.id, historyKey, historyOpen,continueOpen])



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
      setSubmittingGeneration(false)
      setBusy(false)
    }
  }

  function clearPending() {
    sessionStorage.removeItem(commandStorageKey)
    setPending(null)
  }

  async function run(action: CanvasOutputExecution['action']) {
    if (!pending && !(action==='generate'||action==='regenerate'?canGenerate:canContinue) || disabled) return
    await act(async () => {
      setSubmittingGeneration(true)
      let command = pending
      if (!command) {
        if(action==='iterate'&&(!baseResult||baseChanged))throw Error('当前采用版本已更新，请重新选择修改基准。')
        setPreparingInput(true)
        let revision:number
        try{revision=await attestCanvas()}finally{setPreparingInput(false)}
        if(!mounted.current)return
        const base = baseResult && { executionId: baseResult.executionId, outputId: baseResult.outputId }
        const input: CanvasOutputExecution | null = action === 'generate' || action === 'regenerate'
          ? { action, expectedCanvasRevision: revision,
            ...(image && { aspectRatio, ...(output.imageDefaults?.resolutionSelection && { imageSize: selectedSize }) }) }
          : action==='iterate' && base && baseResult ? { action, expectedCanvasRevision: revision, baseResult: base,
            instruction:instruction.trim(), expectedSelectionRevision: baseResult.selectionRevision } : null
        if (!input) return
        command = { key: crypto.randomUUID(), input }
        if(input.action==='iterate')sessionStorage.setItem(iterationStorageKey,JSON.stringify(command))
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
      if (command.input.action === 'iterate') {
        setContinueOpen(true)
        setIterationId(receipt.executionId)
      } else setContinueOpen(false)
      const newNode = command.input.action === 'branch' || command.input.action === 'regenerate'
      await refresh(newNode ? receipt : undefined)
      if (newNode) onBranch?.(receipt.outputInstanceId,output.id)
    }, '提交生成失败。请检查输入后重试。')
  }

  function prepareRegeneration() {
    if(!canPrepareRegeneration)return
    void act(async()=>{
      const receipt=await createCanvasOutputRegenerationDraft(projectId,canvasId,output.id,await attestCanvas())
      await refresh(receipt)
      onBranch?.(receipt.outputInstanceId,output.id)
    },'创建新 Output 失败。')
  }

  function choose(result: CanvasOutputResult, closeIteration = false) {
    if (disabled || result.outputId === current?.outputId && result.executionId === current.executionId) return
    void act(async () => {
      await selectCanvasOutputResult(projectId, canvasId, output.id, { executionId: result.executionId,
        outputId: result.outputId, expectedSelectionRevision: output.selectionRevision })
      await refresh()
      if (closeIteration) setContinueOpen(false)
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
  const failure = lastError && canvasOutputExecutionErrors[lastError]
  const working=busy||active
  const visibleFeedback=!historyOpen&&!continueOpen?feedback:''
  const resultIssue=working?'':visibleFeedback||failure||executionBlocked||generationIssue?.message
  const progress=working?status:output.executionState!=='completed'?status:''
  const stateContent=(progress||resultIssue)?<div className="canvas-managed-output-state" data-error={!!(visibleFeedback||failure)||output.executionState==='failed'||undefined}>
    {working&&<GenerationSpinner/>}
    <p role={visibleFeedback||failure?'alert':progress?'status':undefined}>{resultIssue||progress}</p>
    {!working&&!visibleFeedback&&!failure&&!executionBlocked&&generationIssue?.objectId&&onLocateInput&&
      <Button type="button" size="icon-sm" variant="ghost" aria-label="定位 Input" title="定位 Input"
        onClick={()=>onLocateInput(generationIssue.objectId!)}><LocateFixed size={15} aria-hidden="true"/></Button>}
    {cancellationPending&&!working&&<span className="canvas-managed-output-recovery-hint">结束取消后可重新生成。</span>}
  </div>:null

  function cancelExecution() {
    if (!output.lastExecutionId) return
    void act(async () => {
      await cancelCanvasOutputExecution(projectId, output.lastExecutionId!)
      refreshExecution()
      await refresh()
    }, cancellationPending ? '结束取消失败。' : '取消请求失败。')
  }

  const stopping = !!currentRun?.cancelRequested && active
  const stopDisabled = disabled || busy || !cancellationPending && (!active || !currentRun?.canCancel || stopping)
  const stopLabel = cancellationPending ? '结束取消' : stopping ? '正在取消' : '取消执行'
  const headerStops = submittingGeneration || !pending && (active || cancellationPending)
  const startLabel = pending ? '重试原提交' : unresolved ? '新建 Output'  :
    feedback || output.executionState === 'failed' || output.executionState === 'cancelled' ? '重试生成' : '生成'
  const useStartIcon = !headerStops && startLabel === '生成'
  const headerLabel = submittingGeneration && !active ? '正在提交' : headerStops ? stopLabel : startLabel
  const headerAction = !continueOpen && (headerStops || pending || !current) &&
    <Button type="button" size={headerStops || useStartIcon ? 'icon-xs' : 'sm'} variant="brand"
      className="canvas-managed-output-run-control" aria-label={headerLabel}
      title={headerStops ? headerLabel : executionBlocked ?? headerLabel}
      disabled={headerStops ? stopDisabled : pending ? disabled || busy : unresolved ? !canPrepareRegeneration : !canGenerate}
      onClick={headerStops ? cancelExecution : unresolved && !pending ? prepareRegeneration : () => void run(pending?.input.action ?? 'generate')}>
      {headerStops ? <Square size={12} fill="currentColor" aria-hidden="true"/> :
        useStartIcon ? <Play size={12} fill="currentColor" aria-hidden="true"/> : headerLabel}
    </Button>
  const iterationDialog = <ModalDialog open={continueOpen} onOpenChange={open=>{if(!busy)setContinueOpen(open)}} size="xl" busy={busy} contentClassName="server-project-dialog output-card-dialog output-card-scroll-dialog canvas-output-continue-dialog"
    onCloseAutoFocus={event=>{const target=historyOpen?iterationOpener.current:iterateButton.current;if(target){event.preventDefault();target.focus()}}}>
    <ModalHeader title={<><History size={20} aria-hidden="true"/>迭代版本</>} className="output-card-dialog-header" closeLabel="关闭"/>
    <ModalBody className="canvas-iteration-layout">
      <section className="canvas-iteration-comparison" aria-label="版本对比">
        <div className="canvas-iteration-side" role="group" aria-label="选择缩略图应用的位置">
          {(['left','right'] as const).map(side=><Button key={side} type="button" size="xs" variant="ghost"
            aria-pressed={comparisonSide===side} onClick={()=>setComparisonSide(side)}>{side==='left'?'左侧版本':'右侧版本'}</Button>)}
        </div>
        <ul className="output-card-items canvas-iteration-thumbnails" aria-label="版本历史">
          {Array.from(new Map([...(historyView?.items??[]),...candidates].map(item=>[promotionIdentity(item),item])).values())
            .sort((a,b)=>a.version-b.version).map((item,index)=><OutputPreview key={promotionIdentity(item)}
              path={`${canvasOutputResultPath(projectId,item)}/content`} item={{...item,mediaType:item.mediaType??undefined}}
              index={index} label={`v${item.version}`} triggerLabel={`v${item.version}`}
              selected={!!comparedSelection&&promotionIdentity(comparedSelection)===promotionIdentity(item)}
              onSelect={()=>comparisonSide==='left'?setCompareLeft({...item,generationType:output.generationType}):setCandidate(item)}/>)}
        </ul>
        {historyView?.next&&<Button type="button" size="xs" variant="ghost" disabled={paging} onClick={()=>void loadOlder()}>加载更早版本</Button>}
        {historyView?.error&&<p role="alert">{historyView.error}</p>}
        <div className="canvas-iteration-pair">
          {([compareLeft??baseResult,candidate] as const).map((item,index)=><section key={index}
            className="canvas-iteration-pane" data-selected={comparisonSide===(index===0?'left':'right')||undefined}>
            <div className="canvas-iteration-pane-heading">
              <button type="button" className="canvas-iteration-pane-label"
                aria-pressed={comparisonSide===(index===0?'left':'right')}
                onClick={()=>setComparisonSide(index===0?'left':'right')}>
                <span>{index===0?'对比版本':'选择版本'}</span>
                <strong>{versionFor(item)!=null?`v${versionFor(item)}`:'—'}</strong>
              </button>
              {item&&<span className="canvas-iteration-version-status"
                data-adopted={!!current&&promotionIdentity(current)===promotionIdentity(item)||undefined}>
                {current&&promotionIdentity(current)===promotionIdentity(item)?'当前采用':'历史版本'}
              </span>}
            </div>
            {index===1&&ongoingIteration
              ? <div className="canvas-iteration-placeholder" role="status">
                <span className="generation-status-inline"><GenerationSpinner/>正在生成新版本…</span>
              </div>
              : item?<ul className="output-card-items"><OutputPreview inlineContent key={promotionIdentity(item)}
                path={`${canvasOutputResultPath(projectId,item)}/content`} item={{...item,
                  dataType:output.generationType==='image'?'material.image@1':'text@1',mediaType:undefined}} index={index}
                label={versionFor(item)!=null?`v${versionFor(item)}`:'基准版本'}/></ul>
                :<div className="canvas-iteration-placeholder" role="status">生成后在这里对比</div>}
          </section>)}
        </div>
        <div className="canvas-iteration-adopt">
          {candidate&&!candidateIsCurrent&&<Button type="button" variant="brand" disabled={disabled||busy||active||baseChanged}
            onClick={()=>choose(candidate,true)}><Check size={16} aria-hidden="true"/>采用此版本 · v{candidate.version}</Button>}
        </div>
      </section>
      <form className="canvas-iteration-composer" onSubmit={event=>{event.preventDefault();if(!ongoingIteration)void run(pending?.input.action??'iterate')}}>
        <div className="canvas-iteration-editor">
          <label className="canvas-output-prompt">修改提示词{versionFor(baseResult)!=null?` · 基于 v${versionFor(baseResult)}`:''}
            <textarea className="workspace-field" value={instruction} disabled={busy||!!pending}
              onChange={event=>setInstruction(event.target.value)} placeholder="描述需要修改的内容…"
              onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(!ongoingIteration)void run(pending?.input.action??'iterate')}}}/>
          </label>
          {baseChanged&&<p role="alert">采用版本已更新，请重新选择基准版本。</p>}
          {unresolved&&<p role="status">上次请求结果待确认，历史版本仍可浏览和对比。</p>}
          {(feedback||failure)&&<p role="alert">{feedback||failure}</p>}
        </div>
        <div className="canvas-iteration-send" aria-live="polite">
          {ongoingIteration || cancellationPending || submittingGeneration
            ? <Button type="button" size="icon-xs" variant="brand"
              aria-label={cancellationPending ? stopLabel : stopping ? '正在停止' : '停止生成'}
              title={cancellationPending ? stopLabel : stopping ? '正在停止' : '停止生成'}
              disabled={stopDisabled} onClick={cancelExecution}>
              <Square size={12} fill="currentColor" aria-hidden="true"/>
            </Button>
            : <Button type="submit" size="icon-xs" variant="brand"
              aria-label={pending ? '重试原提交' : '生成迭代版本'}
              title={pending ? '重试原提交' : '生成迭代版本'} disabled={pending ? busy || disabled : !canContinue}>
              <Play size={12} fill="currentColor" aria-hidden="true"/>
            </Button>}
        </div>
      </form>
    </ModalBody>
  </ModalDialog>
  return <WorkflowOutputNode heading={name} hideHeading selected={selected} showPort={false} className="canvas-managed-output"
    status={<div className="canvas-managed-output-type">
      {(output.lastExecutionId||current)&&<span>{typeLabels[output.generationType]}</span>}
      <div className="canvas-managed-output-header-actions">
        {current && <span className="canvas-managed-output-version" aria-label={`当前采用版本 ${current.version}`}>v{current.version}</span>}
      {current && <ModalDialog open={historyOpen} onOpenChange={open => { setHistoryOpen(open); if (open) { setError(''); setHistoryRetry(value => value + 1) } }} size="lg" contentClassName="server-project-dialog output-card-dialog output-card-scroll-dialog canvas-output-history-dialog" trigger={<Button type="button" size="icon-sm" variant="ghost" aria-label="查看结果历史" title="结果历史" disabled={!current}><History size={14} aria-hidden="true"/></Button>}>
        <ModalHeader title={<>{name} · 结果历史</>} className="output-card-dialog-header" closeLabel="关闭"/>
        <ModalBody className="output-card-dialog-body">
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
                      <Button type="button" size="sm" variant="ghost" disabled={!canStart} onClick={event=>{
                        iterationOpener.current=event.currentTarget
                        openIteration({...item,generationType:output.generationType})
                      }}><WandSparkles size={14} aria-hidden="true"/>迭代版本</Button>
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
        </ModalBody>
        {iterationDialog}
      </ModalDialog>}
        {headerAction}
      </div>
    </div>}
    actions={current ? <>
        <Button type="button" size="sm" variant="secondary" aria-label="重新生成"
          title="创建新 Output，确认设置后再生成"
          disabled={!canPrepareRegeneration} onClick={prepareRegeneration}>
          <RotateCcw size={14} aria-hidden="true"/>重新生成
        </Button>
        <Button type="button" size="sm" variant="brand" ref={iterateButton} disabled={!canOpenIteration}
          onClick={()=>{if(baseResult&&!baseChanged&&(ongoingIteration||iterationId||unresolved))setContinueOpen(true);else openIteration(current)}}>
          <WandSparkles size={14} aria-hidden="true"/>迭代版本
        </Button>
      </> : undefined}>
    {!output.typeLocked&&!active&&!submittingGeneration&&<Select label="生成结果类型" appearance="workspace" value={output.generationType}
      options={(['text','image'] as const).map(type=>{
        const unavailable=type!==output.generationType&&availableTypes&&!availableTypes.includes(type)
        return {value:type,label:`${typeLabels[type]}${unavailable?' · 项目未启用':''}`,disabled:unavailable}
      })} disabled={disabled||busy||!!pending||output.executionState==='outcome_unknown'} onValueChange={chooseType}/>}
    {image && output.typeLocked && <div className="canvas-managed-output-image-settings" role="group" aria-label="已锁定的图片规格">
      {Object.entries(actualImageSpec(output.imageResult)).map(([key,value])=><Select key={key}
        appearance="workspace" className="canvas-output-locked-setting"
        label={key==='ratio'?'图片比例':'图片清晰度'} value={value}
        options={[{value,label:value}]} disabled/>)}
    </div>}
    {image && !output.typeLocked && <div className="canvas-managed-output-image-settings" role="group" aria-label="图片生成设置">
      <Select label="图片比例" appearance="workspace" value={customRatio ? 'custom' : aspectRatio}
        options={workflowImageRatioOptions} disabled={disabled || busy || active || !!pending}
        onValueChange={value => setAspectRatio(value === 'custom' ? '' : value)}/>
      <Select label="图片清晰度" appearance="workspace" value={selectedSize}
        options={output.imageDefaults?.resolutionSelection ? workflowImageQualityOptions : [{value: selectedSize, label: '模型默认'}]}
        disabled={disabled || busy || active || !!pending || !output.imageDefaults?.resolutionSelection}
        onValueChange={value => { if (isWorkflowImageSize(value)) setImageSize(value) }}/>
      {customRatio && <input className="workspace-field" aria-label="自定义图片比例"
        aria-invalid={invalidRatio} placeholder="宽:高（1:4 至 4:1）" maxLength={9}
        disabled={disabled || busy || active || !!pending} value={aspectRatio}
        onChange={event => setAspectRatio(event.target.value.trim().replace('：', ':'))}/>}
    </div>}
    {!historyOpen && iterationDialog}
    {(current||output.lastExecutionId||submittingGeneration||pending) && <div className="canvas-managed-output-reveal" data-output-type={output.generationType}>
    <div className="canvas-managed-output-result" aria-busy={working}>
      {current && <ul className="output-card-items canvas-managed-output-preview" data-output-type={current.generationType}>
        <OutputPreview inlineContent key={promotionIdentity(current)} path={`${canvasOutputResultPath(projectId, current)}/content`} index={0}
          item={{ ...current, dataType: current.generationType === 'image' ? 'material.image@1' : 'text@1' }} label={`${name} · v${current.version}`}/>
      </ul>}
      {!current&&<div className="canvas-managed-output-empty" role="group" aria-label="结果预览（尚未生成）">{stateContent}</div>}
      {current&&stateContent&&<div className="canvas-managed-output-state-overlay">{stateContent}</div>}
      {(!disabled || promotion) && promotionResult && <div className="canvas-managed-output-promotion" key={promotionKey}>
        {promotionResult.generationType === 'text' ? <CanvasTextPromotion projectId={projectId} actorId={actorId}
          runId={promotionResult.executionId} outputId={promotionResult.outputId} workflowName={name} finishedAt={promotionFinishedAt}
          onOpenAsset={onOpenAsset} onDialogOpenChange={onPromotionOpen} sourceLabel="来源流程" iconOnly/> : promotionKey && savedImage ? <>
            <span className="sr-only" role="status">已保存为资产 · v{savedImage.version}</span>
            {savedImage.target && onOpenAsset ? <Button type="button" size="icon-sm" variant="outline" aria-label="查看资产" title="查看资产"
              onClick={() => onOpenAsset(savedImage.target!)}><PackageCheck aria-hidden="true"/></Button>:<PackageCheck size={16} aria-hidden="true"/>}
          </> : <OutputCardAssetDialog path={`${canvasOutputResultPath(projectId, promotionResult)}/promote`} projectPath={projectPath}
            userId={actorId} outputId={promotionResult.outputId} image disabled={!!disabled} onDialogOpenChange={onPromotionOpen} iconOnly
            onSaved={(version, target) => promotionKey && setSaved(previous => ({ ...previous, [promotionKey]: { version, target } }))}/>}
        {promotionResult.generationType === 'image' && onSetStyleAnchor && (
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label="设为项目画风"
            title="设为项目画风"
            disabled={!!disabled}
            onClick={() => onSetStyleAnchor({
              name,
              imageUrl: `/api/v1${canvasOutputResultPath(projectId, promotionResult)}/content`,
            })}
          >
            <Palette size={14} aria-hidden="true" />
          </Button>
        )}
        {promotionResult.generationType === 'image' && onSetCharacterAnchor && (
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label="设为角色锚点"
            title="设为角色锚点"
            disabled={!!disabled}
            onClick={() => onSetCharacterAnchor({
              name,
              imageUrl: `/api/v1${canvasOutputResultPath(projectId, promotionResult)}/content`,
            })}
          >
            <UserPlus size={14} aria-hidden="true" />
          </Button>
        )}
      </div>}
    </div></div>}
    {!current&&!output.lastExecutionId&&!pending&&!submittingGeneration&&stateContent}
    {output.sourcesUpdated && <div className="canvas-managed-output-updated">
      <p role="status">上游 Input 已更新。当前结果已保留，基于 {sourceRevisionLabel(currentSource, inputRevision)}。</p>
    </div>}
  </WorkflowOutputNode>
}
