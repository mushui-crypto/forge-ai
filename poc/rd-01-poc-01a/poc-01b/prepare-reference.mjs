import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { parts } from '../src/parts.js'
import { hairSilhouette } from './head-reference.mjs'

const kinds = {weapon: ['staff',8], outfit: ['vest',12], hair: ['head',10]}
const kind = process.argv[2]
if (!Object.hasOwn(kinds, kind)) throw Error('Specify a supported reference kind')
const [partId, scale] = kinds[kind]
const {svg, width, height} = parts[partId]
const referenceSvg = kind === 'hair' ? hairSilhouette : svg
const size = 1024
const fittedWidth = width * scale
const fittedHeight = height * scale
const scaledSvg = referenceSvg.replace(`width="${width}" height="${height}"`, `width="${fittedWidth}" height="${fittedHeight}" viewBox="0 0 ${width} ${height}"`)
const file = new URL(`./reference/${kind}.png`, import.meta.url)
await sharp(Buffer.from(scaledSvg)).extend({
  left: (size - fittedWidth) / 2, right: (size - fittedWidth) / 2,
  top: (size - fittedHeight) / 2, bottom: (size - fittedHeight) / 2,
  background: {r: 0, g: 0, b: 0, alpha: 0},
}).png().toFile(fileURLToPath(file))
