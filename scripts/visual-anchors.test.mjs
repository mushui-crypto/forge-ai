import assert from 'node:assert/strict'
import test from 'node:test'
import { isBusinessPath } from '../server/src/api/business-router.ts'

test('visual anchor routes stay on the business handler', () => {
  for (const path of [
    '/api/v1/projects/p1/visual-anchors',
    '/api/v1/projects/p1/visual-anchors/',
    '/api/v1/projects/p1/visual-anchors/style',
    '/api/v1/projects/p1/visual-anchors/a1',
  ]) assert.equal(isBusinessPath(path), true, path)
})

test('visual anchor lookalikes stay outside the business handler', () => {
  for (const path of [
    '/api/v1/projects/p1/visual-anchors?source=canvas',
    '/api/v1/projects/p1/visual-anchors-extra',
    '/api/v1/projects/p1/visual-anchor',
    '/api/v1/projects/p1/unknown-resource',
  ]) assert.equal(isBusinessPath(path), false, path)
})
