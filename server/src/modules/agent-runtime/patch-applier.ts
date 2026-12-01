import type { VerdictPatch } from './verdict-evaluator.ts'
export type PatchApplyInput = { reviewed_artifact: string; constraint_rule_id: string; entity_id: string; field: string; value: unknown; patch: VerdictPatch; allowed_fields: readonly string[] }
export type PatchApplyResult = { status: 'patched'; reviewed_artifact: string; entity_id: string; field: string; value: number } | { status: 'needs_human'; reason: 'non_patchable_structural_defect' }
export function applyServerDeterministicPatch(input: PatchApplyInput): PatchApplyResult {
  if (input.patch.type !== 'clamp_number_range' || input.patch.entity_id !== input.entity_id || input.patch.field !== input.field || input.patch.value !== input.value || !input.allowed_fields.includes(input.field) || !Number.isFinite(input.patch.replacement)) return { status: 'needs_human', reason: 'non_patchable_structural_defect' }
  return { status: 'patched', reviewed_artifact: input.reviewed_artifact, entity_id: input.entity_id, field: input.field, value: input.patch.replacement }
}
