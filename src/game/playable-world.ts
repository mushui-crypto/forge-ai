import type { GameParadigm } from './paradigms'

export type CanvasExperience = 'playable-world' | 'standalone-preview'
export type CanvasWorldMode = 'orchestration' | 'playable'

/** Routes a paradigm to the canvas experience supported by the current product. */
export function routeCanvasExperience(paradigm: Pick<GameParadigm, 'engineShape'>): CanvasExperience {
  return paradigm.engineShape === '2d-canvas' || paradigm.engineShape === '2.5d-canvas'
    ? 'playable-world'
    : 'standalone-preview'
}

export type WorldEntity = { id: string; kind: 'background' | 'terrain' | 'hero' | 'prop' | 'obstacle'; x: number; y: number; width: number; height: number; src?: string }
export type PlayableWorldState = { mode: CanvasWorldMode; entities: WorldEntity[]; running: boolean; epoch: number }

export function createPlayableWorld(entities: WorldEntity[] = []): PlayableWorldState {
  return { mode: 'playable', entities: entities.map(entity => ({ ...entity })), running: true, epoch: 0 }
}

export function switchCanvasWorldMode(state: PlayableWorldState, mode: CanvasWorldMode): PlayableWorldState {
  return { ...state, mode, running: mode === 'playable', epoch: state.epoch + 1 }
}

export function restartPlayableWorld(state: PlayableWorldState): PlayableWorldState {
  return { ...state, running: true, epoch: state.epoch + 1 }
}
