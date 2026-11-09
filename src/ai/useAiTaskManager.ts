import { useCallback, useEffect, useRef, useState } from 'react'
import { tokenboxAdapter, type ModelStatus, type ModelUsage } from './tokenbox-adapter'

export type AiTaskState = { status: 'idle' | 'planning' | 'running' | 'completed' | 'failed' | 'cancelled'; text: string; usage?: ModelUsage; modelId?: string; error?: string; structuredResult?: unknown; imageUrl?: string; revisedPrompt?: string }
const initial: AiTaskState = { status: 'idle', text: '' }

export function useAiTaskManager(project: { id: string; name: string; description: string; style: string; specs?: Record<string, string> }, taskId?: string) {
  const [availability, setAvailability] = useState<ModelStatus | null>(null)
  const [task, setTask] = useState<AiTaskState>(initial)
  const controllerRef = useRef<AbortController | null>(null)
  const context = [project.name, project.description, project.style, ...Object.entries(project.specs || {}).map(([key, value]) => `${key}: ${value}`)].filter(Boolean).join('\n').slice(0, 4000)
  useEffect(() => { let active = true; tokenboxAdapter.status().then(value => { if (active) setAvailability(value) }).catch(() => { if (active) setAvailability(null) }); return () => { active = false } }, [])
  useEffect(() => { setTask(initial); return () => controllerRef.current?.abort() }, [project.id])
  const stream = useCallback(async (prompt: string, linkedTaskId?: string) => {
    const abort = new AbortController(); controllerRef.current = abort; setTask({ status: 'planning', text: '' })
    try {
      setTask({ status: 'running', text: '' })
      const result = await tokenboxAdapter.stream({ projectId: project.id, taskId: linkedTaskId || taskId, prompt, context, signal: abort.signal }, delta => setTask(current => ({ ...current, status: 'running', text: current.text + delta })))
      setTask(current => ({ ...current, status: 'completed', modelId: result.modelId, usage: result.usage }))
    } catch (error) {
      setTask(current => ({ ...current, status: abort.signal.aborted ? 'cancelled' : 'failed', error: abort.signal.aborted ? undefined : error instanceof Error ? error.message : '模型调用失败' }))
    } finally { if (controllerRef.current === abort) controllerRef.current = null }
  }, [project.id, taskId, context])
  const generateStructured = useCallback(async (prompt: string, linkedTaskId?: string) => {
    const abort = new AbortController(); controllerRef.current = abort; setTask({ status: 'planning', text: '' })
    const schema = { type: 'object', additionalProperties: false, properties: { title: { type: 'string' }, summary: { type: 'string' }, nextSteps: { type: 'array', items: { type: 'string' } } }, required: ['title', 'summary', 'nextSteps'] }
    try {
      setTask({ status: 'running', text: '' })
      const result = await tokenboxAdapter.structured({ projectId: project.id, taskId: linkedTaskId || taskId, prompt, context, schema, signal: abort.signal })
      setTask({ status: 'completed', text: JSON.stringify(result.result, null, 2), structuredResult: result.result, usage: result.usage, modelId: result.usage.modelId })
    } catch (error) {
      setTask(current => ({ ...current, status: abort.signal.aborted ? 'cancelled' : 'failed', error: abort.signal.aborted ? undefined : error instanceof Error ? error.message : '模型调用失败' }))
    } finally { if (controllerRef.current === abort) controllerRef.current = null }
  }, [project.id, taskId, context])
  const generateImage = useCallback(async (prompt: string, linkedTaskId?: string) => {
    const abort = new AbortController(); controllerRef.current = abort; setTask({ status: 'planning', text: '' })
    try {
      setTask({ status: 'running', text: '' })
      const result = await tokenboxAdapter.image({ projectId: project.id, taskId: linkedTaskId || taskId, prompt, context, signal: abort.signal })
      setTask({ status: 'completed', text: result.revisedPrompt || '', revisedPrompt: result.revisedPrompt || undefined, imageUrl: result.imageUrl, usage: result.usage, modelId: result.usage.modelId })
    } catch (error) {
      setTask(current => ({ ...current, status: abort.signal.aborted ? 'cancelled' : 'failed', error: abort.signal.aborted ? undefined : error instanceof Error ? error.message : '图片生成失败' }))
    } finally { if (controllerRef.current === abort) controllerRef.current = null }
  }, [project.id, taskId, context])
  const cancel = useCallback(() => controllerRef.current?.abort(), [])
  const reset = useCallback(() => { controllerRef.current?.abort(); controllerRef.current = null; setTask(initial) }, [])
  return { availability, task, stream, generateStructured, generateImage, cancel, reset, busy: task.status === 'planning' || task.status === 'running' }
}
