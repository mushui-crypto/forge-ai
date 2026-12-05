import sharp from 'sharp'

export const SEQUENCE_LIMITS = { maxInputPixels: 16_777_216, maxActions: 5, maxFramesPerAction: 16, maxSheetWidth: 8192, maxSheetHeight: 8192 }
export type SequencePerspective = 'side' | 'topdown'
export type SequenceFacing = 'left' | 'right'
export type SequenceAction = 'idle' | 'move' | 'run' | 'action' | 'default' | 'interact'

export function validateSequenceRequest(input: Record<string, unknown>, operation: 'generate'|'remove-background'|'export-asset'|'infer-viewpoint') {
  const text = (key: string, max = 128) => { const value = input[key]; if (typeof value !== 'string' || !value || value.length > max) throw new Error(`Invalid ${key}.`); return value }
  if (operation === 'generate') { text('assetId'); text('anchorId'); text('action', 32); if (!Number.isInteger(input.frameIndex) || Number(input.frameIndex) < 0 || Number(input.frameIndex) >= SEQUENCE_LIMITS.maxFramesPerAction) throw new Error('Invalid frameIndex.') }
  if (operation === 'remove-background') text('assetRef')
  if (operation === 'export-asset') { text('assetId'); text('name', 120); if (!['side','topdown'].includes(String(input.perspective)) || !['left','right'].includes(String(input.facing))) throw new Error('Invalid perspective or facing.'); if (!Number.isInteger(input.frameWidth) || !Number.isInteger(input.frameHeight) || Number(input.frameWidth) < 1 || Number(input.frameHeight) < 1) throw new Error('Invalid frame dimensions.'); if (!input.actions || typeof input.actions !== 'object' || Array.isArray(input.actions)) throw new Error('Invalid actions.') }
  if (operation === 'infer-viewpoint') text('assetId')
  return input
}

export function promptForSequenceFrame(input: { action: string; frameIndex: number; anchorId: string; perspective?: string; facing?: string; appearanceHint?: string }) {
  return `Generate one game sprite frame for ${input.action} frame ${input.frameIndex} (zero-based). Preserve the original character appearance and visual anchor ${input.anchorId}. Keep the exact same camera, scale, proportions, pose volume, facing direction, and character ground contact as the other frames. Keep a consistent ${input.perspective === 'topdown' ? 'top-down' : 'side-view'} camera and face ${input.facing === 'left' ? 'left' : 'right'}. ${input.appearanceHint ?? ''} Return a single centered subject with clean edges, transparent padding around the subject, and both feet touching the same bottom baseline. Do not add a ground plane, cast shadow, labels, or a sprite sheet.`
}

export async function normalizeSequenceFrame(bytes: Uint8Array, width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > SEQUENCE_LIMITS.maxInputPixels) throw new Error('Frame dimensions exceed limits.')
  const image = sharp(bytes, { limitInputPixels: SEQUENCE_LIMITS.maxInputPixels, sequentialRead: true }).ensureAlpha()
  const meta = await image.metadata()
  if (!meta.width || !meta.height || meta.width * meta.height > SEQUENCE_LIMITS.maxInputPixels) throw new Error('Input image exceeds limits.')
  // Generated and background-removed images often contain different transparent
  // margins. Trim those margins before fitting and anchor the subject to the
  // bottom of the shared canvas so playback keeps a stable foot baseline.
  const normalized = await image
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 2 })
    .resize(width, height, { fit: 'contain', position: 'bottom', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
  return { bytes: normalized, frameWidth: width, frameHeight: height, pivot: { x: Math.round(width / 2), y: Math.max(0, height - Math.max(2, Math.round(height * 0.04))) } }
}

export async function validateTransparentSequenceFrame(bytes: Uint8Array) {
  const image = sharp(bytes, { limitInputPixels: SEQUENCE_LIMITS.maxInputPixels, sequentialRead: true, failOn: 'warning' })
  const metadata = await image.metadata()
  if (!metadata.hasAlpha) throw new Error('Sequence frame is missing an alpha channel.')
  const { channels } = await image.stats()
  const alpha = channels.at(-1)
  if (!alpha || alpha.min >= 255 || alpha.max === 0) throw new Error('Sequence frame has no usable transparent subject.')
  return bytes
}

export async function composeSpriteSheet(frames: Array<{ bytes: Uint8Array; action: string; frameIndex: number }>, frameWidth: number, frameHeight: number) {
  const actions = new Map<string, typeof frames>()
  for (const frame of frames) { const group = actions.get(frame.action) ?? []; group.push(frame); actions.set(frame.action, group) }
  if (actions.size > SEQUENCE_LIMITS.maxActions || [...actions.values()].some(group => group.length > SEQUENCE_LIMITS.maxFramesPerAction)) throw new Error('Sequence frame count exceeds limits.')
  const columns = Math.max(...[...actions.values()].map(group => group.length), 1)
  const rows = actions.size
  if (columns * frameWidth > SEQUENCE_LIMITS.maxSheetWidth || rows * frameHeight > SEQUENCE_LIMITS.maxSheetHeight) throw new Error('Sprite sheet exceeds limits.')
  const composites = frames.map(frame => ({ input: Buffer.from(frame.bytes), left: frame.frameIndex * frameWidth, top: [...actions.keys()].indexOf(frame.action) * frameHeight }))
  return sharp({ create: { width: columns * frameWidth, height: rows * frameHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(composites).png().toBuffer()
}
