export const lastColumn = 4;

export const parts = Object.freeze([
  Object.freeze({ id: 'valve', column: 1 }),
  Object.freeze({ id: 'seal', column: 3 }),
]);

const moves = Object.freeze({ left: -1, wait: 0, right: 1 });

export function newGame() {
  return { column: 0, score: 0, turns: 0, paused: false, collectedIds: [] };
}

export function togglePause(state) {
  return { ...state, paused: !state.paused };
}

export function advance(state, move) {
  if (state.paused || !Object.hasOwn(moves, move)) return state;

  const column = Math.min(lastColumn, Math.max(0, state.column + moves[move]));
  const collectedIds = new Set(state.collectedIds);
  let score = state.score;

  for (const part of parts) {
    if (part.column !== column) continue;
    collectedIds.add(part.id);
    score += 1;
  }

  return { ...state, column, score, turns: state.turns + 1, collectedIds: Array.from(collectedIds) };
}
