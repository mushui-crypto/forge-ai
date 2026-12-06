import type { Pool, PoolClient } from 'pg'
import { getTokenBoxConfig } from '../../../tokenbox-gateway.mjs'
import { decryptProviderKey, encryptProviderKey, providerKeyPreview, ProviderCryptoError, resolveProviderKeyPreview } from './provider-crypto.ts'

export type ProviderRole = 'llm' | 'image'

export type ProviderRow = {
  id: string
  name: string
  baseUrl: string
  apiKeyEncrypted: string
  keyVersion: number
  keyPreview: string
  enabled: boolean
}

export type ModelRouteRow = {
  role: ProviderRole
  providerId: string
  modelId: string
  active: boolean
  updatedAt: string
}

export type DefaultImportResult = {
  imported: boolean
  reason?: string
  providerIds: string[]
}

const IMPORT_LOCK_KEY = 851049
const REMEDIATE_LOCK_KEY = 851050

export type LegacyKeyPreviewRemediationResult = {
  providersUpdated: number
  auditLogsUpdated: number
  skipped: boolean
}

function mapProvider(row: Record<string, unknown>): ProviderRow {
  return {
    id: String(row.id),
    name: String(row.name),
    baseUrl: String(row.base_url),
    apiKeyEncrypted: String(row.api_key_encrypted),
    keyVersion: Number(row.key_version),
    keyPreview: resolveProviderKeyPreview(row.api_key_encrypted, row.key_preview).preview,
    enabled: Boolean(row.enabled),
  }
}

export async function listActiveRoutes(pool: Pool): Promise<ModelRouteRow[]> {
  const { rows } = await pool.query(
    'SELECT role, provider_id, model_id, active, updated_at FROM model_route WHERE active = true',
  )
  return rows.map(row => ({
    role: String(row.role) as ProviderRole,
    providerId: String(row.provider_id),
    modelId: String(row.model_id),
    active: Boolean(row.active),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  }))
}

export async function findActiveRoute(pool: Pool, role: ProviderRole): Promise<{ route: ModelRouteRow; provider: ProviderRow } | null> {
  const { rows } = await pool.query(
    `SELECT r.role, r.provider_id, r.model_id, r.active, r.updated_at,
            p.id, p.name, p.base_url, p.api_key_encrypted, p.key_version, p.key_preview, p.enabled
     FROM model_route r JOIN provider p ON p.id = r.provider_id
     WHERE r.role = $1 AND r.active = true AND p.enabled = true`,
    [role],
  )
  if (!rows.length) return null
  const row = rows[0]
  return {
    route: {
      role: String(row.role) as ProviderRole,
      providerId: String(row.provider_id),
      modelId: String(row.model_id),
      active: Boolean(row.active),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    },
    provider: mapProvider(row),
  }
}

function logSkip(reason: string): void {
  console.warn(JSON.stringify({ event: 'admin.provider.import.skipped', reason }))
}

/**
 * 启动时幂等导入：provider 表为空且 TokenBox 环境变量配置完整时，
 * 用环境变量创建默认 Provider 与 llm/image 路由。
 * llm 与 image 使用不同 Key 时分别创建 default-llm / default-image。
 * 缺主密钥或 TokenBox 未配置时跳过，不影响服务启动（运行期仍走 env 回退）。
 */
