import { Dialog } from 'radix-ui'
import { useEffect, useState, type FormEvent } from 'react'
import { BookmarkPlus, Layers, LayoutTemplate, Sparkles, Trash2 } from 'lucide-react'
import { apiClient, type WorkflowTemplateSummary } from '@/api/client'
import { Button } from '@/components/ui/button'
import { DangerConfirmation, type DangerAction } from '@/components/ui/danger-confirmation'
import { ModalBody, ModalDialog, ModalFooter, ModalHeader } from '@/components/ui/modal'
import type { PersistedWorkflowDefinition } from '@/infrastructure/repository/domain'
import { workflowReadError } from './workflow-read'

const templateCategoryLabels: Record<string, string> = {
  ui: '游戏 UI',
  character: '角色立绘',
  scene: '场景原画',
  prop: '道具图标',
  effect: '特效表现',
}

function formatTemplateCategory(category: string): string {
  return templateCategoryLabels[category] ?? category
}

type TemplatePickerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  onCreated: (definition: PersistedWorkflowDefinition) => void
  onCreateBlank: () => void
}

export function WorkflowTemplatePickerModal({
  open,
  onOpenChange,
  projectId,
  onCreated,
  onCreateBlank,
}: TemplatePickerProps) {
  const [templates, setTemplates] = useState<WorkflowTemplateSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'ui' | 'general'>('all')
  const [selectedId, setSelectedId] = useState('')
  const [presetId, setPresetId] = useState('')
  const [customName, setCustomName] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [deleteAction, setDeleteAction] = useState<DangerAction | null>(null)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    setSubmitError('')
    setCategoryFilter('all')
    void apiClient
      .listWorkflowTemplates(controller.signal)
      .then(({ items }) => {
        if (controller.signal.aborted) return
        setTemplates(items)
        setSelectedId(current =>
          items.some(item => item.id === current) ? current : (items[0]?.id ?? ''),
        )
      })
      .catch(cause => {
        if (!controller.signal.aborted) setLoadError(workflowReadError(cause))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [open, reloadTick])

  const builtinTemplates = templates.filter(item => item.scope === 'builtin')
  const generalBuiltinTemplates = builtinTemplates.filter(item => item.category !== 'ui')
  const uiBuiltinTemplates = builtinTemplates.filter(item => item.category === 'ui')
  const userTemplates = templates.filter(item => item.scope === 'user')
  const selectedTemplate = templates.find(item => item.id === selectedId) ?? null
  const activePreset = selectedTemplate?.genrePresets.find(item => item.id === presetId) ?? null

  function selectTemplate(tpl: WorkflowTemplateSummary) {
    setSelectedId(tpl.id)
    setPresetId(current => (tpl.genrePresets.some(item => item.id === current) ? current : ''))
    setSubmitError('')
  }

  function requestDeleteTemplate(tpl: WorkflowTemplateSummary, opener: HTMLElement) {
    setDeleteAction({
      title: `删除模板「${tpl.name}」？`,
      description: `删除「${tpl.name}」后，其他项目将无法再从该模板新建 Workflow。此操作不可撤销。不影响已创建的 Workflow。`,
      confirmLabel: '删除模板',
      opener,
      async run() {
        try {
          await apiClient.deleteWorkflowTemplate(tpl.id)
        } catch (cause) {
          throw new Error(workflowReadError(cause), { cause })
        }
        setTemplates(current => {
          const next = current.filter(item => item.id !== tpl.id)
          if (selectedId === tpl.id) {
            setSelectedId(next[0]?.id ?? '')
            setPresetId('')
          }
          return next
        })
      },
    })
  }

  async function handleCreate() {
    if (!selectedTemplate || busy) return
    setBusy(true)
    setSubmitError('')
    try {
      const trimmed = customName.trim()
      const { definition } = await apiClient.useWorkflowTemplate(projectId, selectedTemplate.id, {
        ...(trimmed ? { name: trimmed } : {}),
        ...(presetId ? { genrePresetId: presetId } : {}),
      })
      onOpenChange(false)
      onCreated(definition)
    } catch (cause) {
      setSubmitError(workflowReadError(cause))
    } finally {
      setBusy(false)
    }
  }

  function renderTemplateCard(tpl: WorkflowTemplateSummary, allowDelete: boolean) {
    const active = selectedId === tpl.id
    return (
      <div key={tpl.id} className={`workflow-template-item${active ? ' is-selected' : ''}`}>
        <button
          type="button"
          className="workflow-template-card"
          aria-pressed={active}
          disabled={busy}
          onClick={() => selectTemplate(tpl)}
        >
          <div className="workflow-template-card-head">
            <strong>{tpl.name}</strong>
            <span className="workflow-template-meta">
              {tpl.category && (
                <span className="workflow-template-tag" data-category={tpl.category}>
                  {formatTemplateCategory(tpl.category)}
                </span>
              )}
              <span>{tpl.nodeCount} 个步骤</span>
            </span>
          </div>
          {tpl.description && <p className="workflow-template-desc">{tpl.description}</p>}
        </button>
        {allowDelete && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="workflow-template-delete danger-trigger"
            title={`删除模板 ${tpl.name}`}
            aria-label={`删除模板 ${tpl.name}`}
            disabled={busy}
            onClick={event => requestDeleteTemplate(tpl, event.currentTarget)}
          >
            <Trash2 size={15} aria-hidden="true" />
          </Button>
        )}
      </div>
    )
  }

  return (
    <ModalDialog
      open={open}
      onOpenChange={next => {
        if (!busy) onOpenChange(next)
      }}
      size="lg"
      busy={busy}
      contentClassName="workflow-manager-dialog workflow-template-dialog"
    >
      <ModalHeader
        title="新建 Workflow"
        description="选择游戏创作模板快速起步，或从空白画布自由搭建。"
        closeLabel="关闭新建 Workflow"
      />
      <ModalBody className="workflow-manager-dialog-body workflow-template-body">
            <Button
          type="button"
          variant="outline"
          className="workflow-template-blank-btn"
          disabled={busy}
          onClick={() => {
            onOpenChange(false)
            onCreateBlank()
          }}
        >
          空白新建
        </Button>

        {deleteAction && (
          <DangerConfirmation action={deleteAction} onClose={() => setDeleteAction(null)} />
        )}
        {loading && (
          <p role="status" className="server-note">
            正在读取模板列表…
          </p>
        )}
        {loadError && (
          <div role="alert" className="server-error">
            {loadError}{' '}
            <Button size="sm" variant="outline" onClick={() => setReloadTick(t => t + 1)}>
              重试
            </Button>
          </div>
        )}
        {!loading && !loadError && (
          <>
            {uiBuiltinTemplates.length > 0 && (
              <div className="workflow-template-filters" role="group" aria-label="模板分类筛选">
                {(
                  [
                    { id: 'all', label: `全部模板 (${builtinTemplates.length})` },
                    { id: 'ui', label: `游戏 UI (${uiBuiltinTemplates.length})` },
                    { id: 'general', label: `通用创作 (${generalBuiltinTemplates.length})` },
                  ] as const
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className="workflow-genre-chip"
                    aria-pressed={categoryFilter === item.id}
                    disabled={busy}
                    onClick={() => setCategoryFilter(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {categoryFilter !== 'ui' && (
              <section className="workflow-template-section" aria-label="官方模板">
                <h4>
                  <LayoutTemplate size={14} aria-hidden="true" />
                  官方内置模板
                </h4>
                {generalBuiltinTemplates.length > 0 ? (
                  <div className="workflow-template-grid">
                    {generalBuiltinTemplates.map(tpl => renderTemplateCard(tpl, false))}
                  </div>
                ) : (
                  <p className="d02-meta">暂无通用内置模板</p>
                )}
              </section>
            )}

            {uiBuiltinTemplates.length > 0 && categoryFilter !== 'general' && (
              <section className="workflow-template-section" aria-label="游戏 UI 独立模板">
                <h4>
                  <Layers size={14} aria-hidden="true" />
                  游戏 UI 独立模板
                </h4>
                <div className="workflow-template-grid">
                  {uiBuiltinTemplates.map(tpl => renderTemplateCard(tpl, false))}
                </div>
              </section>
            )}


            <section className="workflow-template-section" aria-label="我的模板">
              <h4>
                <BookmarkPlus size={14} aria-hidden="true" />
                我的模板
              </h4>
              {userTemplates.length > 0 ? (
                <div className="workflow-template-grid">
                  {userTemplates.map(tpl => renderTemplateCard(tpl, true))}
                </div>
              ) : (
                <p className="d02-meta">暂无个人模板，可在任意 Workflow 详情中点击「存为模板」保存。</p>
              )}
            </section>

            {selectedTemplate && (
              <section className="workflow-template-config" aria-label="模板配置">
                {selectedTemplate.genrePresets.length > 0 && (
                  <div className="workflow-genre-presets">
                    <div className="workflow-genre-presets-head">
                      <span>
                        <Sparkles size={13} aria-hidden="true" /> 游戏风格 / 品类预设（可选）
                      </span>
                      {presetId && (
                        <button
                          type="button"
                          className="workflow-genre-clear"
                          onClick={() => setPresetId('')}
                        >
                          清除选择
                        </button>
                      )}
                    </div>
                    <div className="workflow-genre-chips" role="group" aria-label="游戏风格预设">
                      {selectedTemplate.genrePresets.map(preset => {
                        const isSelected = presetId === preset.id
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className="workflow-genre-chip"
                            aria-pressed={isSelected}
                            disabled={busy}
                            onClick={() => setPresetId(isSelected ? '' : preset.id)}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                    {activePreset && (
                      <p className="workflow-genre-hint">
                        {activePreset.description}
                        {activePreset.recommendedSize ? ` · 推荐尺寸 ${activePreset.recommendedSize}` : ''}
                      </p>
                    )}
                  </div>
                )}

                <label className="workflow-template-name-field">
                  <span>Workflow 名称（可选）</span>
                  <input
                    type="text"
                    maxLength={160}
                    disabled={busy}
                    value={customName}
                    onChange={event => setCustomName(event.target.value)}
                    placeholder={`默认使用「${selectedTemplate.name}」`}
                  />
                </label>
              </section>
            )}
          </>
        )}
        {submitError && (
          <p role="alert" className="server-error">
            {submitError}
          </p>
        )}
      </ModalBody>
      <ModalFooter className="workflow-template-footer">
        <div className="workflow-template-footer-actions">
          <Dialog.Close asChild>
            <Button type="button" variant="outline" disabled={busy}>
              取消
            </Button>
          </Dialog.Close>
          <Button
            type="button"
            variant="brand"
            disabled={busy || loading || !selectedTemplate}
            onClick={() => void handleCreate()}
          >
            {busy ? '正在创建…' : '使用模板创建'}
          </Button>
        </div>
      </ModalFooter>
    </ModalDialog>
  )
}

type SaveTemplateProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  definitionId: string
  defaultName: string
  onSaved: (template: WorkflowTemplateSummary) => void
}

export function SaveWorkflowTemplateModal({
  open,
  onOpenChange,
  projectId,
  definitionId,
  defaultName,
  onSaved,
}: SaveTemplateProps) {
  const [name, setName] = useState(defaultName)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setName(defaultName)
      setDescription('')
      setError('')
    }
  }, [open, defaultName])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName || busy) return
    setBusy(true)
    setError('')
    try {
      const trimmedDesc = description.trim()
      const { template } = await apiClient.saveWorkflowTemplate(projectId, {
        definitionId,
        name: trimmedName,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
      })
      onOpenChange(false)
      onSaved(template)
    } catch (cause) {
      setError(workflowReadError(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalDialog
      open={open}
      onOpenChange={next => {
        if (!busy) onOpenChange(next)
      }}
      size="sm"
      busy={busy}
      contentClassName="workflow-manager-dialog workflow-save-template-dialog"
    >
      <ModalHeader
        title="存为我的模板"
        description="保存后可在所有项目中复用此 Workflow 结构。"
        closeLabel="关闭存为模板"
      />
      <form onSubmit={event => void handleSubmit(event)}>
        <ModalBody className="workflow-manager-dialog-body workflow-save-template-body">
          <label className="workflow-template-name-field">
            <span>模板名称</span>
            <input
              type="text"
              required
              maxLength={120}
              disabled={busy}
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder="输入模板名称"
            />
          </label>
          <label className="workflow-template-name-field">
            <span>模板简介（可选）</span>
            <textarea
              rows={3}
              maxLength={400}
              disabled={busy}
              value={description}
              onChange={event => setDescription(event.target.value)}
              placeholder="简要说明适用场景，例如：角色立绘三视图生成"
            />
          </label>
          {error && (
            <p role="alert" className="server-error">
              {error}
            </p>
          )}
        </ModalBody>
        <ModalFooter>
          <Dialog.Close asChild>
            <Button type="button" variant="outline" disabled={busy}>
              取消
            </Button>
          </Dialog.Close>
          <Button type="submit" variant="brand" disabled={busy || !name.trim()}>
            {busy ? '正在保存…' : '保存模板'}
          </Button>
        </ModalFooter>
      </form>
    </ModalDialog>
  )
}
