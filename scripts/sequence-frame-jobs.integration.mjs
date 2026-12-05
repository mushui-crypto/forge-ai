import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { createPostgresPool, migratePostgres, createPostgresRepositories } from '../server/src/persistence/postgres.ts'
import { cancelSequenceJob, createSequenceJob, listSequenceJobs, readSequenceJob, resumeSequenceJob, SequenceFrameJobRunner } from '../server/src/modules/sequence-frames/jobs.ts'
import { inferSequenceViewpoint, readProjectViewpoint, saveProjectViewpoint } from '../server/src/modules/sequence-frames/profiles.ts'

const svg = (width, height, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`)
const figure = (cx, footY) => `<circle cx="${cx}" cy="${footY - 260}" r="36" fill="#d33"/><rect x="${cx - 30}" y="${footY - 224}" width="60" height="160" fill="#36c"/><rect x="${cx - 34}" y="${footY - 64}" width="24" height="64" fill="#222"/><rect x="${cx + 10}" y="${footY - 64}" width="24" height="64" fill="#222"/>`
async function sheetPng(size, count) {
  const [width, height] = size.split('x').map(Number)
  const columns = width / 512
  let body = ''
  for (let index = 0; index < count; index++) body += figure((index % columns) * 512 + 256, Math.floor(index / columns) * 512 + 440)
  return sharp(svg(width, height, body)).png().toBuffer()
}

function fakeStorage() {
  const objects = new Map()
  let next = 0
  return {
    objects,
    committed: new Set(),
    async readImage(_client, _projectId, materialId) {
      if (materialId === 'reference') return { bytes: new Uint8Array([1]), mediaType: 'image/png' }
      if (objects.has(materialId)) return { bytes: objects.get(materialId).bytes, mediaType: 'image/png' }
      throw new Error('unexpected reference')
    },
    async saveGenerated(_client, input) {
      const materialId = `m${++next}`
      objects.set(materialId, input)
      return { materialId }
    },
    async markGeneratedCommitted(_projectId, materialId) { this.committed.add(materialId) },
  }
}

/** Runs the worker until no sheet can be claimed. */
async function drain(runner) {
  for (let round = 0; round < 50; round++) {
    const claimed = await runner.runOnce()
    await runner.waitForIdle()
    if (!claimed) return
  }
  throw new Error('runner did not settle')
}

async function setup(t) {
  if (!process.env.DATABASE_URL_TEST) process.loadEnvFile(new URL('../.env.postgres', import.meta.url))
  const url = new URL(process.env.DATABASE_URL_TEST)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === '54330', 'Only the isolated local test cluster is accepted')
  const admin = createPostgresPool(url.href, { max: 1 })
  const name = `forge_sequence_jobs_${randomUUID().replaceAll('-', '')}`
  let pool
  t.after(async () => {
    await pool?.end()
    try { await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`) } finally { await admin.end() }
  })
  await admin.query(`CREATE DATABASE "${name}"`)
  url.pathname = `/${name}`
  pool = createPostgresPool(url.href, { max: 8 })
  await migratePostgres(pool)
  const projectId = randomUUID()
  const at = new Date().toISOString()
  await createPostgresRepositories(pool).projects.save({ id: projectId, name: 'Sequence jobs', currentContextId: randomUUID(), currentGameSpecId: null, revision: 1, createdAt: at, updatedAt: at })
  return { pool, projectId }
}

const baseInput = (projectId, extra = {}) => ({ projectId, assetId: 'hero', anchorId: 'anchor', perspective: 'side', facing: 'right', appearanceHint: 'knight', referenceMaterialId: 'material:reference', actorId: 'user', idempotencyKey: randomUUID(), ...extra })

