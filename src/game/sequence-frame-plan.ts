/** Shared by the server job runner and the canvas UI: which sheets to draw, which to mirror, and how far along a job is. */
import { isSequenceFramesComplete, type PersistedSequenceFrames, type SequenceDirection, type SequencePerspective } from './sequence-frame-pipeline.ts'

export type SequenceSheetAction = 'idle' | 'move' | 'action'
export type SequenceSheetState = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'
export type SequenceJobState = 'queued' | 'running' | 'succeeded' | 'failed'

export const SEQUENCE_SHEET_ACTIONS: readonly SequenceSheetAction[] = ['idle', 'move', 'action']
export const SEQUENCE_SHEET_FRAME_COUNTS: Record<SequenceSheetAction, number> = { idle: 4, move: 6, action: 6 }
export const SEQUENCE_SHEET_MAX_ATTEMPTS = 3
export const SEQUENCE_OUTPUT_FRAME_SIZE = 128
/** Left-facing directions are flipped copies of their right-facing counterpart. */
export const SEQUENCE_MIRROR_SOURCES: Partial<Record<SequenceDirection, SequenceDirection>> = {
  left: 'right',
  back_left: 'back_right',
  front_left: 'front_right',
}
const TOPDOWN_DIRECTIONS: readonly SequenceDirection[] = ['front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left']
const SIDE_DIRECTIONS: readonly SequenceDirection[] = ['right', 'left']

export const SEQUENCE_ACTION_LABELS: Record<SequenceSheetAction, string> = { idle: '待机', move: '行走', action: '动作' }
export const SEQUENCE_DIRECTION_LABELS: Record<SequenceDirection, string> = {
  front: '正面',
  front_right: '右下',
  right: '右',
  back_right: '右上',
  back: '背面',
  back_left: '左上',
  left: '左',
  front_left: '左下',
}

export function sequenceDirectionsFor(perspective: SequencePerspective): readonly SequenceDirection[] {
  return perspective === 'topdown' ? TOPDOWN_DIRECTIONS : SIDE_DIRECTIONS
}

export function sequenceMirrorSource(direction: SequenceDirection): SequenceDirection | undefined {
  return SEQUENCE_MIRROR_SOURCES[direction]
}

/** Grid used for one sheet: every cell is about 512px so the slicer has room around each character. */
export function sequenceSheetGrid(frameCount: number): { columns: number; rows: number; size: string } {
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > 8) throw new Error('Invalid sheet frame count.')
  const columns = frameCount <= 2 ? frameCount : frameCount === 4 ? 2 : Math.ceil(frameCount / 2)
  const rows = Math.ceil(frameCount / columns)
  return { columns, rows, size: columns > rows ? '1536x1024' : columns < rows ? '1024x1536' : '1024x1024' }
}

export type SequenceSheetPlan = {
  direction: SequenceDirection
  action: SequenceSheetAction
  frameCount: number
  columns: number
  rows: number
  size: string
  mirrorOf: SequenceDirection | null
  position: number
}

export function planSequenceSheets(perspective: SequencePerspective): SequenceSheetPlan[] {
  const plans: SequenceSheetPlan[] = []
  for (const direction of sequenceDirectionsFor(perspective)) for (const action of SEQUENCE_SHEET_ACTIONS) {
    const frameCount = SEQUENCE_SHEET_FRAME_COUNTS[action]
    plans.push({ direction, action, frameCount, ...sequenceSheetGrid(frameCount), mirrorOf: sequenceMirrorSource(direction) ?? null, position: plans.length })
  }
  return plans
}

/** Number of image-model calls a fresh job needs (mirrored sheets are free). */
export function countGeneratedSheets(perspective: SequencePerspective) {
  return planSequenceSheets(perspective).filter(sheet => !sheet.mirrorOf).length
}

