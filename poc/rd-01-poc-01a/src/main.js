import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js'
import { assemble, defaults, joints, pose, slots } from './rig.js'
import { parts as placeholders } from './parts.js'
import { aiParts } from './ai-parts.js'

const parts = {...placeholders, ...aiParts}

const byId = id => document.getElementById(id)
const error = byId('error')
function report(message) {
  error.textContent = message
  error.hidden = !message
}

async function start() {
  const key = 'forge-rd01-poc01a-assembly-v1'
  let config = {...defaults}
  try {
    const raw = localStorage.getItem(key)
    if (raw !== null) {
      const saved = JSON.parse(raw)
      assemble(saved)
      config = {...defaults, outfit: saved.outfit, weapon: saved.weapon}
      if (saved.frontHair !== undefined) config.frontHair = saved.frontHair
    }
  } catch {
    report('无法读取装配配置，已使用默认部件。')
  }

  const textures = {}
  await Promise.all(Object.entries(parts).map(async ([id, part]) => {
    const image = new Image()
    image.src = part.url ?? 'data:image/svg+xml,' + encodeURIComponent(part.svg)
    await image.decode()
    textures[id] = Texture.from(image)
  }))
  const app = new Application()
  await app.init({width: 540, height: 432, backgroundAlpha: 0, antialias: true, preference: 'webgl'})
  app.canvas.setAttribute('role', 'img')
  app.canvas.setAttribute('aria-label', '朝右的三头身角色动画')
  byId('stage').append(app.canvas)
  const rig = new Container()
  rig.position.set(254, 164)
  app.stage.addChild(rig)
  const ground = new Graphics().ellipse(258, 326, 53, 8).fill({color: 0x000000, alpha: .32})
  app.stage.addChildAt(ground, 0)
  const overlay = new Graphics()
  const sprites = new Map()
  for (const {id} of slots) {
    const sprite = new Sprite()
    rig.addChild(sprite)
    sprites.set(id, sprite)
  }
  rig.addChild(overlay)
  let assembly
  function apply() {
    assembly = assemble(config)
    for (const sprite of sprites.values()) sprite.visible = false
    assembly.forEach(({id, part}) => {
      const sprite = sprites.get(id)
      sprite.visible = true
      sprite.texture = textures[part]
      sprite.pivot.set(...parts[part].anchor)
    })
    byId('structure').textContent = JSON.stringify({config, joints, slots: assembly}, null, 2)
  }
  apply()

  let clip = 'Idle'
  let elapsed = 0
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches
  function showState() {
    byId('pause').textContent = paused ? '播放' : '暂停'
    byId('status').textContent = clip + (paused ? ' · 已暂停' : ' · 循环播放')
  }
  showState()

  for (const button of document.querySelectorAll('[data-clip]')) {
    button.onclick = () => {
      clip = button.dataset.clip
      elapsed = 0
      for (const peer of document.querySelectorAll('[data-clip]')) peer.setAttribute('aria-pressed', String(peer === button))
      showState()
    }
  }
  byId('pause').onclick = () => { paused = !paused; showState() }
  for (const id of ['outfit', 'weapon', 'frontHair']) {
    const select = byId(id)
    select.value = config[id] ?? ''
    select.onchange = () => {
      const next = {...config, [id]: select.value}
      if (id === 'frontHair' && !select.value) delete next.frontHair
      try {
        assemble(next)
      } catch (cause) {
        select.value = config[id] ?? ''
        report(cause.message)
        return
      }
      config = next
      apply()
      try {
        localStorage.setItem(key, JSON.stringify(config))
        report('')
      } catch {
        report('装配已更新，但浏览器无法保存。')
      }
    }
  }

  app.ticker.add(ticker => {
    if (!paused) elapsed += Math.min(50, ticker.deltaMS) / 1000
    const zoom = Number(byId('zoom').value) / 100
    rig.scale.set(zoom)
    rig.y = 326 - 162 * zoom
    const frame = pose(clip, elapsed)
    overlay.clear()
    assembly.forEach(({id, joint, part}) => {
      const {x, y, angle} = frame[joint]
      const sprite = sprites.get(id)
      sprite.position.set(x, y)
      sprite.rotation = angle
      if (!byId('bounds').checked) return
      const {anchor: [ax, ay], width, height} = parts[part]
      const corners = [[-ax,-ay],[width-ax,-ay],[width-ax,height-ay],[-ax,height-ay]]
      const points = corners.flatMap(([u,v]) => [x + u*Math.cos(angle) - v*Math.sin(angle), y + u*Math.sin(angle) + v*Math.cos(angle)])
      overlay.poly(points).stroke({width: 1, color: 0x39c6d6, alpha: .65})
    })
    if (byId('bones').checked) {
      for (const [id, [parent]] of Object.entries(joints)) {
        const {x,y} = frame[id]
        if (parent) overlay.moveTo(frame[parent].x, frame[parent].y).lineTo(x,y).stroke({width: 1, color: 0xf08a3c})
        overlay.circle(x,y,2.6).fill(0xffbe85)
      }
    }
  })
  byId('zoom').oninput = event => { byId('scale').value = event.target.value + '%' }
}
start().catch(cause => {
  byId('status').textContent = '预览失败'
  report('预览初始化失败：' + cause.message)
})
