import assert from 'node:assert/strict'
import {createHash, randomUUID} from 'node:crypto'
import test from 'node:test'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'

const sha = wire => createHash('sha256').update(wire).digest('hex')

test('real Canvas PATCH receipts preserve sorted bytes, old hashes, replay and authorization', {timeout: 60000}, async t => {
  // Required PG test: missing service fails; no conditional skip or paid provider.
  const f = await executionFixture()
  t.after(f.close)
  const {owner, viewer} = f.actors
  const created = await f.call(owner, f.root + '/canvases', 'POST', {})
  assert.equal(created.status, 201)
  const canvas = created.data, id = randomUUID(), path = `${f.root}/canvases/${canvas.id}`
  const object = {id, projectId: f.projectId, documentId: canvas.id, kind: 'text',
    position: {y: 0, x: 3}, size: {width: 120, height: 40}, content: {text: 'baseline'},
    references: [], source: {kind: 'manual'}}
  const body = {upsert: [object], expectedRevision: canvas.revision, deleteIds: [], objectIds: [id]}
  const key = randomUUID()
  const first = await f.call(owner, path, 'PATCH', body, key)
  assert.equal(first.status, 200, JSON.stringify(first.error))
  const wire = `{"deleteIds":[],"expectedRevision":${canvas.revision},"objectIds":["${id}"],"upsert":[{"content":{"text":"baseline"},"documentId":"${canvas.id}","id":"${id}","kind":"text","position":{"x":3,"y":0},"projectId":"${f.projectId}","references":[],"size":{"height":40,"width":120},"source":{"kind":"manual"}}]}`
  const receiptKey = JSON.stringify([owner.user.id, canvas.id, key])
  const receipt = await f.repos.journal.findReceipt(f.projectId, 'CanvasDraft', 'patch', receiptKey)
  assert.equal(receipt.payload_hash, sha(wire))
  assert.deepEqual(receipt.result_snapshot, first.data)
  const reordered = {objectIds: [id], deleteIds: [], expectedRevision: canvas.revision,
    upsert: [{source: {kind: 'manual'}, references: [], content: {text: 'baseline'},
      size: {height: 40, width: 120}, position: {x: 3, y: 0}, kind: 'text',
      documentId: canvas.id, projectId: f.projectId, id}]}
  const replay = await f.call(owner, path, 'PATCH', reordered, key)
  assert.equal(replay.status, 200)
  assert.deepEqual(replay.data, first.data)
  const conflict = await f.call(owner, path, 'PATCH', {...body, deleteIds: [id]}, key)
  assert.equal(conflict.status, 409)
  assert.equal(conflict.error.code, 'IDEMPOTENCY_CONFLICT')
  const denied = await f.call(viewer, path, 'PATCH', body, key)
  assert.equal(denied.status, 404)
  assert.deepEqual(denied.error, {code: 'NOT_FOUND', message: 'This project action is unavailable.', retryable: false})
  assert.deepEqual((await f.call(owner, path)).data, first.data)

  // Seed a historical receipt through the real repository, not by changing immutable rows.
  const legacyKey = randomUUID(), legacyBody = {upsert: [], expectedRevision: canvas.revision, deleteIds: []}
  await f.repos.journal.recordReceipt(f.projectId, {id: randomUUID(), service: 'CanvasDraft', operationName: 'patch',
    idempotencyKey: JSON.stringify([owner.user.id, canvas.id, legacyKey]), actorId: owner.user.id,
    payloadHash: sha(JSON.stringify(legacyBody)), resultSnapshot: first.data, committedAt: new Date().toISOString()})
  const legacy = await f.call(owner, path, 'PATCH', legacyBody, legacyKey)
  assert.equal(legacy.status, 200)
  assert.deepEqual(legacy.data, first.data)
  const saved = await f.call(owner, path)
  assert.equal(saved.data.document.revision, first.data.document.revision)
  assert.equal(saved.data.objects.length, 1)
  assert.equal(saved.data.objects[0].content.text, 'baseline')
  const count = await f.pool.query("SELECT count(*)::int AS n FROM command_receipts WHERE project_id=$1 AND service='CanvasDraft' AND operation_name='patch'", [f.projectId])
  assert.equal(count.rows[0].n, 2)
})
