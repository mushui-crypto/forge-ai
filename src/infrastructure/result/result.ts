export type ContractErrorCode =
  | 'NOT_FOUND' | 'PROJECT_MISMATCH' | 'VALIDATION_ERROR'
  | 'INVALID_TRANSITION' | 'VERSION_IMMUTABLE' | 'REVISION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT' | 'APPROVAL_REQUIRED' | 'DEPENDENCY_INVALID'
  | 'UNSUPPORTED_SCHEMA' | 'CORRUPT_DATA' | 'MIGRATION_CONFLICT'
  | 'STORAGE_UNAVAILABLE' | 'MATERIAL_MISSING' | 'MATERIAL_REFERENCED'
  | 'ID_ALLOCATION_FAILED' | 'ID_COLLISION' | 'LOCK_UNAVAILABLE' | 'LOCK_TIMEOUT' | 'LOCK_LOST'
  | 'READ_ONLY' | 'RECOVERY_REQUIRED' | 'AI_GENERATION_FAILED' | 'INVALID_MODEL_OUTPUT'

export type ContractError = { code: ContractErrorCode; message: string; retryable: boolean; entityId?: string; recoveryId?: string }
export type Result<T> = { ok: true; value: T } | { ok: false; error: ContractError }
export type AsyncResult<T> = Promise<Result<T>>
export type Commit<T> = { state: 'committed'; value: T } | { state: 'pending_recovery'; operationId: string }

export const ok = <T>(value: T): Result<T> => ({ ok: true, value })
export const fail = <T = never>(error: ContractError): Result<T> => ({ ok: false, error })

// Keep the raw cause private and out of JSON/UI. Diagnostics intentionally expose only a safe class label.
const causes = new WeakMap<ContractError, unknown>()
export function contractError(code: ContractErrorCode, message: string, retryable: boolean, options: { cause?: unknown; recoveryId?: string; entityId?: string } = {}): ContractError {
  const error: ContractError = { code, message, retryable }
  if (options.recoveryId) error.recoveryId = options.recoveryId
  if (options.entityId) error.entityId = options.entityId
  if ('cause' in options) causes.set(error, options.cause)
  return error
}
export function diagnosticCauseType(error: ContractError): string | null {
  const cause = causes.get(error)
  if (typeof DOMException !== 'undefined' && cause instanceof DOMException) return 'DOMException'
  if (cause instanceof Error) return 'Error'
  return cause === undefined ? null : typeof cause
}
export async function toAsyncResult<T>(work: () => T | Promise<T>): AsyncResult<T> {
  try { return ok(await work()) }
  catch (cause) { return fail(contractError('VALIDATION_ERROR', '操作无法完成。', false, { cause })) }
}
