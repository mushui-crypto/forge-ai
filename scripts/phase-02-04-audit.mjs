// Browser acceptance probe for Phase 02–04. Uses isolated localStorage and only Mock execution.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(value => value && existsSync(value))
if (!chrome) throw new Error('Chrome not found. Set CHROME_BIN to a Chrome or Chromium executable.')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const port = () => new Promise((resolve, reject) => { const server = net.createServer(); server.on('error', reject); server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(() => resolve(value)) }) })
const waitFor = async (fn, label, timeout = 20000) => { const end = Date.now() + timeout; while (Date.now() < end) { try { const value = await fn(); if (value) return value } catch {} await sleep(150) } throw new Error(`Timed out: ${label}`) }
const webPort = await port(), apiPort = await port(), debugPort = await port(), profile = await mkdtemp(path.join(os.tmpdir(), 'forge-p02-p04-'))
const screenshotDir = path.resolve('docs/audits/phase-02-04/screenshots')
await mkdir(screenshotDir, { recursive: true })
let api, vite, browser, ws
const checks = [], consoleErrors = [], networkFailures = [], httpErrors = []
try {
  api = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(apiPort), HOST: '127.0.0.1' }, stdio: 'ignore' })
  await waitFor(async () => (await fetch(`http://127.0.0.1:${apiPort}/api/v1/health`)).ok, 'local API')
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], { env: { ...process.env, FORGE_SERVER_PORT: String(apiPort) }, stdio: 'ignore' })
  await waitFor(async () => (await fetch(`http://127.0.0.1:${webPort}/`)).ok, 'Vite')
  const args = ['--headless=new', '--disable-gpu', `--remote-debugging-port=${debugPort}`, ...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`, `http://127.0.0.1:${webPort}/`]
  if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox')
  browser = spawn(chrome, args, { stdio: 'ignore' })
  const tab = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(item => item.type === 'page'), 'Chrome tab')
  ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(message.params.exceptionDetails?.text || 'Runtime exception')
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') consoleErrors.push(message.params.entry.text)
    if (message.method === 'Network.loadingFailed' && !message.params.canceled) networkFailures.push(message.params.errorText)
    if (message.method === 'Network.responseReceived' && message.params.response.status >= 400) httpErrors.push(`${message.params.response.status} ${message.params.response.url}`)
    if (!message.id || !pending.has(message.id)) return
    const { resolve, reject } = pending.get(message.id); pending.delete(message.id)
    message.error ? reject(new Error(message.error.message)) : resolve(message.result)
  })
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.text); return result.result.value }
  const check = (name, pass, detail = '') => { checks.push({ name, pass: Boolean(pass), detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`) }
  const attempt = async (name, fn) => { try { check(name, true, await fn()) } catch (error) { check(name, false, error instanceof Error ? error.message : String(error)) } }
  const click = async (text, exact = true) => {
    const ok = await evaluate(`(()=>{const els=[...document.querySelectorAll('button,a,[role="button"]')];const e=els.find(x=>${exact ? `x.innerText.trim()===${JSON.stringify(text)}` : `x.innerText.trim().includes(${JSON.stringify(text)})`});if(!e||e.disabled)return false;e.click();return true})()`)
    if (!ok) throw new Error(`No enabled control found: ${text}`)
  }
  const clickAria = async label => { const ok = await evaluate(`(()=>{const e=document.querySelector('[aria-label=${JSON.stringify(label)}]');if(!e||e.disabled)return false;e.click();return true})()`); if (!ok) throw new Error(`No enabled aria control found: ${label}`) }
  const fill = async (selector, value) => {
    const ok = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;const p=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
    if (!ok) throw new Error(`No input found: ${selector}`)
  }
  const capture = async name => { await evaluate('window.scrollTo(0,0)'); await sleep(200); const result = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); await writeFile(path.join(screenshotDir, name), Buffer.from(result.data, 'base64')) }
  const navigate = async url => { await call('Page.navigate', { url }); await waitFor(() => evaluate(`document.readyState==='complete'`), 'document ready'); await sleep(250) }
  await call('Page.enable'); await call('Runtime.enable'); await call('Log.enable'); await call('Network.enable')
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await waitFor(() => evaluate(`!!document.querySelector('.app-shell')`), 'main app')
  await attempt('Page load: main workspace', async () => { await capture('00-dashboard.png'); return 'dashboard rendered' })

  await attempt('P02: canvas loads with project objects and local persistence', async () => {
    await evaluate(`location.hash='canvas'`)
    await waitFor(() => evaluate(`!!document.querySelector('.canvas-workspace .canvas-object')`), 'canvas objects')
    await capture('01-p02-canvas.png')
    const values = await evaluate(`(()=>({count:document.querySelectorAll('.canvas-object').length,project:document.querySelector('.canvas-workspace')?.innerText.includes('Ashfall'),saved:!!localStorage.getItem('forge-canvas-v1-ashfall')}))()`)
    assert.ok(values.count > 0 && values.project && values.saved)
    return `${values.count} objects; Ashfall key present`
  })
  await attempt('P02: mock generation creates a task-linked canvas result and formal asset', async () => {
    await fill('.canvas-prompt textarea', 'SoulPact 暗影剑士 Stylized Dark Fantasy')
    await click('生成')
    await waitFor(() => evaluate(`document.body.innerText.includes('演示结果已添加到画布')`), 'mock generation result', 15000)
    await capture('02-p02-canvas-result.png')
    const generated = await evaluate(`(()=>{const d=JSON.parse(localStorage.getItem('forge-canvas-v1-ashfall')||'[]');const e=JSON.parse(localStorage.getItem('forge-execution-v1')||'{}');const o=d.filter(x=>x.result).at(-1);const r=e.runs?.find(x=>x.id===o?.source?.match(/Run ([^ ·]+)/)?.[1]);return {result:!!o,taskLinked:!!r&&r.status==='succeeded',canvasArtifact:e.artifacts?.some(a=>a.canvasObjectId===o?.id&&a.taskRunId===r?.id),resultName:o?.name,source:o?.source}})()`)
    assert.ok(generated.result && generated.taskLinked && generated.canvasArtifact, JSON.stringify(generated))
    await clickAria('画布信息与属性')
    await click('保存为资产')
    await waitFor(() => evaluate(`!!document.querySelector('.canvas-save-modal')`), 'save asset dialog')
    await capture('03-p02-save-asset.png')
    await click('保存资产')
    await waitFor(() => evaluate(`(()=>{const d=JSON.parse(localStorage.getItem('forge-demo-data-v1')||'{}');return d.assets?.some(a=>a.versions.some(v=>v.source.includes('角色概念画布')))&&JSON.parse(localStorage.getItem('forge-execution-v1')||'{}').artifacts?.some(a=>a.assetId&&a.assetVersionId&&a.canvasObjectId)})()`), 'asset and provenance persisted')
    await capture('04-p02-asset-saved.png')
    return 'Mock TaskRun → canvas artifact → AssetVersion reference saved'
  })
  await attempt('P02: refresh restores canvas data', async () => {
    const previousTimeOrigin = await evaluate('performance.timeOrigin')
    await call('Page.reload')
    await waitFor(() => evaluate(`performance.timeOrigin>${previousTimeOrigin}`), 'page reload')
    await waitFor(() => evaluate(`!!document.querySelector('.canvas-workspace .canvas-object')`), 'canvas after refresh')
    const count = await evaluate(`document.querySelectorAll('.canvas-object').length`)
    assert.ok(count > 0)
    await capture('05-p02-canvas-restored.png')
    return `${count} canvas objects reloaded`
  })

  await attempt('P03: standalone Asset prototype loads and exposes all six screens', async () => {
    await navigate(`http://127.0.0.1:${webPort}/?phase03=1#detail`)
    await waitFor(() => evaluate(`!!document.querySelector('.p3-shell')`), 'phase 03 prototype')
    await capture('06-p03-asset-detail.png')
    const tabs = await evaluate(`[...document.querySelectorAll('.p3-tabs button')].map(e=>e.innerText.trim())`)
    assert.deepEqual(tabs, ['资产详情', '资产规范', '版本历史', '版本对比', '资产演化', '生命周期'])
    return tabs.join(' / ')
  })
  await attempt('P03: specification save is demonstrably a no-op', async () => {
    await click('资产规范'); await waitFor(() => evaluate(`document.body.innerText.includes('目标尺寸')`), 'specification screen'); await capture('07-p03-asset-specification.png')
    const before = await evaluate(`localStorage.getItem('forge-demo-data-v1')`)
    await click('保存规范'); await waitFor(() => evaluate(`document.body.innerText.includes('演示模式：规范未保存')`), 'specification notice')
    await capture('08-p03-spec-save-noop.png')
    const persisted = await evaluate(`localStorage.getItem('forge-demo-data-v1')`)
    assert.equal(persisted, before)
    return 'Save button reports specification was not saved; no shared asset record'
  })
  await attempt('P03: version controls expose static history and do not create a persisted version', async () => {
    await click('版本历史'); await waitFor(() => evaluate(`document.body.innerText.includes('4 个版本')`), 'version history'); await capture('09-p03-version-history.png')
    await click('资产详情'); await waitFor(() => evaluate(`document.body.innerText.includes('暗影剑士')`), 'asset detail')
    const before = await evaluate(`localStorage.getItem('forge-demo-data-v1')`)
    await click('创建新版本'); await waitFor(() => evaluate(`document.body.innerText.includes('新版本创建将在正式开发时接入')`), 'version creation notice')
    await capture('10-p03-version-create-noop.png')
    const after = await evaluate(`localStorage.getItem('forge-demo-data-v1')`)
    assert.equal(after, before)
    return 'Four hard-coded versions render; create-version control reports not implemented'
  })
  for (const [label, screen, filename] of [['comparison', '版本对比', '11-p03-version-comparison.png'], ['lineage', '资产演化', '12-p03-lineage.png'], ['lifecycle', '生命周期', '13-p03-lifecycle.png']]) {
    await attempt(`P03: ${label} view renders`, async () => { await click(screen); await sleep(150); await capture(filename); return 'view rendered from prototype state' })
  }

  await attempt('P04: project Workflow Studio loads template and editable definition', async () => {
    await navigate(`http://127.0.0.1:${webPort}/#workflow`)
    await waitFor(() => evaluate(`!!document.querySelector('.app-shell')`), 'main app workflow')
    await click('打开高级编辑器')
    await waitFor(() => evaluate(`!!document.querySelector('.phase04')`), 'phase04 editor')
    await capture('14-p04-workflow-templates.png')
    await click('使用模板创建工作流')
    await waitFor(() => evaluate(`!!document.querySelector('.p4-studio')`), 'workflow studio')
    const data = await evaluate(`(()=>({nodes:document.querySelectorAll('.p4-node').length,edges:document.querySelectorAll('.p4-edge').length||document.querySelectorAll('.p4-edges path').length}))()`)
    assert.ok(data.nodes >= 5, JSON.stringify(data))
    await capture('15-p04-workflow-studio.png')
    return `${data.nodes} nodes; editable template copy opened`
  })
  await attempt('P04: Agent plans a project-scoped Task and starts a linked WorkflowRun', async () => {
    await click('启动 Agent')
    await waitFor(() => evaluate(`!!document.querySelector('input[aria-label="自然语言任务"]')`), 'agent task form')
    await fill('input[aria-label="自然语言任务"]', '根据项目视觉规范完善暗影剑士角色概念，并准备游戏资产制作。')
    await click('发送')
    await waitFor(() => evaluate(`[...document.querySelectorAll('button')].some(e=>e.innerText.trim()==='确认并启动')`), 'Agent plan approval', 15000)
    await capture('16-p04-agent-plan.png')
    await click('确认并启动')
    await waitFor(() => evaluate(`document.body.innerText.includes('进入人工审核')`), 'workflow human review', 45000)
    await capture('17-p04-workflow-running.png')
    const linked = await evaluate(`(()=>{const s=JSON.parse(localStorage.getItem('forge-execution-v1')||'{}');const t=s.tasks?.find(x=>x.source==='workflow'&&x.description.includes('完善暗影剑士'));const r=t&&s.runs?.find(x=>x.id===t.latestRunId);const w=r&&s.workflowRuns?.find(x=>x.id===r.workflowRunIds?.[0]);return {task:!!t,run:!!r&&r.projectId===t?.projectId,workflow:!!w&&w.taskRunId===r?.id&&w.projectId===t?.projectId,status:w?.status}})()`)
    assert.ok(linked.task && linked.run && linked.workflow, JSON.stringify(linked))
    return `Task → TaskRun → WorkflowRun linked; status ${linked.status}`
  })
  await attempt('P04: Human Review approval continues the run and creates an asset artifact', async () => {
    await click('进入人工审核')
    await waitFor(() => evaluate(`!!document.querySelector('.p4-review-grid')`), 'human review screen')
    await capture('18-p04-human-review.png')
    await fill('.p4-review-grid textarea', '批准：角色轮廓和配色符合项目方向。')
    await click('批准结果')
    await waitFor(() => evaluate(`(()=>{const s=JSON.parse(localStorage.getItem('forge-execution-v1')||'{}');const w=s.workflowRuns?.find(x=>x.legacySnapshot?.reviews?.some(r=>r.status==='approved'));return w?.status==='succeeded'&&!!w.legacySnapshot.outputAssetId&&s.artifacts?.some(a=>a.taskRunId===w.taskRunId&&a.assetId===w.legacySnapshot.outputAssetId)})()`), 'approved output artifact', 30000)
    await waitFor(() => evaluate(`JSON.parse(localStorage.getItem('forge-demo-data-v1')||'{}').assets?.some(a=>a.id.startsWith('phase04-'))`), 'asset library entry', 15000)
    const lineage = await evaluate(`(()=>{const e=JSON.parse(localStorage.getItem('forge-execution-v1')||'{}'),d=JSON.parse(localStorage.getItem('forge-demo-data-v1')||'{}');const w=e.workflowRuns.find(x=>x.legacySnapshot?.reviews?.some(r=>r.status==='approved'));const a=d.assets.find(x=>x.id===w?.legacySnapshot.outputAssetId);return {workflow:w?.status,review:w?.legacySnapshot.reviews?.at(-1)?.status,asset:a?.id,versionCount:a?.versions?.length,artifact:e.artifacts.some(x=>x.taskRunId===w?.taskRunId&&x.assetId===a?.id)}})()`)
    await capture('19-p04-workflow-completed.png')
    assert.ok(lineage.workflow === 'succeeded' && lineage.review === 'approved' && lineage.asset && lineage.artifact, JSON.stringify(lineage))
    await click('查看输出资产')
    await waitFor(() => evaluate(`location.hash==='#detail'&&!!document.querySelector('.detail-grid')`), 'final asset detail')
    await capture('20-p04-final-asset-detail.png')
    return JSON.stringify(lineage)
  })
  await attempt('P04: browser refresh restores task, WorkflowRun, review and asset association', async () => {
    const currentUrl = await evaluate('location.href')
    await navigate(currentUrl)
    await waitFor(() => evaluate(`!!document.querySelector('.app-shell')`), 'app after workflow reload')
    const state = await evaluate(`(()=>{const e=JSON.parse(localStorage.getItem('forge-execution-v1')||'{}'),d=JSON.parse(localStorage.getItem('forge-demo-data-v1')||'{}');const w=e.workflowRuns?.find(x=>x.legacySnapshot?.reviews?.some(r=>r.status==='approved'));return !!w&&w.status==='succeeded'&&d.assets?.some(a=>a.id===w.legacySnapshot.outputAssetId)})()`)
    assert.ok(state)
    await capture('21-p04-refresh-restored.png')
    return 'approved WorkflowRun and generated Asset remain linked after reload'
  })

  const diagnostics = await evaluate(`(()=>({brokenImages:[...document.images].filter(i=>i.complete&&!i.naturalWidth).map(i=>i.src),visibleText:document.body.innerText.slice(0,40)}))()`)
  check('Runtime diagnostics: no broken images on final page', diagnostics.brokenImages.length === 0, diagnostics.brokenImages.join(', ') || 'none')
  const expectedFavicon404 = httpErrors.some(item => item.endsWith('/favicon.ico'))
  const unexpectedConsoleErrors = consoleErrors.filter(item => !(expectedFavicon404 && item.includes('404 (Not Found)')))
  const unexpectedHttpErrors = httpErrors.filter(item => !item.endsWith('/favicon.ico'))
  check('Runtime diagnostics: no uncaught console/runtime errors', unexpectedConsoleErrors.length === 0, unexpectedConsoleErrors.slice(0, 4).join(' | ') || 'none')
  check('Runtime diagnostics: no failed network resources', networkFailures.length === 0, networkFailures.slice(0, 4).join(' | ') || 'none')
  check('Runtime diagnostics: no unexpected HTTP error responses', unexpectedHttpErrors.length === 0, `${unexpectedHttpErrors.slice(0, 8).join(' | ') || 'none'}${expectedFavicon404 ? ' (browser-requested favicon.ico 404 ignored)' : ''}`)
} catch (error) {
  checks.push({ name: 'Audit harness', pass: false, detail: error instanceof Error ? error.stack : String(error) })
  console.error(error)
} finally {
  ws?.close(); browser?.kill(); vite?.kill(); api?.kill(); await sleep(250); await rm(profile, { recursive: true, force: true })
}
const result = { generatedAt: new Date().toISOString(), passed: checks.filter(x => x.pass).length, failed: checks.filter(x => !x.pass).length, checks }
await writeFile(path.resolve('docs/audits/phase-02-04/browser-results.json'), JSON.stringify(result, null, 2) + '\n')
console.log(`\nBrowser audit: ${result.passed} passed, ${result.failed} failed. Screenshots: ${screenshotDir}`)
if (result.failed) process.exitCode = 1
