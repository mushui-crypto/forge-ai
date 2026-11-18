import type {ReactNode} from 'react'
import illustration from '@/assets/empty-state.webp'
import './empty-state.css'

export function EmptyState({title, children, compact = false}: {
  title: string
  children?: ReactNode
  compact?: boolean
}) {
  return <div className="workspace-empty-state" data-compact={compact || undefined}>
    <img src={illustration} alt="" width={640} height={427} loading="lazy" decoding="async"/>
    <strong>{title}</strong>
    {children}
  </div>
}
