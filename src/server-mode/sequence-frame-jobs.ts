import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '@/api/client'
import type { SequenceDirection, SequencePerspective, SequenceFacing } from '@/game/sequence-frame-pipeline'
import { isSequenceJobActive, type SequenceJobView, type SequenceSheetAction } from '@/game/sequence-frame-plan'

/** Browser side of the server sequence job: create, read and resume. Generation itself never runs in the page. */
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

const base = (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/sequence-frames/jobs` as const

export const sequenceJobsApi = {
  start: (projectId: string, input: StartSequenceJobInput) =>
    apiClient.post<{ job: SequenceJobView; created: boolean }>(base(projectId) as `/api/v1/${string}`, input).then(result => result.job),
  list: (projectId: string, signal?: AbortSignal) =>
    apiClient.get<{ jobs: SequenceJobView[] }>(base(projectId) as `/api/v1/${string}`, signal).then(result => Array.isArray(result?.jobs) ? result.jobs : []),
  resume: (projectId: string, jobId: string, target?: { direction: SequenceDirection; action: SequenceSheetAction }) =>
    apiClient.post<{ job: SequenceJobView }>(`${base(projectId)}/${encodeURIComponent(jobId)}/resume` as `/api/v1/${string}`, target ?? {}).then(result => result.job),
}

const POLL_MS = 3000

/**
 * Latest sequence job per canvas object, refreshed while any job is active. Reloading the page simply re-reads
 * the list, so progress and finished frames come back without the browser having driven anything.
 */
export function useSequenceFrameJobs(projectId: string, enabled: boolean, api = sequenceJobsApi) {
  const [jobs, setJobs] = useState<Record<string, SequenceJobView>>({})
  const [loadError, setLoadError] = useState('')
  const [tick, setTick] = useState(0)
  const anyActive = Object.values(jobs).some(isSequenceJobActive)
  const merge = useCallback((job: SequenceJobView) => setJobs(current => ({ ...current, [job.assetId]: job })), [])
  const loaded = useRef(false)
  const failures = useRef(0)

  useEffect(() => {
    if (!enabled || (loaded.current && !anyActive && !failures.current)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api.list(projectId, controller.signal).then(list => {
        loaded.current = true
        failures.current = 0
        setLoadError('')
        setJobs(current => {
          const next = { ...current }
          for (const job of list) next[job.assetId] = job
          return next
        })
      }).catch(error => {
        if (controller.signal.aborted) return
        failures.current = Math.min(failures.current + 1, 5)
        setLoadError(error instanceof Error ? error.message : '无法读取序列帧进度')
      }).finally(() => { if (!controller.signal.aborted) setTick(value => value + 1) })
    // Errors back off (3s → 48s) so an unavailable endpoint never turns into a request loop.
    }, failures.current ? POLL_MS * 2 ** (failures.current - 1) : loaded.current ? POLL_MS : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [api, anyActive, enabled, projectId, tick])

  const start = useCallback(async (input: StartSequenceJobInput) => {
    const job = await api.start(projectId, input)
    merge(job)
    return job
  }, [api, merge, projectId])
  const resume = useCallback(async (jobId: string, target?: { direction: SequenceDirection; action: SequenceSheetAction }) => {
    const job = await api.resume(projectId, jobId, target)
    merge(job)
    return job
  }, [api, merge, projectId])

  return { jobs, start, resume, loadError }
}
