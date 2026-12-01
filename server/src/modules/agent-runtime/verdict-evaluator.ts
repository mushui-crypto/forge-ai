export type AcceptanceRule =
  | { kind: 'required'; entity_id: string; field: string }
  | { kind: 'number_range'; entity_id: string; field: string; min?: number; max?: number }
  | { kind: 'RULE_STATE_CANCEL_REF_VALID'; entity_id?: string; field?: string }
export type ReviewInput = { target_artifact: string; resolved_target_payload: Record<string, unknown>; acceptance_ruleset: readonly AcceptanceRule[] }
export type VerdictPatch = { type: 'clamp_number_range'; entity_id: string; field: string; value: number; replacement: number; min?: number; max?: number }
export type ReviewVerdict = { passed: boolean; patches: readonly VerdictPatch[]; missing: readonly string[]; unknown: readonly string[]; duplicate: readonly string[]; structural?: 'non_patchable_structural_defect' }
const own = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const entities = (payload: Record<string, unknown>) => own(payload.entities) ? payload.entities : payload
const valueAt = (payload: Record<string, unknown>, entity: string, field: string) => {
  const row = entities(payload)[entity]
  return own(row) ? row[field] : undefined
}
export function evaluateReviewVerdict(input: ReviewInput): ReviewVerdict {
  const seen = new Set<string>(), duplicate: string[] = [], unknown: string[] = [], missing: string[] = [], patches: VerdictPatch[] = []
  for (const raw of input.acceptance_ruleset) {
    const rule = raw as AcceptanceRule
    if (!rule || typeof rule !== 'object' || !['required','number_range','RULE_STATE_CANCEL_REF_VALID'].includes(rule.kind)) { unknown.push(String((rule as {kind?:unknown})?.kind ?? 'unknown')); continue }
    const key = `${rule.kind}:${rule.entity_id ?? ''}:${rule.field ?? ''}`
    if (seen.has(key)) { duplicate.push(key); continue }
    seen.add(key)
    if (rule.kind === 'RULE_STATE_CANCEL_REF_VALID') {
      const state = valueAt(input.resolved_target_payload, rule.entity_id ?? 'state', rule.field ?? 'value')
      if (state !== undefined && state !== 'cancelled' && state !== 'active' && state !== 'pending') unknown.push(key)
      continue
    }
    const value = valueAt(input.resolved_target_payload, rule.entity_id, rule.field)
    if (rule.kind === 'required') { if (value === undefined || value === null || value === '') missing.push(`${rule.entity_id}.${rule.field}`); continue }
    if (typeof value !== 'number' || !Number.isFinite(value)) { missing.push(`${rule.entity_id}.${rule.field}`); continue }
    if (rule.min !== undefined && value < rule.min) patches.push({type:'clamp_number_range',entity_id:rule.entity_id,field:rule.field,value,replacement:rule.min,min:rule.min,max:rule.max})
    else if (rule.max !== undefined && value > rule.max) patches.push({type:'clamp_number_range',entity_id:rule.entity_id,field:rule.field,value,replacement:rule.max,min:rule.min,max:rule.max})
  }
  return { passed: !missing.length && !unknown.length && !duplicate.length, patches, missing, unknown, duplicate }
}
