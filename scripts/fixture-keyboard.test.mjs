import test from 'node:test'
import assert from 'node:assert/strict'
import {fixtureKeyParams} from './lib/fixture-keyboard.mjs'

test('CDP separates Windows VK from macOS hardware codes for native activation',()=>{
 // Carbon HIToolbox Events.h: kVK_Return=0x24; kVK_Space=0x31.
 for(const [code,key,windows,mac] of [['Enter','Enter',13,0x24],['Space',' ',32,0x31]]){
  assert.deepEqual(fixtureKeyParams(code,'darwin'),{key,code,windowsVirtualKeyCode:windows,nativeVirtualKeyCode:mac})
  assert.notEqual(fixtureKeyParams(code,'darwin').nativeVirtualKeyCode,windows,'Windows VK must not masquerade as a macOS hardware code')
  assert.equal(fixtureKeyParams(code,'win32').nativeVirtualKeyCode,windows)
  assert.equal(Object.hasOwn(fixtureKeyParams(code,'linux'),'nativeVirtualKeyCode'),false,'do not invent a Linux native code from a Windows VK')
 }
 assert.throws(()=>fixtureKeyParams('Escape'),/Unsupported fixture key/)
})
