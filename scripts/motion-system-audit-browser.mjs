import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, preview } from 'vite'
import { installDirectorFixture } from './lib/director-browser-fixture.mjs'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

const evidence = process.env.FORGE_MOTION_EVIDENCE_DIR || await mkdtemp(join(tmpdir(), 'forge-motion-'))
const vite = await createServer({ plugins: [{
  name: 'motion-disclosure-fixture',
  resolveId(id) { if (id === 'virtual:motion-disclosure') return '\0' + id },
  load(id) {
    if (id === '\0virtual:motion-disclosure') return `
      import {createElement} from 'react'
      import {createRoot} from 'react-dom/client'
      import {Disclosure} from '/src/components/ui/disclosure.tsx'
      export function mount(host) {
        createRoot(host).render(createElement(Disclosure, {title:'Details'}, 'Content'))
      }`
  }
}], server: { port: 0, host: '127.0.0.1', watch: null, hmr: false } })
// Measure the shipped React renderer. The dev server also serves TSX-only component fixtures.
const built = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await vite.listen()
  browser = await openChrome()
  const { call, evaluate, wait, click, clickSelector, capture } = browser
  const size = (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, mobile: false, deviceScaleFactor: 1 })
  const q = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const style = (selector, prop) => evaluate(`getComputedStyle(${q(selector)})[${JSON.stringify(prop)}]`)
  const escape = async () => {
    for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  }
  const frame = () => evaluate('new Promise(resolve => requestAnimationFrame(resolve))')
  await installDirectorFixture(browser, null, 'done')
  await size(1440, 900)
  const origin = vite.resolvedUrls.local[0]
  await browser.navigate(new URL('?view=canvas&project=project&canvas=canvas', built.resolvedUrls.local[0]))
  const object = '[data-canvas-object-id="design-note"]'
  await wait('!!' + q(object), 'saved canvas object')
  for (const token of ['--ease-apple-enter', '--ease-apple-spring', '--duration-instant']) {
    assert.ok(await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('${token}').trim()`), token)
  }
  for (const selector of ['.canvas-world', object]) assert.equal(await style(selector, 'transitionProperty'), 'none')
  assert.equal(await style('.canvas-zoom-value', 'fontVariantNumeric'), 'tabular-nums')
  await click('文件', '.canvas-topbar button')
  const menu = '.canvas-file-menu[data-side]'
  await wait('!!' + q(menu), 'file menu')
  assert.equal(await style(menu, 'animationName'), 'forge-popover-in-' + await evaluate(q(menu) + '.dataset.side'))
  await escape()
  await wait('!' + q(menu), 'menu closed')

  // Locate a hittable part of the real layer, including when floating panels overlap it.
  await evaluate('document.fonts.ready.then(() => true)')
  const start = await evaluate(`(() => {
    const el=${q(object)}, r=el.getBoundingClientRect()
    for(let y=r.top+8;y<r.bottom;y+=12) for(let x=r.left+8;x<r.right;x+=12) {
      if(el.contains(document.elementFromPoint(x,y))) return {x,y}
    }
  })()`)
  assert.ok(start, 'layer has a pointer target')
  const before = await evaluate(q(object) + '.style.left')
  const mouse = (type, x, y) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  async function measureDrag(label, x, delta) {
    await evaluate(`new Promise(resolve => {
      window.dragFrames = []

      requestAnimationFrame(function sample(t) {
        window.dragFrames.push(t)
        window.dragSample = requestAnimationFrame(sample)
        resolve(true)
      })
    })`)
    await mouse('mousePressed', x, start.y)
    for (let step = 1; step <= 20; step++) {
      await mouse('mouseMoved', x + delta * step / 20, start.y)
      await frame()
    }
    const frames = await evaluate('cancelAnimationFrame(window.dragSample); window.dragFrames.slice(1).map((t,i)=>t-window.dragFrames[i])')
    await mouse('mouseReleased', x + delta, start.y)
    assert.ok(frames.length >= 20)
    console.log(label, JSON.stringify(frames.map(ms => +ms.toFixed(1))))
    return frames
  }
  await measureDrag('Cold drag (ms)', start.x, 60)
  await wait(q(object) + '.style.left !== ' + JSON.stringify(before), 'drag moved layer')
  const warmPosition = await evaluate(q(object) + '.style.left')
  const frames = await measureDrag('Steady drag (ms)', start.x + 60, -60)
  await wait(q(object) + '.style.left !== ' + JSON.stringify(warmPosition), 'second drag moved layer')
  assert.equal(await style('.canvas-selection-toolbar', 'transitionProperty'), 'none')
  await capture('canvas', evidence, '.canvas-topbar')

  await evaluate(`(() => {
    const layers = JSON.parse(sessionStorage.getItem('fixture-canvas-objects'))
    const parent = layers.find(layer => layer.id === 'design-note')
    parent.content.container = 'group'
    layers.push({...parent, id: 'child', content: {name: 'Child', parentId: parent.id}})
    sessionStorage.setItem('fixture-canvas-objects', JSON.stringify(layers))
  })()`)
  await browser.reload()
  const panelToggle = 'button[aria-controls="canvas-layers"]'
  await wait('!!' + q(panelToggle), 'layer panel toggle')
  if (!await evaluate('!!' + q('#canvas-layers'))) await clickSelector(panelToggle)
  const layerToggle = '[data-layer-id="design-note"] .canvas-layer-disclosure'
  for (const expanded of [true, false]) {
    if (!expanded) await clickSelector(layerToggle)
    const transform = expanded ? 'matrix(0, 1, -1, 0, 0, 0)' : 'none'
    await wait(`${q(layerToggle)}?.ariaExpanded === '${expanded}' &&
      getComputedStyle(${q(layerToggle + ' svg')}).transform === '${transform}'`, 'layer chevron rotation')
    assert.ok(await evaluate(`(() => {
      const button = ${q(layerToggle)}, rect = button.getBoundingClientRect()
      return rect.width === 20 && rect.height === 24 &&
        [[1, 12], [19, 12], [10, 1], [10, 23]].every(([x, y]) =>
          button.contains(document.elementFromPoint(rect.left + x, rect.top + y)))
    })()`), 'layer disclosure bounds and hit area')
  }

  const toastPositions = await evaluate(`(async () => {
    const stack = document.body.appendChild(document.createElement('div'))
    stack.className = 'canvas-toast-stack'
    const samples = []
    for (const parent of [document.body, stack]) {
      for (const className of ['toast', 'canvas-toast']) {
        const el = parent.appendChild(document.createElement('div'))
        el.className = className
        el.style.width = '200px'
        const animation = el.getAnimations().find(a => a.animationName === 'forge-toast-enter')
        animation.pause()
        animation.currentTime = 75
        const during = el.getBoundingClientRect().left
        animation.finish()
        samples.push([className, during, el.getBoundingClientRect().left, (innerWidth - 200) / 2])
        el.remove()
      }
    }
    stack.remove()
    return samples
  })()`)
  for (const [name, during, after, centered] of toastPositions) {
    assert.equal(during, centered, name + ' centered at 75ms')
    assert.equal(after, during, name + ' stable after entry')
  }

  await browser.navigate(new URL('?view=projects', origin))
  await wait('!!' + q('.app-shell > .sidebar'), 'workspace sidebar')
  for (const [width, height] of [[1440,900], [1024,768], [390,844]]) {
    await size(width, height)
    if (width === 390) await wait(q('.sidebar') + '.getBoundingClientRect().right <= 0.5', 'drawer offscreen')
    for (const theme of ['dark','light']) {
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
      await evaluate(`document.documentElement.dataset.theme='${theme}'`)
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `${width} ${theme} overflow`)
      await capture('projects-' + width + '-' + theme, evidence, '.app-shell')
      if (width === 390) {
        await clickSelector('[aria-label="打开导航"]')
        await wait(q('.sidebar.open') + '?.getBoundingClientRect().left >= -0.5', 'drawer opened')
        assert.match(await style('.sidebar', 'transitionProperty'), /transform/)
        await capture('drawer-' + theme, evidence, '.sidebar')
        await clickSelector('[aria-label="关闭导航"]')
        await wait(`getComputedStyle(${q('.sidebar')}).visibility === 'hidden'`, 'drawer closed')
      }
    }
  }
  await size(1024, 768)
  await evaluate(`(async () => {
    document.getElementById('root').hidden=true
    const host=document.body.appendChild(document.createElement('div'))
    const fixture=await import('/scripts/lib/modal-depth-fixture.tsx')
    fixture.mount(host)
    const disclosure=await import('/@id/virtual:motion-disclosure')
    disclosure.mount(document.body.appendChild(document.createElement('div')))
    const primary=document.body.appendChild(document.createElement('button'))
    primary.className='ui-button primary'; primary.textContent='Primary'
  })()`)
  const primary = await evaluate(`(() => {const r=${q('body > .ui-button.primary')}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...primary })
  assert.equal(await style('body > .ui-button.primary', 'translate'), 'none')
  assert.doesNotMatch(await style('body > .ui-button.primary', 'transitionTimingFunction'), /linear\(/)
  await click('Details')
  await wait(`getComputedStyle(${q('.workspace-disclosure svg')}).transform === 'matrix(0, 1, -1, 0, 0, 0)'`, 'disclosure rotated')
  await click('Open level 1')
  assert.equal(await style('.forge-modal', 'animationName'), 'forge-modal-enter')
  assert.ok(await evaluate(`(() => { const r=${q('.forge-modal')}.getBoundingClientRect(); return Math.abs(r.x+r.width/2-innerWidth/2)<1 && Math.abs(r.y+r.height/2-innerHeight/2)<1 })()`))
  await clickSelector('.forge-modal .select-trigger')
  await wait('!!' + q('.select-content[data-side]'), 'select placed')
  assert.equal(await style('.select-content', 'animationName'), 'forge-popover-in-' + await evaluate(q('.select-content') + '.dataset.side'))
  await capture('modal-select', evidence, '.forge-modal')
  const reviewButton = "Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Review cleanup')"
  const reviewPoint = await evaluate(`(() => {
    const r = (${reviewButton}).getBoundingClientRect()
    return {x: r.x + r.width / 2, y: r.y + r.height / 2}
  })()`)
  await escape()
  assert.ok(await evaluate(`!${q('.select-content')} && !document.activeElement.closest('[role="option"]')`), 'Select releases focus immediately')
  const tab = async () => {
    for (const type of ['keyDown', 'keyUp']) {
      await call('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    }
  }
  await tab()
  assert.equal(await evaluate('document.activeElement.textContent'), 'Open level 2', 'Tab continues from the Select trigger')
  await escape()
  assert.ok(await evaluate(`!${q('.forge-modal')} && !document.activeElement.closest('.forge-modal') &&
    document.elementFromPoint(${reviewPoint.x}, ${reviewPoint.y}) === (${reviewButton})`), 'Review cleanup immediately receives pointer input')
  await tab()
  assert.ok(await evaluate(`document.activeElement === (${reviewButton})`), 'Tab reaches Review cleanup after dismissal')
  await mouse('mousePressed', reviewPoint.x, reviewPoint.y)
  await mouse('mouseReleased', reviewPoint.x, reviewPoint.y)
  await wait('!!' + q('.danger-confirmation'), 'native click opened cleanup confirmation')
  await escape()
  await call('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] })
  const durations = await evaluate(`(() => {
    const root = getComputedStyle(document.documentElement)
    return Object.fromEntries(Array.from(root).filter(name => name.startsWith('--duration-'))
      .map(name => [name, root.getPropertyValue(name).trim()]))
  })()`)
  for (const name of ['instant', 'fast', 'base', 'normal', 'slow']) assert.ok('--duration-' + name in durations)
  for (const [name, value] of Object.entries(durations)) assert.match(value, /^0(?:ms|s)$/, name)
  await click('Open level 1')
  assert.equal(await style('.select-trigger', 'transitionProperty'), 'none')
  assert.ok(parseFloat(await style('.forge-modal', 'animationDuration')) <= 0.00001)
  assert.ok(frames.every(ms => ms > 0), 'unique frame timestamps')
  assert.ok(frames.toSorted((a, b) => a - b)[Math.floor(frames.length / 2)] < 18, '60fps median pacing')
  assert.ok(Math.max(...frames) < 32, 'steady drag exceeded 32ms')
  console.log('Motion audit passed. Screenshots:', evidence)
} finally {
  await browser?.close()
  await vite.close()
  await built.close()
}
