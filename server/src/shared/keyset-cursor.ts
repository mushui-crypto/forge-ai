export type KeysetCursor = { sortAt: string; id: string }

export function encodeKeysetCursor(value: KeysetCursor): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

export function decodeKeysetCursor(value: string | null): KeysetCursor | null {
  if (value === null) return null
  if (!value || value.length > 512) throw new Error('INVALID_CURSOR')
  try {
    const decoded = Buffer.from(value, 'base64url').toString('utf8')
    const parsed = JSON.parse(decoded) as Record<string, unknown>
    if (Buffer.from(decoded, 'utf8').toString('base64url') !== value ||
      typeof parsed.sortAt !== 'string' || !Number.isFinite(Date.parse(parsed.sortAt)) ||
      typeof parsed.id !== 'string' || !parsed.id || parsed.id.length > 160) {
      throw new Error('INVALID_CURSOR')
    }
    return { sortAt: new Date(parsed.sortAt).toISOString(), id: parsed.id }
  } catch {
    throw new Error('INVALID_CURSOR')
  }
}
