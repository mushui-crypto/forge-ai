import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, readFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { parseEnv } from 'node:util'
import os from 'node:os'
import path from 'node:path'

// A shared ordered selection, with the two historical stage additions kept explicit.
export function phase09Steps(stage) {
  if (!['c02-02', 'c02-03', 'd1'].includes(stage)) throw Error(`Unknown regression stage: ${stage}`)
  const npm = (name, script) => [name, 'npm', ['run', script]]
  return [
    ...(stage === 'd1' ? [['D1', process.execPath, ['--experimental-strip-types', '--test', 'scripts/p09-d1-output.test.mjs']]] : []),
    ['unit', 'npm', ['test']],
    npm('postgres', 'test:postgres'),
    npm('C01', 'test:p09-c01'),
    npm('G01', 'test:p09-c01-g01'),
    npm('C02-01-G02', 'test:p09-c02-01'),
    npm('C02-02', 'test:p09-c02-02'),
    ...(stage !== 'c02-02' ? [npm('C02-03', 'test:p09-c02-03')] : []),
    ...['R1', 'R2', 'R3', 'R4'].map(name => npm(name, `test:p09-b05-${name.toLowerCase()}`)),
    ...['typecheck', 'lint', 'build'].map(name => npm(name, name)),
    ['diff-check', 'git', ['diff', '--check']],
  ]
}

// Match the existing PG suites: explicit env wins over the repository fixture file.
export async function preflightPhase09Postgres({ env = process.env,
  readFixture = () => readFile(new URL('../../.env.postgres', import.meta.url), 'utf8'),
  createClient = async connectionString => {
    const { Client } = await import('pg')
    return new Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000 })
  },
} = {}) {
  let connectionString = env.DATABASE_URL_TEST
  if (connectionString === undefined) {
    try { connectionString = parseEnv(await readFixture()).DATABASE_URL_TEST } catch { /* missing or unreadable fixture */ }
  }
  const fail = code => Object.assign(new Error(code), { code })
  if (!connectionString?.trim()) throw fail('PG_ENV_MISSING')
  let client
  try {
    client = await createClient(connectionString)
    try {
      await client.connect()
      await client.query('SELECT 1')
    } finally { await client.end() }
  } catch { throw fail('PG_UNREACHABLE') }
  return connectionString
}

async function codeFingerprint() {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' })
    .split('\0').filter(p => /^(src\/|server\/|scripts\/|package.*\.json$|(?:vite|tsconfig).*\.(?:ts|json)$)/.test(p)).sort()
  const hash = createHash('sha256')
  for (const filename of files) { hash.update(filename); hash.update(await readFile(filename)) }
  return hash.digest('hex')
}

// Hash options rather than storing them: preload paths/arguments may contain secrets.
function executionFingerprint() {
  return createHash('sha256').update(JSON.stringify({
    version: 1, node: process.version, platform: process.platform, arch: process.arch,
    executable: process.execPath, arguments: process.execArgv,
    nodeOptions: process.env.NODE_OPTIONS ?? null,
    npmNodeOptions: process.env.npm_config_node_options ?? null,
    npmNodeOptionsUppercase: process.env.NPM_CONFIG_NODE_OPTIONS ?? null,
  })).digest('hex')
}

export async function runPhase09Regression(stage, { resume = process.argv.includes('--resume') } = {}) {
  const steps = phase09Steps(stage)
  let database
  try { database = await preflightPhase09Postgres() }
  catch (error) { console.error(error.code); return 1 }
  const checkpoint = stage !== 'c02-02'
  const output = `docs/architecture/phase-09/${stage}-evidence/regression-results.json`
  const prefix = stage === 'c02-03' ? 'c0203' : stage
  if (checkpoint) await mkdir(path.dirname(output), { recursive: true })
  const codeHash = checkpoint ? await codeFingerprint() : undefined
  const executionHash = checkpoint ? executionFingerprint() : undefined
  let report
  if (checkpoint && resume) {
    report = JSON.parse(await readFile(output, 'utf8'))
    if (report.codeHash !== codeHash) throw Error('Code changed since checkpoint. Start a new two-round acceptance run.')
    if (report.executionHash !== executionHash) throw Error('Node execution context changed or is missing from checkpoint. Start a new two-round acceptance run.')
  } else {
    report = { startedAt: new Date().toISOString(), ...(checkpoint ? { codeHash, executionHash } : {}), logDirectory: await mkdtemp(path.join(os.tmpdir(), `forge-${prefix}-regression-`)), rounds: [] }
  }
  if (!checkpoint) await mkdir(path.dirname(output), { recursive: true })
  for (let round = 1; round <= 2; round++) {
    let current = checkpoint ? report.rounds.find(r => r.round === round) : undefined
    if (!current) { current = { round, entries: [] }; report.rounds.push(current) }
    for (const [name, command, args] of steps) {
      if (checkpoint && current.entries.some(entry => entry.name === name && entry.exitCode === 0)) continue
      const started = Date.now()
      const child = spawn(command, args, { env: { ...process.env, DATABASE_URL_TEST: database }, stdio: ['ignore', 'pipe', 'pipe'] })
      let log = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk })
      const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
      const count = key => {
        const matches = [...log.matchAll(new RegExp(`(?:ℹ |# )${key} (\\d+)`, 'g'))]
        return matches.length ? Number(matches[stage === 'd1' ? matches.length - 1 : 0][1]) : null
      }
      const logPath = path.join(report.logDirectory, `round-${round}-${name}.log`)
      const entry = { name, command: [command, ...args].join(' '), exitCode, seconds: Math.round((Date.now() - started) / 100) / 10, tests: count('tests'), pass: count('pass'), fail: count('fail'), skipped: count('skipped'), cancelled: count('cancelled'), ...(checkpoint ? { logPath } : {}) }
      await writeFile(logPath, log)
      if (checkpoint) current.entries = current.entries.filter(entry => entry.name !== name)
      current.entries.push(entry)
      await writeFile(output, JSON.stringify(report, null, 2) + '\n')
      console.log(JSON.stringify({ round, ...entry }))
      if (exitCode !== 0) { console.error(log.slice(checkpoint ? -6500 : -5000)); process.exit(1) }
    }
  }
  report.completedAt = new Date().toISOString()
  await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  return 0
}
