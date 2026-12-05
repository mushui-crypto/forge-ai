import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { apiClient } from '@/api/client'
import type { SequenceFacing, SequencePerspective } from '@/game/sequence-frame-pipeline'
import { describeSequenceJobProgress, isSequenceJobActive } from '@/game/sequence-frame-plan'
import { useSequenceFrameJobs } from './sequence-frame-jobs'

/** Non-generation sequence calls. Frame generation itself is a server job (see sequence-frame-jobs.ts). */
export type SequenceFrameAdapter = {
  exportAsset?: (input: {
    projectId: string
    assetId: string
    name: string
    perspective: SequencePerspective
    facing: SequenceFacing
    frameWidth: number
    frameHeight: number
    actions: Record<string, { frameIds: string[]; frameCount: number }>
    appearanceHint?: string
  }) => Promise<{
    asset: { id: string; name: string }
    version: { id: string }
    spriteSheetRef: string
    manifest: Record<string, unknown>
  }>
  inferViewpoint?: (input: {
    projectId: string
    assetId: string
    referenceMaterialId?: string
    context?: string
  }) => Promise<{
    perspective: SequencePerspective
    facing: SequenceFacing
    reason?: string
  }>
}

export function createProductionSequenceFrameAdapter(): SequenceFrameAdapter {
  return {
    exportAsset: async input =>
      apiClient.post(
        `/api/v1/projects/${encodeURIComponent(input.projectId)}/sequence-frames/export-asset` as `/api/v1/${string}`,
        input
      ),
    inferViewpoint: async input =>
      apiClient.post(
        `/api/v1/projects/${encodeURIComponent(input.projectId)}/sequence-frames/infer-viewpoint` as `/api/v1/${string}`,
        input
      ),
  }
}

export function SequenceFramePanel({
  projectId,
  anchorId,
  assetId,
  perspective = 'side',
  facing = 'right',
  appearanceHint,
  referenceMaterialId,
}: {
  projectId: string
  anchorId: string
  assetId: string
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
}) {
  const { jobs, start, resume } = useSequenceFrameJobs(projectId, true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = jobs[assetId]
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try { await work() } catch (reason) { setError(reason instanceof Error ? reason.message : '序列帧生成失败') } finally { setBusy(false) }
  }

  if (!job) {
    return (
      <section className="director-sequence-panel" aria-label="序列帧生产">
        <strong>概念锚点已确认</strong>
        <p>{perspective === 'topdown' ? '俯视角 8 方向' : '横版左右 2 方向'} · 待机 / 行走 / 动作</p>
        {error && <p role="alert">{error}</p>}
        <Button type="button" size="sm" disabled={busy} onClick={() => void run(() => start({ assetId, anchorId, perspective, facing, appearanceHint, referenceMaterialId }))}>
          开始生成序列帧
        </Button>
      </section>
    )
  }

  const status = describeSequenceJobProgress(job)
  return (
    <section className="director-sequence-panel" aria-label="序列帧生产">
      <strong>序列帧 {job.state === 'succeeded' ? '已完成' : job.state === 'failed' ? '部分失败' : '生成中'}</strong>
      <p role="status" aria-live="polite">{job.state === 'failed' ? job.error : status.text}</p>
      <progress value={status.progress.percent} max={100} aria-label="序列帧生成进度" />
      {error && <p role="alert">{error}</p>}
      {job.state === 'failed' && (
        <Button type="button" size="sm" variant="outline" disabled={busy || isSequenceJobActive(job)} onClick={() => void run(() => resume(job.id))}>
          继续生成
        </Button>
      )}
    </section>
  )
}
