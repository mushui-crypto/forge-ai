import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { getTokenBoxConfig } from '../../../tokenbox-gateway.mjs'
import { encryptProviderKey, providerKeyPreview, resolveProviderKeyPreview } from './provider-crypto.ts'
import { findActiveRoute, listActiveRoutes } from './provider-repository.ts'
import { invalidateRouteCache } from './route-resolver.ts'
import { PersistenceError, withTransaction } from '../../persistence/postgres.ts'

export const ADMIN_PREFIX = '/api/v1/admin'
export const ADMIN_CAPABILITIES = ['provider.manage', 'route.manage', 'audit.view', 'trace.view'] as const

export class AdminApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryable: boolean
  constructor(status: number, code: string, message: string, retryable = false) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
    this.code = code
    this.retryable = retryable
  }
}

type Role = 'llm' | 'image'
const ROLES: Role[] = ['llm', 'image']

export type ProviderListItem = {
  id: string
  name: string
  baseUrl: string
  keyPreview: string
  keyVersion: number
  enabled: boolean
  createdAt: string
  updatedAt: string
  inUseByRoles: Role[]
}

export type RouteRow = { role: Role; providerId: string; modelId: string; updatedAt: string }
export type EffectiveRoute = { providerId: string | null; modelId: string | null; source: 'route_table' | 'env_fallback' }

export type AdminActor = { actorId: string; ip?: string; userAgent?: string }

function role(value: unknown): Role {
  if (value !== 'llm' && value !== 'image') throw new AdminApiError(422, 'VALIDATION', 'role must be "llm" or "image".')
  return value
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new AdminApiError(422, 'VALIDATION', `${field} is required.`)
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) throw new AdminApiError(422, 'VALIDATION', `${field} must be 1-${max} characters.`)
  return trimmed
}

function optionalText(value: unknown, field: string, max: number): string | undefined {
  return value === undefined ? undefined : text(value, field, max)
}

function httpsUrl(value: unknown): string {
  const baseUrl = text(value, 'baseUrl', 500)
  if (!/^https:\/\/[^\s]+$/i.test(baseUrl)) throw new AdminApiError(422, 'BASE_URL_NOT_HTTPS', 'baseUrl must be an HTTPS URL.')
  return baseUrl
}

function apiKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw new AdminApiError(422, 'VALIDATION', 'apiKey is required (1-4096 characters).')
  return value
}

function enabledFlag(value: unknown): boolean {
  if (value === undefined) return true
  if (typeof value !== 'boolean') throw new AdminApiError(422, 'VALIDATION', 'enabled must be a boolean.')
  return value
}

type AuditRow = {
  actorId: string
  action: string
  targetType: 'provider' | 'model_route'
  targetId: string
  before: unknown
  after: unknown
  result: 'success' | 'failure'
  requestId: string
  ip?: string
  userAgent?: string
}