test('2D job draws three sheets on the server, mirrors the left side and survives a page reload', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const storage = fakeStorage()
  const calls = []
  const runner = new SequenceFrameJobRunner(pool, {
    storage,
    generate: async input => { calls.push(input); return { bytes: await sheetPng(input.size, input.taskId.includes(':idle:') ? 4 : 6), requestId: `r${calls.length}` } },
  })
  const key = randomUUID()
  const created = await createSequenceJob(pool, baseInput(projectId, { idempotencyKey: key }))
  assert.equal(created.created, true)
  assert.equal(created.job.sheets.length, 6)
  // Same request replayed, or a second click while it runs, returns the same job instead of billing a new one.
  assert.equal((await createSequenceJob(pool, baseInput(projectId, { idempotencyKey: key }))).job.id, created.job.id)
  const again = await createSequenceJob(pool, baseInput(projectId))
  assert.equal(again.created, false)
  assert.equal(again.job.id, created.job.id)

  await drain(runner)
  assert.equal(calls.length, 3)
  assert.ok(calls.every(call => call.references.length === 1 && call.prompt.includes('transparent')))
  assert.deepEqual(calls.map(call => call.size).sort(), ['1024x1024', '1536x1024', '1536x1024'])

  // A reloaded page only knows the project: the list endpoint returns the finished job and its result.
  const [listed] = await listSequenceJobs(pool, projectId)
  assert.equal(listed.id, created.job.id)
  assert.equal(listed.state, 'succeeded')
  assert.deepEqual(listed.result.directions, ['right', 'left'])
  assert.equal(listed.result.actions['left:move'].frameCount, 6)
  assert.equal(listed.result.actions['right:idle'].frameCount, 4)
  const leftRefs = listed.result.actions['left:idle'].frameIds
  assert.ok(leftRefs.every(ref => storage.objects.get(ref.slice('material:'.length)).source.mirroredFrom === 'right'))
  assert.equal(storage.committed.size, 32)
  // Rows carry direction, action and frame order so the server can rebuild the mapping on its own.
  const rows = await pool.query("SELECT direction, action, jsonb_array_length(frame_refs) AS frames FROM sequence_frame_sheets WHERE job_id=$1 ORDER BY position", [created.job.id])
  assert.deepEqual(rows.rows.map(row => `${row.direction}:${row.action}:${row.frames}`), ['right:idle:4', 'right:move:6', 'right:action:6', 'left:idle:4', 'left:move:6', 'left:action:6'])
})

test('2.5D job draws five directions and mirrors three', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  let calls = 0
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => { calls++; return { bytes: await sheetPng(input.size, input.taskId.includes(':idle:') ? 4 : 6), requestId: null } } })
  const { job } = await createSequenceJob(pool, baseInput(projectId, { perspective: 'topdown' }))
  await drain(runner)
  const done = await readSequenceJob(pool, projectId, job.id)
  assert.equal(calls, 15)
  assert.equal(done.state, 'succeeded')
  assert.equal(done.result.directions.length, 8)
  assert.equal(done.result.actions['back_left:action'].frameCount, 6)
})

test('wrong character count is redrawn up to the limit, then fails clearly and can be resumed', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const storage = fakeStorage()
  let moveCalls = 0
  let brokenAction = true
  const runner = new SequenceFrameJobRunner(pool, {
    storage,
    generate: async input => {
      const action = input.taskId.split(':')[2]
      if (action === 'move') moveCalls++
      // move: first drawing has one character too few; action: always too few until fixed.
      const expected = action === 'idle' ? 4 : 6
      const count = action === 'move' && moveCalls === 1 ? 5 : action === 'action' && brokenAction ? 5 : expected
      return { bytes: await sheetPng(input.size, count), requestId: null }
    },
  })
  const { job } = await createSequenceJob(pool, baseInput(projectId))
  await drain(runner)
  let state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(moveCalls, 2)
  assert.equal(state.state, 'failed')
  const action = state.sheets.find(sheet => sheet.direction === 'right' && sheet.action === 'action')
  assert.equal(action.state, 'failed')
  assert.equal(action.attempts, 3)
  assert.match(action.error, /识别到 5 个角色，应为 6 个.*已重画 3 次/)
  assert.equal(state.sheets.find(sheet => sheet.direction === 'left' && sheet.action === 'action').state, 'failed')
  assert.match(state.error, /动作 · 右/)
  // Finished actions are kept and usable while the failed one is retried.
  assert.equal(state.result.actions['left:move'].frameCount, 6)
  assert.equal(state.result.actions['right:action'], undefined)
  const keptIdle = state.result.actions['right:idle'].frameIds

  brokenAction = false
  state = await resumeSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'queued')
  await drain(runner)
  state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'succeeded')
  assert.deepEqual(state.result.actions['right:idle'].frameIds, keptIdle)

  // Redrawing one mirrored action redraws its source and keeps the old frames visible until the new ones land.
  const before = state.result.actions['left:idle'].frameIds
  state = await resumeSequenceJob(pool, projectId, job.id, { direction: 'left', action: 'idle' })
  assert.deepEqual(state.sheets.filter(sheet => sheet.state === 'pending').map(sheet => `${sheet.direction}:${sheet.action}`), ['right:idle', 'left:idle'])
  assert.deepEqual(state.result.actions['left:idle'].frameIds, before)
  await drain(runner)
  state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'succeeded')
  assert.notDeepEqual(state.result.actions['left:idle'].frameIds, before)
})

