import { useEffect, useId, useRef, useState } from 'react'

export function ProjectTextPreview({ text, label }: { text: string; label: string }) {
  const labelId = useId()
  const area = useRef<HTMLDivElement>(null)
  const [scrollable, setScrollable] = useState(false)

  useEffect(() => {
    const element = area.current
    if (!element) return
    const measure = () => setScrollable(element.scrollHeight > element.clientHeight + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [text])

  return <div>
    <dt id={labelId}>{label}</dt>
    <dd>
      <div ref={area} className="project-text-preview" role={scrollable ? 'region' : undefined}
        aria-labelledby={scrollable ? labelId : undefined} tabIndex={scrollable ? 0 : undefined}>
        {text || '—'}
      </div>
    </dd>
  </div>
}
