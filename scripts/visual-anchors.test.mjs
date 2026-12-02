import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { isBusinessPath } from '../server/src/api/business-router.ts'
import { createCharacterAnchor, deleteVisualAnchor, upsertStyleAnchor } from '../server/src/modules/workflow-runtime/visual-anchors.ts'
import { validateWorkflowDraft } from '../src/infrastructure/repository/workflow-graph.ts'

const row = (kind = 'style') => ({
  anchor_id: 'a1', project_id: 'p1', kind, name: 'Anchor', asset_id: null,
  version_id: null, material_id: null, image_url: null, prompt_hint: '',
  created_at: new Date(0), updated_at: new Date(0),
})

test('style replacement archives the previous active anchor before inserting', async () => {
  const calls = []
  const client = {
    query: async (sql, params) => {
      calls.push({ sql: String(sql), params })
      return { rowCount: 1, rows: [row()] }
    },
  }
  const result = await upsertStyleAnchor(client, 'p1', 'u1', { name: 'New style', promptHint: 'soft light' })
  assert.equal(result.anchor.kind, 'style')
  assert.match(calls[0].sql, /UPDATE project_visual_anchors SET archived_at/)
  assert.match(calls[0].sql, /kind='style'/)
  assert.match(calls[1].sql, /INSERT INTO project_visual_anchors/)
})

test('character creation requires a name and IDOR deletion is project scoped', async () => {
  await assert.rejects(
    () => createCharacterAnchor({ query: async () => ({ rows: [] }) }, 'p1', 'u1', {}),
    error => error.status === 422,
  )
  const client = {
    query: async (_sql, params) => {
      assert.deepEqual(params, ['a-cross-project', 'p1'])
      return { rowCount: 0, rows: [] }
    },
  }
  await assert.rejects(() => deleteVisualAnchor(client, 'p1', 'a-cross-project'), error => error.status === 404)
})

test('visual anchor routes stay on the business handler', () => {
  for (const path of [
    '/api/v1/projects/p1/visual-anchors',
    '/api/v1/projects/p1/visual-anchors/',
    '/api/v1/projects/p1/visual-anchors/style',
    '/api/v1/projects/p1/visual-anchors/a1',
  ]) assert.equal(isBusinessPath(path), true, path)
})

test('visual anchor lookalikes stay outside the business handler', () => {
  for (const path of [
    '/api/v1/projects/p1/visual-anchors?source=canvas',
    '/api/v1/projects/p1/visual-anchors-extra',
    '/api/v1/projects/p1/visual-anchor',
    '/api/v1/projects/p1/unknown-resource',
  ]) assert.equal(isBusinessPath(path), false, path)
})

test('three builtin UI migration snapshots validate against the B01 registry', async () => {
  const migration = await readFile(new URL('../server/src/persistence/migrations/055_project_visual_anchors_and_ui_templates.sql', import.meta.url), 'utf8')
  const snapshots = [...migration.matchAll(/'([^']*"schemaVersion":2[^']*)'/g)].map(match => JSON.parse(match[1]))
  assert.equal(snapshots.length, 3)
  assert.deepEqual(snapshots.map(snapshot => snapshot.id), ['builtin-ui-buttons', 'builtin-ui-panels', 'builtin-ui-icons'])
  for (const snapshot of snapshots) assert.equal(validateWorkflowDraft(snapshot).structurallyValid, true)
  assert.match(migration, /'builtin-ui-buttons'/)
  assert.match(migration, /'builtin-ui-panels'/)
  assert.match(migration, /'builtin-ui-icons'/)
  for (const id of ['anime-card', 'fantasy-rpg', 'chibi-casual', 'pixel-indie']) {
    assert.equal((migration.match(new RegExp(`"id":"${id}"`, 'g')) ?? []).length, 3)
  }
})
