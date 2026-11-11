import { chmod, access, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envFile = path.join(root, '.env.postgres')
const compose = path.join(root, 'docker-compose.postgres.yml')
const run = (args) => {
  const result = spawnSync('docker', ['compose', '--env-file', envFile, '-f', compose, ...args], { cwd: root, stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}

if (process.argv[2] === 'setup') {
  try { await access(envFile); throw new Error('.env.postgres already exists; it was left unchanged.') }
  catch (error) { if (error instanceof Error && !String(error.message).includes('ENOENT')) throw error }
  const password = randomBytes(30).toString('base64url')
  const content = `FORGE_PG_PASSWORD=${password}\nDATABASE_URL=postgresql://forge_ai:${password}@127.0.0.1:54329/forge_ai_dev\nDATABASE_URL_TEST=postgresql://forge_ai:${password}@127.0.0.1:54330/forge_ai_test\n`
  await writeFile(envFile, content, { flag: 'wx', mode: 0o600 })
  await chmod(envFile, 0o600)
  console.log('Created .env.postgres with owner-only permissions. Credentials were not printed.')
} else if (process.argv[2] === 'test-up') run(['--profile', 'test', 'up', '-d', 'postgres-test'])
else if (process.argv[2] === 'test-down') run(['--profile', 'test', 'stop', 'postgres-test'])
else if (process.argv[2] === 'up') run(['up', '-d', 'postgres-dev'])
else if (process.argv[2] === 'down') run(['stop', 'postgres-dev'])
else if (process.argv[2] === 'status') run(['ps'])
else {
  console.error('Usage: node scripts/postgres.mjs setup|up|down|test-up|test-down|status')
  process.exitCode = 2
}
