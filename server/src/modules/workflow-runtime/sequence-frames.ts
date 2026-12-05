import sharp from 'sharp'

export const SEQUENCE_LIMITS = { maxInputPixels: 16_777_216, maxActions: 5, maxFramesPerAction: 16, maxSheetWidth: 8192, maxSheetHeight: 8192 }
export type SequencePerspective = 'side' | 'topdown'
export type SequenceFacing = 'left' | 'right'
export type SequenceAction = 'idle' | 'move' | 'run' | 'action' | 'default' | 'interact'
export type SequenceMode = '2d' | '2.5d'
export type SequenceDirection = 'front' | 'front_right' | 'right' | 'back_right' | 'back' | 'back_left' | 'left' | 'front_left'
export type SequenceActionFrames = { frameIds: string[]; frameCount: number }
export type SequenceDirectionActions = Partial<Record<SequenceAction, SequenceActionFrames>>

export function validateSequenceRequest(input: Record<string, unknown>, operation: 'generate'|'remove-background'|'export-asset'|'infer-viewpoint') {
  const text = (key: string, max = 128) => { const value = input[key]; if (typeof value !== 'string' || !value || value.length > max) throw new Error(`Invalid ${key}.`); return value }
  if (operation === 'generate') { text('assetId'); text('anchorId'); text('action', 32); if (!Number.isInteger(input.frameIndex) || Number(input.frameIndex) < 0 || Number(input.frameIndex) >= SEQUENCE_LIMITS.maxFramesPerAction) throw new Error('Invalid frameIndex.') }
  if (operation === 'remove-background') text('assetRef')
  if (operation === 'export-asset') { text('assetId'); text('name', 120); if (!['side','topdown'].includes(String(input.perspective)) || !['left','right'].includes(String(input.facing))) throw new Error('Invalid perspective or facing.'); if (!Number.isInteger(input.frameWidth) || !Number.isInteger(input.frameHeight) || Number(input.frameWidth) < 1 || Number(input.frameHeight) < 1) throw new Error('Invalid frame dimensions.'); if (!input.actions || typeof input.actions !== 'object' || Array.isArray(input.actions)) throw new Error('Invalid actions.') }
  if (operation === 'infer-viewpoint') text('assetId')
  return input
}

export function promptForSequenceFrame(input: {
  action: string
  frameIndex: number
  anchorId: string
  perspective?: string
  facing?: string
  appearanceHint?: string
  mode?: SequenceMode | string
  direction?: SequenceDirection | string
  totalFrames?: number
  loopPhase?: string
  referenceFrameRefs?: string[]
}) {
  const mode = input.mode ?? (input.perspective === 'topdown' ? '2.5d' : '2d')
  const totalFrames = input.totalFrames ?? 1
  const phase = input.loopPhase ?? `${input.frameIndex}/${totalFrames}`
  const camera = mode === '2.5d'
    ? 'fixed 45-50 degree tilted orthographic projection, one explicit direction only'
    : 'pure 2D fixed orthographic horizontal side view, one facing only, in-place stepping cycle'
  const modeRules = mode === '2.5d'
    ? 'Use one direction row only. Organize output as direction/action/frame. Do not include other directions. Symmetric directions may be mirrored at runtime.'
    : 'Use a single facing. Runtime may mirror the opposite facing. Keep a 6 or 8 frame loop, one shared grid and one shared foot baseline.'
  const references = input.referenceFrameRefs?.length ? ` Match neighboring keyframes when possible. Reference frames: ${input.referenceFrameRefs.join(', ')}.` : ''
  return [
    `Generate frame ${input.frameIndex} of ${totalFrames} for the ${input.action} animation.`,
    `Current loop phase ${phase}.`,
    `Preserve visual anchor ${input.anchorId} and character identity.`,
    `Mode ${mode}. ${camera}. ${modeRules}`,
    `Direction ${input.direction ?? input.facing ?? 'right'}.`,
    'Use a unified canvas size, character scale, subject bounds and foot-bottom baseline across every frame.',
    'Transparent background with no ground, floor, cast shadow, labels or guides. Keep the complete subject inside the canvas.',
    `${input.appearanceHint ?? ''}${references}`,
    'Return one clean sprite frame.'
  ].join(' ')
}

