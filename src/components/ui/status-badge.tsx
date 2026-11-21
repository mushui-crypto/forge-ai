import { GenerationSpinner } from './generation-spinner'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { getStatusPresentation, type StatusTone } from './status'

export function StatusBadge({ status, label, tone, className }: { status?: string; label?: ReactNode; tone?: StatusTone; className?: string }) {
  const mapped = status ? getStatusPresentation(status) : undefined
  const text = label ?? mapped?.label ?? status ?? '状态未知'
  const resolvedTone = tone ?? mapped?.tone ?? 'neutral'
  return <span className={cn('forge-status-badge', `forge-status-badge--${resolvedTone}`, className)} data-status={status}>
    {status==='generating'?<GenerationSpinner size={12}/>:<span className="forge-status-badge__mark" aria-hidden="true" />}{text}
  </span>
}
