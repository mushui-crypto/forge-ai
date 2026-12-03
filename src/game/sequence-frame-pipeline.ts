/** Phase 2: anchor-confirmed sequence frame production orchestration. */
export type SequenceAssetKind = 'character' | 'prop' | 'obstacle'
export type SequenceAction = 'idle' | 'move' | 'action' | 'default' | 'interact'
export type FrameStatus = 'pending' | 'running' | 'succeeded' | 'failed'
export type FrameTask = { id: string; action: SequenceAction; frameIndex: number; status: FrameStatus; error: string | null; assetRef: string | null }
export type SequenceFrameSpec = { frameCount: number; frameWidth: number; frameHeight: number; actions: Record<string, { frameIds: string[]; frameCount: number }>; transparent: true; anchorId: string; version: number }
export type SequenceFrameJob = { id: string; assetId: string; kind: SequenceAssetKind; anchorId: string; status: FrameStatus; tasks: FrameTask[]; spec: SequenceFrameSpec | null; revision: number }

const ACTIONS: Record<SequenceAssetKind, readonly SequenceAction[]> = { character: ['idle', 'move', 'action'], prop: ['default', 'interact'], obstacle: ['default', 'interact'] }
const DEFAULT_FRAMES: Record<SequenceAction, number> = { idle: 4, move: 6, action: 6, default: 4, interact: 6 }

export function sequenceActions(kind: SequenceAssetKind): readonly SequenceAction[] { return ACTIONS[kind] }
export function createSequenceFrameJob(input: { id: string; assetId: string; kind: SequenceAssetKind; anchorId: string; frameCounts?: Partial<Record<SequenceAction, number>> }): SequenceFrameJob {
  const tasks = ACTIONS[input.kind].flatMap(action => Array.from({ length: Math.max(1, input.frameCounts?.[action] ?? DEFAULT_FRAMES[action]) }, (_, frameIndex) => ({ id: `${input.id}:${action}:${frameIndex}`, action, frameIndex, status: 'pending' as const, error: null, assetRef: null })))
  return { id: input.id, assetId: input.assetId, kind: input.kind, anchorId: input.anchorId, status: 'pending', tasks, spec: null, revision: 1 }
}
export function confirmAnchorAndCreateJob(input: { anchorConfirmed: boolean; id: string; assetId: string; kind: SequenceAssetKind; anchorId: string; frameCounts?: Partial<Record<SequenceAction, number>> }): SequenceFrameJob | null { return input.anchorConfirmed ? createSequenceFrameJob(input) : null }

export type FrameProducer = (input: { anchorId: string; action: SequenceAction; frameIndex: number; retry: number }) => Promise<{ assetRef: string }>
export type BackgroundRemover = (assetRef: string) => Promise<string>
export async function runSequenceFrameJob(job: SequenceFrameJob, deps: { produce: FrameProducer; removeBackground: BackgroundRemover; frameWidth: number; frameHeight: number; only?: { action?: SequenceAction; frameIndex?: number } }): Promise<SequenceFrameJob> {
  const next: SequenceFrameJob = structuredClone(job); next.status = 'running'
  const selected = next.tasks.filter(task => (deps.only?.action === undefined || task.action === deps.only.action) && (deps.only?.frameIndex === undefined || task.frameIndex === deps.only.frameIndex) && task.status !== 'succeeded')
  for (const task of selected) { task.status = 'running'; task.error = null; try { const produced = await deps.produce({ anchorId: next.anchorId, action: task.action, frameIndex: task.frameIndex, retry: next.revision }); task.assetRef = await deps.removeBackground(produced.assetRef); task.status = 'succeeded' } catch (error) { task.status = 'failed'; task.error = error instanceof Error ? error.message : String(error); next.status = 'failed'; next.revision += 1; return next } }
  if (next.tasks.every(task => task.status === 'succeeded')) { const actions: SequenceFrameSpec['actions'] = {}; for (const action of ACTIONS[next.kind]) { const frames = next.tasks.filter(task => task.action === action); actions[action] = { frameIds: frames.map(frame => frame.assetRef!), frameCount: frames.length } } next.spec = { frameCount: next.tasks.length, frameWidth: deps.frameWidth, frameHeight: deps.frameHeight, actions, transparent: true, anchorId: next.anchorId, version: (job.spec?.version ?? 0) + 1 }; next.status = 'succeeded' } else next.status = 'pending'
  next.revision += 1; return next
}
export function retrySequenceFrameJob(job: SequenceFrameJob, target: { action?: SequenceAction; frameIndex?: number }): SequenceFrameJob { return { ...structuredClone(job), tasks: job.tasks.map(task => (target.action === undefined || task.action === target.action) && (target.frameIndex === undefined || task.frameIndex === target.frameIndex) && task.status === 'failed' ? { ...task, status: 'pending', error: null } : task) } }
