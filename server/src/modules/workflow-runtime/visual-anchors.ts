import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { BusinessApiError } from '../../api/business-error.ts'

export type VisualAnchor = {
  id: string
  projectId: string
  kind: 'style' | 'character'
  name: string
  assetId?: string
  versionId?: string
  materialId?: string
  imageUrl?: string
  promptHint: string
  createdAt: string
  updatedAt: string
}

type AnchorRow = { anchor_id:string; project_id:string; kind:'style'|'character'; name:string; asset_id:string|null; version_id:string|null; material_id:string|null; image_url:string|null; prompt_hint:string; created_at:Date|string; updated_at:Date|string }
type Queryable = Pick<PoolClient, 'query'>
const allowed = new Set(['name','assetId','versionId','materialId','promptHint'])
function text(value: unknown, field: string, required = false): string | undefined {
  if (value === undefined && !required) return undefined
  if (typeof value !== 'string' || !value.trim()) throw new BusinessApiError(422, 'VALIDATION', `${field} must be a non-empty string.`)
  return value.trim()
}
function input(body: Record<string, unknown>, character: boolean): {name:string; assetId?:string; versionId?:string; materialId?:string; promptHint:string} {
  if (Object.keys(body).some(key => !allowed.has(key))) throw new BusinessApiError(422, 'VALIDATION', 'Invalid visual anchor fields.')
  const name = text(body.name, 'name', character) ?? '主画风'
  return { name, assetId:text(body.assetId,'assetId'), versionId:text(body.versionId,'versionId'), materialId:text(body.materialId,'materialId'), promptHint:typeof body.promptHint === 'string' ? body.promptHint.trim() : '' }
}
function map(row: AnchorRow): VisualAnchor {
  return { id:row.anchor_id, projectId:row.project_id, kind:row.kind, name:row.name, ...(row.asset_id ? {assetId:row.asset_id} : {}), ...(row.version_id ? {versionId:row.version_id} : {}), ...(row.material_id ? {materialId:row.material_id} : {}), ...(row.image_url ? {imageUrl:row.image_url} : {}), promptHint:row.prompt_hint, createdAt:new Date(row.created_at).toISOString(), updatedAt:new Date(row.updated_at).toISOString() }
}
const columns = 'anchor_id, project_id, kind, name, asset_id, version_id, material_id, image_url, prompt_hint, created_at, updated_at'

export async function getVisualAnchors(client: Queryable, projectId: string): Promise<{styleAnchor:VisualAnchor|null; characterAnchors:VisualAnchor[]}> {
  const result = await client.query(`SELECT ${columns} FROM project_visual_anchors WHERE project_id=$1 AND archived_at IS NULL ORDER BY kind, created_at, anchor_id`, [projectId])
  const rows = result.rows as AnchorRow[]
  const style = rows.find(row => row.kind === 'style')
  return { styleAnchor:style ? map(style) : null, characterAnchors:rows.filter(row => row.kind === 'character').map(map) }
}

export async function upsertStyleAnchor(client: Queryable, projectId: string, userId: string, body: Record<string, unknown>): Promise<{anchor:VisualAnchor}> {
  const value = input(body, false)
  await client.query("UPDATE project_visual_anchors SET archived_at=NOW(), updated_at=NOW() WHERE project_id=$1 AND kind='style' AND archived_at IS NULL", [projectId])
  const result = await client.query(`INSERT INTO project_visual_anchors(anchor_id,project_id,kind,name,asset_id,version_id,material_id,prompt_hint,created_by) VALUES($1,$2,'style',$3,$4,$5,$6,$7,$8) RETURNING ${columns}`, [randomUUID(), projectId, value.name, value.assetId ?? null, value.versionId ?? null, value.materialId ?? null, value.promptHint, userId])
  return {anchor:map(result.rows[0] as AnchorRow)}
}

export async function createCharacterAnchor(client: Queryable, projectId: string, userId: string, body: Record<string, unknown>): Promise<{anchor:VisualAnchor}> {
  const value = input(body, true)
  const result = await client.query(`INSERT INTO project_visual_anchors(anchor_id,project_id,kind,name,asset_id,version_id,material_id,prompt_hint,created_by) VALUES($1,$2,'character',$3,$4,$5,$6,$7,$8) RETURNING ${columns}`, [randomUUID(), projectId, value.name, value.assetId ?? null, value.versionId ?? null, value.materialId ?? null, value.promptHint, userId])
  return {anchor:map(result.rows[0] as AnchorRow)}
}

export async function deleteVisualAnchor(client: Queryable, projectId: string, anchorId: string): Promise<{deleted:true}> {
  const result = await client.query('UPDATE project_visual_anchors SET archived_at=NOW(), updated_at=NOW() WHERE anchor_id=$1 AND project_id=$2 AND archived_at IS NULL RETURNING anchor_id', [anchorId, projectId])
  if (!result.rowCount) throw new BusinessApiError(404, 'NOT_FOUND', 'Visual anchor not found.')
  return {deleted:true}
}
