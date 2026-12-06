import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { sliceSequenceSheet, mirrorFrame, SheetSliceError } from '../server/src/modules/sequence-frames/slicer.ts'
import {
  buildSequenceJobResult,
  computeSequenceJobProgress,
  countGeneratedSheets,
  describeSequenceJobProgress,
  planSequenceSheets,
  sequenceMirrorSource,
  sequenceSeedFromFrames,
  shouldApplySequenceJob,
} from '../src/game/sequence-frame-plan.ts'
import { canvasObjectInput, canvasObjectView } from '../src/presentation/canvas-mapper.ts'
import { selectSequenceDirection } from '../src/game/sequence-frame-pipeline.ts'

const svg = (width, height, body, background = '') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${background}${body}</svg>`)

/** A stick figure whose feet sit at `footY`, with its body optionally leaning by `lean` px and an optional detached sword above the head. */
function figure(cx, footY, { lean = 0, sword = false, tall = 300 } = {}) {
  const top = footY - tall
  return [
    `<circle cx="${cx + lean}" cy="${top + 40}" r="36" fill="#d33"/>`,
    `<rect x="${cx - 30 + lean}" y="${top + 76}" width="60" height="${tall - 140}" fill="#36c"/>`,
    `<rect x="${cx - 34}" y="${footY - 64}" width="24" height="64" fill="#222"/>`,
    `<rect x="${cx + 10}" y="${footY - 64}" width="24" height="64" fill="#222"/>`,
    sword ? `<rect x="${cx + lean - 6}" y="${top - 60}" width="12" height="40" fill="#ccc"/>` : '',
  ].join('')
}

async function sheet(count, options = {}) {
  const columns = count === 4 ? 2 : 3
  const width = columns * 512
  const height = Math.ceil(count / columns) * 512
  let body = ''
  for (let index = 0; index < count; index++) {
    const col = index % columns
    const row = Math.floor(index / columns)
    // Characters are deliberately off-centre and at different heights inside their cell: slicing must not rely on grid lines.
    body += figure(col * 512 + 230 + index * 9, row * 512 + 430 - (index % 2) * 25, { lean: (index % 3) * 12, sword: options.swordAt === index, tall: 300 + (index % 2) * 20 })
  }
  if (options.extra) body += figure(width - 60, height - 30, { tall: 120 })
  return sharp(svg(width, height, body, options.background ? `<rect width="100%" height="100%" fill="${options.background}"/>` : '')).png().toBuffer()
}

async function opaqueBounds(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let minX = info.width, maxX = -1, maxY = -1, minY = info.height
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] > 8) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  return { width: info.width, height: info.height, minX, maxX, minY, maxY }
}

test('sheet slicer finds every character by connected regions and aligns feet on one baseline', async () => {
  const result = await sliceSequenceSheet(await sheet(6), 6)
  assert.equal(result.frames.length, 6)
  // Frames keep the drawn resolution (one ~512px cell) instead of being shrunk to 128px.
  assert.deepEqual(result.pivot, { x: 256, y: 492 })
  const bounds = await Promise.all(result.frames.map(opaqueBounds))
  for (const box of bounds) {
    assert.equal(box.width, 512)
    assert.equal(box.height, 512)
    assert.ok(Math.abs(box.maxY - 491) <= 1, `foot baseline ${box.maxY}`)
    assert.ok(box.minX >= 0 && box.maxX <= 511)
  }
  // The tallest character fills the frame height as before, now with about 450 rows of detail instead of about 110.
  assert.ok(Math.max(...bounds.map(box => box.maxY - box.minY)) > 420)
  // Same scale across the action: the taller odd frames stay taller than the even ones.
  assert.ok(bounds[1].maxY - bounds[1].minY > bounds[0].maxY - bounds[0].minY)
})

test('sheet slicer keeps reading order when rows are uneven and merges detached pieces into their character', async () => {
  const result = await sliceSequenceSheet(await sheet(6, { swordAt: 2 }), 6)
  assert.equal(result.found, 6)
  const third = await opaqueBounds(result.frames[2])
  const first = await opaqueBounds(result.frames[0])
  // The sword sits above the head, so the third frame is the tallest one in the sheet.
  assert.ok(third.maxY - third.minY > first.maxY - first.minY)
})

test('sheet slicer reports a count mismatch so the sheet can be redrawn', async () => {
  await assert.rejects(sliceSequenceSheet(await sheet(4), 6), error => error instanceof SheetSliceError && error.code === 'COUNT_MISMATCH' && error.found === 4)
  await assert.rejects(sliceSequenceSheet(await sheet(4, { extra: true }), 4), error => error instanceof SheetSliceError && error.code === 'COUNT_MISMATCH' && error.found === 5)
})

test('sheet slicer keys out a flat background and rejects busy opaque images', async () => {
  const keyed = await sliceSequenceSheet(await sheet(4, { background: '#ffffff' }), 4)
  assert.equal(keyed.frames.length, 4)
  const noisy = await sharp({ create: { width: 256, height: 256, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).png().toBuffer()
  await assert.rejects(sliceSequenceSheet(noisy, 4), error => error instanceof SheetSliceError && error.code === 'NOT_TRANSPARENT')
})

test('mirrored frames are horizontal flips that keep the foot pivot', async () => {
  const [frame] = (await sliceSequenceSheet(await sheet(4), 4)).frames
  const source = await opaqueBounds(frame)
  const mirrored = await opaqueBounds(await mirrorFrame(frame))
  assert.equal(mirrored.maxY, source.maxY)
  assert.equal(mirrored.minX, 511 - source.maxX)
  assert.equal(mirrored.maxX, 511 - source.minX)
})

test('mirror mapping draws only right-facing directions', () => {
  assert.equal(sequenceMirrorSource('left'), 'right')
  assert.equal(sequenceMirrorSource('back_left'), 'back_right')
  assert.equal(sequenceMirrorSource('front_left'), 'front_right')
  assert.equal(sequenceMirrorSource('front'), undefined)
  const side = planSequenceSheets('side')
  assert.deepEqual([...new Set(side.map(sheet => sheet.direction))], ['right', 'left'])
  assert.equal(countGeneratedSheets('side'), 3)
  assert.ok(side.filter(sheet => sheet.direction === 'left').every(sheet => sheet.mirrorOf === 'right'))
  const topdown = planSequenceSheets('topdown')
  assert.equal(topdown.length, 24)
  assert.equal(countGeneratedSheets('topdown'), 15)
  assert.deepEqual([...new Set(topdown.filter(sheet => !sheet.mirrorOf).map(sheet => sheet.direction))], ['front', 'front_right', 'right', 'back_right', 'back'])
  assert.deepEqual(topdown.find(sheet => sheet.action === 'move'), { direction: 'front', action: 'move', frameCount: 6, columns: 3, rows: 2, size: '1536x1024', mirrorOf: null, position: 1 })
  assert.equal(topdown.find(sheet => sheet.action === 'idle').size, '1024x1024')
})

test('side-view playback picks the mirrored left frames when facing left', () => {
  assert.equal(selectSequenceDirection({ directions: ['right', 'left'], perspective: 'side', facing: 'left' }), 'left')
  assert.equal(selectSequenceDirection({ directions: ['right', 'left'], perspective: 'side', facing: 'right' }), 'right')
  assert.equal(selectSequenceDirection({ directions: ['front'], perspective: 'side', facing: 'left' }), 'front')
})

const sheetView = (direction, action, state, extra = {}) => ({ direction, action, frameCount: action === 'idle' ? 4 : 6, state, attempts: 0, mirrorOf: null, frameRefs: [], error: null, startedAt: null, finishedAt: null, ...extra })

test('progress counts drawn sheets, estimates time from finished ones and names the current sheet', () => {
  const now = '2026-12-05T10:10:00.000Z'
  const job = {
    state: 'running',
    now,
    sheets: [
      sheetView('front', 'idle', 'succeeded', { startedAt: '2026-12-05T10:00:00.000Z', finishedAt: '2026-12-05T10:01:40.000Z', frameRefs: ['a', 'b', 'c', 'd'] }),
      sheetView('front', 'move', 'running', { startedAt: '2026-12-05T10:09:10.000Z' }),
      sheetView('front', 'action', 'pending'),
      sheetView('right', 'idle', 'pending'),
      sheetView('left', 'idle', 'pending', { mirrorOf: 'right' }),
    ],
  }
  const progress = computeSequenceJobProgress(job)
  assert.equal(progress.total, 4)
  assert.equal(progress.completed, 1)
  assert.deepEqual(progress.current, { direction: 'front', action: 'move', frameCount: 6 })
  // 1 done + 50s of an expected 100s on the running sheet = 1.5 / 4.
  assert.equal(progress.percent, 37)
  // 50s left on the running sheet plus two pending sheets of 100s spread over three lanes.
  assert.equal(progress.remainingSeconds, 100)
  assert.equal(describeSequenceJobProgress(job).text, '移动 · 正面 · 已完成 1/4 · 37% · 约 2 分钟')
  assert.equal(computeSequenceJobProgress({ ...job, state: 'succeeded', sheets: job.sheets.map(sheet => ({ ...sheet, state: 'succeeded' })) }).percent, 100)
  assert.equal(computeSequenceJobProgress({ state: 'queued', now, sheets: [sheetView('right', 'idle', 'pending')] }).remainingSeconds, 120)
})

test('job result keeps completed directions in canvas format', () => {
  const result = buildSequenceJobResult({
    id: 'job-1', anchorId: 'anchor', perspective: 'side', facing: 'right', directions: ['right', 'left'], frameSize: 128,
    sheets: [sheetView('right', 'idle', 'succeeded', { frameRefs: ['material:a', 'material:b'] }), sheetView('left', 'idle', 'succeeded', { mirrorOf: 'right', frameRefs: ['material:c', 'material:d'] }), sheetView('right', 'move', 'failed')],
  }, '2026-12-05T00:00:00.000Z')
  assert.deepEqual(result.directions, ['right', 'left'])
  assert.deepEqual(result.actions['left:idle'], { frameIds: ['material:c', 'material:d'], frameCount: 2 })
  assert.equal(result.actions['right:move'], undefined)
  assert.equal(result.mode, '2d')
  assert.equal(result.jobId, 'job-1')
  // Jobs from before full-resolution output keep describing their 128px frames.
  assert.deepEqual(result.pivot, { x: 64, y: 123 })
  assert.equal(result.frameWidth, 128)
  const current = buildSequenceJobResult({ id: 'job-2', anchorId: 'anchor', perspective: 'side', facing: 'right', directions: ['right'], frameSize: 512,
    sheets: [sheetView('right', 'idle', 'succeeded', { frameRefs: ['material:a'] })] }, '2026-12-05T00:00:00.000Z')
  assert.equal(current.frameWidth, 512)
  assert.deepEqual(current.pivot, { x: 256, y: 492 })
})

const frames = (jobId, keys) => ({ anchorId: 'a', perspective: 'side', facing: 'right', frameWidth: 128, frameHeight: 128, pivot: { x: 64, y: 123 }, directions: ['right', 'left'],
  actions: Object.fromEntries(keys.map(key => [key, { frameIds: [`material:${key.replace(':', '-')}`], frameCount: 1 }])), ...(jobId ? { jobId } : {}), updatedAt: '2026-12-05T00:00:00.000Z' })
const ALL = ['right:idle', 'right:move', 'right:action', 'left:idle', 'left:move', 'left:action']

test('server results replace canvas frames only when they add something and never half-replace a complete set', () => {
  const partial = { id: 'new', state: 'running', result: frames('new', ['right:idle', 'left:idle']) }
  assert.equal(shouldApplySequenceJob(undefined, partial), true)
  assert.equal(shouldApplySequenceJob(frames('old', ALL), partial), false)
  assert.equal(shouldApplySequenceJob(frames('old', ALL), { ...partial, state: 'failed' }), false)
  assert.equal(shouldApplySequenceJob(frames('old', ALL), { id: 'new', state: 'succeeded', result: frames('new', ALL) }), true)
  assert.equal(shouldApplySequenceJob(frames('new', ['right:idle', 'left:idle']), partial), false)
  assert.equal(shouldApplySequenceJob(frames('new', ['right:idle']), partial), true)
  assert.equal(shouldApplySequenceJob(frames('new', ALL), { id: 'new', state: 'queued', result: null }), false)
  assert.deepEqual(sequenceSeedFromFrames({ ...frames(null, ['right:idle']), actions: { 'right:idle': { frameIds: ['material:x', 'blob:y'], frameCount: 2 }, idle: { frameIds: ['material:z'], frameCount: 1 } } }), { 'right:idle': ['material:x'] })
})

test('canvas objects keep job id and direction list through save and reload', () => {
  const saved = frames('job-7', ['right:idle', 'left:idle'])
  const domain = canvasObjectInput({ id: 'hero', name: 'Hero', caption: '', group: 'concept', x: 0, y: 0, width: 10, height: 10, opacity: 100, sequenceFrames: saved }, 'project', 'doc')
  const view = canvasObjectView({ ...domain, revision: 1, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z' })
  assert.equal(view.sequenceFrames.jobId, 'job-7')
  assert.deepEqual(view.sequenceFrames.directions, ['right', 'left'])
  // Older saves without a direction list still recover it from the action keys.
  const legacy = canvasObjectView({ ...domain, content: { ...domain.content, sequenceFrames: { ...saved, directions: undefined } }, revision: 1, createdAt: '', updatedAt: '' })
  assert.deepEqual(legacy.sequenceFrames.directions, ['right', 'left'])
})
