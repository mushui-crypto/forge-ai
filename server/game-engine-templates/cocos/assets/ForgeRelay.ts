import {
  _decorator, Color, Component, EventKeyboard, EventTouch, Graphics, Input,
  KeyCode, Label, Node, UITransform, Vec2, Vec3, input,
} from 'cc'

const {ccclass, property} = _decorator
const bounds = {left: -195, right: 195, bottom: -244, top: 224}
const sceneColor = new Color(14, 20, 26)
const fieldColor = new Color(22, 31, 39)
const lineColor = new Color(44, 58, 68)
const paper = new Color(245, 247, 249)
const muted = new Color(186, 199, 209)
const orange = new Color(240, 138, 60)
const cyan = new Color(57, 198, 214)

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

@ccclass('ForgeRelay')
export class ForgeRelay extends Component {
  @property
  moveSpeed = 230

  @property(Vec2)
  spawn = new Vec2(-145, -166)

  @property(Vec2)
  exit = new Vec2(148, 160)

  @property([Vec2])
  parts = [new Vec2(-112, 135), new Vec2(108, -152), new Vec2(30, 34)]

  private readonly keys = new Set<KeyCode>()
  private readonly player = new Vec2()
  private waypoint: Vec2 | null = null
  private remaining: Vec2[] = []
  private won = false
  private art!: Graphics
  private status!: Label

  onLoad() {
    this.drawBoard(this.layer('Playfield', 0, 0, 480, 800).addComponent(Graphics))
    this.art = this.layer('Pieces', 0, 0, 480, 800).addComponent(Graphics)
    this.addLabel('Title', 'FORGE RELAY', -211, 322, 422, 42, 33, paper, true)
    this.status = this.addLabel('Objective', '', -211, 274, 422, 31, 21, cyan)
    this.addLabel('Controls', 'WASD / arrows  •  Tap field to move', -211, -285, 422, 28, 17, muted)
    this.addLabel('Reset', 'RESET  /  R', -83, -339, 166, 40, 17, paper, true, true)
    this.reset()
  }

  onEnable() {
    input.on(Input.EventType.KEY_DOWN, this.keyDown, this)
    input.on(Input.EventType.KEY_UP, this.keyUp, this)
    input.on(Input.EventType.TOUCH_START, this.touch, this)
  }

  onDisable() {
    input.off(Input.EventType.KEY_DOWN, this.keyDown, this)
    input.off(Input.EventType.KEY_UP, this.keyUp, this)
    input.off(Input.EventType.TOUCH_START, this.touch, this)
    this.keys.clear()
    this.waypoint = null
  }

  update(delta: number) {
    if (this.won) return
    let x = Number(this.pressed(KeyCode.KEY_D, KeyCode.ARROW_RIGHT)) - Number(this.pressed(KeyCode.KEY_A, KeyCode.ARROW_LEFT))
    let y = Number(this.pressed(KeyCode.KEY_W, KeyCode.ARROW_UP)) - Number(this.pressed(KeyCode.KEY_S, KeyCode.ARROW_DOWN))
    let step = this.moveSpeed * Math.min(delta, 0.05)
    if (x || y) {
      this.waypoint = null
    } else if (this.waypoint) {
      x = this.waypoint.x - this.player.x
      y = this.waypoint.y - this.player.y
      step = Math.min(step, Math.hypot(x, y))
    }
    const distance = Math.hypot(x, y)
    if (distance < 0.1) return

    this.player.set(
      clamp(this.player.x + x * step / distance, bounds.left + 15, bounds.right - 15),
      clamp(this.player.y + y * step / distance, bounds.bottom + 15, bounds.top - 15),
    )
    this.remaining = this.remaining.filter(part => this.distanceTo(part) > 25)
    this.won = this.remaining.length === 0 && this.distanceTo(this.exit) <= 32
    this.draw()
  }

  private pressed(first: KeyCode, second: KeyCode) {
    return this.keys.has(first) || this.keys.has(second)
  }