export type SequenceSheetView = {
  direction: SequenceDirection
  action: SequenceSheetAction
  frameCount: number
  state: SequenceSheetState
  attempts: number
  mirrorOf: SequenceDirection | null
  frameRefs: string[]
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

export type SequenceJobView = {
  id: string
  assetId: string
  state: SequenceJobState
  perspective: SequencePerspective
  facing: 'left' | 'right'
  anchorId: string
  directions: SequenceDirection[]
  sheets: SequenceSheetView[]
  error: string | null
  createdAt: string
  updatedAt: string
  finishedAt: string | null
  /** Server clock, so elapsed-time estimates do not depend on the browser clock. */
  now: string
  result: PersistedSequenceFrames | null
}

export function isSequenceJobActive(job: Pick<SequenceJobView, 'state'> | null | undefined) {
  return job?.state === 'queued' || job?.state === 'running'
}

/** Builds the canvas payload from every sheet that currently has frames (completed or kept from before a rerun). */
export function buildSequenceJobResult(job: Pick<SequenceJobView, 'id' | 'anchorId' | 'perspective' | 'facing' | 'directions' | 'sheets'>, updatedAt: string): PersistedSequenceFrames | null {
  const size = SEQUENCE_OUTPUT_FRAME_SIZE
  const actions: PersistedSequenceFrames['actions'] = {}
  const directionActions = {} as NonNullable<PersistedSequenceFrames['directionActions']>
  const directions: SequenceDirection[] = []
  for (const direction of job.directions) {
    for (const action of SEQUENCE_SHEET_ACTIONS) {
      const sheet = job.sheets.find(item => item.direction === direction && item.action === action)
      if (!sheet?.frameRefs.length) continue
      const entry = { frameIds: [...sheet.frameRefs], frameCount: sheet.frameRefs.length }
      actions[`${direction}:${action}`] = entry
      directionActions[direction] = { ...directionActions[direction], [action]: entry }
    }
    if (directionActions[direction]) directions.push(direction)
  }
  if (!directions.length) return null
  return {
    anchorId: job.anchorId,
    perspective: job.perspective,
    facing: job.facing,
    frameWidth: size,
    frameHeight: size,
    pivot: sequenceFootPivot(size),
    actions,
    directionActions,
    directions,
    direction: directions[0],
    mode: job.perspective === 'topdown' ? '2.5d' : '2d',
    jobId: job.id,
    updatedAt,
  }
}

export function sequenceFootPivot(size = SEQUENCE_OUTPUT_FRAME_SIZE) {
  return { x: Math.round(size / 2), y: size - Math.max(2, Math.round(size * 0.04)) }
}

/** Typical wall time of one sheet on the image model; replaced by this job's own average once a sheet finishes. */
export const SEQUENCE_SHEET_EXPECTED_SECONDS = 120
export const SEQUENCE_SHEET_PARALLELISM = 4

export type SequenceJobProgress = {
  percent: number
  completed: number
  total: number
  current: { direction: SequenceDirection; action: SequenceSheetAction; frameCount: number } | null
  remainingSeconds: number | null
}

const seconds = (from: string | null, to: string | null) => {
  if (!from || !to) return null
  const value = (Date.parse(to) - Date.parse(from)) / 1000
  return Number.isFinite(value) && value >= 0 ? value : null
}

/** Progress counts only the sheets the model actually draws; mirrored sheets finish together with their source. */
export function computeSequenceJobProgress(job: Pick<SequenceJobView, 'state' | 'sheets' | 'now'>): SequenceJobProgress {
  const drawn = job.sheets.filter(sheet => !sheet.mirrorOf && sheet.state !== 'skipped')
  const total = drawn.length
  const completed = drawn.filter(sheet => sheet.state === 'succeeded').length
  const durations = drawn.filter(sheet => sheet.state === 'succeeded').map(sheet => seconds(sheet.startedAt, sheet.finishedAt)).filter((value): value is number => value !== null && value > 0)
  const expected = durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : SEQUENCE_SHEET_EXPECTED_SECONDS
  const running = drawn.filter(sheet => sheet.state === 'running')
  const pending = drawn.filter(sheet => sheet.state === 'pending')
  const runningShare = running.reduce((sum, sheet) => sum + Math.min(0.9, (seconds(sheet.startedAt, job.now) ?? 0) / expected), 0)
  const finished = job.state === 'succeeded' || job.state === 'failed'
  const percent = total === 0 ? (finished ? 100 : 0) : job.state === 'succeeded' ? 100 : Math.min(99, Math.floor(((completed + runningShare) / total) * 100))
  const runningLeft = running.map(sheet => Math.max(expected * 0.1, expected - (seconds(sheet.startedAt, job.now) ?? 0)))
  const work = runningLeft.reduce((sum, value) => sum + value, 0) + pending.length * expected
  const lanes = Math.max(1, Math.min(SEQUENCE_SHEET_PARALLELISM, running.length + pending.length))
  const remainingSeconds = finished || total === 0 ? null : Math.round(Math.max(work / lanes, ...runningLeft, pending.length ? expected : 0))
  const focus = running[0] ?? pending[0] ?? null
  return {
    percent,
    completed,
    total,
    current: focus ? { direction: focus.direction, action: focus.action, frameCount: focus.frameCount } : null,
    remainingSeconds,
  }
}

export function formatSequenceRemaining(secondsLeft: number | null) {
  if (secondsLeft === null) return ''
  if (secondsLeft < 60) return '不到 1 分钟'
  return `约 ${Math.ceil(secondsLeft / 60)} 分钟`
}

/** One status line, e.g. "待机 · 正面 · 已完成 2/15 · 40% · 约 3 分钟". */
export function describeSequenceJobProgress(job: Pick<SequenceJobView, 'state' | 'sheets' | 'now'>) {
  const progress = computeSequenceJobProgress(job)
  const parts: string[] = []
  if (progress.current && (job.state === 'queued' || job.state === 'running')) parts.push(`${SEQUENCE_ACTION_LABELS[progress.current.action]} · ${SEQUENCE_DIRECTION_LABELS[progress.current.direction]}`)
  parts.push(`已完成 ${progress.completed}/${progress.total}`, `${progress.percent}%`)
  const eta = formatSequenceRemaining(progress.remainingSeconds)
  if (eta) parts.push(eta)
  return { progress, text: parts.join(' · ') }
}

const sameFrames = (a: PersistedSequenceFrames['actions'] | undefined, b: PersistedSequenceFrames['actions']) => {
  const keys = Object.keys(b)
  return Boolean(a) && Object.keys(a!).length === keys.length && keys.every(key => a![key]?.frameIds.join('|') === b[key]!.frameIds.join('|'))
}

/**
 * Whether a server job's frames should replace what the canvas object holds. A newer job only replaces a
 * complete older set once it has finished, so a failed regenerate never leaves the character half-animated.
 */
export function shouldApplySequenceJob(current: PersistedSequenceFrames | undefined, job: Pick<SequenceJobView, 'id' | 'state' | 'result'>) {
  if (!job.result) return false
  if (current?.jobId === job.id) return !sameFrames(current.actions, job.result.actions)
  return job.state === 'succeeded' || !isSequenceFramesComplete(current)
}

/** Frames already on the canvas, keyed the way the server plans sheets, so a single-action redraw can reuse them. */
export function sequenceSeedFromFrames(frames: PersistedSequenceFrames | undefined): Record<string, string[]> | undefined {
  if (!frames) return undefined
  const seed: Record<string, string[]> = {}
  for (const [key, entry] of Object.entries(frames.actions)) {
    const refs = entry.frameIds.filter(ref => /^material:[A-Za-z0-9_-]{1,128}$/.test(ref))
    if (key.includes(':') && refs.length && refs.length <= 16) seed[key] = refs
  }
  return Object.keys(seed).length ? seed : undefined
}
