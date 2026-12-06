import type { GameParadigm } from './paradigms'
import type { SequenceFacing, SequencePerspective } from './sequence-frame-pipeline'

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

export type CollisionMode = 'solid' | 'background'

export type ColliderBox = {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export type CollidableLayerLike = {
  id: string
  x: number
  y: number
  width: number
  height: number
  hidden?: boolean
  container?: 'group' | 'frame'
  collisionMode?: CollisionMode
}

export function extractWorldColliders(layers: readonly CollidableLayerLike[], heroId: string): ColliderBox[] {
  return layers
    .filter(
      layer =>
        layer.id !== heroId &&
        !layer.hidden &&
        layer.container !== 'group' &&
        layer.collisionMode !== 'background' &&
        layer.width > 1 &&
        layer.height > 1
    )
    .map(layer => ({
      id: layer.id,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
    }))
}

export type PlayableCharacterState = {
  x: number
  y: number
  width: number
  height: number
  vx: number
  vy: number
  grounded: boolean
  facing: SequenceFacing
  action: 'idle' | 'move' | 'action'
  actionTimer: number
}

export type PlayableInput = {
  left: boolean
  right: boolean
  up: boolean
  down: boolean
  jump: boolean
  action: boolean
}

function overlaps(ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by
}

const MOVE_SPEED = 260
const GRAVITY = 1650
const JUMP_VELOCITY = -620
const MAX_FALL_SPEED = 980
const ACTION_DURATION = 0.32

export function stepPlayableCharacter(
  state: PlayableCharacterState,
  input: PlayableInput,
  colliders: readonly ColliderBox[],
  options: {
    perspective: SequencePerspective
    dt: number
    fallbackGroundY?: number
  }
): PlayableCharacterState {
  const dt = Math.min(0.05, Math.max(0.001, options.dt))
  const moveX = (input.right ? 1 : 0) - (input.left ? 1 : 0)
  const moveY = (input.down ? 1 : 0) - (input.up ? 1 : 0)

  let nextFacing = state.facing
  if (moveX < 0) nextFacing = 'left'
  else if (moveX > 0) nextFacing = 'right'

  let actionTimer = Math.max(0, state.actionTimer - dt)
  if (input.action && actionTimer <= 0) {
    actionTimer = ACTION_DURATION
  }

  let x = state.x
  let y = state.y
  let vx: number
  let vy = state.vy
  let grounded = false

  if (options.perspective === 'topdown') {
    const length = Math.hypot(moveX, moveY)
    vx = length > 0 ? (moveX / length) * MOVE_SPEED : 0
    vy = length > 0 ? (moveY / length) * MOVE_SPEED : 0

    // Resolve X axis against colliders
    x += vx * dt
    for (const box of colliders) {
      if (overlaps(x, y, state.width, state.height, box.x, box.y, box.width, box.height)) {
        if (vx > 0) x = box.x - state.width
        else if (vx < 0) x = box.x + box.width
        vx = 0
      }
    }

    // Resolve Y axis against colliders
    y += vy * dt
    for (const box of colliders) {
      if (overlaps(x, y, state.width, state.height, box.x, box.y, box.width, box.height)) {
        if (vy > 0) y = box.y - state.height
        else if (vy < 0) y = box.y + box.height
        vy = 0
      }
    }
    grounded = true
  } else {
    vx = moveX * MOVE_SPEED
    x += vx * dt
    for (const box of colliders) {
      if (overlaps(x, y, state.width, state.height, box.x, box.y, box.width, box.height)) {
        if (vx > 0) x = box.x - state.width
        else if (vx < 0) x = box.x + box.width
        vx = 0
      }
    }

    if ((input.jump || input.up) && state.grounded) {
      vy = JUMP_VELOCITY
    }
    vy = Math.min(MAX_FALL_SPEED, vy + GRAVITY * dt)
    y += vy * dt

    for (const box of colliders) {
      if (overlaps(x, y, state.width, state.height, box.x, box.y, box.width, box.height)) {
        if (vy >= 0) {
          y = box.y - state.height
          vy = 0
          grounded = true
        } else {
          y = box.y + box.height
          vy = 0
        }
      }
    }

    if (!grounded && options.fallbackGroundY !== undefined && y + state.height >= options.fallbackGroundY) {
      const hasColliderBelow = colliders.some(
        box => box.x + box.width > x && box.x < x + state.width && box.y >= y + state.height - 2
      )
      if (!hasColliderBelow) {
        y = options.fallbackGroundY - state.height
        vy = 0
        grounded = true
      }
    }
  }

  const isMoving = Math.abs(vx) > 1 || (options.perspective === 'topdown' ? Math.abs(vy) > 1 : !grounded)
  const action: PlayableCharacterState['action'] = actionTimer > 0 ? 'action' : isMoving ? 'move' : 'idle'

  return {
    x,
    y,
    width: state.width,
    height: state.height,
    vx,
    vy,
    grounded,
    facing: nextFacing,
    action,
    actionTimer,
  }
}

export function computePlayableCameraFollow(input: {
  heroX: number
  heroY: number
  heroWidth: number
  heroHeight: number
  cameraX: number
  cameraY: number
  zoom: number
  viewportWidth: number
  viewportHeight: number
  stageOffsetX?: number
  stageOffsetY?: number
  dt: number
}): { x: number; y: number } | null {
  const scale = input.zoom / 100
  if (scale <= 0 || input.viewportWidth <= 0 || input.viewportHeight <= 0) return null
  const offsetX = input.stageOffsetX ?? 50
  const offsetY = input.stageOffsetY ?? 68

  const heroScreenLeft = input.cameraX + (input.heroX + offsetX) * scale
  const heroScreenRight = heroScreenLeft + input.heroWidth * scale
  const heroScreenTop = input.cameraY + (input.heroY + offsetY) * scale
  const heroScreenBottom = heroScreenTop + input.heroHeight * scale

  const marginX = Math.min(180, input.viewportWidth * 0.22)
  const marginY = Math.min(140, input.viewportHeight * 0.22)

  let targetX = input.cameraX
  let targetY = input.cameraY

  if (heroScreenLeft < marginX) targetX += marginX - heroScreenLeft
  else if (heroScreenRight > input.viewportWidth - marginX) targetX -= heroScreenRight - (input.viewportWidth - marginX)

  if (heroScreenTop < marginY) targetY += marginY - heroScreenTop
  else if (heroScreenBottom > input.viewportHeight - marginY) targetY -= heroScreenBottom - (input.viewportHeight - marginY)

  if (Math.abs(targetX - input.cameraX) < 0.5 && Math.abs(targetY - input.cameraY) < 0.5) {
    return null
  }
  const factor = 1 - Math.exp(-10 * Math.min(0.05, Math.max(0.001, input.dt)))
  return {
    x: input.cameraX + (targetX - input.cameraX) * factor,
    y: input.cameraY + (targetY - input.cameraY) * factor,
  }
}
