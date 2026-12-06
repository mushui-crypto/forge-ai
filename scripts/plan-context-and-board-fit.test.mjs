import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_BOARD_SOURCE_CHARS,
  buildProductionCanvasCreateContext,
  findPriorPlanningMessage,
  isProductionPlanConfirmationText,
  truncateWithHeadAndTail,
} from '../server/src/modules/agent-runtime/production-canvas-context.ts'
import {
  computeFramedViewport,
  computeSafeViewportRect,
  productionPlanFrameBounds,
} from '../src/components/canvas/viewport-framing.ts'
import {
  isProductionPlanConfirmationReply,
  resolveConfirmationPlanId,
} from '../src/server-mode/director-reply-actions.ts'

test('Bug #5: 2-turn follow-up preserves Turn 1 Artifact body and marks Turn 2 P0 decisions as authoritative overrides', () => {
  const artifactBody = [
    '# 《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1',
    '',
    '## 阶段 1：核心战斗机制冻结',
    '单角色双形态切换机制、3 套核心连段与受击硬直规格。',
    '',
    '## 阶段 2：主力资产生产',
    ...Array.from({ length: 220 }, (_, index) => `- 交付条目 ${index + 1}：关卡区块与敌人行为树规格定义。`),
    '',
    '## 阶段 3：可玩切片整合验收',
    '尾段硬指标：60fps 稳定运行 10 分钟，首领二阶段切换无卡顿。',
  ].join('\n')
  assert.ok(artifactBody.length > 5000)

  const turn2Request = [
    '确认 P0 决策：',
    '1. 核心玩法定为单线动作潜行。',
    '5.（更正）R1 不做双形态切换，改为单武器蓄力+格挡反击。',
    '现在请直接根据 v0.1 方案与上述已拍板的 P0 最终决策，创建本项目的「制作规划画布」。',
  ].join('\n')

  const result = buildProductionCanvasCreateContext({
    requestText: turn2Request,
    history: [
      {
        id: 'msg-u1',
        role: 'user',
        kind: 'prompt',
        content: '请先出《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1。',
      },
      {
        id: 'msg-a1',
        role: 'assistant',
        kind: 'reply',
        content: artifactBody,
        artifact: {
          type: 'design',
          title: '《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1',
          summary: '包含 R1 阶段划分、交付物清单与验收指标',
        },
      },
    ],
  })

  assert.equal(result.sourceKind, 'conversation_artifact')
  assert.equal(result.sourceMetadata?.title, '《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1')
  assert.equal(result.modelContext.sourceKind, 'conversation_artifact')
  assert.equal(result.modelContext.source, artifactBody)
  assert.equal(result.modelContext.request, turn2Request)
  assert.match(String(result.modelContext.overridePrecedence), /authoritative/i)
  assert.ok(result.persistedSource.includes('## 阶段 1：核心战斗机制冻结'))
  assert.ok(result.persistedSource.includes('尾段硬指标：60fps 稳定运行 10 分钟'))
  assert.ok(result.persistedSource.includes('# 后续用户决策与覆盖要求（优先生效）'))
  assert.ok(result.persistedSource.includes('5.（更正）R1 不做双形态切换'))
  assert.ok(result.persistedSource.length <= MAX_BOARD_SOURCE_CHARS)
})

test('Bug #5: multi-turn follow-up collects intermediate overrides/clarifications and skips prior confirmations', () => {
  const result = buildProductionCanvasCreateContext({
    requestText: '按最终确认版创建制作画布。',
    history: [
      {
        id: 'u1',
        role: 'user',
        kind: 'prompt',
        content: '给出方案',
      },
      {
        id: 'a1',
        role: 'assistant',
        kind: 'reply',
        content: [
          '# 初始方案',
          '',
          '## 核心循环',
          '玩家在暗黑地牢关卡中完成潜行侦察、触发契约破防战斗、收集核心魂印并安全撤离结算。',
          '',
          '## 资产清单',
          '包含主角侧视战斗动画集、两名普通守卫、一名关卡首领、关卡灰盒与机关触发音效。',
          '',
          '## 交付验收',
          '完成首关可玩切片、连贯受击反馈与 60fps 稳定性验收。',
        ].join('\n'),
      },
      {
        id: 'a-old-confirm',
        role: 'assistant',
        kind: 'reply',
        content: '制作规划草稿已添加到画布。',
      },
      {
        id: 'u2',
        role: 'user',
        kind: 'prompt',
        content: 'P0 调整：删除第三关，改为两关高密度原型。',
      },
      {
        id: 'a2',
        role: 'assistant',
        kind: 'clarification',
        content: '收到，两关高密度原型是否保留 Boss 战？',
      },
    ],
  })

  assert.equal(result.sourceKind, 'conversation_reply')
  assert.ok(String(result.modelContext.source).includes('# 初始方案'))
  assert.deepEqual(result.modelContext.subsequentUserOverrides, ['P0 调整：删除第三关，改为两关高密度原型。'])
  assert.deepEqual(result.modelContext.followUpClarifications, ['收到，两关高密度原型是否保留 Boss 战？'])
  assert.ok(result.persistedSource.includes('P0 调整：删除第三关'))
  assert.ok(result.persistedSource.includes('按最终确认版创建制作画布。'))
  assert.equal(isProductionPlanConfirmationText('制作规划草稿已添加到画布。'), true)
  assert.equal(isProductionPlanConfirmationText('制作规划已更新。'), true)
  assert.equal(
    findPriorPlanningMessage([
      { id: 'c1', role: 'user', kind: 'prompt', content: 'hi' },
      { id: 'c2', role: 'assistant', kind: 'reply', content: '收到。' },
    ]),
    undefined,
  )
})

