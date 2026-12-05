/** Phase 2+: anchor-confirmed sequence frame production & normalization orchestration. */
export type SequenceAssetKind = 'character' | 'prop' | 'obstacle'
export type SequenceAction = 'idle' | 'move' | 'action' | 'default' | 'interact'
export type SequencePerspective = 'side' | 'topdown'
export type SequenceFacing = 'left' | 'right'
export type SequenceMode = '2d' | '2.5d'
export type SequenceDirection = 'front' | 'front_right' | 'right' | 'back_right' | 'back' | 'back_left' | 'left' | 'front_left'
export type SequenceActionFrames = { frameIds: string[]; frameCount: number }
export type SequenceDirectionActions = Record<SequenceDirection, Partial<Record<SequenceAction, SequenceActionFrames>>>
export const SEQUENCE_DIRECTIONS: readonly SequenceDirection[] = ['front','front_right','right','back_right','back','back_left','left','front_left']

export function selectSequenceDirection(input: {
  directions?: readonly SequenceDirection[]
  perspective?: SequencePerspective
  facing?: SequenceFacing
  vx?: number
  vy?: number
}): SequenceDirection {
  const available = input.directions?.length ? input.directions : ['front'] as SequenceDirection[]
  if (input.perspective !== 'topdown') return input.facing && available.includes(input.facing) ? input.facing : available[0] ?? 'front'
  const vx = input.vx ?? 0
  const vy = input.vy ?? 0
  const horizontal = Math.abs(vx) > 8 ? (vx > 0 ? 'right' : 'left') : undefined
  const vertical = Math.abs(vy) > 8 ? (vy > 0 ? 'front' : 'back') : undefined
  const candidate = vertical && horizontal
    ? `${vertical}_${horizontal}` as SequenceDirection
    : vertical ?? horizontal ?? (input.facing ?? 'right')
  if (available.includes(candidate)) return candidate
  const nearest = vertical ?? horizontal ?? (input.facing ?? 'right')
  if (available.includes(nearest as SequenceDirection)) return nearest as SequenceDirection
  return available[0] ?? 'front'
}
export type SpritePivot = { x: number; y: number }
export type FrameStatus = 'pending' | 'running' | 'succeeded' | 'failed'
export type FrameTask = {
  id: string
  action: SequenceAction
  frameIndex: number
  status: FrameStatus
  error: string | null
  assetRef: string | null
  frameWidth?: number
  frameHeight?: number
  pivot?: SpritePivot
  validationErrors?: string[]
  direction?: SequenceDirection
}
export type SequenceFrameSpec = {
  frameCount: number
  frameWidth: number
  frameHeight: number
  actions: Record<string, { frameIds: string[]; frameCount: number }>
  directionActions?: SequenceDirectionActions
  transparent: true
  anchorId: string
  version: number
  perspective?: SequencePerspective
  facing?: SequenceFacing
  pivot?: SpritePivot
  mode?: SequenceMode
  direction?: SequenceDirection
  directions?: SequenceDirection[]
}
export type PersistedSequenceFrames = {
  anchorId: string
  perspective: SequencePerspective
  facing: SequenceFacing
  frameWidth: number
  frameHeight: number
  pivot: SpritePivot
  actions: Record<string, { frameIds: string[]; frameCount: number }>
  directionActions?: SequenceDirectionActions
  spriteSheetAssetId?: string
  spriteSheetMaterialId?: string
  spriteSheetRef?: string
  updatedAt: string
  mode?: SequenceMode
  direction?: SequenceDirection
  directions?: SequenceDirection[]
  /** Server sequence job that produced these frames. */
  jobId?: string
}
export type SequenceFrameJob = {
  id: string
  assetId: string
  kind: SequenceAssetKind
  anchorId: string
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
  mode?: SequenceMode
  direction?: SequenceDirection
  status: FrameStatus
  tasks: FrameTask[]
  spec: SequenceFrameSpec | null
  revision: number
  directions?: SequenceDirection[]
  directionStatuses?: Record<SequenceDirection, FrameStatus>
}

