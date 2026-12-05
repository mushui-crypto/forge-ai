import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

test('material display links choose variants through the existing scoped resource cache', async t => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'error',
  })
  t.after(() => server.close())
  const { apiClient } = await server.ssrLoadModule('/src/api/client.ts')
  const { getMaterialDisplayUrl, getMaterialPreview, setMaterialPreviewAccessScope } =
    await server.ssrLoadModule('/src/app/service-access/material-preview.ts')
  const calls = []
  let lastRequestSignal
  let derivative
  let original = { state: 'ready', url: 'original', expiresIn: 120 }
  t.mock.method(apiClient, 'get', async (path, signal) => {
    lastRequestSignal = signal
    const variant = new URL(path, 'http://local.test').searchParams.get('variant')
    calls.push(variant)
    const result = variant === 'original' ? original : derivative
    if (result instanceof Error) throw result
    return result
  })
  const material = { projectId: 'project', materialId: 'image', mediaType: 'image/png' }
  for (const state of ['pending', 'failed', 'unsupported', 'ready']) {
    derivative = { state }
    assert.equal(await getMaterialDisplayUrl({ ...material, materialId: state }), 'original')
    assert.deepEqual(calls.splice(0), ['preview', 'original'])
  }
  derivative = { state: 'ready', url: 'preview', expiresIn: 120 }
  assert.deepEqual(await Promise.all([getMaterialDisplayUrl(material), getMaterialDisplayUrl(material)]), ['preview', 'preview'])
  assert.equal(await getMaterialDisplayUrl(material), 'preview')
  assert.deepEqual(calls.splice(0), ['preview'])
  assert.equal((await getMaterialPreview('project', 'image')).url, 'original')
  assert.deepEqual(calls.splice(0), ['original'])
  setMaterialPreviewAccessScope('next session')
  derivative = Error('preview request failed')
  await assert.rejects(getMaterialDisplayUrl(material), /preview request failed/)
  assert.deepEqual(calls.splice(0), ['preview'])
  for (const mediaType of ['image/svg+xml', 'text/plain', 'audio/wav']) {
    assert.equal(await getMaterialDisplayUrl({ ...material, materialId: mediaType, mediaType }), 'original')
    assert.deepEqual(calls.splice(0), ['original'])
  }
  original = { state: 'failed' }
  derivative = { state: 'unsupported' }
  await assert.rejects(getMaterialDisplayUrl(material), /无法读取原始素材/)
  assert.deepEqual(calls.splice(0), ['preview', 'original'])

  // A slow read belongs to the session that started it, even after switching back.
  for (const result of [{state:'ready',url:'prior-url',expiresIn:120}, {state:'pending'}]) {
    const delayed = Promise.withResolvers()
    derivative = delayed.promise
    setMaterialPreviewAccessScope('account A')
    const prior = getMaterialDisplayUrl(material)
    assert.equal(lastRequestSignal.aborted, false)
    setMaterialPreviewAccessScope('account B')
    assert.equal(lastRequestSignal.aborted, true)
    setMaterialPreviewAccessScope('account A')
    delayed.resolve(result)
    await assert.rejects(prior, {name:'AbortError'})
    assert.deepEqual(calls.splice(0), ['preview'])
    derivative = {state:'ready',url:'fresh-url',expiresIn:120}
    assert.equal(await getMaterialDisplayUrl(material), 'fresh-url')
    assert.deepEqual(calls.splice(0), ['preview'])
    setMaterialPreviewAccessScope('signed-out')
  }
  for (const mediaType of ['image/png','audio/wav']) {
    const cached = {...material,mediaType}
    setMaterialPreviewAccessScope('cached session')
    derivative = {state:'pending'}
    original = {state:'ready',url:'cached-original',expiresIn:120}
    assert.equal(await getMaterialDisplayUrl(cached), 'cached-original')
    calls.length = 0
    const prior = getMaterialDisplayUrl(cached)
    setMaterialPreviewAccessScope('next cached session')
    await assert.rejects(prior, {name:'AbortError'})
    assert.deepEqual(calls, [])
  }

})
