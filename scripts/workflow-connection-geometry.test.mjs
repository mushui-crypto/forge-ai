import assert from 'node:assert/strict'
import test from 'node:test'
import { connectionAnchor, connectionAnchors, directionalConnectionCurve } from '../src/components/canvas/workflow-connection-geometry.ts'

const bounds = (x, y, width = 240, height = 160) => ({x, y, width, height})
const sides = (source, target) => {
  const {a, b} = connectionAnchors(source, target)
  return [a.side, b.side]
}

test('horizontal, vertical, and oblique layouts use facing side pairs', () => {
  const output = bounds(0, 0)
  assert.deepEqual(sides(bounds(-420, 0), output), ['right', 'left'])
  assert.deepEqual(sides(bounds(0, -330), output), ['bottom', 'top'])
  assert.deepEqual(sides(output, bounds(190, 180)), ['right', 'top'])
  assert.deepEqual(sides(output, bounds(0, -330)), ['top', 'bottom'])
  assert.deepEqual(sides(output, bounds(-420, 0)), ['left', 'right'])
})

test('movement recalculates the route and zoom scales its screen coordinates', () => {
  const first = connectionAnchors(bounds(-420, 0), bounds(0, 0))
  const moved = connectionAnchors(bounds(0, -330), bounds(0, 0))
  const path = (pair, zoom) => directionalConnectionCurve(pair.a, pair.b, 0, zoom)
  assert.notEqual(path(first, 1), path(moved, 1))
  assert.equal(path(moved, 0.5), 'M 85 -51 C 85 -17, 85 0, 85 34')
})

test('a gesture can select either endpoint handle and rotated handles retain their outward normal', () => {
  const a = bounds(0, 0), b = bounds(420, 0)
  const gesture = connectionAnchors(a, b, 'bottom', 'top')
  assert.deepEqual([gesture.a.side, gesture.b.side], ['bottom', 'top'])
  assert.deepEqual([gesture.a.normal.y, gesture.b.normal.y], [1, -1])
  const rotated = connectionAnchor({...a, rotation: 90}, 'right')
  assert.ok(Math.abs(rotated.x - 170) < 1e-9)
  assert.equal(rotated.y, 268)
  assert.ok(Math.abs(rotated.normal.x) < 1e-9)
  assert.equal(rotated.normal.y, 1)
})
