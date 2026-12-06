import assert from 'node:assert/strict'
import test from 'node:test'
import { extractProjectContextSummary } from '../src/agent/project-context-proposal.ts'
import { withBrowserFailureEvidence, materialEvidencePlugin } from './lib/browser-failure-evidence.mjs'
import { createMaterialFixture } from './lib/item35-browser-fixture.mjs'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

test('extractProjectContextSummary extracts description, visualStyle, and constraints from Director plan', () => {
  const sample = [
    '# 《钟楼余烬》基础设定',
    '',
    '## 核心玩法',
    '玩家扮演巡夜人，在封闭旧城中探索街区、解开钟楼机关并收集线索。',
    '',
    '## 视觉风格',
    '暗黑奇幻手绘厚涂，低饱和冷灰基调搭配暖琥珀光源。',
    '',
    '## 创作约束',
    '- 分辨率固定 1920x1080，保持 60fps',
    '- 不使用现代热兵器元素',
    '- 单周目流程控制在 20 分钟内',
  ].join('\n')

  const summary = extractProjectContextSummary(sample)
  assert.match(summary.description, /巡夜人/)
  assert.match(summary.visualStyle, /暗黑奇幻手绘厚涂/)
  assert.deepEqual(summary.constraints, [
    '分辨率固定 1920x1080，保持 60fps',
    '不使用现代热兵器元素',
    '单周目流程控制在 20 分钟内',
  ])
})

