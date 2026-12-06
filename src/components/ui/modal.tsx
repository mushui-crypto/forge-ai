import {createContext, useCallback, useContext, useLayoutEffect, useState, useRef, type ComponentProps, type CSSProperties, type MouseEvent, type ReactNode} from 'react'
import {AlertDialog, Dialog} from 'radix-ui'
import {X} from 'lucide-react'
import {Button} from './button'
import {restoreDialogFocus} from './dialog-focus'
import './modal.css'

// The value counts enclosing panels. Portal children retain the React context.
export const ModalDepthContext = createContext(0)
export const useModalDepth = () => useContext(ModalDepthContext)
// Radix can still have the parent's capture listener installed during the child's first focusin.
const escapeOwners = new WeakMap<Element, {current: (event: KeyboardEvent) => void}>()
const PanelContext = createContext({alert: false, busy: false})

/** Portaled menus sit above their owning panel and below the next overlay. */
export function modalMenuStyle(enclosingPanels: number) {
  return enclosingPanels ? {'--modal-depth': enclosingPanels - 1} as CSSProperties : undefined
}

type PanelProps = ComponentProps<typeof Dialog.Content> & {
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'
  busy?: boolean
  opener?: HTMLElement | null
  contentClassName?: string
  overlayClassName?: string
}

type ModalProps = PanelProps & Pick<ComponentProps<typeof Dialog.Root>, 'open' | 'defaultOpen' | 'onOpenChange'> & {trigger?: ReactNode}

function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229
}

function ModalRoot({alert, open, defaultOpen, onOpenChange, trigger, busy = false, size = 'md', opener, children, contentClassName, className,
  overlayClassName, style, ref, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown, onInteractOutside, onKeyDown, ...content}: ModalProps & {alert: boolean}) {
  const activeBeforeOpen = useRef<HTMLElement|null>(null)
  const depth = useModalDepth()
  const [triggerOpen, setTriggerOpen] = useState(defaultOpen ?? false)
  const {Root, Trigger, Portal, Overlay, Content} = alert ? AlertDialog : Dialog
  const layer = {'--modal-depth': depth} as CSSProperties
  function changeOpen(next: boolean) {
    if (!next && busy) return
    // Capture the actual initiating control before Radix moves focus into the
    // portal.  onOpenAutoFocus can run after that move (especially for nested
    // portals), which otherwise makes dismissal restore focus to body.
    if (next && document.activeElement instanceof HTMLElement) {
      activeBeforeOpen.current = document.activeElement
    }
    if (open === undefined) setTriggerOpen(next)
    onOpenChange?.(next)
  }

  function guardEscape(event: KeyboardEvent) {
    if (busy || isComposing(event)) event.preventDefault()
    else onEscapeKeyDown?.(event)
  }

  function dismissFromKey(event: KeyboardEvent) {
    if (event.defaultPrevented) return
    guardEscape(event)
    if (!event.defaultPrevented) changeOpen(false)
  }

  const contentRef = useRef<HTMLDivElement>(null)
  const requestEscape = useRef(dismissFromKey)
  useLayoutEffect(() => { requestEscape.current = dismissFromKey })
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node
    if (!node) return
    escapeOwners.set(node, requestEscape)
    const cleanup = typeof ref === 'function' ? ref(node) : undefined
    if (ref && typeof ref !== 'function') ref.current = node
    return () => {
      escapeOwners.delete(node)
      contentRef.current = null
      if (typeof cleanup === 'function') cleanup()
      else if (typeof ref === 'function') ref(null)
      else if (ref) ref.current = null
    }
  }, [ref])

  function handleEscape(event: KeyboardEvent) {
    const target = event.target instanceof Element ? event.target : document.activeElement
    // Select menus are portaled outside the dialog DOM but still belong to it;
    // their Escape must only dismiss the menu.
    if (target?.closest('.select-content')) return
    const owner = target?.closest('.forge-modal')
    if (contentRef.current && owner && owner !== contentRef.current) {
      // Give the owner the original, still-vetoable key before cancelling Radix's stale dismiss.
      escapeOwners.get(owner)?.current(event)
      event.preventDefault()
      return
    }
    event.stopPropagation()
    if (!event.defaultPrevented) guardEscape(event)
  }

  return <Root open={open ?? triggerOpen} onOpenChange={changeOpen}>
    {trigger && <Trigger asChild>{trigger}</Trigger>}
    <Portal>
      <Overlay className={`forge-modal-overlay ${overlayClassName ?? ''}`} style={layer} data-modal-depth={depth}/>
      <Content {...content} ref={attachContent} className={`forge-modal ${contentClassName ?? className ?? ''}`} style={{...style, ...layer}}
        data-modal-depth={depth} data-size={size} aria-busy={busy} aria-describedby={content['aria-describedby']}
        onKeyDown={event => {
          onKeyDown?.(event)
          event.stopPropagation()
          // Focus can enter the new panel before Radix installs its document listener.
          if (event.key === 'Escape' && !isComposing(event.nativeEvent) && !event.defaultPrevented && event.target instanceof Element &&
              event.target.closest('.forge-modal') === event.currentTarget) {
            // An open Select owns Escape so its portaled menu closes before the modal.
            if (event.target.closest('.select-trigger[aria-expanded="true"]')) return
            dismissFromKey(event.nativeEvent)
          }
        }}
        onEscapeKeyDown={handleEscape}
        onInteractOutside={event => {
          if (busy) event.preventDefault()
          else onInteractOutside?.(event)
        }}
        onOpenAutoFocus={event => {
          if (!activeBeforeOpen.current) activeBeforeOpen.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          onOpenAutoFocus?.(event)
        }}
        onCloseAutoFocus={event => {
          onCloseAutoFocus?.(event)
          const target = opener ?? activeBeforeOpen.current
          if (!event.defaultPrevented && target?.isConnected && target !== document.body) restoreDialogFocus(event, target)
        }}>
        <ModalDepthContext.Provider value={depth + 1}>
          <PanelContext.Provider value={{alert, busy}}>{children}</PanelContext.Provider>
        </ModalDepthContext.Provider>
      </Content>
    </Portal>
  </Root>
}

