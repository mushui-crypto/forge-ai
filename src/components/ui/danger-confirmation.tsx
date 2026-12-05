import { useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { AlertDialog } from 'radix-ui'
import { Button } from './button'
import { restoreDialogFocus } from './dialog-focus'
import {AlertModalDialog, ModalHeader, ModalBody, ModalFooter} from './modal'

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

export function DangerConfirmation({ action, onClose, fallbackFocus, appearance = 'glass' }: {
  action: DangerAction
  onClose: () => void
  fallbackFocus?: () => HTMLElement | null
  appearance?: 'glass'
}) {
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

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

  return <AlertModalDialog open size="sm" busy={busy} contentClassName="danger-confirmation" data-appearance={appearance}
    onOpenChange={open => { if (!open) dismiss() }}
    onCloseAutoFocus={event => restoreDialogFocus(event, action.opener, fallbackFocus?.())}>
    <ModalHeader title={action.title} icon={<TriangleAlert size={20}/>} closeLabel="关闭确认弹窗"/>
    <ModalBody><AlertDialog.Description>{action.description}</AlertDialog.Description></ModalBody>
    <ModalFooter error={error} className="modal-actions">
      <AlertDialog.Cancel asChild><Button type="button" variant="outline" disabled={busy}>取消</Button></AlertDialog.Cancel>
      <Button type="button" variant={action.confirmVariant ?? 'destructive'} aria-disabled={busy}
        onClick={() => void confirm()}>{busy ? action.busyLabel ?? '正在处理…' : error && action.retryLabel ? action.retryLabel : action.confirmLabel}</Button>
    </ModalFooter>
  </AlertModalDialog>
}