test('real browser interactions verify export flow, canvas save sync, asset auto-selection, and send states', { timeout: 90000 }, async t => withBrowserFailureEvidence(async evidence => {
  const user = { id: 'u1', email: 'creator@forge.example', displayName: 'Creator' }
  const project = {
    id: 'p1',
    name: '钟楼测试项目',
    role: 'owner',
    revision: 3,
    updatedAt: '2026-12-03T12:00:00Z',
    deletionState: null,
  }
  const assets = [
    { id: 'asset-first', name: '巡夜人主视觉', type: 'image', revision: 2, currentVersionId: 'ver-1', description: '主角立绘说明', tags: ['主角', '立绘'], deletedAt: null },
    { id: 'asset-second', name: '钟楼场景概念', type: 'image', revision: 1, currentVersionId: 'ver-2', description: '场景草图', tags: ['场景'], deletedAt: null },
  ]
  const assetDetails = {
    'asset-first': {
      asset: assets[0],
      versions: [{ id: 'ver-1', versionNumber: 1, createdAt: '2026-12-03T10:00:00Z', source: { kind: 'manual' }, material: { id: 'mat-1', mediaType: 'image/png', originalFileName: 'guard.png', sizeBytes: 1024 } }],
      versionMaterials: { 'ver-1': [] },
    },
    'asset-second': {
      asset: assets[1],
      versions: [{ id: 'ver-2', versionNumber: 1, createdAt: '2026-12-03T10:00:00Z', source: { kind: 'manual' }, material: { id: 'mat-2', mediaType: 'image/png', originalFileName: 'tower.png', sizeBytes: 2048 } }],
      versionMaterials: { 'ver-2': [] },
    },
  }
  const conversationDetail = {
    conversation: { id: 'c1', projectId: 'p1', canvasId: 'canvas-1', title: '基础设定', lastMessageAt: '2026-12-03T12:00:00Z' },
    messages: [
      { id: 'm1', role: 'user', kind: 'prompt', content: '生成基础设定' },
      { id: 'm2', role: 'assistant', kind: 'reply', content: '## 核心玩法\n玩家在封闭旧城巡夜探索。', runId: 'run-1' },
    ],
    runs: [{ id: 'run-1', messageId: 'm1', status: 'completed', jobState: 'completed', controlRequested: null, steps: [{ id: 's1', title: '生成设定', status: 'succeeded' }] }],
    invocations: [],
    progress: { version: 1, runs: [] },
  }

  let addTextCalls = 0
  const vite = await createMaterialFixture({
    server: { host: '127.0.0.1', port: 0 },
    plugins: [materialEvidencePlugin(), {
      name: 'uiux-8points-http-fixture',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url?.split('?')[0] ?? ''
          if (url === '/uiux-probe') {
            res.setHeader('content-type', 'text/html')
            res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" class="app-shell"></div>')
            return
          }
          const reply = data => {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ data, error: null, meta: { requestId: 'uiux-fixture' } }))
          }
          if (url === '/api/v1/auth/session' || url === '/api/v1/auth/me') { reply({ user, csrfToken: 'csrf-fixture' }); return }
          if (url === '/api/v1/projects') { reply({ projects: [project], items: [project], nextCursor: null }); return }
          if (url === '/api/v1/canvas-drafts' || url === '/api/v1/drafts') { reply({ drafts: [], items: [], nextCursor: null }); return }
          if (url === '/api/v1/projects/p1') { reply({ project, context: { description: '', visualStyle: '', constraints: [] } }); return }
          if (url === '/api/v1/projects/p1/assets') { reply({ items: assets, assets, nextCursor: null }); return }
          if (url === '/api/v1/projects/p1/assets/asset-first') { reply(assetDetails['asset-first']); return }
          if (url === '/api/v1/projects/p1/assets/asset-second') { reply(assetDetails['asset-second']); return }
          if (url === '/api/v1/projects/p1/storage/materials') { reply({ items: [], materials: [], nextCursor: null }); return }
          if (url === '/api/v1/projects/p1/storage/uploads') { reply({ items: [], uploads: [] }); return }
          if (url === '/api/v1/projects/p1/visual-anchors') { reply({ styleAnchor: null, characterAnchors: [] }); return }
          if (url === '/api/v1/projects/p1/conversations/c1') { reply(conversationDetail); return }
          if (url.startsWith('/api/v1/')) { reply({ items: [] }); return }
          next()
        })
      },
    }],
  })

  let browser
  t.after(async () => {
    await browser?.close()
    await vite.close()
  })
  await vite.listen()
  browser = await openChrome({ evidence })
  const baseUrl = vite.resolvedUrls.local[0]

  // 1. ExportWorkspace: real create -> generate async transition, failure retry, and download guidance
  await browser.navigate(`${baseUrl}uiux-probe`)
  await browser.evaluate(`(async () => {
    const refresh = await import('/@react-refresh')
    refresh.default.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => type => type
    window.__vite_plugin_react_preamble_installed__ = true

    const { React, createRoot } = await import('/__item35/runtime.mjs')
    const { ExportWorkspace } = await import('/src/export/ExportWorkspace.tsx')

    const records = []
    let createCalls = 0
    let generateCalls = 0
    let downloadCalls = 0
    window.__exportStats = () => ({ createCalls, generateCalls, downloadCalls })

    const backend = {
      load: async () => ({
        assets: [{
          asset: { id: 'a1', name: '巡夜人立绘', type: 'image', currentVersionId: 'v1' },
          versions: [{ id: 'v1', versionNumber: 1, material: { mediaType: 'image/png', originalFileName: 'guard.png', sizeBytes: 512 }, source: { kind: 'manual' } }],
        }],
        records: [...records],
      }),
      create: async (format) => {
        createCalls++
        const rec = {
          id: 'exp-1',
          format,
          status: 'prepared',
          createdAt: '2026-12-03T12:00:00Z',
          sourceSnapshot: [{
            asset: { id: 'a1', name: '巡夜人立绘' },
            version: { id: 'v1', versionNumber: 1 },
            material: { originalFileName: 'guard.png', mediaType: 'image/png', sizeBytes: 512 },
          }],
        }
        records.unshift(rec)
        return rec
      },
      generate: async id => {
        generateCalls++
        const rec = records.find(item => item.id === id)
        if (generateCalls === 1) {
          rec.status = 'failed'
          rec.failure = { message: '生成服务超时', retryable: true }
          throw new Error('生成服务超时')
        }
        rec.status = 'ready'
        rec.failure = undefined
        rec.file = { fileName: 'forge-export.zip', mediaType: 'application/zip', sizeBytes: 128, sha256: 'abc123' }
      },
      download: async () => {
        downloadCalls++
        return { bytes: new Blob(['PK']), fileName: 'forge-export.zip' }
      },
    }

    const host = document.getElementById('root')
    window.__probeRoot = createRoot(host)
    window.__probeRoot.render(React.createElement(ExportWorkspace, { backend }))
    return true
  })()`)

  await browser.wait('document.querySelector(".export-source-check input[type=checkbox]") !== null', 'export asset checkbox')
  await browser.clickSelector('.export-source-check input[type=checkbox]')
  await browser.wait('[...document.querySelectorAll("button")].some(b => b.textContent.includes("创建并生成导出") && !b.disabled)', 'one-step export button enabled')
  await browser.clickSelector('.export-options button.ui-button.primary')
  await browser.wait('document.querySelector("[role=alert]")?.textContent?.includes("生成服务超时")', 'first generate failure alert')
  await browser.wait('[...document.querySelectorAll("button")].some(b => b.textContent.includes("重试生成"))', 'retry generate button visible')
  await browser.click('重试生成')
  await browser.wait('document.body.innerText.includes("文件就绪") && document.querySelector(".export-download-hint")?.textContent?.includes("下载多个文件")', 'export ready and download hint')
  await browser.click('下载文件')
  await browser.wait('document.querySelector("[role=status].export-success")?.textContent?.includes("下载多个文件")', 'download notice guidance')
  const exportStats = await browser.evaluate('window.__exportStats()')
  assert.deepEqual(exportStats, { createCalls: 1, generateCalls: 2, downloadCalls: 1 })

  // 2. DirectorThread: add-to-canvas status updates from waiting-save to saved when canvasSaveState becomes Saved
  await browser.evaluate(`(async () => {
    const { React } = await import('/__item35/runtime.mjs')
    const { DirectorThread } = await import('/src/server-mode/Director.tsx')

    window.__addTextCalls = 0
    function DirectorSaveProbe() {
      const [saveState, setSaveState] = React.useState('Unsaved')
      window.__setCanvasSaveState = setSaveState
      const canvasActions = React.useRef({
        addText: () => { window.__addTextCalls++; return true },
        selectedProductionTask: () => undefined,
      })
      return React.createElement(DirectorThread, {
        active: { projectId: 'p1', conversationId: 'c1', canvasId: 'canvas-1' },
        userId: 'u1',
        canWrite: true,
        compact: true,
        canvasActions,
        canvasSaveState: saveState,
        onSubmitted: () => {},
        onCompleted: () => {},
      })
    }
    window.__probeRoot.render(React.createElement(DirectorSaveProbe))
    return true
  })()`)

  await browser.wait('document.querySelector("button[aria-label=\'转为画布文本\']") !== null', 'add-to-canvas action rendered')
  await browser.clickSelector('button[aria-label="转为画布文本"]')
  await browser.wait('document.querySelector(".director-reply-feedback")?.textContent === "已添加到画布，等待保存。"', 'waiting save feedback')
  addTextCalls = await browser.evaluate('window.__addTextCalls')
  assert.equal(addTextCalls, 1)
  await browser.evaluate('window.__setCanvasSaveState("Saved")')
  await browser.wait('document.querySelector(".director-reply-feedback")?.textContent === "已添加到画布并保存。"', 'saved feedback after canvas save')

  // 3. Sending states: never show "重试发送" while sending/submitting; show only after failure
  await browser.evaluate(`(async () => {
    const { React } = await import('/__item35/runtime.mjs')
    const { CreationHome } = await import('/src/server-mode/CreationHome.tsx')
    const { AgentComposer } = await import('/src/components/canvas/AgentComposer.tsx')

    function SendingProbe() {
      const [homeSending, setHomeSending] = React.useState(true)
      const [homeRetrying, setHomeRetrying] = React.useState(true)
      const [composerText, setComposerText] = React.useState('生成主角立绘')
      const [composerFailed, setComposerFailed] = React.useState(false)
      window.__setHomeSendState = (sending, retrying) => { setHomeSending(sending); setHomeRetrying(retrying) }

      return React.createElement('div', null,
        React.createElement(CreationHome, {
          projects: [{ id: 'p1', name: '钟楼测试项目', role: 'owner', updatedAt: '2026-12-03T12:00:00Z', revision: 1 }],
          entries: [],
          projectId: 'p1',
          assets: [],
          prompt: '创建一个横版动作原型',
          onPrompt: () => {},
          onSelect: () => {},
          onCreate: () => {},
          onEntry: () => {},
          onAsset: () => {},
          onSend: () => {},
          onTools: () => {},
          sending: homeSending,
          sendDisabled: false,
          retrying: homeRetrying,
          draftBusy: false,
        }),
        React.createElement(AgentComposer, {
          label: '继续对话',
          value: composerText,
          onChange: setComposerText,
          sendLabel: composerFailed ? '重试发送' : '发送',
          disabled: false,
          onSend: () => new Promise(resolve => { window.__resolveComposerSend = ok => { if (!ok) setComposerFailed(true); resolve(ok) } }),
        }),
      )
    }
    window.__probeRoot.render(React.createElement(SendingProbe))
    return true
  })()`)

  await browser.wait('document.querySelector(".home-submit")?.getAttribute("aria-label") === "发送中…"', 'CreationHome shows 发送中… while sending even when retrying=true')
  await browser.evaluate('window.__setHomeSendState(false, true)')
  await browser.wait('document.querySelector(".home-submit")?.getAttribute("aria-label") === "重试发送"', 'CreationHome shows 重试发送 only after sending finishes with retrying=true')

  await browser.clickSelector('.canvas-agent-composer button[type="submit"]')
  await browser.wait('document.querySelector(".canvas-agent-composer button[type=submit]")?.getAttribute("aria-label") === "发送中…"', 'AgentComposer shows 发送中… while in flight')
  await browser.evaluate('window.__resolveComposerSend(false)')
  await browser.wait('document.querySelector(".canvas-agent-composer button[type=submit]")?.getAttribute("aria-label") === "重试发送"', 'AgentComposer shows 重试发送 after failed send')

  // 4. ServerModeWorkspace assets tab: auto-selects first asset + custom upload button triggers hidden file input
  await browser.navigate(`${baseUrl}?view=assets&project=p1`)
  await browser.wait('document.querySelector(".server-asset-metadata")?.textContent?.includes("巡夜人主视觉")', 'first asset auto-selected and detail rendered')
  const uploadCheck = await browser.evaluate(`(() => {
    const btn = document.querySelector('button.server-file-picker')
    const input = document.querySelector('input[type="file"][aria-label="选择上传素材文件"]')
    if (!btn || !input) return { ok: false, hasBtn: Boolean(btn), hasInput: Boolean(input) }
    let clicked = 0
    input.click = () => { clicked++ }
    btn.click()
    return {
      ok: true,
      buttonText: btn.textContent.trim(),
      inputHidden: input.hidden === true,
      clicked,
    }
  })()`)
  assert.equal(uploadCheck.ok, true)
  assert.equal(uploadCheck.buttonText, '上传素材')
  assert.equal(uploadCheck.inputHidden, true)
  assert.equal(uploadCheck.clicked, 1)
}))
