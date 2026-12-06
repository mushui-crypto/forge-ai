import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {playtestFixture} from './lib/canvas-playtest-fixture.mjs'
const vite=await createServer({server:{host:'127.0.0.1',port:0,watch:null,hmr:false},logLevel:'error'})
let browser
try{
 await vite.listen();browser=await openChrome()
 await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 await browser.call('Page.addScriptToEvaluateOnNewDocument',{source:playtestFixture})
 await browser.navigate(new URL('?view=canvas&project=project&canvas=canvas&scenario=no-frames',vite.resolvedUrls.local[0]).href)
 const hero='[data-canvas-object-id="hero"]',ground='[data-canvas-object-id="ground"]'
 await browser.wait(`document.querySelector('${hero} img')?.naturalWidth>0`,'production canvas loaded')
 const remove=async()=>{await browser.clickSelector(hero);await browser.clickSelector('.canvas-topbar button[aria-label="删除"]');await browser.wait(`!document.querySelector('${hero}') && !!document.querySelector('.undo-toast')`,'deleted hero notice')}
 const toolbarUndo=()=>browser.clickSelector('.canvas-topbar button[aria-label="撤销"]')
 await remove()
 await browser.clickSelector(ground)
 await browser.clickSelector('button[aria-label="创建副本"]')
 await browser.wait('!document.querySelector(".undo-toast")','later edit invalidates deletion notice')
 assert.equal(await browser.evaluate(`!!document.querySelector('${hero}')`),false,'deletion not silently reverted')
 assert.equal(await browser.evaluate(`document.querySelectorAll('[data-canvas-object-id]').length`),2,'later edit preserved')
 await toolbarUndo();await toolbarUndo()
 await browser.wait(`!!document.querySelector('${hero}')`,'hero restored through history')
 await remove();await toolbarUndo()
 await browser.wait(`!!document.querySelector('${hero}') && !document.querySelector('.undo-toast')`,'toolbar undo invalidates matching notice')
 assert.equal(await browser.evaluate(`!!document.querySelector('${ground}')`),true)
 console.log('PASS production CanvasWorkspace deletion notice expires after another edit or toolbar undo')
}finally{await browser?.close();await vite.close()}
