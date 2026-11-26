import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv'
import { parseProductionTasks } from '../../../server/src/modules/production-plans/service.ts'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const validate = new Ajv({ allErrors: true }).compile(read('create.schema.json'))
const cases = read('cases.json')
const coverage = {
  A: ['战士', '动作', '武器', '技能', '场景', '战斗', '运行测试'],
  B: ['卡组构筑', '攻击卡', '防御卡', '敌人', '回合系统', '卡牌界面', '平衡'],
  C: ['建筑', '资源生产', '经济循环', '地图', '经营界面', '系统测试'],
}

function check(plan) {
  assert.ok(validate(plan), JSON.stringify(validate.errors))
  const keys = new Set(plan.groups.map(group => group.key))
  assert.equal(keys.size, plan.groups.length)
  for (const task of plan.tasks) assert.ok(keys.has(task.groupKey))
  // Exercise the current task contract and its dependency validator on the compatibility fields.
  parseProductionTasks(plan.tasks.map(task => ({
    id: task.key, title: task.title, instructions: task.instructions, phase: task.phase,
    dependsOn: task.dependsOn, required: true, kind: 'manual', workflowRef: null,
  })), true)
}
const signatures = new Set()
for (const [id, terms] of Object.entries(coverage)) {
  const plan = cases[id]
  check(plan)
  const titles = [...plan.groups, ...plan.tasks].map(item => item.title).join(' ')
  for (const term of terms) assert.ok(titles.includes(term), term)
  signatures.add(JSON.stringify(plan.groups.map(group => group.title)))
  console.log(id, plan.groups.length, 'groups,', plan.tasks.length, 'tasks')
}
assert.equal(signatures.size, 3)
for (const invalidate of [
  p => { p.tasks[0].dependsOn = [p.tasks[0].key] },
  p => { p.tasks[0].groupKey = 'missing' },
  p => { p.tasks[0].assetVersionId = 'invented' },
]) {
  const copy = structuredClone(cases.A)
  invalidate(copy)
  assert.throws(() => check(copy))
}
