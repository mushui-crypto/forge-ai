import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* caller may provide isolated DATABASE_URL_TEST */ }
const connectionString = process.env.DATABASE_URL_TEST

test('058_admin_providers & 059_agent_invocation_provider_id migrations: tables, append-only audit log, idempotency, ledger', { skip: !connectionString }, async t => {
  const pool = createPostgresPool(connectionString, { max: 2 })
  t.after(() => pool.end())

  await migratePostgres(pool)

  const tables = await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('provider','model_route','admin_audit_log') ORDER BY table_name",
  )
  assert.deepEqual(tables.rows.map(row => row.table_name), ['admin_audit_log', 'model_route', 'provider'])

  const indexes = await pool.query(
    "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'admin_audit_log' ORDER BY indexname",
  )
  const indexNames = indexes.rows.map(row => row.indexname)
  for (const expected of ['admin_audit_log_actor_time_idx', 'admin_audit_log_target_time_idx', 'admin_audit_log_time_idx']) {
    assert.ok(indexNames.includes(expected), `missing index ${expected}`)
  }

  await pool.query(
    "INSERT INTO admin_audit_log(actor_id, action, target_type, target_id, result, request_id) VALUES ('tester', 'provider.create', 'provider', 'p1', 'success', 'req-1')",
  )
  await assert.rejects(
    () => pool.query("UPDATE admin_audit_log SET action = 'provider.delete' WHERE actor_id = 'tester'"),
    /append-only/,
  )
  await assert.rejects(
    () => pool.query("DELETE FROM admin_audit_log WHERE actor_id = 'tester'"),
    /append-only/,
  )
  await assert.rejects(
    () => pool.query('TRUNCATE admin_audit_log'),
    /append-only/,
  )
  const surviving = await pool.query("SELECT count(*)::int AS n FROM admin_audit_log WHERE actor_id = 'tester'")
  assert.equal(surviving.rows[0].n, 1)

  // Idempotent rerun: already-applied migrations are skipped by checksum.
  await migratePostgres(pool)

  const ledger = await pool.query("SELECT version, checksum FROM schema_migrations WHERE version IN ('058_admin_providers.sql', '059_agent_invocation_provider_id.sql') ORDER BY version")
  assert.equal(ledger.rowCount, 2)
  assert.deepEqual(ledger.rows.map(row => row.version), ['058_admin_providers.sql', '059_agent_invocation_provider_id.sql'])
  assert.match(ledger.rows[0].checksum, /^[0-9a-f]{64}$/)
  assert.match(ledger.rows[1].checksum, /^[0-9a-f]{64}$/)
})
