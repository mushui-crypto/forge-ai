import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {inspectPng} from './inspect-png.mjs'

test('detects alpha, visible bounds and a single connected silhouette in the template reference', async () => {
  const result = await inspectPng(new URL('./reference/weapon.png', import.meta.url))
  assert.equal(result.width, 1024)
  assert.equal(result.height, 1024)
  assert.equal(result.hasAlpha, true)
  assert.ok(result.alpha.transparent > 0)
  assert.ok(result.alpha.opaque > 0)
  assert.equal(result.components.count, 1)
  assert.deepEqual(result.bounds, {left:144, top:424, right:879, bottom:599, width:736, height:176})
})

test('an RGBA file can be fully opaque', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'forge-rd01-alpha-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const file = join(dir, 'opaque.png')
  await sharp({create:{width:4,height:3,channels:4,background:'#c81484'}}).png().toFile(file)
  const result = await inspectPng(file)
  assert.equal(result.hasAlpha, true)
  assert.deepEqual(result.alpha, {transparent:0,partial:0,opaque:12})
})
