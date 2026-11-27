import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { executionFixture } from './lib/p09-c02-03-fixture.mjs'
import { ServerAgentRunner } from '../server/src/modules/agent-runtime/runner.ts'
import { IdentityService } from '../server/src/modules/identity/service.ts'

test(
  'Bug #5 & #7 server integration: follow-up production_canvas_create carries prior Artifact + P0 overrides and exposes productionPlanResult',
  { timeout: 120000 },
  async (t) => {
    const f = await executionFixture()
    t.after(f.close)
    const owner = f.actors.owner
    const cases = JSON.parse(
      await readFile(new URL('../docs/architecture/pp-01/cases.json', import.meta.url), 'utf8'),
    )
    const canvas = (await f.call(owner, f.root + '/canvases', 'POST', {})).data
    const planCanvasPath = `${f.root}/production-plans/canvas/${canvas.id}`
    const config = {
      environment: 'test',
      corsOrigins: new Set(),
      maxBodyBytes: 262144,
      apiOnly: false,
      sessionTtlSeconds: 3600,
      sessionIdleSeconds: 1800,
      registrationEnabled: true,
      loginFailureLimit: 5,
      loginFailureWindowSeconds: 60,
    }
    const identity = new IdentityService(f.pool, config)

    let queue = []
    const calls = []
    const provider = {
      async structuredStreaming(input) {
        assert.ok(queue.length, `unexpected model dispatch: ${input.source}`)
        calls.push({
          source: input.source,
          prompt: input.prompt,
          context: input.context,
        })
        await input.beforeDispatch?.()
        return {
          result: queue.shift(),
          requestId: 'fixture',
          usage: { modelId: 'fixture', inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        }
      },
    }
    const worker = new ServerAgentRunner(f.pool, identity, { environment: 'test', provider })

    const soulPactV01 = [
      '# 《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1',
      '',
      '## 一、项目范围与核心体验',
      '2D 横版动作潜行试玩切片，核心循环为「潜入侦察 -> 契约蓄力破防 -> 撤离结算」。',
      '',
      '## 二、制作阶段顺序（共 4 阶段）',
      '### 阶段 1：玩法规格与主角动作基准',
      '### 阶段 2：核心角色与敌人美术生产',
      '### 阶段 3：R1 主线关卡场景与交互道具',
      '### 阶段 4：战斗手感调优与可玩切片验收',
      '',
      ...Array.from(
        { length: 260 },
        (_, i) => `- 细化条目 ${i + 1}：魂契系统镜头反馈、敌方警觉阈值与受击判定窗口参数说明。`,
      ),
      '',
      '## 五、最终交付数量与尾段验收指标',
      '首关共需 1 名主角、2 种普通敌人、1 名关底首领，验收要求 60fps 无阻塞报错。',
    ].join('\n')
    assert.ok(soulPactV01.length > 9000, 'Expected ~9,100+ char Artifact fixture')

    // Turn 1: generate planning Artifact in conversation
    queue = [
      {
        mode: 'reply',
        intent: 'design',
        message: soulPactV01,
        steps: [],
        artifact: {
          type: 'design',
          title: '《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1',
          summary: 'R1 总体策划、4 个阶段顺序与交付数量指标',
        },
      },
    ]
    const turn1 = await f.call(owner, f.root + '/conversations', 'POST', {
      canvasId: canvas.id,
      prompt: '请为《魂契 SoulPact》撰写 R1 总体策划与可拆解生产方案 v0.1。',
    })
    assert.equal(turn1.status, 202, JSON.stringify(turn1.error))
    await worker.runOnce(f.projectId)

    const conversationId = turn1.data.conversationId

    // Turn 2: follow-up in the SAME conversation WITHOUT quotedReplyId / productionSource / contextObjectId
    const turn2Prompt = [
      '已确认以下 6 项 P0 最终决策：',
      '1. 主视角固定 2D 横版。',
      '2. 阶段顺序保持 4 阶段不变。',
      '3. 美术风格采用冷暗奇幻剪影。',
      '4. 首领战保留二阶段转场。',
      '5.（更正）R1 取消双武器切换，仅保留单一魂刃与格挡反击。',
      '6. 输出仅包含可玩切片与资产规格。',
      '现在请直接根据 v0.1 方案与上述已拍板的 P0 最终决策，创建本项目的「制作规划画布」。',
    ].join('\n')

    queue = [
      {
        mode: 'reply',
        intent: 'production_canvas_create',
        message: '将根据 v0.1 方案与 P0 决策创建制作规划画布。',
        steps: [],
      },
      cases.A,
    ]
    const turn2 = await f.call(owner, `${f.root}/conversations/${conversationId}/messages`, 'POST', {
      canvasId: canvas.id,
      prompt: turn2Prompt,
    })
    assert.equal(turn2.status, 202, JSON.stringify(turn2.error))
    await worker.runOnce(f.projectId)
    assert.equal(queue.length, 0)

    const planCall = calls.at(-2)
    assert.equal(planCall.source, 'director.plan')
    assert.ok(planCall.prompt.includes('《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1'))

    const contentCall = calls.at(-1)
    assert.equal(contentCall.source, 'director.content')
    const parsedContext = JSON.parse(contentCall.context)
    assert.equal(parsedContext.sourceKind, 'conversation_artifact')
    assert.equal(parsedContext.sourceMetadata?.title, '《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1')
    assert.equal(parsedContext.source, soulPactV01)
    assert.ok(parsedContext.source.includes('## 一、项目范围与核心体验'))
    assert.ok(parsedContext.source.includes('首关共需 1 名主角、2 种普通敌人、1 名关底首领'))
    assert.equal(parsedContext.request, turn2Prompt)
    assert.match(parsedContext.overridePrecedence, /authoritative/i)
    assert.match(contentCall.prompt, /authoritative/i)

    const plansAfterCreate = (await f.call(owner, planCanvasPath)).data.plans
    assert.equal(plansAfterCreate.length, 1)
    const createdPlan = plansAfterCreate[0]
    assert.ok(createdPlan.draft.board.source.includes('《魂契 SoulPact》R1 总体策划与可拆解生产方案 v0.1'))
    assert.ok(createdPlan.draft.board.source.includes('首关共需 1 名主角、2 种普通敌人、1 名关底首领'))
    assert.ok(createdPlan.draft.board.source.includes('# 后续用户决策与覆盖要求（优先生效）'))
    assert.ok(createdPlan.draft.board.source.includes('5.（更正）R1 取消双武器切换，仅保留单一魂刃与格挡反击。'))

    const detailAfterCreate = (await f.call(owner, `${f.root}/conversations/${conversationId}`)).data
    const turn2Run = detailAfterCreate.runs.find((run) => run.id === turn2.data.runId)
    assert.equal(turn2Run.jobState, 'completed')
    assert.deepEqual(turn2Run.productionPlanResult, {
      action: 'create',
      planId: createdPlan.id,
    })

    // Turn 3: patch the created plan and verify productionPlanResult reflects patch
    const [firstTask] = createdPlan.draft.tasks
    queue = [
      {
        mode: 'reply',
        intent: 'production_canvas_patch',
        message: '将更新首项任务的完成条件。',
        steps: [],
      },
      {
        planId: createdPlan.id,
        ops: [
          {
            action: 'task.update',
            id: firstTask.id,
            fields: [{ name: 'completionCriteria', value: '单武器魂刃格挡反击判定稳定触发。' }],
            dependsOn: [],
          },
        ],
      },
    ]
    const turn3 = await f.call(owner, `${f.root}/conversations/${conversationId}/messages`, 'POST', {
      canvasId: canvas.id,
      prompt: '把第一个任务的完成条件改成单武器魂刃格挡反击判定稳定触发。',
    })
    assert.equal(turn3.status, 202, JSON.stringify(turn3.error))
    await worker.runOnce(f.projectId)

    const detailAfterPatch = (await f.call(owner, `${f.root}/conversations/${conversationId}`)).data
    const turn3Run = detailAfterPatch.runs.find((run) => run.id === turn3.data.runId)
    assert.equal(turn3Run.jobState, 'completed')
    assert.deepEqual(turn3Run.productionPlanResult, {
      action: 'patch',
      planId: createdPlan.id,
    })
  },
)
