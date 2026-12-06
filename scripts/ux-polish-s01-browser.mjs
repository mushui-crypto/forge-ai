import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

const vite = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
const evidence = process.env.FORGE_UX_EVIDENCE_DIR
let browser

try {
  await vite.listen()
  browser = await openChrome()
  const consoleErrors = []
  browser.onEvent('Runtime.consoleAPICalled', event => {
    if (event.type === 'error') {
      consoleErrors.push(event.args.map(arg => arg.description ?? arg.value).join(' '))
    }
  })

  const origin = vite.resolvedUrls.local[0]
  await browser.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      document.cookie = 'forge_csrf=fixture-token; path=/'
      const storage = sessionStorage
      const fixture = window.uxFixture = {
        mode: storage.getItem('ux-fixture-mode') || 'idle-empty',
        hidden: false,
        requests: [],
        controlCalls: [],
        setMode(next) {
          fixture.mode = next
          storage.setItem('ux-fixture-mode', next)
        },
        visibility(hidden) {
          fixture.hidden = hidden
          document.dispatchEvent(new Event('visibilitychange'))
        },
        seedDirectorTarget(enabled) {
          if (enabled) {
            storage.setItem('forge-director-target:user', JSON.stringify({ projectId: 'project', canvasId: 'canvas', conversationId: 'thread' }))
          } else {
            storage.removeItem('forge-director-target:user')
          }
        },
      }
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => fixture.hidden })

      const now = new Date().toISOString()
      const past = new Date(Date.now() - 9000).toISOString()
      const user = { id: 'user', email: 'fixture@example.test', displayName: 'Fixture' }
      const project = { id: 'project', name: 'SoulPact R1', revision: 1, role: 'owner', updatedAt: now }
      const doc = { id: 'canvas', projectId: project.id, revision: 1, objectIds: [], createdAt: now, updatedAt: now }
      const conversation = { id: 'thread', projectId: project.id, canvasId: doc.id, title: 'SoulPact R1 S01' }

      const streamingMarkdown = [
        '**推荐 A，待确认。**更适配横版探索与双单位战斗',
        '',
        '**P0 决策格式：**可回复“1A、2A、3A、4A、5A、6A”',
        '',
        '**即时战斗成立：**移动、攻击、受击与掉落反馈清晰',
      ].join('\\n')

      const artifactMarkdown = [
        '# 1. 总览',
        '',
        '**推荐 A，待确认。**更适配横版探索与双单位战斗，兼顾前线站位与切换手感。',
        '',
        '**P0 决策格式：**可回复“1A、2A、3A、4A、5A、6A”以便一次性确认当前阶段配置。',
        '',
        '**即时战斗成立：**移动、攻击、受击与掉落反馈清晰，前置中文**粗体内容（含括号）**后置中文。',
        '',
        '测试\`代码内**不解析**\`以及\\\\*\\\\*转义不解析\\\\*\\\\*。',
        '',
        '## 2. 核心规则',
        '',
        '### 2.1 不可自行变更的基线',
        '',
        '### 2.2 角色与战斗边界',
        '',
        '## 3. P0 方案对比',
        '',
        '| 决策项 | 选项 A（推荐） | 选项 B（备选） | 对 R1 范围与体验的影响 |',
        '| --- | --- | --- | --- |',
        '| **1. 战斗视角** | 横版即时双单位切换与协同进攻 | 回合制站桩棋盘与固定出手顺序 | 保留实时走位、受击硬直与技能打断反馈，玩家十分钟内可验证核心手感 |',
        '| **2. 美术方向** | 暗黑像素工业风与高对比受击闪白 | 写实半厚涂立绘加静态过场卡片 | 统一横版像素与帧动画制作管线，显著降低首周资产返工成本 |',
        '| **3. 关卡结构** | 三段式探索接 Boss 试炼房 | 单一竞技场无尽波次刷怪模式 | 兼顾探索节奏、资源掉落与阶段性 Boss 检验闭环 |',
        '',
        '## 4. 任务排期',
        '',
        '| 任务编号 | 模块 | 核心产出物 | 依赖前置 | 验收标准 |',
        '| --- | --- | --- | --- | --- |',
        '| T01 | 主角控制器 | 移动、跳跃、轻重击与闪避无敌帧 | 无 | 60fps 响应稳定，受击硬直和输入缓冲不丢帧 |',
        '| T02 | 伙伴 AI | 跟随、集火与合体技信号触发 | T01 | 切换角色时冷却继承且不穿墙卡死 |',
        '| T03 | 敌人与掉落 | 巡逻警戒、受击反馈与晶核掉落 | T01 | 击杀必掉资源且拾取音效字幕同步 |',
        '',
        '## 5. 超宽溢出兜底表',
        '',
        '| 列1 | 列2 | 列3 | 列4 | 列5 | 列6 | 列7 | 列8 |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
        '| ' + Array.from({ length: 8 }, (_, index) => 'col_' + (index + 1) + '_' + 'unbreakable_token_'.repeat(3)).join(' | ') + ' |',
      ].join('\\n')

      const base = window.fetch.bind(window)
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href).pathname
        if (!path.startsWith('/api/v1/')) return base(url, options)
        const entry = { path, method: options?.method || 'GET', at: Date.now(), aborted: Boolean(options?.signal?.aborted) }
        if (options?.signal) {
          options.signal.addEventListener('abort', () => { entry.aborted = true }, { once: true })
        }
        fixture.requests.push(entry)
        let data = { items: [], assets: [], drafts: [], bindings: [], definitions: [], executions: [], runs: [], nodeRuns: [], plans: [] }
        if (path.endsWith('/auth/me')) data = { user }
        else if (path.endsWith('/projects')) data = { projects: [project] }
        else if (path.endsWith('/canvases')) data = { canvases: [doc] }
        else if (path.endsWith('/canvases/canvas')) data = { document: doc, objects: [] }
        else if (path.endsWith('/workflow-bindings')) data = { bindings: [] }
        else if (path.endsWith('/workflows/definitions')) data = { definitions: [] }
        else if (path.endsWith('/workflows/execution-capabilities')) data = { canExecute: true, mode: 'simulation', runRetry: false, nodeRetry: false }
        else if (path.endsWith('/node-manifests')) data = { manifests: [], models: {} }
        else if (path.endsWith('/agent-models')) data = { text: 'fixture-text', image: 'fixture-image' }
        else if (path.endsWith('/production-plans/canvas/canvas')) data = { plans: [], productionBatchEnabled: false }
        else if (path.endsWith('/generations')) {
          if (fixture.mode === 'active-generation') {
            data = {
              runs: [{
                runId: 'gen-1',
                generation: { type: 'image', slots: [{ x: 80, y: 80, width: 180, height: 180 }] },
                candidates: null,
                ready: false,
                interrupted: false,
              }],
              nodeRuns: [],
            }
          } else if (fixture.mode === 'settled-generation') {
            data = { runs: [], nodeRuns: [{ targetId: 'node-1', runId: 'gen-1', state: 'completed' }] }
          } else {
            data = { runs: [], nodeRuns: [] }
          }
        } else if (path.endsWith('/conversations')) {
          data = { conversations: fixture.mode.startsWith('director-') ? [conversation] : [] }
        } else if (path.endsWith('/runs/run/control')) {
          const payload = options?.body ? JSON.parse(options.body) : {}
          fixture.controlCalls.push(payload)
          if (payload.action === 'cancel') fixture.setMode('director-cancelled')
          data = { ok: true }
        } else if (path.endsWith('/conversations/thread')) {
          const prompt = '请给出 SoulPact R1 S01 策划案并拆解 P0 对比与任务。'
          const messages = [{ id: 'prompt', role: 'user', kind: 'prompt', content: prompt }]
          let jobState = 'running'
          let preview = null
          let events = [{ id: 'plan', type: 'director.plan', at: past, endedAt: null, status: 'pending' }]
          if (fixture.mode === 'director-streaming') {
            preview = streamingMarkdown
            events = [
              { id: 'plan', type: 'director.plan', at: past, endedAt: now, status: 'succeeded' },
              { id: 'reply', type: 'director.reply', at: now, endedAt: null, status: 'pending' },
            ]
          } else if (fixture.mode === 'director-done') {
            jobState = 'completed'
            events = [
              { id: 'plan', type: 'director.plan', at: past, endedAt: now, status: 'succeeded' },
              { id: 'reply', type: 'director.reply', at: now, endedAt: now, status: 'succeeded' },
            ]
            messages.push({
              id: 'final',
              runId: 'run',
              role: 'assistant',
              kind: 'reply',
              artifact: { type: 'design', title: 'SoulPact R1 策划与任务拆解', summary: '包含对比表、任务表与基线章节' },
              content: artifactMarkdown,
            })
          } else if (fixture.mode === 'director-cancelled') {
            jobState = 'cancelled'
            events = [
              { id: 'plan', type: 'director.plan', at: past, endedAt: now, status: 'outcome_unknown' },
            ]
          }
          data = {
            conversation,
            messages,
            runs: [{
              id: 'run',
              messageId: 'prompt',
              status: jobState,
              jobState,
              failureReason: jobState === 'cancelled' ? 'user_cancelled' : null,
              controlRequested: null,
              startedAt: past,
              completedAt: jobState === 'running' ? null : now,
              steps: [],
            }],
            invocations: [],
            progress: {
              version: 1,
              runs: [{ runId: 'run', preview, partial: null, previewUpdatedAt: now, events }],
            },
          }
        }
        return Response.json({ data, error: null, meta: {} })
      }
    })()`,
  })

  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  const canvasUrl = new URL('?view=canvas&project=project&canvas=canvas', origin).href

  // Scenario A: Empty idle canvas mount deduplication & zero 2s idle polling
  await browser.navigate(canvasUrl)
  await browser.wait("Boolean(document.querySelector('.canvas-world')) && Boolean(document.querySelector('#canvas-inspector'))", 'empty canvas loaded')
  await browser.evaluate('new Promise(resolve => setTimeout(resolve, 600))')

  const mountCounts = await browser.evaluate(`(() => {
    const count = suffix => window.uxFixture.requests.filter(r => r.path.endsWith(suffix) && !r.aborted).length
    return {
      generations: count('/generations'),
      bindings: count('/workflow-bindings'),
      capabilities: count('/workflows/execution-capabilities'),
    }
  })()`)
  assert.equal(mountCounts.generations, 1, `expected 1 non-aborted generations call on mount, got ${mountCounts.generations}`)
  assert.equal(mountCounts.bindings, 1, `expected 1 non-aborted workflow-bindings call on mount, got ${mountCounts.bindings}`)
  assert.equal(mountCounts.capabilities, 1, `expected 1 non-aborted execution-capabilities call on mount, got ${mountCounts.capabilities}`)

  await browser.evaluate('window.uxFixture.requests = []; new Promise(resolve => setTimeout(resolve, 4500))')
  const idleCounts = await browser.evaluate(`(() => {
    const count = suffix => window.uxFixture.requests.filter(r => r.path.endsWith(suffix)).length
    return {
      generations: count('/generations'),
      bindings: count('/workflow-bindings'),
      capabilities: count('/workflows/execution-capabilities'),
    }
  })()`)
  assert.deepEqual(idleCounts, { generations: 0, bindings: 0, capabilities: 0 }, 'idle empty canvas must not poll every ~2s')

  await browser.evaluate('window.uxFixture.requests = []; window.uxFixture.visibility(true); window.uxFixture.visibility(false); true')
  await browser.wait("window.uxFixture.requests.some(r => r.path.endsWith('/generations')) && window.uxFixture.requests.some(r => r.path.endsWith('/workflows/execution-capabilities'))", 'tab visibility regain refreshes once')
  await browser.evaluate('new Promise(resolve => setTimeout(resolve, 3000))')
  const visibilityCounts = await browser.evaluate(`(() => {
    const count = suffix => window.uxFixture.requests.filter(r => r.path.endsWith(suffix)).length
    return {
      generations: count('/generations'),
      bindings: count('/workflow-bindings'),
      capabilities: count('/workflows/execution-capabilities'),
    }
  })()`)
  assert.deepEqual(visibilityCounts, { generations: 1, bindings: 1, capabilities: 1 }, 'tab visibility regain should refresh once and stay idle')

  await browser.evaluate(`(() => {
    window.uxFixture.requests = []
    window.uxFixture.setMode('active-generation')
    window.dispatchEvent(new CustomEvent('forge-canvas-generations-refresh', { detail: { projectId: 'project', canvasId: 'canvas' } }))
    return true
  })()`)
  await browser.wait("window.uxFixture.requests.filter(r => r.path.endsWith('/generations')).length >= 2", 'active generation polls')
  await browser.evaluate("window.uxFixture.setMode('settled-generation'); true")
  await browser.wait("!document.querySelector('[data-canvas-generation]')", 'settled generation clears overlay')
  await browser.evaluate('window.uxFixture.requests = []; new Promise(resolve => setTimeout(resolve, 3000))')
  assert.equal(
    await browser.evaluate("window.uxFixture.requests.filter(r => r.path.endsWith('/generations')).length"),
    0,
    'generations polling must stop once settled',
  )

  // Scenario B: Director running controls visible & clickable without hover at 1440px and 390px
  await browser.evaluate("window.uxFixture.seedDirectorTarget(true); window.uxFixture.setMode('director-plan'); true")
  await browser.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10, button: 'none' })
  await browser.evaluate('location.reload(); true')
  await browser.wait("document.querySelector('[data-run-id=\"run\"] [role=\"status\"]')?.textContent === '正在分析任务'", 'director planning phase visible')

  const checkVisibleControls = async label => {
    const inspection = await browser.evaluate(`(() => {
      const aside = document.querySelector('#canvas-inspector')
      const group = document.querySelector('.canvas-agent-composer-footer .director-run-controls[role="group"][aria-label="任务操作"]')
      const messageControls = document.querySelector('[data-run-id] .director-run-controls')
      const pause = group?.querySelector('button[aria-label="暂停"]')
      const cancel = group?.querySelector('button[aria-label="取消"]')
      if (!aside || !group || messageControls || !pause || !cancel) return { ok: false, reason: messageControls ? 'controls still on message' : 'missing elements' }
      const asideRect = aside.getBoundingClientRect()
      const inspectButton = btn => {
        const s = getComputedStyle(btn)
        const gs = getComputedStyle(group)
        const r = btn.getBoundingClientRect()
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2
        const hit = document.elementFromPoint(cx, cy)
        return {
          text: btn.textContent?.trim(),
          opacity: s.opacity,
          groupOpacity: gs.opacity,
          pointerEvents: s.pointerEvents,
          groupPointerEvents: gs.pointerEvents,
          color: s.color,
          bg: s.backgroundColor,
          rect: { left: r.left, right: r.right, width: r.width, height: r.height },
          insideAside: r.left >= asideRect.left - 0.5 && r.right <= asideRect.right + 0.5,
          insideViewport: r.left >= 0 && r.right <= innerWidth,
          hitOk: Boolean(hit && btn.contains(hit)),
        }
      }
      return {
        ok: true,
        asideWidth: asideRect.width,
        pause: inspectButton(pause),
        cancel: inspectButton(cancel),
      }
    })()`)
    assert.equal(inspection.ok, true, `${label}: ${inspection.reason ?? ''}`)
    for (const key of ['pause', 'cancel']) {
      const item = inspection[key]
      assert.equal(item.groupOpacity, '1', `${label} ${key} group opacity`)
      assert.equal(item.opacity, '1', `${label} ${key} button opacity`)
      assert.notEqual(item.groupPointerEvents, 'none', `${label} ${key} group pointer-events`)
      assert.notEqual(item.pointerEvents, 'none', `${label} ${key} pointer-events`)
      assert.ok(item.rect.width > 30 && item.rect.height >= 24, `${label} ${key} non-zero size`)
      assert.equal(item.insideAside, true, `${label} ${key} inside sidebar (${inspection.asideWidth}px)`)
      assert.equal(item.insideViewport, true, `${label} ${key} inside viewport`)
      assert.equal(item.hitOk, true, `${label} ${key} directly clickable without hover`)
    }
    return inspection
  }

  const planDesktop = await checkVisibleControls('desktop-plan-280px')
  assert.ok(Math.abs(planDesktop.asideWidth - 280) <= 2, `expected default 280px sidebar, got ${planDesktop.asideWidth}`)
  await browser.capture('01-director-controls-desktop-plan', evidence, '#canvas-inspector')

  await browser.evaluate("window.uxFixture.setMode('director-streaming'); true")
  await browser.wait("document.querySelector('[data-run-id=\"run\"] [role=\"status\"]')?.textContent === '正在回答'", 'director streaming phase')
  await browser.wait("document.querySelectorAll('.server-director-thread .director-reply strong').length >= 3", 'CJK bold parsed in streaming Director chat')
  await checkVisibleControls('desktop-streaming-280px')
  const chatMarkdownCheck = await browser.evaluate(`(() => {
    const reply = document.querySelector('.server-director-thread .director-reply')
    const strongs = [...reply.querySelectorAll('strong')].map(el => el.textContent)
    return { strongs, rawText: reply.textContent }
  })()`)
  assert.deepEqual(chatMarkdownCheck.strongs, ['推荐 A，待确认。', 'P0 决策格式：', '即时战斗成立：'])
  assert.equal(chatMarkdownCheck.rawText.includes('**'), false, 'Director chat must not show raw **')

  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  await checkVisibleControls('mobile-streaming-390px')
  await browser.capture('02-director-controls-mobile', evidence, '#canvas-inspector')

  // Click cancel directly without prior hover
  await browser.clickSelector('.director-run-controls button[aria-label="取消"]')
  await browser.wait("window.uxFixture.controlCalls.some(c => c.action === 'cancel')", 'cancel click fires control request')
  await browser.wait("document.querySelector('[data-run-id=\"run\"] [role=\"status\"]')?.textContent === '已取消'", 'run updates to cancelled')

  // Scenario C: Artifact Reader CJK bold, multi-column tables, TOC ergonomics (1440px & 390px)
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await browser.evaluate("window.uxFixture.setMode('director-done'); location.reload(); true")
  await browser.wait("Boolean(document.querySelector('.artifact-card-main'))", 'Artifact card rendered')
  await browser.clickSelector('.artifact-card-main')
  await browser.wait("document.querySelectorAll('.artifact-reader .director-reply strong').length >= 4", 'Artifact Reader rendered CJK bold')

  const readerDesktop = await browser.evaluate(`(() => {
    const reader = document.querySelector('.artifact-reader')
    const toc = reader.querySelector('.artifact-toc')
    const tocButtons = [...toc.querySelectorAll('button')]
    const baselineBtn = tocButtons.find(btn => btn.textContent.trim() === '2.1 不可自行变更的基线')
    const baselineStyle = baselineBtn ? getComputedStyle(baselineBtn) : null
    const baselineRect = baselineBtn ? baselineBtn.getBoundingClientRect() : null
    const reply = reader.querySelector('.director-reply')
    const clone = reply.cloneNode(true)
    clone.querySelectorAll('code, pre').forEach(el => el.remove())
    const strongs = [...reply.querySelectorAll('strong')].map(el => el.textContent)
    const scrolls = [...reply.querySelectorAll('.director-table-scroll')].map(box => {
      const firstCell = box.querySelector('th, td')
      const cellStyle = firstCell ? getComputedStyle(firstCell) : null
      return {
        scrollWidth: box.scrollWidth,
        clientWidth: box.clientWidth,
        whiteSpace: cellStyle?.whiteSpace,
        borderBottomWidth: cellStyle?.borderBottomWidth,
      }
    })
    return {
      readerScrollWidth: reader.scrollWidth,
      readerClientWidth: reader.clientWidth,
      tocWidth: toc.getBoundingClientRect().width,
      tocScrollOverflow: toc.scrollWidth > toc.clientWidth + 1,
      baselineHeight: baselineRect?.height ?? 0,
      baselineLineHeight: baselineStyle ? parseFloat(baselineStyle.lineHeight) : 0,
      strongs,
      nonCodeRawAsterisks: clone.textContent.replaceAll('**转义不解析**', '').includes('**'),
      codeTexts: [...reply.querySelectorAll('code')].map(el => el.textContent),
      nonStrongRawText: reply.textContent.includes('**转义不解析**'),
      scrolls,
    }
  })()`)

  assert.equal(readerDesktop.nonCodeRawAsterisks, false, 'Artifact Reader must not leak raw ** outside code/escaped spans')
  assert.ok(readerDesktop.strongs.includes('推荐 A，待确认。'))
  assert.ok(readerDesktop.strongs.includes('P0 决策格式：'))
  assert.ok(readerDesktop.strongs.includes('即时战斗成立：'))
  assert.ok(readerDesktop.strongs.includes('粗体内容（含括号）'))
  assert.ok(readerDesktop.codeTexts.includes('代码内**不解析**'))
  assert.equal(readerDesktop.nonStrongRawText, true, 'escaped \\*\\* must remain literal')

  assert.ok(readerDesktop.tocWidth >= 220, `expected widened TOC >= 220px, got ${readerDesktop.tocWidth}`)
  assert.equal(readerDesktop.tocScrollOverflow, false, 'TOC must not horizontally overflow')
  assert.ok(readerDesktop.baselineHeight > 0 && readerDesktop.baselineHeight <= readerDesktop.baselineLineHeight * 1.85,
    `expected '2.1 不可自行变更的基线' on single line, height=${readerDesktop.baselineHeight}, lineHeight=${readerDesktop.baselineLineHeight}`)

  assert.equal(readerDesktop.scrolls.length, 3)
  assert.ok(readerDesktop.scrolls[0].scrollWidth <= readerDesktop.scrolls[0].clientWidth + 1,
    `4-column comparison table should wrap cleanly inside reader (${readerDesktop.scrolls[0].scrollWidth} <= ${readerDesktop.scrolls[0].clientWidth})`)
  assert.ok(readerDesktop.scrolls[1].scrollWidth <= readerDesktop.scrolls[1].clientWidth + 1,
    `5-column task table should wrap cleanly inside reader (${readerDesktop.scrolls[1].scrollWidth} <= ${readerDesktop.scrolls[1].clientWidth})`)
  assert.equal(readerDesktop.scrolls[0].whiteSpace, 'normal')
  assert.notEqual(readerDesktop.scrolls[0].borderBottomWidth, '0px')
  assert.ok(readerDesktop.scrolls[2].scrollWidth > readerDesktop.scrolls[2].clientWidth,
    'genuinely overflowing 8-column token table must activate .director-table-scroll horizontal scroll')
  assert.ok(readerDesktop.readerScrollWidth <= readerDesktop.readerClientWidth + 1,
    'Artifact Reader modal itself must not overflow horizontally')

  await browser.capture('03-artifact-reader-desktop', evidence, '.artifact-reader')

  // Verify 390px mobile Artifact Reader layout
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  const readerMobile = await browser.evaluate(`(() => {
    const reader = document.querySelector('.artifact-reader')
    const toc = reader.querySelector('.artifact-toc')
    const body = reader.querySelector('.artifact-reader-body')
    return {
      docOverflow: document.documentElement.scrollWidth > innerWidth,
      readerFits: reader.getBoundingClientRect().left >= 0 && reader.getBoundingClientRect().right <= innerWidth + 0.5,
      stacked: toc.getBoundingClientRect().bottom <= body.getBoundingClientRect().top + 1,
      bodyOverflow: body.scrollWidth > body.clientWidth + 1,
    }
  })()`)
  assert.equal(readerMobile.docOverflow, false, '390px viewport must have no horizontal overflow')
  assert.equal(readerMobile.readerFits, true, '390px Artifact Reader must fit viewport')
  assert.equal(readerMobile.stacked, true, '390px Artifact Reader TOC must stack above body')
  assert.equal(readerMobile.bodyOverflow, false, '390px Artifact Reader body must constrain wide tables via scroll container')

  await browser.capture('04-artifact-reader-mobile', evidence, '.artifact-reader')

  assert.deepEqual(browser.errors, [], `unexpected page exceptions: ${browser.errors.join('; ')}`)
  assert.deepEqual(consoleErrors, [], `unexpected console errors: ${consoleErrors.join('; ')}`)
  console.log('PASS: idle canvas polling suppressed, Director controls visible without hover (1440px & 390px), CJK bold & Artifact Reader tables/TOC verified.')
} finally {
  await browser?.close()
  await vite.close()
}
