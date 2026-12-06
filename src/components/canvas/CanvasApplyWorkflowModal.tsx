import { Dialog } from 'radix-ui'
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Image as ImageIcon, Palette, Play, Type, UserRound, Workflow, X } from 'lucide-react'
import type { VisualAnchor } from '@/api/client'
import type { PersistedWorkflowDefinition } from '@/infrastructure/repository/domain'
import type { CanvasObjectView } from '@/presentation/canvas-mapper'
import { Button } from '../ui/button'
import { EmptyState } from '../ui/empty-state'
import { ModalBody, ModalDialog, ModalFooter, ModalHeader } from '../ui/modal'
import {
  analyzeWorkflowForObject,
  isCanvasImageApplyTarget,
  type WorkflowApplyAnalysis,
  type WorkflowVisualAnchorSelection,
} from './canvas-workflow-apply'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedObject: CanvasObjectView | null
  definitions: readonly PersistedWorkflowDefinition[]
  styleAnchor?: VisualAnchor | null
  characterAnchors?: readonly VisualAnchor[]
  busy?: boolean
  error?: string
  onGoToTemplates: () => void
  onApply: (analysis: WorkflowApplyAnalysis, anchors: WorkflowVisualAnchorSelection) => Promise<void>
  onCloseAutoFocus?: (event: Event) => void
}

