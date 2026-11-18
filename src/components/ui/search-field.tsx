import type {ComponentProps} from 'react'
import {Search} from 'lucide-react'
import {cn} from '@/lib/utils'
import './workspace-controls.css'

type SearchFieldProps=Omit<ComponentProps<'input'>,'type'|'aria-label'> & {label:string}

export function SearchField({label,className,disabled,...props}:SearchFieldProps){
  return <label data-slot="search-field" className={cn('workspace-search-field',className)} data-disabled={disabled||undefined}>
    <Search size={16} aria-hidden="true"/>
    <input {...props} className="workspace-search-input" type="search" aria-label={label} disabled={disabled}/>
  </label>
}
