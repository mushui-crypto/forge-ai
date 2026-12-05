import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createBusinessApiHandler, isBusinessPath } from '../server/src/api/business-router.ts'
import { archiveWorkflowTemplate, useWorkflowTemplate } from '../server/src/modules/workflow-runtime/templates.ts'
import { workflowNodeRegistry } from '../src/infrastructure/repository/workflow-node-registry.ts'
import { validateWorkflowDraft } from '../src/infrastructure/repository/workflow-graph.ts'

function definition() {
  const textManifest = workflowNodeRegistry.resolve('asset.text@1', 1, 'forge-workflow-b01-v1')
  const imageManifest = workflowNodeRegistry.resolve('ai.image.generate@1', 1, 'forge-workflow-b01-v1')
  return {
    schemaVersion: 2, id: 'template', projectId: 'source', revision: 1, name: 'Template', createdAt: new Date(0).toISOString(),
    nodes: [
      { id: 'prompt', type: 'asset.text@1', parameters: { text: 'base prompt' }, nodeSchemaVersion: 1, registryVersion: 'forge-workflow-b01-v1', inputs: textManifest.inputs, outputs: textManifest.outputs },
      { id: 'image', type: 'ai.image.generate@1', parameters: { model: 'fixture' }, nodeSchemaVersion: 1, registryVersion: 'forge-workflow-b01-v1', inputs: imageManifest.inputs, outputs: imageManifest.outputs },
    ],
    edges: [{ id: 'prompt-image', from: { nodeId: 'prompt', portId: 'text' }, to: { nodeId: 'image', portId: 'prompt' }, relationType: 'data' }],
  }
}

test('isBusinessPath matches global and project workflow-template routes', () => {
  assert.equal(isBusinessPath('/api/v1/workflow-templates'), true)
  assert.equal(isBusinessPath('/api/v1/workflow-templates/builtin-character-illustration'), true)
  assert.equal(isBusinessPath('/api/v1/projects/project-1/workflow-templates'), true)
  assert.equal(isBusinessPath('/api/v1/projects/project-1/workflow-templates/tpl/use'), true)
  assert.equal(isBusinessPath('/api/v1/projects/project-1/visual-anchors'), true)
  assert.equal(isBusinessPath('/api/v1/projects/project-1/visual-anchors/style'), true)
  assert.equal(isBusinessPath('/api/v1/projects/project-1/visual-anchors/'), true)
  assert.equal(isBusinessPath('/api/v1/projects/project-1/visual-anchors?source=canvas'), false)
  assert.equal(isBusinessPath('/api/v1/other'), false)
})

test('global template GET commits and releases the read transaction', async () => {
  const calls = []
  const client = { query: async sql => { calls.push(String(sql)); return { rowCount: 0, rows: [] } }, release: () => calls.push('release') }
  const pool = { connect: async () => client, query: async () => ({ rowCount: 0, rows: [] }) }
  const session = { id: 'session-1', userId: 'user-1', user: { email: 'user@example.com' } }
  const identity = { authenticate: async () => session, lockActiveSession: async () => {}, verifyCsrf: () => true }
  const handler = createBusinessApiHandler(pool, identity, { corsOrigins: new Set(), environment: 'test', sessionTtlSeconds: 60, sessionIdleSeconds: 60, loginFailureLimit: 3, loginFailureWindowSeconds: 60, registrationEnabled: true })
  const response = await handler({ method: 'GET', headers: {}, url: '/api/v1/workflow-templates' }, '/api/v1/workflow-templates', {}, 'request-1')
  assert.equal(response.status, 200)
  assert.ok(calls.includes('COMMIT'))
  assert.ok(calls.includes('release'))
})

test('builtin and non-owned templates cannot be archived', async () => {
  const client = { query: async () => ({ rowCount: 0, rows: [] }) }
  await assert.rejects(() => archiveWorkflowTemplate(client, 'owner-a', 'builtin-character-illustration'), error => error.status === 403)
  await assert.rejects(() => archiveWorkflowTemplate(client, 'owner-b', 'user-owned-by-a'), error => error.status === 403)
})

test('genre preset prompt suffix is injected and the resulting graph remains manifest-valid', async () => {
  const source = definition()
  const client = { query: async () => ({ rowCount: 1, rows: [{ definition_snapshot: source, genre_presets_json: [{ id: 'custom', label: 'Custom', description: '', promptSuffix: 'cinematic lighting' }], name: 'Template' }] }) }
  let saved
  const service = { saveWorkflowDefinition: async (_projectId, value) => { saved = value; return value } }
  await useWorkflowTemplate(client, service, 'target', 'owner-a', 'user-template', undefined, 'custom')
  assert.match(saved.nodes.find(node => node.id === 'prompt').parameters.text, /cinematic lighting/)
  assert.equal(validateWorkflowDraft(saved).structurallyValid, true)
})

test('template use rejects a graph that violates the node manifest', async () => {
  const source = definition()
  source.nodes[1].parameters = { model: 'fixture', unknown: true }
  const client = { query: async () => ({ rowCount: 1, rows: [{ definition_snapshot: source, genre_presets_json: [], name: 'Template' }] }) }
  const service = { saveWorkflowDefinition: async () => assert.fail('invalid template must not be saved') }
  await assert.rejects(() => useWorkflowTemplate(client, service, 'target', 'owner-a', 'bad-template', undefined, undefined), error => error.status === 422)
})

test('builtin migration snapshots validate against the B01 registry and save requires workflow.write', async () => {
  const migration = await readFile(new URL('../server/src/persistence/migrations/054_workflow_templates.sql', import.meta.url), 'utf8')
  const snapshots = migration.split('\n').filter(line => line.includes("'forge-workflow-b01-v1'")).map(line => {
    const match = line.match(/'(\{"schemaVersion.*\})', 'forge-workflow-b01-v1'/)
    return match ? JSON.parse(match[1]) : null
  }).filter(Boolean)
  assert.equal(snapshots.length, 2)
  for (const snapshot of snapshots) assert.equal(validateWorkflowDraft(snapshot).structurallyValid, true)
  const routerSource = await readFile(new URL('../server/src/api/business-router.ts', import.meta.url), 'utf8')
  assert.match(routerSource, /tail\[0\]==='workflow-templates'.*?write\('workflow\.write'/s)
})
