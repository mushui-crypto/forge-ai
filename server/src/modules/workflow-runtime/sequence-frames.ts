import sharp, { type OverlayOptions } from 'sharp'
import type { PoolClient } from 'pg'

export type SequencePerspective = 'side' | 'topdown'
export type SequenceFacing = 'left' | 'right'

export type SpritePivot = { x: number; y: number }

export type NormalizedSpriteResult = {
  bytes: Buffer
  frameWidth: number
  frameHeight: number
  pivot: SpritePivot
  contentBounds: { x: number; y: number; width: number; height: number }
}

const DEFAULT_FRAME_SIZE = 128
const MAX_FRAME_SIZE = 512
const MIN_FRAME_SIZE = 32
const DEFAULT_ALPHA_THRESHOLD = 16

export function normalizePerspective(value: unknown): SequencePerspective {
  return value === 'topdown' ? 'topdown' : 'side'
}

export function normalizeFacing(value: unknown): SequenceFacing {
  return value === 'left' ? 'left' : 'right'
}

export function clampFrameDimension(value: unknown, fallback = DEFAULT_FRAME_SIZE): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(MIN_FRAME_SIZE, Math.min(MAX_FRAME_SIZE, Math.round(value)))
}

export function buildSequenceFrameGeneratePrompt(input: {
  action: string
  frameIndex: number
  anchorId: string
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  styleHint?: string
}): string {
  const perspective = normalizePerspective(input.perspective)
  const facing = normalizeFacing(input.facing)
  const perspectiveRule = perspective === 'topdown'
    ? 'Perspective lock: 45-degree overhead / top-down RPG game view, consistent camera elevation.'
    : 'Perspective lock: 2D side-scrolling platformer side-view profile, flat ground plane, no perspective tilt.'
  const facingRule = facing === 'left'
    ? 'Facing lock: character strictly facing LEFT.'
    : 'Facing lock: character strictly facing RIGHT.'
  const appearance = input.appearanceHint?.trim()
    ? `Appearance lock: ${input.appearanceHint.trim()}.`
    : 'Appearance lock: preserve exact outfit, color palette, silhouette proportions, and art style from the reference character.'
  const style = input.styleHint?.trim() ? ` Style anchor: ${input.styleHint.trim()}.` : ''

  return [
    `Generate a single isolated 2D game sprite frame for action "${input.action}" (frame ${input.frameIndex + 1}) preserving visual anchor "${input.anchorId}".`,
    appearance,
    perspectiveRule,
    facingRule,
    'Keep consistent character scale and head-to-foot proportions across frames, centered on a clean solid flat background with no text, shadows on floor, or extra props.',
    style,
  ].filter(Boolean).join(' ')
}

export function buildSequenceFrameRemoveBgPrompt(input: {
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
}): string {
  const perspective = normalizePerspective(input.perspective)
  const facing = normalizeFacing(input.facing)
  const viewLabel = perspective === 'topdown' ? '45-degree/top-down' : '2D side-view'
  const facingLabel = facing === 'left' ? 'facing left' : 'facing right'
  const appearance = input.appearanceHint?.trim() ? ` (${input.appearanceHint.trim()})` : ''
  return `Remove only the background. Preserve the exact character appearance, outfit, color palette, proportions${appearance}, ${viewLabel} perspective, and ${facingLabel} orientation. Return a PNG with a clean transparent alpha channel.`
}

/**
 * Crops a transparent sprite to its non-transparent bounds, scales it uniformly
 * to a consistent character height, and places it on a targetWidth x targetHeight
 * canvas aligned to the bottom-center pivot so switching actions never jitters.
 */
