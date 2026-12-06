import {DangerConfirmation,type DangerAction} from '@/components/ui/danger-confirmation'
import { Dialog, Popover } from 'radix-ui'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Image as ImageIcon, Palette, Trash2, UserRound, X } from 'lucide-react'
import {
  apiClient,
  type CreateCharacterAnchorBody,
  type UpsertStyleAnchorBody,
  type VisualAnchor,
} from '@/api/client'
import { Button } from '../ui/button'
import { ModalBody, ModalDialog, ModalFooter, ModalHeader } from '../ui/modal'
import './visual-anchors.css'

export type VisualAnchorTarget = {
  name: string
  imageUrl?: string | null
  assetId?: string
  versionId?: string
  materialId?: string
}

export type ProjectVisualAnchorsController = {
  styleAnchor: VisualAnchor | null
  characterAnchors: VisualAnchor[]
  loading: boolean
  busy: boolean
  error: string
  canEdit: boolean
  reload: () => Promise<void>
  requestSetStyleAnchor: (target: VisualAnchorTarget) => Promise<VisualAnchor | null>
  requestCreateCharacterAnchor: (target: VisualAnchorTarget) => void
  deleteAnchor: (anchorId: string) => Promise<boolean>
  styleConfirmTarget: VisualAnchorTarget | null
  characterModalTarget: VisualAnchorTarget | null
  closeStyleConfirm: () => void
  closeCharacterModal: () => void
  confirmSetStyleAnchor: (name: string, prompt: string) => Promise<void>
  submitCharacterAnchor: (name: string, prompt: string) => Promise<void>
  modalError: string
}

