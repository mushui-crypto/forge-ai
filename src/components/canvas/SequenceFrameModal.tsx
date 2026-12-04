import { useEffect, useMemo, useState } from 'react'
import { Download, Film, Pause, Play, RefreshCw, Save } from 'lucide-react'
import { ModalDialog, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { getMaterialDisplayUrl } from '@/app/service-access/material-preview'
import { createProductionSequenceFrameAdapter, type SequenceFrameAdapter } from '@/server-mode/SequenceFramePanel'
import {
  createSequenceFrameJob,
  runSequenceFrameJob,
  type PersistedSequenceFrames,
  type SequenceAction,
  type SequenceFacing,
  type SequencePerspective,
} from '@/game/sequence-frame-pipeline'

const ACTION_LABELS: Record<'idle' | 'move' | 'action', string> = {
  idle: '待机 (Idle)',
  move: '移动 (Move)',
  action: '动作 (Action)',
}

const ACTIONS_ORDER: readonly ('idle' | 'move' | 'action')[] = ['idle', 'move', 'action']

export type SequenceFrameModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  opener?: HTMLElement | null
  projectId: string
  objectId: string
  objectName: string
  anchorId: string
  referenceMaterialId?: string
  fallbackImageUrl?: string
  perspective: SequencePerspective
  facing: SequenceFacing
  sequenceFrames?: PersistedSequenceFrames
  canEdit: boolean
  onChangePerspective: (perspective: SequencePerspective) => void
  onChangeFacing: (facing: SequenceFacing) => void
  onSaveSequenceFrames: (next: PersistedSequenceFrames) => void
  onNotify?: (message: string) => void
  adapter?: SequenceFrameAdapter
}

