import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { DbExecutor } from '../../persistence/postgres.ts'
import { ModelProviderError } from '../agent-runtime/tokenbox-adapter.ts'
import type { SequenceDirection, SequencePerspective } from '../../../../src/game/sequence-frame-pipeline.ts'
import {
  buildSequenceJobResult,
  planSequenceSheets,
  sequenceDirectionsFor,
  sequenceMirrorSource,
  SEQUENCE_ACTION_LABELS,
  SEQUENCE_DIRECTION_LABELS,
  SEQUENCE_SHEET_ACTIONS,
  SEQUENCE_SHEET_MAX_ATTEMPTS,
  type SequenceJobState,
  type SequenceJobView,
  type SequenceSheetAction,
  type SequenceSheetState,
  type SequenceSheetView,
} from '../../../../src/game/sequence-frame-plan.ts'
import { promptForSequenceSheet } from './prompt.ts'
import { mirrorFrame, SheetSliceError, sliceSequenceSheet } from './slicer.ts'

export class SequenceJobError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'SequenceJobError'
    this.status = status
    this.code = code
  }
}

type JobRow = {
  id: string; project_id: string; asset_id: string; anchor_id: string; perspective: SequencePerspective; facing: 'left' | 'right'
  appearance_hint: string; reference_material_id: string | null; state: SequenceJobState; error: string | null
  created_at: Date; updated_at: Date; finished_at: Date | null
}
type SheetRow = {
  job_id: string; direction: SequenceDirection; action: SequenceSheetAction; position: number; frame_count: number
  grid_columns: number; grid_rows: number; image_size: string; mirror_of: SequenceDirection | null; state: SequenceSheetState
  attempts: number; frame_refs: string[]; error: string | null; fencing_token: string; started_at: Date | null; finished_at: Date | null
}
type ClaimedSheet = SheetRow & { project_id: string; asset_id: string; perspective: SequencePerspective; appearance_hint: string; reference_material_id: string | null; lease_owner: string }

const iso = (value: Date | null) => value ? value.toISOString() : null
const DIRECTIONS = new Set<string>(sequenceDirectionsFor('topdown'))
const ACTIONS = new Set<string>(SEQUENCE_SHEET_ACTIONS)
const FRAME_REF = /^material:[A-Za-z0-9_-]{1,128}$/

async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally { client.release() }
}

function sheetView(row: SheetRow): SequenceSheetView {
  return {
    direction: row.direction, action: row.action, frameCount: row.frame_count, state: row.state, attempts: row.attempts,
    mirrorOf: row.mirror_of, frameRefs: row.frame_refs, error: row.error, startedAt: iso(row.started_at), finishedAt: iso(row.finished_at),
  }
}

function jobView(job: JobRow, sheets: SheetRow[], now: Date): SequenceJobView {
  const view = {
    id: job.id, assetId: job.asset_id, state: job.state, perspective: job.perspective, facing: job.facing, anchorId: job.anchor_id,
    directions: [...sequenceDirectionsFor(job.perspective)], sheets: sheets.sort((a, b) => a.position - b.position).map(sheetView), error: job.error,
    createdAt: job.created_at.toISOString(), updatedAt: job.updated_at.toISOString(), finishedAt: iso(job.finished_at), now: now.toISOString(),
  }
  return { ...view, result: buildSequenceJobResult(view, view.updatedAt) }
}

async function loadViews(db: DbExecutor, jobs: JobRow[]): Promise<SequenceJobView[]> {
  if (!jobs.length) return []
  const [sheets, now] = await Promise.all([
    db.query<SheetRow>('SELECT * FROM sequence_frame_sheets WHERE job_id = ANY($1::text[])', [jobs.map(job => job.id)]),
    db.query<{ now: Date }>('SELECT now() AS now'),
  ])
  return jobs.map(job => jobView(job, sheets.rows.filter(sheet => sheet.job_id === job.id), now.rows[0]!.now))
}

