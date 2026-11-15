import assert from 'node:assert/strict'
import test from 'node:test'
import {snapSpacing} from '../src/components/canvas/selection-geometry.ts'

const box=(x,y,width=40,height=40)=>({x,y,width,height})

test('equal spacing centers a layer between neighbors, including fractional gaps',()=>{
 assert.deepEqual(snapSpacing(box(82,0,35),[box(0,0),box(160,0)],'x',5),{
  offset:.5,
  guide:{axis:'x',cross:20,gap:42.5,segments:[[40,82.5],[117.5,160]]},
 })
})

test('equal spacing repeats an adjacent gap above or below a column',()=>{
 const column=[box(0,100),box(0,170)]
 assert.deepEqual(snapSpacing(box(0,28),column,'y',5),{
  offset:2,
  guide:{axis:'y',cross:20,gap:30,segments:[[70,100],[140,170]]},
 })
 assert.deepEqual(snapSpacing(box(0,244),column,'y',5),{
  offset:-4,
  guide:{axis:'y',cross:20,gap:30,segments:[[140,170],[210,240]]},
 })
})

test('equal spacing skips other rows, blocked openings and distant candidates',()=>{
 const row=[box(0,0),box(80,0)]
 assert.equal(snapSpacing(box(160,50),row,'x',5),undefined)
 assert.equal(snapSpacing(box(170,0),row,'x',5),undefined)
 assert.equal(snapSpacing(box(160,0),[...row,box(140,0,10)],'x',5),undefined)
})
