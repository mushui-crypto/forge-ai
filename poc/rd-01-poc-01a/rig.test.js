import test from 'node:test'
import assert from 'node:assert/strict'
import {assemble, defaults, clips, joints, pose} from './src/rig.js'
import {parts} from './src/parts.js'

test('all combinations preserve layers, joints and variant dimensions', () => {
  const base = assemble(defaults)
  for (const outfit of ['vest','armor']) for (const weapon of ['blade','staff']) {
    const actual = assemble({...defaults,outfit,weapon})
    assert.equal(actual.length, 12)
    actual.forEach(({id, part, joint, layer}, i) => {
      assert.equal(id, base[i].id)
      assert.equal(layer, i)
      assert.equal(joint, base[i].joint)
      assert.ok(joints[joint])
      const {width,height,anchor} = parts[part]
      assert.deepEqual([width,height,anchor], ['width','height','anchor'].map(key => parts[base[i].part][key]))
      assert.ok(anchor[0]>=0 && anchor[0]<width && anchor[1]>=0 && anchor[1]<height)
    })
  }
})
test('rejects bad template and wrong slot', () => {
  assert.throws(() => assemble({...defaults,schemaVersion:2}))
  assert.throws(() => assemble({...defaults,weapon:'vest'}))
})
test('loop endpoints match and every joint preserves its parent distance throughout', () => {
  for (const [clip,{duration}] of Object.entries(clips)) {
    const start = pose(clip,0)
    const end = pose(clip,duration)
    assert.notDeepEqual(start,pose(clip,duration/4))
    for (let step=0;step<=120;step++) {
      const frame = pose(clip,duration*step/120)
      for (const [id,[parent,x,y]] of Object.entries(joints)) {
        for (const key of ['x','y','angle']) assert.ok(Math.abs(start[id][key]-end[id][key])<1e-9)
        if (!parent) continue
        assert.ok(Math.abs(Math.hypot(frame[id].x-frame[parent].x,frame[id].y-frame[parent].y)-Math.hypot(x,y))<1e-9)
      }
    }
  }
})
