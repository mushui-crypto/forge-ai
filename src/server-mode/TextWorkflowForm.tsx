import { useEffect, useRef, useState } from 'react'
import { ApiClientError, apiClient } from '@/api/client'
import { Select } from '@/components/ui/select'
import { Button } from '@/components/ui/button'

type Template = { id: string; maxPromptBytes: number; model?: string }
type Run = { id: string; status: string; outputNodeId?: string; failure?: string; pollUrl: `/api/v1/${string}` }
type StartIntent = { key: string; body: { templateId: string; prompt: string; model?: string } }
const imageTemplate = 'image.generate.v1'
const running = new Set(['pending', 'running', 'queued'])

export function TextWorkflowForm({ path, actorId, onRun }: {
  path: `/api/v1/${string}`
  actorId: string
  onRun: (id: string, status: string, outputNodeRunId?: string) => void
}) {
  const route = `${path}/workflows/text-runs` as const
  const intentKey = 'forge.workflow-image-start.v1:' + JSON.stringify([actorId, route])
  const [pending, setPending] = useState<StartIntent | undefined>(() => {
    try {
      const raw = sessionStorage.getItem(intentKey)
      if (!raw) return undefined
      const intent = JSON.parse(raw) as StartIntent
      if (typeof intent.key === 'string' && typeof intent.body?.prompt === 'string' &&
          intent.body.templateId === imageTemplate && typeof intent.body.model === 'string') return intent
    } catch { /* No recoverable command in this session. */ }
    return undefined
  })
  const [templates, setTemplates] = useState<Template[]>([])
  const [templateId, setTemplateId] = useState(pending?.body.templateId ?? 'text.generate.v1')
  const template = templates.find(item => item.id === templateId) ?? templates[0]
  const [prompt, setPrompt] = useState(pending?.body.prompt ?? '')
  const [run, setRun] = useState<Run>()
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pollAttempt, setPollAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void apiClient.get<{ enabled: boolean; templates: Template[] }>(route, controller.signal)
      .then(result => { if (result.enabled && !controller.signal.aborted) setTemplates(result.templates) })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [route])

  useEffect(() => {
    if (!run || (!running.has(run.status) && run.status !== 'paused')) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll(current: Run) {
      try {
        const { execution, nodes } = await apiClient.get<{ execution: { status: string }; nodes: { id: string; nodeId: string; error?: string }[] }>(current.pollUrl, controller.signal)
        if (controller.signal.aborted) return
        if (running.has(execution.status)) timer = setTimeout(() => void poll(current), 1000)
        else {
          const outputNode = nodes.find(node => node.nodeId === current.outputNodeId)
          if (current.status !== execution.status) setRun({ ...current, status: execution.status, failure: outputNode?.error })
          onRun(current.id, execution.status, outputNode?.id)
        }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '无法读取运行状态。')
      }
    }
    void poll(run)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [run, pollAttempt, onRun])

  const tooLong = template && new TextEncoder().encode(prompt).length > template.maxPromptBytes
  const inProgress = !!run && running.has(run.status)
  async function submit() {
    if ((!template && !pending) || submitting.current || inProgress || (!pending && (!prompt.trim() || tooLong))) return
    if (run?.status === 'paused' && !pending &&
        !window.confirm('原运行结果待核查。确定发起一次新的生成？')) return
    submitting.current = true
    setBusy(true)
    setError('')
    const intent = pending ?? { key: crypto.randomUUID(), body: { templateId: template!.id, prompt, ...(template?.model ? { model: template.model } : {}) } }
    if (intent.body.templateId === imageTemplate) {
      try { sessionStorage.setItem(intentKey, JSON.stringify(intent)) }
      catch {
        setError('无法保留启动请求，请检查浏览器存储。')
        submitting.current = false
        setBusy(false)
        return
      }
    }
    setPending(intent)
    const clearIntent = () => {
      if (intent.body.templateId === imageTemplate) {
        try { sessionStorage.removeItem(intentKey) } catch { /* A retained key can still be replayed safely. */ }
      }
      setPending(undefined)
    }
    try {
      const result = await apiClient.post<{ executionId: string; outputNodeId?: string; pollUrl: Run['pollUrl'] }>(route, intent.body, intent.key)
      clearIntent()
      setRun({ id: result.executionId, pollUrl: result.pollUrl, outputNodeId: intent.body.templateId === 'image-text.generate.v1' ? undefined : result.outputNodeId, status: 'pending' })
    } catch (reason) {
      const uncertain = !(reason instanceof ApiClientError) || reason.status === 0 || (reason.status >= 500 && reason.code !== 'CAPABILITY_UNAVAILABLE') || reason.code === 'INVALID_RESPONSE'
      if (!uncertain) clearIntent()
      setError(uncertain ? '启动结果待确认。请核对原请求。' : reason.message)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  if (!template && !pending) return error ? <p className="server-error" role="alert">{error}</p> : null
  return <section className="server-card server-text-export">
    <h3>{templates.length > 1 ? '生成结果' : '生成文本'}</h3>
    <form onSubmit={event => { event.preventDefault(); void submit() }}>
      {templates.length > 1 && <label className="canvas-field">生成类型
        <Select label="生成类型与模型" value={template?.id ?? templateId} disabled={busy || inProgress || !!pending} onValueChange={setTemplateId}
          options={templates.map(item => ({value:item.id,label:item.model ? `图片 · ${item.model}` : item.id === 'image-text.generate.v1' ? '图文' : '文本'}))}/>
      </label>}
      <label className="canvas-field">创作指令<textarea value={prompt} onChange={event => setPrompt(event.target.value)} rows={2} required readOnly={busy || inProgress || !!pending}/></label>
      <Button className="ui-button primary" disabled={busy || inProgress || (!pending && (!prompt.trim() || !!tooLong))}>
        {pending && !busy ? '核对启动请求' : busy ? '正在提交…' : run ? '发起新生成' : '运行 Workflow'}
      </Button>
    </form>
    {tooLong && <p role="status">创作指令最多 {template?.maxPromptBytes} UTF-8 字节。</p>}
    {error && <p className="server-error" role="alert">{error}</p>}
    {((error && inProgress) || run?.status === 'paused') && <Button onClick={() => { setError(''); setPollAttempt(value => value + 1) }}>重新读取运行状态</Button>}
    {run && <p role="status">{inProgress ? 'Workflow 正在运行…' : run.status === 'succeeded' ? '生成完成' : run.status === 'paused' ? '运行已暂停，结果待核查。' : run.status === 'failed' ? run.failure === 'provider_rejected'
      ? '模型服务拒绝了请求。可修改提示词后发起新生成。'
      : run.failure === 'output_validation' ? '模型返回的图片无效。可发起新生成。' : '生成失败，可发起新生成。' : `Workflow 状态 · ${run.status}`}</p>}
  </section>
}
