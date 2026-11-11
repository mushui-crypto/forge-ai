import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
if (process.env.NODE_ENV !== 'production' && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(path.join(root, '.env')) } catch (error) { if (error.code !== 'ENOENT') throw error }
}
const serverPort = process.env.FORGE_SERVER_PORT || '8787'
const api = spawn(process.execPath, ['--experimental-strip-types', 'server/src/index.ts'], { cwd: root, env: { ...process.env, PORT: serverPort }, stdio: 'inherit' })
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], { cwd: root, env: process.env, stdio: 'inherit' })
const stop = () => { api.kill('SIGTERM'); vite.kill('SIGTERM') }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
api.on('exit', code => { if (code && code !== 0) { vite.kill('SIGTERM'); process.exitCode = code } })
vite.on('exit', code => { api.kill('SIGTERM'); process.exitCode = code || 0 })
