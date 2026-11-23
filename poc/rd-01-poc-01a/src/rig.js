export const template = { id: 'soulpact-side-v1', facing: 'right', height: 240, headHeight: 80 }

export const joints = {
  root: [null, 0, 0],
  farLeg: ['root', 5, 61],
  farKnee: ['farLeg', 0, 43],
  farArm: ['root', 12, 10],
  torso: ['root', 0, 0],
  head: ['root', 0, 0],
  nearLeg: ['root', -10, 62],
  nearKnee: ['nearLeg', 0, 44],
  nearArm: ['root', -14, 11],
  elbow: ['nearArm', 0, 32],
  grip: ['elbow', 0, 28],
}

const baseSlots = [
  ['farLeg', 'farLeg', 'thigh'], ['farBoot', 'farKnee', 'boot'],
  ['farArm', 'farArm', 'arm'], ['body', 'torso', 'body'],
  ['outfit', 'torso', 'vest', 'armor', 'aiTunic'], ['head', 'head', 'head'],
  ['nearLeg', 'nearLeg', 'thigh'], ['nearBoot', 'nearKnee', 'boot'],
  ['nearArm', 'nearArm', 'arm'], ['forearm', 'elbow', 'forearm'],
  ['weapon', 'grip', 'blade', 'staff', 'aiWand'], ['hand', 'grip', 'hand'],
].map(([id, joint, ...parts], layer) => ({id, joint, parts, layer}))

const frontHairSlot = {id:'frontHair', joint:'head', parts:['aiFringe'], layer:5.5, optional:true}
export const slots = [...baseSlots,frontHairSlot].sort((a,b) => a.layer - b.layer)

export const defaults = { schemaVersion: 1, templateId: template.id, outfit: 'vest', weapon: 'blade' }
export function assemble(config) {
  if (config?.schemaVersion !== 1 || config.templateId !== template.id) throw Error('装配版本不兼容')
  return slots.filter(slot => !slot.optional || config[slot.id] !== undefined).map(slot => {
    const part = slot.optional || slot.parts.length > 1 ? config[slot.id] : slot.parts[0]
    if (!slot.parts.includes(part)) throw Error('插槽不兼容：' + slot.id)
    return {...slot, part}
  })
}

export const clips = { Idle: {duration: 1.8}, Walk: {duration: 0.9} }
export function sample(clip, elapsed) {
  const phase = elapsed / clips[clip].duration * Math.PI * 2
  const swing = Math.sin(phase)
  if (clip === 'Idle') return { y: 2 * swing, angles: {head: .025 * swing, nearArm: .05 * swing, elbow: -.16} }
  return {
    y: -3 * Math.abs(swing),
    angles: {
      farLeg: -.46 * swing, nearLeg: .46 * swing,
      farKnee: -.35 * Math.max(0, swing), nearKnee: -.35 * Math.max(0, -swing),
      nearArm: -.32 * swing, farArm: .32 * swing, elbow: -.28, head: .035 * swing,
    },
  }
}

export function pose(clip, elapsed) {
  const {y, angles} = sample(clip, elapsed)
  const world = {}
  for (const [id, [parent, x, localY]] of Object.entries(joints)) {
    const base = world[parent] ?? {x: 0, y, angle: 0}
    const cos = Math.cos(base.angle)
    const sin = Math.sin(base.angle)
    world[id] = {x: base.x + x * cos - localY * sin, y: base.y + x * sin + localY * cos, angle: base.angle + (angles[id] ?? 0)}
  }
  return world
}
