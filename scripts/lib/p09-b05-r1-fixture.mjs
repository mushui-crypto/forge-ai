import { createNodeRegistry } from '../../src/infrastructure/repository/workflow-node-registry.ts'
import { createFakeExecutor, NodeExecutorRegistry } from '../../server/src/modules/workflow-runtime/executor.ts'

export const origin = 'http://127.0.0.1:4173'
export const config = { environment: 'test', corsOrigins: new Set([origin]), maxBodyBytes: 65536, sessionTtlSeconds: 3600, sessionIdleSeconds: 1800, loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true }
export function fakeRuntime(environment, report = () => {}) {
  if (environment !== 'test') throw new Error('R1 Fake Registry requires explicit test environment.')
  const port = (id, direction, dataType, multiple = false) => ({ id, name: id, direction, dataType, required: direction === 'output', ...(multiple ? { multiple: true } : {}) })
  const manifest = {
    typeId: 'test.r1.step@1', nodeSchemaVersion: 1, registryVersion: 'b05-r1-test-v1', category: 'processing', title: 'R1 fake',
    inputs: [port('in', 'input', 'text@1', true), port('asset', 'input', 'asset-version@1')], outputs: [port('text', 'output', 'text@1')],
    configSchema: { id: 'r1-config', digest: 'a'.repeat(64), properties: { label: { type: 'string', required: true }, delayMs: { type: 'number' }, fail: { type: 'boolean' } } },
    capability: 'local-mock', availability: 'available', executable: true, executorId: 'test.r1.fake', adapterVersion: 'fake-v1', permissions: ['workflow.execute'], providerRequirement: null, errorClassification: ['definitive'],
  }
  const result = createNodeRegistry([manifest])
  if (!result.ok) throw new Error('Invalid R1 registry')
  const registry = result.value
  let active = 0
  const base = createFakeExecutor(manifest).executor
  const executor = { ...base, async execute(context) {
    const { label, delayMs = 0, fail = false } = context.parameters
    const evidence = { executionId: context.executionId, nodeRunId: context.nodeRunId, label, fencingToken: context.fencingToken, inputs: context.inputs }
    active++
    report({ event: 'fake.start', ...evidence, active })
    try {
      const fake = createFakeExecutor(manifest, { delayMs, ...(fail ? { fail: 'definitive' } : {}), transform: c => ({ text: `${(c.inputs.in ?? []).join('+')}${label}` }) })
      return await fake.executor.execute(context)
    } finally { active--; report({ event: 'fake.end', ...evidence, active }) }
  } }
  return { registry, executors: new NodeExecutorRegistry(registry, [executor]), manifest }
}
