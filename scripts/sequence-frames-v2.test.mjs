import test from 'node:test'
import assert from 'node:assert/strict'
import {
  countGeneratedSheets,
  describeSequencePlan,
  estimateSequenceJobSeconds,
  isPixelArtStyle,
  latestJobsByAsset,
  pickSequenceJob,
  planSequenceSheets,
  sequenceMirrorSource,
} from '../src/game/sequence-frame-plan.ts'
import { computeSpriteSheetLayout, isSequenceFramesComplete } from '../src/game/sequence-frame-pipeline.ts'
import { inferCharacterPlayConfig } from '../src/game/character-inference.ts'
import { expectedOrientation, promptForSequenceSheet } from '../server/src/modules/sequence-frames/prompt.ts'
import { orientationMismatch, parseJsonObject } from '../server/src/modules/sequence-frames/vision.ts'

test('sheet count follows perspective and whether the character can be mirrored', () => {
  assert.equal(countGeneratedSheets('side'), 3)
  assert.equal(countGeneratedSheets('side', false), 6)
  assert.equal(countGeneratedSheets('topdown'), 15)
  assert.equal(countGeneratedSheets('topdown', false), 24)
  assert.ok(planSequenceSheets('topdown', false).every(sheet => sheet.mirrorOf === null))
  assert.equal(sequenceMirrorSource('back_left', false), undefined)
  assert.equal(sequenceMirrorSource('back_left'), 'back_right')
})

test('the plan line states perspective, images and time before generating', () => {
  assert.equal(describeSequencePlan('side'), '横版 · 将生成 3 张图 · 约 2 分钟')
  assert.equal(describeSequencePlan('side', false), '横版 · 将生成 6 张图 · 约 4 分钟')
  // 2.5D draws the down-right base sheet first, then the rest four at a time.
  assert.equal(estimateSequenceJobSeconds('topdown'), 600)
  assert.equal(describeSequencePlan('topdown'), '俯视角 · 8 方向 · 将生成 15 张图 · 约 10 分钟')
  assert.equal(describeSequencePlan('topdown', false), '俯视角 · 8 方向 · 将生成 24 张图 · 约 14 分钟')
})

const frames = (perspective, directions) => ({
  anchorId: 'a', perspective, facing: 'right', frameWidth: 512, frameHeight: 512, pivot: { x: 256, y: 492 }, directions,
  actions: Object.fromEntries(directions.flatMap(direction => ['idle', 'move', 'action'].map(action => [`${direction}:${action}`, { frameIds: [`material:${direction}-${action}`], frameCount: 1 }]))),
})
const TOPDOWN = ['front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left']

test('completeness is checked against the perspective being played, not the frames themselves', () => {
  const side = frames('side', ['right', 'left'])
  assert.equal(isSequenceFramesComplete(side), true)
  assert.equal(isSequenceFramesComplete(side, 'side'), true)
  // Side frames generated earlier must not be played as top-down.
  assert.equal(isSequenceFramesComplete(side, 'topdown'), false)
  assert.equal(isSequenceFramesComplete(frames('topdown', ['front', 'right', 'back', 'left']), 'topdown'), false)
  assert.equal(isSequenceFramesComplete(frames('topdown', TOPDOWN), 'topdown'), true)
  // Legacy single-direction side art still plays (it is flipped at play time).
  assert.equal(isSequenceFramesComplete({ ...frames('side', ['right']), directions: undefined, direction: 'right' }, 'side'), true)
})

const job = (id, perspective, state, result, createdAt = '2026-12-06T00:00:00.000Z') => ({ id, assetId: 'hero', perspective, state, result, createdAt })

test('playing again reuses finished server frames, continues stopped ones and never redraws a complete set', () => {
  const side = frames('side', ['right', 'left'])
  // Finished on the server but never written back to the canvas: reuse it.
  assert.deepEqual(pickSequenceJob([job('a', 'side', 'succeeded', side)], 'side'), { kind: 'reuse', job: job('a', 'side', 'succeeded', side) })
  // A later failed full rerun does not hide the older complete set.
  const picked = pickSequenceJob([job('b', 'side', 'failed', null, '2026-12-06T01:00:00.000Z'), job('a', 'side', 'succeeded', side)], 'side')
  assert.equal(picked.kind, 'reuse')
  assert.equal(picked.job.id, 'a')
  assert.equal(pickSequenceJob([job('c', 'side', 'cancelled', { ...side, actions: { 'right:idle': side.actions['right:idle'] } })], 'side').kind, 'resume')
  assert.equal(pickSequenceJob([job('d', 'side', 'running', null)], 'side').kind, 'watch')
  // Frames of the other perspective are kept for switching back but never used for this one.
  assert.equal(pickSequenceJob([job('a', 'side', 'succeeded', side)], 'topdown'), null)
  const latest = latestJobsByAsset([job('a', 'side', 'succeeded', side), job('t', 'topdown', 'running', null, '2026-12-06T02:00:00.000Z')], () => 'side')
  assert.equal(latest.hero.id, 'a')
})

