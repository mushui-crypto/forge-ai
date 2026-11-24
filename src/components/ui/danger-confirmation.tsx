import { useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { AlertDialog } from 'radix-ui'
import { Button } from './button'
import { restoreDialogFocus } from './dialog-focus'
import './danger-confirmation.css'

export type DangerAction = {
  title: string
  description: string
  confirmLabel: string
  busyLabel?: string
  retryLabel?: string
  confirmVariant?: 'default' | 'destructive'
  opener: HTMLElement | null
  run: () => Promise<void>
}

export function DangerConfirmation({ action, onClose, fallbackFocus, appearance }: {
  action: DangerAction
  onClose: () => void
  fallbackFocus?: () => HTMLElement | null
  appearance?: 'glass'
}) {
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const glass = appearance === 'glass'

  function dismiss() {
    if (!submitting.current) onClose()
  }

  async function confirm() {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      await action.run()
      onClose()
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : '操作失败，请重试。')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const copy = <>
    <AlertDialog.Title asChild><h2>{action.title}</h2></AlertDialog.Title>
    <AlertDialog.Description>{action.description}</AlertDialog.Description>
  </>

  return <AlertDialog.Root open onOpenChange={open => { if (!open) dismiss() }}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="modal-backdrop"/>
      <AlertDialog.Content className="modal danger-confirmation" data-appearance={appearance}
        aria-busy={busy}
        onKeyDown={event => {
          if (glass || event.key === 'Escape') event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            dismiss()
          }
        }}
        onCloseAutoFocus={event => restoreDialogFocus(event, action.opener, fallbackFocus?.())}>
        {glass ? <div className="danger-confirmation-heading">
          <span className="danger-confirmation-icon" aria-hidden="true"><Trash2 size={20}/></span>
          <div>{copy}</div>
          <Button type="button" variant="ghost" size="icon" className="danger-confirmation-close"
            aria-label="关闭确认弹窗" disabled={busy} onClick={dismiss}><X aria-hidden="true"/></Button>
        </div> : copy}
        {error && <p className="danger-confirmation-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <AlertDialog.Cancel asChild><Button type="button" variant="outline" disabled={busy}>取消</Button></AlertDialog.Cancel>
          <AlertDialog.Action asChild><Button type="button" variant={action.confirmVariant ?? 'destructive'} aria-disabled={busy}
            onClick={event => { event.preventDefault(); void confirm() }}>{busy ? action.busyLabel ?? '正在处理…' : error && action.retryLabel ? action.retryLabel : action.confirmLabel}</Button></AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}
