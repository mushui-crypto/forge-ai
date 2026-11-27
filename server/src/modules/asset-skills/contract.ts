export const assetSkills = ['character-multiview', 'character-layer-separation', 'game-ui-layer-reconstruction'] as const
export type AssetSkill = typeof assetSkills[number]
export function normalizeSkill(value: unknown): AssetSkill | undefined {
  if (value === 'game-ui-layer-extraction') return 'game-ui-layer-reconstruction'
  return assetSkills.find(skill => skill === value)
}

export function validateSkillInput(value: Record<string, unknown>) {
  const id=(v:unknown)=>typeof v==='string'&&/^[\w-]{1,160}$/.test(v)
  const optional=['source_canvas_object_id','canvas_id','source_asset_version_id','direction','base_asset_id','base_version_id','character_group_id','repair_notes']
  const repairFields=['direction','base_asset_id','base_version_id','character_group_id']
  const hasRepair=repairFields.some(key=>key in value)
  const direction=typeof value.direction==='string'&&directions.includes(value.direction as typeof directions[number])
  return Object.keys(value).every(key => ['skill','source_asset_id','intent',...optional].includes(key)) &&
    (value.canvas_id === undefined || (typeof value.canvas_id === 'string' && /^[\w-]{1,160}$/.test(value.canvas_id))) && Boolean(normalizeSkill(value.skill)) &&
    (value.source_asset_id===undefined ? id(value.source_canvas_object_id)&&id(value.canvas_id)&&value.source_asset_version_id===undefined : id(value.source_asset_id)&&value.source_canvas_object_id===undefined) &&
    (value.source_asset_version_id===undefined||typeof value.source_asset_version_id==='string'&&/^[\w-]{1,160}$/.test(value.source_asset_version_id)) &&
    typeof value.intent === 'string' && value.intent.length <= 2000 && Boolean(value.intent.trim()) &&
    (!hasRepair||value.skill==='character-multiview'&&direction&&['base_asset_id','base_version_id','character_group_id'].every(key=>typeof value[key]==='string'&&/^[\w-]{1,160}$/.test(String(value[key])))&&
      (value.repair_notes===undefined||typeof value.repair_notes==='string'&&value.repair_notes.length<=1000))
}

export const directions = ['front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left'] as const
export const maxSourceBytes = 12 * 1024 * 1024
export const maxPixels = 4096 * 4096
export const maxResultBytes = 32 * 1024 * 1024
