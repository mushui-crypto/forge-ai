/**
 * Existing repository value identity, also used by canvas history and API receipts.
 * Preserve its bytes: this is not JSON.stringify or a validating JSON encoder.
 * In particular, undefined and sparse arrays keep their historical behavior.
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function same(left: unknown, right: unknown): boolean {
  return stable(left) === stable(right)
}