test('a sheet abandoned by a dead worker is picked up by another one after its lease expires', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const hung = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), concurrency: 1, generate: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) })
  const { job } = await createSequenceJob(pool, baseInput(projectId))
  assert.equal(await hung.runOnce(), true)
  let state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'running')
  const running = state.sheets.find(sheet => sheet.state === 'running')
  assert.ok(running.startedAt)
  // Simulate the process dying: the lease simply runs out.
  await pool.query("UPDATE sequence_frame_sheets SET lease_expires_at=now()-interval '1 second' WHERE job_id=$1 AND state='running'", [job.id])
  const healthy = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => ({ bytes: await sheetPng(input.size, input.taskId.includes(':idle:') ? 4 : 6), requestId: null }) })
  await drain(healthy)
  hung.stop()
  await hung.waitForIdle()
  state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'succeeded')
  assert.equal(state.sheets.find(sheet => sheet.direction === running.direction && sheet.action === running.action).attempts, 2)
})

test('redrawing one action of legacy frames reuses the other frames and draws only that sheet', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  let calls = 0
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => { calls++; return { bytes: await sheetPng(input.size, 6), requestId: null } } })
  const seed = { 'right:idle': ['material:a1', 'material:a2'], 'right:move': ['material:b1'], 'left:idle': ['material:c1'] }
  const { job } = await createSequenceJob(pool, baseInput(projectId, { only: { direction: 'right', action: 'action' }, seed }))
  assert.deepEqual(job.sheets.map(sheet => sheet.state), ['succeeded', 'succeeded', 'pending', 'succeeded', 'skipped', 'pending'])
  await drain(runner)
  const done = await readSequenceJob(pool, projectId, job.id)
  assert.equal(calls, 1)
  assert.equal(done.state, 'succeeded')
  assert.deepEqual(done.result.actions['right:idle'].frameIds, ['material:a1', 'material:a2'])
  assert.equal(done.result.actions['left:action'].frameCount, 6)
  assert.equal(done.result.actions['left:move'], undefined)
})