  private distanceTo(point: Vec2) {
    return Math.hypot(point.x - this.player.x, point.y - this.player.y)
  }

  private keyDown(event: EventKeyboard) {
    if (event.keyCode === KeyCode.KEY_R) this.reset()
    this.keys.add(event.keyCode)
  }

  private keyUp(event: EventKeyboard) {
    this.keys.delete(event.keyCode)
  }

  private touch(event: EventTouch) {
    const location = event.getUILocation()
    const point = this.node.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(location.x, location.y, 0))
    if (Math.abs(point.x) <= 83 && Math.abs(point.y + 339) <= 20) {
      this.reset()
    } else if (!this.won && point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.bottom && point.y <= bounds.top) {
      this.waypoint = new Vec2(clamp(point.x, bounds.left + 15, bounds.right - 15), clamp(point.y, bounds.bottom + 15, bounds.top - 15))
    }
  }

  private reset() {
    this.player.set(this.spawn)
    this.remaining = [...this.parts]
    this.waypoint = null
    this.won = false
    this.draw()
  }

  private layer(name: string, x: number, y: number, width: number, height: number) {
    const node = new Node(name)
    node.layer = this.node.layer
    node.setParent(this.node)
    node.setPosition(x, y, 0)
    node.addComponent(UITransform).setContentSize(width, height)
    return node
  }

  private addLabel(name: string, text: string, left: number, y: number, width: number, height: number, size: number, color: Color, bold = false, centered = false) {
    const label = this.layer(name, left + width / 2, y, width, height).addComponent(Label)
    label.string = text
    label.fontSize = size
    label.lineHeight = height
    label.color = color
    label.isBold = bold
    label.horizontalAlign = centered ? Label.HorizontalAlign.CENTER : Label.HorizontalAlign.LEFT
    label.verticalAlign = Label.VerticalAlign.CENTER
    label.overflow = Label.Overflow.SHRINK
    return label
  }

  private fillRect(graphics: Graphics, color: Color, x: number, y: number, width: number, height: number) {
    graphics.fillColor = color
    graphics.rect(x, y, width, height)
    graphics.fill()
  }

  private drawBoard(graphics: Graphics) {
    this.fillRect(graphics, sceneColor, -240, -400, 480, 800)
    this.fillRect(graphics, orange, -211, 363, 36, 5)
    this.fillRect(graphics, lineColor, bounds.left - 1, bounds.bottom - 1, 392, 470)
    this.fillRect(graphics, fieldColor, bounds.left, bounds.bottom, 390, 468)
    graphics.fillColor = lineColor
    for (let x = -165; x < bounds.right; x += 30) {
      for (let y = -214; y < bounds.top; y += 30) graphics.rect(x, y, 2, 2)
    }
    graphics.fill()
    this.fillRect(graphics, lineColor, -83, -359, 166, 40)
  }

  private draw() {
    const graphics = this.art
    const gateColor = this.remaining.length ? muted : cyan
    graphics.clear()
    this.fillRect(graphics, gateColor, this.exit.x - 24, this.exit.y - 24, 48, 48)
    this.fillRect(graphics, fieldColor, this.exit.x - 20, this.exit.y - 20, 40, 40)
    this.fillRect(graphics, gateColor, this.exit.x - 8, this.exit.y - 3, 16, 6)
    for (const part of this.remaining) {
      graphics.fillColor = orange
      graphics.moveTo(part.x, part.y + 16)
      graphics.lineTo(part.x + 16, part.y)
      graphics.lineTo(part.x, part.y - 16)
      graphics.lineTo(part.x - 16, part.y)
      graphics.close()
      graphics.fill()
    }
    graphics.fillColor = cyan
    graphics.circle(this.player.x, this.player.y, 14)
    graphics.fill()
    if (this.won) this.status.string = 'Relay complete. Reset to replay.'
    else if (!this.remaining.length) this.status.string = 'Exit unlocked. Reach the gate.'
    else this.status.string = `Collect parts  ${this.parts.length - this.remaining.length} / ${this.parts.length}`
  }
}
