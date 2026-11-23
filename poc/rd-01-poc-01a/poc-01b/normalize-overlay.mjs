import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import sharp from 'sharp'
import {parts} from '../src/parts.js'
import {inspectPng} from './inspect-png.mjs'
import {hairSilhouette, facialDetails} from './head-reference.mjs'

const overlays = {
  outfit: {templatePart:'vest', partId:'aiTunic', slotId:'outfit', layer:4, crop:{left:176, top:80, width:672, height:864}, occlusion:'over-torso-under-near-arm'},
  hair: {templatePart:'head', partId:'aiFringe', slotId:'frontHair', layer:5.5, crop:{left:72, top:92, width:880, height:840}, occlusion:'over-head-keep-face-clear'},
}
const kind = process.argv[2]
if (!Object.hasOwn(overlays,kind)) throw Error('Specify outfit or hair')
const {templatePart,partId,slotId,layer,crop,occlusion} = overlays[kind]
const path = name => new URL(name, import.meta.url)
const original = path(`./raw/${kind}-original.png`)
const destination = path(`./normalized/${kind}.png`)
const {width,height,anchor} = parts[templatePart]
const source = await inspectPng(original)
const bounds = source.bounds
if (!source.hasAlpha || !source.alpha.transparent || source.components.count !== 1 ||
    source.width !== 1024 || source.height !== 1024 || !bounds ||
    bounds.left < crop.left || bounds.top < crop.top ||
    bounds.right >= crop.left + crop.width || bounds.bottom >= crop.top + crop.height ||
    width / crop.width !== height / crop.height) throw Error('Candidate failed fixed overlay envelope')

const fitted = await sharp(fileURLToPath(original)).extract(crop).resize(width,height).png().toBuffer()
let texture = fitted
let mask = null
if (kind === 'hair') {
  const result = await clipHairToTemplate(fitted)
  texture = result.texture
  mask = result.mask
}
await writeFile(destination,texture)
const result = await inspectPng(destination)
if (!result.hasAlpha || !result.alpha.transparent || result.components.count !== 1) throw Error('Overlay alpha or topology failed')
await writeFile(path(`./normalized/${kind}.json`), JSON.stringify({
  schemaVersion:1, templateId:'soulpact-side-v1', partId, slotId, facing:'right', mime:'image/png',
  size:[width,height], anchor, layer, occlusion, sha256:result.sha256, sourceSha256:source.sha256,
  transform:{crop,uniformScale:width/crop.width,...(mask ? {mask} : {})}, result,
},null,2)+'\n')

async function clipHairToTemplate(fitted) {
  const [silhouette,faceAlpha] = await Promise.all([hairSilhouette,facialDetails].map(svg =>
    sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer()))
  for (let index = 3; index < silhouette.length; index += 4) {
    if (faceAlpha[index] >= 32) silhouette[index] = 0
  }
  const templateMask = await sharp(silhouette,{raw:{width,height,channels:4}}).png().toBuffer()
  const texture = await sharp(fitted).composite([{input:templateMask,blend:'dest-in'}]).png().toBuffer()
  const [before,after,face] = await Promise.all([fitted,texture,Buffer.from(facialDetails)].map(image =>
    sharp(image).ensureAlpha().raw().toBuffer()))
  let fittedVisible = 0, maskedVisible = 0, fittedFaceOverlap = 0, maskedFaceOverlap = 0
  for (let index = 3; index < before.length; index += 4) {
    const facialPixel = face[index] >= 32
    if (before[index] >= 32) {
      fittedVisible++
      if (facialPixel) fittedFaceOverlap++
    }
    if (after[index] >= 32) {
      maskedVisible++
      if (facialPixel) maskedFaceOverlap++
    }
  }
  const retained = maskedVisible / fittedVisible
  // Do not salvage a candidate whose silhouette materially differs from the template.
  if (retained < .75 || maskedFaceOverlap > 0) throw Error('Hair does not fit the template without substantive repair')
  return {texture,mask:{kind:'baseline-hair-silhouette-minus-eye-and-ear',
    fittedVisible,maskedVisible,fittedFaceOverlap,maskedFaceOverlap,retained}}
}
