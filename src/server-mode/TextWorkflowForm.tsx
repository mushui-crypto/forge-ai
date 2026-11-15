import { useEffect, useState } from 'react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'

type Template = { id: string; maxPromptBytes: number }
type Run = { id: string; status: string; outputNodeId?: string; pollUrl: `/api/v1/${string}` }
const running = new Set(['pending', 'running', 'queued'])

export function TextWorkflowForm({ path, onRun }: {
  path: `/api/v1/${string}`
  onRun: (id: string, status: string, outputNodeRunId?: string) => void
}) {
  const route = `${path}/workflows/text-runs` as const
  const [templates, setTemplates] = useState<Template[]>([])
  const [templateId, setTemplateId] = useState('text.generate.v1')
  const template = templates.find(item => item.id === templateId) ?? templates[0]
  const [prompt, setPrompt] = useState('')
  const [run, setRun] = useState<Run>()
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
    if (!run || !running.has(run.status)) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll(current: Run) {
      try {
        const { execution, nodes } = await apiClient.get<{ execution: { status: string }; nodes: { id: string; nodeId: string }[] }>(current.pollUrl, controller.signal)
        if (controller.signal.aborted) return
        if (running.has(execution.status)) timer = setTimeout(() => void poll(current), 1000)
        else {
          setRun({ ...current, status: execution.status })
          onRun(current.id, execution.status, nodes.find(node => node.nodeId === current.outputNodeId)?.id)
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
    if (!template || busy || inProgress || !prompt.trim() || tooLong) return
    setBusy(true)
    setError('')
    try {
      const result = await apiClient.post<{ executionId: string; outputNodeId?: string; pollUrl: Run['pollUrl'] }>(route, { templateId: template.id, prompt })
      setRun({ id: result.executionId, pollUrl: result.pollUrl, outputNodeId: template.id === 'image-text.generate.v1' ? undefined : result.outputNodeId, status: 'pending' })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '提交失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  if (!template) return error ? <p className="server-error" role="alert">{error}</p> : null
  return <section className="server-card server-text-export">
    <h3>{templates.length > 1 ? '生成结果' : '生成文本'}</h3>
    <form onSubmit={event => { event.preventDefault(); void submit() }}>
      {templates.length > 1 && <label className="canvas-field">生成类型
        <select value={template.id} onChange={event => setTemplateId(event.target.value)} disabled={busy || inProgress}>
          {templates.map(item => <option key={item.id} value={item.id}>{item.id === 'image-text.generate.v1' ? '图文' : '文本'}</option>)}
        </select>
      </label>}
      <label className="canvas-field">创作指令<textarea value={prompt} onChange={event => setPrompt(event.target.value)} rows={2} required /></label>
      <Button className="ui-button primary" disabled={busy || inProgress || !prompt.trim() || !!tooLong}>运行 Workflow</Button>
    </form>
    {tooLong && <p role="status">创作指令最多 {template.maxPromptBytes} UTF-8 字节。</p>}
    {error && <p className="server-error" role="alert">{error}</p>}
    {error && inProgress && <Button onClick={() => { setError(''); setPollAttempt(value => value + 1) }}>重新读取运行状态</Button>}
    {run && <p role="status">{inProgress ? 'Workflow 正在运行…' : run.status === 'succeeded' ? (template.id === 'image-text.generate.v1' ? '图文已生成' : '文本已生成') : `Workflow 状态 · ${run.status}`}</p>}
  </section>
}
