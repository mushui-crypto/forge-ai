import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import type { PoolClient } from 'pg'
import { AuthorizationService } from '../authorization/service.ts'

// Snapshot structure version. Bump only when the shape of PromptSnapshot changes.
export const PROMPT_SNAPSHOT_SCHEMA_VERSION = 1 as const
// Version of the director system rules (directorPrompt). Bump when the template changes.
export const DIRECTOR_PROMPT_VERSION = '1' as const
// Version of the tokenbox system wrapper (directorSystemWrapper). Bump when the wrapper changes.
export const WRAPPER_PROMPT_VERSION = '1' as const

export type PromptTextSnapshot = { promptVersion: string; text: string; sha256: string }

export type PromptSnapshot = {
  schemaVersion: typeof PROMPT_SNAPSHOT_SCHEMA_VERSION
  sourceRevision: string
  systemRules?: PromptTextSnapshot
  wrapper: PromptTextSnapshot
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function snapshotText(text: string, promptVersion: string): PromptTextSnapshot {
  return { promptVersion, text, sha256: sha256Hex(text) }
}

/**
 * Resolves the code revision that generated a prompt.
 * Prefers the injected FORGE_SOURCE_REVISION (set at build/deploy time). Production never shells out to git.
 * Local development supplements with `git rev-parse HEAD`, marked `-dirty` when the working tree has changes.
 * Returns 'unknown' rather than fabricating a revision when nothing is available.
 */
export function resolveSourceRevision(env: Record<string, string | undefined>, git: (args: string) => string, isProduction = false): string {
  const injected = env.FORGE_SOURCE_REVISION?.trim()
  if (injected) return injected
  if (isProduction) return 'unknown'
  try {
    const sha = git('rev-parse HEAD').trim()
    if (!sha) return 'unknown'
    const dirty = git('status --porcelain').trim().length > 0
    return dirty ? `${sha}-dirty` : sha
  } catch {
    return 'unknown'
  }
}

let cachedSourceRevision: string | undefined
export function sourceRevision(): string {
  if (cachedSourceRevision !== undefined) return cachedSourceRevision
  const git = (args: string) => execFileSync('git', args.split(' '), { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  cachedSourceRevision = resolveSourceRevision(process.env, git, process.env.NODE_ENV === 'production')
  return cachedSourceRevision
}

export type RunPromptSnapshotRecord = {
  invocationId: string
  name: string
  model: string | null
  providerId: string | null
  startedAt: string
  promptSnapshot: PromptSnapshot
}

/**
 * Restores all PromptSnapshot records persisted for a specific project Run from `agent_invocations`.
 * Trace endpoints must never expose this payload; callers must authorize project access first.
 */
export async function readRunPromptSnapshots(
  db: Pick<PoolClient, 'query'>,
  projectId: string,
  runId: string,
): Promise<RunPromptSnapshotRecord[]> {
  const { rows } = await db.query<{
    id: string
    kind: string
    model: string | null
    provider_id: string | null
    started_at: Date | string
    payload: { name?: unknown; promptSnapshot?: PromptSnapshot } | null
  }>(
    `SELECT id, kind, model, provider_id, started_at, payload
     FROM agent_invocations
     WHERE project_id = $1 AND task_run_id = $2 AND payload ? 'promptSnapshot'
     ORDER BY started_at ASC, id ASC`,
    [projectId, runId],
  )
  return rows
    .filter(row => row.payload?.promptSnapshot && typeof row.payload.promptSnapshot === 'object')
    .map(row => ({
      invocationId: row.id,
      name: typeof row.payload?.name === 'string' ? row.payload.name : row.kind,
      model: row.model ?? null,
      providerId: row.provider_id ?? null,
      startedAt: new Date(row.started_at).toISOString(),
      promptSnapshot: row.payload!.promptSnapshot!,
    }))
}

/**
 * Project-authorized Run PromptSnapshot restore helper.
 * Rejects non-members and cross-project callers via AuthorizationService before reading snapshots.
 */
export async function readAuthorizedRunPromptSnapshots(
  client: PoolClient,
  actorId: string,
  projectId: string,
  runId: string,
): Promise<RunPromptSnapshotRecord[]> {
  await new AuthorizationService().authorizeProject(client, actorId, projectId, 'project.read', true)
  return readRunPromptSnapshots(client, projectId, runId)
}
