import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import sharp from 'sharp'
import {parts} from '../src/parts.js'
import {inspectPng} from './inspect-png.mjs'

const original = new URL('./raw/weapon-original.png', import.meta.url)
const destination = new URL('./normalized/weapon.png', import.meta.url)
const target = parts.staff
// Uniform scale maps the reference grip (256, 512) exactly to (16, 12).
const crop = {left:124, top:413, width:792, height:198}
const grip = {x:256, y:512}
const source = await inspectPng(original)
const before = sharp(fileURLToPath(original))
const gripPixel = await before.clone().extract({left:grip.x,top:grip.y,width:1,height:1}).ensureAlpha().raw().toBuffer()
const bounds = source.bounds
if (!source.hasAlpha || !source.alpha.transparent || source.components.count !== 1 ||
    source.width !== 1024 || source.height !== 1024 || !bounds ||
    bounds.left < crop.left || bounds.top < crop.top ||
    bounds.right >= crop.left + crop.width || bounds.bottom >= crop.top + crop.height ||
    gripPixel[3] < 224) throw Error('Weapon candidate failed alpha, geometry, or grip gate')

await before.extract(crop).resize(target.width, target.height).png().toFile(fileURLToPath(destination))
const result = await inspectPng(destination)
if (!result.hasAlpha || !result.alpha.transparent || result.components.count !== 1) throw Error('Normalized weapon has invalid alpha or topology')

// Check that the center of the designated texture pivot still lands on the shaft.
const atAnchor = await sharp(fileURLToPath(destination)).extract({
  left:target.anchor[0],top:target.anchor[1],width:1,height:1,
}).ensureAlpha().raw().toBuffer()
if (atAnchor[3] < 224) throw Error('Normalized anchor is not on the shaft')

await writeFile(new URL('./normalized/weapon.json', import.meta.url), JSON.stringify({
  schemaVersion: 1, templateId: 'soulpact-side-v1', partId: 'aiWand', slotId: 'weapon',
  facing: 'right', mime: 'image/png', size: [target.width,target.height], anchor: target.anchor,
  layer: 10, occlusion: 'under-gripping-hand', sha256: result.sha256,
  sourceSha256: source.sha256,
  transform: {crop, uniformScale: target.width / crop.width, referenceGrip:grip, gripAlpha:gripPixel[3],
    normalizedGripAlpha:atAnchor[3]}, result,
}, null, 2) + '\n')
