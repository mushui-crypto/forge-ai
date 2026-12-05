import {assetSkills, directSkillLabel, directionLabels, isCharacterDirection, type AssetSkill} from '../../../../src/agent/direct-asset-skill.ts'
export {assetSkills, type AssetSkill}

export function normalizeSkill(value: unknown): AssetSkill | undefined {
  if (value === 'game-ui-layer-extraction') return 'game-ui-layer-reconstruction'
  return assetSkills.find(skill => skill === value)
}

const id=(v:unknown):v is string=>typeof v==='string'&&/^[\w-]{1,160}$/.test(v)

export type AssetSkillSourceIdentity = {
  projectId:string; sourceKind:'asset'|'canvas'; sourceId:string; versionId:string|null; canvasId:string|null; materialId?:string
}

export function validSourceIdentity(value:unknown):value is AssetSkillSourceIdentity {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false
  const row=value as Record<string,unknown>
  return Object.keys(row).every(key=>['projectId','sourceKind','sourceId','versionId','canvasId','materialId'].includes(key)) &&
    id(row.projectId) && id(row.sourceId) && (row.sourceKind==='asset'||row.sourceKind==='canvas') &&
    (row.versionId===null||id(row.versionId)) && (row.canvasId===null||id(row.canvasId)) &&
    (row.materialId===undefined||id(row.materialId))
}

export function validateSkillInput(value: Record<string, unknown>) {
  const optional=['source_canvas_object_id','canvas_id','source_asset_version_id','direction','base_asset_id','base_version_id','character_group_id','repair_notes']
  const repairFields=['direction','base_asset_id','base_version_id','character_group_id']
  const hasRepair=repairFields.some(key=>key in value)||'repair_notes' in value
  const direction=isCharacterDirection(value.direction)
  return Object.keys(value).every(key => ['skill','source_asset_id','intent',...optional].includes(key)) &&
    (value.canvas_id === undefined || (typeof value.canvas_id === 'string' && /^[\w-]{1,160}$/.test(value.canvas_id))) && Boolean(normalizeSkill(value.skill)) &&
    (value.source_asset_id===undefined ? id(value.source_canvas_object_id)&&id(value.canvas_id)&&value.source_asset_version_id===undefined : id(value.source_asset_id)&&value.source_canvas_object_id===undefined) &&
    (value.source_asset_version_id===undefined||typeof value.source_asset_version_id==='string'&&/^[\w-]{1,160}$/.test(value.source_asset_version_id)) &&
    typeof value.intent === 'string' && value.intent.length <= 2000 && Boolean(value.intent.trim()) &&
    (!hasRepair||value.skill==='character-multiview'&&direction&&['base_asset_id','base_version_id','character_group_id'].every(key=>typeof value[key]==='string'&&/^[\w-]{1,160}$/.test(String(value[key])))&&
      (value.repair_notes===undefined||typeof value.repair_notes==='string'&&value.repair_notes.length<=1000))
}

export const directions = Object.keys(directionLabels) as (keyof typeof directionLabels)[]
export function normalizeDirectSkill(value: unknown, canvasId: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const {sourceName, ...input} = value as Record<string, unknown>
  const skill = assetSkills.find(name => name === input.skill)
  if (!skill || 'intent' in input || (input.canvas_id !== undefined && input.canvas_id !== canvasId) ||
      (sourceName !== undefined && typeof sourceName !== 'string')) return
  const direction = input.direction
  if (direction !== undefined && !isCharacterDirection(direction)) return
  const label = directSkillLabel({skill, direction})
  const intent = `执行「${label}」`
  // Stable field ordering also makes equivalent requests share an idempotency digest.
  const parameters = Object.fromEntries(Object.entries({...input, canvas_id:canvasId, intent}).sort(([a],[b]) => a.localeCompare(b)))
  if (!validateSkillInput(parameters)) return
  return {skill, label, sourceName: Array.from(sourceName?.trim() ?? '').slice(0,120).join('') || undefined, parameters}
}
export type DirectSkill = NonNullable<ReturnType<typeof normalizeDirectSkill>>

export const maxSourceBytes = 12 * 1024 * 1024
export const maxPixels = 4096 * 4096
export const maxResultBytes = 32 * 1024 * 1024
