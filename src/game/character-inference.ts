import type { SequenceFacing, SequencePerspective } from './sequence-frame-pipeline'

export type CharacterInferenceInput = {
  projectContext?: string
  layerName?: string
  layerCaption?: string
  layerSource?: string
  width?: number
  height?: number
  flippedX?: boolean
  persistedPerspective?: SequencePerspective
  persistedFacing?: SequenceFacing
  visualFacingHint?: SequenceFacing | null
  visualPerspectiveHint?: SequencePerspective | null
}

export type CharacterInferenceResult = {
  perspective: SequencePerspective
  facing: SequenceFacing
  perspectiveSource: 'manual' | 'context' | 'visual' | 'default'
  facingSource: 'manual' | 'context' | 'visual' | 'default'
  reason: string
}

const TOPDOWN_KEYWORDS = /(俯视|top[- ]?down|45[°度]|isometric|斜45|割草|弹幕|survivor|vampire|zelda|stardew|hades|roguelike|地牢|经营|塔防|rpg地图|四向)/i
const SIDE_KEYWORDS = /(横版|侧视|side[- ]?view|side[- ]?scroll|platformer|跳跃|跑酷|类银河城|银河城|mario|celeste|hollow|格斗|横轴)/i
const LEFT_KEYWORDS = /(朝左|面朝左|向左|facing\s*left|left[- ]facing)/i
const RIGHT_KEYWORDS = /(朝右|面朝右|向右|facing\s*right|right[- ]facing)/i

/**
 * Infers character play perspective (side-view platformer vs 4-way top-down) and
 * default sprite facing (left vs right) from project/dialogue context and visual features.
 * Persisted manual overrides always win.
 */
export function inferCharacterPlayConfig(input: CharacterInferenceInput): CharacterInferenceResult {
  const combinedText = [input.projectContext, input.layerName, input.layerCaption, input.layerSource]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')

  let perspective: SequencePerspective
  let perspectiveSource: CharacterInferenceResult['perspectiveSource']
  const reasons: string[] = []

  if (input.persistedPerspective) {
    perspective = input.persistedPerspective
    perspectiveSource = 'manual'
    reasons.push(`已记住视角：${perspective === 'topdown' ? '俯视角' : '横版'}`)
  } else if (TOPDOWN_KEYWORDS.test(combinedText)) {
    perspective = 'topdown'
    perspectiveSource = 'context'
    reasons.push('上下文包含俯视角/四向玩法特征')
  } else if (SIDE_KEYWORDS.test(combinedText)) {
    perspective = 'side'
    perspectiveSource = 'context'
    reasons.push('上下文包含横版/跳跃玩法特征')
  } else if (input.visualPerspectiveHint) {
    perspective = input.visualPerspectiveHint
    perspectiveSource = 'visual'
    reasons.push('依据角色构图比例识别')
  } else if (input.width && input.height && input.width > 0 && input.height > 0 && input.height / input.width < 0.92) {
    perspective = 'topdown'
    perspectiveSource = 'visual'
    reasons.push('角色宽高比偏紧凑，采用俯视角')
  } else {
    perspective = 'side'
    perspectiveSource = 'default'
    reasons.push('默认采用横版侧视')
  }

  let facing: SequenceFacing
  let facingSource: CharacterInferenceResult['facingSource']

  if (input.persistedFacing) {
    facing = input.persistedFacing
    facingSource = 'manual'
    reasons.push(`已记住朝向：${facing === 'left' ? '朝左' : '朝右'}`)
  } else if (LEFT_KEYWORDS.test(combinedText)) {
    facing = input.flippedX ? 'right' : 'left'
    facingSource = 'context'
    reasons.push('上下文指明角色朝向')
  } else if (RIGHT_KEYWORDS.test(combinedText)) {
    facing = input.flippedX ? 'left' : 'right'
    facingSource = 'context'
    reasons.push('上下文指明角色朝向')
  } else if (input.visualFacingHint) {
    facing = input.flippedX ? (input.visualFacingHint === 'left' ? 'right' : 'left') : input.visualFacingHint
    facingSource = 'visual'
    reasons.push(`视觉重心识别默认${facing === 'left' ? '朝左' : '朝右'}`)
  } else {
    facing = input.flippedX ? 'left' : 'right'
    facingSource = 'default'
  }

  return {
    perspective,
    facing,
    perspectiveSource,
    facingSource,
    reason: reasons.join(' · '),
  }
}

/**
 * Lightweight browser-only visual heuristic: inspects an already-loaded character image
 * on an offscreen 64x64 canvas to estimate left/right facing asymmetry and aspect ratio.
 */
export function analyzeCharacterImageElement(image: HTMLImageElement | null | undefined): {
  visualFacingHint: SequenceFacing | null
  visualPerspectiveHint: SequencePerspective | null
} {
  if (!image || typeof document === 'undefined' || !image.complete || !image.naturalWidth || !image.naturalHeight) {
    return { visualFacingHint: null, visualPerspectiveHint: null }
  }
  try {
    const size = 48
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) return { visualFacingHint: null, visualPerspectiveHint: null }
    ctx.drawImage(image, 0, 0, size, size)
    const { data } = ctx.getImageData(0, 0, size, size)

    let minX = size
    let maxX = -1
    let minY = size
    let maxY = -1
    let upperMassX = 0
    let upperCount = 0
    let bodyMassX = 0
    let bodyCount = 0

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4
        const a = data[idx + 3] ?? 0
        if (a < 24) continue
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        bodyMassX += x
        bodyCount++
        if (y < size * 0.45) {
          upperMassX += x
          upperCount++
        }
      }
    }

    if (bodyCount < 16 || maxX <= minX || maxY <= minY) {
      return { visualFacingHint: null, visualPerspectiveHint: null }
    }

    const subjectW = maxX - minX + 1
    const subjectH = maxY - minY + 1
    const visualPerspectiveHint: SequencePerspective | null =
      subjectH / subjectW < 1.0 ? 'topdown' : subjectH / subjectW > 1.25 ? 'side' : null

    const bodyCenterX = bodyMassX / bodyCount
    const upperCenterX = upperCount > 0 ? upperMassX / upperCount : bodyCenterX
    const delta = upperCenterX - bodyCenterX
    const visualFacingHint: SequenceFacing | null =
      Math.abs(delta) > 0.6 ? (delta > 0 ? 'right' : 'left') : null

    return { visualFacingHint, visualPerspectiveHint }
  } catch {
    // Cross-origin tainted canvas or unavailable context falls back cleanly.
    return { visualFacingHint: null, visualPerspectiveHint: null }
  }
}
