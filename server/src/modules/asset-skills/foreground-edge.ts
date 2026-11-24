import sharp from 'sharp'

/** Contract the exported alpha by one source pixel, then feather inward. */
export async function finishForegroundEdge(rgba: Buffer, width: number, height: number) {
  const inset = Buffer.alloc(width * height)
  let hasInterior = false
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      let alpha = 255
      for (let dy = -1; dy <= 1 && alpha; dy++) {
        for (let dx = -1; dx <= 1 && alpha; dx++) {
          alpha = Math.min(alpha, rgba[(i + dy * width + dx) * 4 + 3])
        }
      }
      inset[i] = alpha
      hasInterior ||= alpha > 0
    }
  }
  // Preserve parts with no interior, such as one-pixel linework.
  if (!hasInterior) return rgba

  const feather = await sharp(inset, {raw: {width, height, channels: 1}})
    .blur(0.65).greyscale().raw().toBuffer()
  const output = Buffer.from(rgba)
  for (let i = 0; i < inset.length; i++) {
    output[i * 4 + 3] = Math.min(inset[i], feather[i])
  }
  return output
}
