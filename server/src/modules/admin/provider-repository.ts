import type { Pool } from 'pg'
import { getTokenBoxConfig } from '../../../tokenbox-gateway.mjs'
import { encryptProviderKey, providerKeyPreview, ProviderCryptoError, resolveProviderKeyPreview } from './provider-crypto.ts'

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
