import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool, type PoolClient, type QueryResultRow } from 'pg'
import { createWorkflowReviewExportRepositories, type WorkflowReviewExportRepositories } from './domain-repositories.ts'
import { remediateLegacyProviderKeyPreviews } from '../modules/admin/provider-repository.ts'
import type { KeysetCursor } from '../shared/keyset-cursor.ts'

export type PersistenceErrorCode = 'CONFLICT' | 'NOT_FOUND' | 'VALIDATION' | 'UNAVAILABLE' | 'UNSUPPORTED_SCHEMA' | 'INTERNAL'
export type PersistenceErrorStage = 'connection' | 'query' | 'transaction' | 'migration' | 'concurrency'
export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode
  readonly retryable: boolean
  readonly stage: PersistenceErrorStage
  constructor(code: PersistenceErrorCode, message: string, retryable = false, cause?: unknown, stage?: PersistenceErrorStage) { super(message, { cause }); this.code = code; this.retryable = retryable; this.stage = stage ?? (code === 'CONFLICT' ? 'concurrency' : 'query'); this.name = 'PersistenceError' }
}

export type DbExecutor = Pick<PoolClient, 'query'>
export type TransactionContext = { readonly client: PoolClient }

function mapPgError(error: unknown, stage: PersistenceErrorStage = 'query'): PersistenceError {
  if (error instanceof PersistenceError) return error
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (code === '23505' || code === '40001' || code === '40P01') return new PersistenceError('CONFLICT', 'The record changed concurrently or violates a uniqueness rule.', code !== '23505', error, 'concurrency')
  if (code === '23503' || code === '23514' || code === '22P02') return new PersistenceError('VALIDATION', 'The record violates a data constraint.', false, error, stage)
  const disconnected = error instanceof Error && /^(Connection terminated(?: unexpectedly| due to connection timeout)?|Client has encountered a connection error and is not queryable)$/.test(error.message)
  if (disconnected || code.startsWith('08') || code === '57P01' || code === '57014' || code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EPIPE') return new PersistenceError('UNAVAILABLE', 'The database is temporarily unavailable.', true, error, stage)
  return new PersistenceError('INTERNAL', 'The database operation failed.', false, error, stage)
}

export function createPostgresPool(connectionString: string, options: { max?: number; connectionTimeoutMillis?: number; idleTimeoutMillis?: number } = {}): Pool {
  if (!connectionString || !/^postgres(?:ql)?:\/\//i.test(connectionString)) throw new PersistenceError('VALIDATION', 'DATABASE_URL must be a PostgreSQL connection URL.')
  const pool = new Pool({ connectionString, max: options.max ?? 8, connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000, idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000, application_name: 'forge-ai-p085b' })
  // pg removes broken idle clients; consuming this event keeps an outage from
  // becoming an uncaught exception. Log only a safe classification, never SQL/URLs.
  const reportConnectionError = (error: Error) => {
    const mapped = mapPgError(error, 'connection')
    console.error(JSON.stringify({ event: 'postgres.pool.error', code: mapped.code, stage: mapped.stage, retryable: mapped.retryable }))
  }
  pool.on('error', reportConnectionError)
  // Checked-out clients also emit errors between queries during an outage.
  pool.on('connect', client => { client.on('error', reportConnectionError) })
  return pool
}

export async function withTransaction<T>(pool: Pool, work: (context: TransactionContext) => Promise<T>): Promise<T> {
  let client: PoolClient | undefined
  let stage: PersistenceErrorStage = 'transaction'
  try {
    try { client = await pool.connect() } catch (error) { throw mapPgError(error, 'connection') }
    await client.query('BEGIN')
    stage = 'query'
    const result = await work({ client })
    stage = 'transaction'
    await client.query('COMMIT')
    return result
  } catch (error) {
    if (client) try { await client.query('ROLLBACK') } catch { /* preserve the initiating error */ }
    throw mapPgError(error, stage)
  } finally { client?.release() }
}

export async function migratePostgres(pool: Pool): Promise<void> {
  let client: PoolClient | undefined
  try {
    try { client = await pool.connect() } catch (error) { throw mapPgError(error, 'connection') }
    await client.query('SELECT pg_advisory_lock($1)', [851005])
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())')
    const migrationDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
    const files = (await readdir(migrationDir)).filter(name => /^\d+_.+\.sql$/.test(name)).sort()
    for (const name of files) {
      const sql = await readFile(path.join(migrationDir, name), 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex')
      const previous = await client.query<{ checksum: string }>('SELECT checksum FROM schema_migrations WHERE version = $1', [name])
      if (previous.rowCount) {
        if (previous.rows[0]?.checksum !== checksum) throw new PersistenceError('INTERNAL', `Applied migration ${name} has changed; add a new migration instead.`)
        continue
      }
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)', [name, checksum])
        await client.query('COMMIT')
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve the initiating migration error */ }
        throw error
      }
    }
  } catch (error) { throw mapPgError(error, 'migration') }
  finally {
    if (client) {
      try { await client.query('SELECT pg_advisory_unlock($1)', [851005]) } catch { /* connection may already be lost */ }
      client.release()
    }
  }
  await remediateLegacyProviderKeyPreviews(pool).catch(error => {
    console.warn(JSON.stringify({
      event: 'admin.provider.key_preview.remediate_error',
      errorType: error instanceof Error ? error.name : 'UnknownError',
    }))
  })
}

