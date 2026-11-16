import assert from 'node:assert/strict'
import test from 'node:test'
import {
  imageCardPromotionStorageKey, readImageCardPromotionIntent, retainImageCardPromotionIntent,
} from '../src/server-mode/image-card-promotion-intent.ts'
import {imagePromotionFailure,imagePromotionRunning} from '../src/server-mode/image-promotion-feedback.ts'

test('same-session image card replay retains the original payload and key after a lost response',()=>{
  const saved=new Map()
  const store={getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value)}
  const scope=imageCardPromotionStorageKey('owner','/api/v1/projects/one/card/item')
  const original=retainImageCardPromotionIntent(store,scope,{assetId:'versioned',expectedRevision:7})
  assert.deepEqual(readImageCardPromotionIntent(store,scope),original)
  assert.deepEqual(retainImageCardPromotionIntent(store,scope,{name:'not the original'}),original)
  assert.equal(readImageCardPromotionIntent(store,imageCardPromotionStorageKey('another','/api/v1/projects/one/card/item')),null)
  saved.set(scope,'{}')
  assert.throws(()=>retainImageCardPromotionIntent(store,scope,{name:'must not replace ambiguous state'}))
})

test('image errors and running status omit internal isolation details',()=>{
  assert.equal(imagePromotionRunning,'任务正在处理中，暂不支持取消。')
  assert.match(imagePromotionFailure('MEDIA_WORKER_BUSY'),/稍后重试/)
  assert.match(imagePromotionFailure('MEDIA_WORKER_TIMEOUT'),/检查任务结果/)
  assert.equal(imagePromotionFailure('MEDIA_WORKER_QUARANTINED'),imagePromotionFailure('MEDIA_WORKER_UNAVAILABLE'))
  assert.doesNotMatch(imagePromotionFailure('MEDIA_WORKER_QUARANTINED'),/隔离|cgroup|latch|PID/i)
  assert.equal(imagePromotionFailure('GENERATION_FAILED'),undefined)
})
