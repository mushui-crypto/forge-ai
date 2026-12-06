import { Check, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { GenerationSpinner } from '@/components/ui/generation-spinner'

export type DirectorEvent = {
  id: string
  type: string
  at: string
  endedAt: string | null
  status: string | null
}

const eventLabels: Record<string, [string, string?]> = {
  claimed: ['开始执行'],
  director_context_read: ['已读取项目上下文'],
  director_knowledge_started: ['正在检索知识'],
  director_knowledge_finished: ['已结束知识检索'],
  'director.plan': ['正在分析任务', '已生成回复或执行方案'],
  'director.content': ['正在生成正文', '正文已生成'],
  'director.reply': ['正在回答', '已生成回复'],
  'image.generate': ['正在生成图像', '已生成图像'],
  'project_context.get': ['正在读取项目上下文', '已读取项目上下文'],
  'asset_skill.execute': ['正在执行 Skill', '已执行 Skill'],
  'workflow.query': ['正在读取 Workflow', '已读取 Workflow'],
  'workflow.claimed': ['正在执行 Workflow'],
  'workflow.waiting_approval': ['Workflow 等待确认'],
  'workflow.completed': ['Workflow 已完成'],
  'workflow.failed': ['Workflow 执行失败'],
  'workflow.cancelled': ['Workflow 已取消'],
  'workflow.outcome_unknown': ['Workflow 执行中断'],
  'canvas_object.create_text': ['正在写入画布文本', '已写入画布文本'],
  'canvas_object.generate_image': ['正在生成画布图像', '已生成画布图像'],
  tool: ['正在调用工具', '已完成工具调用'],
  paused: ['已暂停'],
  completed: ['执行完成'],
  failed: ['执行失败'],
  cancelled: ['执行取消'],
  outcome_unknown: ['执行中断'],
}

function eventLabel(event: DirectorEvent, skillLabel?: string) {
  const [active, complete] = event.type === 'asset_skill.execute' && skillLabel
    ? [`正在执行 ${skillLabel}`, `已执行 ${skillLabel}`]
    : eventLabels[event.type] ?? ['执行步骤']
  if (event.status === 'failed') return `${active.replace(/^正在/, '')}失败`
  if (event.status === 'outcome_unknown') return event.type.startsWith('workflow.') ? 'Workflow 执行中断' : '执行中断'
  return event.status === 'succeeded' ? complete ?? active : active
}

export function directorPhase(events: DirectorEvent[]) {
  // Invocation status is authoritative even when Worker and database timestamps sort differently.
  const modelCall = events.find(event =>
    event.status === 'pending' && !event.endedAt &&
    ['director.plan', 'director.reply', 'director.content', 'image.generate'].includes(event.type))
  if (modelCall) return eventLabel(modelCall)

  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event.status === 'pending' || event.type === 'director_knowledge_started' || event.type === 'workflow.claimed') {
      const finish = event.type === 'director_knowledge_started' ? 'director_knowledge_finished'
        : event.type === 'workflow.claimed' ? 'workflow.' : ''
      if (!finish || !events.slice(index + 1).some(item => item.type.startsWith(finish))) return eventLabel(event)
    }
    if (event.type === 'claimed') break
  }
  const latest = events.at(-1)
  return latest?.type === 'director_context_read' ? eventLabel(latest) : '执行中'
}

type ProgressStepState = 'running' | 'done' | 'failed' | 'paused'

const terminalEventTypes = new Set(['completed', 'failed', 'cancelled', 'outcome_unknown', 'paused'])
const failureEventTypes = new Set(['failed', 'cancelled', 'outcome_unknown', 'workflow.failed', 'workflow.cancelled', 'workflow.outcome_unknown'])

function progressStepState(
  event: DirectorEvent,
  index: number,
  events: DirectorEvent[],
  running: boolean,
  paused: boolean,
  interrupted: boolean,
): ProgressStepState {
  if (
    event.status === 'failed' ||
    event.status === 'outcome_unknown' ||
    (interrupted && event.status === 'pending') ||
    failureEventTypes.has(event.type)
  ) {
    return 'failed'
  }
  if (paused && (event.status === 'pending' || event.type === 'paused')) {
    return 'paused'
  }
  if (running && !interrupted && !paused) {
    if (event.status === 'pending' && !event.endedAt) return 'running'
    if (
      event.type === 'director_knowledge_started' &&
      !events.slice(index + 1).some(item => item.type === 'director_knowledge_finished')
    ) {
      return 'running'
    }
    if (
      event.type === 'workflow.claimed' &&
      !events.slice(index + 1).some(item => item.type.startsWith('workflow.') && item.type !== 'workflow.claimed')
    ) {
      return 'running'
    }
  }
  return 'done'
}

export function DirectorProgress({ events, collapse, interrupted, skillLabel, running = false, paused = false }: {
  skillLabel?: string
  events: DirectorEvent[]
  collapse: boolean
  interrupted: boolean
  running?: boolean
  paused?: boolean
}) {
  const [choice, setChoice] = useState<boolean>()
  if (!events.length) return null
  const open = choice ?? !collapse
  const live = running && !interrupted && !paused
  const states = events.map((event, index) => progressStepState(event, index, events, running, paused, interrupted))
  const hasRunningStep = states.includes('running')
  const latest = events.at(-1)
  const showWaitingRow = live && !hasRunningStep && (!latest || !terminalEventTypes.has(latest.type))
  return <details className="director-progress" open={open} data-running={live ? 'true' : undefined} data-paused={paused ? 'true' : undefined}>
    <summary onClick={event => {
      event.preventDefault()
      setChoice(!open)
    }}>
      <ChevronRight size={13} className="director-progress-chevron" aria-hidden="true"/>
      <span className="director-progress-title">执行过程</span>
      {live && <span className="director-progress-live-dot" aria-hidden="true"/>}
    </summary>
    <ol className="director-progress-list">{events.map((event, index) => {
      const stepState = states[index]!
      const label = interrupted && event.status === 'pending'
        ? eventLabel(event, skillLabel).replace(/^正在/, '') + ' · 未完成'
        : eventLabel(event, skillLabel)
      return <li key={event.id} className="director-progress-step" data-step-state={stepState}>
        <span className="director-progress-step-icon" aria-hidden="true">
          {stepState === 'running' ? <GenerationSpinner size={12}/>
            : stepState === 'done' ? <Check size={11}/>
            : <span className={`director-progress-dot is-${stepState}`}/>}
        </span>
        <span className="director-progress-step-label">{label}</span>
      </li>
    })}
    {showWaitingRow && <li className="director-progress-step is-waiting" data-step-state="running" aria-hidden="true">
      <span className="director-progress-step-icon"><GenerationSpinner size={12}/></span>
      <span className="director-progress-skeleton"/>
    </li>}
    </ol>
  </details>
}

export function DirectorElapsed({ startedAt, completedAt, running, lastActivity }: {
  startedAt: string
  completedAt?: string | null
  running: boolean
  lastActivity: number
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  if (!running && !completedAt) return null
  const seconds = Math.max(0, Math.floor(((completedAt ? Date.parse(completedAt) : now) - Date.parse(startedAt)) / 1000))
  if (!Number.isFinite(seconds)) return null
  return <><span className="director-elapsed" aria-label={`执行耗时 ${seconds} 秒`}>
    {seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ` : ''}{seconds % 60} 秒
  </span>
    {running && lastActivity > 0 && now - lastActivity >= 30_000 &&
      <span className="director-elapsed">等待新的执行更新</span>}
  </>
}
