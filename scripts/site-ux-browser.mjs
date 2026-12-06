import test from 'node:test'
import assert from 'node:assert/strict'
import {createMaterialFixture} from './lib/item35-browser-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

test('danger confirmation, undo, and background sequence controls work through browser input', {timeout:90000}, async()=>{
 const vite=await createMaterialFixture({server:{host:'127.0.0.1',port:0,hmr:false,watch:null}})
 let browser
 try{
  await vite.listen();browser=await openChrome();const {evaluate,wait,click,clickSelector,call}=browser
  await browser.navigate(new URL('/scripts/fixtures/site-ux.html',vite.resolvedUrls.local[0]).href)
  await wait('!!document.querySelector("button")','fixture ready')
  await click('删除项目');await wait('document.activeElement?.textContent==="取消"','safe default focus')
  await click('取消');assert.equal(await evaluate('document.querySelector("output").textContent'),'false')
  await click('删除项目');await click('永久删除');await wait('document.body.innerText.includes("网络中断")','retry in dialog')
  assert.equal(await evaluate('!!document.querySelector("[role=alertdialog]")'),true)
  await click('永久删除');await wait('!document.querySelector("[role=alertdialog]")','successful delete')
  assert.equal(await evaluate('document.querySelector("[aria-label=提交次数]").textContent'),'2')
  await click('移入垃圾箱');assert.equal(await evaluate('!!document.querySelector("[role=alertdialog]")'),false)
  await click('撤销');assert.equal(await evaluate('document.querySelector("output").textContent'),'false')
  await click('移入垃圾箱');await clickSelector('input');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'z',code:'KeyZ',modifiers:2,windowsVirtualKeyCode:90})
  assert.equal(await evaluate('document.querySelector("output").textContent'),'true','text editing must keep its own undo')
  await click('撤销')
  await click('生成中序列帧');await click('关闭','.forge-modal-footer button')
  await wait('!document.querySelector("[role=dialog]")','close while generating')
  assert.match(await evaluate('document.body.innerText'),/正在后台生成序列帧/)
  await click('生成中序列帧');await click('停止生成');await wait('!Array.from(document.querySelectorAll(".canvas-sequence-progress button")).some(button=>button.textContent==="停止生成")','stop acknowledged')
  await click('关闭','.forge-modal-footer button')
  await click('已有序列帧');await click('全量重跑');await wait('document.activeElement?.textContent==="取消"','rerun safe focus')
  assert.match(await evaluate('document.querySelector("[role=alertdialog]").textContent'),/被新结果覆盖/)
  await click('取消');assert.equal(await evaluate('document.querySelector("[aria-label=生成次数]").textContent'),'0')
  await click('全量重跑');await click('重新生成','[role=alertdialog] button');await wait('!document.querySelector("[role=alertdialog]")','rerun submitted')
  assert.equal(await evaluate('document.querySelector("[aria-label=生成次数]").textContent'),'1')
  await click('关闭','.canvas-sequence-modal .forge-modal-footer button')
  await click('打开成员页');await wait('document.body.innerText.includes("artist@example.test")','membership loaded')
  await click('撤销邀请');await wait('document.activeElement?.textContent==="取消"','invitation cancel focused')
  await click('取消','[role=alertdialog] button')
  assert.equal(await evaluate('document.documentElement.dataset.membershipDeletes??"0"'),'0')
  await click('撤销邀请');await click('撤销邀请','[role=alertdialog] button')
  await wait('document.documentElement.dataset.membershipDeletes==="1"','invitation revocation submitted once')
  await click('已有序列帧')
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  assert.ok(await evaluate('document.querySelector("[role=dialog]").getBoundingClientRect().right<=innerWidth'),'narrow modal fits')
 }finally{await browser?.close();await vite.close()}
})
