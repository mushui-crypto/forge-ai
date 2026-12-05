import type { Pool } from 'pg'
import type { DbExecutor } from '../../persistence/postgres.ts'
import type { SequenceFacing, SequencePerspective } from '../../../../src/game/sequence-frame-pipeline.ts'
import { classifyCharacter, type SequenceVision } from './vision.ts'
import type { SequenceStorage } from './jobs.ts'

/**
 * Play perspective is decided once per project (by the vision model, or by the user at any entry point) and every
 * character in the project follows it. Facing and left-right symmetry belong to each character image.
 */
export type SequenceViewpoint = {
  perspective: SequencePerspective | null
  perspectiveSource: 'manual' | 'model' | null
  facing: SequenceFacing | null
  /** null when the character could not be looked at; callers then keep mirroring. */
  symmetric: boolean | null
  reason: string
}

type ProjectViewRow = { perspective: SequencePerspective; source: 'manual' | 'model'; reason: string }
type AssetProfileRow = { material_id: string; facing: SequenceFacing; symmetric: boolean; reason: string }

export async function readProjectViewpoint(db: DbExecutor, projectId: string) {
  return (await db.query<ProjectViewRow>('SELECT perspective,source,reason FROM sequence_project_viewpoints WHERE project_id=$1', [projectId])).rows[0] ?? null
}

/** Manual choices always win; a model answer is only stored while the project has none. */
export async function saveProjectViewpoint(db: DbExecutor, input: { projectId: string; perspective: SequencePerspective; source: 'manual' | 'model'; reason?: string; actorId: string }) {
  await db.query(`INSERT INTO sequence_project_viewpoints(project_id,perspective,source,reason,updated_by) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT (project_id) DO ${input.source === 'manual' ? `UPDATE SET perspective=EXCLUDED.perspective,source='manual',reason=EXCLUDED.reason,updated_by=EXCLUDED.updated_by,updated_at=now()` : 'NOTHING'}`,
  [input.projectId, input.perspective, input.source, (input.reason ?? '').slice(0, 300), input.actorId])
  return readProjectViewpoint(db, input.projectId)
}

export async function readAssetProfile(db: DbExecutor, projectId: string, assetId: string, materialId?: string) {
  const row = (await db.query<AssetProfileRow>('SELECT material_id,facing,is_symmetric AS symmetric,reason FROM sequence_asset_profiles WHERE project_id=$1 AND asset_id=$2', [projectId, assetId])).rows[0]
  return row && (!materialId || row.material_id === materialId) ? row : null
}

/** Project fields the vision model weighs against the image: name, genre, style, description and specs from onboarding. */
export async function projectContextText(db: DbExecutor, projectId: string) {
  const row = (await db.query<{ name: string; payload: Record<string, unknown> }>('SELECT name,payload FROM projects WHERE id=$1', [projectId])).rows[0]
  if (!row) return ''
  const payload = row.payload ?? {}
  const text = (value: unknown) => typeof value === 'string' ? value : ''
  const specs = payload.specs && typeof payload.specs === 'object' ? Object.entries(payload.specs as Record<string, unknown>).map(([key, value]) => `${key}: ${text(value)}`).join('; ') : ''
  return [row.name, text(payload.genre), text(payload.style), text(payload.description), specs].filter(Boolean).join(' | ').slice(0, 1500)
}

/**
 * Returns the project's perspective and this character's facing and symmetry, asking the vision model only for what is
 * not known yet. Model failures degrade to whatever is already stored (the caller falls back to local hints).
 */
export async function inferSequenceViewpoint(pool: Pool, input: {
  projectId: string; assetId: string; materialId?: string; context?: string; actorId: string
  vision?: SequenceVision; storage?: SequenceStorage; onError?: (error: unknown) => void
}): Promise<SequenceViewpoint> {
  const materialId = input.materialId?.replace(/^material:/, '')
  let project = await readProjectViewpoint(pool, input.projectId)
  let profile = await readAssetProfile(pool, input.projectId, input.assetId, materialId)
  let reason = profile?.reason ?? project?.reason ?? ''
  if ((!project || !profile) && materialId && input.vision && input.storage) {
    try {
      const client = await pool.connect()
      let image: { bytes: Uint8Array }
      try { image = await input.storage.readImage(client, input.projectId, materialId) } finally { client.release() }
      const context = [await projectContextText(pool, input.projectId), (input.context ?? '').slice(0, 1500)].filter(Boolean).join(' | ')
      const answer = await classifyCharacter({ vision: input.vision, projectId: input.projectId, taskId: `sequence-profile:${input.assetId}`, image: image.bytes, context, signal: AbortSignal.timeout(90_000) })
      await pool.query(`INSERT INTO sequence_asset_profiles(project_id,asset_id,material_id,facing,is_symmetric,reason) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT (project_id,asset_id) DO UPDATE SET material_id=EXCLUDED.material_id,facing=EXCLUDED.facing,is_symmetric=EXCLUDED.is_symmetric,reason=EXCLUDED.reason,updated_at=now()`,
      [input.projectId, input.assetId, materialId, answer.facing, answer.symmetric, answer.reason])
      profile = { material_id: materialId, facing: answer.facing, symmetric: answer.symmetric, reason: answer.reason }
      project = project ?? await saveProjectViewpoint(pool, { projectId: input.projectId, perspective: answer.perspective, source: 'model', reason: answer.reason, actorId: input.actorId })
      reason = answer.reason
    } catch (error) { input.onError?.(error) }
  }
  return { perspective: project?.perspective ?? null, perspectiveSource: project?.source ?? null, facing: profile?.facing ?? null, symmetric: profile?.symmetric ?? null, reason }
}
