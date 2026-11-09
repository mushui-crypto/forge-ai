import type { ActualMetadata } from './material-storage.ts'

const empty = (sizeBytes: number): ActualMetadata => ({ width: null, height: null, format: null, sizeBytes })
const positive = (value: number) => Number.isSafeInteger(value) && value > 0
const u24le = (b: Uint8Array, i: number) => b[i] | b[i + 1] << 8 | b[i + 2] << 16
const u32be = (b: Uint8Array, i: number) => (b[i] * 0x1000000) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3])

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let i = 2
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue }
    while (bytes[i] === 0xff) i++
    const marker = bytes[i++]
    if (marker === 0xd8 || marker === 0xd9 || marker >= 0xd0 && marker <= 0xd7 || marker === 0x01) continue
    if (i + 2 > bytes.length) return null
    const length = bytes[i] << 8 | bytes[i + 1]
    if (length < 2 || i + length > bytes.length) return null
    if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
      if (length < 7) return null
      const height = bytes[i + 3] << 8 | bytes[i + 4]
      const width = bytes[i + 5] << 8 | bytes[i + 6]
      return positive(width) && positive(height) ? { width, height } : null
    }
    i += length
  }
  return null
}

function svgSize(bytes: Uint8Array): { width: number | null; height: number | null } | null {
  const source = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 256_000)))
  if (!/<svg(?:\s|>)/i.test(source)) return null
  const dimension = (name: string) => {
    const match = source.match(new RegExp(`\\b${name}\\s*=\\s*["']\\s*([0-9]+(?:\\.[0-9]+)?)(?:px)?\\s*["']`, 'i'))
    if (!match) return null
    const n = Number(match[1]); return Number.isFinite(n) && n > 0 ? Math.round(n) : null
  }
  let width = dimension('width'), height = dimension('height')
  if (width === null || height === null) {
    const viewBox = source.match(/\bviewBox\s*=\s*["']\s*[-+\d.eE]+[ ,]+[-+\d.eE]+[ ,]+([\d.eE+-]+)[ ,]+([\d.eE+-]+)\s*["']/i)
    if (viewBox) {
      const vw = Math.round(Number(viewBox[1])), vh = Math.round(Number(viewBox[2]))
      if (positive(vw) && positive(vh)) { width ??= vw; height ??= vh }
    }
  }
  return { width, height }
}

/** Derives only dimensions/format verified from the byte signature; unknown values stay null. */
export function inspectImageMetadata(bytes: Uint8Array, sizeBytes: number): ActualMetadata {
  const result = empty(sizeBytes)
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    const width = u32be(bytes, 16), height = u32be(bytes, 20)
    return { ...result, format: 'png', width: positive(width) ? width : null, height: positive(height) ? height : null }
  }
  if (bytes.length >= 10 && (String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF87a' || String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF89a')) {
    const width = bytes[6] | bytes[7] << 8, height = bytes[8] | bytes[9] << 8
    return { ...result, format: 'gif', width: positive(width) ? width : null, height: positive(height) ? height : null }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const size = jpegSize(bytes)
    return { ...result, format: 'jpeg', width: size?.width ?? null, height: size?.height ?? null }
  }
  if (bytes.length >= 30 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16))
    if (chunk === 'VP8X') return { ...result, format: 'webp', width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 }
    if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24]
      const width = 1 + (((b2 & 0x3f) << 8) | b1), height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))
      return { ...result, format: 'webp', width: positive(width) ? width : null, height: positive(height) ? height : null }
    }
    if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = (bytes[26] | bytes[27] << 8) & 0x3fff, height = (bytes[28] | bytes[29] << 8) & 0x3fff
      return { ...result, format: 'webp', width: positive(width) ? width : null, height: positive(height) ? height : null }
    }
    return { ...result, format: 'webp' }
  }
  const svg = svgSize(bytes)
  if (svg) return { ...result, format: 'svg', ...svg }
  return result
}
