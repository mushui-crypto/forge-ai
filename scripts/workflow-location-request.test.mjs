import assert from 'node:assert/strict'
import test from 'node:test'
import {deferWorkflowLocation} from '../src/server-mode/workflow-location-request.ts'
function frames(){let id=0;const queue=new Map();return {queue,request:callback=>{queue.set(++id,callback);return id},cancel:id=>queue.delete(id),tick(){const callbacks=[...queue.values()];queue.clear();for(const callback of callbacks)callback(0)}}}
test('user interaction cancels the measured-frame callback even between the two frames',()=>{
  const frame=frames(),controller=new AbortController();let calls=0
  deferWorkflowLocation(controller.signal,()=>calls++,frame)
  frame.tick();assert.equal(frame.queue.size,1)
  controller.abort();assert.equal(frame.queue.size,0);frame.tick();assert.equal(calls,0)
})
test('scope unmount cancels the first frame and an aborted request cannot schedule again',()=>{
  const frame=frames(),controller=new AbortController();let calls=0
  const dispose=deferWorkflowLocation(controller.signal,()=>calls++,frame)
  dispose();assert.equal(frame.queue.size,0);controller.abort()
  deferWorkflowLocation(controller.signal,()=>calls++,frame);frame.tick();frame.tick();assert.equal(calls,0)
})
test('a live explicit request frames once and releases its pending work',()=>{
  const frame=frames(),controller=new AbortController();let calls=0
  deferWorkflowLocation(controller.signal,()=>calls++,frame);frame.tick();assert.equal(calls,0)
  frame.tick();frame.tick();controller.abort();assert.equal(calls,1);assert.equal(frame.queue.size,0)
})