test('HTTP routes create, list, read and resume jobs for project members only', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const { IdentityService } = await import('../server/src/modules/identity/service.ts')
  const { createBusinessApiHandler } = await import('../server/src/api/business-router.ts')
  const config = { environment: 'test', corsOrigins: new Set(['http://localhost']), sessionTtlSeconds: 3600, sessionIdleSeconds: 1800, loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true }
  const identity = new IdentityService(pool, config)
  const owner = await identity.register(`seq-${randomUUID()}@forge.example`, 'Sequence-Jobs-42!', 'Owner')
  const stranger = await identity.register(`seq-${randomUUID()}@forge.example`, 'Sequence-Jobs-42!', 'Stranger')
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')", [randomUUID(), projectId, owner.user.id])
  const handler = createBusinessApiHandler(pool, identity, config, undefined, undefined, undefined, false, {})
  const call = (actor, method, path, body = {}) => handler({ method, url: path, headers: { cookie: `forge_session=${actor.token}; forge_csrf=${actor.csrfToken}`, origin: 'http://localhost', 'x-csrf-token': actor.csrfToken, 'idempotency-key': randomUUID() } }, path.split('?')[0], body, randomUUID())
  const base = `/api/v1/projects/${projectId}/sequence-frames/jobs`

  const created = await call(owner, 'POST', base, { assetId: 'hero', anchorId: 'anchor', perspective: 'topdown', facing: 'left', referenceMaterialId: 'material:ref' })
  assert.equal(created.status, 201)
  assert.equal(created.data.job.sheets.length, 24)
  assert.equal(created.data.job.sheets.filter(sheet => !sheet.mirrorOf).length, 15)
  const jobId = created.data.job.id
  assert.equal((await call(owner, 'POST', base, { assetId: 'hero', anchorId: 'anchor', perspective: 'topdown', facing: 'left' })).data.job.id, jobId)
  assert.equal((await call(owner, 'POST', base, { assetId: 'hero', anchorId: 'anchor', perspective: 'iso', facing: 'left' })).status, 422)

  const listed = await call(owner, 'GET', base)
  assert.deepEqual(listed.data.jobs.map(job => job.id), [jobId])
  const read = await call(owner, 'GET', `${base}/${jobId}`)
  assert.equal(read.data.job.state, 'queued')
  assert.ok(read.data.job.now)
  assert.equal((await call(owner, 'POST', `${base}/${jobId}/resume`, { direction: 'up', action: 'idle' })).status, 422)
  assert.equal((await call(owner, 'POST', `${base}/${jobId}/resume`, {})).data.job.id, jobId)
  assert.ok([403, 404].includes((await call(stranger, 'GET', base)).status))
  assert.ok([403, 404].includes((await call(stranger, 'POST', base, { assetId: 'hero', anchorId: 'anchor', perspective: 'side', facing: 'left' })).status))
})

const drawn = input => sheetPng(input.size, input.taskId.includes(':idle:') ? 4 : 6)
const sheetKey = input => input.taskId.split(':').slice(1, 3).join(':')

test('cancel stops sheets that have not started, lets the one being drawn finish, and a resume draws only the rest', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const calls = []
  let release
  const gate = new Promise(resolve => { release = resolve })
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), concurrency: 1, generate: async input => {
    calls.push(sheetKey(input))
    if (calls.length === 1) await gate
    return { bytes: await drawn(input), requestId: null }
  } })
  const { job } = await createSequenceJob(pool, baseInput(projectId))
  assert.equal(await runner.runOnce(), true)
  let state = await cancelSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'cancelled')
  assert.deepEqual(state.sheets.filter(sheet => !sheet.mirrorOf).map(sheet => sheet.state), ['running', 'cancelled', 'cancelled'])
  // A cancelled job no longer blocks a new one for the character, and the running sheet still lands.
  release()
  await runner.waitForIdle()
  await drain(runner)
  assert.equal(calls.length, 1)
  state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'cancelled')
  assert.equal(state.sheets.find(sheet => sheet.direction === 'right' && sheet.action === 'idle').state, 'succeeded')
  assert.equal(state.result.actions['left:idle'].frameCount, 4)
  assert.ok(state.finishedAt)
  // Cancelling twice is harmless.
  assert.equal((await cancelSequenceJob(pool, projectId, job.id)).state, 'cancelled')

  const kept = state.result.actions['right:idle'].frameIds
  state = await resumeSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'queued')
  await drain(runner)
  state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'succeeded')
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.slice(1).sort(), ['right:action', 'right:move'])
  assert.deepEqual(state.result.actions['right:idle'].frameIds, kept)
})

