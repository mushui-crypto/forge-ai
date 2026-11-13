import { createHash, randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { ExportRecord } from '../../../../src/infrastructure/repository/domain.ts'
import type { PostgresRepositorySet } from '../../persistence/postgres.ts'
import { IdentityError } from '../identity/service.ts'
import { StorageError } from '../storage/service.ts'

const unavailable = (): never => { throw new StorageError(409, 'TEXT_EXPORT_UNAVAILABLE', '指定版本的 Text 原文或来源校验失败，请刷新后重试。') }
const fileName = (name: string) => {
  const safe = Array.from(name.normalize('NFC').replace(/\.txt$/i, '').replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, '-').replace(/^[.\s]+|[.\s]+$/g, '')).slice(0, 100).join('') || 'text'
  return `${/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(safe) ? `text-${safe}` : safe}.txt`
}

/** Narrow PG reader for C02-04A Text. No storage provider, Review or Runtime writes. */
export async function readTextExport(client: PoolClient, projectId: string, record: ExportRecord) {
  if (record.projectId !== projectId || record.format !== 'original' || record.sourceSnapshot.length !== 1) return unavailable()
  const source = record.sourceSnapshot[0], version = source.version
  if (source.asset.projectId !== projectId || version.projectId !== projectId || version.assetId !== source.asset.id || version.material.mediaType !== 'text/plain' || version.source.kind !== 'workflow') return unavailable()
  const row = (await client.query(`SELECT m.payload material, m.sha256, m.size_bytes, v.payload version, a.payload asset,
      r.result_snapshot promotion, r.id promotion_id, av.snapshot association, mr.payload provenance
    FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
    JOIN material_metadata m ON m.project_id=v.project_id AND m.material_id=$4
    JOIN asset_version_materials av ON av.project_id=v.project_id AND av.version_id=v.id AND av.material_id=m.material_id
    JOIN material_references mr ON mr.project_id=v.project_id AND mr.material_id=m.material_id AND mr.owner_type='asset_version' AND mr.owner_id=v.id
    JOIN command_receipts r ON r.project_id=v.project_id AND r.service='C02-04A-Promotion' AND r.operation_name='text-output' AND r.result_snapshot->'version'->>'id'=v.id
    WHERE v.project_id=$1 AND v.asset_id=$2 AND v.id=$3 FOR SHARE OF v,a,m,av,mr,r`, [projectId, version.assetId, version.id, version.material.id])).rows[0]
  if (!row || row.asset.deletedAt || !same(row.version, version)) return unavailable()
  const material = row.material, promoted = row.promotion
  if (typeof material?.content !== 'string' || !['verified', 'referenced'].includes(material.storageState) || material.projectId !== projectId || material.materialId !== version.material.id || material.uri !== version.material.uri || material.mediaType !== 'text/plain' || typeof material.mock !== 'boolean') return unavailable()
  const bytes = Buffer.from(material.content, 'utf8'), sha256 = createHash('sha256').update(bytes).digest('hex')
  if (bytes.byteLength < 1 || bytes.toString('utf8') !== material.content || bytes.byteLength !== material.sizeBytes || bytes.byteLength !== Number(row.size_bytes) || sha256 !== material.sha256 || sha256 !== row.sha256 || bytes.byteLength !== version.actualMetadata.sizeBytes || material.mock !== version.material.mock) return unavailable()
  for (const snapshot of [source.material, row.association, promoted?.material]) {
    if (!snapshot || snapshot.materialId !== material.materialId || snapshot.uri !== material.uri || snapshot.mediaType !== material.mediaType || snapshot.sizeBytes !== bytes.byteLength || snapshot.sha256 !== sha256 || snapshot.mock !== material.mock) return unavailable()
  }
  const origin = promoted?.sourceOutput
  if (!same(promoted?.version, version) || origin?.simulation !== material.mock || origin?.executionId !== version.source.workflowExecutionId || promoted?.version?.source?.taskRunId !== version.source.taskRunId || ['outputId','batchId','executionId','nodeRunId','attempt','simulation'].some(key => origin?.[key] !== row.provenance?.[key])) return unavailable()
  return { bytes, sha256, fileName: fileName(material.originalFileName || source.asset.name), simulation: material.mock, sourceOutput: origin, promotionId: String(row.promotion_id), versionId: version.id }
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const left = Object.keys(a), right = Object.keys(b)
  return left.length === right.length && left.every(key => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/** Caller holds session/membership and Export locks in the existing API transaction. */
export async function generateTextExport(client: PoolClient, repos: PostgresRepositorySet, projectId: string, exportId: string) {
  await client.query('SELECT id FROM export_records WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, exportId])
  let record = await repos.exports.get(projectId, exportId)
  if (!record) throw new IdentityError('NOT_FOUND', 'Export not found in this project.', 404)
  const text = await readTextExport(client, projectId, record)
  if (record.status === 'ready') {
    if (!record.file || record.file.sha256 !== text.sha256 || record.file.sizeBytes !== text.bytes.byteLength || record.file.fileName !== text.fileName || record.file.mediaType !== 'text/plain') return unavailable()
    return { record, simulation: text.simulation, sourceOutput: text.sourceOutput }
  }
  if (record.status === 'failed' && !record.failure?.retryable) return unavailable()
  const generating: ExportRecord = { ...record, status: 'generating', failure: null, revision: record.revision + 1, updatedAt: new Date().toISOString() }
  await repos.exports.save(projectId, generating, record.revision)
  record = { ...generating, status: 'ready', revision: generating.revision + 1, updatedAt: new Date().toISOString(), file: { id: randomUUID(), projectId, fileName: text.fileName, mediaType: 'text/plain', sizeBytes: text.bytes.byteLength, sha256: text.sha256, createdAt: new Date().toISOString() } }
  await repos.exports.save(projectId, record, generating.revision)
  return { record, simulation: text.simulation, sourceOutput: text.sourceOutput }
}