test('local hints follow the project perspective once it is decided', () => {
  const base = { projectContext: '俯视角 地牢', layerName: 'hero', width: 100, height: 200 }
  assert.equal(inferCharacterPlayConfig(base).perspective, 'topdown')
  // The project perspective (model or user) is passed as the remembered value and wins over keywords.
  assert.equal(inferCharacterPlayConfig({ ...base, persistedPerspective: 'side' }).perspective, 'side')
})

test('direction prompts say what can and cannot be seen', () => {
  const sheet = (direction, extra = {}) => promptForSequenceSheet({ action: 'move', direction, perspective: 'topdown', frameCount: 6, columns: 3, rows: 2, ...extra })
  assert.match(sheet('back_right'), /back of the head or the hair ends, the back, and the right side of the body.*face must NOT be visible/)
  assert.match(sheet('back_left'), /left side of the body.*face must NOT be visible/)
  assert.match(sheet('back_left'), /identical across the up, up-right and up-left directions/)
  assert.match(sheet('front_right'), /face and chest details are clearly visible.*reference for head-to-body ratio, outfit structure and where the feet land/)
  assert.match(sheet('front_left'), /do not flip the design/)
  assert.match(sheet('back'), /No facial feature is visible at all.*sole and raised heel.*1 to 2 percent of the character height.*opposite to the step/)
  assert.match(sheet('front'), /face, chest details.*Gait seen from the front/)
  assert.match(sheet('back'), /in place \(no forward travel\)/)
  assert.match(sheet('right'), /same character size and the same foot baseline; never shrink the character for distance/)
  assert.doesNotMatch(sheet('back', { action: 'idle' }), /Gait seen from behind/)
  assert.match(sheet('back_right', { withBaseReference: true }), /second shows the same character already drawn facing down-right/)
  assert.match(sheet('back_right', { attempt: 2, retryReason: 'orientation' }), /Previous attempt faced the wrong way/)
  assert.match(promptForSequenceSheet({ action: 'idle', direction: 'left', perspective: 'side', frameCount: 4, columns: 2, rows: 2 }), /profile facing the left edge.*do not mirror the design/)
})

test('orientation check rejects a face on a back view and the wrong side, and ignores unusable answers', () => {
  assert.deepEqual(expectedOrientation('topdown', 'back_right'), { face: 'hidden', horizontal: 'right' })
  assert.deepEqual(expectedOrientation('side', 'left'), { face: 'any', horizontal: 'left' })
  assert.match(orientationMismatch({ faceVisible: true, horizontal: 'right' }, 'topdown', 'back_right'), /朝向不符：应为右上背身，画出来露出了脸/)
  assert.match(orientationMismatch({ faceVisible: true, horizontal: 'right' }, 'topdown', 'front_left'), /朝向右侧/)
  assert.match(orientationMismatch({ faceVisible: true, horizontal: 'none' }, 'topdown', 'back'), /露出了脸/)
  assert.equal(orientationMismatch({ faceVisible: false, horizontal: 'right' }, 'topdown', 'back_right'), null)
  assert.equal(orientationMismatch({ faceVisible: true, horizontal: 'left' }, 'side', 'left'), null)
  assert.equal(orientationMismatch(null, 'topdown', 'back_right'), null)
  assert.deepEqual(parseJsonObject('```json\n{"faceVisible": false}\n```'), { faceVisible: false })
  assert.equal(parseJsonObject('no json'), null)
})

test('full-resolution sprite sheets shrink their cells to fit export and browser canvas limits', () => {
  const topdown = frames('topdown', TOPDOWN)
  for (const key of Object.keys(topdown.actions)) topdown.actions[key] = { frameIds: Array.from({ length: 6 }, (_, index) => `material:${key}-${index}`), frameCount: 6 }
  const layout = computeSpriteSheetLayout(topdown, ['idle', 'move', 'action'])
  assert.equal(layout.rows, 24)
  assert.ok(layout.sheetHeight <= 8192 && layout.sheetWidth <= 8192 && layout.sheetWidth * layout.sheetHeight <= 16_777_216)
  assert.equal(layout.entries[1].frames[1].x, layout.frameWidth)
  const side = computeSpriteSheetLayout(frames('side', ['right', 'left']))
  assert.equal(side.frameWidth, 512)
  // Legacy 128px frames keep their size.
  assert.equal(computeSpriteSheetLayout({ ...frames('side', ['right']), frameWidth: 128, frameHeight: 128 }).frameWidth, 128)
})

test('pixel-art projects are detected from the project style', () => {
  assert.equal(isPixelArtStyle('像素风', '俯视角'), true)
  assert.equal(isPixelArtStyle('16-bit Pixel art'), true)
  assert.equal(isPixelArtStyle('手绘暗黑', undefined), false)
})