export async function normalizeSpriteFrame(
  inputBytes: Buffer,
  options?: { targetWidth?: number; targetHeight?: number; alphaThreshold?: number }
): Promise<NormalizedSpriteResult> {
  const targetWidth = clampFrameDimension(options?.targetWidth, DEFAULT_FRAME_SIZE)
  const targetHeight = clampFrameDimension(options?.targetHeight, DEFAULT_FRAME_SIZE)
  const alphaThreshold = options?.alphaThreshold ?? DEFAULT_ALPHA_THRESHOLD

  const { data, info } = await sharp(inputBytes, { limitInputPixels: 16_777_216 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const { width, height } = info
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0
      if (alpha > alphaThreshold) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  const bottomMargin = Math.max(2, Math.round(targetHeight * 0.04))
  const pivot: SpritePivot = {
    x: Math.round(targetWidth / 2),
    y: targetHeight - bottomMargin,
  }

  if (maxX < minX || maxY < minY) {
    const blank = await sharp({
      create: { width: targetWidth, height: targetHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    }).png().toBuffer()
    return {
      bytes: blank,
      frameWidth: targetWidth,
      frameHeight: targetHeight,
      pivot,
      contentBounds: { x: pivot.x, y: pivot.y, width: 0, height: 0 },
    }
  }

  const cropW = maxX - minX + 1
  const cropH = maxY - minY + 1
  const maxSubjectW = Math.max(8, targetWidth - Math.round(targetWidth * 0.08))
  const maxSubjectH = Math.max(8, Math.round(targetHeight * 0.86))
  const scale = Math.min(maxSubjectW / cropW, maxSubjectH / cropH)
  const scaledW = Math.max(1, Math.round(cropW * scale))
  const scaledH = Math.max(1, Math.round(cropH * scale))

  const cropped = await sharp(inputBytes, { limitInputPixels: 16_777_216 })
    .ensureAlpha()
    .extract({ left: minX, top: minY, width: cropW, height: cropH })
    .resize(scaledW, scaledH, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer()

  const left = Math.max(0, Math.min(targetWidth - scaledW, Math.round((targetWidth - scaledW) / 2)))
  const top = Math.max(0, Math.min(targetHeight - scaledH, pivot.y - scaledH))

  const bytes = await sharp({
    create: { width: targetWidth, height: targetHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: cropped, left, top }])
    .png()
    .toBuffer()

  return {
    bytes,
    frameWidth: targetWidth,
    frameHeight: targetHeight,
    pivot,
    contentBounds: { x: left, y: top, width: scaledW, height: scaledH },
  }
}

export async function buildSpriteSheet(
  rows: Array<{ action: string; frames: Buffer[] }>,
  options: { frameWidth: number; frameHeight: number }
): Promise<{ bytes: Buffer; width: number; height: number; columns: number; rows: number }> {
  const frameWidth = clampFrameDimension(options.frameWidth, DEFAULT_FRAME_SIZE)
  const frameHeight = clampFrameDimension(options.frameHeight, DEFAULT_FRAME_SIZE)
  const nonEmptyRows = rows.filter(row => row.frames.length > 0)
  const columns = Math.max(1, ...nonEmptyRows.map(row => row.frames.length))
  const rowCount = Math.max(1, nonEmptyRows.length)
  const sheetWidth = columns * frameWidth
  const sheetHeight = rowCount * frameHeight

  const composites: OverlayOptions[] = []
  for (let rowIndex = 0; rowIndex < nonEmptyRows.length; rowIndex++) {
    const row = nonEmptyRows[rowIndex]!
    for (let colIndex = 0; colIndex < row.frames.length; colIndex++) {
      const cell = await sharp(row.frames[colIndex]!, { limitInputPixels: 16_777_216 })
        .ensureAlpha()
        .resize(frameWidth, frameHeight, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer()
      composites.push({
        input: cell,
        left: colIndex * frameWidth,
        top: rowIndex * frameHeight,
      })
    }
  }

  const bytes = await sharp({
    create: { width: sheetWidth, height: sheetHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(composites)
    .png()
    .toBuffer()

  return { bytes, width: sheetWidth, height: sheetHeight, columns, rows: rowCount }
}

export async function resolveAnchorReferenceMaterial(
  client: PoolClient,
  projectId: string,
  anchorId: string
): Promise<{ materialId?: string; promptHint?: string; styleHint?: string }> {
  const rows = (await client.query<{
    anchor_id: string
    kind: string
    material_id: string | null
    prompt_hint: string
  }>(
    `SELECT anchor_id, kind, material_id, prompt_hint
     FROM project_visual_anchors
     WHERE project_id = $1 AND archived_at IS NULL AND (anchor_id = $2 OR kind = 'style')`,
    [projectId, anchorId]
  )).rows

  const target = rows.find(row => row.anchor_id === anchorId)
  const style = rows.find(row => row.kind === 'style')
  return {
    materialId: target?.material_id ?? undefined,
    promptHint: target?.prompt_hint || undefined,
    styleHint: style?.prompt_hint || undefined,
  }
}
