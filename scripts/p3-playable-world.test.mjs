import test from 'node:test'
import assert from 'node:assert/strict'
import { routeCanvasExperience, createPlayableWorld, switchCanvasWorldMode, restartPlayableWorld } from '../src/game/playable-world.ts'

test('routes canvas paradigms and standalone paradigms', () => {
  assert.equal(routeCanvasExperience({ engineShape: '2d-canvas' }), 'playable-world')
  assert.equal(routeCanvasExperience({ engineShape: '2.5d-canvas' }), 'playable-world')
  assert.equal(routeCanvasExperience({ engineShape: 'standalone-preview' }), 'standalone-preview')
})
test('switches, hides orchestration through mode state, and restarts world', () => {
  const initial = createPlayableWorld([{ id: 'hero', kind: 'hero', x: 0, y: 0, width: 32, height: 32 }])
  const edit = switchCanvasWorldMode(initial, 'orchestration')
  assert.equal(edit.mode, 'orchestration'); assert.equal(edit.running, false); assert.equal(edit.epoch, 1)
  const restarted = restartPlayableWorld(switchCanvasWorldMode(edit, 'playable'))
  assert.equal(restarted.mode, 'playable'); assert.equal(restarted.running, true); assert.equal(restarted.epoch, 3)
})