const ACTIONS: Record<SequenceAssetKind, readonly SequenceAction[]> = {
  character: ['idle', 'move', 'action'],
  prop: ['default', 'interact'],
  obstacle: ['default', 'interact'],
}
const DEFAULT_FRAMES: Record<SequenceAction, number> = { idle: 4, move: 6, action: 6, default: 4, interact: 6 }

export function sequenceActions(kind: SequenceAssetKind): readonly SequenceAction[] {
  return ACTIONS[kind]
}

export function createSequenceFrameJob(input: {
  id: string
  assetId: string
  kind: SequenceAssetKind
  anchorId: string
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
  frameCounts?: Partial<Record<SequenceAction, number>>
  mode?: SequenceMode
  direction?: SequenceDirection
  directions?: SequenceDirection[]
}): SequenceFrameJob {
  const directions = input.directions?.length ? input.directions : [input.direction ?? 'front']
  const tasks = directions.flatMap(direction => ACTIONS[input.kind].flatMap(action =>
    Array.from({ length: Math.max(1, input.frameCounts?.[action] ?? DEFAULT_FRAMES[action]) }, (_, frameIndex) => ({
      id: `${input.id}:${direction}:${action}:${frameIndex}`,
      direction,
      action,
      frameIndex,
      status: 'pending' as const,
      error: null,
      assetRef: null,
    }))
  ))
  return {
    id: input.id,
    assetId: input.assetId,
    kind: input.kind,
    anchorId: input.anchorId,
    ...(input.perspective ? { perspective: input.perspective } : {}),
    ...(input.facing ? { facing: input.facing } : {}),
    ...(input.appearanceHint ? { appearanceHint: input.appearanceHint } : {}),
    ...(input.referenceMaterialId ? { referenceMaterialId: input.referenceMaterialId } : {}),
    ...(input.mode ? { mode: input.mode } : {}),
    ...(input.direction ? { direction: input.direction } : {}),
    status: 'pending',
    tasks,
    spec: null,
    revision: 1,
    directions,
    directionStatuses: Object.fromEntries(directions.map(direction => [direction, 'pending'])) as Record<SequenceDirection, FrameStatus>,
  }
}

export function confirmAnchorAndCreateJob(input: {
  anchorConfirmed: boolean
  id: string
  assetId: string
  kind: SequenceAssetKind
  anchorId: string
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
  frameCounts?: Partial<Record<SequenceAction, number>>
  mode?: SequenceMode
  direction?: SequenceDirection
}): SequenceFrameJob | null {
  return input.anchorConfirmed ? createSequenceFrameJob(input) : null
}

export type FrameProducer = (input: {
  anchorId: string
  action: SequenceAction
  frameIndex: number
  retry: number
  perspective?: SequencePerspective
  facing?: SequenceFacing
  appearanceHint?: string
  referenceMaterialId?: string
  mode?: SequenceMode
  direction?: SequenceDirection
  totalFrames?: number
  loopPhase?: string
  referenceFrameRefs?: string[]
}) => Promise<{ assetRef: string; transparent?: boolean }>

export type SequenceBatchProducer = (input: {
  anchorId: string
  action: SequenceAction
  frameCount: number
  frameIndices: number[]
  retry: number
  perspective?: SequencePerspective
  facing?: SequenceFacing
  mode?: SequenceMode
  direction?: SequenceDirection
  appearanceHint?: string
  referenceMaterialId?: string
}) => Promise<Array<{ frameIndex: number; assetRef: string }>>

export type BackgroundRemovalResult =
  | string
  | {
      assetRef: string
      frameWidth?: number
      frameHeight?: number
      pivot?: SpritePivot
    }

export type BackgroundRemover = (
  assetRef: string,
  meta?: {
    action: SequenceAction
    frameIndex: number
    perspective?: SequencePerspective
    facing?: SequenceFacing
    appearanceHint?: string
    frameWidth: number
    frameHeight: number
  }
) => Promise<BackgroundRemovalResult>

