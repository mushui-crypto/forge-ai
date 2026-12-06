import test from 'node:test'
import assert from 'node:assert/strict'
import {describeSequencePlan,countGeneratedSheets,SEQUENCE_ACTION_LABELS,shouldApplySequenceJob} from '../src/game/sequence-frame-plan.ts'

test('perspective confirmation describes actual generated sheets and timing for symmetry choices',()=>{
 for(const [perspective,mirrored,count,minutes] of [['side',true,3,2],['side',false,6,4],['topdown',true,15,10],['topdown',false,24,14]]){
  assert.equal(countGeneratedSheets(perspective,mirrored),count)
  assert.match(describeSequencePlan(perspective,mirrored),new RegExp(`将生成 ${count} 张图 · 约 ${minutes} 分钟`))
 }
 assert.deepEqual(Object.values(SEQUENCE_ACTION_LABELS),['待机','移动','动作'])
})
test('failed rerun preserves complete old frames while a stopped first run can keep partial frames',()=>{
 const entry={frameIds:['material:one'],frameCount:1}
 const complete={jobId:'old',perspective:'side',actions:{idle:entry,move:entry,action:entry}}
 const partial={jobId:'new',perspective:'side',actions:{idle:entry}}
 assert.equal(shouldApplySequenceJob(complete,{id:'new',state:'failed',result:partial}),false)
 assert.equal(shouldApplySequenceJob(undefined,{id:'new',state:'cancelled',result:partial}),true)
})
