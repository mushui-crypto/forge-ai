import type { SequenceDirection, SequencePerspective } from '../../../../src/game/sequence-frame-pipeline.ts'
import type { SequenceSheetAction } from '../../../../src/game/sequence-frame-plan.ts'

const ACTION_TEXT: Record<SequenceSheetAction, string> = {
  idle: 'idle breathing loop, standing in place',
  move: 'walk cycle in place (no forward travel)',
  action: 'attack or primary action loop, returning to the start pose',
}

/**
 * Per-direction view for the fixed 45 degree top-down camera, written as what the viewer can and cannot see.
 * "Right"/"left" always mean screen right/left. Back diagonals never show the face.
 */
const TOPDOWN_DIRECTION_TEXT: Record<SequenceDirection, string> = {
  front: 'fully facing the camera, heading straight down the screen. The face, chest details and the whole front of the outfit are clearly visible; shoulders and arms are left-right symmetric.',
  front_right: 'facing the camera and heading toward the lower right of the screen (three-quarter front view). The face and chest details are clearly visible, and so is the right side of the body (screen right). Arm swing and stride layers read most clearly in this view; it is the reference for head-to-body ratio, outfit structure and where the feet land.',
  right: 'in profile, heading straight to the right of the screen. Only the right side of the body faces the viewer; the face is seen from the side.',
  back_right: 'with the back to the camera, heading toward the upper right of the screen (three-quarter back view). Show the back of the head or the hair ends, the back, and the right side of the body (screen right). The face must NOT be visible: no eyes, no mouth, no front of the face.',
  back: 'fully with the back to the camera, heading straight up the screen. The subject is the back of the head or the hair ends, both shoulders, the whole back of the outfit and any backpack or carried weapon. No facial feature is visible at all; shoulders and arms are left-right symmetric.',
  back_left: 'with the back to the camera, heading toward the upper left of the screen (three-quarter back view). Show the back of the head or the hair ends, the back, and the left side of the body (screen left). The face must NOT be visible: no eyes, no mouth, no front of the face.',
  left: 'in profile, heading straight to the left of the screen. Only the left side of the body faces the viewer; the face is seen from the side.',
  front_left: 'facing the camera and heading toward the lower left of the screen (three-quarter front view). The face and the front of the body are clearly visible, and so is the left side of the body (screen left). Keep held items, bangs and hem on the same side of the body as in the reference; do not flip the design.',
}

const SIDE_DIRECTION_TEXT: Partial<Record<SequenceDirection, string>> = {
  right: 'in profile facing the right edge of the screen.',
  left: 'in profile facing the left edge of the screen. Keep held items and accessories on the same hand and side as in the reference; do not mirror the design.',
}

/** Gait details for the straight vertical directions, where a walk cycle most easily looks like marching in place. */
const VERTICAL_MOVE_TEXT: Partial<Record<SequenceDirection, string>> = {
  back: [
    'Gait seen from behind: the pushing-off foot shows its sole and raised heel; the stepping foot is mostly hidden by the shin and body, only its toe or calf outline shows.',
    'The stepping leg and the standing leg are clearly offset vertically, so it never reads as marching in place or as same-side arm and leg swinging together.',
    'On each footfall the head and shoulders bob up and down by about 1 to 2 percent of the character height, with a very slight side-to-side follow.',
    'Hair ends, hem, cape and carried weapons swing with inertia opposite to the step (when the left foot steps out they swing slightly to the right).',
  ].join(' '),
  front: [
    'Gait seen from the front: arm swing and stride read in clear layers, the stepping foot comes toward the viewer and the pushing-off foot falls behind.',
    'The stepping leg and the standing leg are clearly offset vertically, so it never reads as marching in place or as same-side arm and leg swinging together.',
    'On each footfall the head and shoulders bob up and down by about 1 to 2 percent of the character height, with a very slight side-to-side follow.',
    'Hair ends, hem, cape and carried items swing with inertia opposite to the step.',
  ].join(' '),
}

export function directionInstruction(perspective: SequencePerspective, direction: SequenceDirection) {
  return perspective === 'topdown' ? TOPDOWN_DIRECTION_TEXT[direction] : SIDE_DIRECTION_TEXT[direction] ?? TOPDOWN_DIRECTION_TEXT[direction]
}

