import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'

import {
  buildSequenceFrameGeneratePrompt,
  buildSequenceFrameRemoveBgPrompt,
  buildSpriteSheet,
  normalizeSpriteFrame,
} from '../server/src/modules/workflow-runtime/sequence-frames.ts'
import { validateSequenceFrameInput } from '../server/src/api/business-router.ts'
import { inferCharacterPlayConfig } from '../src/game/character-inference.ts'
import {
  computePlayableCameraFollow,
  extractWorldColliders,
  stepPlayableCharacter,
} from '../src/game/playable-world.ts'
import { canvasObjectInput, canvasObjectView } from '../src/presentation/canvas-mapper.ts'

async function makeSubjectPng(width, height, rect) {
  const subject = await sharp({
    create: { width: rect.width, height: rect.height, channels: 4, background: { r: 230, g: 120, b: 60, alpha: 1 } },
  })
    .png()
    .toBuffer()
  return sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: subject, left: rect.left, top: rect.top }])
    .png()
    .toBuffer()
}

test('sequence frame prompts lock appearance, perspective, and facing', () => {
  const genTopdownLeft = buildSequenceFrameGeneratePrompt({
    action: 'move',
    frameIndex: 2,
    anchorId: 'anchor-hero',
    perspective: 'topdown',
    facing: 'left',
    appearanceHint: 'blue cloak knight',
    styleHint: 'pixel art',
  })
  assert.match(genTopdownLeft, /blue cloak knight/)
  assert.match(genTopdownLeft, /45-degree overhead \/ top-down/i)
  assert.match(genTopdownLeft, /facing LEFT/i)
  assert.match(genTopdownLeft, /pixel art/)

  const rmSideRight = buildSequenceFrameRemoveBgPrompt({
    perspective: 'side',
    facing: 'right',
    appearanceHint: 'red scarf',
  })
  assert.match(rmSideRight, /2D side-view/i)
  assert.match(rmSideRight, /facing right/i)
  assert.match(rmSideRight, /red scarf/)
})

test('normalizeSpriteFrame aligns uneven frames to uniform height and bottom-center pivot', async () => {
  const frameA = await makeSubjectPng(200, 200, { left: 20, top: 10, width: 40, height: 80 })
  const frameB = await makeSubjectPng(200, 200, { left: 100, top: 80, width: 60, height: 100 })

  const normA = await normalizeSpriteFrame(frameA, { targetWidth: 128, targetHeight: 128 })
  const normB = await normalizeSpriteFrame(frameB, { targetWidth: 128, targetHeight: 128 })

  assert.equal(normA.frameWidth, 128)
  assert.equal(normA.frameHeight, 128)
  assert.deepEqual(normA.pivot, normB.pivot)
  assert.equal(normA.contentBounds.y + normA.contentBounds.height, normA.pivot.y)
  assert.equal(normB.contentBounds.y + normB.contentBounds.height, normB.pivot.y)
  assert.equal(normA.contentBounds.height, normB.contentBounds.height)

  const sheet = await buildSpriteSheet(
    [
      { action: 'idle', frames: [normA.bytes, normB.bytes] },
      { action: 'move', frames: [normA.bytes] },
    ],
    { frameWidth: 128, frameHeight: 128 }
  )
  assert.equal(sheet.columns, 2)
  assert.equal(sheet.rows, 2)
  assert.equal(sheet.width, 256)
  assert.equal(sheet.height, 256)
})

test('validateSequenceFrameInput validates consistency options and export-asset payload', () => {
  assert.doesNotThrow(() =>
    validateSequenceFrameInput(
      { assetId: 'hero-1', anchorId: 'anc-1', action: 'idle', frameIndex: 0, perspective: 'topdown', facing: 'left' },
      'generate'
    )
  )
  assert.throws(
    () => validateSequenceFrameInput({ assetId: 'hero-1', anchorId: 'anc-1', action: 'idle', frameIndex: 0, perspective: 'iso' }, 'generate'),
    /Perspective must be side or topdown/
  )
  assert.throws(
    () => validateSequenceFrameInput({ assetId: 'hero-1', anchorId: 'anc-1', action: 'idle', frameIndex: 0, facing: 'up' }, 'generate'),
    /Facing must be left or right/
  )
  assert.doesNotThrow(() =>
    validateSequenceFrameInput({ assetId: 'hero-1', actions: { idle: { frameIds: ['material:m1'] } } }, 'export-asset')
  )
})

