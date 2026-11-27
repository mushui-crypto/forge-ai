import assert from 'node:assert/strict'
import test from 'node:test'
import {frameImagePrompt} from '../server/src/modules/agent-runtime/runner.ts'

test('image prompts retain the safe area and reference directions at maximum input length',()=>{
  for(const [aspect,ratio,band] of [['3:4',.75,'75%'],['16:9',16/9,'56%'],['1:1',1,'full square']]){
    const prompt=frameImagePrompt('🦊'.repeat(6000),aspect,ratio,true)
    for(const fragment of [aspect,band,'18–22%','For standalone subjects','Preserve reference identity','outpainting'])assert.ok(prompt.includes(fragment))
    assert.ok(prompt.length<=6000&&prompt.isWellFormed())
  }
})

for(const brief of ['standalone character with wings','full-bleed environment','macro close-up']){
  test('crop guidance preserves the requested composition: '+brief,()=>{
    const prompt=frameImagePrompt(brief,'16:9',16/9,false)
    assert.ok(prompt.startsWith(brief))
    assert.match(prompt,/For standalone subjects[^.]+18–22% safe margins/)
    assert.match(prompt,/For a requested full-bleed environment[^.]+close-up, macro or seamless tile[^.]+without adding an empty border/)
  })
}