/** One image holds the whole action in one direction; the server slices it by transparent gaps, so spacing matters more than grid lines. */
export function promptForSequenceSheet(input: {
  action: SequenceSheetAction
  direction: SequenceDirection
  perspective: SequencePerspective
  frameCount: number
  columns: number
  rows: number
  appearanceHint?: string
  attempt?: number
  /** A second reference image shows the character already drawn facing down-right (2.5D base sheet). */
  withBaseReference?: boolean
  /** Why the previous attempt was rejected, so the redraw fixes that specific problem. */
  retryReason?: 'count' | 'orientation'
}) {
  const camera = input.perspective === 'topdown'
    ? 'Fixed 45 degree top-down orthographic game camera.'
    : 'Pure 2D side-scroller orthographic side view.'
  const retry = input.attempt && input.attempt > 1
    ? input.retryReason === 'orientation'
      ? `Previous attempt faced the wrong way. Every frame must show the character ${directionInstruction(input.perspective, input.direction)}`
      : `Previous attempt did not contain exactly ${input.frameCount} separated characters; draw exactly ${input.frameCount}, clearly apart.`
    : ''
  return [
    `Sprite sheet: exactly ${input.frameCount} frames of the same character, laid out as ${input.columns} columns by ${input.rows} rows, read left to right then top to bottom.`,
    `Animation: ${ACTION_TEXT[input.action]}, frames in playback order forming a seamless loop.`,
    `${camera} Every frame shows the character ${directionInstruction(input.perspective, input.direction)}`,
    input.withBaseReference
      ? 'The first reference image is the character design. The second shows the same character already drawn facing down-right: match its head-to-body ratio, outfit structure, scale and foot baseline exactly.'
      : 'Match the reference character exactly: same design, colors, proportions and outfit.',
    'Full body in every frame. Every direction uses the same character size and the same foot baseline; never shrink the character for distance or depth.',
    input.perspective === 'topdown' && input.direction.startsWith('back') ? 'Keep the back-view proportions and stride rhythm identical across the up, up-right and up-left directions.' : '',
    input.perspective === 'topdown' && input.action === 'move' ? VERTICAL_MOVE_TEXT[input.direction] ?? '' : '',
    'Each character stands alone with wide fully transparent space around it; characters, weapons and effects never touch or overlap another frame.',
    'Fully transparent background. No ground, floor, shadow, border, grid lines, frame numbers, labels or text.',
    input.appearanceHint ? `Character: ${input.appearanceHint.slice(0, 200)}.` : '',
    retry,
  ].filter(Boolean).join(' ')
}

/** Expected look of a direction for the orientation check: whether the face shows and which screen side it heads to. */
export function expectedOrientation(perspective: SequencePerspective, direction: SequenceDirection): { face: 'visible' | 'hidden' | 'any'; horizontal: 'left' | 'right' | 'any' } {
  const horizontal = direction.endsWith('right') ? 'right' : direction.endsWith('left') ? 'left' : 'any'
  if (perspective === 'side' || direction === 'right' || direction === 'left') return { face: 'any', horizontal }
  return { face: direction.startsWith('back') ? 'hidden' : 'visible', horizontal }
}

export const ORIENTATION_PROMPT = [
  'This image is a sprite sheet: several frames of one game character on a white background.',
  'Look at the majority of the frames and answer only with JSON:',
  '{"faceVisible": true|false, "horizontal": "left"|"right"|"none", "summary": "<short English description>"}.',
  'faceVisible: are the eyes or the front of the face visible to the viewer (false when we see the back of the head)?',
  'horizontal: toward which side of the image is the character turned or heading ("none" when it faces straight toward or away from the viewer).',
].join(' ')

export const CHARACTER_PROFILE_PROMPT = [
  'You classify a game character image for sprite animation. Answer only with JSON:',
  '{"perspective": "side"|"topdown", "facing": "left"|"right", "symmetric": true|false, "reason": "<one short sentence>"}.',
  'perspective: "side" for a side-scroller / platformer view, "topdown" for a 45 degree top-down or 2.5D view. Prefer what the project context says about the game; use the image when the context does not say.',
  'facing: toward which side of the image the character faces.',
  'symmetric: true only if a left-right mirrored copy would still be the same character: no weapon or item held in one hand, no accessory, scar, emblem, hairstyle or clothing detail on just one side.',
].join(' ')
