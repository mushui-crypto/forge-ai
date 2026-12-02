import assert from 'node:assert/strict'
import test from 'node:test'
import { isBusinessPath } from '../server/src/api/business-router.ts'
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
  assert.equal(isBusinessPath('/api/v1/other'), false)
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