test('inferCharacterPlayConfig infers perspective/facing from context and honors manual overrides', () => {
  const topdown = inferCharacterPlayConfig({
    projectContext: '俯视角 45° 像素割草幸存者游戏，主角面朝左',
    layerName: '骑士',
  })
  assert.equal(topdown.perspective, 'topdown')
  assert.equal(topdown.facing, 'left')

  const flipped = inferCharacterPlayConfig({
    projectContext: '横版平台跳跃冒险',
    flippedX: true,
  })
  assert.equal(flipped.perspective, 'side')
  assert.equal(flipped.facing, 'left')

  const manual = inferCharacterPlayConfig({
    projectContext: '俯视角游戏',
    persistedPerspective: 'side',
    persistedFacing: 'right',
    flippedX: true,
  })
  assert.equal(manual.perspective, 'side')
  assert.equal(manual.facing, 'right')
  assert.equal(manual.perspectiveSource, 'manual')
  assert.equal(manual.facingSource, 'manual')
})

test('playable-world physics handles side-view gravity/platforming, topdown 4-way collision, background exclusion, and camera follow', () => {
  const colliders = extractWorldColliders(
    [
      { id: 'hero', x: 100, y: 100, width: 40, height: 60 },
      { id: 'bg', x: 0, y: 0, width: 1000, height: 800, collisionMode: 'background' },
      { id: 'floor', x: 0, y: 200, width: 500, height: 40, collisionMode: 'solid' },
      { id: 'wall', x: 200, y: 100, width: 40, height: 100 },
      { id: 'hidden-box', x: 140, y: 120, width: 20, height: 20, hidden: true },
    ],
    'hero'
  )
  assert.deepEqual(
    colliders.map(c => c.id),
    ['floor', 'wall']
  )

  // Side-view: fall onto floor & stop at wall
  let state = {
    x: 100,
    y: 120,
    width: 40,
    height: 60,
    vx: 0,
    vy: 0,
    grounded: false,
    facing: 'right',
    action: 'idle',
    actionTimer: 0,
  }
  for (let i = 0; i < 30; i++) {
    state = stepPlayableCharacter(
      state,
      { left: false, right: true, up: false, down: false, jump: false, action: false },
      colliders,
      { perspective: 'side', dt: 0.016 }
    )
  }
  assert.equal(state.grounded, true)
  assert.equal(state.y, 200 - 60)
  assert.ok(state.x <= 200 - 40, 'Hero must stop at wall')

  // Top-down: 4-way movement blocked by wall, background ignored
  let td = {
    x: 150,
    y: 120,
    width: 40,
    height: 40,
    vx: 0,
    vy: 0,
    grounded: true,
    facing: 'right',
    action: 'idle',
    actionTimer: 0,
  }
  for (let i = 0; i < 20; i++) {
    td = stepPlayableCharacter(
      td,
      { left: false, right: true, up: true, down: false, jump: false, action: false },
      colliders,
      { perspective: 'topdown', dt: 0.016 }
    )
  }
  assert.ok(td.x <= 200 - 40, 'Top-down hero must not penetrate wall')
  assert.ok(td.y < 120, 'Top-down hero moves freely upward')

  // Camera follow triggers when hero exits viewport margin
  const follow = computePlayableCameraFollow({
    heroX: 1200,
    heroY: 200,
    heroWidth: 40,
    heroHeight: 60,
    cameraX: 0,
    cameraY: 0,
    zoom: 100,
    viewportWidth: 800,
    viewportHeight: 600,
    dt: 0.016,
  })
  assert.ok(follow && follow.x < 0, 'Camera should pan left to follow hero moving right')
})

test('canvas-mapper persists playPerspective, playFacing, collisionMode, and sequenceFrames', () => {
  const view = canvasObjectView({
    id: 'obj-1',
    projectId: 'proj-1',
    documentId: 'doc-1',
    revision: 1,
    kind: 'reference',
    position: { x: 10, y: 20 },
    size: { width: 64, height: 64 },
    content: {
      name: '主角',
      caption: '',
      opacity: 100,
      playPerspective: 'topdown',
      playFacing: 'left',
      collisionMode: 'background',
      sequenceFrames: {
        anchorId: 'anc-1',
        perspective: 'topdown',
        facing: 'left',
        frameWidth: 128,
        frameHeight: 128,
        pivot: { x: 64, y: 123 },
        actions: { idle: { frameIds: ['material:m1'], frameCount: 1 } },
        updatedAt: '2026-12-04T00:00:00.000Z',
      },
    },
    references: [],
    source: { kind: 'manual' },
  })
  assert.equal(view.playPerspective, 'topdown')
  assert.equal(view.playFacing, 'left')
  assert.equal(view.collisionMode, 'background')
  assert.equal(view.sequenceFrames?.pivot.y, 123)

  const roundTrip = canvasObjectInput(view)
  const content = roundTrip.content
  assert.equal(content.playPerspective, 'topdown')
  assert.equal(content.playFacing, 'left')
  assert.equal(content.collisionMode, 'background')
  assert.ok(content.sequenceFrames)
})
