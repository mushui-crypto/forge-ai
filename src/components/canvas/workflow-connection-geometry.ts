export const connectionSides = ['right', 'left', 'top', 'bottom'] as const
export type ConnectionSide = typeof connectionSides[number]

type Point = {x: number; y: number}
type Bounds = Point & {width: number; height: number; rotation?: number}
type Anchor = Point & {side: ConnectionSide; normal: Point}

const normals: Record<ConnectionSide, Point> = {
  right: {x: 1, y: 0}, left: {x: -1, y: 0}, top: {x: 0, y: -1}, bottom: {x: 0, y: 1},
}
const center = (object: Bounds) => ({x: object.x + 50 + object.width / 2, y: object.y + 68 + object.height / 2})

export function connectionAnchor(object: Bounds, side: ConnectionSide): Anchor {
  const angle = (object.rotation ?? 0) * Math.PI / 180
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const direction = normals[side]
  const dx = direction.x * object.width / 2, dy = direction.y * object.height / 2
  const origin = center(object)
  return {
    side, x: origin.x + dx * cos - dy * sin, y: origin.y + dx * sin + dy * cos,
    normal: {x: direction.x * cos - direction.y * sin, y: direction.x * sin + direction.y * cos},
  }
}

/** Anchor sides are view geometry. The caller retains the same logical edge when this pair changes. */
export function connectionAnchors(source: Bounds, target: Bounds, sourceSide?: ConnectionSide, targetSide?: ConnectionSide) {
  const aCenter = center(source), bCenter = center(target)
  const dx = bCenter.x - aCenter.x, dy = bCenter.y - aCenter.y
  const distance = Math.hypot(dx, dy) || 1
  // Favor outward-facing anchors, then the shortest route between those sides.
  const facingWeight = Math.max(source.width, source.height, target.width, target.height) / 2
  const sourceAnchors = (sourceSide ? [sourceSide] : connectionSides).map(side => connectionAnchor(source, side))
  const targetAnchors = (targetSide ? [targetSide] : connectionSides).map(side => connectionAnchor(target, side))
  let best = {a: sourceAnchors[0], b: targetAnchors[0]}
  let bestScore = Infinity
  for (const a of sourceAnchors) {
    for (const b of targetAnchors) {
      const facing = ((a.normal.x - b.normal.x) * dx + (a.normal.y - b.normal.y) * dy) / distance
      const score = Math.hypot(b.x - a.x, b.y - a.y) + facingWeight * (2 - facing)
      if (score < bestScore) {
        best = {a, b}
        bestScore = score
      }
    }
  }
  return best
}

export function directionalConnectionCurve(a: Anchor, b: Point & {normal?: Point}, lane = 0, zoom = 1) {
  const distance = Math.hypot(b.x - a.x, b.y - a.y)
  const bend = Math.max(26, Math.min(240, distance * 0.4)) + lane * 16
  const endDirection = b.normal ?? {x: -a.normal.x, y: -a.normal.y}
  const offset = lane * 16
  const coordinates = (x: number, y: number) => `${x * zoom} ${y * zoom}`
  return `M ${coordinates(a.x, a.y)} C ${coordinates(a.x + a.normal.x * bend - a.normal.y * offset, a.y + a.normal.y * bend + a.normal.x * offset)}, ${coordinates(b.x + endDirection.x * bend + endDirection.y * offset, b.y + endDirection.y * bend - endDirection.x * offset)}, ${coordinates(b.x, b.y)}`
}
