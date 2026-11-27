import assert from 'node:assert/strict'
import test from 'node:test'
import {layerRows} from '../src/components/canvas/layer-hierarchy.ts'

test('layer rows follow parent IDs and retain sibling order and nested disclosures',()=>{
  const items=[
    {id:'image'}, {id:'background',parentId:'frame'}, {id:'frame',container:'frame'},
    {id:'caption',parentId:'hud'}, {id:'hud',parentId:'frame',container:'group'},
  ]
  const rows=(...closed)=>layerRows(items,new Set(closed)).map(({object,depth,hasChildren})=>[object.id,depth,hasChildren])
  const expanded=[['image',0,false],['frame',0,true],['background',1,false],['hud',1,true],['caption',2,false]]
  assert.deepEqual(rows(),expanded)
  assert.deepEqual(rows('hud'),expanded.slice(0,4))
  assert.deepEqual(rows('frame','hud'),expanded.slice(0,2))
})

test('deeply nested layers do not depend on the JavaScript call stack',()=>{
  const layers=Array.from({length:12000},(_,i)=>({id:String(i),parentId:i?String(i-1):null}))
  const rows=layerRows(layers)
  assert.equal(rows.length,layers.length)
  assert.equal(rows.at(-1).depth,layers.length-1)
  assert.equal(layerRows(layers,new Set(['0'])).length,1)
})