export async function normalizeSequenceFrame(bytes: Uint8Array, width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > SEQUENCE_LIMITS.maxInputPixels) throw new Error('Frame dimensions exceed limits.')
  const image = sharp(bytes, { limitInputPixels: SEQUENCE_LIMITS.maxInputPixels, sequentialRead: true }).ensureAlpha()
  const meta = await image.metadata()
  if (!meta.width || !meta.height || meta.width * meta.height > SEQUENCE_LIMITS.maxInputPixels) throw new Error('Input image exceeds limits.')
  const normalized = await image.resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
  return { bytes: normalized, frameWidth: width, frameHeight: height, pivot: { x: Math.round(width / 2), y: Math.max(0, height - Math.max(2, Math.round(height * 0.04))) } }
}

export async function validateTransparentSequenceFrame(bytes: Uint8Array) {
  const image = sharp(bytes, { limitInputPixels: SEQUENCE_LIMITS.maxInputPixels, sequentialRead: true, failOn: 'warning' })
  const metadata = await image.metadata()
  if (!metadata.hasAlpha) throw new Error('Sequence frame is missing an alpha channel.')
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let alphaMin = 255
  let alphaMax = 0
  let edgePixels = 0
  let transparentEdgePixels = 0
  const cornerAlpha = [
    data[3],
    data[(info.width - 1) * info.channels + 3],
    data[((info.height - 1) * info.width) * info.channels + 3],
    data[((info.height * info.width) - 1) * info.channels + 3],
  ]
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const alpha = data[(y * info.width + x) * info.channels + 3] ?? 255
    alphaMin = Math.min(alphaMin, alpha)
    alphaMax = Math.max(alphaMax, alpha)
    if (x === 0 || y === 0 || x === info.width - 1 || y === info.height - 1) {
      edgePixels++
      if (alpha <= 16) transparentEdgePixels++
    }
  }
  const edgeTransparency = edgePixels > 0 ? transparentEdgePixels / edgePixels : 0
  if (alphaMax === 0 || alphaMin >= 255 || cornerAlpha.some(alpha => alpha > 16) || edgeTransparency < 0.5)
    throw new Error('Sequence frame has no usable transparent subject or transparent edge.')
  return bytes
}

export async function composeSpriteSheet(frames: Array<{ bytes: Uint8Array; action: string; frameIndex: number }>, frameWidth: number, frameHeight: number) {
  const actions = new Map<string, typeof frames>()
  for (const frame of frames) { const group = actions.get(frame.action) ?? []; group.push(frame); actions.set(frame.action, group) }
  const isDirectionalLayout = actions.size > SEQUENCE_LIMITS.maxActions && [...actions.keys()].every(action => action.includes(':'))
  const maxRows = isDirectionalLayout ? SEQUENCE_LIMITS.maxActions * 8 : SEQUENCE_LIMITS.maxActions
  if (actions.size > maxRows || [...actions.values()].some(group => group.length > SEQUENCE_LIMITS.maxFramesPerAction)) throw new Error('Sequence frame count exceeds limits.')
  const columns = Math.max(...[...actions.values()].map(group => group.length), 1)
  const rows = actions.size
  if (columns * frameWidth > SEQUENCE_LIMITS.maxSheetWidth || rows * frameHeight > SEQUENCE_LIMITS.maxSheetHeight) throw new Error('Sprite sheet exceeds limits.')
  const composites = frames.map(frame => ({ input: Buffer.from(frame.bytes), left: frame.frameIndex * frameWidth, top: [...actions.keys()].indexOf(frame.action) * frameHeight }))
  return sharp({ create: { width: columns * frameWidth, height: rows * frameHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(composites).png().toBuffer()
}