test('2.5D draws the down-right base sheet first and gives it to every other sheet as a second reference', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const calls = []
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => { calls.push(input); return { bytes: await drawn(input), requestId: null } } })
  await createSequenceJob(pool, baseInput(projectId, { perspective: 'topdown' }))
  // Only the base sheet can be claimed while it is drawn.
  await runner.runOnce()
  assert.equal(runner.activeCount, 1)
  await runner.waitForIdle()
  await drain(runner)
  assert.equal(sheetKey(calls[0]), 'front_right:idle')
  assert.equal(calls[0].references.length, 1)
  assert.equal(calls.length, 15)
  assert.ok(calls.slice(1).every(call => call.references.length === 2 && call.prompt.includes('already drawn facing down-right')))
})

test('a provider that rejects two reference images falls back to the character image alone', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const { ModelProviderError } = await import('../server/src/modules/agent-runtime/tokenbox-adapter.ts')
  const calls = []
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => {
    calls.push(input.references.length)
    if (input.references.length > 1) throw new ModelProviderError('rejected')
    return { bytes: await drawn(input), requestId: null }
  } })
  const { job } = await createSequenceJob(pool, baseInput(projectId, { perspective: 'topdown' }))
  await drain(runner)
  assert.equal((await readSequenceJob(pool, projectId, job.id)).state, 'succeeded')
  assert.equal(calls.filter(count => count === 1).length, 15)
})

test('asymmetric characters draw every direction instead of mirroring', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const calls = []
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => { calls.push(sheetKey(input)); return { bytes: await drawn(input), requestId: null } } })
  const side = await createSequenceJob(pool, baseInput(projectId, { mirrored: false }))
  assert.equal(side.job.mirrored, false)
  assert.equal(side.job.frameSize, 512)
  assert.ok(side.job.sheets.every(sheet => !sheet.mirrorOf))
  await drain(runner)
  assert.equal(calls.length, 6)
  const prompts = calls.filter(key => key.startsWith('left:'))
  assert.equal(prompts.length, 3)
  const topdown = await createSequenceJob(pool, baseInput(projectId, { assetId: 'rogue', perspective: 'topdown', mirrored: false }))
  assert.equal(topdown.job.sheets.filter(sheet => !sheet.mirrorOf).length, 24)
  // Redrawing a left action of an asymmetric character redraws that left sheet, not its right counterpart.
  await drain(runner)
  const redraw = await resumeSequenceJob(pool, projectId, side.job.id, { direction: 'left', action: 'idle' })
  assert.deepEqual(redraw.sheets.filter(sheet => sheet.state === 'pending').map(sheet => `${sheet.direction}:${sheet.action}`), ['left:idle'])
})

test('a sheet facing the wrong way is redrawn, and fails clearly after three attempts', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const seen = new Map()
  let stubborn = true
  const vision = async input => {
    assert.equal(input.image.mediaType, 'image/jpeg')
    const key = input.taskId.split(':').slice(1, 3).join(':')
    seen.set(key, (seen.get(key) ?? 0) + 1)
    // back_right: the first drawing shows the face; back_left always shows it until fixed.
    if (key === 'back_right:move' && seen.get(key) === 1) return '{"faceVisible": true, "horizontal": "right"}'
    if (key === 'back_left:idle' && stubborn) return '{"faceVisible": true, "horizontal": "left"}'
    if (key === 'front:idle') throw new Error('vision down')
    const [direction] = key.split(':')
    return JSON.stringify({ faceVisible: !direction.startsWith('back'), horizontal: direction.endsWith('right') ? 'right' : direction.endsWith('left') ? 'left' : 'none' })
  }
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), vision, generate: async input => ({ bytes: await drawn(input), requestId: null }) })
  const { job } = await createSequenceJob(pool, baseInput(projectId, { perspective: 'topdown', mirrored: false }))
  await drain(runner)
  let state = await readSequenceJob(pool, projectId, job.id)
  const sheet = (direction, action) => state.sheets.find(item => item.direction === direction && item.action === action)
  assert.equal(sheet('back_right', 'move').state, 'succeeded')
  assert.equal(sheet('back_right', 'move').attempts, 2)
  // An unavailable vision model never blocks a sheet.
  assert.equal(sheet('front', 'idle').state, 'succeeded')
  assert.equal(sheet('back_left', 'idle').state, 'failed')
  assert.equal(sheet('back_left', 'idle').attempts, 3)
  assert.match(sheet('back_left', 'idle').error, /朝向不符：应为左上背身，画出来露出了脸。已重画 3 次仍不符合/)
  assert.equal(state.state, 'failed')
  stubborn = false
  await resumeSequenceJob(pool, projectId, job.id)
  await drain(runner)
  state = await readSequenceJob(pool, projectId, job.id)
  assert.equal(state.state, 'succeeded')
})

