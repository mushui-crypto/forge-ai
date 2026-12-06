import sharp from 'sharp'
import { SEQUENCE_LIMITS } from '../workflow-runtime/sequence-frames.ts'
import { SEQUENCE_OUTPUT_FRAME_SIZE } from '../../../../src/game/sequence-frame-plan.ts'

/** Cuts one generated sprite sheet into foot-aligned frames by finding each character on the transparent background. */
export type SheetSliceErrorCode = 'NOT_TRANSPARENT' | 'COUNT_MISMATCH'
export class SheetSliceError extends Error {
  readonly code: SheetSliceErrorCode
  readonly found?: number
  constructor(code: SheetSliceErrorCode, message: string, found?: number) {
    super(message)
    this.name = 'SheetSliceError'
    this.code = code
    this.found = found
  }
}

type Box = { minX: number; minY: number; maxX: number; maxY: number }
type Component = Box & { id: number; area: number }
type Subject = Box & { members: number[]; area: number }

const ALPHA_THRESHOLD = 8
const width = (box: Box) => box.maxX - box.minX + 1
const height = (box: Box) => box.maxY - box.minY + 1
const union = (a: Box, b: Box): Box => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) })
const gap = (a: Box, b: Box) => Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX) - 1, Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY) - 1)
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0) + 1)

function borderTransparency(rgba: Uint8Array, w: number, h: number) {
  let total = 0
  let clear = 0
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { total++; if (rgba[(y * w + x) * 4 + 3]! <= ALPHA_THRESHOLD) clear++ }
  for (let y = 1; y < h - 1; y++) for (const x of [0, w - 1]) { total++; if (rgba[(y * w + x) * 4 + 3]! <= ALPHA_THRESHOLD) clear++ }
  return total ? clear / total : 0
}

/** Turns a flat studio background into alpha when the model ignored the transparent-background request. */
function keyOutFlatBackground(rgba: Uint8Array, w: number, h: number) {
  const border: number[] = []
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x)
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1)
  const channel = (c: number) => border.map(index => rgba[index * 4 + c]!).sort((a, b) => a - b)[border.length >> 1]!
  const key = [channel(0), channel(1), channel(2)]
  const near = (index: number, tolerance: number) => Math.max(Math.abs(rgba[index * 4]! - key[0]!), Math.abs(rgba[index * 4 + 1]! - key[1]!), Math.abs(rgba[index * 4 + 2]! - key[2]!)) <= tolerance
  if (border.filter(index => near(index, 24)).length < border.length * 0.9) return false
  const seen = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  let top = 0
  for (const index of border) if (!seen[index] && near(index, 32)) { seen[index] = 1; stack[top++] = index }
  while (top) {
    const index = stack[--top]!
    rgba[index * 4 + 3] = 0
    const x = index % w
    const y = (index - x) / w
    for (const next of [x > 0 ? index - 1 : -1, x < w - 1 ? index + 1 : -1, y > 0 ? index - w : -1, y < h - 1 ? index + w : -1])
      if (next >= 0 && !seen[next] && near(next, 32)) { seen[next] = 1; stack[top++] = next }
  }
  return true
}

/** 8-connected components over pixels with alpha above the threshold. */
export function labelComponents(rgba: Uint8Array, w: number, h: number) {
  const labels = new Int32Array(w * h)
  const stack = new Int32Array(w * h)
  const components: Component[] = []
  for (let start = 0; start < w * h; start++) {
    if (labels[start] || rgba[start * 4 + 3]! <= ALPHA_THRESHOLD) continue
    const id = components.length + 1
    const component: Component = { id, area: 0, minX: w, minY: h, maxX: 0, maxY: 0 }
    let top = 0
    stack[top++] = start
    labels[start] = id
    while (top) {
      const index = stack[--top]!
      const x = index % w
      const y = (index - x) / w
      component.area++
      if (x < component.minX) component.minX = x
      if (x > component.maxX) component.maxX = x
      if (y < component.minY) component.minY = y
      if (y > component.maxY) component.maxY = y
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          if ((!dx && !dy) || nx < 0 || nx >= w) continue
          const next = ny * w + nx
          if (!labels[next] && rgba[next * 4 + 3]! > ALPHA_THRESHOLD) { labels[next] = id; stack[top++] = next }
        }
      }
    }
    components.push(component)
  }
  return { labels, components }
}

/**
 * Groups components into characters: large blobs are characters, small detached bits (weapon tips, hair strands)
 * join the nearest character, and while there are too many characters, vertically stacked pieces in the same
 * column are merged (e.g. a raised sword above the head).
 */
export function groupSubjects(components: readonly Component[], expected: number, w: number, h: number): Subject[] {
  const noise = Math.max(12, Math.round(w * h * 0.0002))
  const kept = components.filter(component => component.area >= noise)
  if (!kept.length) return []
  const largest = Math.max(...kept.map(component => component.area))
  const subjects: Subject[] = kept.filter(component => component.area >= largest * 0.12).map(component => ({ minX: component.minX, minY: component.minY, maxX: component.maxX, maxY: component.maxY, area: component.area, members: [component.id] }))
  const reach = Math.max(w, h) * 0.06
  for (const component of kept.filter(item => item.area < largest * 0.12)) {
    let best: Subject | undefined
    let bestGap = Infinity
    for (const subject of subjects) { const distance = gap(subject, component); if (distance < bestGap) { bestGap = distance; best = subject } }
    if (!best || bestGap > reach) continue
    Object.assign(best, union(best, component))
    best.area += component.area
    best.members.push(component.id)
  }
  while (subjects.length > expected) {
    let pair: [number, number] | undefined
    let pairGap = Infinity
    for (let a = 0; a < subjects.length; a++) for (let b = a + 1; b < subjects.length; b++) {
      const first = subjects[a]!
      const second = subjects[b]!
      const sharedColumn = overlap(first.minX, first.maxX, second.minX, second.maxX) / Math.min(width(first), width(second))
      const verticalGap = Math.max(0, Math.max(first.minY, second.minY) - Math.min(first.maxY, second.maxY) - 1)
      const distance = gap(first, second)
      const sameCharacter = distance <= Math.max(w, h) * 0.015 || (sharedColumn >= 0.5 && verticalGap <= h * 0.04)
      if (sameCharacter && distance < pairGap) { pairGap = distance; pair = [a, b] }
    }
    if (!pair) break
    const [a, b] = pair
    const merged = subjects[a]!
    const other = subjects[b]!
    Object.assign(merged, union(merged, other))
    merged.area += other.area
    merged.members.push(...other.members)
    subjects.splice(b, 1)
  }
  return subjects
}

