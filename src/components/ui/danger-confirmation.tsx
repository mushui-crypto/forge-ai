import { useRef, useState } from 'react'
import { AlertDialog } from 'radix-ui'
import { Button } from './button'
import { restoreDialogFocus } from './dialog-focus'

export type DangerAction = {
  title: string
  description: string
  confirmLabel: string
  opener: HTMLElement | null
  run: () => Promise<void>
}

export function DangerConfirmation({ action, onClose, fallbackFocus }: {
  action: DangerAction
  onClose: () => void
  fallbackFocus?: () => HTMLElement | null
}) {
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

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

  return <AlertDialog.Root open onOpenChange={open => { if (!open && !submitting.current) onClose() }}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="modal-backdrop"/>
      <AlertDialog.Content className="modal danger-confirmation"
        aria-busy={busy}
        onCloseAutoFocus={event => restoreDialogFocus(event, action.opener, fallbackFocus?.())}>
        <AlertDialog.Title asChild><h2>{action.title}</h2></AlertDialog.Title>
        <AlertDialog.Description>{action.description}</AlertDialog.Description>
        {error && <p className="danger-confirmation-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <AlertDialog.Cancel asChild><Button type="button" disabled={busy}>取消</Button></AlertDialog.Cancel>
          <AlertDialog.Action asChild><Button type="button" variant="destructive" aria-disabled={busy}
            onClick={event => { event.preventDefault(); void confirm() }}>{busy ? '正在处理…' : action.confirmLabel}</Button></AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}
