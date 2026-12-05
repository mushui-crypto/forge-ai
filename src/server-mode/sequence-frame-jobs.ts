import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient } from '@/api/client'
import type { SequenceDirection, SequencePerspective, SequenceFacing } from '@/game/sequence-frame-pipeline'
import { isSequenceJobActive, latestJobsByAsset, newestSequenceJobFirst, type SequenceJobView, type SequenceSheetAction } from '@/game/sequence-frame-plan'

/** Browser side of the server sequence job: create, read, resume and cancel. Generation itself never runs in the page. */
export type StartSequenceJobInput = {
  assetId: string
  anchorId: string
  perspective: SequencePerspective
  facing: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
  only?: { direction: SequenceDirection; action: SequenceSheetAction }
  seed?: Record<string, string[]>
}

/** Project perspective plus what the vision model saw in one character (facing, left-right symmetry). */
export type SequenceViewpointView = {
  perspective: SequencePerspective | null
  perspectiveSource: 'manual' | 'model' | null
  facing: SequenceFacing | null
  symmetric: boolean | null
  reason: string
}

const projectBase = (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/sequence-frames` as const
const base = (projectId: string) => `${projectBase(projectId)}/jobs` as const
const api = (path: string) => path as `/api/v1/${string}`

export const sequenceJobsApi = {
  start: (projectId: string, input: StartSequenceJobInput) =>
    apiClient.post<{ job: SequenceJobView; created: boolean }>(api(base(projectId)), input).then(result => result.job),
  /** Without `assetId`: latest job per character and perspective. With it: also every perspective's last finished job. */
  list: (projectId: string, signal?: AbortSignal, assetId?: string) =>
    apiClient.get<{ jobs: SequenceJobView[] }>(api(`${base(projectId)}${assetId ? `?assetId=${encodeURIComponent(assetId)}` : ''}`), signal).then(result => Array.isArray(result?.jobs) ? result.jobs : []),
  resume: (projectId: string, jobId: string, target?: { direction: SequenceDirection; action: SequenceSheetAction }) =>
    apiClient.post<{ job: SequenceJobView }>(api(`${base(projectId)}/${encodeURIComponent(jobId)}/resume`), target ?? {}).then(result => result.job),
  cancel: (projectId: string, jobId: string) =>
    apiClient.post<{ job: SequenceJobView }>(api(`${base(projectId)}/${encodeURIComponent(jobId)}/cancel`), {}).then(result => result.job),
}

export const sequenceViewpointApi = {
  read: (projectId: string, signal?: AbortSignal) =>
    apiClient.get<{ viewpoint: { perspective: SequencePerspective; source: 'manual' | 'model' } | null }>(api(`${projectBase(projectId)}/viewpoint`), signal).then(result => result?.viewpoint ?? null),
  save: (projectId: string, perspective: SequencePerspective) =>
    apiClient.post<{ viewpoint: { perspective: SequencePerspective; source: 'manual' | 'model' } | null }>(api(`${projectBase(projectId)}/viewpoint`), { perspective }).then(result => result?.viewpoint ?? null),
  infer: (projectId: string, input: { assetId: string; referenceMaterialId?: string; context?: string }) =>
    apiClient.post<SequenceViewpointView>(api(`${projectBase(projectId)}/infer-viewpoint`), { ...input, context: input.context?.slice(0, 1500) }),
}

const POLL_MS = 3000
/**
 * Sequence jobs of the project, refreshed while any job is active. Jobs are kept per id, so the frames drawn for the
 * other perspective stay available. Reloading the page re-reads the list, so progress and results come back.
 */
export function useSequenceFrameJobs(projectId: string, enabled: boolean, client = sequenceJobsApi) {
  const [byId, setById] = useState<Record<string, SequenceJobView>>({})
  const [loadError, setLoadError] = useState('')
  const [tick, setTick] = useState(0)
  const anyActive = Object.values(byId).some(isSequenceJobActive)
  const merge = useCallback((list: readonly SequenceJobView[]) => setById(current => {
    const next = { ...current }
    for (const job of list) next[job.id] = job
    return next
  }), [])
  const loaded = useRef(false)
  const failures = useRef(0)

  useEffect(() => {
    if (!enabled || (loaded.current && !anyActive && !failures.current)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      client.list(projectId, controller.signal).then(list => {
        loaded.current = true
        failures.current = 0
        setLoadError('')
        merge(list)
      }).catch(error => {
        if (controller.signal.aborted) return
        failures.current = Math.min(failures.current + 1, 5)
        setLoadError(error instanceof Error ? error.message : '无法读取序列帧进度')
      }).finally(() => { if (!controller.signal.aborted) setTick(value => value + 1) })
    // Errors back off (3s → 48s) so an unavailable endpoint never turns into a request loop.
    }, failures.current ? POLL_MS * 2 ** (failures.current - 1) : loaded.current ? POLL_MS : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [client, anyActive, enabled, merge, projectId, tick])

  const jobs = useMemo(() => latestJobsByAsset(Object.values(byId)), [byId])
  const jobsFor = useCallback((assetId: string) => Object.values(byId).filter(job => job.assetId === assetId).sort(newestSequenceJobFirst), [byId])
  const one = useCallback(async (work: Promise<SequenceJobView>) => { const job = await work; merge([job]); return job }, [merge])
  const start = useCallback((input: StartSequenceJobInput) => one(client.start(projectId, input)), [client, one, projectId])
  const resume = useCallback((jobId: string, target?: { direction: SequenceDirection; action: SequenceSheetAction }) => one(client.resume(projectId, jobId, target)), [client, one, projectId])
  const cancel = useCallback((jobId: string) => one(client.cancel(projectId, jobId)), [client, one, projectId])
  /** Every perspective's jobs for one character, without the one-week window of the project list. */
  const refreshAsset = useCallback(async (assetId: string) => {
    const list = await client.list(projectId, undefined, assetId)
    merge(list)
    return list
  }, [client, merge, projectId])

  return { jobs, byId, jobsFor, start, resume, cancel, refreshAsset, loadError }
}

/**
 * The project's play perspective (decided once, then followed by every character) and per-character facing and
 * symmetry. Asking for a character only reaches the vision model the first time.
 */
export function useSequenceViewpoint(projectId: string, enabled: boolean, client = sequenceViewpointApi) {
  const [project, setProject] = useState<{ perspective: SequencePerspective; source: 'manual' | 'model' } | null>(null)
  const [profiles, setProfiles] = useState<Record<string, { facing: SequenceFacing | null; symmetric: boolean | null }>>({})
  const pending = useRef(new Map<string, Promise<SequenceViewpointView | null>>())

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    client.read(projectId, controller.signal).then(value => { if (value) setProject(current => current ?? value) }).catch(() => {})
    return () => controller.abort()
  }, [client, enabled, projectId])

  const infer = useCallback((input: { assetId: string; referenceMaterialId?: string; context?: string }) => {
    if (!enabled) return Promise.resolve(null)
    const key = `${input.assetId}:${input.referenceMaterialId ?? ''}`
    const running = pending.current.get(key)
    if (running) return running
    const request = client.infer(projectId, input).then(value => {
      if (value.perspective) setProject(current => current?.source === 'manual' ? current : { perspective: value.perspective!, source: value.perspectiveSource ?? 'model' })
      setProfiles(current => ({ ...current, [input.assetId]: { facing: value.facing, symmetric: value.symmetric } }))
      return value
    }).catch(() => {
      pending.current.delete(key)
      return null
    })
    pending.current.set(key, request)
    return request
  }, [client, enabled, projectId])

  const choose = useCallback(async (perspective: SequencePerspective) => {
    setProject({ perspective, source: 'manual' })
    if (!enabled) return
    await client.save(projectId, perspective).catch(() => {})
  }, [client, enabled, projectId])

  return { project, profiles, infer, choose }
}