test('Bug #5: oversized Artifact + overrides stay within 48k persistedSource budget while preserving head, tail, and overrides', () => {
  const hugeArtifact =
    'HEAD_V01_MARKER：阶段一核心目标与范围。\n' +
    '中间详细条目填充内容。'.repeat(6000) +
    '\nTAIL_V01_MARKER：最终里程碑交付验收。'
  assert.ok(hugeArtifact.length > 60_000)

  const override = 'OVERRIDE_P0_MARKER：仅保留单人试玩关，取消联网排行。'
  const result = buildProductionCanvasCreateContext({
    requestText: override,
    history: [
      {
        id: 'a1',
        role: 'assistant',
        kind: 'reply',
        content: hugeArtifact,
        artifact: { type: 'production', title: '超长生产方案', summary: '超过 48k 上限的策划正文' },
      },
    ],
  })

  assert.ok(result.persistedSource.length <= MAX_BOARD_SOURCE_CHARS)
  assert.equal(result.modelContext.sourceTruncated, true)
  assert.ok(String(result.modelContext.source).includes('HEAD_V01_MARKER'))
  assert.ok(String(result.modelContext.source).includes('TAIL_V01_MARKER'))
  assert.ok(result.persistedSource.includes('HEAD_V01_MARKER'))
  assert.ok(result.persistedSource.includes('TAIL_V01_MARKER'))
  assert.ok(result.persistedSource.includes('OVERRIDE_P0_MARKER'))

  const truncated = truncateWithHeadAndTail('ABCDEFGH'.repeat(50), 80)
  assert.equal(truncated.truncated, true)
  assert.ok(truncated.text.length <= 80)
  assert.ok(truncated.text.startsWith('ABCDEFGH'))
  assert.ok(truncated.text.endsWith('ABCDEFGH'))
})

