import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

export type DotMatrixHandle = {
  setCenter: (x: number, y: number) => void
  setView: (zoom: number, panX: number, panY: number) => void
  clear: () => void
}

type Point = { x: number; y: number }
type View = { zoom: number; panX: number; panY: number }
type GlowBounds = Point & { radius: number }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function gridSpacing(zoom: number) {
  let spacing = 20 * zoom
  if (!Number.isFinite(spacing) || spacing <= 0) return 0
  while (spacing > 40) spacing /= 2
  while (spacing < 10) spacing *= 2
  return spacing
}

export const DotMatrix = forwardRef<DotMatrixHandle>(function DotMatrix(_, ref) {
  const gridCanvasRef = useRef<HTMLCanvasElement>(null)
  const glowCanvasRef = useRef<HTMLCanvasElement>(null)
  const targetCenterRef = useRef<Point | null>(null)
  const currentCenterRef = useRef<Point | null>(null)
  const targetOpacityRef = useRef(0)
  const currentOpacityRef = useRef(0)
  const viewRef = useRef<View>({ zoom: 1, panX: 0, panY: 0 })
  const invalidateRef = useRef<(rebuild?: boolean) => void>(() => {})

  useImperativeHandle(ref, () => ({
    setCenter(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      if (currentOpacityRef.current < 0.01) currentCenterRef.current = { x, y }
      targetCenterRef.current = { x, y }
      targetOpacityRef.current = 1
      invalidateRef.current()
    },
    setView(zoom, panX, panY) {
      const view = viewRef.current
      if (view.zoom === zoom && view.panX === panX && view.panY === panY) return
      viewRef.current = { zoom, panX, panY }
      invalidateRef.current(true)
    },
    clear() {
      if (targetOpacityRef.current === 0) return
      targetOpacityRef.current = 0
      invalidateRef.current()
    },
  }), [])

  useEffect(() => {
    const gridCanvas = gridCanvasRef.current
    const glowCanvas = glowCanvasRef.current
    if (!gridCanvas || !glowCanvas) return
    const gridContext = gridCanvas.getContext('2d')
    const glowContext = glowCanvas.getContext('2d')
    if (!gridContext || !glowContext) return

    const initialDpr = window.devicePixelRatio || 1
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 0
    let height = 0
    let dpr = initialDpr
    let frame = 0
    let lastFrameTime = 0
    let baseDirty = true
    let isDark = true
    let spacing = 20
    let offsetX = 0
    let offsetY = 0
    let minorWeight = 1
    let transitioning = false
    let backgroundRGB = [9, 10, 9]
    let previousGlowBounds: GlowBounds | null = null

    const smoothstep = (value: number) => {
      const t = clamp(value, 0, 1)
      return t * t * (3 - 2 * t)
    }
    const pointWeight = (col: number, row: number) =>
      !transitioning || (col % 2 === 0 && row % 2 === 0) ? 1 : minorWeight
    const blendWithBackground = (value: number, channel: number, weight: number) =>
      Math.round(backgroundRGB[channel] + (value - backgroundRGB[channel]) * weight)

    const rebuildBase = () => {
      const parent = gridCanvas.closest('.canvas-main') || gridCanvas.parentElement
      if (parent) {
        const color = getComputedStyle(parent).backgroundColor
        const rgb = color.match(/[\d.]+/g)?.map(Number)
        if (rgb && rgb.length >= 3 && (rgb.length < 4 || rgb[3] > 0)) {
          backgroundRGB = rgb.slice(0, 3)
          isDark = (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) < 128
        }
      }
      const view = viewRef.current
      const primarySpacing = gridSpacing(view.zoom)
      if (!primarySpacing) return

      // Crossfade only added or removed points near density boundaries.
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

      gridContext.clearRect(0, 0, width, height)
      const channel = Math.round((isDark ? 0x3d / 255 : 0.82) * 255)
      const baseRadius = 0.8 * initialDpr / dpr
      const drawPoints = (minor: boolean) => {
        const weight = minor ? minorWeight : 1
        if (weight <= 0) return
        const red = blendWithBackground(channel, 0, weight)
        const green = blendWithBackground(channel, 1, weight)
        const blue = blendWithBackground(channel, 2, weight)
        gridContext.fillStyle = `rgb(${red}, ${green}, ${blue})`
        gridContext.beginPath()
        for (let col = 0, x = offsetX; x <= width; col++, x = offsetX + col * spacing) {
          for (let row = 0, y = offsetY; y <= height; row++, y = offsetY + row * spacing) {
            if (transitioning && (pointWeight(col, row) !== 1) !== minor) continue
            if (!transitioning && minor) continue
            gridContext.moveTo(x + baseRadius, y)
            gridContext.arc(x, y, baseRadius, 0, Math.PI * 2)
          }
        }
        gridContext.fill()
      }
      drawPoints(false)
      if (transitioning && minorWeight < 1) drawPoints(true)
      baseDirty = false
    }

    const drawGradient = (center: Point, radius: number, color: string, peak: number) => {
      const gradient = glowContext.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius)
      gradient.addColorStop(0, `${color}${peak})`)
      gradient.addColorStop(0.38, `${color}${peak * 0.42})`)
      gradient.addColorStop(1, `${color}0)`)
      glowContext.fillStyle = gradient
      glowContext.fillRect(center.x - radius, center.y - radius, radius * 2, radius * 2)
    }

    const draw = (timestamp: number) => {
      const target = targetCenterRef.current
      const current = currentCenterRef.current
      const delta = lastFrameTime ? Math.min(timestamp - lastFrameTime, 48) : 16
      lastFrameTime = timestamp
      if (motionPreference.matches) {
        currentCenterRef.current = target ? { ...target } : current
        currentOpacityRef.current = targetOpacityRef.current
      } else {
        if (!current && target) currentCenterRef.current = { ...target }
        else if (current && target) {
          const follow = 1 - Math.exp(-delta / 58)
          currentCenterRef.current = {
            x: current.x + (target.x - current.x) * follow,
            y: current.y + (target.y - current.y) * follow,
          }
        }
        const fade = 1 - Math.exp(-delta / 135)
        currentOpacityRef.current += (targetOpacityRef.current - currentOpacityRef.current) * fade
      }
      const opacitySettled = Math.abs(targetOpacityRef.current - currentOpacityRef.current) < 0.003
      if (opacitySettled) currentOpacityRef.current = targetOpacityRef.current

      const center = currentCenterRef.current
      const opacity = currentOpacityRef.current
      if (previousGlowBounds) {
        const previous = previousGlowBounds
        const currentRadius = 220 * initialDpr / dpr
        const left = Math.min(previous.x - previous.radius, (center?.x ?? previous.x) - currentRadius)
        const top = Math.min(previous.y - previous.radius, (center?.y ?? previous.y) - currentRadius)
        const right = Math.max(previous.x + previous.radius, (center?.x ?? previous.x) + currentRadius)
        const bottom = Math.max(previous.y + previous.radius, (center?.y ?? previous.y) + currentRadius)
        glowContext.clearRect(left, top, right - left, bottom - top)
      }

      const glowRadius = 220 * initialDpr / dpr
      if (center && opacity > 0.002) {
        // Two very low-contrast brand tints make the light read as atmosphere,
        // while the exact-size dots above them carry most of the response.
        drawGradient(center, 50 * initialDpr / dpr, 'rgba(255,118,47,', 0.045 * opacity)
        drawGradient(center, glowRadius, 'rgba(255,118,47,', 0.022 * opacity)
        drawGradient({ x: center.x - 34 * initialDpr / dpr, y: center.y + 22 * initialDpr / dpr }, glowRadius, 'rgba(119,203,209,', 0.012 * opacity)

        const minX = Math.max(0, Math.ceil((center.x - glowRadius - offsetX) / spacing))
        const maxX = Math.floor((Math.min(width, center.x + glowRadius) - offsetX) / spacing)
        const minY = Math.max(0, Math.ceil((center.y - glowRadius - offsetY) / spacing))
        const maxY = Math.floor((Math.min(height, center.y + glowRadius) - offsetY) / spacing)
        const bounds = glowCanvas.getBoundingClientRect()
        const nodes = Array.from(gridCanvas.closest('.canvas-main')?.querySelectorAll('.canvas-object') || []).map(node => {
          const rect = node.getBoundingClientRect()
          return { left: rect.left - bounds.left, right: rect.right - bounds.left, top: rect.top - bounds.top, bottom: rect.bottom - bounds.top }
        })
        const baseColor = isDark ? 0x3d / 255 : 0.82
        const warm = [0.96, 0.86, 0.68]
        const cool = [0.47, 0.8, 0.82]
        const dotRadius = 0.8 * initialDpr / dpr
        for (let col = minX; col <= maxX; col++) {
          const x = offsetX + col * spacing
          for (let row = minY; row <= maxY; row++) {
            const y = offsetY + row * spacing
            if (nodes.some(node => x >= node.left && x <= node.right && y >= node.top && y <= node.bottom)) continue
            const distance = Math.hypot(x - center.x, y - center.y)
            if (distance >= glowRadius) continue
            const falloff = Math.exp(-3.2 * (distance / glowRadius) ** 2) * opacity
            const weight = pointWeight(col, row)
            if (weight <= 0) continue
            const warmMix = 0.58 * falloff
            const coolMix = 0.08 * falloff
            const channels = [0, 1, 2].map(index => {
              const value = baseColor + (warm[index] - baseColor) * warmMix + (cool[index] - baseColor) * coolMix
              return blendWithBackground(Math.round(clamp(value, 0, 1) * 255), index, weight)
            })
            glowContext.fillStyle = `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`
            glowContext.beginPath()
            glowContext.arc(x, y, dotRadius, 0, Math.PI * 2)
            glowContext.fill()
          }
        }
        previousGlowBounds = { ...center, radius: glowRadius }
      } else {
        previousGlowBounds = null
      }

      const next = targetCenterRef.current
      const rendered = currentCenterRef.current
      const positionSettled = !next || !rendered || Math.hypot(next.x - rendered.x, next.y - rendered.y) < 0.25
      return !motionPreference.matches && (!positionSettled || !opacitySettled)
    }

    const invalidate = (rebuild = false) => {
      if (rebuild) baseDirty = true
      if (document.hidden || frame) return
      frame = requestAnimationFrame(timestamp => {
        frame = 0
        if (baseDirty) rebuildBase()
        if (draw(timestamp)) invalidateRef.current()
      })
    }
    invalidateRef.current = invalidate

    const resize = () => {
      const rect = glowCanvas.getBoundingClientRect()
      width = rect.width
      height = rect.height
      dpr = window.devicePixelRatio || 1
      for (const target of [gridCanvas, glowCanvas]) {
        target.width = Math.max(1, Math.round(width * dpr))
        target.height = Math.max(1, Math.round(height * dpr))
      }
      gridContext.setTransform(dpr, 0, 0, dpr, 0, 0)
      glowContext.setTransform(dpr, 0, 0, dpr, 0, 0)
      previousGlowBounds = null
      invalidate(true)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(glowCanvas)
    const themeObserver = new MutationObserver(() => invalidate(true))
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    const onVisibilityChange = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      lastFrameTime = 0
      if (!document.hidden) invalidate(true)
    }
    const onMotionPreferenceChange = () => invalidate()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('resize', resize)
    motionPreference.addEventListener('change', onMotionPreferenceChange)
    resize()
    return () => {
      invalidateRef.current = () => {}
      observer.disconnect()
      themeObserver.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('resize', resize)
      motionPreference.removeEventListener('change', onMotionPreferenceChange)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  return <>
    <canvas ref={gridCanvasRef} className="canvas-dot-matrix" aria-hidden="true" />
    <canvas ref={glowCanvasRef} className="canvas-cursor-glow" aria-hidden="true" />
  </>
})
