import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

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
