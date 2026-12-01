import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

test('canvas consumers traverse cursor pages and refresh the newest cached snapshot', {timeout:90000}, async t => {
  const cacheDir = await mkdtemp(join(tmpdir(),'forge-resource-pages-'))
  const fixture = 'scripts/fixtures/canvas-resource-pages.html'
  const vite = await createServer({cacheDir, server:{host:'127.0.0.1',port:0}, optimizeDeps:{entries:[fixture]}, logLevel:'error'})
  let browser
  t.after(async () => {
    try { await browser?.close() } finally {
      try { await vite.close() } finally { await rm(cacheDir,{recursive:true,force:true}) }
    }
  })
  await vite.listen()
  browser = await openChrome()
  await browser.navigate(vite.resolvedUrls.local[0]+fixture)
  const {evaluate,wait,click,clickSelector} = browser
  await wait('window.first?.items.length===50','first page')
  await evaluate('window.read("probe", true)')
  await wait('window.second?.nextCursor==="offset50"','second reader restored first page')
  assert.deepEqual(await evaluate('window.pageReads'),[['probe',null,'50']])
  await evaluate('window.advanceClock(19000); Promise.all([first.loadMore(),first.loadMore()])')
  await wait('first.items.length===51 && first.nextCursor===null','second page')
  await evaluate('window.advanceClock(1000)')
  await wait('second.items.length===51','earlier timers restored newer cached snapshot')
  assert.deepEqual(await evaluate('window.pageReads'),[['probe',null,'50'],['probe','offset50','50']])
  await evaluate('window.advanceClock(19000)')
  await wait('first.items.length===50 && second.items.length===50','normal refresh after newest snapshot expires')

  await evaluate('window.holdNextPage=true;window.oldRequest=first.loadMore();true')
  await wait('typeof window.releasePage==="function"','next page in flight')
  await evaluate('window.read("other");window.holdNextPage=false')
  await wait('first?.projectId==="other"','project changed')
  await evaluate('window.releasePage();window.oldRequest.then(()=>new Promise(requestAnimationFrame))')
  assert.equal(await evaluate('first.items.length'),50)

  await evaluate('window.showPicker()')
  await click('资产库','.canvas-workflow-input-card button')
  const picker = '.canvas-workflow-input-assets'
  await wait('document.querySelector(".canvas-workflow-input-assets")?.innerText.includes("加载更多资源")','picker cursor')
  assert.doesNotMatch(await evaluate('document.querySelector(".canvas-workflow-input-assets").innerText'),/暂无图片资产/)
  await evaluate('window.failNextPage=true')
  await click('加载更多资源',picker+' button')
  await wait('document.querySelector(".canvas-workflow-input-assets [role=alert]")!==null','retry available')
  await click('加载更多资源',picker+' button')
  await click('51st image',picker+' button')
  await wait('window.saved?.versionId==="fixed51"','fixed version selected')
  assert.equal(await evaluate('window.saved.assetId'),'image51')

  await evaluate('window.showWorkspace(true)')
  await clickSelector('button[aria-controls="canvas-resources"]')
  await wait('document.querySelectorAll(".canvas-resource-card").length===50','workspace first page')
  await click('加载更多资源','.canvas-resource-footer button')
  await wait('document.querySelectorAll(".canvas-resource-card").length===51','workspace next page')
  await evaluate('window.showWorkspace(false)')
  await wait('document.querySelector(".canvas-resource-footer") && document.querySelectorAll(".canvas-resource-card").length===0','local resources')
  assert.doesNotMatch(await evaluate('document.querySelector(".canvas-resource-footer").innerText'),/加载更多/)
  assert.deepEqual(await evaluate('window.pageReads.filter(([p])=>p==="workspace")'),[['workspace',null,'50'],['workspace','offset50','50']])

  await evaluate('window.showWorkspace(true,true)')
  await click('替换图片','.canvas-side-section button')
  await click('加载更多资源','[role=dialog] button')
  await wait(`!document.querySelector('[role=dialog]')?.innerText.includes('加载更多资源')`,'replacement cursor exhausted')
  assert.deepEqual(await evaluate('window.pageReads.filter(([p])=>p==="replacement")'),[['replacement',null,'50'],['replacement','offset50','50']])
})