export function CanvasApplyWorkflowModal({
  open,
  onOpenChange,
  selectedObject,
  definitions,
  styleAnchor = null,
  characterAnchors = [],
  busy = false,
  error = '',
  onGoToTemplates,
  onApply,
  onCloseAutoFocus,
}: Props) {
  const analyses = useMemo(() => {
    if (!selectedObject) return []
    const mapped = definitions.map(def => analyzeWorkflowForObject(def, selectedObject))
    // Show workflows with a matching input port first, then v2 workflows.
    return mapped.sort((a, b) => {
      const matchDiff = Number(Boolean(b.matchedInputNodeId)) - Number(Boolean(a.matchedInputNodeId))
      if (matchDiff !== 0) return matchDiff
      return Number(b.isV2) - Number(a.isV2)
    })
  }, [definitions, selectedObject])

  const [selectedId, setSelectedId] = useState('')
  const [useStyleAnchor, setUseStyleAnchor] = useState(true)
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([])

  useEffect(() => {
    if (!open) return
    setSelectedId(current =>
      analyses.some(item => item.definition.id === current)
        ? current
        : (analyses[0]?.definition.id ?? ''),
    )
    setUseStyleAnchor(Boolean(styleAnchor))
    setSelectedCharacterIds([])
  }, [open, analyses, styleAnchor])

  if (!selectedObject) return null

  const isImage = isCanvasImageApplyTarget(selectedObject)
  const selectedAnalysis =
    analyses.find(item => item.definition.id === selectedId) ?? analyses[0] ?? null
  const textPreview = selectedObject.text?.trim() ?? ''
  const activeAnchors: WorkflowVisualAnchorSelection = {
    styleAnchor: useStyleAnchor && styleAnchor ? styleAnchor : null,
    characterAnchors: characterAnchors.filter(item => selectedCharacterIds.includes(item.id)),
  }

  function toggleCharacterAnchor(id: string) {
    setSelectedCharacterIds(current =>
      current.includes(id) ? current.filter(item => item !== id) : [...current, id],
    )
  }

  return (
    <ModalDialog
      open={open}
      onOpenChange={next => {
        if (!busy) onOpenChange(next)
      }}
      size="md"
      busy={busy}
      contentClassName="modal canvas-radix-dialog canvas-apply-workflow-dialog"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <ModalHeader
        title="套用 Workflow"
        description={`将当前画布选中的${isImage ? '图片' : '文本'}自动填入输入口并就地运行。`}
        closeLabel="关闭套用 Workflow"
      />
      <ModalBody className="canvas-apply-workflow-body">
        {analyses.length === 0 ? (
          <EmptyState compact title="当前项目暂无可用 Workflow">
            <p className="canvas-apply-empty-hint">
              先去模板库选择预设模板或新建一个 Workflow，即可在画布中直接套用。
            </p>
            <Button
              type="button"
              variant="brand"
              size="sm"
              onClick={() => {
                onOpenChange(false)
                onGoToTemplates()
              }}
            >
              去模板库新建
            </Button>
          </EmptyState>
        ) : (
          <>
            <div className="canvas-apply-workflow-list" role="radiogroup" aria-label="选择 Workflow">
              {analyses.map(item => {
                const active = selectedAnalysis?.definition.id === item.definition.id
                return (
                  <button
                    key={item.definition.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`canvas-apply-workflow-option${active ? ' is-selected' : ''}`}
                    disabled={busy}
                    onClick={() => setSelectedId(item.definition.id)}
                  >
                    <div className="canvas-apply-workflow-option-head">
                      <span className="canvas-apply-workflow-option-title">
                        <Workflow size={14} aria-hidden="true" />
                        <strong>{item.definition.name}</strong>
                      </span>
                      <span className="canvas-apply-workflow-option-meta">
                        v{item.definition.revision} · {item.stepCount} 个步骤
                      </span>
                    </div>
                    <span className="canvas-apply-workflow-option-match">
                      {item.matchedInputLabel
                        ? `匹配输入：${item.matchedInputLabel}`
                        : `不包含${isImage ? '图片' : '文本'}输入口 · 点选后将按流程默认配置直接运行`}
                    </span>
                  </button>
                )
              })}
            </div>

            {selectedAnalysis && (
              <div className="canvas-apply-summary">
                <div className="canvas-apply-autofill">
                  <div className="canvas-apply-autofill-head">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>
                      {selectedAnalysis.matchedInputLabel
                        ? `已自动填入「${selectedAnalysis.matchedInputLabel}」`
                        : '当前选中画布内容'}
                    </span>
                  </div>
                  <div className="canvas-apply-autofill-preview">
                    {isImage ? (
                      <>
                        {selectedObject.image ? (
                          <img
                            src={selectedObject.image}
                            alt={selectedObject.name}
                            className="canvas-apply-autofill-thumb"
                          />
                        ) : (
                          <span className="canvas-apply-autofill-icon">
                            <ImageIcon size={16} aria-hidden="true" />
                          </span>
                        )}
                        <span className="canvas-apply-autofill-text">{selectedObject.name}</span>
                      </>
                    ) : (
                      <>
                        <span className="canvas-apply-autofill-icon">
                          <Type size={16} aria-hidden="true" />
                        </span>
                        <span className="canvas-apply-autofill-text">
                          {textPreview || selectedObject.name}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {(styleAnchor || characterAnchors.length > 0) && (
                  <div className="canvas-apply-anchors" aria-label="视觉锚点带入">
                    {styleAnchor && (
                      <div className="canvas-apply-anchors-group">
                        <span className="canvas-apply-anchors-label">项目主画风</span>
                        <div className="canvas-apply-anchor-chips">
                          <button
                            type="button"
                            className={`canvas-apply-anchor-chip${useStyleAnchor ? ' is-active' : ''}`}
                            aria-pressed={useStyleAnchor}
                            disabled={busy}
                            onClick={() => setUseStyleAnchor(value => !value)}
                          >
                            <Palette size={13} aria-hidden="true" />
                            <span>
                              {useStyleAnchor
                                ? `已套用项目画风：${styleAnchor.name} · 点击取消`
                                : `已取消项目画风：${styleAnchor.name} · 点击恢复`}
                            </span>
                            {useStyleAnchor && <X size={12} aria-hidden="true" />}
                          </button>
                        </div>
                      </div>
                    )}
                    {characterAnchors.length > 0 && (
                      <div className="canvas-apply-anchors-group">
                        <span className="canvas-apply-anchors-label">
                          角色锚点（按需点选，避免与道具/UI 打架）
                        </span>
                        <div className="canvas-apply-anchor-chips" role="group" aria-label="角色锚点选择">
                          {characterAnchors.map(char => {
                            const selected = selectedCharacterIds.includes(char.id)
                            return (
                              <button
                                key={char.id}
                                type="button"
                                className={`canvas-apply-anchor-chip is-character${selected ? ' is-active' : ''}`}
                                aria-pressed={selected}
                                disabled={busy}
                                onClick={() => toggleCharacterAnchor(char.id)}
                              >
                                <UserRound size={13} aria-hidden="true" />
                                <span>{char.name}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <dl className="canvas-apply-preflight" aria-label="运行前确认">
                  <div>
                    <dt>流程版本</dt>
                    <dd>v{selectedAnalysis.definition.revision}</dd>
                  </div>
                  <div>
                    <dt>步骤数</dt>
                    <dd>{selectedAnalysis.stepCount} 步</dd>
                  </div>
                  <div>
                    <dt>模型调用上限</dt>
                    <dd>最多 {selectedAnalysis.aiCallMax} 次</dd>
                  </div>
                </dl>
                <p className="canvas-apply-outcome-note">
                  运行期间可在画布查看进度，完成后结果将直接落回当前画布 Output 卡片（支持历史版本对比与存为资产）。
                </p>
              </div>
            )}
          </>
        )}

        {error && (
          <p role="alert" className="canvas-apply-error">
            {error}
          </p>
        )}
      </ModalBody>
      {analyses.length > 0 && (
        <ModalFooter>
          <Dialog.Close asChild>
            <Button type="button" variant="outline" disabled={busy}>
              取消
            </Button>
          </Dialog.Close>
          <Button
            type="button"
            variant="brand"
            disabled={busy || !selectedAnalysis}
            onClick={() => selectedAnalysis && void onApply(selectedAnalysis, activeAnchors)}
          >
            <Play size={14} aria-hidden="true" />
            {busy ? '正在启动运行…' : '立即运行'}
          </Button>
        </ModalFooter>
      )}
    </ModalDialog>
  )
}
