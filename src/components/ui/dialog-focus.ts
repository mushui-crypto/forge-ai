export function restoreDialogFocus(event: Event, opener: HTMLElement | null, fallback?: HTMLElement | null) {
  event.preventDefault()
  if (opener?.isConnected && !opener.matches(':disabled')) {
    opener.focus({ preventScroll: true })
    if (opener.ownerDocument.activeElement === opener) return
  }
  if (fallback?.isConnected) fallback.focus({ preventScroll: true })
}
