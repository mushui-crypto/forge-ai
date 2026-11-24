import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseProjectContextProposal,
  parseProjectContextProposalResolution,
  requestedProjectContextProposalAction,
  serializeProjectContextProposal,
  serializeProjectContextProposalResolution,
} from '../src/agent/project-context-proposal.ts'
import { directorDecision } from '../server/src/modules/agent-runtime/director-plan.ts'

test('project context proposals preserve a reviewable before and after snapshot', () => {
  const proposal = {
    version: 1,
    proposalRunId: 'run-001',
    baseProjectRevision: 7,
    changes: [{ field: 'description', before: '旧简介', after: '新简介' }],
  }
  const encoded = serializeProjectContextProposal('我草拟了一版项目简介。', proposal)
  assert.deepEqual(parseProjectContextProposal(encoded), { message: '我草拟了一版项目简介。', proposal })
  assert.equal(parseProjectContextProposal('普通消息'), null)
})

test('project context proposal resolution is durable and validates status', () => {
  const resolution = { version: 1, proposalRunId: 'run-001', status: 'applied', projectRevision: 8 }
  const encoded = serializeProjectContextProposalResolution('已将草稿写回项目上下文。', resolution)
  assert.deepEqual(parseProjectContextProposalResolution(encoded), { message: '已将草稿写回项目上下文。', resolution })
  assert.equal(parseProjectContextProposalResolution('[[FORGE_PROJECT_CONTEXT_PROPOSAL_RESOLUTION_V1]]{}'), null)
})

test('Director recognizes the existing exact natural-language proposal confirmations', () => {
  assert.equal(requestedProjectContextProposalAction('确认。'), 'confirm')
  assert.equal(requestedProjectContextProposalAction('  确认替换！  '), 'confirm')
  assert.equal(requestedProjectContextProposalAction('取消？'), 'cancel')
  assert.equal(requestedProjectContextProposalAction('取消替换'), 'cancel')
  assert.equal(requestedProjectContextProposalAction('请确认项目简介'), null)
})

test('director accepts context proposals without executing project tools', () => {
  const decision = directorDecision({
    mode: 'context_proposal',
    message: '我草拟了一版项目简介，请确认是否替换。',
    steps: [],
    contextUpdate: { description: '新简介', visualStyle: null, constraints: null },
  }, 'canvas-001')
  assert.equal(decision.mode, 'context_proposal')
  assert.deepEqual(decision.steps, [])
  assert.equal(decision.contextUpdate?.description, '新简介')
  assert.throws(() => directorDecision({
    mode: 'context_proposal',
    message: '空草稿',
    steps: [],
    contextUpdate: { description: null, visualStyle: null, constraints: null },
  }, 'canvas-001'))
})

test('Director keeps the current Asset Skills tool contract', () => {
  const decision = directorDecision({
    mode: 'execute',
    message: 'Apply the selected asset skill.',
    steps: [
      { title: 'Read project context', tool: 'project_context.get', input: '{}', dependsOn: [], expectedOutput: 'Context', completionCriteria: 'Loaded' },
      { title: 'Process the source asset', tool: 'asset_skill.execute', input: JSON.stringify({
        skill: 'character-multiview', source_asset_id: 'asset-001', intent: 'Make a clean turntable sheet.', canvas_id: 'canvas-001',
      }), dependsOn: [0], expectedOutput: 'Processed asset', completionCriteria: 'Skill completed' },
    ],
  }, 'canvas-001')
  assert.equal(decision.mode, 'execute')
  assert.equal(decision.steps[1].tool, 'asset_skill.execute')
})