test('Bug #6: safe viewport framing avoids topbar, project context, and docks across 1500x950, 1440x900, and 390x844', () => {
  const plan = {
    id: 'plan-1',
    title: '魂契 R1',
    draft_version: 1,
    head_revision: null,
    draft: {
      brief: { intentText: 'goal', fields: {}, materialIds: [] },
      tasks: Array.from({ length: 15 }, (_, index) => ({
        id: `t-${index}`,
        groupId: `g-${Math.floor(index / 5)}`,
        phase: 'production',
        title: `Task ${index}`,
        instructions: 'do',
        kind: 'manual',
        required: true,
        dependsOn: [],
        workflowRef: null,
      })),
      board: {
        layout: 'rows',
        canvasId: 'c1',
        source: 's',
        goal: 'g',
        x: 64,
        y: 64,
        groups: [0, 1, 2].map((index) => ({
          id: `g-${index}`,
          title: `Stage ${index + 1}`,
          description: 'desc',
          parentGroupId: null,
          x: 404,
          y: 64 + index * 410,
          collapsed: false,
        })),
      },
    },
  }
  const bounds = productionPlanFrameBounds(plan)

  // 1500x950 desktop with topbar (26..70), left panel (18..308), right inspector (1210..1490), bottom dock (892..938)
  const safe1500 = computeSafeViewportRect(
    { width: 1500, height: 950 },
    {
      top: [{ left: 0, top: 0, right: 1500, bottom: 16, width: 1500, height: 16 }, { left: 420, top: 26, right: 1080, bottom: 70, width: 660, height: 44 }],
      topLeft: { left: 28, top: 78, right: 308, bottom: 114, width: 280, height: 36 },
      left: [{ left: 0, top: 16, right: 18, bottom: 950, width: 18, height: 934 }, { left: 28, top: 122, right: 308, bottom: 878, width: 280, height: 756 }],
      right: [{ left: 1210, top: 26, right: 1490, bottom: 940, width: 280, height: 914 }],
      bottom: [{ left: 450, top: 892, right: 1050, bottom: 938, width: 600, height: 46 }],
    },
  )
  const framed1500 = computeFramedViewport({ bounds, safeRect: safe1500, currentZoom: 100, mode: 'plan' })
  const scale1500 = framed1500.zoom / 100
  const overviewTop1500 = framed1500.y + (plan.draft.board.y + 68) * scale1500
  const stage1Top1500 = framed1500.y + (plan.draft.board.groups[0].y + 68) * scale1500
  const overviewLeft1500 = framed1500.x + (plan.draft.board.x + 50) * scale1500
  assert.ok(overviewTop1500 >= 70 + 20, `overviewTop ${overviewTop1500} must clear topbar (70)`)
  assert.ok(stage1Top1500 >= 70 + 20, `stage1Top ${stage1Top1500} must clear topbar (70)`)
  assert.ok(overviewLeft1500 >= 308 + 24, `overviewLeft ${overviewLeft1500} must clear left panel (308)`)

  // 1440x900 desktop with left panel CLOSED: topLeft project context (78..114) overlaps horizontal safe area
  const safe1440 = computeSafeViewportRect(
    { width: 1440, height: 900 },
    {
      top: [{ left: 400, top: 26, right: 1040, bottom: 70, width: 640, height: 44 }],
      topLeft: { left: 28, top: 78, right: 308, bottom: 114, width: 280, height: 36 },
      left: [{ left: 0, top: 16, right: 18, bottom: 900, width: 18, height: 884 }],
      right: [{ left: 1150, top: 26, right: 1430, bottom: 890, width: 280, height: 864 }],
      bottom: [{ left: 420, top: 842, right: 1020, bottom: 888, width: 600, height: 46 }],
    },
  )
  assert.ok(safe1440.top >= 114 + 20)
  const framed1440 = computeFramedViewport({ bounds, safeRect: safe1440, currentZoom: 100, mode: 'plan' })
  const overviewTop1440 = framed1440.y + (plan.draft.board.y + 68) * (framed1440.zoom / 100)
  assert.ok(overviewTop1440 >= 114 + 20, `overviewTop ${overviewTop1440} must clear project context (114)`)

  // 390x844 mobile with overlay drawer open (triggers minBandWidth fallback)
  const safe390 = computeSafeViewportRect(
    { width: 390, height: 844 },
    {
      top: [{ left: 28, top: 26, right: 380, bottom: 68, width: 352, height: 42 }],
      topLeft: { left: 28, top: 78, right: 308, bottom: 114, width: 280, height: 36 },
      left: [{ left: 0, top: 16, right: 18, bottom: 844, width: 18, height: 828 }],
      right: [{ left: 84, top: 122, right: 380, bottom: 834, width: 296, height: 712 }],
      bottom: [{ left: 20, top: 786, right: 370, bottom: 832, width: 350, height: 46 }],
    },
  )
  assert.equal(safe390.left, 18 + 12)
  assert.equal(safe390.right, 390 - 12)
  assert.ok(safe390.top >= 114 + 14)
  assert.ok(safe390.bottom <= 786 - 14)

  // Tall target in 'layer' mode top-aligns inside safeTop instead of clipping behind topbar
  const tallLayer = computeFramedViewport({
    bounds: { x: 0, y: 0, width: 308, height: 1200 },
    safeRect: safe1500,
    currentZoom: 100,
    mode: 'layer',
  })
  assert.equal(tallLayer.zoom, 100)
  assert.equal(tallLayer.y + 68, safe1500.top)
})

test('Bug #7: production plan confirmation replies suppress Add-to-Canvas and resolve planId', () => {
  assert.equal(
    isProductionPlanConfirmationReply({
      kind: 'reply',
      text: '制作规划草稿已添加到画布。',
      productionPlanResult: { action: 'create', planId: 'plan-1' },
    }),
    true,
  )
  assert.equal(
    isProductionPlanConfirmationReply({
      kind: 'reply',
      text: '制作规划已更新。',
      intent: 'production_canvas_patch',
    }),
    true,
  )
  assert.equal(
    isProductionPlanConfirmationReply({
      kind: 'reply',
      text: '制作规划草稿已添加到画布。',
    }),
    true,
  )
  assert.equal(
    isProductionPlanConfirmationReply({
      kind: 'clarification',
      text: '任务有关联成果。请明确确认移除该任务，已有成果仍保留。',
      intent: 'production_canvas_patch',
    }),
    false,
  )
  assert.equal(
    isProductionPlanConfirmationReply({
      kind: 'reply',
      text: '普通设计回复建议。',
      intent: 'discussion',
    }),
    false,
  )
  assert.equal(
    resolveConfirmationPlanId({
      productionPlanResult: { action: 'create', planId: 'plan-direct' },
      conversionSourceId: 'msg-1',
      convertedPlans: { 'msg-1': 'plan-legacy' },
    }),
    'plan-direct',
  )
  assert.equal(
    resolveConfirmationPlanId({
      conversionSourceId: 'msg-1',
      convertedPlans: { 'msg-1': 'plan-legacy' },
    }),
    'plan-legacy',
  )
})