export async function readSequenceJob(db: DbExecutor, projectId: string, jobId: string) {
  const job = await db.query<JobRow>('SELECT * FROM sequence_frame_jobs WHERE project_id=$1 AND id=$2', [projectId, jobId])
  if (!job.rowCount) throw new SequenceJobError(404, 'NOT_FOUND', '序列帧任务不存在。')
  return (await loadViews(db, job.rows))[0]!
}

/** Latest job per asset: every active job plus anything that changed in the last week, so a reopened canvas can pick up results. */
export async function listSequenceJobs(db: DbExecutor, projectId: string, assetId?: string) {
  const jobs = await db.query<JobRow>(`SELECT DISTINCT ON (asset_id) * FROM sequence_frame_jobs
    WHERE project_id=$1 AND ($2::text IS NULL OR asset_id=$2) AND ($2::text IS NOT NULL OR state IN ('queued','running') OR updated_at > now() - interval '7 days')
    ORDER BY asset_id, created_at DESC LIMIT 200`, [projectId, assetId ?? null])
  return loadViews(db, jobs.rows)
}

export type CreateSequenceJobInput = {
  projectId: string
  assetId: string
  anchorId: string
  perspective: SequencePerspective
  facing: 'left' | 'right'
  appearanceHint?: string
  referenceMaterialId?: string
  actorId: string
  idempotencyKey: string
  /** Redraw just one action in one direction; other sheets reuse `seed` frames from the canvas. */
  only?: { direction: SequenceDirection; action: SequenceSheetAction }
  seed?: Record<string, string[]>
}

export function validateCreateSequenceJob(body: Record<string, unknown>) {
  const text = (key: string, max: number, optional = false) => {
    const value = body[key]
    if (optional && (value === undefined || value === null || value === '')) return undefined
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new SequenceJobError(422, 'VALIDATION', `Invalid ${key}.`)
    return value
  }
  const perspective = body.perspective === 'topdown' ? 'topdown' : body.perspective === 'side' ? 'side' : undefined
  const facing = body.facing === 'left' ? 'left' : body.facing === 'right' ? 'right' : undefined
  if (!perspective || !facing) throw new SequenceJobError(422, 'VALIDATION', 'Invalid perspective or facing.')
  const only = body.only === undefined ? undefined : parseSequenceTarget(body.only, perspective)
  let seed: Record<string, string[]> | undefined
  if (body.seed !== undefined) {
    if (!body.seed || typeof body.seed !== 'object' || Array.isArray(body.seed)) throw new SequenceJobError(422, 'VALIDATION', 'Invalid seed.')
    seed = {}
    for (const [key, refs] of Object.entries(body.seed as Record<string, unknown>)) {
      const [direction, action] = key.split(':')
      if (!DIRECTIONS.has(String(direction)) || !ACTIONS.has(String(action)) || !Array.isArray(refs) || !refs.length || refs.length > 16 || !refs.every(ref => typeof ref === 'string' && FRAME_REF.test(ref)))
        throw new SequenceJobError(422, 'VALIDATION', 'Invalid seed.')
      seed[key] = refs as string[]
    }
  }
  return {
    assetId: text('assetId', 128)!, anchorId: text('anchorId', 128)!, perspective, facing,
    appearanceHint: text('appearanceHint', 200, true), referenceMaterialId: text('referenceMaterialId', 160, true), only, seed,
  } satisfies Partial<CreateSequenceJobInput>
}

export function parseSequenceTarget(value: unknown, perspective: SequencePerspective = 'topdown'): { direction: SequenceDirection; action: SequenceSheetAction } {
  const target = value as Record<string, unknown> | null
  if (!target || typeof target !== 'object' || !DIRECTIONS.has(String(target.direction)) || !ACTIONS.has(String(target.action)) || !sequenceDirectionsFor(perspective).includes(target.direction as SequenceDirection))
    throw new SequenceJobError(422, 'VALIDATION', 'Invalid direction or action.')
  return { direction: target.direction as SequenceDirection, action: target.action as SequenceSheetAction }
}

