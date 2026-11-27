import { stageGeometry, type CanvasPlan } from '../../production/domain.ts'
import { selectionBounds } from './selection-geometry.ts'

export type ViewportBox = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type WorldBox = {
  x: number
  y: number
  width: number
  height: number
}

export type SafeViewportOverlays = {
  top?: ViewportBox[]
  topLeft?: ViewportBox | null
  bottom?: ViewportBox[]
  left?: ViewportBox[]
  right?: ViewportBox[]
}

export type SafeViewportRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type FramingMode = 'fit' | 'workflow' | 'layer' | 'plan'

function visibleBoxes(boxes?: (ViewportBox | null | undefined)[]): ViewportBox[] {
  return (boxes ?? []).filter(
    (box): box is ViewportBox => Boolean(box && box.width > 0 && box.height > 0),
  )
}

export function computeSafeViewportRect(
  viewport: { width: number; height: number },
  overlays: SafeViewportOverlays,
  options?: { paddingX?: number; paddingY?: number; minBandWidth?: number },
): SafeViewportRect {
  const compact = viewport.width <= 640
  const paddingX = options?.paddingX ?? (compact ? 12 : 24)
  const paddingY = options?.paddingY ?? (compact ? 14 : 20)
  const minBandWidth = options?.minBandWidth ?? 180

  const leftBoxes = visibleBoxes(overlays.left)
  const rightBoxes = visibleBoxes(overlays.right)
  const panelLeft = Math.max(0, ...leftBoxes.map((box) => box.right))
  const panelRight = Math.min(viewport.width, ...rightBoxes.map((box) => box.left))
  const rulerLeft = Math.max(
    0,
    ...leftBoxes.filter((box) => box.width <= 48).map((box) => box.right),
  )
  const hasRoomWithPanels = panelRight - panelLeft >= minBandWidth
  const rawLeft = hasRoomWithPanels ? panelLeft : rulerLeft
  const rawRight = hasRoomWithPanels ? panelRight : viewport.width

  const usableX = Math.max(0, rawRight - rawLeft)
  const insetX = Math.min(paddingX, Math.max(0, (usableX - 80) / 2))
  const left = rawLeft + insetX
  const right = Math.max(left + Math.min(80, usableX), rawRight - insetX)

  const topBoxes = visibleBoxes(overlays.top)
  let rawTop = Math.max(0, ...topBoxes.map((box) => box.bottom))
  const topLeft =
    overlays.topLeft && overlays.topLeft.width > 0 && overlays.topLeft.height > 0
      ? overlays.topLeft
      : null
  if (
    topLeft &&
    topLeft.bottom <= viewport.height * 0.45 &&
    topLeft.right > left &&
    topLeft.left < right
  ) {
    rawTop = Math.max(rawTop, topLeft.bottom)
  }

  const bottomBoxes = visibleBoxes(overlays.bottom).filter(
    (box) => box.top > viewport.height * 0.5,
  )
  const rawBottom = Math.min(viewport.height, ...bottomBoxes.map((box) => box.top))
  const usableY = Math.max(0, rawBottom - rawTop)
  const insetY = Math.min(paddingY, Math.max(0, (usableY - 80) / 2))
  const top = rawTop + insetY
  const bottom = Math.max(top + Math.min(80, usableY), rawBottom - insetY)

  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  }
}

export function computeFramedViewport({
  bounds,
  safeRect,
  currentZoom,
  mode,
  worldOffset = { x: 50, y: 68 },
}: {
  bounds: WorldBox
  safeRect: SafeViewportRect
  currentZoom: number
  mode: FramingMode
  worldOffset?: { x: number; y: number }
}): { zoom: number; x: number; y: number } {
  const fittedScale = Math.max(
    0.01,
    Math.min(
      256,
      safeRect.width / Math.max(1, bounds.width),
      safeRect.height / Math.max(1, bounds.height),
    ),
  )
  const nextZoom =
    mode === 'layer'
      ? currentZoom
      : mode === 'workflow'
        ? Math.min(currentZoom, fittedScale * 100)
        : mode === 'plan'
          ? Math.min(100, fittedScale * 100)
          : fittedScale * 100
  const scale = nextZoom / 100
  const renderedWidth = bounds.width * scale
  const renderedHeight = bounds.height * scale
  const screenLeft =
    renderedWidth <= safeRect.width
      ? safeRect.left + (safeRect.width - renderedWidth) / 2
      : safeRect.left
  const screenTop =
    renderedHeight <= safeRect.height
      ? safeRect.top + (safeRect.height - renderedHeight) / 2
      : safeRect.top

  return {
    zoom: nextZoom,
    x: screenLeft - (bounds.x + worldOffset.x) * scale,
    y: screenTop - (bounds.y + worldOffset.y) * scale,
  }
}

export function productionPlanFrameBounds(plan: CanvasPlan): WorldBox {
  const board = plan.draft.board
  const overview: WorldBox = plan.head_revision
    ? { x: board.x, y: board.y - 42, width: 308, height: 182 }
    : { x: board.x, y: board.y, width: 308, height: 140 }
  const stageBoxes: WorldBox[] = board.groups.slice(0, 3).map((group) => {
    const geometry =
      board.layout === 'rows'
        ? stageGeometry(plan.draft.tasks.filter((task) => task.groupId === group.id).length)
        : { width: 308, height: 300 }
    return {
      x: group.x,
      y: group.y,
      width: geometry.width,
      height: group.collapsed ? 80 : geometry.height,
    }
  })
  return selectionBounds([overview, ...stageBoxes]) ?? overview
}
