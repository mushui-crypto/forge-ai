import assert from 'node:assert/strict'
import test from 'node:test'
import { WorkflowExecutionReadModel, WORKFLOW_EXECUTION_READ_MODEL_VERSION, WorkflowExecutionReadModelError } from '../server/src/modules/workflow-runtime/execution-read-model.ts'

test('Workflow Execution read model exposes one version and preserves legacy output rows', async () => {
  const db = { query: async () => ({ rows: [
    { node_run_id: 'legacy-node', attempt: 1, outputs: { text: 'old' }, batch_id: null, slots: [] },
    { node_run_id: 'current-node', attempt: 1, outputs: { text: 'new' }, batch_id: 'batch-1', slots: [{ outputId: 'output-1' }] },
  ] }) }
  const model = new WorkflowExecutionReadModel(db)
  const result = await model.outputs(db, 'project-1', 'execution-1', new URLSearchParams(), false, false)
  assert.equal(WORKFLOW_EXECUTION_READ_MODEL_VERSION, 1)
  assert.equal(result.readModelVersion, 1)
  assert.deepEqual(result.items.map(item => ({ nodeRunId: item.nodeRunId, legacy: item.legacy, batchId: item.batchId })), [
    { nodeRunId: 'legacy-node', legacy: true, batchId: null },
    { nodeRunId: 'current-node', legacy: false, batchId: 'batch-1' },
  ])
})

test('Workflow Execution read model rejects cursors from another execution', async () => {
  const db = { query: async () => ({ rows: [] }) }
  const model = new WorkflowExecutionReadModel(db)
  const cursor = Buffer.from(JSON.stringify({ projectId: 'other-project', executionId: 'execution-1', nodeRunId: 'node-1' })).toString('base64url')
  await assert.rejects(() => model.outputs(db, 'project-1', 'execution-1', new URLSearchParams({ cursor }), false, false), error => error instanceof WorkflowExecutionReadModelError && error.code === 'INVALID_CURSOR')
})
