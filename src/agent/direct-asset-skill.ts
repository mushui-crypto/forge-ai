export const assetSkills = ['character-multiview', 'character-layer-separation', 'game-ui-layer-reconstruction'] as const
export type AssetSkill = typeof assetSkills[number]
export const skillLabels: Record<AssetSkill, string> = {
  'character-multiview': '角色八方向',
  'character-layer-separation': '人物图层拆分',
  'game-ui-layer-reconstruction': '游戏界面重建',
}
export const directionLabels = {
  front: '正前', front_right: '右前', right: '正右', back_right: '右后',
  back: '正后', back_left: '左后', left: '正左', front_left: '左前',
} as const
export type CharacterDirection = keyof typeof directionLabels
export function isCharacterDirection(value: unknown): value is CharacterDirection {
  return typeof value === 'string' && Object.hasOwn(directionLabels, value)
}

export type DirectSkillRequest = {
  skill: AssetSkill
  source_canvas_object_id?: string
  source_asset_id?: string
  source_asset_version_id?: string
  canvas_id?: string
  direction?: CharacterDirection
  base_asset_id?: string
  base_version_id?: string
  character_group_id?: string
  repair_notes?: string
  sourceName?: string
}
export function directSkillLabel({skill, direction}: DirectSkillRequest) {
  return direction ? `${skillLabels[skill]}修复（${directionLabels[direction]}）` : skillLabels[skill]
}
