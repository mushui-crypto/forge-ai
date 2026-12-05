import type { SequenceDirection, SequencePerspective } from '../../../../src/game/sequence-frame-pipeline.ts'
import type { SequenceSheetAction } from '../../../../src/game/sequence-frame-plan.ts'

const ACTION_TEXT: Record<SequenceSheetAction, string> = {
  idle: 'idle breathing loop, standing in place',
  move: 'walk cycle in place (no forward travel)',
  action: 'attack or primary action loop, returning to the start pose',
}

const DIRECTION_TEXT: Record<SequenceDirection, string> = {
  front: 'facing the camera (moving down the screen)',
  front_right: 'facing down-right, three-quarter front view',
  right: 'facing right, profile',
  back_right: 'facing up-right, three-quarter back view',
  back: 'facing away from the camera (moving up the screen)',
  back_left: 'facing up-left, three-quarter back view',
  left: 'facing left, profile',
  front_left: 'facing down-left, three-quarter front view',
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
}) {
  const camera = input.perspective === 'topdown'
    ? 'Fixed 45 degree top-down orthographic game camera.'
    : 'Pure 2D side-scroller orthographic side view.'
  return [
    `Sprite sheet: exactly ${input.frameCount} frames of the same character, laid out as ${input.columns} columns by ${input.rows} rows, read left to right then top to bottom.`,
    `Animation: ${ACTION_TEXT[input.action]}, frames in playback order forming a seamless loop.`,
    `Every frame shows the character ${DIRECTION_TEXT[input.direction]}. ${camera}`,
    'Match the reference character exactly: same design, colors, proportions and outfit. Full body in every frame, same scale, feet on the same baseline.',
    'Each character stands alone with wide fully transparent space around it; characters, weapons and effects never touch or overlap another frame.',
    'Fully transparent background. No ground, floor, shadow, border, grid lines, frame numbers, labels or text.',
    input.appearanceHint ? `Character: ${input.appearanceHint.slice(0, 200)}.` : '',
    input.attempt && input.attempt > 1 ? `Previous attempt did not contain exactly ${input.frameCount} separated characters; draw exactly ${input.frameCount}, clearly apart.` : '',
  ].filter(Boolean).join(' ')
}