export async function runSequenceFrameJob(
  job: SequenceFrameJob,
  deps: {
    produce: FrameProducer
    produceSequence?: SequenceBatchProducer
    removeBackground: BackgroundRemover
    validateFrame?: (input: { assetRef: string; frameWidth: number; frameHeight: number; pivot?: SpritePivot; action: SequenceAction; frameIndex: number }) => string[]
    frameWidth: number
    frameHeight: number
    only?: { direction?: SequenceDirection; action?: SequenceAction; frameIndex?: number }
    onProgress?: (job: SequenceFrameJob) => void
  }
): Promise<SequenceFrameJob> {
  const next: SequenceFrameJob = structuredClone(job)
  next.status = 'running'
  const selected = next.tasks.filter(
    task =>
      (deps.only?.action === undefined || task.action === deps.only.action) &&
      (deps.only?.direction === undefined || (task.direction ?? next.direction ?? 'front') === deps.only.direction) &&
      (deps.only?.frameIndex === undefined || task.frameIndex === deps.only.frameIndex) &&
      task.status !== 'succeeded'
  )

  const pendingByAction = new Map<string, FrameTask[]>()
  for (const task of selected) {
    const group = pendingByAction.get(`${task.direction ?? next.direction ?? 'front'}:${task.action}`) ?? []
    group.push(task)
    pendingByAction.set(`${task.direction ?? next.direction ?? 'front'}:${task.action}`, group)
  }

  const orderedGroups = [...pendingByAction.entries()].sort((a,b) => {
    const [directionA] = a[0].split(':'); const [directionB] = b[0].split(':')
    return (next.directions ?? [next.direction ?? 'front']).indexOf(directionA as SequenceDirection) - (next.directions ?? [next.direction ?? 'front']).indexOf(directionB as SequenceDirection)
  })
  for (const [, actionTasks] of orderedGroups) {
    const action = actionTasks[0]!.action
    const direction = actionTasks[0]!.direction ?? next.direction
    if (direction && next.directionStatuses) { next.directionStatuses[direction] = 'running'; deps.onProgress?.(structuredClone(next)) }
    let batchResults: Map<number, string> | undefined
    if (deps.produceSequence && actionTasks.length > 1) {
      try {
        const result = await deps.produceSequence({
          anchorId: next.anchorId,
          action,
          frameCount: actionTasks.length,
          frameIndices: actionTasks.map(task => task.frameIndex),
          retry: next.revision,
          perspective: next.perspective,
          facing: next.facing,
          mode: next.mode,
          direction,
          appearanceHint: next.appearanceHint,
          referenceMaterialId: next.referenceMaterialId,
        })
        batchResults = new Map(result.map(item => [item.frameIndex, item.assetRef]))
      } catch {
        batchResults = undefined
      }
    }
    for (const task of actionTasks) {
    task.status = 'running'
    task.error = null
    try {
      const produced = batchResults?.has(task.frameIndex)
        ? { assetRef: batchResults.get(task.frameIndex)! }
        : await deps.produce({
          anchorId: next.anchorId,
          action: task.action,
          frameIndex: task.frameIndex,
          retry: next.revision,
          perspective: next.perspective,
          facing: next.facing,
          mode: next.mode,
          direction,
          appearanceHint: next.appearanceHint,
          referenceMaterialId: next.referenceMaterialId,
          totalFrames: actionTasks.length,
          loopPhase: `${task.frameIndex}/${actionTasks.length}`,
          referenceFrameRefs: next.tasks
            .filter(candidate => candidate.action === task.action && candidate.status === 'succeeded' && candidate.assetRef)
            .map(candidate => candidate.assetRef!),
        })
      const removed = produced.transparent ? { assetRef: produced.assetRef, frameWidth: deps.frameWidth, frameHeight: deps.frameHeight } : await deps.removeBackground(produced.assetRef, {
        action: task.action,
        frameIndex: task.frameIndex,
        perspective: next.perspective,
        facing: next.facing,
        appearanceHint: next.appearanceHint,
        frameWidth: deps.frameWidth,
        frameHeight: deps.frameHeight,
      })
      if (typeof removed === 'string') {
        task.assetRef = removed
        task.frameWidth = deps.frameWidth
        task.frameHeight = deps.frameHeight
      } else {
        task.assetRef = removed.assetRef
        task.frameWidth = removed.frameWidth ?? deps.frameWidth
        task.frameHeight = removed.frameHeight ?? deps.frameHeight
        task.pivot = removed.pivot
      }
      const validationErrors = deps.validateFrame?.({
        assetRef: task.assetRef!,
        frameWidth: task.frameWidth!,
        frameHeight: task.frameHeight!,
        pivot: task.pivot,
        action: task.action,
        frameIndex: task.frameIndex,
      }) ?? []
      if (validationErrors.length > 0) {
        task.validationErrors = validationErrors
        throw new Error(`Frame validation failed: ${validationErrors.join(', ')}`)
      }
      task.status = 'succeeded'
      deps.onProgress?.(structuredClone(next))
    } catch (error) {
      task.status = 'failed'
      task.error = error instanceof Error ? error.message : String(error)
      next.status = 'failed'
      next.revision += 1
      deps.onProgress?.(structuredClone(next))
    }
  }
    if (direction && next.directionStatuses) {
      const directionTasks = next.tasks.filter(task => (task.direction ?? next.direction ?? 'front') === direction)
      const failed = directionTasks.some(task => task.status === 'failed')
      const complete = directionTasks.length > 0 && directionTasks.every(task => task.status === 'succeeded')
      if (failed || complete) {
        next.directionStatuses[direction] = failed ? 'failed' : 'succeeded'
        deps.onProgress?.(structuredClone(next))
      }
    }
  }

  if (next.tasks.every(task => task.status === 'succeeded')) {
    const actions: SequenceFrameSpec['actions'] = {}
    const directions = next.directions ?? [next.direction ?? 'front']
    const directionActions = {} as SequenceDirectionActions
    for (const direction of directions) for (const action of ACTIONS[next.kind]) {
      const frames = next.tasks.filter(task => task.direction === direction && task.action === action)
      const entry = { frameIds: frames.map(frame => frame.assetRef!), frameCount: frames.length }
      actions[directions.length > 1 ? `${direction}:${action}` : action] = entry
      directionActions[direction] = directionActions[direction] ?? {}
      directionActions[direction][action] = entry
    }
    const firstPivot = next.tasks.find(t => t.pivot)?.pivot ?? {
      x: Math.round(deps.frameWidth / 2),
      y: deps.frameHeight - Math.max(2, Math.round(deps.frameHeight * 0.04)),
    }
    next.spec = {
      frameCount: next.tasks.length,
      frameWidth: deps.frameWidth,
      frameHeight: deps.frameHeight,
      actions,
      directionActions,
      transparent: true,
      anchorId: next.anchorId,
      version: (job.spec?.version ?? 0) + 1,
      ...(next.perspective ? { perspective: next.perspective } : {}),
      ...(next.facing ? { facing: next.facing } : {}),
      ...(next.mode ? { mode: next.mode } : {}),
      ...(next.direction ? { direction: next.direction } : {}),
      ...(directions.length > 1 ? { direction: directions[0] } : {}),
      ...(directions.length > 1 ? { directions } : {}),
      pivot: firstPivot,
    }
    next.status = 'succeeded'
  } else {
    next.status = next.tasks.some(task => task.status === 'failed') ? 'failed' : 'pending'
  }
  next.revision += 1
  return next
}

