import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {openChrome} from './scripts/chrome.mjs'

const browser = await openChrome()
const url = 'http://127.0.0.1:4178/'
const evidence = fileURLToPath(new URL('./evidence/', import.meta.url))
const viewport = (width,height) => browser.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
const status = text => browser.wait('document.querySelector("#status").textContent.includes(' + JSON.stringify(text) + ')', text)
const setSelect = (id,value) => browser.evaluate(`{
  const select = document.getElementById('${id}')
  select.value = '${value}'
  select.dispatchEvent(new Event('change'))
}`)
try {
  await viewport(1240,820)
  await browser.navigate(url)
  await status('Idle · 循环播放')
  const frame = async () => (await browser.call('Page.captureScreenshot',{
    format:'png',clip:{x:330,y:260,width:250,height:350,scale:1},
  })).data
  const assertMoving = async () => {
    const first = await frame()
    await new Promise(resolve => setTimeout(resolve, 210))
    assert.notEqual(await frame(),first,'Rendered character pixels should move')
  }
  await assertMoving()
  await browser.capture('01-idle',evidence)
  await browser.activate('Walk')
  await status('Walk · 循环播放')
  await setSelect('outfit','armor')
  await setSelect('weapon','staff')
  await browser.clickSelector('#bones')
  await browser.clickSelector('#bounds')
  await browser.clickSelector('summary')
  const current = () => browser.evaluate('JSON.parse(document.querySelector("#structure").textContent)')
  const {config,slots} = await current()
  assert.equal(config.outfit,'armor')
  assert.equal(config.weapon,'staff')
  assert.equal(slots.length,12)
  await status('Walk · 循环播放')
  await assertMoving()
  await browser.capture('02-walk-debug',evidence)
  await browser.activate('暂停','#pause')
  await status('Walk · 已暂停')
  const paused = await frame()
  await new Promise(resolve => setTimeout(resolve, 210))
  assert.equal(await frame(),paused)
  await browser.navigate(url)
  await status('Idle · 循环播放')
  assert.deepEqual((await current()).config,config)
  await viewport(390,844)
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth'),390)
  await browser.capture('03-mobile',evidence)
  await browser.evaluate('localStorage.setItem("forge-rd01-poc01a-assembly-v1","bad json")')
  await browser.navigate(url)
  await status('Idle · 循环播放')
  assert.equal((await current()).config.outfit,'vest')
  assert.equal(await browser.evaluate('document.querySelector("#error").hidden'),false)
  assert.deepEqual(browser.errors,[])
  console.log('Chrome: Idle, keyboard Walk, swaps, overlays, pause, reload, 390px, corrupt config fallback passed')
} finally {
  await browser.close()
}
