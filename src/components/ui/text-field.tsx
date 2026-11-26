import type {ComponentProps} from 'react'
import {cn} from '@/lib/utils'
import './workspace-controls.css'

export function Input({className,...props}:ComponentProps<'input'>){
  return <input data-slot="input" className={cn('workspace-text-control',className)} {...props}/>
}

export function Textarea({className,...props}:ComponentProps<'textarea'>){
  return <textarea data-slot="textarea" className={cn('workspace-text-control',className)} {...props}/>
}
