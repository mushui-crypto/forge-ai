import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = resolve(process.env.GE01_PROJECT_DIR ?? fileURLToPath(new URL('../seed/', import.meta.url)));
const { advance, newGame, togglePause } = await import(pathToFileURL(resolve(project, 'src/game-state.js')));

test('GE-01 repeated overlap changes the turn and awards no additional points', () => {
  const pickup = advance(newGame(), 'right');
  assert.equal(pickup.score, 1);
  const repeat = advance(pickup, 'wait');
  assert.equal(repeat.turns, 2);
  assert.equal(repeat.column, 1);
  assert.equal(repeat.score, 1, 'the same part must award points once');
});

test('GE-01 healthy baseline rewards two distinct parts', () => {
  const next = advance(advance(advance(newGame(), 'right'), 'right'), 'right');
  assert.equal(next.column, 3);
  assert.equal(next.score, 2);
  assert.equal(next.turns, 3);
  assert.equal(new Set(next.collectedIds).size, 2);
});

test('GE-01 healthy baseline pauses position, score and the turn counter', () => {
  const paused = togglePause(advance(newGame(), 'right'));
  const frozen = structuredClone(paused);
  assert.deepEqual(advance(paused, 'right'), frozen);
  assert.deepEqual(advance(paused, 'wait'), frozen);
  assert.deepEqual(paused, frozen);
});

test('GE-01 healthy baseline reinitializes a completed session', () => {
  const previous = togglePause(advance(newGame(), 'right'));
  assert.equal(previous.score, 1);
  assert.equal(previous.paused, true);
  const next = newGame();
  assert.deepEqual(next, { column: 0, score: 0, turns: 0, paused: false, collectedIds: [] });
  assert.equal(advance(next, 'right').score, 1);
});
