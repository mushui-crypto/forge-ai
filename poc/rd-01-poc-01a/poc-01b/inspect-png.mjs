import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'

export async function inspectPng(path) {
  const bytes = await readFile(path)
  const image = sharp(bytes, { limitInputPixels: 4096 * 4096 })
  const meta = await image.metadata()
  if (meta.format !== 'png' || (meta.pages ?? 1) !== 1) throw Error('Expected a single PNG image')
  const { data, info: { width, height } } = await image.toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject: true})

  const alpha = new Uint8Array(width * height)
  let transparent = 0
  let opaque = 0
  let partial = 0
  let left = width, top = height, right = -1, bottom = -1
  for (let index = 0; index < alpha.length; index++) {
    const value = data[index * 4 + 3]
    if (value === 0) transparent++
    else if (value === 255) opaque++
    else partial++
    // Threshold used for bounds and topology only. Original alpha is preserved.
    if (value < 32) continue
    alpha[index] = 1
    const x = index % width
    const y = Math.floor(index / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }

  const queue = new Int32Array(alpha.length)
  const componentSizes = []
  for (let initial = 0; initial < alpha.length; initial++) {
    if (!alpha[initial]) continue
    queue[0] = initial
    alpha[initial] = 0
    let end = 1
    for (let start = 0; start < end; start++) {
      const index = queue[start]
      const x = index % width
      for (const neighbor of [
        x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1,
        index >= width ? index - width : -1, index < alpha.length - width ? index + width : -1,
      ]) {
        if (neighbor < 0 || !alpha[neighbor]) continue
        alpha[neighbor] = 0
        queue[end++] = neighbor
      }
    }
    componentSizes.push(end)
  }
  componentSizes.sort((a, b) => b - a)
  const bounds = right < 0 ? null : {left, top, right, bottom, width: right - left + 1, height: bottom - top + 1}
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    format: meta.format, width, height, hasAlpha: meta.hasAlpha,
    alpha: {transparent, partial, opaque}, threshold: 32, bounds,
    components: {count: componentSizes.length, largest: componentSizes.slice(0, 10)},
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await inspectPng(process.argv[2]), null, 2))
}