export function retrySequenceFrameJob(job: SequenceFrameJob, target: { direction?: SequenceDirection; action?: SequenceAction; frameIndex?: number }): SequenceFrameJob {
  return {
    ...structuredClone(job),
    tasks: job.tasks.map(task =>
      (target.action === undefined || task.action === target.action) &&
      (target.direction === undefined || (task.direction ?? job.direction ?? 'front') === target.direction) &&
      (target.frameIndex === undefined || task.frameIndex === target.frameIndex) &&
      task.status === 'failed'
        ? { ...task, status: 'pending', error: null }
        : task
    ),
  }
}

const TOPDOWN_REQUIRED: readonly SequenceDirection[] = SEQUENCE_DIRECTIONS

/**
 * Whether the frames cover every action. With `perspective`, they must also be drawn for it: side view accepts
 * its own direction list (single-direction art is flipped at play time), top-down needs all eight directions.
 */
export function isSequenceFramesComplete(spec: PersistedSequenceFrames | null | undefined, perspective?: SequencePerspective): boolean {
  if (!spec) return false
  if (perspective && spec.perspective !== perspective) return false
  const own = spec.directions?.length ? spec.directions : [spec.direction ?? 'front']
  const directions = perspective === 'topdown' ? TOPDOWN_REQUIRED : own
  return directions.every(direction => (['idle', 'move', 'action'] as const).every(action => {
    const entry = spec.directionActions?.[direction]?.[action] ?? spec.actions?.[`${direction}:${action}`] ?? (directions.length === 1 ? spec.actions?.[action] : undefined)
    return Boolean(entry && entry.frameIds.length > 0)
  }))
}