test('one active job per character: a different perspective must be stopped first, then both results are kept', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const runner = new SequenceFrameJobRunner(pool, { storage: fakeStorage(), generate: async input => ({ bytes: await drawn(input), requestId: null }) })
  const side = await createSequenceJob(pool, baseInput(projectId))
  await assert.rejects(createSequenceJob(pool, baseInput(projectId, { perspective: 'topdown' })), error => error.status === 409 && error.code === 'SEQUENCE_JOB_ACTIVE')
  await drain(runner)
  const topdown = await createSequenceJob(pool, baseInput(projectId, { perspective: 'topdown' }))
  await cancelSequenceJob(pool, projectId, topdown.job.id)
  const listed = await listSequenceJobs(pool, projectId)
  assert.deepEqual(listed.map(job => `${job.perspective}:${job.state}`).sort(), ['side:succeeded', 'topdown:cancelled'])
  assert.equal(listed.find(job => job.id === side.job.id).result.directions.length, 2)
})

test('the project perspective is decided once from the character image and project type, and a manual choice wins', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  await pool.query(`UPDATE projects SET payload=payload || '{"genre":"2D 横版动作闯关","style":"像素风"}'::jsonb WHERE id=$1`, [projectId])
  const asked = []
  const vision = async input => { asked.push(input); return '{"perspective":"side","facing":"left","symmetric":false,"reason":"holds a spear in the right hand"}' }
  const image = await sheetPng('1024x1024', 1)
  const storage = { ...fakeStorage(), readImage: async (_client, _projectId, materialId) => { assert.equal(materialId, 'reference'); return { bytes: image, mediaType: 'image/png' } } }
  const first = await inferSequenceViewpoint(pool, { projectId, assetId: 'hero', materialId: 'material:reference', actorId: 'user', vision, storage })
  assert.deepEqual(first, { perspective: 'side', perspectiveSource: 'model', facing: 'left', symmetric: false, reason: 'holds a spear in the right hand' })
  assert.equal(asked.length, 1)
  // The model saw the image and the project's game type.
  assert.equal(asked[0].image.mediaType, 'image/jpeg')
  assert.match(asked[0].prompt, /2D 横版动作闯关/)
  // Same character again: nothing is asked.
  await inferSequenceViewpoint(pool, { projectId, assetId: 'hero', materialId: 'reference', actorId: 'user', vision, storage })
  assert.equal(asked.length, 1)
  // Another character only needs its own facing and symmetry; the project perspective stays.
  const other = await inferSequenceViewpoint(pool, { projectId, assetId: 'slime', materialId: 'reference', actorId: 'user', storage,
    vision: async () => '{"perspective":"topdown","facing":"right","symmetric":true}' })
  assert.equal(other.perspective, 'side')
  assert.equal(other.symmetric, true)
  await saveProjectViewpoint(pool, { projectId, perspective: 'topdown', source: 'manual', actorId: 'user' })
  // A model answer never overwrites the user's choice.
  await saveProjectViewpoint(pool, { projectId, perspective: 'side', source: 'model', actorId: 'user' })
  assert.deepEqual({ ...(await readProjectViewpoint(pool, projectId)) }, { perspective: 'topdown', source: 'manual', reason: '' })
  // No vision model: stored answers still come back.
  const offline = await inferSequenceViewpoint(pool, { projectId, assetId: 'hero', materialId: 'reference', actorId: 'user' })
  assert.equal(offline.perspective, 'topdown')
  assert.equal(offline.symmetric, false)
})

