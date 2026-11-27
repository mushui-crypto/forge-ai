import test from 'node:test'
import assert from 'node:assert/strict'
import { replayDeliverySummary } from './ani01e-r1-replay.mjs'
import { renderDeliverySummary } from '../server/src/modules/agent-runtime/director-delivery-summary.ts'

test('replay preserves the production review and compare instructions',()=>{
  for(const [counts,next] of [[{image:1,text:0,candidates:0},'review'],[{image:0,text:0,candidates:4},'compare']]){
    const receipt=replayDeliverySummary({...counts,next},counts)
    assert.equal(receipt,renderDeliverySummary(counts,next))
    assert.match(receipt,next==='review'?/打开已保存的结果/:/先比较候选/)
  }
})