async function saveRevision<T extends QueryResultRow>(executor: DbExecutor, table: string, projectId: string, id: string, expectedRevision: number | null, payload: Record<string, unknown>, columns: Record<string, unknown> = {}): Promise<T> {
  if (!/^[a-z_]+$/.test(table)) throw new PersistenceError('INTERNAL', 'Invalid repository table.')
  const revision = typeof payload.revision === 'number' ? payload.revision : 0
  if (expectedRevision === null) {
    const keys = ['id', 'project_id', 'revision', ...Object.keys(columns), 'payload']
    const values = [id, projectId, revision, ...Object.values(columns), payload]
    const placeholders = values.map((_, index) => `$${index + 1}`).join(', ')
    const result = await executor.query<T>(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`, values)
    return result.rows[0]!
  }
  const updates = Object.entries(columns).map(([key], index) => `${key} = $${index + 4}`)
  const values = [id, projectId, expectedRevision, ...Object.values(columns), revision, payload]
  const setColumns = [...updates, `revision = $${values.length - 1}`, `payload = $${values.length}`].join(', ')
  const result = await executor.query<T>(`UPDATE ${table} SET ${setColumns} WHERE id = $1 AND project_id = $2 AND revision = $3 RETURNING *`, values)
  if (!result.rowCount) {
    const exists = await executor.query('SELECT 1 FROM ' + table + ' WHERE id = $1 AND project_id = $2', [id, projectId])
    if (!exists.rowCount) throw new PersistenceError('NOT_FOUND', 'Record not found in this project.')
    throw new PersistenceError('CONFLICT', 'Revision conflict; reload the latest record before retrying.')
  }
  return result.rows[0]!
}

export type JsonRecord = Record<string, unknown>
function mappedExecutor(raw: DbExecutor, stage: PersistenceErrorStage): DbExecutor {
  const query = (async (...args: unknown[]) => {
    try { return await Reflect.apply(raw.query, raw, args) }
    catch (error) { throw mapPgError(error, stage) }
  }) as DbExecutor['query']
  return { query }
}

export interface PostgresRepositorySet {
  transaction<T>(work: (repositories: PostgresRepositorySet) => Promise<T>): Promise<T>
  projects: { save(record: JsonRecord, expectedRevision?: number | null): Promise<QueryResultRow>; get(id: string): Promise<QueryResultRow | null>; getScoped(projectId: string, id: string): Promise<QueryResultRow | null> }
  gameSpecifications: { get(projectId:string,id:string):Promise<QueryResultRow|null> }
  contexts: { save(projectId: string, record: JsonRecord): Promise<QueryResultRow>; get(projectId: string, id: string): Promise<QueryResultRow | null> }
  canvases: { getOrCreateDocument(projectId: string, record: JsonRecord): Promise<QueryResultRow>; apply(projectId: string, document: JsonRecord, objects: JsonRecord[], deleteIds: string[], expectedRevision: number): Promise<QueryResultRow>; listDocuments(projectId: string): Promise<QueryResultRow[]>; saveObject(projectId: string, record: JsonRecord): Promise<QueryResultRow>; getDocument(projectId: string, id: string): Promise<QueryResultRow | null>; listObjects(projectId: string, documentId: string): Promise<QueryResultRow[]> }
  assets: { save(projectId: string, record: JsonRecord, expectedRevision?: number | null): Promise<QueryResultRow>; saveVersion(projectId: string, record: JsonRecord): Promise<QueryResultRow>; get(projectId: string, id: string): Promise<QueryResultRow | null>; list(projectId: string): Promise<QueryResultRow[]>; listVersions(projectId: string, assetId: string): Promise<QueryResultRow[]>; listActivePage(projectId: string, after: KeysetCursor | null, limit: number, query?: string): Promise<QueryResultRow[]>; listWorkspacePage(userId: string, projectId: string | null, after: KeysetCursor | null, limit: number, query?: string): Promise<QueryResultRow[]>; listRecentWorkspace(userId: string, limit: number): Promise<QueryResultRow[]>; listVersionMaterials(projectId: string, assetId: string): Promise<QueryResultRow[]>; summarize(projectId: string, limit: number): Promise<{items: QueryResultRow[]; totalCount: number; typeCounts: Record<string, number>}>; preservePermanentDelete(projectId: string, assetId: string, tombstoneId: string): Promise<QueryResultRow> }
  assetSpecifications: { save(projectId:string,record:JsonRecord):Promise<QueryResultRow>; get(projectId:string,assetId:string):Promise<QueryResultRow|null> }
  tasks: { save(projectId: string, record: JsonRecord): Promise<QueryResultRow>; saveRun(projectId: string, record: JsonRecord): Promise<QueryResultRow>; list(projectId: string): Promise<QueryResultRow[]>; get(projectId: string, id: string): Promise<QueryResultRow | null>; getRun(projectId: string, id: string): Promise<QueryResultRow | null>; listRuns(projectId: string, taskId: string): Promise<QueryResultRow[]> }
  agentPlans: { save(projectId:string,record:JsonRecord):Promise<QueryResultRow>; get(projectId:string,taskId:string):Promise<QueryResultRow|null> }
  agentPlanDetails: { save(projectId:string,taskId:string,revision:number,record:JsonRecord):Promise<QueryResultRow>; get(projectId:string,taskId:string,revision:number):Promise<QueryResultRow|null> }
  agentRunDetails: { save(projectId:string,taskId:string,runId:string,record:JsonRecord):Promise<QueryResultRow>; get(projectId:string,runId:string):Promise<QueryResultRow|null> }
  invocations: { save(projectId: string, record: JsonRecord): Promise<QueryResultRow>; listByTask(projectId: string, taskId: string): Promise<QueryResultRow[]> }
  materials: { saveMetadata(projectId: string, record: JsonRecord): Promise<QueryResultRow>; saveReference(projectId: string, record: JsonRecord): Promise<QueryResultRow>; getMetadata(projectId: string, materialId: string): Promise<QueryResultRow | null> }
  journal: { recordReceipt(projectId: string | null, record: JsonRecord): Promise<{ replayed: boolean; row: QueryResultRow }>; findReceipt(projectId: string, service: string, operationName: string, idempotencyKey: string): Promise<QueryResultRow | null>; prepare(projectId: string | null, record: JsonRecord): Promise<QueryResultRow | null> }
  workflows: WorkflowReviewExportRepositories['workflows']
  reviews: WorkflowReviewExportRepositories['reviews']
  exports: WorkflowReviewExportRepositories['exports']
}
export function createPostgresRepositories(pool: Pool, transaction?: TransactionContext): PostgresRepositorySet {
  const executor = mappedExecutor(transaction?.client ?? pool, 'query')
  const atomic = <T>(work: (tx: DbExecutor) => Promise<T>): Promise<T> => transaction ? work(executor) : withTransaction(pool, tx => work(mappedExecutor(tx.client, 'query')))
  const domainRepositories = createWorkflowReviewExportRepositories({ executor, atomic, raise: (code, message) => { throw new PersistenceError(code, message) } })
  const scoped = async <T extends QueryResultRow>(table: string, projectId: string, id: string): Promise<T | null> => {
    const result = await executor.query<T>(`SELECT * FROM ${table} WHERE project_id = $1 AND id = $2`, [projectId, id])
    return result.rows[0] ?? null
  }
  return {
    ...domainRepositories,
    transaction: <T>(work: (repositories: PostgresRepositorySet) => Promise<T>) => {
      if (transaction) throw new PersistenceError('INTERNAL', 'Nested database transactions are not supported.')
      return withTransaction(pool, tx => work(createPostgresRepositories(pool, tx)))
    },
    projects: {
      save: async (record: JsonRecord, expectedRevision: number | null = null) => {
        const result = expectedRevision === null
          ? await executor.query('INSERT INTO projects(id,name,current_context_id,current_game_spec_id,revision,created_at,updated_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [record.id, record.name ?? '', record.currentContextId ?? '', record.currentGameSpecId ?? null, record.revision ?? 0, record.createdAt, record.updatedAt, record])
          : await executor.query('UPDATE projects SET name=$3,current_context_id=$4,current_game_spec_id=$5,revision=$6,updated_at=$7,payload=$8 WHERE id=$1 AND revision=$2 RETURNING *', [record.id, expectedRevision, record.name ?? '', record.currentContextId ?? '', record.currentGameSpecId ?? null, record.revision, record.updatedAt, record])
        if (!result.rowCount && expectedRevision !== null) {
          const exists = await executor.query('SELECT 1 FROM projects WHERE id=$1', [record.id])
          throw new PersistenceError(exists.rowCount ? 'CONFLICT' : 'NOT_FOUND', exists.rowCount ? 'Revision conflict; reload the latest record before retrying.' : 'Record not found.')
        }
        return result.rows[0]
      },
      get: (id: string) => executor.query('SELECT * FROM projects WHERE id = $1', [id]).then(result => result.rows[0] ?? null),
      getScoped: (projectId: string, id: string) => executor.query('SELECT * FROM projects WHERE id=$1 AND id=$2', [projectId,id]).then(result => result.rows[0] ?? null),
    },
    gameSpecifications:{get:(projectId:string,id:string)=>executor.query('SELECT * FROM game_specifications WHERE project_id=$1 AND id=$2',[projectId,id]).then(r=>r.rows[0]??null)},
    contexts: {
      save: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO project_contexts(id,project_id,revision,created_at,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload WHERE project_contexts.project_id=EXCLUDED.project_id RETURNING *', [record.id, projectId, record.revision ?? 0, record.createdAt, record]).then(r => r.rows[0]),
      get: (projectId: string, id: string) => scoped('project_contexts', projectId, id),
    },
    canvases: {
      getOrCreateDocument: (projectId, record) => atomic(async tx => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('project-canvas:' || $1::text, 0))", [projectId])
        const existing = await tx.query('SELECT * FROM canvas_documents WHERE project_id=$1 ORDER BY created_at,id LIMIT 1', [projectId])
        if (existing.rows[0]) return existing.rows[0]
        const created = await tx.query('INSERT INTO canvas_documents(id,project_id,revision,created_at,updated_at,payload) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [record.id, projectId, record.revision, record.createdAt, record.updatedAt, record])
        return created.rows[0]!
      }),
      apply: (projectId, document, objects, deleteIds, expectedRevision) => atomic(async tx => {
        const current = await tx.query<{ revision: number; payload: JsonRecord }>('SELECT revision,payload FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE', [projectId, document.id])
        if (!current.rowCount) throw new PersistenceError('NOT_FOUND', 'Canvas document not found in this project.')
        if (current.rows[0]!.revision !== expectedRevision || document.revision !== expectedRevision + 1) throw new PersistenceError('CONFLICT', 'Canvas revision conflict.')
        const objectIds = Array.isArray(document.objectIds) ? document.objectIds : []
        if (document.projectId !== projectId || !Array.isArray(document.objectIds) || new Set(objectIds).size !== objectIds.length || objectIds.length !== objects.length || objects.some(object => object.projectId !== projectId || object.documentId !== document.id || !objectIds.includes(String(object.id))) || new Set(objects.map(object => object.id)).size !== objects.length || new Set(deleteIds).size !== deleteIds.length) throw new PersistenceError('VALIDATION', 'Canvas document and objects are invalid.')
        const existing = await tx.query<{ id: string }>('SELECT id FROM canvas_objects WHERE project_id=$1 AND document_id=$2', [projectId, document.id])
        const existingIds = new Set(existing.rows.map(row => row.id))
        if (deleteIds.some(id => !existingIds.has(id)) || objects.some(object => !existingIds.has(String(object.id)) && deleteIds.includes(String(object.id)))) throw new PersistenceError('NOT_FOUND', 'Canvas object not found in this project.')
        for (const object of objects) {
          const references = Array.isArray(object.references) ? object.references as JsonRecord[] : []
          for (const reference of references) {
            if (reference.assetId && !(await tx.query('SELECT 1 FROM assets WHERE project_id=$1 AND id=$2', [projectId, reference.assetId])).rowCount) throw new PersistenceError('VALIDATION', 'Canvas references an Asset outside this project.')
            if (reference.versionId && !(await tx.query('SELECT 1 FROM asset_versions WHERE project_id=$1 AND id=$2 AND asset_id=$3', [projectId, reference.versionId, reference.assetId])).rowCount) throw new PersistenceError('VALIDATION', 'Canvas references an AssetVersion outside this Asset and project.')
            if (reference.objectId && reference.objectId !== object.id && !document.objectIds.includes(String(reference.objectId))) throw new PersistenceError('VALIDATION', 'Canvas references an Object outside this document.')
          }
        }
        if (deleteIds.length) await tx.query('DELETE FROM canvas_objects WHERE project_id=$1 AND document_id=$2 AND id=ANY($3::text[])', [projectId, document.id, deleteIds])
        for (const object of objects) {
          const savedObject=await tx.query('INSERT INTO canvas_objects(id,project_id,document_id,revision,source_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,source_snapshot=EXCLUDED.source_snapshot,payload=EXCLUDED.payload WHERE canvas_objects.project_id=EXCLUDED.project_id AND canvas_objects.document_id=EXCLUDED.document_id RETURNING id', [object.id, projectId, document.id, object.revision ?? 1, object.source ?? {}, object])
          if(!savedObject.rowCount)throw new PersistenceError('NOT_FOUND','Canvas object not found in this project.')
        }
        const saved = await tx.query('UPDATE canvas_documents SET revision=$4,updated_at=$5,payload=$6 WHERE project_id=$1 AND id=$2 AND revision=$3 RETURNING *', [projectId, document.id, expectedRevision, document.revision, document.updatedAt, document])
        if (!saved.rowCount) throw new PersistenceError('CONFLICT', 'Canvas revision conflict.')
        return saved.rows[0]!
      }),
      listDocuments: projectId => executor.query('SELECT * FROM canvas_documents WHERE project_id=$1 ORDER BY created_at,id LIMIT 1', [projectId]).then(r => r.rows),
      saveObject: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO canvas_objects(id,project_id,document_id,revision,source_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,source_snapshot=EXCLUDED.source_snapshot,payload=EXCLUDED.payload WHERE canvas_objects.project_id=EXCLUDED.project_id RETURNING *', [record.id, projectId, record.documentId, record.revision ?? 0, record.source ?? {}, record]).then(r => r.rows[0]),
      getDocument: (projectId: string, id: string) => scoped('canvas_documents', projectId, id),
      listObjects: (projectId: string, documentId: string) => executor.query('SELECT * FROM canvas_objects WHERE project_id=$1 AND document_id=$2 ORDER BY id', [projectId, documentId]).then(r => r.rows),
    },
    assets: {
      save: (projectId: string, record: JsonRecord, expectedRevision: number | null = null) => saveRevision(executor, 'assets', projectId, String(record.id), expectedRevision, record, { name: String(record.name ?? ''), current_version_id: record.currentVersionId ?? null, deleted_at: record.deletedAt ?? null, created_at: record.createdAt, updated_at: record.updatedAt }),
      saveVersion: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO asset_versions(id,project_id,asset_id,version_number,parent_version_id,restored_from_version_id,created_at,specification_snapshot,material_ref,actual_metadata,source_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(id) DO NOTHING RETURNING *', [record.id, projectId, record.assetId, record.versionNumber, record.parentVersionId ?? null, record.restoredFromVersionId ?? null, record.createdAt, record.specificationSnapshot, record.material, record.actualMetadata, record.source ?? {}, record]).then(r => { if (!r.rowCount) throw new PersistenceError('CONFLICT', 'Asset version already exists.'); return r.rows[0] }),
      get: (projectId: string, id: string) => scoped('assets', projectId, id),
      list: projectId => executor.query('SELECT * FROM assets WHERE project_id=$1 ORDER BY updated_at DESC,id LIMIT 50', [projectId]).then(r => r.rows),
      listActivePage: (projectId, after, limit, query = '') => executor.query(
        `SELECT a.payload, a.updated_at AS sort_at, v.material_ref,
          v.material_ref->>'id' AS material_id, v.material_ref->>'mediaType' AS material_media_type,
          v.material_ref->'mock'='true'::jsonb AS material_mock
        FROM assets a LEFT JOIN asset_versions v ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id
        WHERE a.project_id=$1 AND a.deleted_at IS NULL
          AND ($2::timestamptz IS NULL OR (a.updated_at,a.id)<($2::timestamptz,$3::text))
          AND ($4::text='' OR strpos(lower(a.name),lower($4))>0)
        ORDER BY a.updated_at DESC,a.id DESC LIMIT $5`,
        [projectId, after?.sortAt ?? null, after?.id ?? null, query, limit + 1],
      ).then(result => result.rows),
      listWorkspacePage: (userId, projectId, after, limit, query = '') => executor.query(
        `SELECT a.payload, a.project_id, a.updated_at AS sort_at, v.material_ref,
          v.material_ref->>'id' AS material_id, v.material_ref->>'mediaType' AS material_media_type,
          v.material_ref->'mock'='true'::jsonb AS material_mock
        FROM assets a
        JOIN projects p ON p.id=a.project_id
        JOIN project_memberships m ON m.project_id=p.id AND m.user_id=$1 AND m.status='active'
        LEFT JOIN asset_versions v ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id
        WHERE a.deleted_at IS NULL AND NOT (p.payload ? 'deletion') AND NOT (p.payload ? 'canvasDraftOwnerId')
          AND ($2::text IS NULL OR a.project_id=$2)
          AND ($3::timestamptz IS NULL OR (a.updated_at,a.id)<($3::timestamptz,$4::text))
          AND ($5::text='' OR strpos(lower(a.name),lower($5))>0)
        ORDER BY a.updated_at DESC,a.id DESC LIMIT $6`,
        [userId, projectId, after?.sortAt ?? null, after?.id ?? null, query, limit + 1],
      ).then(result => result.rows),
      listRecentWorkspace: (userId, limit) => executor.query(
        `SELECT jsonb_build_object('id',a.id,'projectId',a.project_id,'name',a.name,'type',a.payload->'type',
            'tags',coalesce(a.payload->'tags','[]'::jsonb),'currentVersionId',a.current_version_id,'updatedAt',a.updated_at) AS payload,
          a.project_id, a.updated_at AS sort_at, v.material_ref,
          v.material_ref->>'id' AS material_id, v.material_ref->>'mediaType' AS material_media_type,
          v.material_ref->'mock'='true'::jsonb AS material_mock
        FROM assets a
        JOIN projects p ON p.id=a.project_id
        JOIN project_memberships m ON m.project_id=p.id AND m.user_id=$1 AND m.status='active'
        LEFT JOIN asset_versions v ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id
        WHERE a.deleted_at IS NULL AND NOT (p.payload ? 'deletion') AND NOT (p.payload ? 'canvasDraftOwnerId')
        ORDER BY a.updated_at DESC,a.id DESC LIMIT $2`,
        [userId, limit],
      ).then(result => result.rows),
      listVersionMaterials: (projectId, assetId) => executor.query(
        `SELECT avm.version_id, avm.snapshot, avm.material_id, avm.created_at
        FROM asset_versions av JOIN asset_version_materials avm
          ON avm.project_id=av.project_id AND avm.version_id=av.id
        WHERE av.project_id=$1 AND av.asset_id=$2
        ORDER BY av.version_number, avm.created_at, avm.id`,
        [projectId, assetId],
      ).then(result => result.rows),
      summarize: async (projectId, limit) => {
        const [items, total, types] = await Promise.all([
          executor.query(
            `SELECT jsonb_build_object('id',a.id,'projectId',a.project_id,'name',a.name,'type',a.payload->'type',
                'tags',coalesce(a.payload->'tags','[]'::jsonb),'revision',a.revision,'currentVersionId',a.current_version_id,
                'updatedAt',a.updated_at) AS payload, a.updated_at AS sort_at FROM assets a
            WHERE a.project_id=$1 AND a.deleted_at IS NULL
            ORDER BY a.updated_at DESC,a.id DESC LIMIT $2`, [projectId, limit],
          ),
          executor.query<{count: string}>('SELECT count(*)::text AS count FROM assets WHERE project_id=$1 AND deleted_at IS NULL', [projectId]),
          executor.query<{type: string; count: string}>(
            `WITH classified AS (
              SELECT CASE
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:audio' THEN 'audio'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:motion' THEN 'motion'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:text' THEN 'text'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:icons' THEN 'icons'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:components' THEN 'components'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:screens' THEN 'screens'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:graphics' THEN 'graphics'
                WHEN coalesce(a.payload->'tags','[]'::jsonb) ? 'category:other' THEN 'other'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '(^|[^a-z])(audio|sfx|music)([^a-z]|$)|^audio/|音效|音频|配乐|\\.(mp3|wav|ogg)$' THEN 'audio'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '(^|[^a-z])(animation|motion|video|vfx|lottie)([^a-z]|$)|^video/|动效|动画|特效|视频|\\.(mp4|mov|gif|lottie)$' THEN 'motion'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '(^|[^a-z])(font|typography|text|localization)([^a-z]|$)|^font/|^text/plain$|字体|文案|本地化|\\.(txt|ttf|otf|woff2?)$' THEN 'text'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '图标|徽章|(^|[^a-z])(icon|icons|badge|badges|glyph|glyphs)([^a-z]|$)' THEN 'icons'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '组件|按钮|进度条|滑块|控件|(^|[^a-z])(component|components|widget|widgets|button|buttons|slider|sliders|progress[ _]bar)([^a-z]|$)' THEN 'components'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '界面|主菜单|暂停菜单|背包页|(^|[^a-z])(hud|screen|screens|menu|menus|layout)([^a-z]|$)|\\.(uxml|uss|tscn)$' THEN 'screens'
                WHEN lower(concat_ws(' ',a.name,a.payload->>'type',a.payload->'tags',v.material_ref->>'mediaType')) ~ '插画|背景|贴图|^image/|(^|[^a-z])(image|sprite|illustration|texture|background)([^a-z]|$)|\\.(png|jpe?g|webp|svg|psd)$' THEN 'graphics'
                ELSE 'other' END AS type
              FROM assets a LEFT JOIN asset_versions v
                ON v.project_id=a.project_id AND v.asset_id=a.id AND v.id=a.current_version_id
              WHERE a.project_id=$1 AND a.deleted_at IS NULL
            ) SELECT type,count(*)::text AS count FROM classified GROUP BY type`, [projectId],
          ),
        ])
        return {items: items.rows, totalCount: Number(total.rows[0]?.count ?? 0), typeCounts: Object.fromEntries(types.rows.map(row => [row.type, Number(row.count)]))}
      },
      listVersions: (projectId: string, assetId: string) => executor.query('SELECT * FROM asset_versions WHERE project_id=$1 AND asset_id=$2 ORDER BY version_number', [projectId, assetId]).then(r => r.rows),
      preservePermanentDelete: async (projectId: string, assetId: string, tombstoneId: string) => {
        const result = await executor.query('INSERT INTO asset_history_tombstones(id,project_id,asset_id,deleted_at,version_snapshots,payload) SELECT $3::text,$1::text,$2::text,now(),coalesce(jsonb_agg(payload ORDER BY version_number),\'[]\'::jsonb),jsonb_build_object(\'assetId\',$2::text) FROM asset_versions WHERE project_id=$1::text AND asset_id=$2::text RETURNING *', [projectId, assetId, tombstoneId])
        await executor.query('DELETE FROM assets WHERE project_id=$1 AND id=$2', [projectId, assetId])
        return result.rows[0]
      },
    },
    assetSpecifications: {
      save:(projectId:string,record:JsonRecord)=>executor.query('INSERT INTO asset_specifications(id,project_id,asset_id,revision,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload WHERE asset_specifications.project_id=EXCLUDED.project_id AND asset_specifications.asset_id=EXCLUDED.asset_id RETURNING *',[record.id,projectId,record.assetId,record.revision??1,record]).then(r=>r.rows[0]),
      get:(projectId:string,assetId:string)=>executor.query('SELECT * FROM asset_specifications WHERE project_id=$1 AND asset_id=$2 ORDER BY revision DESC LIMIT 1',[projectId,assetId]).then(r=>r.rows[0]??null),
    },
    tasks: {
      save: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO tasks(id,project_id,revision,created_at,updated_at,creation_context_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,updated_at=EXCLUDED.updated_at,payload=EXCLUDED.payload WHERE tasks.project_id=EXCLUDED.project_id RETURNING *', [record.id, projectId, record.revision ?? 0, record.createdAt, record.updatedAt, record.creationContextSnapshot ?? {}, record]).then(r => r.rows[0]),
      saveRun: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO task_runs(id,project_id,task_id,run_number,status,created_at,completed_at,plan_snapshot,context_snapshot,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,completed_at=EXCLUDED.completed_at,payload=EXCLUDED.payload WHERE task_runs.project_id=EXCLUDED.project_id RETURNING *', [record.id, projectId, record.taskId, record.runNumber, record.status, record.createdAt, record.completedAt ?? null, record.planSnapshot, record.contextSnapshot, record]).then(r => r.rows[0]),
      list: projectId => executor.query('SELECT * FROM tasks WHERE project_id=$1 ORDER BY updated_at DESC,id LIMIT 50', [projectId]).then(r => r.rows),
      get: (projectId, id) => scoped('tasks', projectId, id),
      getRun: (projectId, id) => scoped('task_runs', projectId, id),
      listRuns: (projectId, taskId) => executor.query('SELECT * FROM task_runs WHERE project_id=$1 AND task_id=$2 ORDER BY run_number DESC', [projectId, taskId]).then(r => r.rows),
    },
    agentPlans: {
      save:(projectId:string,record:JsonRecord)=>executor.query('INSERT INTO agent_plans(id,project_id,task_id,revision,created_at,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload WHERE agent_plans.project_id=EXCLUDED.project_id AND agent_plans.task_id=EXCLUDED.task_id RETURNING *',[record.id,projectId,record.taskId,record.revision??0,record.createdAt,record]).then(r=>r.rows[0]),
      get:(projectId:string,taskId:string)=>executor.query('SELECT * FROM agent_plans WHERE project_id=$1 AND task_id=$2 ORDER BY revision DESC LIMIT 1',[projectId,taskId]).then(r=>r.rows[0]??null),
    },
    agentPlanDetails: {
      save:(projectId:string,taskId:string,revision:number,record:JsonRecord)=>executor.query('INSERT INTO agent_plan_details(id,project_id,task_id,plan_revision,plan_key,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(project_id,task_id,plan_revision) DO UPDATE SET plan_key=EXCLUDED.plan_key,payload=EXCLUDED.payload WHERE agent_plan_details.project_id=EXCLUDED.project_id RETURNING *',[record.id,projectId,taskId,revision,record.planKey,record]).then(r=>r.rows[0]),
      get:(projectId:string,taskId:string,revision:number)=>executor.query('SELECT * FROM agent_plan_details WHERE project_id=$1 AND task_id=$2 AND plan_revision=$3',[projectId,taskId,revision]).then(r=>r.rows[0]??null),
    },
    agentRunDetails: {
      save:(projectId:string,taskId:string,runId:string,record:JsonRecord)=>executor.query('INSERT INTO agent_run_details(task_run_id,project_id,task_id,payload) VALUES($1,$2,$3,$4) ON CONFLICT(task_run_id) DO UPDATE SET payload=EXCLUDED.payload WHERE agent_run_details.project_id=EXCLUDED.project_id AND agent_run_details.task_id=EXCLUDED.task_id RETURNING *',[runId,projectId,taskId,record]).then(r=>r.rows[0]),
      get:(projectId:string,runId:string)=>executor.query('SELECT * FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2',[projectId,runId]).then(r=>r.rows[0]??null),
    },
    invocations: {
      save: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO agent_invocations(id,project_id,task_id,task_run_id,kind,status,started_at,completed_at,provider,provider_id,model,usage,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,completed_at=EXCLUDED.completed_at,provider_id=EXCLUDED.provider_id,model=EXCLUDED.model,usage=EXCLUDED.usage,payload=EXCLUDED.payload WHERE agent_invocations.project_id=EXCLUDED.project_id RETURNING *', [record.id, projectId, record.taskId, record.taskRunId ?? null, record.kind, record.status, record.startedAt, record.completedAt ?? null, record.provider ?? null, record.providerId ?? null, record.model ?? null, record.usage ?? null, record]).then(r => r.rows[0]),
      listByTask: (projectId: string, taskId: string) => executor.query('SELECT * FROM agent_invocations WHERE project_id=$1 AND task_id=$2 ORDER BY started_at', [projectId, taskId]).then(r => r.rows),
    },
    materials: {
      saveMetadata: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO material_metadata(id,project_id,material_id,uri,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET uri=EXCLUDED.uri,sha256=EXCLUDED.sha256,size_bytes=EXCLUDED.size_bytes,payload=EXCLUDED.payload WHERE material_metadata.project_id=EXCLUDED.project_id RETURNING *', [record.materialId, projectId, record.uri, record.sha256 ?? null, record.sizeBytes ?? null, record]).then(r => r.rows[0]),
      saveReference: (projectId: string, record: JsonRecord) => executor.query('INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload WHERE material_references.project_id=EXCLUDED.project_id RETURNING *', [record.id, projectId, record.materialId, record.ownerType, record.ownerId, record]).then(r => r.rows[0]),
      getMetadata: (projectId, materialId) => executor.query('SELECT * FROM material_metadata WHERE project_id=$1 AND material_id=$2', [projectId, materialId]).then(r => r.rows[0] ?? null),
    },
    journal: {
      recordReceipt: async (projectId: string | null, record: JsonRecord) => {
        const result = await executor.query('INSERT INTO command_receipts(id,project_id,scope_kind,service,operation_name,idempotency_key,payload_hash,result_snapshot,committed_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING *', [record.id, projectId, projectId === null ? 'global' : 'project', record.service, record.operationName, record.idempotencyKey, record.payloadHash, record.resultSnapshot, record.committedAt, record])
        if (result.rowCount) return { replayed: false, row: result.rows[0] }
        const existing = await executor.query('SELECT * FROM command_receipts WHERE project_id IS NOT DISTINCT FROM $1 AND service=$2 AND operation_name=$3 AND idempotency_key=$4', [projectId, record.service, record.operationName, record.idempotencyKey])
        if (!existing.rowCount) throw new PersistenceError('CONFLICT', 'Receipt ID is already used by another operation.')
        if (existing.rows[0].payload_hash !== record.payloadHash) throw new PersistenceError('CONFLICT', 'Idempotency key was already used with a different payload.')
        return { replayed: true, row: existing.rows[0] }
      },
      findReceipt: (projectId, service, operationName, idempotencyKey) => executor.query('SELECT * FROM command_receipts WHERE project_id=$1 AND service=$2 AND operation_name=$3 AND idempotency_key=$4', [projectId,service,operationName,idempotencyKey]).then(result => result.rows[0] ?? null),
      prepare: async (projectId: string | null, record: JsonRecord) => {
        const inserted = await executor.query('INSERT INTO operation_journal(id,project_id,scope_kind,service,operation_name,idempotency_key,payload_hash,state,created_at,updated_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING *', [record.id, projectId, projectId === null ? 'global' : 'project', record.service, record.operationName, record.idempotencyKey, record.payloadHash, record.state ?? 'prepared', record.createdAt, record.updatedAt ?? record.createdAt, record])
        if (inserted.rowCount) return inserted.rows[0]
        const existing = await executor.query('SELECT * FROM operation_journal WHERE project_id IS NOT DISTINCT FROM $1 AND service=$2 AND operation_name=$3 AND idempotency_key=$4', [projectId, record.service, record.operationName, record.idempotencyKey])
        if (!existing.rowCount || existing.rows[0].payload_hash !== record.payloadHash) throw new PersistenceError('CONFLICT', 'Operation journal key was already used with a different operation.')
        return existing.rows[0]
      },
    },
  }
}
