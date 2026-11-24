import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/ui/button'

const previewLines = 3

export function ProjectTextPreview({ text, label, scrollExpanded = false }: { text: string; label: string; scrollExpanded?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const [scrollable, setScrollable] = useState(false)
  const paragraph = useRef<HTMLParagraphElement>(null)
  const id = useId()

  useEffect(() => {
    const element = paragraph.current
    if (!element) return
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      setOverflows(element.scrollHeight > lineHeight * previewLines + 1)
      setScrollable(scrollExpanded && expanded && element.scrollHeight > element.clientHeight + 1)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [text, expanded, scrollExpanded])

  const Icon = expanded ? ChevronUp : ChevronDown
  return <div className="project-text-preview">
    <p id={id} ref={paragraph} data-expanded={expanded} data-scroll-expanded={scrollExpanded}
      role={scrollable ? 'region' : undefined} aria-label={scrollable ? label : undefined} tabIndex={scrollable ? 0 : undefined}>{text || '—'}</p>
    {(overflows || expanded) && <Button type="button" variant="ghost" size="sm" className="project-text-toggle"
      aria-expanded={expanded} aria-controls={id} aria-label={`${expanded ? '收起' : '展开'}${label}`}
      onClick={() => {
        if (expanded && scrollExpanded) paragraph.current?.scrollTo(0, 0)
        setExpanded(!expanded)
      }}>
      {expanded ? '收起' : '展开'}<Icon size={14} aria-hidden="true" />
    </Button>}
  </div>
}