test('HTTP routes cancel jobs, remember the project perspective and mirror only symmetric characters, for members only', { timeout: 120000 }, async t => {
  const { pool, projectId } = await setup(t)
  const { IdentityService } = await import('../server/src/modules/identity/service.ts')
  const { createBusinessApiHandler } = await import('../server/src/api/business-router.ts')
  const config = { environment: 'test', corsOrigins: new Set(['http://localhost']), sessionTtlSeconds: 3600, sessionIdleSeconds: 1800, loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true }
  const identity = new IdentityService(pool, config)
  const owner = await identity.register(`seq-${randomUUID()}@forge.example`, 'Sequence-Jobs-42!', 'Owner')
  const viewer = await identity.register(`seq-${randomUUID()}@forge.example`, 'Sequence-Jobs-42!', 'Viewer')
  const stranger = await identity.register(`seq-${randomUUID()}@forge.example`, 'Sequence-Jobs-42!', 'Stranger')
  await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active'),($4,$2,$5,'viewer','active')", [randomUUID(), projectId, owner.user.id, randomUUID(), viewer.user.id])
  const handler = createBusinessApiHandler(pool, identity, config, undefined, undefined, undefined, false, {})
  const call = async (actor, method, path, body = {}) => {
    try { return await handler({ method, url: path, headers: { cookie: `forge_session=${actor.token}; forge_csrf=${actor.csrfToken}`, origin: 'http://localhost', 'x-csrf-token': actor.csrfToken, 'idempotency-key': randomUUID() } }, path.split('?')[0], body, randomUUID()) }
    catch (error) { return { status: error.status } }
  }
  const root = `/api/v1/projects/${projectId}/sequence-frames`

  assert.equal((await call(owner, 'GET', `${root}/viewpoint`)).data.viewpoint, null)
  assert.equal((await call(owner, 'POST', `${root}/viewpoint`, { perspective: 'iso' })).status, 422)
  assert.equal((await call(owner, 'POST', `${root}/viewpoint`, { perspective: 'topdown' })).data.viewpoint.perspective, 'topdown')
  assert.ok([403, 404].includes((await call(viewer, 'POST', `${root}/viewpoint`, { perspective: 'side' })).status))
  assert.equal((await call(viewer, 'GET', `${root}/viewpoint`)).data.viewpoint.source, 'manual')

  await pool.query(`INSERT INTO sequence_asset_profiles(project_id,asset_id,material_id,facing,is_symmetric) VALUES($1,'hero','ref','right',false)`, [projectId])
  const created = await call(owner, 'POST', `${root}/jobs`, { assetId: 'hero', anchorId: 'anchor', perspective: 'side', facing: 'right', referenceMaterialId: 'material:ref' })
  assert.equal(created.status, 201)
  assert.equal(created.data.job.mirrored, false)
  assert.equal(created.data.job.sheets.filter(sheet => !sheet.mirrorOf).length, 6)
  const jobId = created.data.job.id
  assert.ok([403, 404].includes((await call(viewer, 'POST', `${root}/jobs/${jobId}/cancel`)).status))
  assert.ok([403, 404].includes((await call(stranger, 'POST', `${root}/jobs/${jobId}/cancel`)).status))
  assert.equal((await call(owner, 'GET', `${root}/jobs/${jobId}/cancel`)).status, 405)
  const cancelled = await call(owner, 'POST', `${root}/jobs/${jobId}/cancel`)
  assert.equal(cancelled.data.job.state, 'cancelled')
  assert.equal((await call(owner, 'POST', `${root}/jobs/missing/cancel`)).status, 404)
  // Per-character list includes every perspective and is readable by viewers.
  const listed = await call(viewer, 'GET', `${root}/jobs?assetId=hero`)
  assert.deepEqual(listed.data.jobs.map(job => job.id), [jobId])
  // Without a vision model the classification answers from what is stored.
  const inferred = await call(owner, 'POST', `${root}/infer-viewpoint`, { assetId: 'hero', referenceMaterialId: 'material:ref' })
  assert.deepEqual({ perspective: inferred.data.perspective, symmetric: inferred.data.symmetric }, { perspective: 'topdown', symmetric: false })
})