function insertAudit(client: PoolClient, row: AuditRow): Promise<unknown> {
  return client.query(
    `INSERT INTO admin_audit_log(actor_id, action, target_type, target_id, before, after, result, request_id, ip, user_agent)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [row.actorId, row.action, row.targetType, row.targetId, row.before ?? null, row.after ?? null,
      row.result, row.requestId, row.ip ?? null, row.userAgent ?? null],
  )
}

/** Runs a mutation transaction but rethrows an AdminApiError that withTransaction would otherwise wrap in PersistenceError. */
async function adminTransaction<T>(pool: Pool, work: (context: { client: PoolClient }) => Promise<T>): Promise<T> {
  try {
    return await withTransaction(pool, work)
  } catch (error) {
    const cause = error instanceof PersistenceError ? error.cause : error
    if (cause instanceof AdminApiError) throw cause
    throw error
  }
}

async function rolesForProvider(pool: Pool, providerId: string): Promise<Role[]> {
  const { rows } = await pool.query('SELECT role FROM model_route WHERE provider_id=$1 AND active=true ORDER BY role', [providerId])
  return rows.map(row => role(row.role))
}

function providerDto(row: Record<string, unknown>, inUseByRoles: Role[] = []): ProviderListItem {
  return {
    id: String(row.id),
    name: String(row.name),
    baseUrl: String(row.base_url),
    keyPreview: resolveProviderKeyPreview(row.api_key_encrypted, row.key_preview).preview,
    keyVersion: Number(row.key_version),
    enabled: Boolean(row.enabled),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
    inUseByRoles,
  }
}

export async function listProviders(pool: Pool): Promise<ProviderListItem[]> {
  const { rows } = await pool.query(`
    SELECT p.id, p.name, p.base_url, p.api_key_encrypted, p.key_preview, p.key_version, p.enabled, p.created_at, p.updated_at,
      COALESCE(jsonb_agg(r.role ORDER BY r.role) FILTER (WHERE r.role IS NOT NULL), '[]'::jsonb) AS roles
    FROM provider p LEFT JOIN model_route r ON r.provider_id = p.id AND r.active = true
    GROUP BY p.id ORDER BY p.created_at, p.id`)
  return rows.map(row => {
    const roles = Array.isArray(row.roles) ? (row.roles as unknown[]).filter((r): r is Role => r === 'llm' || r === 'image') : []
    return providerDto(row, roles)
  })
}

export async function createProvider(pool: Pool, actor: AdminActor, body: Record<string, unknown>, requestId: string): Promise<ProviderListItem> {
  const name = text(body.name, 'name', 120)
  const baseUrl = httpsUrl(body.baseUrl)
  const key = apiKey(body.apiKey)
  const enabled = enabledFlag(body.enabled)
  const id = randomUUID()
  const ciphertext = encryptProviderKey(key)
  const preview = providerKeyPreview(key)
  const version = Number(ciphertext.split('.')[0].slice(1))
  const after = { name, baseUrl, keyPreview: preview, keyVersion: version, enabled }
  const created = await adminTransaction(pool, async ({ client }) => {
    const { rows } = await client.query(
      `INSERT INTO provider(id, name, base_url, api_key_encrypted, key_version, key_preview, enabled)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, base_url, api_key_encrypted, key_preview, key_version, enabled, created_at, updated_at`,
      [id, name, baseUrl, ciphertext, version, preview, enabled],
    )
    await insertAudit(client, { actorId: actor.actorId, action: 'provider.create', targetType: 'provider', targetId: id, before: null, after, result: 'success', requestId, ip: actor.ip, userAgent: actor.userAgent })
    return rows[0]
  })
  return providerDto(created)
}

export async function updateProvider(pool: Pool, actor: AdminActor, id: string, body: Record<string, unknown>, requestId: string): Promise<ProviderListItem> {
  if (!/^[a-zA-Z0-9._:-]{1,100}$/.test(id)) throw new AdminApiError(404, 'PROVIDER_NOT_FOUND', 'Provider not found.')
  const name = optionalText(body.name, 'name', 120)
  const baseUrl = body.baseUrl === undefined ? undefined : httpsUrl(body.baseUrl)
  const key = body.apiKey === undefined ? undefined : apiKey(body.apiKey)
  const enabled = body.enabled === undefined ? undefined : (typeof body.enabled === 'boolean' ? body.enabled : (() => { throw new AdminApiError(422, 'VALIDATION', 'enabled must be a boolean.') })())

  const outcome = await adminTransaction(pool, async ({ client }) => {
    const { rows } = await client.query('SELECT id, name, base_url, api_key_encrypted, key_version, key_preview, enabled FROM provider WHERE id=$1 FOR UPDATE', [id])
    if (!rows.length) return { kind: 'not_found' as const }
    const existing = rows[0]
    const existingPreview = resolveProviderKeyPreview(existing.api_key_encrypted, existing.key_preview)
    const before = { name: String(existing.name), baseUrl: String(existing.base_url), keyPreview: existingPreview.preview, keyVersion: Number(existing.key_version), enabled: Boolean(existing.enabled) }
    const nextEnabled = enabled ?? Boolean(existing.enabled)
    if (Boolean(existing.enabled) && !nextEnabled) {
      const inUse = await client.query('SELECT role FROM model_route WHERE provider_id=$1 AND active=true', [id])
      if (inUse.rows.length) {
        await insertAudit(client, { actorId: actor.actorId, action: 'provider.update', targetType: 'provider', targetId: id, before, after: { ...before, enabled: false }, result: 'failure', requestId, ip: actor.ip, userAgent: actor.userAgent })
        return { kind: 'in_use' as const, roles: inUse.rows.map(row => String(row.role)) }
      }
    }
    let ciphertext: string | undefined, preview: string | undefined, version: number | undefined
    if (key !== undefined) {
      ciphertext = encryptProviderKey(key)
      preview = providerKeyPreview(key)
      version = Number(ciphertext.split('.')[0].slice(1))
    }
    const nextName = name ?? String(existing.name)
    const nextBaseUrl = baseUrl ?? String(existing.base_url)
    const nextPreview = preview ?? existingPreview.preview
    const persistedPreview = preview ?? (existingPreview.fromPlaintext ? existingPreview.preview : String(existing.key_preview))
    const nextVersion = version ?? Number(existing.key_version)
    const after = { name: nextName, baseUrl: nextBaseUrl, keyPreview: nextPreview, keyVersion: nextVersion, enabled: nextEnabled }
    const result = await client.query(
      `UPDATE provider SET name=$2, base_url=$3, api_key_encrypted=$4, key_version=$5, key_preview=$6, enabled=$7, updated_at=now()
       WHERE id=$1 RETURNING id, name, base_url, api_key_encrypted, key_preview, key_version, enabled, created_at, updated_at`,
      [id, nextName, nextBaseUrl, ciphertext ?? existing.api_key_encrypted, nextVersion, persistedPreview, nextEnabled],
    )
    await insertAudit(client, { actorId: actor.actorId, action: 'provider.update', targetType: 'provider', targetId: id, before, after, result: 'success', requestId, ip: actor.ip, userAgent: actor.userAgent })
    return { kind: 'updated' as const, row: result.rows[0] }
  })
  if (outcome.kind === 'not_found') throw new AdminApiError(404, 'PROVIDER_NOT_FOUND', 'Provider not found.')
  if (outcome.kind === 'in_use') throw new AdminApiError(409, 'PROVIDER_IN_USE', `Provider is still referenced by active routes: ${outcome.roles.join(', ')}.`)
  invalidateRouteCache()
  return providerDto(outcome.row, await rolesForProvider(pool, id))
}

export async function listRoutes(pool: Pool): Promise<{ routes: RouteRow[]; effective: Record<Role, EffectiveRoute> }> {
  const routes = (await listActiveRoutes(pool)).map(route => ({ role: route.role, providerId: route.providerId, modelId: route.modelId, updatedAt: route.updatedAt }))
  const env = getTokenBoxConfig(process.env)
  const effective = {} as Record<Role, EffectiveRoute>
  for (const r of ROLES) {
    const route = await findActiveRoute(pool, r)
    if (route) effective[r] = { providerId: route.provider.id, modelId: route.route.modelId, source: 'route_table' }
    else {
      const part = r === 'llm' ? env.llm : env.image
      effective[r] = part.configured ? { providerId: 'env', modelId: part.modelId, source: 'env_fallback' } : { providerId: null, modelId: null, source: 'env_fallback' }
    }
  }
  return { routes, effective }
}

export async function setRoute(pool: Pool, actor: AdminActor, roleValue: unknown, body: Record<string, unknown>, requestId: string): Promise<RouteRow> {
  const r = role(roleValue)
  const providerId = text(body.providerId, 'providerId', 100)
  const modelId = text(body.modelId, 'modelId', 200)
  const updated = await adminTransaction(pool, async ({ client }) => {
    const prov = await client.query('SELECT id FROM provider WHERE id=$1 AND enabled=true FOR UPDATE', [providerId])
    if (!prov.rows.length) throw new AdminApiError(400, 'PROVIDER_NOT_FOUND', 'Provider not found or disabled.')
    const existing = await client.query('SELECT role, provider_id, model_id, active FROM model_route WHERE role=$1', [r])
    const before = existing.rows[0]
      ? { role: String(existing.rows[0].role), providerId: String(existing.rows[0].provider_id), modelId: String(existing.rows[0].model_id), active: Boolean(existing.rows[0].active) }
      : null
    const { rows } = await client.query(
      `INSERT INTO model_route(role, provider_id, model_id, active) VALUES($1,$2,$3,true)
       ON CONFLICT (role) DO UPDATE SET provider_id=EXCLUDED.provider_id, model_id=EXCLUDED.model_id, active=true, updated_at=now()
       RETURNING role, provider_id, model_id, active, updated_at`,
      [r, providerId, modelId],
    )
    const after = { role: String(rows[0].role), providerId: String(rows[0].provider_id), modelId: String(rows[0].model_id), active: Boolean(rows[0].active) }
    await insertAudit(client, { actorId: actor.actorId, action: 'route.set', targetType: 'model_route', targetId: r, before, after, result: 'success', requestId, ip: actor.ip, userAgent: actor.userAgent })
    return rows[0]
  })
  invalidateRouteCache(r)
  return { role: r, providerId: String(updated.provider_id), modelId: String(updated.model_id), updatedAt: new Date(String(updated.updated_at)).toISOString() }
}

export type AdminDispatchResult = { status: number; data: unknown }

export async function adminDispatch(pool: Pool, actor: AdminActor, url: URL, method: string, body: Record<string, unknown>, requestId: string): Promise<AdminDispatchResult> {
  try {
    const parts = url.pathname.slice(ADMIN_PREFIX.length).split('/').filter(Boolean).map(part => decodeURIComponent(part))
    if (parts[0] === 'providers') {
      if (method === 'GET' && parts.length === 1) return { status: 200, data: { providers: await listProviders(pool) } }
      if (method === 'POST' && parts.length === 1) return { status: 201, data: { provider: await createProvider(pool, actor, body, requestId) } }
      if (method === 'PATCH' && parts.length === 2) return { status: 200, data: { provider: await updateProvider(pool, actor, parts[1]!, body, requestId) } }
    }
    if (parts[0] === 'model-routes') {
      if (method === 'GET' && parts.length === 1) return { status: 200, data: await listRoutes(pool) }
      if (method === 'PUT' && parts.length === 2) return { status: 200, data: { route: await setRoute(pool, actor, parts[1], body, requestId) } }
    }
    throw new AdminApiError(404, 'NOT_FOUND', 'Admin API route not found.')
  } catch (error) {
    const cause = error instanceof PersistenceError ? error.cause : error
    if (cause instanceof AdminApiError) throw cause
    throw error
  }
}
