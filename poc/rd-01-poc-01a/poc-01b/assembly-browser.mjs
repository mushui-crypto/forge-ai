import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {openChrome} from '../scripts/chrome.mjs'

const kind = process.argv[2]
const scenarios = {
  weapon: {select:'weapon', placeholder:'staff', candidate:'aiWand', layers:[
    [10,'grip','aiWand'], [11,'grip','hand'],
  ], ids:['weapon','hand'], debug:'grip'},
  outfit: {select:'outfit', placeholder:'vest', candidate:'aiTunic', layers:[
    [3,'torso','body'], [4,'torso','aiTunic'], [8,'nearArm','arm'],
  ], ids:['body','outfit','nearArm'], debug:'joints'},
  hair: {select:'frontHair', placeholder:'', candidate:'aiFringe', layers:[
    [5,'head','head'], [5.5,'head','aiFringe'],
  ], ids:['head','frontHair'], debug:'anchor'},
}
if (!Object.hasOwn(scenarios,kind)) throw Error('Specify weapon, outfit or hair')
const scenario = scenarios[kind]
const browser = await openChrome()
const url = 'http://127.0.0.1:4179/'
const evidence = fileURLToPath(new URL('./evidence/', import.meta.url))
const status = text => browser.wait('document.querySelector("#status").textContent.includes(' + JSON.stringify(text) + ')', text)
const current = () => browser.evaluate('JSON.parse(document.querySelector("#structure").textContent)')
const failedRequests = []
browser.onEvent('Network.loadingFailed', event => {
  if (!event.canceled) failedRequests.push(event.errorText)
})
async function equip(slot, part) {
  await browser.evaluate(`{
    const select = document.getElementById(${JSON.stringify(slot)})
    select.value = ${JSON.stringify(part)}
    select.dispatchEvent(new Event('change'))
  }`)
  const {config} = await current()
  assert.equal(config[slot] ?? '',part)
}
async function checkSlot() {
  const {slots} = await current()
  assert.equal(slots.length,kind === 'hair' ? 13 : 12)
  const occupied = slots.filter(x => scenario.ids.includes(x.id))
  assert.deepEqual(occupied.map(x => [x.layer,x.joint,x.part]),scenario.layers)
}
const pixels = async () => (await browser.call('Page.captureScreenshot',{
  format:'png',clip:{x:340,y:260,width:270,height:350,scale:1},
})).data
async function assertMoving() {
  const first = await pixels()
  await new Promise(resolve => setTimeout(resolve, 210))
  assert.notEqual(await pixels(),first)
}

try {
  await browser.call('Emulation.setDeviceMetricsOverride',{width:1240,height:820,deviceScaleFactor:1,mobile:false})
  await browser.navigate(url)
  await status('Idle · 循环播放')
  if (kind === 'hair') {
    await equip('weapon','aiWand')
    await equip('outfit','aiTunic')
  }
  await equip(scenario.select,scenario.candidate)
  await checkSlot()
  await assertMoving()
  await browser.capture(kind+'-idle',evidence)
  await browser.activate('Walk')
  await status('Walk · 循环播放')
  await browser.activate('暂停','#pause')
  await status('Walk · 已暂停')
  const candidatePixels = await pixels()
  await equip(scenario.select,scenario.placeholder)
  const placeholderPixels = await pixels()
  assert.notEqual(placeholderPixels,candidatePixels,'Equipping the placeholder changes the rendered pixels')
  await equip(scenario.select,scenario.candidate)
  assert.equal(await pixels(),candidatePixels,'Re-equipping recreates the same paused pose')
  await checkSlot()
  await browser.activate('播放','#pause')
  await status('Walk · 循环播放')
  await assertMoving()
  await browser.capture(kind+'-walk',evidence)
  await browser.clickSelector('#bones')
  await browser.clickSelector('#bounds')
  await browser.capture(kind+'-walk-'+scenario.debug,evidence)
  const saved = (await current()).config
  await browser.navigate(url)
  await status('Idle · 循环播放')
  assert.deepEqual((await current()).config,saved)
  await checkSlot()
  assert.equal(await browser.evaluate('document.querySelector("#error").hidden'),true)
  if (kind === 'hair') {
    await browser.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
    assert.equal(await browser.evaluate('document.documentElement.scrollWidth'),390)
    await browser.capture('combined-mobile',evidence)
    await browser.evaluate(`localStorage.setItem('forge-rd01-poc01a-assembly-v1',
      JSON.stringify({schemaVersion:1,templateId:'soulpact-side-v1',outfit:'armor',weapon:'staff'}))`)
    await browser.navigate(url)
    await status('Idle · 循环播放')
    const legacy = await current()
    assert.equal(legacy.config.outfit,'armor')
    assert.equal(legacy.config.weapon,'staff')
    assert.equal(legacy.slots.length,12)
  }
  assert.deepEqual(failedRequests,[])
  assert.deepEqual(browser.errors,[])
  console.log(kind+': Idle, Walk, layers, swap and refresh passed')
} finally {
  await browser.close()
}
