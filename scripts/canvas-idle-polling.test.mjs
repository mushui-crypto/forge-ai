import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { CanvasExecutionController, isWorkflowExecutionActive } from '../src/services/workflow/canvas-execution.ts'
import { hasActiveCanvasGenerations } from '../src/infrastructure/repository/canvas-generation.ts'

const binding = { workflowDefinitionId: 'd', definitionRevision: 1, nodeId: 'A', status: 'valid', bindingVersion: 1 }
const command = { definitionId: 'd', definitionRevision: 1, scope: { kind: 'all', nodeIds: [] }, inputs: [], modelOverrides: [], expectedCanvasRevision: 2 }

function createFixture(t, overrides = {}) {
  const counts = { bindings: 0, capabilities: 0, history: 0, detail: 0 }
  const data = new Map()
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
  const port = {
    scope: 'server:owner:project:canvas',
    bindings: async () => { counts.bindings++; return [binding] },
    capabilities: async () => { counts.capabilities++; return { canExecute: true, mode: 'simulation', runRetry: false, nodeRetry: false } },
    history: async () => { counts.history++; return { items: [], nextCursor: null } },
    detail: async id => { counts.detail++; return { execution: { id, workflowId: 'd', definitionRevision: 1, status: 'succeeded' }, revision: 1, canCancel: false, cancelRequested: false, recoveryState: 'none', workerActive: false, mode: 'simulation', nodes: [] } },
    nodes: async () => [],
    check: async item => ({ definitionId: item.definitionId, definitionRevision: item.definitionRevision, selectedNodeIds: ['A'], mode: 'simulation' }),
    start: async () => ({ executionId: 'run-1' }),
    cancel: async () => ({ cancelRequested: true }),
    ...overrides,
  }
  const controller = new CanvasExecutionController(port, storage, 25)
  t.after(() => controller.close())
  return { controller, counts }
}

test('idle empty canvas does not repeatedly poll bindings or execution-capabilities', async t => {
  const f = createFixture(t, { bindings: async () => { f.counts.bindings++; return [] } })
  await f.controller.open()
  assert.equal(f.counts.bindings, 1)
  assert.equal(f.counts.capabilities, 1)
  await delay(120)
  assert.equal(f.counts.bindings, 1)
  assert.equal(f.counts.capabilities, 1)
})

test('idle canvas with bound workflow and no runs or settled runs stops polling', async t => {
  const noRuns = createFixture(t)
  await noRuns.controller.open()
  assert.equal(noRuns.counts.bindings, 1)
  assert.equal(noRuns.counts.capabilities, 1)
  assert.equal(noRuns.counts.history, 1)
  await delay(120)
  assert.equal(noRuns.counts.bindings, 1)
  assert.equal(noRuns.counts.capabilities, 1)
  assert.equal(noRuns.counts.history, 1)

  for (const status of ['succeeded', 'failed', 'cancelled', 'paused']) {
    const settled = createFixture(t, {
      history: async () => { settled.counts.history++; return { items: [{ id: 'run-settled', workflowId: 'd', definitionRevision: 1, status, createdAt: '', nodeCount: 1 }], nextCursor: null } },
      detail: async id => { settled.counts.detail++; return { execution: { id, workflowId: 'd', definitionRevision: 1, status }, revision: 1, canCancel: false, cancelRequested: false, recoveryState: 'none', workerActive: false, mode: 'simulation', nodes: [] } },
    })
    await settled.controller.open()
    await delay(120)
    assert.equal(settled.counts.bindings, 1, `settled status ${status} must stop polling bindings`)
    assert.equal(settled.counts.capabilities, 1, `settled status ${status} must stop polling capabilities`)
    assert.equal(settled.counts.detail, 1, `settled status ${status} must stop polling detail`)
  }
})

test('active workflow execution polls until settled, then stops; resume refreshes once', async t => {
  let status = 'pending'
  const f = createFixture(t, {
    history: async () => { f.counts.history++; return { items: [{ id: 'run-live', workflowId: 'd', definitionRevision: 1, status, createdAt: '', nodeCount: 1 }], nextCursor: null } },
    detail: async id => { f.counts.detail++; return { execution: { id, workflowId: 'd', definitionRevision: 1, status }, revision: 1, canCancel: true, cancelRequested: false, recoveryState: 'none', workerActive: true, mode: 'simulation', nodes: [] } },
  })
  await f.controller.open()
  assert.equal(f.counts.detail, 1)
  await delay(85)
  const whileActive = f.counts.detail
  assert.ok(whileActive >= 2, `expected active polling, got ${whileActive}`)

  status = 'succeeded'
  await delay(90)
  const afterSettled = f.counts.detail
  await delay(100)
  assert.equal(f.counts.detail, afterSettled, 'polling must stop once workflow run settles')

  f.controller.resume()
  await delay(30)
  assert.equal(f.counts.detail, afterSettled + 1, 'resume must perform a single refresh when settled')
  await delay(80)
  assert.equal(f.counts.detail, afterSettled + 1, 'resume refresh must not restart idle polling')
})

test('start after idle initiates polling until active run settles', async t => {
  let started = false
  let runStatus = 'running'
  const f = createFixture(t, {
    history: async () => {
      f.counts.history++
      return { items: started ? [{ id: 'run-new', workflowId: 'd', definitionRevision: 1, status: runStatus, createdAt: '', nodeCount: 1 }] : [], nextCursor: null }
    },
    detail: async id => {
      f.counts.detail++
      return { execution: { id, workflowId: 'd', definitionRevision: 1, status: runStatus }, revision: 1, canCancel: true, cancelRequested: false, recoveryState: 'none', workerActive: true, mode: 'simulation', nodes: [] }
    },
    start: async () => { started = true; return { executionId: 'run-new' } },
  })
  await f.controller.open()
  await delay(80)
  assert.equal(f.counts.bindings, 1)

  await f.controller.check(command)
  await f.controller.start(command)
  await delay(85)
  const activeReads = f.counts.detail
  assert.ok(activeReads >= 2, `expected polling after start, got ${activeReads}`)

  runStatus = 'succeeded'
  await delay(90)
  const settledReads = f.counts.detail
  await delay(90)
  assert.equal(f.counts.detail, settledReads)
})

test('workflow and canvas generation active predicates match only truly in-flight states', () => {
  assert.equal(isWorkflowExecutionActive('pending'), true)
  assert.equal(isWorkflowExecutionActive('running'), true)
  assert.equal(isWorkflowExecutionActive('awaiting_review'), true)
  for (const settled of ['succeeded', 'failed', 'cancelled', 'paused', 'outcome_unknown', '', null, undefined]) {
    assert.equal(isWorkflowExecutionActive(settled), false)
  }

  assert.equal(hasActiveCanvasGenerations([], []), false)
  assert.equal(hasActiveCanvasGenerations([{ ready: true, interrupted: false }], []), false)
  assert.equal(hasActiveCanvasGenerations([{ ready: false, interrupted: true }], []), false)
  assert.equal(hasActiveCanvasGenerations([{ ready: false, interrupted: false }], []), true)
  assert.equal(hasActiveCanvasGenerations([], [{ state: 'queued' }]), true)
  assert.equal(hasActiveCanvasGenerations([], [{ state: 'running' }]), true)
  for (const state of ['completed', 'failed', 'cancelled', 'paused', 'outcome_unknown']) {
    assert.equal(hasActiveCanvasGenerations([], [{ state }]), false)
  }
})
