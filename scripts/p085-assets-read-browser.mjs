import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createPostgresPool, createPostgresRepositories } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile('.env.postgres') } catch {}
const databaseUrl = process.env.DATABASE_URL_TEST
if (!databaseUrl) throw Error('DATABASE_URL_TEST is required.')
const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(value => value && existsSync(value))
if (!chrome) throw Error('Chrome not found; set CHROME_BIN.')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const freePort = () => new Promise((resolve, reject) => { const server = net.createServer(); server.on('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)) }) })
const wait = async (fn, label) => { for (let i = 0; i < 120; i++) { try { if (await fn()) return } catch {} await sleep(100) } throw Error(`Timed out: ${label}`) }
const apiPort = await freePort(), vitePort = await freePort(), debugPort = await freePort(), profile = await mkdtemp(path.join(os.tmpdir(), 'forge-assets-read-chrome-')), origin = `http://127.0.0.1:${vitePort}`
const api = spawn(process.execPath, ['--experimental-strip-types', 'server/src/index.ts', '--api-only'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'test', NODE_OPTIONS: '', HOST: '127.0.0.1', PORT: String(apiPort), FORGE_API_PORT: String(apiPort), CORS_ORIGINS: origin, DATABASE_URL: databaseUrl, AUTH_REGISTRATION_ENABLED: 'true' } })
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORGE_SERVER_PORT: String(apiPort) } })
let logs = '', browser, socket
for (const child of [api, vite]) for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { logs += chunk })
try {
  await wait(async () => (await fetch(`${origin}/api/v1/health`)).ok, 'API and Vite')
  browser = spawn(chrome, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${debugPort}`, ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []), `--user-data-dir=${profile}`, `${origin}/?mode=server`], { stdio: 'ignore' })
  await wait(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 'Chrome DevTools')
  const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json(), tab = tabs.find(item => item.type === 'page' && item.url.startsWith(origin)); assert.ok(tab)
  socket = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  const pending = new Map(), requests = [], requestUrls = new Map(), bytes = []; let commandId = 0, mockedPreviewRequests = 0, mockedPreviewTtlSeconds = 60
  socket.addEventListener('message', event => { const message = JSON.parse(event.data); if (message.method === 'Fetch.requestPaused' && message.params.request.url.includes('/storage/materials/')) { mockedPreviewRequests++; const body = Buffer.from(JSON.stringify({ data: { state: 'ready', url: `https://preview.invalid/${mockedPreviewRequests}.webp`, expiresAt: new Date(Date.now() + mockedPreviewTtlSeconds * 1000).toISOString() }, error: null, meta: { requestId: `preview-${mockedPreviewRequests}` } })).toString('base64'); void call('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body }) } if (message.method === 'Network.requestWillBeSent') { requestUrls.set(message.params.requestId, message.params.request.url); if (message.params.request.url.includes('/api/v1/')) requests.push({ id: message.params.requestId, url: message.params.request.url }) } if (message.method === 'Network.loadingFinished') { const url = requestUrls.get(message.params.requestId); if (url?.includes('/api/v1/')) bytes.push({ id: message.params.requestId, url, bytes: message.params.encodedDataLength }) } if (!message.id || !pending.has(message.id)) return; const item = pending.get(message.id); pending.delete(message.id); message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result) })
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++commandId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value }
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable'); await call('Page.reload', { ignoreCache: true })
  await wait(() => evaluate("!!document.querySelector('.server-auth-card input:not([type=password])')"), 'sign-in form')
  await wait(() => evaluate("!document.querySelector('.server-auth-card form button')?.disabled"), 'session check')
  await evaluate("document.querySelector('.server-text-button').click()")
  await wait(() => evaluate("document.querySelectorAll('.server-auth-card input').length===3"), 'registration form')
  const email = `assets-read-${Date.now()}@forge.example`
  await evaluate("document.querySelector('.server-auth-card input').focus()"); await call('Input.insertText', { text: email }); await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab' }); await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab' }); await call('Input.insertText', { text: 'Asset Read Browser' }); await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab' }); await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab' }); await call('Input.insertText', { text: 'Forge-Asset-Read-Password-42!' })
  await evaluate("document.querySelector('.server-auth-card form button').click()")
  await wait(() => evaluate("document.querySelector('.server-context-trigger')?.innerText.includes('My First Project')"), 'registration and starter project')
  const projectId = await evaluate("fetch('/api/v1/projects').then(r=>r.json()).then(r=>r.data.projects[0].id)")
  const fixturePool = createPostgresPool(databaseUrl)
  let latestAssetId, latestVersionId, expectedAssetCount, expectedMaterialCount
  try {
    const repos = createPostgresRepositories(fixturePool), now = Date.now()
    expectedAssetCount=(await repos.assets.list(projectId)).filter(row=>!row.payload.deletedAt).length+102
    const existingMaterialCount=await fixturePool.query("SELECT count(*)::int AS count FROM material_metadata WHERE project_id=$1 AND payload->>'storageState' IN ('verified','referenced')",[projectId])
    expectedMaterialCount=existingMaterialCount.rows[0].count+101
    latestAssetId = randomUUID(); const latestAt = new Date(now).toISOString()
    await repos.assets.save(projectId, { id: latestAssetId, projectId, name: 'Read Pagination Latest', type: 'concept', currentVersionId: null, revision: 1, createdAt: latestAt, updatedAt: latestAt })
    const material = { id: `mock-${latestAssetId}`, uri: `mock://${latestAssetId}`, mediaType: 'application/octet-stream', mock: true }
    let parentVersionId = null
    for (let number = 1; number <= 5; number++) {
      const id = randomUUID(), createdAt = new Date(now + number).toISOString()
      const version = { id, projectId, assetId: latestAssetId, versionNumber: number, parentVersionId, restoredFromVersionId: null, createdAt, specificationSnapshot: {}, material, actualMetadata: {}, sourceSnapshot: {}, changeNote: 'browser pagination fixture' }
      await fixturePool.query('INSERT INTO asset_versions(id,project_id,asset_id,version_number,parent_version_id,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [id, projectId, latestAssetId, number, parentVersionId, createdAt, {}, material, {}, {}, version])
      parentVersionId = id
      latestVersionId = id
    }
    await fixturePool.query("UPDATE assets SET current_version_id=$3,payload=jsonb_set(payload,'{currentVersionId}',to_jsonb($3::text)) WHERE project_id=$1 AND id=$2", [projectId, latestAssetId, latestVersionId])
    for (let index = 0; index < 101; index++) { const createdAt = new Date(Date.UTC(2020, 0, 1) + index).toISOString(); const name = index === 0 ? 'Background texture pagination target' : `Read Pagination ${String(index).padStart(3, '0')}`; await repos.assets.save(projectId, { id: randomUUID(), projectId, name, type: 'concept', currentVersionId: null, revision: 1, createdAt, updatedAt: createdAt }) }
    const materials = Array.from({ length: 101 }, (_, index) => {
      const materialId = randomUUID(), createdAt = new Date(Date.UTC(2020, 0, 1) + index).toISOString()
      const originalFileName = index === 0 ? 'Sound effects pagination target.wav' : `Pagination material ${String(index).padStart(3, '0')}.txt`
      const mediaType = index === 0 ? 'audio/wav' : 'text/plain'
      const payload = { projectId, materialId, uri: `fixture://${projectId}/${materialId}`, originalFileName, mediaType, sizeBytes: 1, sha256: 'c'.repeat(64), actual: {}, mock: false, state: 'pinned', storageState: 'verified', createdAt }
      return { id: randomUUID(), project_id: projectId, material_id: materialId, uri: payload.uri, sha256: payload.sha256, size_bytes: 1, payload }
    })
    await fixturePool.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,payload)
      SELECT id,project_id,material_id,uri,sha256,size_bytes,payload FROM jsonb_to_recordset($1::jsonb)
      AS x(id text,project_id text,material_id text,uri text,sha256 text,size_bytes bigint,payload jsonb)`, [JSON.stringify(materials)])
  } finally { await fixturePool.end() }
  const assetDetailStart = requests.length
  const assetDetail = await evaluate(`fetch('/api/v1/projects/${projectId}/assets/${latestAssetId}').then(r=>r.json()).then(r=>r.data)`)
  const assetDetailRoute = `/api/v1/projects/${projectId}/assets/${latestAssetId}`
  await wait(() => requests.slice(assetDetailStart).filter(item => new URL(item.url).pathname === assetDetailRoute).length === 1, 'batched asset detail')
  const assetDetailRequests = requests.slice(assetDetailStart).filter(item => new URL(item.url).pathname === assetDetailRoute)
  assert.equal(assetDetail.versions.length, 5)
  assert.ok(assetDetail.versionMaterials)
  const legacyHomeStart = requests.length
  const legacyHomeAssetCount = await evaluate(`(async()=>{let cursor=null,count=0;do{const response=await fetch('/api/v1/projects/${projectId}/assets?paged=true'+(cursor?'&cursor='+encodeURIComponent(cursor):''));const page=(await response.json()).data;count+=page.assets.length;cursor=page.nextCursor}while(cursor);return count})()`)
  await wait(() => requests.slice(legacyHomeStart).filter(item => item.url.includes(`/api/v1/projects/${projectId}/assets?paged=true`)).length === Math.ceil(expectedAssetCount / 50), 'legacy home asset traversal')
  const legacyHomeRequests = requests.slice(legacyHomeStart).filter(item => item.url.includes(`/api/v1/projects/${projectId}/assets?paged=true`))
  const legacyHomeRequestIds = new Set(legacyHomeRequests.map(item => item.id))
  const legacyHomeAssetBytes = bytes.filter(item => legacyHomeRequestIds.has(item.id)).reduce((total, item) => total + item.bytes, 0)
  assert.equal(legacyHomeAssetCount, expectedAssetCount)
  await evaluate("document.querySelectorAll('.server-global-nav button')[2].click()")
  await wait(() => evaluate("!!document.querySelector('.server-global-assets')"), 'global asset library')
  await wait(() => evaluate("document.querySelectorAll('.server-global-assets .server-creation-item').length===50"), 'first global asset page')
  const libraryStart = requests.length
  const homeStart = requests.length
  await evaluate("document.querySelectorAll('.server-global-nav button')[0].click()")
  await wait(() => evaluate("!!document.querySelector('.home-project-grid')"), 'home')
  await wait(() => requests.slice(libraryStart).some(item => item.url.includes('/api/v1/library/assets/recent')), 'recent asset summary')
  await sleep(250)
  const homeApiRequests = requests.slice(homeStart)
  const homeRequestIds = new Set(homeApiRequests.map(item => item.id))
  const homeApiBytes = bytes.filter(item => homeRequestIds.has(item.id)).reduce((total, item) => total + item.bytes, 0)
  const homeAssetRequests = homeApiRequests.filter(item => item.url.includes('/api/v1/library/assets'))
  assert.equal(homeAssetRequests.length, 1); assert.ok(homeAssetRequests[0].url.includes('/recent'))
  const homeBytes = bytes.find(item => item.id === homeAssetRequests[0].id)?.bytes
  const globalStart = requests.length
  await evaluate("document.querySelectorAll('.server-global-nav button')[2].click()")
  await wait(() => requests.slice(globalStart).some(item => item.url.includes('/api/v1/library/assets?')), 'global asset page request')
  await wait(() => evaluate("document.querySelectorAll('.server-global-assets .server-creation-item').length===50"), 'global library first page')
  const firstPageBytes = bytes.filter(item => item.url.includes('/api/v1/library/assets?')).at(-1)?.bytes
  await evaluate("[...document.querySelectorAll('.workspace-page-actions button')].find(button=>button.innerText.includes('加载更多资产')).click()")
  await wait(() => evaluate("document.querySelectorAll('.server-global-assets .server-creation-item').length===100"), 'global library second page')
  await evaluate("[...document.querySelectorAll('.workspace-page-actions button')].find(button=>button.innerText.includes('加载更多资产')).click()")
  await wait(() => evaluate(`document.querySelectorAll('.server-global-assets .server-creation-item').length===${expectedAssetCount}`), 'global library last page')
  await wait(() => requests.slice(globalStart).filter(item => item.url.includes('/api/v1/library/assets?')).length === 3, 'three cursor page reads')
  const pageIds = new Set(requests.slice(globalStart).filter(item => item.url.includes('/api/v1/library/assets?')).map(item => item.id))
  const pageBytes = bytes.filter(item => pageIds.has(item.id)).map(item => item.bytes)
  assert.equal(new Set(await evaluate("Array.from(document.querySelectorAll('.server-global-assets .server-library-meta strong')).map(node=>node.innerText)")).size, expectedAssetCount)
  await call('Fetch.enable', { patterns: [{ urlPattern: '*storage/materials/*/preview*' }] })
  const previewPath = `/api/v1/projects/${projectId}/storage/materials/${randomUUID()}/preview`
  const previewPair = await evaluate(`import('/src/app/service-access/material-preview.ts').then(({getMaterialPreview})=>Promise.all([getMaterialPreview(${JSON.stringify(projectId)},'dedupe-material'),getMaterialPreview(${JSON.stringify(projectId)},'dedupe-material')]))`)
  assert.equal(mockedPreviewRequests, 1); assert.equal(previewPair[0].url, previewPair[1].url)
  mockedPreviewTtlSeconds = 10
  await evaluate(`import('/src/app/service-access/material-preview.ts').then(({getMaterialPreview,invalidateMaterialPreview})=>{invalidateMaterialPreview(${JSON.stringify(projectId)},'dedupe-material');return getMaterialPreview(${JSON.stringify(projectId)},'dedupe-material')})`)
  await evaluate(`import('/src/app/service-access/material-preview.ts').then(({getMaterialPreview})=>getMaterialPreview(${JSON.stringify(projectId)},'dedupe-material'))`)
  assert.equal(mockedPreviewRequests, 3)
  await call('Fetch.disable')
  const canvasAssetRequestStart = requests.length
  await evaluate("document.querySelectorAll('.server-global-nav button')[1].click()")
  await wait(() => evaluate("!!document.querySelector('.workspace-project-grid .workspace-project-tile')"), 'project index')
  await evaluate("[...document.querySelectorAll('.workspace-project-tile')].find(button=>button.innerText.includes('My First Project')).click()")
  await wait(() => evaluate("!!document.querySelector('.canvas-topbar-group button[aria-controls=canvas-resources]')"), 'canvas editor')
  const canvasAssetRoute = `/api/v1/projects/${projectId}/assets`
  const canvasResourceRequests = () => requests.slice(canvasAssetRequestStart).filter(item => new URL(item.url).pathname === canvasAssetRoute).length
  await wait(() => canvasResourceRequests()===1, 'canvas resource list preload')
  const canvasAssetRequest = requests.slice(canvasAssetRequestStart).find(item => new URL(item.url).pathname === canvasAssetRoute)
  const selectorOpenAt = Date.now()
  await evaluate("document.querySelector('.canvas-topbar-group button[aria-controls=canvas-resources]').click()")
  try { await wait(() => evaluate("document.querySelectorAll('.canvas-resources .canvas-resource-card').length===1"), 'canvas resources first load') }
  catch (error) { console.error('Canvas resource snapshot:', await evaluate(`fetch('/api/v1/projects/${projectId}/assets?limit=50').then(r=>r.json()).then(page=>JSON.stringify({body:document.body.innerText.slice(0,900),panel:!!document.querySelector('.canvas-resources'),cards:document.querySelectorAll('.canvas-resources .canvas-resource-card').length,assets:page.data.items.map(item=>({id:item.id,projectId:item.projectId,currentVersionId:item.currentVersionId,name:item.name})),requests:${JSON.stringify(requests.slice(canvasAssetRequestStart))}}))`)); throw error }
  const selectorOpenMs = Date.now() - selectorOpenAt
  assert.equal(canvasResourceRequests(), 1)
  await evaluate("document.querySelector('.canvas-panel-close').click()")
  await wait(() => evaluate("!document.querySelector('.canvas-resources')"), 'canvas resource selector closed')
  await evaluate("document.querySelector('.canvas-topbar-group button[aria-controls=canvas-resources]').click()")
  await wait(() => evaluate("document.querySelectorAll('.canvas-resources .canvas-resource-card').length===1"), 'canvas resources reopen')
  assert.equal(canvasResourceRequests(), 1)
  const canvasAddAt = Date.now()
  await evaluate("document.querySelector('.canvas-resource-item').click()")
  await wait(() => evaluate("document.querySelector('.canvas-resource-item')?.getAttribute('aria-pressed')==='true'"), 'resource selection')
  assert.equal(await evaluate("document.querySelector('.canvas-resource-footer button.primary')?.disabled"), false)
  await evaluate("document.querySelector('.canvas-resource-footer button.primary').click()")
  await wait(() => requests.slice(canvasAssetRequestStart).some(item => item.url.includes(`/api/v1/projects/${projectId}/canvases/`)), 'fixed-version resource added to canvas')
  await sleep(250)
  const canvasId = await evaluate(`fetch('/api/v1/projects/${projectId}/canvases').then(r=>r.json()).then(r=>r.data.canvases[0].id)`)
  const inspectionPool = createPostgresPool(databaseUrl)
  try {
    try { await wait(async () => (await inspectionPool.query('SELECT 1 FROM canvas_objects WHERE project_id=$1 AND document_id=$2', [projectId, canvasId])).rowCount > 0, 'canvas object persistence') }
    catch (error) { const rows=await inspectionPool.query('SELECT payload FROM canvas_objects WHERE project_id=$1 AND document_id=$2', [projectId, canvasId]); console.error('Canvas add snapshot:', JSON.stringify({rows:rows.rows,body:await evaluate("document.body.innerText.slice(-1000)"),requests:requests.slice(canvasAssetRequestStart)})); throw error }
    const saved = await inspectionPool.query('SELECT payload FROM canvas_objects WHERE project_id=$1 AND document_id=$2', [projectId, canvasId])
    const selected = saved.rows.find(row=>row.payload.references?.some(reference=>reference.assetId))
    assert.ok(selected)
    assert.equal(selected.payload.references[0].versionId, latestVersionId)
  } finally { await inspectionPool.end() }
  const canvasAddMs = Date.now() - canvasAddAt
  await evaluate("document.querySelector('.canvas-return-project').click()")
  await wait(() => evaluate("!!document.querySelector('.server-tabbar')"), 'project overview')
  await evaluate("document.querySelector('.server-tabbar [role=tab][id=project-tab-assets]').click()")
  await wait(() => evaluate("!!document.querySelector('.server-project-content .server-asset-filters')"), 'project asset filters')
  await evaluate("[...document.querySelectorAll('.server-asset-filters button')].find(button=>button.innerText.includes('图像与插画')).click()")
  await wait(() => evaluate("!![...document.querySelectorAll('.server-project-content button')].find(button=>button.innerText.includes('加载更多资产'))"), 'load more despite empty filtered page')
  const projectPageRequests = () => requests.slice(canvasAssetRequestStart).filter(item => new URL(item.url).pathname === canvasAssetRoute && new URL(item.url).searchParams.has('limit')).length
  for (let page = 0; page < 8 && !await evaluate("!![...document.querySelectorAll('.server-asset-row strong')].find(node=>node.innerText.includes('Background texture pagination target'))"); page++) {
    const previous = projectPageRequests()
    await evaluate("[...document.querySelectorAll('.server-project-content button')].find(button=>button.innerText.includes('加载更多资产')).click()")
    await wait(() => projectPageRequests() === previous + 1, `filtered project asset page ${page + 2}`)
    await wait(() => evaluate("!![...document.querySelectorAll('.server-project-content button')].find(button=>button.innerText.includes('加载更多资产'))||!![...document.querySelectorAll('.server-asset-row strong')].find(node=>node.innerText.includes('Background texture pagination target'))"), `filtered project page ${page + 2} control or matching asset`)
  }
  await wait(() => evaluate("!![...document.querySelectorAll('.server-asset-row strong')].find(node=>node.innerText.includes('Background texture pagination target'))"), 'filtered asset on later page')
  await evaluate("[...document.querySelectorAll('.server-asset-filters button')].find(button=>button.innerText==='音频').click()")
  await wait(() => evaluate("!![...document.querySelectorAll('.server-project-content button')].find(button=>button.innerText.includes('加载更多素材'))"), 'load more despite empty filtered material page')
  const materialPageRequests = () => requests.slice(canvasAssetRequestStart).filter(item => new URL(item.url).pathname === `/api/v1/projects/${projectId}/storage/materials` && new URL(item.url).searchParams.has('limit')).length
  for (let page = 0; page < 8 && !await evaluate("!![...document.querySelectorAll('.server-material-row strong')].find(node=>node.innerText.includes('Sound effects pagination target.wav'))"); page++) {
    const previous = materialPageRequests()
    await evaluate("[...document.querySelectorAll('.server-project-content button')].find(button=>button.innerText.includes('加载更多素材')).click()")
    await wait(() => materialPageRequests() === previous + 1, `filtered project material page ${page + 2}`)
    await wait(() => evaluate("!![...document.querySelectorAll('.server-project-content button')].find(button=>button.innerText.includes('加载更多素材'))||!![...document.querySelectorAll('.server-material-row strong')].find(node=>node.innerText.includes('Sound effects pagination target.wav'))"), `filtered material page ${page + 2} control or matching file`)
  }
  await wait(() => evaluate("!![...document.querySelectorAll('.server-material-row strong')].find(node=>node.innerText.includes('Sound effects pagination target.wav'))"), 'filtered material on later page')
  const canvasAssetPageBytes = bytes.find(item => item.id === canvasAssetRequest?.id)?.bytes ?? null
  console.log(JSON.stringify({ browserEvidence: 'independent Chrome asset pagination, canvas cache and preview cache', projectAssetCount: expectedAssetCount, projectCategoryPagination: 'reached graphics asset after empty filtered pages', projectMaterialCount: expectedMaterialCount, materialCategoryPagination: 'reached audio material after empty filtered pages', assetDetailVersionCount: assetDetail.versions.length, assetDetailRequests: assetDetailRequests.length, legacyDetailRequestEquivalent: 1 + assetDetail.versions.length, legacyHomeProjectAssetRequests: legacyHomeRequests.length, legacyHomeAssetEncodedBytes: legacyHomeAssetBytes, homeApiRequests: homeApiRequests.length, homeApiEncodedBytes: homeApiBytes, homeAssetRequests: homeAssetRequests.length, homeRecentRequestEncodedBytes: homeBytes, globalLibraryPages: pageBytes.length, firstPageEncodedBytes: firstPageBytes, pageEncodedBytes: pageBytes, canvasResourcePageRequests: 1, canvasAssetPageEncodedBytes: canvasAssetPageBytes, canvasResourceSelectorOpenRequests: 1, canvasResourceSelectorReopenRequests: 0, canvasSelectorOpenMs: selectorOpenMs, canvasAddCommitMs: canvasAddMs, canvasAddedVersionId: latestVersionId, duplicatePreviewLookups: 2, previewHttpRequests: 1, nearExpiryRefreshRequests: 2 }))
  console.log(`PASS: home uses the independent recent query; global pagination reads ${expectedAssetCount} assets without gaps or duplicates; project asset and material category filters page past empty first pages; reopening the canvas resource selector reuses its fresh page; adding a resource keeps its fixed version; preview lookups deduplicate and refresh near expiry.`)
} catch (error) { console.error('Browser server output:', logs.slice(-2500)); throw error } finally { socket?.close(); browser?.kill('SIGTERM'); api.kill('SIGTERM'); vite.kill('SIGTERM'); await sleep(250); await rm(profile, { recursive: true, force: true }); if (logs.includes('Forge-Asset-Read-Password-42!')) throw Error('Browser server logs contain the test password.') }
