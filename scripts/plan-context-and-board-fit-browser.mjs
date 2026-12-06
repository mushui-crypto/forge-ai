import assert from 'node:assert/strict'
import { checkStageOneBoard } from './lib/stage-one-board-browser.mjs'
import { createServer } from 'vite'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

async function installBoardFitFixture(browser) {
  await browser.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      document.cookie = 'forge_csrf=fixture-token; path=/'
      const now = new Date().toISOString(), past = new Date(Date.now() - 15000).toISOString()
      const user = { id: 'user', email: 'fixture@example.test', displayName: 'Fixture' }
      const project = { id: 'project', name: '魂契 SoulPact', revision: 1, role: 'owner', updatedAt: now }
      const doc = { id: 'canvas', projectId: project.id, revision: 1, objectIds: [], createdAt: now, updatedAt: now }
      const conversation = { id: 'thread', projectId: project.id, canvasId: doc.id, title: '《魂契 SoulPact》R1 策划' }
      const makeStageTasks = (groupIndex, count) => Array.from({ length: count }, (_, taskIndex) => ({
        id: 'task-' + groupIndex + '-' + taskIndex,
        groupId: 'group-' + groupIndex,
        phase: 'production',
        title: '阶段' + (groupIndex + 1) + ' 任务' + (taskIndex + 1),
        instructions: '严格按 v0.1 规格与 P0 决策完成交付。',
        expectedOutput: '可验收规格文本',
        completionCriteria: '通过核心流程验收',
        kind: 'manual',
        required: true,
        dependsOn: [],
        workflowRef: null,
      }))
      const stage0Tasks = makeStageTasks(0, 5)
      const stage1Tasks = makeStageTasks(1, 5)
      const stage2Tasks = makeStageTasks(2, 5)
      const stage3Tasks = makeStageTasks(3, 4)
      const createdPlan = {
        id: 'plan-soulpact-r1',
        title: '《魂契 SoulPact》R1 制作规划',
        draft_version: 1,
        head_revision: null,
        draft: {
          brief: { intentText: '2D 横版动作潜行 R1 切片', fields: {}, materialIds: [] },
          tasks: [...stage0Tasks, ...stage1Tasks, ...stage2Tasks, ...stage3Tasks],
          board: {
            layout: 'rows',
            canvasId: 'canvas',
            source: '# 基准方案：v0.1\\n\\n完整策划正文。\\n\\n---\\n\\n# 后续用户决策与覆盖要求（优先生效）\\n\\nP0 #5 更正。',
            goal: '2D 横版动作潜行 R1 切片：单武器魂刃格挡反击与 4 阶段交付。',
            x: 64,
            y: 64,
            groups: [
              { id: 'group-0', title: '阶段 1：玩法规格冻结', description: '核心战斗手感与操作规格', parentGroupId: null, x: 404, y: 64, collapsed: false },
              { id: 'group-1', title: '阶段 2：角色与敌人资产', description: '主角与首领原画和动画基准', parentGroupId: null, x: 404, y: 474, collapsed: false },
              { id: 'group-2', title: '阶段 3：关卡与交互机关', description: '首关区块与机关逻辑规格', parentGroupId: null, x: 404, y: 884, collapsed: false },
              { id: 'group-3', title: '阶段 4：切片整合与验收', description: '60fps 联调与验收包', parentGroupId: null, x: 404, y: 1294, collapsed: false },
            ],
          },
        },
      }

      const stageOne = new URL(location.href).searchParams.has('stage1')
      const fixture = window.boardFitFixture = { planCreated: stageOne }
      if (stageOne) {
        localStorage.removeItem('forge.canvas.workspace.v1:'+JSON.stringify([project.id,doc.id]))
        const tasks=createdPlan.draft.tasks
        tasks.push(...makeStageTasks(3,9).slice(4))
        tasks[0].title = 'T01 验证转换表中每一种能力的输入条件和验收规则以及阶段结束时的奖励清单'
        tasks[0].instructions = '检查交付文件与原始规则。'.repeat(8)
        const preview = '# 奖励规格\\n\\n**交付内容：**保留 \`reward_id\` 与 [验收规则](#contract)。'
        const output={id:'out',name:'奖励规格',kind:'artifact',preview}
        createdPlan.results=Object.fromEntries(tasks.map(t=>[t.id,{
          status:'已完成',published:true,matchesHead:true,historyRevisions:[],
          ...(t===tasks[0]?{primary:{outputId:output.id,label:preview},attempts:[{runId:'run',revision:1,state:'completed',outputs:[output]}]}:{})
        }]))
        sessionStorage.setItem('forge-production-batch:project:canvas', JSON.stringify({planId:createdPlan.id,revision:1,id:'batch'}))
      }
      if (!sessionStorage.getItem('fixture-seeded')) {
        sessionStorage.setItem('forge-director-target:user', JSON.stringify({ projectId: 'project', canvasId: 'canvas', conversationId: 'thread' }))
        sessionStorage.setItem('fixture-seeded', 'yes')
      }

      const base = window.fetch.bind(window)
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href).pathname
        if (!path.startsWith('/api/v1/')) return base(url, options)
        let data = { plans: [], items: [], assets: [], drafts: [], bindings: [], definitions: [], executions: [], runs: [] }
        if (path.endsWith('/auth/me')) data = { user }
        else if (path.endsWith('/projects')) data = { projects: [project] }
        else if (path.endsWith('/canvases')) data = { canvases: [doc] }
        else if (path.endsWith('/canvases/canvas')) data = { document: doc, objects: [] }
        else if (path.endsWith('/node-manifests')) data = { manifests: [], models: {} }
        else if (path.endsWith('/agent-traces/access')) data = { enabled: false }
        else if (path.endsWith('/agent-models')) data = { text: 'fixture-text', image: 'gpt-image-2.6' }
        else if (path.endsWith('/conversations')) data = { conversations: [conversation] }
        else if (path.endsWith('/production-plans/canvas/canvas')) {
          data = { plans: fixture.planCreated ? [createdPlan] : [], productionBatchEnabled: stageOne }
        } else if (stageOne && path.endsWith('/'+createdPlan.id)) data={briefConfirmed:true,draft_version:createdPlan.draft_version}
        else if (stageOne && path.endsWith('/revisions')) {createdPlan.head_revision=1;data={revision:1}}
        else if (stageOne && path.endsWith('/batches')) data={enabled:true,projectCapacity:2,batches:[{id:'batch',state:'completed',createdAt:now,items:[]}]}
        else if (stageOne && path.endsWith('/outputs/out/content')) data={content:'# 奖励规格\\n\\n\`\`\`json\\n'+JSON.stringify({contract:'长'.repeat(500)})+'\\n\`\`\`\\n\\n\`\`\`gdscript\\nvar configuration = '+JSON.stringify('reward_'.repeat(100))+'\\n\`\`\`'}
        else if (path.endsWith('/conversations/thread')) {
          const messages = [
            { id: 'u1', role: 'user', kind: 'prompt', content: '撰写《魂契》R1 方案 v0.1' },
            { id: 'a1', runId: 'run-1', role: 'assistant', kind: 'reply', artifact: { type: 'design', title: '《魂契 SoulPact》R1 方案 v0.1', summary: '4 阶段生产方案' }, content: '# 《魂契》R1 方案 v0.1\\n\\n完整规划正文。' },
          ]
          const runs = [
            { id: 'run-1', messageId: 'u1', jobState: 'completed', steps: [], startedAt: past, completedAt: now },
          ]
          const invocations = [
            { id: 'inv-1', runId: 'run-1', name: 'director.plan', status: 'succeeded', intent: 'design', model: 'fixture-text', usage: null },
          ]
          if (fixture.planCreated) {
            messages.push(
              { id: 'u2', role: 'user', kind: 'prompt', content: '确认 P0 决策并创建制作规划画布' },
              { id: 'a2', runId: 'run-2', role: 'assistant', kind: 'reply', content: '制作规划草稿已添加到画布。' },
              { id: 'u3', role: 'user', kind: 'prompt', content: '修改阶段一任务完成条件' },
              { id: 'a3', runId: 'run-3', role: 'assistant', kind: 'reply', content: '制作规划已更新。' },
              { id: 'u4', role: 'user', kind: 'prompt', content: '顺便问一下手感怎么调优？' },
              { id: 'a4', runId: 'run-4', role: 'assistant', kind: 'reply', content: '普通讨论建议：可以先做核心战斗原型。' },
            )
            runs.push(
              { id: 'run-2', messageId: 'u2', jobState: 'completed', productionPlanResult: { action: 'create', planId: createdPlan.id }, steps: [], startedAt: past, completedAt: now },
              { id: 'run-3', messageId: 'u3', jobState: 'completed', productionPlanResult: { action: 'patch', planId: createdPlan.id }, steps: [], startedAt: past, completedAt: now },
              { id: 'run-4', messageId: 'u4', jobState: 'completed', steps: [], startedAt: past, completedAt: now },
            )
            invocations.push(
              { id: 'inv-2', runId: 'run-2', name: 'director.plan', status: 'succeeded', intent: 'production_canvas_create', model: 'fixture-text', usage: null },
              { id: 'inv-3', runId: 'run-3', name: 'director.plan', status: 'succeeded', intent: 'production_canvas_patch', model: 'fixture-text', usage: null },
              { id: 'inv-4', runId: 'run-4', name: 'director.plan', status: 'succeeded', intent: 'discussion', model: 'fixture-text', usage: null },
            )
          }
          data = {
            conversation,
            messages,
            runs,
            invocations,
            progress: { version: 1, runs: [] },
          }
        }
        return Response.json({ data, error: null, meta: {} })
      }
    })()`,
  })
}

async function waitForStableBoard(browser) {
  await browser.wait(
    'Boolean(document.querySelector(".pp-overview")) && Boolean(document.querySelector(".pp-stage header"))',
    'Production board rendered',
  )
  await browser.evaluate(`(async () => {
    const start = performance.now()
    let last = ''
    let stableFrames = 0
    while (performance.now() - start < 1500) {
      await new Promise(requestAnimationFrame)
      const world = document.querySelector('.canvas-world')
      const current = world ? world.style.transform : ''
      if (current && current === last) {
        stableFrames++
        if (stableFrames >= 3) break
      } else {
        stableFrames = 0
        last = current
      }
    }
    return true
  })()`)
}

async function assertBoardUnobstructed(browser, label) {
  const report = await browser.evaluate(`(() => {
    const rect = el => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null
    }
    const intersects = (a, b) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
    const overviewEl = document.querySelector('.pp-overview')
    const stage1HeaderEl = document.querySelector('.pp-stage header')
    const overview = rect(overviewEl)
    const stage1Header = rect(stage1HeaderEl)
    const topbar = rect(document.querySelector('.canvas-topbar'))
    const projectCtx = rect(document.querySelector('.canvas-project-context'))
    const aiDock = rect(document.querySelector('.canvas-ai-dock'))
    const leftPanel = rect(document.querySelector('.canvas-left-panel'))
    const side = rect(document.querySelector('.canvas-side:not(.closed)'))
    const zoomBox = rect(document.querySelector('.canvas-zoom'))
    const hitCenter = el => {
      const r = el?.getBoundingClientRect()
      if (!r || !r.width || !r.height) return { ok: false, hit: null }
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { ok: Boolean(hit && el.contains(hit)), hit: hit ? hit.className || hit.tagName : null }
    }
    return {
      viewport: { width: innerWidth, height: innerHeight },
      overview,
      stage1Header,
      topbar,
      projectCtx,
      aiDock,
      leftPanel,
      side,
      zoomBox,
      overlaps: {
        overviewTopbar: intersects(overview, topbar),
        stage1Topbar: intersects(stage1Header, topbar),
        overviewProjectCtx: intersects(overview, projectCtx),
        stage1ProjectCtx: intersects(stage1Header, projectCtx),
        overviewAiDock: intersects(overview, aiDock),
        stage1AiDock: intersects(stage1Header, aiDock),
        overviewLeftPanel: intersects(overview, leftPanel),
        stage1LeftPanel: intersects(stage1Header, leftPanel),
        overviewSide: intersects(overview, side),
        stage1Side: intersects(stage1Header, side),
        overviewZoom: intersects(overview, zoomBox),
        stage1Zoom: intersects(stage1Header, zoomBox),
      },
      inViewport: {
        overview: Boolean(overview && overview.left >= 0 && overview.top >= 0 && overview.right <= innerWidth && overview.bottom <= innerHeight),
        stage1Header: Boolean(stage1Header && stage1Header.left >= 0 && stage1Header.top >= 0 && stage1Header.right <= innerWidth && stage1Header.bottom <= innerHeight),
      },
      hitOverview: hitCenter(overviewEl),
      hitStage1Header: hitCenter(stage1HeaderEl),
    }
  })()`)

  assert.ok(report.overview, `${label}: overview must exist`)
  assert.ok(report.stage1Header, `${label}: stage1Header must exist`)
  assert.equal(report.inViewport.overview, true, `${label}: overview outside viewport ${JSON.stringify(report)}`)
  assert.equal(report.inViewport.stage1Header, true, `${label}: stage1Header outside viewport ${JSON.stringify(report)}`)
  for (const [key, value] of Object.entries(report.overlaps)) {
    assert.equal(value, false, `${label}: unexpected overlap ${key} in ${JSON.stringify(report)}`)
  }
  assert.equal(report.hitOverview.ok, true, `${label}: overview occluded by ${report.hitOverview.hit}`)
  assert.equal(report.hitStage1Header.ok, true, `${label}: stage1Header occluded by ${report.hitStage1Header.hit}`)
  return report
}

const vite = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
let browser
try {
  await vite.listen()
  browser = await openChrome()
  const consoleErrors=[]
  browser.onEvent('Runtime.consoleAPICalled',event=>{if(event.type==='error')consoleErrors.push(event.args.map(arg=>arg.value??arg.description).join(' '))})
  await installBoardFitFixture(browser)

  // 1. Live bug repro desktop viewport: 1500x950
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false })
  const url = new URL('?view=canvas&project=project&canvas=canvas', vite.resolvedUrls.local[0]).href
  await browser.navigate(url)
  await browser.wait('Boolean(document.querySelector("[data-run-id=run-1]"))', 'initial artifact thread loaded')

  // Trigger live creation of Production Plan (same UX as Director completing Turn 2)
  await browser.evaluate('window.boardFitFixture.planCreated = true; true')
  await browser.wait('Boolean(document.querySelector("[data-run-id=run-2]"))', 'Turn 2 confirmation reply appeared')
  await waitForStableBoard(browser)
  await assertBoardUnobstructed(browser, 'Desktop 1500x950 after creation')

  // Bug #7 assertions on confirmation replies vs ordinary reply
  const actionAudit = await browser.evaluate(`(() => {
    const actionsFor = runId => [...document.querySelectorAll('[data-run-id="' + runId + '"] .director-reply-actions button')].map(b => b.getAttribute('aria-label') || b.textContent.trim())
    return {
      run2: actionsFor('run-2'),
      run3: actionsFor('run-3'),
      run4: actionsFor('run-4'),
    }
  })()`)
  assert.equal(actionAudit.run2.includes('转为画布文本'), false, 'Create confirmation must hide 添加到画布')
  assert.equal(actionAudit.run2.includes('定位制作规划'), true, 'Create confirmation must offer 定位制作规划')
  assert.equal(actionAudit.run3.includes('转为画布文本'), false, 'Patch confirmation must hide 添加到画布')
  assert.equal(actionAudit.run3.includes('定位制作规划'), true, 'Patch confirmation must offer 定位制作规划')
  assert.equal(actionAudit.run4.includes('转为画布文本'), true, 'Normal reply must keep 转为画布文本')

  // Full reader on confirmation reply must also omit 添加到画布
  await browser.clickSelector('[data-run-id="run-2"] [data-action=read]')
  await browser.wait('Boolean(document.querySelector(".artifact-reader"))', 'full reader opened')
  const readerButtons = await browser.evaluate('[...document.querySelectorAll(".artifact-toolbar button")].map(b => b.getAttribute("aria-label") || b.textContent.trim())')
  assert.equal(readerButtons.includes('添加到画布'), false, 'Confirmation full reader must hide 添加到画布')
  await browser.click('关闭', '.artifact-toolbar button')
  await browser.wait('!document.querySelector(".artifact-reader")', 'full reader closed')

  // 2. Desktop 1440x900 with left panel closed (project-context sits below topbar) + manual pan -> locatePlan
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await browser.clickSelector('button[title="收起图层"]')
  await browser.evaluate(`(() => {
    const world = document.querySelector('.canvas-world')
    const scroll = document.querySelector('.canvas-stage-scroll')
    const rect = scroll.getBoundingClientRect()
    scroll.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 0, deltaY: 300, deltaMode: 0, clientX: rect.left + 400, clientY: rect.top + 400 }))
    return Boolean(world)
  })()`)
  await browser.click('定位制作规划', '[data-run-id="run-2"] .director-reply-actions button')
  await waitForStableBoard(browser)
  await assertBoardUnobstructed(browser, 'Desktop 1440x900 locatePlan with left panel closed')

  // 3. Mobile 390x844: clicking 定位制作规划 closes mobile overlay drawer and frames board unobstructed
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await browser.wait('Boolean(document.querySelector("[data-run-id=run-2] .director-reply-actions button"))', 'mobile director visible')
  await browser.click('定位制作规划', '[data-run-id="run-2"] .director-reply-actions button')
  await browser.wait('Boolean(document.querySelector(".canvas-side.closed"))', 'mobile drawer closes on locatePlan')
  await waitForStableBoard(browser)
  await assertBoardUnobstructed(browser, 'Mobile 390x844 after locatePlan')

  for (const [width,height] of [[1440,900],[950,760],[390,844]]) {
    await checkStageOneBoard(browser,url,width,height,waitForStableBoard,assertBoardUnobstructed)
  }
  assert.deepEqual(consoleErrors, [])
  assert.deepEqual(browser.errors, [])
  console.log('PASS plan-context-and-board-fit browser regression (1500x950, 1440x900, 390x844, Bug #6 & #7)')
} finally {
  await browser?.close()
  await vite.close()
}
