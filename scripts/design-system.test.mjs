import test from 'node:test'
import assert from 'node:assert/strict'
import { getStatusPresentation } from '../src/components/ui/status.ts'

test('shared task status presentation covers P05 states with text and non-color tone', () => {
  assert.deepEqual(getStatusPresentation('planning'), { label: '规划中', tone: 'planning' })
  assert.deepEqual(getStatusPresentation('awaiting_approval'), { label: '待审核', tone: 'approval' })
  assert.deepEqual(getStatusPresentation('running'), { label: '执行中', tone: 'running' })
  assert.deepEqual(getStatusPresentation('paused'), { label: '已暂停', tone: 'paused' })
  assert.deepEqual(getStatusPresentation('succeeded'), { label: '已完成', tone: 'success' })
  assert.deepEqual(getStatusPresentation('failed'), { label: '失败', tone: 'danger' })
  assert.deepEqual(getStatusPresentation('cancelled'), { label: '已取消', tone: 'neutral' })
})

test('unknown shared status remains visible with neutral tone', () => {
  assert.deepEqual(getStatusPresentation('custom-state'), { label: 'custom-state', tone: 'neutral' })
})
