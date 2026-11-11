import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Backward-compatible launcher for existing scripts that still target server/index.mjs.
const entry = fileURLToPath(new URL('./src/index.ts', import.meta.url))
const child = spawn(process.execPath, ['--experimental-strip-types', entry, ...process.argv.slice(2)], { env: process.env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal))
child.once('error', error => {
  console.error(JSON.stringify({ event: 'server.launch.error', errorType: error.name }))
  process.exitCode = 1
})
child.once('exit', (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1)
})
