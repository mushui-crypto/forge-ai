import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { createServer } from 'vite'
import { createApiClient } from '../src/api/client.ts'

test('cloud export can finish after the normal deadline; other downloads retain timeout and cancellation', async t => {
  const timers = []
  let elapsed = 15_000
  t.mock.method(AbortSignal, 'timeout', ms => {
    const controller = new AbortController()
    timers.push({ ms, controller })
    return controller.signal
  })
  const fetcher = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    // Simulate elapsed time while the file is still in transit.
    for (const { ms, controller } of timers) if (ms <= elapsed) controller.abort()
    signal.throwIfAborted()
    return new Response('fixture bytes', {headers:{'content-type':'text/plain'}})
  })
  let backend
  // Capture the real route's backend prop; UI rendering and saving to disk are outside this contract.
  const sink = Symbol.for('forge.test.captureExportBackend')
  globalThis[sink] = value => { backend = value }
  const vite = await createServer({
    appType: 'custom', server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
    plugins: [{ name: 'capture-export-backend', enforce: 'pre', transform(_, id) {
      if (id.endsWith('/export/ExportWorkspace.tsx')) return 'export function ExportWorkspace({backend}) { globalThis[Symbol.for("forge.test.captureExportBackend")](backend); return null }'
    } }],
  })
  try {
    const { CloudExportWorkspace } = await vite.ssrLoadModule('/src/server-mode/CloudExportWorkspace.tsx')
    renderToString(createElement(CloudExportWorkspace, { projectId:'fixture' }))
    const file = await backend.download({id:'ready',file:{mediaType:'text/plain'}})
    assert.equal(await file.bytes.text(), 'fixture bytes')
    assert.deepEqual(timers.map(t => t.ms), [60_000])
    assert.equal(fetcher.mock.calls[0].arguments[0], '/api/v1/projects/fixture/exports/ready/download')
    elapsed = 60_000
    await assert.rejects(backend.download({id:'ready',file:{mediaType:'text/plain'}}), { name:'AbortError' })
    elapsed = 15_000
    const client = createApiClient()
    await assert.rejects(client.download('/api/v1/projects/fixture/other'), { name:'AbortError' })
    assert.equal(timers.at(-1).ms, 15_000)
    const abort = AbortSignal.abort(new Error('caller cancelled'))
    await assert.rejects(client.download('/api/v1/projects/fixture/other', abort), /caller cancelled/)
  } finally { delete globalThis[sink]; await vite.close() }
})
