import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
if (typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(resolve(root, '.env.postgres')) } catch { /* DATABASE_URL may be supplied by the caller */ }
}
const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required. Run npm run db:setup and npm run db:up first.')
const pool = createPostgresPool(url)
try { await migratePostgres(pool); console.log('PostgreSQL migrations are current.') }
finally { await pool.end() }
