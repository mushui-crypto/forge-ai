import assert from 'node:assert/strict'
import test from 'node:test'
import {budgetUpstream} from '../server/src/modules/production-plans/agent-task.ts'

function freeze(lengths) {
  const texts=new Map(lengths.map((n,i)=>['output-'+i,'BEGIN'.padEnd(n-3,'文')+'END']))
  const entries=[...texts.keys(),'image'].map(outputId=>({outputId}))
  return {result:budgetUpstream(entries,texts),texts}
}

test('T04 receives complete T01, T02 and T03 documents in dependency order',()=>{
  const {result,texts}=freeze([1200,12000,18000])
  assert.deepEqual(result,[...texts].map(([outputId,text])=>({outputId,text,truncated:false})).concat(
    {outputId:'image',text:undefined,truncated:false}))
})

test('24k cap preserves head and tail, including when other documents fit',()=>{
  const {result,texts}=freeze([24001,24000,8000])
  assert.equal(result[0].text.length,24000)
  assert.match(result[0].text,/^BEGIN.*中间部分因长度预算省略.*END$/s)
  assert.equal(result[0].truncated,true)
  for(const item of result.slice(1)){
    assert.equal(item.truncated,false)
    assert.equal(item.text,texts.get(item.outputId))
  }
})

test('64k budget redistributes short documents’ unused shares among long documents',()=>{
  const {result}=freeze([24000,999,23999,24001])
  assert.deepEqual(result.map(r=>r.text?.length),[21000,999,21000,21001,undefined])
  assert.equal(result.reduce((sum,r)=>sum+(r.text?.length??0),0),64000)
  for(const i of [0,2,3]){
    assert.equal(result[i].truncated,true)
    assert.match(result[i].text,/^BEGIN.*中间部分因长度预算省略.*END$/s)
  }
  assert.equal(result[1].truncated,false)
})