/** Creates the job and its sheets, or returns the job already running for this asset. */
export async function createSequenceJob(pool: Pool, input: CreateSequenceJobInput): Promise<{ job: SequenceJobView; created: boolean }> {
  const existing = async (db: DbExecutor) => {
    const found = await db.query<JobRow>(`SELECT * FROM sequence_frame_jobs WHERE project_id=$1 AND (idempotency_key=$2 OR (asset_id=$3 AND state IN ('queued','running')))
      ORDER BY (idempotency_key=$2) DESC LIMIT 1`, [input.projectId, input.idempotencyKey, input.assetId])
    return found.rows[0]
  }
  try {
    return await transaction(pool, async client => {
      const prior = await existing(client)
      if (prior) return { job: (await loadViews(client, [prior]))[0]!, created: false }
      const id = randomUUID()
      const job = await client.query<JobRow>(`INSERT INTO sequence_frame_jobs(id,project_id,asset_id,anchor_id,perspective,facing,appearance_hint,reference_material_id,state,created_by,idempotency_key)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued',$9,$10) RETURNING *`,
      [id, input.projectId, input.assetId, input.anchorId, input.perspective, input.facing, input.appearanceHint ?? '', input.referenceMaterialId ?? null, input.actorId, input.idempotencyKey])
      const target = input.only ? { direction: sequenceMirrorSource(input.only.direction) ?? input.only.direction, action: input.only.action } : undefined
      for (const sheet of planSequenceSheets(input.perspective)) {
        const source = sheet.mirrorOf ?? sheet.direction
        const seeded = input.seed?.[`${sheet.direction}:${sheet.action}`] ?? []
        const redraw = !target || (source === target.direction && sheet.action === target.action)
        const state: SequenceSheetState = redraw ? 'pending' : seeded.length ? 'succeeded' : 'skipped'
        await client.query(`INSERT INTO sequence_frame_sheets(job_id,direction,action,position,frame_count,grid_columns,grid_rows,image_size,mirror_of,state,frame_refs)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
        [id, sheet.direction, sheet.action, sheet.position, sheet.frameCount, sheet.columns, sheet.rows, sheet.size, sheet.mirrorOf, state, JSON.stringify(seeded)])
      }
      return { job: (await loadViews(client, job.rows))[0]!, created: true }
    })
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error
    const prior = await existing(pool)
    if (!prior) throw error
    return { job: (await loadViews(pool, [prior]))[0]!, created: false }
  }
}

/** Puts failed sheets (or one chosen action) back in the queue; finished frames stay visible until replaced. */
export async function resumeSequenceJob(pool: Pool, projectId: string, jobId: string, target?: { direction: SequenceDirection; action: SequenceSheetAction }) {
  try {
    return await transaction(pool, async client => {
      const job = await client.query<JobRow>('SELECT * FROM sequence_frame_jobs WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, jobId])
      if (!job.rowCount) throw new SequenceJobError(404, 'NOT_FOUND', '序列帧任务不存在。')
      const source = target ? { direction: sequenceMirrorSource(target.direction) ?? target.direction, action: target.action } : undefined
      if (source) {
        const running = await client.query(`SELECT 1 FROM sequence_frame_sheets WHERE job_id=$1 AND direction=$2 AND action=$3 AND state='running'`, [jobId, source.direction, source.action])
        if (running.rowCount) throw new SequenceJobError(409, 'SEQUENCE_SHEET_RUNNING', '该动作正在生成中。')
      }
      const reset = await client.query(`UPDATE sequence_frame_sheets SET state='pending',attempts=0,error=NULL,started_at=NULL,finished_at=NULL,lease_owner=NULL,lease_expires_at=NULL,updated_at=now()
        WHERE job_id=$1 AND ${source ? `action=$2 AND (direction=$3 OR mirror_of=$3)` : `state='failed'`}`, source ? [jobId, source.action, source.direction] : [jobId])
      if (reset.rowCount) await client.query(`UPDATE sequence_frame_jobs SET state='queued',error=NULL,finished_at=NULL,updated_at=now() WHERE id=$1 AND state NOT IN ('queued','running')`, [jobId])
      return readSequenceJob(client, projectId, jobId)
    })
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new SequenceJobError(409, 'SEQUENCE_JOB_ACTIVE', '该角色已有进行中的序列帧任务。')
    throw error
  }
}

function sheetLabel(sheet: Pick<SheetRow, 'direction' | 'action'>) {
  return `${SEQUENCE_ACTION_LABELS[sheet.action]} · ${SEQUENCE_DIRECTION_LABELS[sheet.direction]}`
}

/** Recomputes the job state from its sheets; called in the same transaction as every sheet change. */
async function settleJob(client: DbExecutor, jobId: string) {
  await client.query('SELECT 1 FROM sequence_frame_jobs WHERE id=$1 FOR UPDATE', [jobId])
  const sheets = (await client.query<SheetRow>('SELECT * FROM sequence_frame_sheets WHERE job_id=$1 ORDER BY position', [jobId])).rows
  const open = sheets.some(sheet => !sheet.mirror_of && (sheet.state === 'pending' || sheet.state === 'running'))
  const failed = sheets.filter(sheet => sheet.state === 'failed' && !sheet.mirror_of)
  if (open) {
    await client.query(`UPDATE sequence_frame_jobs SET updated_at=now(),state=CASE WHEN $2 THEN 'running' ELSE state END WHERE id=$1`, [jobId, sheets.some(sheet => sheet.state === 'running' || sheet.state === 'succeeded')])
    return
  }
  const error = failed.length ? `${failed.length} 组未完成。${sheetLabel(failed[0]!)}：${failed[0]!.error ?? '生成失败'}` : null
  await client.query(`UPDATE sequence_frame_jobs SET state=$2,error=$3,finished_at=now(),updated_at=now() WHERE id=$1`, [jobId, failed.length ? 'failed' : 'succeeded', error])
}

export type SequenceStorage = {
  readImage(client: PoolClient, projectId: string, materialId: string): Promise<{ bytes: Uint8Array; mediaType: string }>
  saveGenerated(client: PoolClient, input: { projectId: string; fileName: string; mediaType: string; bytes: Uint8Array; source: Record<string, unknown>; owner?: { type: 'canvas_object'; id: string } }): Promise<{ materialId: string }>
  markGeneratedCommitted(projectId: string, materialId: string): Promise<void>
}
export type SequenceImageGenerator = (input: { projectId: string; taskId: string; prompt: string; size: string; reference?: { bytes: Uint8Array; mediaType: string }; signal: AbortSignal }) => Promise<{ bytes: Uint8Array; requestId: string | null }>

class ReferenceUnavailableError extends Error {
  constructor() { super('Reference image unavailable.'); this.name = 'ReferenceUnavailableError' }
}

function finalMessage(error: unknown, attempts: number) {
  if (error instanceof ReferenceUnavailableError) return '角色原图无法读取，请确认原图仍在画布上后重试。'
  if (error instanceof SheetSliceError) return `${error.message}已重画 ${attempts} 次仍不符合，请重试或调整角色描述。`
  if (error instanceof ModelProviderError && error.kind === 'policy_rejected') return '图片服务因内容限制拒绝了请求，请使用原创角色并调整描述后再试。'
  if (error instanceof ModelProviderError) return `图像模型暂时不可用，已尝试 ${attempts} 次。`
  return `生成失败，已尝试 ${attempts} 次。`
}

/**
 * Claims sheets with a lease (multi-process safe), draws each sheet with one image call, slices and stores the
 * frames, writes the mirrored direction, and settles the job. Several sheets run at once; the TokenBox adapter
 * queue still caps total model concurrency.
 */
export class SequenceFrameJobRunner {
  private readonly running = new Map<string, { controller: AbortController; done: Promise<void> }>()
  private stopped = false
  private readonly workerId = `sequence-${randomUUID()}`
  private readonly pool: Pool
  private readonly generate: SequenceImageGenerator
  private readonly storage: SequenceStorage
  private readonly concurrency: number
  private readonly leaseSeconds: number
  private readonly onError: (error: unknown) => void

  constructor(pool: Pool, deps: { generate: SequenceImageGenerator; storage: SequenceStorage; concurrency?: number; leaseSeconds?: number; onError?: (error: unknown) => void }) {
    this.pool = pool
    this.generate = deps.generate
    this.storage = deps.storage
    this.concurrency = Math.max(1, deps.concurrency ?? 4)
    this.leaseSeconds = Math.max(5, deps.leaseSeconds ?? 180)
    this.onError = deps.onError ?? (() => {})
  }

  get isStopped() { return this.stopped }
  get activeCount() { return this.running.size }

  async runOnce(): Promise<boolean> {
    let claimed = false
    while (!this.stopped && this.running.size < this.concurrency) {
      const sheet = await this.claim()
      if (!sheet) break
      claimed = true
      const key = `${sheet.job_id}:${sheet.direction}:${sheet.action}`
      const controller = new AbortController()
      const done = this.process(sheet, controller.signal).catch(this.onError).finally(() => { this.running.delete(key) })
      this.running.set(key, { controller, done })
    }
    return claimed
  }

  stop() {
    this.stopped = true
    for (const { controller } of this.running.values()) controller.abort(new Error('Sequence runner stopped.'))
  }

  async waitForIdle() {
    await Promise.allSettled([...this.running.values()].map(item => item.done))
  }

  private async claim(): Promise<ClaimedSheet | null> {
    return transaction(this.pool, async client => {
      // A lease that ran out after the last allowed attempt means the process died mid-sheet too often.
      const expired = await client.query<{ job_id: string }>(`UPDATE sequence_frame_sheets SET state='failed',error=$2,lease_owner=NULL,lease_expires_at=NULL,finished_at=now(),updated_at=now()
        WHERE ctid IN (SELECT ctid FROM sequence_frame_sheets WHERE state='running' AND lease_expires_at<now() AND attempts>=$1 FOR UPDATE SKIP LOCKED) RETURNING job_id`,
      [SEQUENCE_SHEET_MAX_ATTEMPTS, `生成超时，已尝试 ${SEQUENCE_SHEET_MAX_ATTEMPTS} 次。`])
      for (const jobId of new Set(expired.rows.map(row => row.job_id))) {
        await client.query(`UPDATE sequence_frame_sheets SET state='failed',error='源方向生成失败。',updated_at=now() WHERE job_id=$1 AND mirror_of IS NOT NULL AND state='pending'
          AND EXISTS (SELECT 1 FROM sequence_frame_sheets src WHERE src.job_id=$1 AND src.direction=sequence_frame_sheets.mirror_of AND src.action=sequence_frame_sheets.action AND src.state='failed')`, [jobId])
        await settleJob(client, jobId)
      }
      const candidate = await client.query<{ job_id: string; direction: string; action: string }>(`SELECT s.job_id,s.direction,s.action FROM sequence_frame_sheets s
        JOIN sequence_frame_jobs j ON j.id=s.job_id JOIN projects p ON p.id=j.project_id
        WHERE s.mirror_of IS NULL AND j.state IN ('queued','running') AND NOT (p.payload ? 'deletion')
          AND (s.state='pending' OR (s.state='running' AND s.lease_expires_at<now()))
        ORDER BY j.created_at, s.position FOR UPDATE OF s, j SKIP LOCKED LIMIT 1`)
      const next = candidate.rows[0]
      if (!next) return null
      const claimed = await client.query<SheetRow & { lease_owner: string }>(`UPDATE sequence_frame_sheets SET state='running',attempts=attempts+1,lease_owner=$4,
        lease_expires_at=now()+($5::int*interval '1 second'),fencing_token=fencing_token+1,started_at=now(),finished_at=NULL,updated_at=now()
        WHERE job_id=$1 AND direction=$2 AND action=$3 RETURNING *`, [next.job_id, next.direction, next.action, this.workerId, this.leaseSeconds])
      await client.query(`UPDATE sequence_frame_jobs SET state='running',updated_at=now() WHERE id=$1`, [next.job_id])
      const job = (await client.query<JobRow>('SELECT * FROM sequence_frame_jobs WHERE id=$1', [next.job_id])).rows[0]!
      return { ...claimed.rows[0]!, project_id: job.project_id, asset_id: job.asset_id, perspective: job.perspective, appearance_hint: job.appearance_hint, reference_material_id: job.reference_material_id }
    })
  }

  /** Locks job then sheet (same order as resume) and runs `work` only if this worker still holds the lease. */
  private async withLease<T>(client: PoolClient, sheet: ClaimedSheet, work: () => Promise<T>): Promise<T | null> {
    await client.query('SELECT 1 FROM sequence_frame_jobs WHERE id=$1 FOR UPDATE', [sheet.job_id])
    const owned = await client.query(`SELECT 1 FROM sequence_frame_sheets WHERE job_id=$1 AND direction=$2 AND action=$3 AND state='running' AND lease_owner=$4 AND fencing_token=$5 FOR UPDATE`,
      [sheet.job_id, sheet.direction, sheet.action, this.workerId, sheet.fencing_token])
    return owned.rowCount ? work() : null
  }

  private async process(sheet: ClaimedSheet, signal: AbortSignal) {
    const renew = setInterval(() => {
      void this.pool.query(`UPDATE sequence_frame_sheets SET lease_expires_at=now()+($6::int*interval '1 second') WHERE job_id=$1 AND direction=$2 AND action=$3 AND lease_owner=$4 AND fencing_token=$5 AND state='running'`,
        [sheet.job_id, sheet.direction, sheet.action, this.workerId, sheet.fencing_token, this.leaseSeconds]).catch(this.onError)
    }, Math.max(1000, this.leaseSeconds * 1000 / 3))
    renew.unref()
    const saved: string[] = []
    try {
      let reference: { bytes: Uint8Array; mediaType: string } | undefined
      if (sheet.reference_material_id) {
        const client = await this.pool.connect()
        try { reference = await this.storage.readImage(client, sheet.project_id, sheet.reference_material_id.replace(/^material:/, '')) }
        catch { throw new ReferenceUnavailableError() }
        finally { client.release() }
      }
      const prompt = promptForSequenceSheet({ action: sheet.action, direction: sheet.direction, perspective: sheet.perspective, frameCount: sheet.frame_count, columns: sheet.grid_columns, rows: sheet.grid_rows, appearanceHint: sheet.appearance_hint, attempt: sheet.attempts })
      const image = await this.generate({ projectId: sheet.project_id, taskId: `${sheet.job_id}:${sheet.direction}:${sheet.action}:${sheet.attempts}`, prompt, size: sheet.image_size, reference, signal })
      signal.throwIfAborted()
      const { frames } = await sliceSequenceSheet(image.bytes, sheet.frame_count)
      const mirrors = (await this.pool.query<{ direction: SequenceDirection }>(`SELECT direction FROM sequence_frame_sheets WHERE job_id=$1 AND action=$2 AND mirror_of=$3`, [sheet.job_id, sheet.action, sheet.direction])).rows
      const outputs: Array<{ direction: SequenceDirection; frames: Uint8Array[] }> = [{ direction: sheet.direction, frames }]
      for (const mirror of mirrors) outputs.push({ direction: mirror.direction, frames: await Promise.all(frames.map(mirrorFrame)) })
      const refs = new Map<SequenceDirection, string[]>()
      const client = await this.pool.connect()
      try {
        for (const output of outputs) {
          const list: string[] = []
          for (const [index, bytes] of output.frames.entries()) {
            signal.throwIfAborted()
            const material = await this.storage.saveGenerated(client, { projectId: sheet.project_id, fileName: `sequence-${output.direction}-${sheet.action}-${index}.png`, mediaType: 'image/png', bytes,
              source: { operation: 'sequence-frame-sheet', jobId: sheet.job_id, requestId: image.requestId, mirroredFrom: output.direction === sheet.direction ? undefined : sheet.direction }, owner: { type: 'canvas_object', id: sheet.asset_id } })
            saved.push(material.materialId)
            list.push(`material:${material.materialId}`)
          }
          refs.set(output.direction, list)
        }
        await client.query('BEGIN')
        const committed = await this.withLease(client, sheet, async () => {
          for (const [direction, list] of refs) await client.query(`UPDATE sequence_frame_sheets SET state='succeeded',frame_refs=$4::jsonb,error=NULL,lease_owner=NULL,lease_expires_at=NULL,
            finished_at=now(),started_at=CASE WHEN mirror_of IS NULL THEN started_at ELSE now() END,updated_at=now() WHERE job_id=$1 AND direction=$2 AND action=$3`, [sheet.job_id, direction, sheet.action, JSON.stringify(list)])
          await settleJob(client, sheet.job_id)
          return true
        })
        await client.query(committed ? 'COMMIT' : 'ROLLBACK')
        if (committed) for (const materialId of saved) await this.storage.markGeneratedCommitted(sheet.project_id, materialId).catch(this.onError)
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally { client.release() }
    } catch (error) {
      await this.release(sheet, error, signal.aborted)
    } finally {
      clearInterval(renew)
    }
  }

  /** Records a failed attempt: back to the queue while attempts remain, otherwise failed with a readable reason. */
  private async release(sheet: ClaimedSheet, error: unknown, aborted: boolean) {
    // A busy model queue never reached the provider: wait in line again without using up an attempt.
    const requeue = aborted || (error instanceof ModelProviderError && (error.kind === 'overloaded' || error.kind === 'rate_limited'))
    const final = !requeue && (sheet.attempts >= SEQUENCE_SHEET_MAX_ATTEMPTS || error instanceof ReferenceUnavailableError || (error instanceof ModelProviderError && (error.kind === 'policy_rejected' || error.kind === 'not_configured' || error.kind === 'disabled')))
    const message = requeue ? null : final ? finalMessage(error, sheet.attempts) : error instanceof SheetSliceError ? `${error.message}正在重画。` : '正在重试。'
    if (!aborted) this.onError(error)
    await transaction(this.pool, async client => {
      await this.withLease(client, sheet, async () => {
        await client.query(`UPDATE sequence_frame_sheets SET state=$4,error=$5,attempts=attempts-$6::int,lease_owner=NULL,lease_expires_at=NULL,finished_at=CASE WHEN $4='failed' THEN now() ELSE NULL END,updated_at=now()
          WHERE job_id=$1 AND direction=$2 AND action=$3`, [sheet.job_id, sheet.direction, sheet.action, final ? 'failed' : 'pending', message, requeue ? 1 : 0])
        if (final) await client.query(`UPDATE sequence_frame_sheets SET state='failed',error='源方向生成失败。',updated_at=now() WHERE job_id=$1 AND action=$2 AND mirror_of=$3`, [sheet.job_id, sheet.action, sheet.direction])
        await settleJob(client, sheet.job_id)
      })
    }).catch(this.onError)
  }
}