/** Supply open/onOpenChange for controlled flows, or a single trigger element. */
export const ModalDialog = (props: ModalProps) => <ModalRoot {...props} alert={false}/>
export const AlertModalDialog = (props: ModalProps) => <ModalRoot {...props} alert/>

export function ModalHeader({title, description, icon, actions, className = '', closeLabel = '关闭弹窗', onClose, closeProps}: {
  title: ReactNode; description?: ReactNode; icon?: ReactNode; actions?: ReactNode; className?: string; closeLabel?: string; onClose?: (event: MouseEvent<HTMLButtonElement>) => void
  closeProps?: Omit<ComponentProps<typeof Button>, 'onClick' | 'aria-label'>
}) {
  const {alert, busy} = useContext(PanelContext)
  const {Title, Description} = alert ? AlertDialog : Dialog
  // AlertDialog.Cancel owns the initial focus target in the footer.
  const Close = alert ? AlertDialog.Action : Dialog.Close
  const close = <Button type="button" variant="ghost" size="icon" {...closeProps} className={`forge-modal-close ${closeProps?.className ?? ''}`} disabled={busy || closeProps?.disabled}
    aria-label={closeLabel} onClick={onClose}><X aria-hidden="true"/><span className="sr-only">关闭</span></Button>
  return <header className={`forge-modal-header ${className}`}>
    {icon && <span className="forge-modal-icon" aria-hidden="true">{icon}</span>}
    <div className="forge-modal-heading"><Title>{title}</Title>{description && <Description>{description}</Description>}</div>
    {actions && <div className="forge-modal-header-actions">{actions}</div>}
    {onClose ? close : <Close asChild>{close}</Close>}
  </header>
}

export function ModalBody({className = '', ...props}: ComponentProps<'div'>) {
  return <div className={`forge-modal-body ${className}`} {...props}/>
}

export function ModalFooter({className = '', children, error, status, ...props}: ComponentProps<'footer'> & {error?: ReactNode; status?: ReactNode}) {
  return <footer className={`forge-modal-footer ${className}`} {...props}>
    {error ? <p role="alert">{error}</p> : status && <p role="status">{status}</p>}{children}
  </footer>
}
