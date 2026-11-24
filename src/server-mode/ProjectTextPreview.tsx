import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/ui/button'

const previewLines = 3

export function ProjectTextPreview({ text, label }: { text: string; label: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const paragraph = useRef<HTMLParagraphElement>(null)
  const id = useId()

  useEffect(() => {
    const element = paragraph.current
    if (!element) return
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      setOverflows(element.scrollHeight > lineHeight * previewLines + 1)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [text, expanded])

  const Icon = expanded ? ChevronUp : ChevronDown
  return <div className="project-text-preview">
    <p id={id} ref={paragraph} data-expanded={expanded}>{text || '—'}</p>
    {(overflows || expanded) && <Button type="button" variant="ghost" size="sm" className="project-text-toggle"
      aria-expanded={expanded} aria-controls={id} aria-label={`${expanded ? '收起' : '展开'}${label}`}
      onClick={() => setExpanded(value => !value)}>
      {expanded ? '收起' : '展开'}<Icon size={14} aria-hidden="true" />
    </Button>}
  </div>
}