export function useProjectVisualAnchors(
  projectId: string | undefined,
  options: { enabled?: boolean; canEdit?: boolean } = {},
): ProjectVisualAnchorsController {
  const { enabled = true, canEdit = true } = options
  const [styleAnchor, setStyleAnchor] = useState<VisualAnchor | null>(null)
  const [characterAnchors, setCharacterAnchors] = useState<VisualAnchor[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [modalError, setModalError] = useState('')
  const [styleConfirmTarget, setStyleConfirmTarget] = useState<VisualAnchorTarget | null>(null)
  const [characterModalTarget, setCharacterModalTarget] = useState<VisualAnchorTarget | null>(null)

  const reload = useCallback(async () => {
    if (!projectId || !enabled) {
      setStyleAnchor(null)
      setCharacterAnchors([])
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await apiClient.getProjectVisualAnchors(projectId)
      setStyleAnchor(data.styleAnchor ?? null)
      setCharacterAnchors(data.characterAnchors ?? [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取视觉锚点失败。')
    } finally {
      setLoading(false)
    }
  }, [projectId, enabled])

  useEffect(() => {
    if (!projectId || !enabled) {
      setStyleAnchor(null)
      setCharacterAnchors([])
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void apiClient
      .getProjectVisualAnchors(projectId, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return
        setStyleAnchor(data.styleAnchor ?? null)
        setCharacterAnchors(data.characterAnchors ?? [])
      })
      .catch(cause => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : '读取视觉锚点失败。')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [projectId, enabled])

  const saveStyleAnchor = useCallback(
    async (target: VisualAnchorTarget, customName?: string, customPrompt?: string) => {
      if (!projectId || busy) return null
      setBusy(true)
      setError('')
      setModalError('')
      try {
        const body: UpsertStyleAnchorBody = {
          name: (customName ?? target.name).trim() || '项目主画风',
          ...(customPrompt?.trim() ? { promptHint: customPrompt.trim() } : {}),
          ...(target.assetId ? { assetId: target.assetId } : {}),
          ...(target.versionId ? { versionId: target.versionId } : {}),
          ...(target.materialId ? { materialId: target.materialId } : {}),
        }
        const { anchor } = await apiClient.setProjectStyleAnchor(projectId, body)
        setStyleAnchor(anchor)
        setStyleConfirmTarget(null)
        return anchor
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : '设置项目画风失败。'
        setError(message)
        setModalError(message)
        return null
      } finally {
        setBusy(false)
      }
    },
    [projectId, busy],
  )

  const requestSetStyleAnchor = useCallback(
    async (target: VisualAnchorTarget) => {
      if (!canEdit || !projectId) return null
      if (styleAnchor) {
        setModalError('')
        setStyleConfirmTarget(target)
        return null
      }
      return saveStyleAnchor(target)
    },
    [canEdit, projectId, styleAnchor, saveStyleAnchor],
  )

  const confirmSetStyleAnchor = useCallback(
    async (name: string, prompt: string) => {
      if (!styleConfirmTarget) return
      await saveStyleAnchor(styleConfirmTarget, name, prompt)
    },
    [styleConfirmTarget, saveStyleAnchor],
  )

  const requestCreateCharacterAnchor = useCallback(
    (target: VisualAnchorTarget) => {
      if (!canEdit || !projectId) return
      setModalError('')
      setCharacterModalTarget(target)
    },
    [canEdit, projectId],
  )

  const submitCharacterAnchor = useCallback(
    async (name: string, prompt: string) => {
      if (!projectId || !characterModalTarget || busy) return
      const trimmedName = name.trim()
      if (!trimmedName) {
        setModalError('请输入角色名称。')
        return
      }
      setBusy(true)
      setError('')
      setModalError('')
      try {
        const body: CreateCharacterAnchorBody = {
          name: trimmedName,
          ...(prompt.trim() ? { promptHint: prompt.trim() } : {}),
          ...(characterModalTarget.assetId ? { assetId: characterModalTarget.assetId } : {}),
          ...(characterModalTarget.versionId ? { versionId: characterModalTarget.versionId } : {}),
          ...(characterModalTarget.materialId ? { materialId: characterModalTarget.materialId } : {}),
        }
        const { anchor } = await apiClient.createProjectCharacterAnchor(projectId, body)
        setCharacterAnchors(current => [...current.filter(item => item.id !== anchor.id), anchor])
        setCharacterModalTarget(null)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : '保存角色锚点失败。'
        setError(message)
        setModalError(message)
      } finally {
        setBusy(false)
      }
    },
    [projectId, characterModalTarget, busy],
  )

  const deleteAnchor = useCallback(
    async (anchorId: string) => {
      if (!projectId || !canEdit || busy) return false
      setBusy(true)
      setError('')
      try {
        await apiClient.deleteProjectVisualAnchor(projectId, anchorId)
        setStyleAnchor(current => (current?.id === anchorId ? null : current))
        setCharacterAnchors(current => current.filter(item => item.id !== anchorId))
        return true
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '移除视觉锚点失败。')
        return false
      } finally {
        setBusy(false)
      }
    },
    [projectId, canEdit, busy],
  )

  return {
    styleAnchor,
    characterAnchors,
    loading,
    busy,
    error,
    canEdit,
    reload,
    requestSetStyleAnchor,
    requestCreateCharacterAnchor,
    deleteAnchor,
    styleConfirmTarget,
    characterModalTarget,
    closeStyleConfirm: () => {
      if (!busy) {
        setStyleConfirmTarget(null)
        setModalError('')
      }
    },
    closeCharacterModal: () => {
      if (!busy) {
        setCharacterModalTarget(null)
        setModalError('')
      }
    },
    confirmSetStyleAnchor,
    submitCharacterAnchor,
    modalError,
  }
}

export function VisualAnchorsPopover({
  controller,
  triggerClassName,
  align = 'end',
}: {
  controller: ProjectVisualAnchorsController
  triggerClassName?: string
  align?: 'start' | 'center' | 'end'
}) {
  const { styleAnchor, characterAnchors, loading, busy, error, canEdit, deleteAnchor } = controller
  const [confirmation,setConfirmation]=useState<DangerAction|null>(null)
  const totalCount = (styleAnchor ? 1 : 0) + characterAnchors.length

  return (
    <>
    {confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}/>}
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={triggerClassName ? `visual-anchor-trigger ${triggerClassName}` : 'visual-anchor-trigger'}
          aria-label="项目视觉锚点"
          title="查看与管理项目主画风和角色锚点"
        >
          <Palette size={15} aria-hidden="true" />
          <span>视觉锚点</span>
          {totalCount > 0 && (
            <span className="visual-anchor-badge" aria-label={`已设置 ${totalCount} 个锚点`}>
              {totalCount}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="visual-anchor-popover"
          align={align}
          sideOffset={8}
          collisionPadding={12}
          aria-label="项目视觉锚点管理"
        >
          <div className="visual-anchor-popover-head">
            <strong>项目视觉锚点</strong>
            <span>生成时自动带入主画风，角色锚点按需点选</span>
          </div>

          {error && (
            <p role="alert" className="visual-anchor-error">
              {error}
            </p>
          )}

          {loading ? (
            <p role="status" className="visual-anchor-empty">
              正在读取视觉锚点…
            </p>
          ) : (
            <>
              <section className="visual-anchor-section" aria-label="主画风">
                <h4 className="visual-anchor-section-title">
                  <span>主画风（限 1 个）</span>
                </h4>
                {styleAnchor ? (
                  <div className="visual-anchor-row is-style">
                    {styleAnchor.imageUrl ? (
                      <img src={styleAnchor.imageUrl} alt={styleAnchor.name} className="visual-anchor-thumb" />
                    ) : (
                      <span className="visual-anchor-thumb-fallback" aria-hidden="true">
                        <Palette size={16} />
                      </span>
                    )}
                    <div className="visual-anchor-info">
                      <strong title={styleAnchor.name}>{styleAnchor.name}</strong>
                      <small title={styleAnchor.promptHint || '生成时默认自动带入'}>
                        {styleAnchor.promptHint || '生成时默认自动带入'}
                      </small>
                    </div>
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="visual-anchor-remove danger-trigger"
                        aria-label={`移除主画风 ${styleAnchor.name}`}
                        title="移除主画风"
                        disabled={busy}
                        onClick={event => setConfirmation({title:`移除主画风「${styleAnchor.name}」？`,description:'当前项目的主画风绑定将被移除，无法撤销。原始图片、画布对象和已生成的资产会保留。',confirmLabel:'移除主画风',opener:event.currentTarget,run:async()=>{if(!await deleteAnchor(styleAnchor.id))throw new Error('移除失败，请重试。')}})}
                      >
                        <X size={14} aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="visual-anchor-empty">
                    尚未设置主画风。可在画布图片、Output 卡片或资产库中点击「设为项目画风」。
                  </p>
                )}
              </section>

              <section className="visual-anchor-section" aria-label="角色锚点列表">
                <h4 className="visual-anchor-section-title">
                  <span>角色锚点（{characterAnchors.length}）</span>
                </h4>
                {characterAnchors.length > 0 ? (
                  <ul className="visual-anchor-list">
                    {characterAnchors.map(char => (
                      <li key={char.id} className="visual-anchor-row">
                        {char.imageUrl ? (
                          <img src={char.imageUrl} alt={char.name} className="visual-anchor-thumb" />
                        ) : (
                          <span className="visual-anchor-thumb-fallback" aria-hidden="true">
                            <UserRound size={16} />
                          </span>
                        )}
                        <div className="visual-anchor-info">
                          <strong title={char.name}>{char.name}</strong>
                          <small title={char.promptHint || '套用 Workflow 时可按需点选'}>
                            {char.promptHint || '套用 Workflow 时可按需点选'}
                          </small>
                        </div>
                        {canEdit && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="visual-anchor-remove danger-trigger"
                            aria-label={`移除角色锚点 ${char.name}`}
                            title="移除角色锚点"
                            disabled={busy}
                            onClick={event => setConfirmation({title:`移除角色锚点「${char.name}」？`,description:'角色锚点及其引用关系将被移除，无法撤销。原始图片和画布对象会保留。',confirmLabel:'移除角色锚点',opener:event.currentTarget,run:async()=>{if(!await deleteAnchor(char.id))throw new Error('移除失败，请重试。')}})}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="visual-anchor-empty">
                    暂无角色锚点。可为常用角色立绘点击「设为角色锚点」并命名。
                  </p>
                )}
              </section>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    </>
  )
}

export function VisualAnchorActionModals({
  controller,
}: {
  controller: ProjectVisualAnchorsController
}) {
  const {
    styleAnchor,
    styleConfirmTarget,
    characterModalTarget,
    busy,
    modalError,
    closeStyleConfirm,
    closeCharacterModal,
    confirmSetStyleAnchor,
    submitCharacterAnchor,
  } = controller

  const [styleName, setStyleName] = useState('')
  const [stylePrompt, setStylePrompt] = useState('')
  const [charName, setCharName] = useState('')
  const [charPrompt, setCharPrompt] = useState('')

  useEffect(() => {
    if (styleConfirmTarget) {
      setStyleName(styleConfirmTarget.name || '项目主画风')
      setStylePrompt('')
    }
  }, [styleConfirmTarget])

  useEffect(() => {
    if (characterModalTarget) {
      setCharName(characterModalTarget.name || '')
      setCharPrompt('')
    }
  }, [characterModalTarget])

  function handleStyleSubmit(event: FormEvent) {
    event.preventDefault()
    void confirmSetStyleAnchor(styleName, stylePrompt)
  }

  function handleCharacterSubmit(event: FormEvent) {
    event.preventDefault()
    void submitCharacterAnchor(charName, charPrompt)
  }

  return (
    <>
      <ModalDialog
        open={Boolean(styleConfirmTarget)}
        onOpenChange={open => {
          if (!open) closeStyleConfirm()
        }}
        size="sm"
        busy={busy}
        contentClassName="modal canvas-radix-dialog"
      >
        <ModalHeader
          title="替换项目主画风"
          description={
            styleAnchor
              ? `当前已设置主画风「${styleAnchor.name}」，确认后将替换为新的主画风。`
              : '确认将此图片设为项目主画风。'
          }
          closeLabel="关闭替换主画风弹窗"
        />
        <form onSubmit={handleStyleSubmit}>
          <ModalBody className="visual-anchor-modal-form">
            {styleConfirmTarget && (
              <div className="visual-anchor-modal-preview">
                {styleConfirmTarget.imageUrl ? (
                  <img src={styleConfirmTarget.imageUrl} alt={styleConfirmTarget.name} />
                ) : (
                  <span className="visual-anchor-thumb-fallback" aria-hidden="true">
                    <ImageIcon size={18} />
                  </span>
                )}
                <span>{styleConfirmTarget.name}</span>
              </div>
            )}
            <label className="visual-anchor-modal-field">
              <span>主画风名称</span>
              <input
                type="text"
                maxLength={120}
                required
                disabled={busy}
                value={styleName}
                onChange={e => setStyleName(e.target.value)}
                placeholder="例如：暗黑奇幻厚涂"
              />
            </label>
            <label className="visual-anchor-modal-field">
              <span>画风特征补充（可选）</span>
              <input
                type="text"
                maxLength={300}
                disabled={busy}
                value={stylePrompt}
                onChange={e => setStylePrompt(e.target.value)}
                placeholder="例如：冷色调低饱和光影、厚涂笔触"
              />
            </label>
            {modalError && (
              <p role="alert" className="visual-anchor-error">
                {modalError}
              </p>
            )}
          </ModalBody>
          <ModalFooter>
            <Dialog.Close asChild>
              <Button type="button" variant="outline" disabled={busy}>
                取消
              </Button>
            </Dialog.Close>
            <Button type="submit" variant="brand" disabled={busy || !styleName.trim()}>
              {busy ? '正在替换…' : '确认替换'}
            </Button>
          </ModalFooter>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(characterModalTarget)}
        onOpenChange={open => {
          if (!open) closeCharacterModal()
        }}
        size="sm"
        busy={busy}
        contentClassName="modal canvas-radix-dialog"
      >
        <ModalHeader
          title="设为角色锚点"
          description="为该角色参考图命名，生成角色内容时可按需点选带入。"
          closeLabel="关闭设为角色锚点弹窗"
        />
        <form onSubmit={handleCharacterSubmit}>
          <ModalBody className="visual-anchor-modal-form">
            {characterModalTarget && (
              <div className="visual-anchor-modal-preview">
                {characterModalTarget.imageUrl ? (
                  <img src={characterModalTarget.imageUrl} alt={characterModalTarget.name} />
                ) : (
                  <span className="visual-anchor-thumb-fallback" aria-hidden="true">
                    <ImageIcon size={18} />
                  </span>
                )}
                <span>{characterModalTarget.name}</span>
              </div>
            )}
            <label className="visual-anchor-modal-field">
              <span>角色名称</span>
              <input
                type="text"
                autoFocus
                maxLength={120}
                required
                disabled={busy}
                value={charName}
                onChange={e => setCharName(e.target.value)}
                placeholder="例如：主角·林"
              />
            </label>
            <label className="visual-anchor-modal-field">
              <span>造型特征描述（可选）</span>
              <input
                type="text"
                maxLength={300}
                disabled={busy}
                value={charPrompt}
                onChange={e => setCharPrompt(e.target.value)}
                placeholder="例如：银发高马尾、黑金披风"
              />
            </label>
            {modalError && (
              <p role="alert" className="visual-anchor-error">
                {modalError}
              </p>
            )}
          </ModalBody>
          <ModalFooter>
            <Dialog.Close asChild>
              <Button type="button" variant="outline" disabled={busy}>
                取消
              </Button>
            </Dialog.Close>
            <Button type="submit" variant="brand" disabled={busy || !charName.trim()}>
              {busy ? '正在保存…' : '设为角色锚点'}
            </Button>
          </ModalFooter>
        </form>
      </ModalDialog>
    </>
  )
}
