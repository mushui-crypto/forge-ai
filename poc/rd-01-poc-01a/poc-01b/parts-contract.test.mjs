import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {defaults, assemble} from '../src/rig.js'
import {parts} from '../src/parts.js'
import {inspectPng} from './inspect-png.mjs'

test('the generated weapon maps to the existing grip and sits below the hand', async () => {
  const manifest = JSON.parse(await readFile(new URL('./normalized/weapon.json', import.meta.url)))
  const texture = await inspectPng(new URL('./normalized/weapon.png', import.meta.url))
  const source = await inspectPng(new URL('./raw/weapon-original.png', import.meta.url))
  assert.equal(texture.sha256,manifest.sha256)
  assert.equal(source.sha256,manifest.sourceSha256)
  assert.deepEqual([texture.width,texture.height],manifest.size)
  assert.deepEqual(manifest.anchor,parts.staff.anchor)
  assert.ok(texture.alpha.transparent > 0)
  const equipped = assemble({...defaults,weapon:manifest.partId})
  const weapon = equipped.find(slot => slot.id === 'weapon')
  const hand = equipped.find(slot => slot.id === 'hand')
  assert.equal(weapon.layer,manifest.layer)
  assert.equal(weapon.joint,hand.joint)
  assert.ok(weapon.layer < hand.layer)
  assert.throws(() => assemble({...defaults,outfit:manifest.partId}), /插槽不兼容/)
})

test('tunic uses the existing torso anchor and overlay order', async () => {
  const manifest = JSON.parse(await readFile(new URL('./normalized/outfit.json',import.meta.url)))
  const texture = await inspectPng(new URL('./normalized/outfit.png',import.meta.url))
  assert.equal(texture.sha256,manifest.sha256)
  assert.deepEqual([texture.width,texture.height],[parts.vest.width,parts.vest.height])
  assert.deepEqual(manifest.anchor,parts.vest.anchor)
  const equipped = assemble({...defaults,outfit:manifest.partId})
  const outfit = equipped.find(slot => slot.id === 'outfit')
  const body = equipped.find(slot => slot.id === 'body')
  const arm = equipped.find(slot => slot.id === 'nearArm')
  assert.equal(outfit.joint,body.joint)
  assert.equal(outfit.layer,manifest.layer)
  assert.ok(body.layer < outfit.layer && outfit.layer < arm.layer)
})

test('optional hair follows the head and keeps protected facial pixels transparent', async () => {
  const {facialDetails} = await import('./head-reference.mjs')
  const {default:sharp} = await import('sharp')
  const manifest = JSON.parse(await readFile(new URL('./normalized/hair.json',import.meta.url)))
  const file = new URL('./normalized/hair.png',import.meta.url)
  const texture = await inspectPng(file)
  assert.equal(texture.sha256,manifest.sha256)
  assert.deepEqual([texture.width,texture.height],[parts.head.width,parts.head.height])
  assert.deepEqual(manifest.anchor,parts.head.anchor)

  const pixels = await sharp(await readFile(file)).ensureAlpha().raw().toBuffer()
  const protectedPixels = await sharp(Buffer.from(facialDetails)).ensureAlpha().raw().toBuffer()
  for (let index = 3; index < protectedPixels.length; index += 4) {
    if (protectedPixels[index] >= 32) assert.equal(pixels[index],0)
  }
  const base = assemble(defaults)
  const wearingHair = assemble({...defaults,frontHair:manifest.partId})
  const overlay = wearingHair.find(slot => slot.id === 'frontHair')
  assert.equal(overlay.layer,manifest.layer)
  assert.equal(overlay.joint,base.find(slot => slot.id === 'head').joint)
  assert.deepEqual(wearingHair.filter(slot => slot.id !== 'frontHair'),base)
  assert.throws(() => assemble({...defaults,frontHair:'aiTunic'}), /插槽不兼容/)
})
