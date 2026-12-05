import test from 'node:test'
import assert from 'node:assert/strict'

import {
  computeSpriteSheetLayout,
  createSequenceFrameJob,
  isSequenceFramesComplete,
  runSequenceFrameJob,
} from '../src/game/sequence-frame-pipeline.ts'
import sharp from 'sharp'
import { normalizeSequenceFrame, promptForSequenceFrame } from '../server/src/modules/workflow-runtime/sequence-frames.ts'
import { inferCharacterPlayConfig } from '../src/game/character-inference.ts'
import {
  computePlayableCameraFollow,
  extractWorldColliders,
  stepPlayableCharacter,
} from '../src/game/playable-world.ts'
import { canvasObjectInput, canvasObjectView } from '../src/presentation/canvas-mapper.ts'

test('sequence frame pipeline propagates perspective, facing, appearanceHint, referenceMaterialId, and pivot metadata', async () => {
  const job = createSequenceFrameJob({
    id: 'seq-hero',
    assetId: 'hero-1',
    kind: 'character',
    anchorId: 'anc-1',
    perspective: 'topdown',
    facing: 'left',
    appearanceHint: 'blue cloak knight',
    referenceMaterialId: 'mat-ref',
    frameCounts: { idle: 1, move: 1, action: 1 },
  })
  const producedCalls = []
  const removeCalls = []
  const done = await runSequenceFrameJob(job, {
    frameWidth: 128,
    frameHeight: 128,
    produce: async input => {
      producedCalls.push(input)
      return { assetRef: `raw-${input.action}-${input.frameIndex}` }
    },
    removeBackground: async (assetRef, meta) => {
      removeCalls.push({ assetRef, meta })
      return {
        assetRef: `norm-${assetRef}`,
        frameWidth: 128,
        frameHeight: 128,
        pivot: { x: 64, y: 123 },
      }
    },
  })

  assert.equal(done.status, 'succeeded')
  assert.equal(producedCalls[0].perspective, 'topdown')
  assert.equal(producedCalls[0].facing, 'left')
  assert.equal(producedCalls[0].referenceMaterialId, 'mat-ref')
  assert.equal(removeCalls[0].meta.perspective, 'topdown')
  assert.deepEqual(done.spec?.pivot, { x: 64, y: 123 })
  assert.equal(done.spec?.perspective, 'topdown')
  assert.equal(done.spec?.facing, 'left')
  assert.equal(
    isSequenceFramesComplete({
      anchorId: 'anc-1',
      perspective: 'topdown',
      facing: 'left',
      frameWidth: 128,
      frameHeight: 128,
      pivot: { x: 64, y: 123 },
      actions: done.spec.actions,
      updatedAt: '2026-12-04T00:00:00.000Z',
    }),
    true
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

test('sequence frame normalization trims transparent margins and anchors the subject to the shared foot baseline', async () => {
  const source = await sharp({
    create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: { create: { width: 20, height: 30, channels: 4, background: { r: 255, g: 90, b: 40, alpha: 1 } } }, left: 40, top: 10 }])
    .png()
    .toBuffer()
  const result = await normalizeSequenceFrame(source, 64, 64)
  const { data, info } = await sharp(result.bytes).raw().toBuffer({ resolveWithObject: true })
  let minY = info.height
  let maxY = -1
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (data[(y * info.width + x) * info.channels + 3] > 0) {
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
  }
  assert.equal(minY, 0)
  assert.equal(maxY, 63)
  assert.deepEqual(result.pivot, { x: 32, y: 61 })
})

test('sequence frame prompts require a shared camera, scale, and foot baseline', () => {
  const prompt = promptForSequenceFrame({ action: 'move', frameIndex: 2, anchorId: 'anchor-1', perspective: 'side', facing: 'left' })
  assert.match(prompt, /same camera, scale, proportions/i)
  assert.match(prompt, /same bottom baseline/i)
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

test('computeSpriteSheetLayout computes rows, columns, sheet dimensions, and cell coordinates', () => {
  const layout = computeSpriteSheetLayout({
    frameWidth: 128,
    frameHeight: 128,
    actions: {
      idle: { frameIds: ['m1', 'm2'], frameCount: 2 },
      move: { frameIds: ['m3', 'm4', 'm5', 'm6'], frameCount: 4 },
      action: { frameIds: ['m7', 'm8', 'm9'], frameCount: 3 },
    },
  })
  assert.equal(layout.rows, 3)
  assert.equal(layout.columns, 4)
  assert.equal(layout.sheetWidth, 512)
  assert.equal(layout.sheetHeight, 384)
  assert.equal(layout.totalFrames, 9)
  assert.equal(layout.entries[1].action, 'move')
  assert.equal(layout.entries[1].frames[2].x, 256)
  assert.equal(layout.entries[1].frames[2].y, 128)
})
