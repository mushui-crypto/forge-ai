import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Film, Grid, Pause, Play, RefreshCw, Save } from 'lucide-react'
import { ModalDialog, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/modal'
import { DangerConfirmation, type DangerAction } from '@/components/ui/danger-confirmation'
import { Button } from '@/components/ui/button'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import { getMaterialDisplayUrl } from '@/app/service-access/material-preview'
import { createProductionSequenceFrameAdapter, type SequenceFrameAdapter } from '@/server-mode/SequenceFramePanel'
import {
  computeSpriteSheetLayout,
  type PersistedSequenceFrames,
  type SequenceFacing,
  type SequenceDirection,
  type SequencePerspective,
} from '@/game/sequence-frame-pipeline'
import {
  describeSequenceJobProgress,
  describeSequencePlan,
  isSequenceJobActive,
  SEQUENCE_DIRECTION_LABELS,
  SEQUENCE_PERSPECTIVE_LABELS,
  type SequenceJobView,
  type SequenceSheetAction,
} from '@/game/sequence-frame-plan'

const ACTION_LABELS: Record<'idle' | 'move' | 'action', string> = {
  idle: '待机',
  move: '移动',
  action: '动作',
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
  /** False when the character is not left-right symmetric: left-facing directions are drawn too (more images). */
  mirrored?: boolean
  /** Pixel-art project: frames scale without smoothing. */
  pixelArt?: boolean
  facing: SequenceFacing
  /** Frames for the current perspective only; switching perspective shows that perspective's frames or the empty state. */
  sequenceFrames?: PersistedSequenceFrames
  canEdit: boolean
  onChangePerspective: (perspective: SequencePerspective) => void
  onChangeFacing: (facing: SequenceFacing) => void
  onSaveSequenceFrames: (next: PersistedSequenceFrames) => void
  onNotify?: (message: string) => void
  /** Latest server job for this object; generation runs on the server and survives closing the page. */
  job?: SequenceJobView
  /** Starts a full job, or redraws one action in one direction. */
  onGenerate?: (only?: { direction: SequenceDirection; action: SequenceSheetAction }) => Promise<unknown>
  /** Re-queues the failed sheets of the current job. */
  onResume?: () => Promise<unknown>
  onStop?: () => Promise<unknown>
  adapter?: SequenceFrameAdapter
}

export function SequenceFrameModal({
  open,
  onOpenChange,
  opener,
  projectId,
  objectId,
  objectName,
  fallbackImageUrl,
  perspective,
  mirrored = true,
  pixelArt = false,
  facing,
  sequenceFrames,
  canEdit,
  onChangePerspective,
  onChangeFacing,
  onSaveSequenceFrames,
  onNotify,
  job,
  onGenerate,
  onResume,
  onStop,
  adapter: providedAdapter,
}: SequenceFrameModalProps) {
  const adapter = useMemo(() => providedAdapter ?? createProductionSequenceFrameAdapter(), [providedAdapter])
  const [viewTab, setViewTab] = useState<'sequence' | 'spritesheet'>('sequence')
  const [activeAction, setActiveAction] = useState<'idle' | 'move' | 'action'>('idle')
  const [activeDirection, setActiveDirection] = useState<SequenceDirection>('front')
  const [playing, setPlaying] = useState(true)
  const [fps, setFps] = useState(8)
  const [frameCursor, setFrameCursor] = useState(0)
  const [showPivot, setShowPivot] = useState(true)
  const [showSheetGrid, setShowSheetGrid] = useState(true)
  const [sheetDataUrl, setSheetDataUrl] = useState<string>('')
  const [requesting, setRequesting] = useState<string | null>(null)
  const [savingAsset, setSavingAsset] = useState(false)
  const [danger, setDanger] = useState<DangerAction | null>(null)
  const [error, setError] = useState('')
  const [frameUrls, setFrameUrls] = useState<Record<string, string>>({})
  const sheetCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const jobActive = isSequenceJobActive(job)
  const busyAction = requesting ?? (jobActive ? 'job' : null)
  const jobStopped = job?.state === 'failed' || job?.state === 'cancelled'
  const jobStatus = job && (jobActive || jobStopped) ? describeSequenceJobProgress(job) : null
  const directionList = sequenceFrames?.directions ?? []
  const shownDirection = directionList.length && !directionList.includes(activeDirection) ? directionList[0]! : activeDirection

  const planText = describeSequencePlan(perspective, mirrored)
  const frameClass = pixelArt ? ' is-pixel-art' : ''
  const perspectiveToggle = (
    <div className="canvas-sequence-meta-group" role="group" aria-label="视角">
      {(['side', 'topdown'] as const).map(value => (
        <button
          key={value}
          type="button"
          aria-pressed={perspective === value}
          className={perspective === value ? 'active' : ''}
          disabled={!canEdit || Boolean(busyAction)}
          onClick={() => onChangePerspective(value)}
        >
          {SEQUENCE_PERSPECTIVE_LABELS[value]}
        </button>
      ))}
    </div>
  )
  const currentFrameIds = sequenceFrames?.actions?.[`${shownDirection}:${activeAction}`]?.frameIds ?? sequenceFrames?.actions?.[activeAction]?.frameIds ?? []
  const sheetLayout = useMemo(
    () => (sequenceFrames ? computeSpriteSheetLayout(sequenceFrames, ACTIONS_ORDER) : null),
    [sequenceFrames]
  )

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
  }, [activeAction, shownDirection])

  // Stitch live sprite sheet onto offscreen canvas whenever frames or urls update
  useEffect(() => {
    if (!open || viewTab !== 'spritesheet' || !sheetLayout) return
    let cancelled = false
    const canvas = sheetCanvasRef.current ?? document.createElement('canvas')
    canvas.width = sheetLayout.sheetWidth
    canvas.height = sheetLayout.sheetHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = !pixelArt

    const loadImg = (src: string) =>
      new Promise<HTMLImageElement | null>(resolve => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => resolve(img)
        img.onerror = () => resolve(null)
        img.src = src
      })

    void (async () => {
      for (const entry of sheetLayout.entries) {
        for (const cell of entry.frames) {
          const url = frameUrls[cell.assetRef]
          if (!url) continue
          const img = await loadImg(url)
          if (cancelled || !img) continue
          const scale = Math.min(sheetLayout.frameWidth / img.naturalWidth, sheetLayout.frameHeight / img.naturalHeight)
          const drawW = Math.round(img.naturalWidth * scale)
          const drawH = Math.round(img.naturalHeight * scale)
          const dx = cell.x + Math.round((sheetLayout.frameWidth - drawW) / 2)
          const dy = cell.y + (sheetLayout.frameHeight - drawH)
          ctx.drawImage(img, dx, dy, drawW, drawH)
        }
      }
      if (!cancelled) {
        try {
          setSheetDataUrl(canvas.toDataURL('image/png'))
        } catch {
          setSheetDataUrl('')
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [open, viewTab, sheetLayout, frameUrls, pixelArt])

  const handleDownloadSpriteSheetPng = () => {
    if (!sheetDataUrl) return
    const link = document.createElement('a')
    link.href = sheetDataUrl
    link.download = `${objectName.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'character'}-spritesheet.png`
    link.click()
  }

  const request = async (label: string, run: (() => Promise<unknown>) | undefined) => {
    if (!run || busyAction || !canEdit) return
    setRequesting(label)
    setError('')
    try {
      await run()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '序列帧任务创建失败，请重试')
    } finally {
      setRequesting(null)
    }
  }
  const runGeneration = (only?: { direction: SequenceDirection; action: SequenceSheetAction }) => {
    if (sequenceFrames && (!only || currentFrameIds.length)) {
      setDanger({title: only ? '重新生成该动作序列帧？' : '重新生成全部序列帧？',
        description: `当前「${SEQUENCE_PERSPECTIVE_LABELS[perspective]}」已生成的${only ? ACTION_LABELS[only.action] : '全部'}序列帧会被新结果覆盖，${planText}。其他视角和原图保留。`,
        confirmLabel: '重新生成', opener: document.activeElement as HTMLElement,
        run: async () => { if (onGenerate) await onGenerate(only) }})
      return
    }
    return request(only ? `rerun:${only.action}` : 'all', onGenerate && (() => onGenerate(only)))
  }

  const handleSaveFormalAsset = async () => {
    if (!sequenceFrames || !sheetLayout || savingAsset || !adapter.exportAsset) return
    setSavingAsset(true)
    setError('')
    try {
      const result = await adapter.exportAsset({
        projectId,
        assetId: objectId,
        name: `${objectName} · 序列帧精灵图`,
        perspective,
        facing,
        // Full-resolution 2.5D sets are shrunk to the cell size that fits the sprite sheet limits.
        frameWidth: sheetLayout.frameWidth,
        frameHeight: sheetLayout.frameHeight,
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
      ...(sequenceFrames.directionActions ? { directionActions: sequenceFrames.directionActions } : {}),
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
      onOpenChange={value => { if (!value && jobActive) onNotify?.('正在后台生成序列帧，可继续操作画布'); onOpenChange(value) }}
      opener={opener}
      size="lg"
      busy={Boolean(requesting) || savingAsset}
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
        <div className="canvas-sequence-view-tabs" role="tablist" aria-label="视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'sequence'}
            className={viewTab === 'sequence' ? 'active' : ''}
            onClick={() => setViewTab('sequence')}
          >
            <Film size={14} aria-hidden="true" />
            序列帧
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'spritesheet'}
            className={viewTab === 'spritesheet' ? 'active' : ''}
            onClick={() => setViewTab('spritesheet')}
          >
            <Grid size={14} aria-hidden="true" />
            精灵图
          </button>
        </div>

        <div className="canvas-sequence-meta-bar">
          {perspectiveToggle}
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
        {jobStatus && (
          <div className="canvas-sequence-progress" role="status" aria-live="polite">
            <div className="canvas-sequence-progress-line">
              {jobActive && <GenerationSpinner size={12} />}
              <span>{jobStopped ? `已停止，还剩 ${jobStatus.progress.total - jobStatus.progress.completed} 组未画 · 已完成的会保留` : jobStatus.text}</span>
              {jobActive && onStop && <Button variant="outline" className="danger-trigger" size="sm" disabled={Boolean(requesting)} onClick={async () => { setRequesting('stop'); try { await onStop(); onNotify?.('已停止生成，已画好的帧会保留') } catch (reason) { setError(reason instanceof Error ? reason.message : '停止失败，请重试') } finally { setRequesting(null) } }}>停止生成</Button>}
              {jobStopped && onResume && (
                <Button type="button" size="sm" variant="outline" disabled={!canEdit || Boolean(busyAction)} onClick={() => void request('resume', onResume)}>
                  <RefreshCw size={13} aria-hidden="true" />
                  继续补画
                </Button>
              )}
            </div>
            <progress value={jobStatus.progress.percent} max={100} aria-label="序列帧生成进度" />
          </div>
        )}

        {!sequenceFrames ? (
          <div className="canvas-sequence-empty">
            <p>该角色尚未生成{SEQUENCE_PERSPECTIVE_LABELS[perspective]}序列帧。</p>
            <div className="canvas-sequence-plan">
              <span>{planText}</span><p>提交后可在后台运行，期间可随时关闭此窗口。</p>
            </div>
            <Button
              type="button"
              className="ui-button primary"
              disabled={!canEdit || !onGenerate || Boolean(busyAction)}
              onClick={() => void runGeneration()}
            >
              <RefreshCw size={14} className={busyAction ? 'animate-spin' : ''} aria-hidden="true" />
              {busyAction ? '序列帧生成中…' : '生成全套序列帧'}
            </Button>
          </div>
        ) : viewTab === 'spritesheet' && sheetLayout ? (
          <div className="canvas-spritesheet-workspace">
            <div className="canvas-spritesheet-preview-wrap">
              <div
                className="canvas-spritesheet-stage"
                style={{
                  aspectRatio: `${sheetLayout.sheetWidth} / ${sheetLayout.sheetHeight}`,
                }}
              >
                <canvas ref={sheetCanvasRef} className="canvas-spritesheet-canvas" aria-label="精灵图合图预览" />
                {showSheetGrid && (
                  <div
                    className="canvas-spritesheet-grid-overlay"
                    style={{
                      gridTemplateColumns: `repeat(${sheetLayout.columns}, 1fr)`,
                      gridTemplateRows: `repeat(${sheetLayout.rows}, 1fr)`,
                    }}
                    aria-hidden="true"
                  >
                    {sheetLayout.entries.flatMap(entry =>
                      Array.from({ length: sheetLayout.columns }, (_, colIndex) => (
                        <div key={`${entry.action}-${colIndex}`} className="canvas-spritesheet-grid-cell">
                          {colIndex === 0 && <span className="canvas-spritesheet-row-tag">{entry.action}</span>}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="canvas-spritesheet-sidebar">
              <h4>精灵图规格</h4>
              <dl className="canvas-spritesheet-specs">
                <div>
                  <dt>行列布局</dt>
                  <dd>{sheetLayout.rows} 行 × {sheetLayout.columns} 列（共 {sheetLayout.totalFrames} 帧）</dd>
                </div>
                <div>
                  <dt>单帧尺寸</dt>
                  <dd>{sheetLayout.frameWidth} × {sheetLayout.frameHeight} px</dd>
                </div>
                <div>
                  <dt>合图尺寸</dt>
                  <dd>{sheetLayout.sheetWidth} × {sheetLayout.sheetHeight} px</dd>
                </div>
                <div>
                  <dt>脚底锚点</dt>
                  <dd>({sequenceFrames.pivot.x}, {sequenceFrames.pivot.y})</dd>
                </div>
                <div>
                  <dt>建议帧率</dt>
                  <dd>{fps} FPS</dd>
                </div>
              </dl>
              <label className="canvas-sequence-pivot-toggle">
                <input
                  type="checkbox"
                  checked={showSheetGrid}
                  onChange={e => setShowSheetGrid(e.target.checked)}
                />
                <span>显示虚线网格与动作行标签</span>
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!sheetDataUrl}
                onClick={handleDownloadSpriteSheetPng}
              >
                <Download size={14} aria-hidden="true" />
                下载精灵图 PNG
              </Button>
            </div>
          </div>
        ) : (
          <div className="canvas-sequence-workspace">
            <div className="canvas-sequence-preview-pane">
              <div className="canvas-sequence-stage">
                {activeUrl ? (
                  <img
                    src={activeUrl}
                    alt={`${objectName} ${activeAction} 第 ${frameCursor + 1} 帧`}
                    className={`canvas-sequence-stage-img${frameClass}`}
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
                    title="脚底中心锚点"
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
              {directionList.length > 1 ? <div className="canvas-sequence-tabs" role="tablist" aria-label="方向"><span>方向</span>{directionList.map(direction => <button key={direction} type="button" role="tab" aria-selected={shownDirection === direction} className={shownDirection === direction ? 'active' : ''} onClick={() => setActiveDirection(direction)}>{SEQUENCE_DIRECTION_LABELS[direction] ?? direction}</button>)}</div> : null}
              <div className="canvas-sequence-tabs" role="tablist" aria-label="动作序列">
                {ACTIONS_ORDER.map(action => {
                  const count = sequenceFrames.actions?.[`${shownDirection}:${action}`]?.frameIds?.length ?? sequenceFrames.actions?.[action]?.frameIds?.length ?? 0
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
                  disabled={!canEdit || !onGenerate || Boolean(busyAction)}
                  onClick={() => void runGeneration({ direction: shownDirection, action: activeAction })}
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
                        {thumb ? <img src={thumb} alt="" className={frameClass.trim() || undefined} /> : <span>#{index + 1}</span>}
                      </button>
                      <div className="canvas-sequence-frame-footer">
                        <span>F{index + 1}</span>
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
              disabled={!canEdit || !onGenerate || Boolean(busyAction)}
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
        <Button type="button" variant="ghost" onClick={() => { if(jobActive)onNotify?.('正在后台生成序列帧，可继续操作画布'); onOpenChange(false) }}>
          关闭
        </Button>
      </ModalFooter>
    {danger && <DangerConfirmation action={danger} onClose={() => setDanger(null)}/>}
    </ModalDialog>
  )
}