export type SpriteSheetLayout = {
  columns: number
  rows: number
  frameWidth: number
  frameHeight: number
  sheetWidth: number
  sheetHeight: number
  totalFrames: number
  entries: Array<{
    action: string
    row: number
    frameCount: number
    frames: Array<{ frameIndex: number; col: number; x: number; y: number; assetRef: string }>
  }>
}

export function computeSpriteSheetLayout(
  spec: Pick<PersistedSequenceFrames, 'actions' | 'frameWidth' | 'frameHeight'>,
  actionOrder: readonly string[] = ['idle', 'move', 'action']
): SpriteSheetLayout {
  const frameWidth = Math.max(1, spec.frameWidth || 128)
  const frameHeight = Math.max(1, spec.frameHeight || 128)
  const orderedKeys = [
    ...actionOrder.filter(key => (spec.actions?.[key]?.frameIds?.length ?? 0) > 0),
    ...Object.keys(spec.actions ?? {}).filter(
      key => !actionOrder.includes(key) && (spec.actions?.[key]?.frameIds?.length ?? 0) > 0
    ),
  ]

  const entries: SpriteSheetLayout['entries'] = orderedKeys.map((action, row) => {
    const frameIds = spec.actions[action]?.frameIds ?? []
    return {
      action,
      row,
      frameCount: frameIds.length,
      frames: frameIds.map((assetRef, col) => ({
        frameIndex: col,
        col,
        x: col * frameWidth,
        y: row * frameHeight,
        assetRef,
      })),
    }
  })

  const columns = Math.max(1, ...entries.map(entry => entry.frameCount))
  const rows = Math.max(1, entries.length)
  const totalFrames = entries.reduce((sum, entry) => sum + entry.frameCount, 0)
  // Full-resolution 2.5D sets (24 rows of 512px) would exceed what the export and browser canvases accept; shrink cells to fit.
  const fit = Math.min(1, SPRITE_SHEET_MAX_SIDE / (columns * frameWidth), SPRITE_SHEET_MAX_SIDE / (rows * frameHeight), Math.sqrt(SPRITE_SHEET_MAX_PIXELS / (columns * frameWidth * rows * frameHeight)))
  const cellWidth = Math.max(1, Math.floor(frameWidth * fit))
  const cellHeight = Math.max(1, Math.floor(frameHeight * fit))
  for (const entry of entries) for (const frame of entry.frames) { frame.x = frame.col * cellWidth; frame.y = entry.row * cellHeight }
  return {
    columns,
    rows,
    frameWidth: cellWidth,
    frameHeight: cellHeight,
    sheetWidth: columns * cellWidth,
    sheetHeight: rows * cellHeight,
    totalFrames,
    entries,
  }
}

/** Same limits the server applies when it composes the exported sprite sheet. */
export const SPRITE_SHEET_MAX_SIDE = 8192
export const SPRITE_SHEET_MAX_PIXELS = 16_777_216
