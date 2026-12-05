import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { apiClient } from '@/api/client'
import {
  createSequenceFrameJob,
  retrySequenceFrameJob,
  runSequenceFrameJob,
  type BackgroundRemovalResult,
  type SequenceAction,
  type SequenceAssetKind,
  type SequenceFacing,
  type SequenceFrameJob,
  type SequenceFrameSpec,
  type SequencePerspective,
  SEQUENCE_DIRECTIONS,
} from '@/game/sequence-frame-pipeline'

export type SequenceFrameAdapter = {
  produce: (input: {
    projectId: string
    assetId: string
    anchorId: string
    action: SequenceAction
    frameIndex: number
    retry: number
    perspective?: SequencePerspective
    facing?: SequenceFacing
    mode?: '2d' | '2.5d'
    direction?: string
    totalFrames?: number
    loopPhase?: string
    referenceFrameRefs?: string[]
    appearanceHint?: string
    referenceMaterialId?: string
  }) => Promise<{ assetRef: string }>
  removeBackground: (input: {
    projectId: string
    assetId?: string
    assetRef: string
    perspective?: SequencePerspective
    facing?: SequenceFacing
    appearanceHint?: string
    frameWidth?: number
    frameHeight?: number
  }) => Promise<BackgroundRemovalResult>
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
    produce: async input =>
      apiClient.post<{ assetRef: string; transparent?: boolean }>(
        `/api/v1/projects/${encodeURIComponent(input.projectId)}/sequence-frames/generate` as `/api/v1/${string}`,
        {
          assetId: input.assetId,
          anchorId: input.anchorId,
          action: input.action,
          frameIndex: input.frameIndex,
          retry: input.retry,
          ...(input.perspective ? { perspective: input.perspective } : {}),
          ...(input.facing ? { facing: input.facing } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.direction ? { direction: input.direction } : {}),
          ...(input.totalFrames ? { totalFrames: input.totalFrames } : {}),
          ...(input.loopPhase ? { loopPhase: input.loopPhase } : {}),
          ...(input.referenceFrameRefs?.length ? { referenceFrameRefs: input.referenceFrameRefs } : {}),
          ...(input.appearanceHint ? { appearanceHint: input.appearanceHint } : {}),
          ...(input.referenceMaterialId ? { referenceMaterialId: input.referenceMaterialId } : {}),
        }
      ),
    removeBackground: async input =>
      apiClient.post<{
        assetRef: string
        frameWidth?: number
        frameHeight?: number
        pivot?: { x: number; y: number }
      }>(
        `/api/v1/projects/${encodeURIComponent(input.projectId)}/sequence-frames/remove-background` as `/api/v1/${string}`,
        {
          assetRef: input.assetRef,
          ...(input.assetId ? { assetId: input.assetId } : {}),
          ...(input.perspective ? { perspective: input.perspective } : {}),
          ...(input.facing ? { facing: input.facing } : {}),
          ...(input.appearanceHint ? { appearanceHint: input.appearanceHint } : {}),
          ...(input.frameWidth ? { frameWidth: input.frameWidth } : {}),
          ...(input.frameHeight ? { frameHeight: input.frameHeight } : {}),
        }
      ),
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
  kind = 'character',
  perspective = 'side',
  facing = 'right',
  appearanceHint,
  referenceMaterialId,
  onCompleted,
  adapter = createProductionSequenceFrameAdapter(),
}: {
  projectId: string
  anchorId: string
  assetId: string
  kind?: SequenceAssetKind
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
  onCompleted?: (spec: SequenceFrameSpec) => void
  adapter?: SequenceFrameAdapter
}) {
  const [job, setJob] = useState<SequenceFrameJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const execute = async (current: SequenceFrameJob, only?: { direction?: import('@/game/sequence-frame-pipeline').SequenceDirection; action?: SequenceAction; frameIndex?: number }) => {
    setBusy(true)
    setError('')
    try {
      const result = await runSequenceFrameJob(current, {
        only,
        frameWidth: 128,
        frameHeight: 128,
        produce: input =>
          adapter.produce({
            ...input,
            projectId,
            assetId,
            anchorId,
            perspective,
            facing,
            appearanceHint,
            referenceMaterialId,
          }),
        removeBackground: (assetRef, meta) =>
          adapter.removeBackground({
            projectId,
            assetId,
            assetRef,
            perspective: meta?.perspective ?? perspective,
            facing: meta?.facing ?? facing,
            appearanceHint: meta?.appearanceHint ?? appearanceHint,
            frameWidth: meta?.frameWidth ?? 128,
            frameHeight: meta?.frameHeight ?? 128,
          }),
        onProgress: progress => setJob(progress),
      })
      setJob(result)
      if (result.status === 'succeeded' && result.spec) {
        onCompleted?.(result.spec)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '序列帧生成失败')
    } finally {
      setBusy(false)
    }
  }

  const start = () => {
    setError('')
    const next = createSequenceFrameJob({
      id: `sequence-${assetId}`,
      assetId,
      kind,
      anchorId,
      perspective,
      facing,
      appearanceHint,
      referenceMaterialId,
      directions: [...SEQUENCE_DIRECTIONS],
    })
    setJob(next)
    void execute(next)
  }

  const run = async (only?: { direction?: import('@/game/sequence-frame-pipeline').SequenceDirection; action?: SequenceAction; frameIndex?: number }) => {
    if (job) await execute(job, only)
  }

  if (!job) {
    return (
      <section className="director-sequence-panel" aria-label="序列帧生产">
        <strong>概念锚点已确认</strong>
        <p>自动生成角色 idle、move、action 序列帧（{perspective === 'topdown' ? '俯视角' : '横版'} · {facing === 'left' ? '朝左' : '朝右'}）。</p>
        <Button type="button" size="sm" onClick={start}>
          开始生成序列帧
        </Button>
      </section>
    )
  }

  const groups = [...new Set(job.tasks.map(task => `${task.direction ?? job.direction ?? 'front'}:${task.action}`))]
  return (
    <section className="director-sequence-panel" aria-label="序列帧生产">
      <strong>序列帧 {job.status === 'succeeded' ? '已完成' : job.status === 'failed' ? '部分失败' : '处理中'}</strong>
      <p>
        {job.spec
          ? `${job.spec.frameCount} 帧 · ${job.spec.frameWidth}×${job.spec.frameHeight} · 脚底居中对齐 · RGBA 透明`
          : '保留已完成帧，可局部重抽'}
      </p>
      {error && <p role="alert">{error}</p>}
      {job.directionStatuses && <div aria-label="方向进度">{Object.entries(job.directionStatuses).map(([direction, status]) => <span key={direction}>{direction} · {status}</span>)}</div>}
      {groups.map(group => {
        const [direction, action] = group.split(':') as [string, SequenceAction]
        const tasks = job.tasks.filter(task => (task.direction ?? job.direction ?? 'front') === direction && task.action === action)
        return (
          <div key={group} className="director-sequence-action">
            <span>
              {direction} · {action} · {tasks.filter(task => task.status === 'succeeded').length}/{tasks.length}
            </span>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run({ direction: tasks[0]?.direction, action })}>
              重抽动作
            </Button>
            {tasks.map(
              task =>
                task.status === 'failed' && (
                  <div key={task.id}>
                    {task.error && <p role="alert">第 {task.frameIndex + 1} 帧：{task.error}</p>}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        const retried = retrySequenceFrameJob(job, { direction: task.direction, frameIndex: task.frameIndex, action })
                        setJob(retried)
                        void execute(retried, { direction: task.direction, action, frameIndex: task.frameIndex })
                      }}
                    >
                      重试第 {task.frameIndex + 1} 帧
                    </Button>
                  </div>
                )
            )}
          </div>
        )
      })}
    </section>
  )
}
