import { contractError, fail, ok, type Result } from '../result/result.ts'
import type { IdScope } from '../identity/id-types.ts'

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const nonempty = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false
  try { encodeURIComponent(value); return true } catch { return false }
}
const invalid = () => fail(contractError('VALIDATION_ERROR', '作用域或项目标识无效。', false))
const mismatch = () => fail(contractError('PROJECT_MISMATCH', '项目作用域不匹配。', false))

export function validateScope(value: unknown): Result<IdScope> {
  if (!object(value)) return invalid()
  if (value.kind === 'global') return 'projectId' in value ? invalid() : ok({ kind: 'global' })
  if (value.kind === 'project' && nonempty(value.projectId)) return ok({kind:'project',projectId:value.projectId})
  return invalid()
}
export function validateScopedRecord(value: unknown): Result<IdScope> {
  if (!object(value)) return invalid()
  const scope = validateScope(value.commandScope)
  if (!scope.ok) return scope
  if (scope.value.kind === 'global') return value.projectId === null ? scope : invalid()
  if (!nonempty(value.projectId)) return invalid()
  return value.projectId === scope.value.projectId ? scope : mismatch()
}
export const validateCommandReceipt = validateScopedRecord
export function validateProjectCommandOperation(value: unknown): Result<IdScope> {
  const scope = validateScopedRecord(value)
  if (!scope.ok) return scope
  if (!object(value) || !nonempty(value.targetProjectId)) return invalid()
  if (scope.value.kind === 'project' && value.targetProjectId !== scope.value.projectId) return mismatch()
  return scope
}
function validateProjectReceipt(value: unknown, expectedProjectId: unknown): Result<string> {
  if (!object(value) || !nonempty(value.projectId) || !nonempty(expectedProjectId)) return invalid()
  return value.projectId === expectedProjectId ? ok(value.projectId) : mismatch()
}
export const validateAssetOperationReceipt = validateProjectReceipt
export const validateMaterialPinReceipt = validateProjectReceipt
