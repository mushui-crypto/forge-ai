import './workspace-controls.css'
import {useRef, useState, type ReactNode} from 'react'
import {useModalDepth, modalMenuStyle} from './modal'
import { Check, ChevronDown } from 'lucide-react'
import { Select as SelectPrimitive } from 'radix-ui'

type SelectOption = { value: string; label: string; disabled?: boolean; icon?: ReactNode }

type SelectProps = {
  label: string
  appearance?: 'default' | 'workspace'
  options: SelectOption[]
  value?: string
  defaultValue?: string
  placeholder?: string
  onValueChange?: (value: string) => void
  className?: string
  disabled?: boolean
}

/** Shared shadcn-style select. Its portal keeps menus above clipped panels and dialogs. */
export function Select({ label, appearance = 'default', options, value, defaultValue, placeholder, onValueChange, className = '', disabled }: SelectProps) {
  const depth = useModalDepth()
  const trigger = useRef<HTMLButtonElement>(null)
  const [floating,setFloating] = useState(false)
  return (
    <SelectPrimitive.Root value={value} defaultValue={defaultValue} onValueChange={onValueChange} disabled={disabled}
      onOpenChange={open=>{if(open && !depth)setFloating(Boolean(trigger.current?.closest('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]')))}}>
      <SelectPrimitive.Trigger ref={trigger} className={`select-trigger ${appearance==='workspace'?'workspace-control ':''}${className}`} aria-label={label}>
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon className="select-chevron"><ChevronDown size={15} /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content style={modalMenuStyle(depth)} className={`select-content${depth || floating ? ' select-content-modal' : ''}`} position="popper" sideOffset={5} collisionPadding={12}
          onEscapeKeyDown={event => event.stopPropagation()}
          onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
          <SelectPrimitive.Viewport className="select-viewport">
            {options.map(option => (
              <SelectPrimitive.Item className="select-item" key={option.value} value={option.value} disabled={option.disabled}>
                <SelectPrimitive.ItemText>{option.icon?<span className="select-option-label">{option.icon}{option.label}</span>:option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="select-indicator"><Check size={15} /></SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
