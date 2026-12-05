import assert from 'node:assert/strict'
import test from 'node:test'
import {formatWorkflowFileSize} from '../src/presentation/workflow-file-size.ts'

test('Workflow file sizes choose the display unit before rounding', () => {
  for (const [bytes, label] of [
    [0, '0 B'], [1023, '1023 B'], [1024, '1.0 KB'], [1536, '1.5 KB'],
    [1048575, '1024.0 KB'], [1048576, '1.0 MB'], [1572864, '1.5 MB'],
  ]) {
    assert.equal(formatWorkflowFileSize(bytes), label)
  }
})