/** Left-to-right, top-to-bottom, with rows formed by vertical overlap rather than fixed grid lines. */
export function readingOrder<T extends Box>(subjects: readonly T[]): T[] {
  const rows: T[][] = []
  for (const subject of [...subjects].sort((a, b) => (a.minY + a.maxY) - (b.minY + b.maxY))) {
    const row = rows.find(items => items.some(item => overlap(item.minY, item.maxY, subject.minY, subject.maxY) >= Math.min(height(item), height(subject)) * 0.5))
    if (row) row.push(subject)
    else rows.push([subject])
  }
  return rows.flatMap(row => row.sort((a, b) => (a.minX + a.maxX) - (b.minX + b.maxX)))
}

/** X centre of the lowest band of the character, used as the foot anchor so swinging arms or weapons do not shift it. */
export function footCenterX(rgba: Uint8Array, labels: Int32Array, w: number, subject: Subject) {
  const members = new Set(subject.members)
  const band = Math.max(2, Math.round(height(subject) * 0.08))
  let sum = 0
  let count = 0
  for (let y = subject.maxY - band + 1; y <= subject.maxY; y++) for (let x = subject.minX; x <= subject.maxX; x++) {
    if (members.has(labels[y * w + x]!) && rgba[(y * w + x) * 4 + 3]! > ALPHA_THRESHOLD) { sum += x; count++ }
  }
  return count ? sum / count : (subject.minX + subject.maxX) / 2
}

/** Frames are `frameSize` square (512 keeps the drawn resolution of one sheet cell, so nothing is upscaled on screen). */
export async function sliceSequenceSheet(bytes: Uint8Array, expected: number, frameSize = SEQUENCE_OUTPUT_FRAME_SIZE) {
  const { data, info } = await sharp(bytes, { limitInputPixels: SEQUENCE_LIMITS.maxInputPixels, failOn: 'warning' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 4) throw new SheetSliceError('NOT_TRANSPARENT', '生成的图片没有透明通道。')
  const w = info.width
  const h = info.height
  const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (borderTransparency(rgba, w, h) < 0.9 && (!keyOutFlatBackground(rgba, w, h) || borderTransparency(rgba, w, h) < 0.9))
    throw new SheetSliceError('NOT_TRANSPARENT', '生成的图片背景不透明，无法识别角色。')
  const { labels, components } = labelComponents(rgba, w, h)
  const subjects = groupSubjects(components, expected, w, h)
  if (subjects.length !== expected) throw new SheetSliceError('COUNT_MISMATCH', `识别到 ${subjects.length} 个角色，应为 ${expected} 个。`, subjects.length)
  const ordered = readingOrder(subjects)
  const pivot = { x: Math.round(frameSize / 2), y: frameSize - Math.max(2, Math.round(frameSize * 0.04)) }
  const margin = Math.max(2, Math.round(frameSize * 0.03))
  const anchors = ordered.map(subject => footCenterX(rgba, labels, w, subject))
  // One scale per sheet keeps the character the same size in every frame of the action.
  const scale = Math.min(
    (pivot.y - margin) / Math.max(...ordered.map(height)),
    (pivot.x - margin) / Math.max(...ordered.map((subject, index) => anchors[index]! - subject.minX + 1)),
    (frameSize - pivot.x - margin) / Math.max(...ordered.map((subject, index) => subject.maxX - anchors[index]! + 1)),
  )
  const frames: Buffer[] = []
  for (const [index, subject] of ordered.entries()) {
    const members = new Set(subject.members)
    const bw = width(subject)
    const bh = height(subject)
    const crop = Buffer.alloc(bw * bh * 4)
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const source = (subject.minY + y) * w + subject.minX + x
      if (!members.has(labels[source]!)) continue
      crop.set(rgba.subarray(source * 4, source * 4 + 4), (y * bw + x) * 4)
    }
    const rw = Math.max(1, Math.round(bw * scale))
    const rh = Math.max(1, Math.round(bh * scale))
    const resized = await sharp(crop, { raw: { width: bw, height: bh, channels: 4 } }).resize(rw, rh, { fit: 'fill' }).png().toBuffer()
    const left = Math.min(frameSize - rw, Math.max(0, Math.round(pivot.x - (anchors[index]! - subject.minX + 0.5) * scale)))
    const top = Math.max(0, pivot.y - rh)
    frames.push(await sharp({ create: { width: frameSize, height: frameSize, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: resized, left, top }]).png().toBuffer())
  }
  return { frames, pivot, found: ordered.length }
}

export async function mirrorFrame(bytes: Uint8Array) {
  return sharp(bytes).flop().png().toBuffer()
}