export async function importDefaultProvidersFromEnv(pool: Pool, env: NodeJS.ProcessEnv = process.env): Promise<DefaultImportResult> {
  const tokenbox = getTokenBoxConfig(env)
  if (!tokenbox.llm.configured) return { imported: false, reason: 'tokenbox_not_configured', providerIds: [] }

  const imageKeyDiffers = tokenbox.image.configured && tokenbox.image.key !== tokenbox.llm.key
  const desired: { id: string; key: string; routes: { role: ProviderRole; modelId: string }[] }[] = imageKeyDiffers
    ? [
        { id: 'default-llm', key: tokenbox.llm.key, routes: [{ role: 'llm', modelId: tokenbox.llm.modelId }] },
        { id: 'default-image', key: tokenbox.image.key, routes: [{ role: 'image', modelId: tokenbox.image.modelId }] },
      ]
    : [{
        id: 'default',
        key: tokenbox.llm.key,
        routes: [
          { role: 'llm' as const, modelId: tokenbox.llm.modelId },
          ...(tokenbox.image.configured ? [{ role: 'image' as const, modelId: tokenbox.image.modelId }] : []),
        ],
      }]

  let encrypted: { id: string; ciphertext: string; version: number; preview: string }[]
  try {
    encrypted = desired.map(entry => {
      const ciphertext = encryptProviderKey(entry.key)
      return {
        id: entry.id,
        ciphertext,
        version: Number(ciphertext.split('.')[0].slice(1)),
        preview: providerKeyPreview(entry.key),
      }
    })
  } catch (error) {
    if (error instanceof ProviderCryptoError) {
      logSkip(error.code)
      return { imported: false, reason: error.code, providerIds: [] }
    }
    throw error
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [IMPORT_LOCK_KEY])
    const existing = await client.query('SELECT id FROM provider LIMIT 1')
    if (existing.rows.length) {
      await client.query('ROLLBACK')
      return { imported: false, reason: 'provider_table_not_empty', providerIds: [] }
    }
    for (const [index, entry] of desired.entries()) {
      const secret = encrypted[index]
      await client.query(
        `INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
        [entry.id, entry.id, tokenbox.baseUrl, secret.ciphertext, secret.version, secret.preview],
      )
      for (const route of entry.routes) {
        await client.query(
          `INSERT INTO model_route(role, provider_id, model_id) VALUES ($1, $2, $3) ON CONFLICT (role) DO NOTHING`,
          [route.role, entry.id, route.modelId],
        )
      }
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }

  console.info(JSON.stringify({
    event: 'admin.provider.imported',
    providerIds: desired.map(entry => entry.id),
    models: {
      llm: tokenbox.llm.modelId,
      image: tokenbox.image.configured ? tokenbox.image.modelId : null,
    },
  }))
  return { imported: true, providerIds: desired.map(entry => entry.id) }
}

type AuditRemediationRule = {
  targetId: string
  unsafeValues: string[]
  safePreview: string
}

const AUDIT_SHORT_PREVIEW_CONDITION = `
  target_type = 'provider'
  AND (
    (before IS NOT NULL AND jsonb_typeof(before) = 'object' AND jsonb_typeof(before->'keyPreview') = 'string' AND char_length(before->>'keyPreview') < 4)
    OR (after IS NOT NULL AND jsonb_typeof(after) = 'object' AND jsonb_typeof(after->'keyPreview') = 'string' AND char_length(after->>'keyPreview') < 4)
  )
`

async function hasPendingAuditRemediation(client: PoolClient, rules: AuditRemediationRule[]): Promise<boolean> {
  const shortCheck = await client.query(`SELECT 1 FROM admin_audit_log WHERE ${AUDIT_SHORT_PREVIEW_CONDITION} LIMIT 1`)
  if (shortCheck.rowCount) return true
  for (const rule of rules) {
    if (!rule.unsafeValues.length) continue
    const match = await client.query(
      `SELECT 1 FROM admin_audit_log
       WHERE target_type = 'provider' AND target_id = $1
         AND (
           (before IS NOT NULL AND jsonb_typeof(before) = 'object' AND jsonb_typeof(before->'keyPreview') = 'string'
            AND (before->>'keyPreview') = ANY($2::text[]) AND (before->>'keyPreview') IS DISTINCT FROM $3)
           OR
           (after IS NOT NULL AND jsonb_typeof(after) = 'object' AND jsonb_typeof(after->'keyPreview') = 'string'
            AND (after->>'keyPreview') = ANY($2::text[]) AND (after->>'keyPreview') IS DISTINCT FROM $3)
         )
       LIMIT 1`,
      [rule.targetId, rule.unsafeValues, rule.safePreview],
    )
    if (match.rowCount) return true
  }
  return false
}

/**
 * 幂等清理存量旧库中 provider.key_preview 与相关 admin_audit_log 的历史短密钥预览。
 * - 使用事务 + advisory lock 保证并发安全与幂等（连跑两次，第二次零修改）。
 * - 绝不向日志或错误输出写入任何明文密钥或旧预览值。
 */
export async function remediateLegacyProviderKeyPreviews(pool: Pool): Promise<LegacyKeyPreviewRemediationResult> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [REMEDIATE_LOCK_KEY])

    const tables = await client.query<{ has_provider: boolean; has_audit: boolean }>(
      `SELECT to_regclass('provider') IS NOT NULL AS has_provider,
              to_regclass('admin_audit_log') IS NOT NULL AS has_audit`,
    )
    const { has_provider: hasProvider, has_audit: hasAudit } = tables.rows[0] ?? { has_provider: false, has_audit: false }
    if (!hasProvider) {
      await client.query('COMMIT')
      return { providersUpdated: 0, auditLogsUpdated: 0, skipped: true }
    }

    const { rows } = await client.query<{ id: string; api_key_encrypted: string; key_preview: string }>(
      'SELECT id, api_key_encrypted, key_preview FROM provider ORDER BY id FOR UPDATE',
    )

    const providerUpdates: { id: string; safePreview: string }[] = []
    const auditRules: AuditRemediationRule[] = []

    for (const row of rows) {
      const oldPreview = String(row.key_preview)
      let decrypted: string | null = null
      try {
        decrypted = decryptProviderKey(String(row.api_key_encrypted))
      } catch {
        decrypted = null
      }

      if (decrypted !== null) {
        const safePreview = providerKeyPreview(decrypted)
        if (oldPreview !== safePreview) {
          providerUpdates.push({ id: String(row.id), safePreview })
        }
        const unsafeSet = new Set<string>()
        if (oldPreview !== safePreview) unsafeSet.add(oldPreview)
        if (decrypted !== safePreview) unsafeSet.add(decrypted)
        auditRules.push({
          targetId: String(row.id),
          unsafeValues: [...unsafeSet],
          safePreview,
        })
      } else if (oldPreview.length < 4) {
        // 无主密钥或无法解密时，仅对明确属于旧版短明文（长度 < 4）的行掩码为 ****，
        // 绝不覆盖正常 8 位以上密钥的 4 位预览。
        providerUpdates.push({ id: String(row.id), safePreview: '****' })
        auditRules.push({
          targetId: String(row.id),
          unsafeValues: [oldPreview],
          safePreview: '****',
        })
      }
    }

    let providersUpdated = 0
    for (const update of providerUpdates) {
      const res = await client.query(
        'UPDATE provider SET key_preview = $2 WHERE id = $1 AND key_preview IS DISTINCT FROM $2',
        [update.id, update.safePreview],
      )
      providersUpdated += res.rowCount ?? 0
    }

    let auditLogsUpdated = 0
    if (hasAudit && await hasPendingAuditRemediation(client, auditRules)) {
      await client.query('ALTER TABLE admin_audit_log DISABLE TRIGGER admin_audit_log_immutable')
      try {
        for (const rule of auditRules) {
          const res = await client.query(
            `UPDATE admin_audit_log
             SET
               before = CASE
                 WHEN before IS NOT NULL AND jsonb_typeof(before) = 'object' AND jsonb_typeof(before->'keyPreview') = 'string'
                   AND ((before->>'keyPreview') = ANY($2::text[]) OR char_length(before->>'keyPreview') < 4)
                   AND (before->>'keyPreview') IS DISTINCT FROM $3
                 THEN jsonb_set(before, '{keyPreview}', to_jsonb($3::text), false)
                 ELSE before
               END,
               after = CASE
                 WHEN after IS NOT NULL AND jsonb_typeof(after) = 'object' AND jsonb_typeof(after->'keyPreview') = 'string'
                   AND ((after->>'keyPreview') = ANY($2::text[]) OR char_length(after->>'keyPreview') < 4)
                   AND (after->>'keyPreview') IS DISTINCT FROM $3
                 THEN jsonb_set(after, '{keyPreview}', to_jsonb($3::text), false)
                 ELSE after
               END
             WHERE target_type = 'provider'
               AND target_id = $1
               AND (
                 (before IS NOT NULL AND jsonb_typeof(before) = 'object' AND jsonb_typeof(before->'keyPreview') = 'string'
                   AND ((before->>'keyPreview') = ANY($2::text[]) OR char_length(before->>'keyPreview') < 4)
                   AND (before->>'keyPreview') IS DISTINCT FROM $3)
                 OR
                 (after IS NOT NULL AND jsonb_typeof(after) = 'object' AND jsonb_typeof(after->'keyPreview') = 'string'
                   AND ((after->>'keyPreview') = ANY($2::text[]) OR char_length(after->>'keyPreview') < 4)
                   AND (after->>'keyPreview') IS DISTINCT FROM $3)
               )`,
            [rule.targetId, rule.unsafeValues, rule.safePreview],
          )
          auditLogsUpdated += res.rowCount ?? 0
        }

        const fallbackRes = await client.query(
          `UPDATE admin_audit_log
           SET
             before = CASE
               WHEN before IS NOT NULL AND jsonb_typeof(before) = 'object' AND jsonb_typeof(before->'keyPreview') = 'string'
                 AND char_length(before->>'keyPreview') < 4
               THEN jsonb_set(before, '{keyPreview}', to_jsonb('****'::text), false)
               ELSE before
             END,
             after = CASE
               WHEN after IS NOT NULL AND jsonb_typeof(after) = 'object' AND jsonb_typeof(after->'keyPreview') = 'string'
                 AND char_length(after->>'keyPreview') < 4
               THEN jsonb_set(after, '{keyPreview}', to_jsonb('****'::text), false)
               ELSE after
             END
           WHERE ${AUDIT_SHORT_PREVIEW_CONDITION}`,
        )
        auditLogsUpdated += fallbackRes.rowCount ?? 0
      } finally {
        await client.query('ALTER TABLE admin_audit_log ENABLE TRIGGER admin_audit_log_immutable').catch(() => undefined)
      }
    }

    await client.query('COMMIT')
    if (providersUpdated > 0 || auditLogsUpdated > 0) {
      console.info(JSON.stringify({
        event: 'admin.provider.key_preview.remediated',
        providersUpdated,
        auditLogsUpdated,
      }))
    }
    return { providersUpdated, auditLogsUpdated, skipped: false }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
