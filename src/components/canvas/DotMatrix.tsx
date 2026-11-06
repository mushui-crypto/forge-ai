import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

export type DotMatrixHandle = {
  setCenter: (x: number, y: number) => void
  setView: (zoom: number, panX: number, panY: number) => void
  clear: () => void
}

type Point = { x: number; y: number }
type View = { zoom: number; panX: number; panY: number }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function gridSpacing(zoom: number) {
  let spacing = 20 * zoom
  if (!Number.isFinite(spacing) || spacing <= 0) return 0
  while (spacing > 40) spacing /= 2
  while (spacing < 10) spacing *= 2
  return spacing
}

export const DotMatrix = forwardRef<DotMatrixHandle>(function DotMatrix(_, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const centerRef = useRef<Point | null>(null)
  const viewRef = useRef<View>({ zoom: 1, panX: 0, panY: 0 })
  const invalidateRef = useRef<(rebuild?: boolean) => void>(() => {})

  useImperativeHandle(ref, () => ({
    setCenter(x, y) {
      centerRef.current = { x, y }
      invalidateRef.current()
    },
    setView(zoom, panX, panY) {
      const view = viewRef.current
      if (view.zoom === zoom && view.panX === panX && view.panY === panY) return
      viewRef.current = { zoom, panX, panY }
      invalidateRef.current(true)
    },
    clear() {
      if (centerRef.current) {
        centerRef.current = null
        invalidateRef.current()
      }
    },
  }), [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    const base = document.createElement('canvas')
    const baseContext = base.getContext('2d')
    if (!context || !baseContext) return

    const initialDpr = window.devicePixelRatio || 1
    let width = 0
    let height = 0
    let dpr = initialDpr
    let frame = 0
    let baseDirty = true
    let background = '#111519'
    let isDark = true
    let spacing = 20
    let offsetX = 0
    let offsetY = 0
    let minorWeight = 1
    let transitioning = false
    let backgroundRGB = [17, 21, 25]

    const smoothstep = (value: number) => {
      const t = clamp(value, 0, 1)
      return t * t * (3 - 2 * t)
    }
    const pointWeight = (col: number, row: number) =>
      !transitioning || (col % 2 === 0 && row % 2 === 0) ? 1 : minorWeight
    const blendWithBackground = (value: number, channel: number, weight: number) =>
      Math.round(backgroundRGB[channel] + (value - backgroundRGB[channel]) * weight)

    const rebuildBase = () => {
      const parent = canvas.parentElement
      if (parent) {
        const color = getComputedStyle(parent).backgroundColor
        const rgb = color.match(/[\d.]+/g)?.map(Number)
        if (rgb && rgb.length >= 3 && (rgb.length < 4 || rgb[3] > 0)) {
          background = color
          backgroundRGB = rgb.slice(0, 3)
          isDark = (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) < 128
        }
      }
      const view = viewRef.current
      const primarySpacing = gridSpacing(view.zoom)
      if (!primarySpacing) return
      // Crossfade only the added/removed points near each density boundary.
      // Shared points remain fully visible and both grids use the same origin.
      transitioning = primarySpacing > 38 || primarySpacing < 11
      const coarseSpacing = primarySpacing > 38 ? primarySpacing : primarySpacing * 2
      spacing = primarySpacing > 38 ? primarySpacing / 2 : primarySpacing
      minorWeight = primarySpacing > 38
        ? smoothstep((primarySpacing - 38) / 2)
        : primarySpacing < 11 ? smoothstep(primarySpacing - 10) : 1
      const originSpacing = transitioning ? coarseSpacing : spacing
      offsetX = ((view.panX % originSpacing) + originSpacing) % originSpacing
      offsetY = ((view.panY % originSpacing) + originSpacing) % originSpacing
      if (transitioning) { offsetX -= originSpacing; offsetY -= originSpacing }
      baseContext.fillStyle = background
      baseContext.fillRect(0, 0, width, height)
      const channel = Math.round((isDark ? 0.18 : 0.82) * 255)
      const baseRadius = 0.8 * initialDpr / dpr
      const drawPoints = (minor: boolean) => {
        const weight = minor ? minorWeight : 1
        if (weight <= 0) return
        const red = blendWithBackground(channel, 0, weight)
        const green = blendWithBackground(channel, 1, weight)
        const blue = blendWithBackground(channel, 2, weight)
        baseContext.fillStyle = `rgb(${red}, ${green}, ${blue})`
        baseContext.beginPath()
        for (let col = 0, x = offsetX; x <= width; col++, x = offsetX + col * spacing) {
          for (let row = 0, y = offsetY; y <= height; row++, y = offsetY + row * spacing) {
            if (transitioning && (pointWeight(col, row) !== 1) !== minor) continue
            if (!transitioning && minor) continue
            baseContext.moveTo(x + baseRadius, y)
            baseContext.arc(x, y, baseRadius, 0, Math.PI * 2)
          }
        }
        baseContext.fill()
      }
      drawPoints(false)
      if (transitioning && minorWeight < 1) drawPoints(true)
      baseDirty = false
    }

    const draw = () => {
      if (baseDirty) rebuildBase()
      context.clearRect(0, 0, width, height)
      context.drawImage(base, 0, 0, base.width, base.height, 0, 0, width, height)
      const center = centerRef.current
      if (!center || !spacing) return

      // Preserve the screen radius across browser zoom after the editor opens.
      const glowRadius = 220 * initialDpr / dpr
      const glowOpacity = 1
      const minX = Math.max(0, Math.ceil((center.x - glowRadius - offsetX) / spacing))
      const maxX = Math.floor((Math.min(width, center.x + glowRadius) - offsetX) / spacing)
      const minY = Math.max(0, Math.ceil((center.y - glowRadius - offsetY) / spacing))
      const maxY = Math.floor((Math.min(height, center.y + glowRadius) - offsetY) / spacing)
      const bounds = canvas.getBoundingClientRect()
      const nodes = Array.from(canvas.parentElement?.querySelectorAll('.canvas-object') || []).map(node => {
        const rect = node.getBoundingClientRect()
        return { left: rect.left - bounds.left, right: rect.right - bounds.left, top: rect.top - bounds.top, bottom: rect.bottom - bounds.top }
      })
      const baseColor = isDark ? 0.18 : 0.82
      const direction = isDark ? 1 : -1
      for (let col = minX; col <= maxX; col++) {
        const x = offsetX + col * spacing
        for (let row = minY; row <= maxY; row++) {
          const y = offsetY + row * spacing
          if (nodes.some(node => x >= node.left && x <= node.right && y >= node.top && y <= node.bottom)) continue
          const distance = Math.hypot(x - center.x, y - center.y)
          if (distance >= glowRadius) continue
          const weight = pointWeight(col, row)
          if (weight <= 0) continue
          const intensity = 0.5 * (1 - distance / glowRadius) ** 3 * glowOpacity
          const radius = 0.8 * initialDpr / dpr * (1 + 2.5 * intensity)
          const red = Math.round(clamp(baseColor + direction * intensity * 1.2, 0, 1) * 255)
          const green = Math.round(clamp(baseColor + direction * intensity * 1.2, 0, 1) * 255)
          const blue = Math.round(clamp(baseColor + direction * intensity, 0, 1) * 255)
          // Replace the cached dot so antialiasing does not accumulate at the edge.
          context.fillStyle = background
          context.fillRect(x - 3, y - 3, 6, 6)
          context.fillStyle = `rgb(${blendWithBackground(red, 0, weight)}, ${blendWithBackground(green, 1, weight)}, ${blendWithBackground(blue, 2, weight)})`
          context.beginPath()
          context.arc(x, y, radius, 0, Math.PI * 2)
          context.fill()
        }
      }
    }

    const invalidate = (rebuild = false) => {
      if (rebuild) baseDirty = true
      if (document.hidden || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        draw()
      })
    }
    invalidateRef.current = invalidate
    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      width = rect.width
      height = rect.height
      dpr = window.devicePixelRatio || 1
      for (const target of [canvas, base]) {
        target.width = Math.max(1, Math.round(width * dpr))
        target.height = Math.max(1, Math.round(height * dpr))
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      baseContext.setTransform(dpr, 0, 0, dpr, 0, 0)
      invalidate(true)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    const themeObserver = new MutationObserver(() => invalidate(true))
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    const onVisibilityChange = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      if (!document.hidden) invalidate(true)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('resize', resize)
    resize()
    return () => {
      invalidateRef.current = () => {}
      observer.disconnect()
      themeObserver.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('resize', resize)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  return <canvas ref={canvasRef} className="canvas-dot-matrix" aria-hidden="true" />
})