export function SequenceFrameModal({
  open,
  onOpenChange,
  opener,
  projectId,
  objectId,
  objectName,
  anchorId,
  referenceMaterialId,
  fallbackImageUrl,
  perspective,
  facing,
  sequenceFrames,
  canEdit,
  onChangePerspective,
  onChangeFacing,
  onSaveSequenceFrames,
  onNotify,
  adapter: providedAdapter,
}: SequenceFrameModalProps) {
  const adapter = useMemo(() => providedAdapter ?? createProductionSequenceFrameAdapter(), [providedAdapter])
  const [activeAction, setActiveAction] = useState<'idle' | 'move' | 'action'>('idle')
  const [playing, setPlaying] = useState(true)
  const [fps, setFps] = useState(8)
  const [frameCursor, setFrameCursor] = useState(0)
  const [showPivot, setShowPivot] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [savingAsset, setSavingAsset] = useState(false)
  const [error, setError] = useState('')
  const [frameUrls, setFrameUrls] = useState<Record<string, string>>({})

  const currentFrameIds = sequenceFrames?.actions?.[activeAction]?.frameIds ?? []

  // Resolve material:xxx refs to display URLs
  useEffect(() => {
    if (!open || !sequenceFrames) return
    const allRefs = Object.values(sequenceFrames.actions).flatMap(entry => entry.frameIds)
    const missing = allRefs.filter(ref => ref && !frameUrls[ref])
    if (!missing.length) return

    let cancelled = false
    void Promise.all(
      missing.map(async ref => {
        if (!ref.startsWith('material:')) return [ref, ref] as const
        const materialId = ref.slice('material:'.length)
        try {
          const url = await getMaterialDisplayUrl({ projectId, materialId, mediaType: 'image/png' })
          return [ref, url] as const
        } catch {
          return [ref, ''] as const
        }
      })
    ).then(entries => {
      if (cancelled) return
      setFrameUrls(prev => {
        const next = { ...prev }
        for (const [ref, url] of entries) {
          if (url) next[ref] = url
        }
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [open, projectId, sequenceFrames, frameUrls])

  // Animation playback loop
  useEffect(() => {
    if (!open || !playing || currentFrameIds.length <= 1) return
    const interval = window.setInterval(() => {
      setFrameCursor(prev => (prev + 1) % currentFrameIds.length)
    }, Math.max(40, Math.round(1000 / fps)))
    return () => window.clearInterval(interval)
  }, [open, playing, fps, currentFrameIds.length])

  useEffect(() => {
    setFrameCursor(0)
  }, [activeAction])

  const runGeneration = async (only?: { action?: SequenceAction; frameIndex?: number }) => {
    if (busyAction || !canEdit) return
    setBusyAction(only?.action ? `rerun:${only.action}` : 'all')
    setError('')
    try {
      const baseJob = createSequenceFrameJob({
        id: `sequence-${objectId}`,
        assetId: objectId,
        kind: 'character',
        anchorId,
        perspective,
        facing,
        appearanceHint: objectName,
        referenceMaterialId,
      })

      // Hydrate existing frames when doing a local rerun so completed frames are preserved
      if (only && sequenceFrames) {
        for (const task of baseJob.tasks) {
          const existingIds = sequenceFrames.actions?.[task.action]?.frameIds
          const existingRef = existingIds?.[task.frameIndex]
          const isTarget =
            (only.action === undefined || task.action === only.action) &&
            (only.frameIndex === undefined || task.frameIndex === only.frameIndex)
          if (existingRef && !isTarget) {
            task.assetRef = existingRef
            task.status = 'succeeded'
          }
        }
      }

      const done = await runSequenceFrameJob(baseJob, {
        only,
        frameWidth: sequenceFrames?.frameWidth ?? 128,
        frameHeight: sequenceFrames?.frameHeight ?? 128,
        produce: input =>
          adapter.produce({
            ...input,
            projectId,
            assetId: objectId,
            anchorId,
            perspective,
            facing,
            appearanceHint: objectName,
            referenceMaterialId,
          }),
        removeBackground: (assetRef, meta) =>
          adapter.removeBackground({
            projectId,
            assetId: objectId,
            assetRef,
            perspective: meta?.perspective ?? perspective,
            facing: meta?.facing ?? facing,
            appearanceHint: meta?.appearanceHint ?? objectName,
            frameWidth: meta?.frameWidth ?? 128,
            frameHeight: meta?.frameHeight ?? 128,
          }),
      })

      if (done.status === 'succeeded' && done.spec) {
        const persisted: PersistedSequenceFrames = {
          anchorId,
          perspective,
          facing,
          frameWidth: done.spec.frameWidth,
          frameHeight: done.spec.frameHeight,
          pivot: done.spec.pivot ?? { x: Math.round(done.spec.frameWidth / 2), y: done.spec.frameHeight - 5 },
          actions: done.spec.actions,
          updatedAt: new Date().toISOString(),
        }
        onSaveSequenceFrames(persisted)
        onNotify?.('序列帧已更新并关联到角色')
      } else {
        const failedTask = done.tasks.find(t => t.status === 'failed')
        setError(failedTask?.error || '部分序列帧生成失败，可单独重试')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '序列帧生成失败，请重试')
    } finally {
      setBusyAction(null)
    }
  }

  const handleSaveFormalAsset = async () => {
    if (!sequenceFrames || savingAsset || !adapter.exportAsset) return
    setSavingAsset(true)
    setError('')
    try {
      const result = await adapter.exportAsset({
        projectId,
        assetId: objectId,
        name: `${objectName} · 序列帧精灵图`,
        perspective,
        facing,
        frameWidth: sequenceFrames.frameWidth,
        frameHeight: sequenceFrames.frameHeight,
        actions: sequenceFrames.actions,
        appearanceHint: objectName,
      })
      onSaveSequenceFrames({
        ...sequenceFrames,
        spriteSheetAssetId: result.asset.id,
        spriteSheetRef: result.spriteSheetRef,
        updatedAt: new Date().toISOString(),
      })
      onNotify?.(`序列帧已保存为正式资产：${result.asset.name}`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存正式资产失败')
    } finally {
      setSavingAsset(false)
    }
  }

  const handleDownloadSpriteManifest = () => {
    if (!sequenceFrames) return
    const payload = {
      name: objectName,
      objectId,
      perspective,
      facing,
      frameWidth: sequenceFrames.frameWidth,
      frameHeight: sequenceFrames.frameHeight,
      pivot: sequenceFrames.pivot,
      actions: sequenceFrames.actions,
      exportedAt: new Date().toISOString(),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${objectName.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'character'}-sequence-spec.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const activeRef = currentFrameIds[frameCursor % Math.max(1, currentFrameIds.length)]
  const activeUrl = (activeRef ? frameUrls[activeRef] : undefined) ?? fallbackImageUrl

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      opener={opener}
      size="lg"
      busy={Boolean(busyAction) || savingAsset}
      aria-labelledby="sequence-frame-modal-title"
      contentClassName="modal canvas-radix-dialog canvas-sequence-modal"
    >
      <ModalHeader
        title={
          <span id="sequence-frame-modal-title" className="canvas-sequence-modal-title">
            <Film size={16} aria-hidden="true" />
            {objectName} · 序列帧 / 精灵图
          </span>
        }
        className="modal-head"
        closeLabel="关闭"
      />
      <ModalBody className="canvas-sequence-modal-body">
        <div className="canvas-sequence-meta-bar">
          <div className="canvas-sequence-meta-group" role="group" aria-label="视角模式">
            <span>视角</span>
            <button
              type="button"
              className={perspective === 'side' ? 'active' : ''}
              disabled={!canEdit || Boolean(busyAction)}
              onClick={() => onChangePerspective('side')}
            >
              横版侧视
            </button>
            <button
              type="button"
              className={perspective === 'topdown' ? 'active' : ''}
              disabled={!canEdit || Boolean(busyAction)}
              onClick={() => onChangePerspective('topdown')}
            >
              俯视角 45°
            </button>
          </div>
          <div className="canvas-sequence-meta-group" role="group" aria-label="默认朝向">
            <span>朝向</span>
            <button
              type="button"
              className={facing === 'left' ? 'active' : ''}
              disabled={!canEdit || Boolean(busyAction)}
              onClick={() => onChangeFacing('left')}
            >
              朝左
            </button>
            <button
              type="button"
              className={facing === 'right' ? 'active' : ''}
              disabled={!canEdit || Boolean(busyAction)}
              onClick={() => onChangeFacing('right')}
            >
              朝右
            </button>
          </div>
          {sequenceFrames && (
            <div className="canvas-sequence-spec-pill">
              {sequenceFrames.frameWidth}×{sequenceFrames.frameHeight} · 脚底锚点 ({sequenceFrames.pivot.x}, {sequenceFrames.pivot.y})
            </div>
          )}
        </div>

        {error && (
          <p className="canvas-sequence-error" role="alert">
            {error}
          </p>
        )}

        {!sequenceFrames ? (
          <div className="canvas-sequence-empty">
            <p>该角色尚未生成对齐后的透明序列帧。</p>
            <p className="canvas-sequence-empty-sub">
              将锁定原图外观、{perspective === 'topdown' ? '俯视角 45°' : '横版侧视'}与{facing === 'left' ? '朝左' : '朝右'}朝向，生成 idle / move / action 并按脚底中心点对齐裁切。
            </p>
            <Button
              type="button"
              className="ui-button primary"
              disabled={!canEdit || Boolean(busyAction)}
              onClick={() => void runGeneration()}
            >
              <RefreshCw size={14} className={busyAction ? 'animate-spin' : ''} aria-hidden="true" />
              {busyAction ? '正在生成与对齐序列帧…' : '生成全套序列帧'}
            </Button>
          </div>
        ) : (
          <div className="canvas-sequence-workspace">
            <div className="canvas-sequence-preview-pane">
              <div className="canvas-sequence-stage">
                {activeUrl ? (
                  <img
                    src={activeUrl}
                    alt={`${objectName} ${activeAction} 第 ${frameCursor + 1} 帧`}
                    className="canvas-sequence-stage-img"
                  />
                ) : (
                  <span className="canvas-sequence-loading">加载帧中…</span>
                )}
                {showPivot && sequenceFrames.frameHeight > 0 && (
                  <div
                    className="canvas-sequence-pivot-marker"
                    style={{
                      left: `${(sequenceFrames.pivot.x / sequenceFrames.frameWidth) * 100}%`,
                      top: `${(sequenceFrames.pivot.y / sequenceFrames.frameHeight) * 100}%`,
                    }}
                    title="脚底中心锚点 (Bottom-Center Pivot)"
                  />
                )}
              </div>
              <div className="canvas-sequence-player-controls">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPlaying(value => !value)}
                  aria-label={playing ? '暂停预览' : '播放预览'}
                >
                  {playing ? <Pause size={13} /> : <Play size={13} />}
                  {playing ? '暂停' : '播放'}
                </Button>
                <label className="canvas-sequence-fps">
                  <span>{fps} FPS</span>
                  <input
                    type="range"
                    min={4}
                    max={16}
                    value={fps}
                    onChange={e => setFps(Number(e.target.value))}
                    aria-label="播放帧率"
                  />
                </label>
                <label className="canvas-sequence-pivot-toggle">
                  <input
                    type="checkbox"
                    checked={showPivot}
                    onChange={e => setShowPivot(e.target.checked)}
                  />
                  <span>脚底锚点</span>
                </label>
              </div>
            </div>

            <div className="canvas-sequence-actions-pane">
              <div className="canvas-sequence-tabs" role="tablist" aria-label="动作序列">
                {ACTIONS_ORDER.map(action => {
                  const count = sequenceFrames.actions?.[action]?.frameIds?.length ?? 0
                  return (
                    <button
                      key={action}
                      type="button"
                      role="tab"
                      aria-selected={activeAction === action}
                      className={activeAction === action ? 'active' : ''}
                      onClick={() => setActiveAction(action)}
                    >
                      {ACTION_LABELS[action]} ({count})
                    </button>
                  )
                })}
              </div>

              <div className="canvas-sequence-action-toolbar">
                <span>共 {currentFrameIds.length} 帧</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canEdit || Boolean(busyAction)}
                  onClick={() => void runGeneration({ action: activeAction })}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  {busyAction === `rerun:${activeAction}` ? '重跑中…' : '局部重跑该动作'}
                </Button>
              </div>

              <div className="canvas-sequence-frame-strip">
                {currentFrameIds.map((ref, index) => {
                  const thumb = frameUrls[ref]
                  return (
                    <div
                      key={`${ref}-${index}`}
                      className={`canvas-sequence-frame-card${frameCursor === index ? ' active' : ''}`}
                    >
                      <button
                        type="button"
                        className="canvas-sequence-frame-thumb"
                        onClick={() => {
                          setPlaying(false)
                          setFrameCursor(index)
                        }}
                        aria-label={`查看第 ${index + 1} 帧`}
                      >
                        {thumb ? <img src={thumb} alt="" /> : <span>#{index + 1}</span>}
                      </button>
                      <div className="canvas-sequence-frame-footer">
                        <span>F{index + 1}</span>
                        <button
                          type="button"
                          disabled={!canEdit || Boolean(busyAction)}
                          onClick={() => void runGeneration({ action: activeAction, frameIndex: index })}
                          title="重抽此帧"
                          aria-label={`重抽第 ${index + 1} 帧`}
                        >
                          <RefreshCw size={11} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </ModalBody>
      <ModalFooter className="modal-actions">
        {sequenceFrames && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={!canEdit || Boolean(busyAction)}
              onClick={() => void runGeneration()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {busyAction === 'all' ? '重新生成中…' : '全量重跑'}
            </Button>
            <Button type="button" variant="outline" onClick={handleDownloadSpriteManifest}>
              <Download size={14} aria-hidden="true" />
              导出元数据
            </Button>
            {adapter.exportAsset && (
              <Button
                type="button"
                className="ui-button primary"
                disabled={!canEdit || savingAsset || Boolean(busyAction)}
                onClick={() => void handleSaveFormalAsset()}
              >
                <Save size={14} aria-hidden="true" />
                {savingAsset ? '正在保存资产…' : sequenceFrames.spriteSheetAssetId ? '更新正式资产' : '保存为正式资产'}
              </Button>
            )}
          </>
        )}
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      </ModalFooter>
    </ModalDialog>
  )
}
