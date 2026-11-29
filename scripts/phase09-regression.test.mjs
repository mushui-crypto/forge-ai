import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm, chmod } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { phase09Steps } from './lib/phase09-regression.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const execute = promisify(execFile)
const fakeCommand = `#!${process.execPath}
import fs from 'node:fs'
import path from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
const args=process.argv.slice(2), command=path.basename(process.argv[1])
const walk=(dir='.')=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)])
if(command==='git'&&args[0]==='ls-files'){process.stdout.write(walk().sort().join('\\0')+'\\0');process.exit(0)}
if(command==='git'&&args[0]==='rev-parse'){console.log('fixture-head');process.exit(0)}
if(args[0]==='--version'){console.log('fixture-version');process.exit(0)}
fs.appendFileSync('calls.jsonl',JSON.stringify({command,args,marker:process.env.FORGE_REGRESSION_MARKER,...(process.env.FORGE_PG_RECORD?{database:process.env.DATABASE_URL_TEST,secret:process.env.FORGE_ITEM30_SECRET}: {})})+'\\n')
if(process.env.FORGE_REAL_LINT&&args.join(' ')==='run lint'){
 const r=spawnSync(process.execPath,['scripts/check-script-syntax.mjs'],{stdio:'inherit'});process.exit(r.status??1)
}
for(const n of [2,9])for(const key of ['tests','pass','fail','skipped','cancelled'])console.log('# '+key+' '+(key==='tests'||key==='pass'?n:0))
if(process.env.FORGE_LONG_LOG)console.log('x'.repeat(7000))
if(process.env.FORGE_HOLD_PIPE&&[process.env.FORGE_FAIL_STEP,process.env.FORGE_SIGNAL_STEP].includes(args.join(' '))){
 const holder=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:['ignore','inherit','inherit']});holder.unref()
 fs.appendFileSync('pipe-pids',String(holder.pid)+'\\n')
}
if(process.env.FORGE_FAIL_STEP===args.join(' '))process.exit(23)
if(process.env.FORGE_SIGNAL_STEP===args.join(' '))process.kill(process.pid,'SIGTERM')
`

async function fixture(t, stage) {
  const directory = await mkdtemp(path.join(tmpdir(), 'forge phase09-'))
  t.after(async () => {
    try {
      for (const pid of (await readFile(path.join(directory, 'pipe-pids'), 'utf8')).trim().split('\n')) {
        try { process.kill(Number(pid), 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error }
    await rm(directory, { recursive: true, force: true })
  })
  for (const dir of ['scripts/lib', '.bin']) await mkdir(path.join(directory, dir), { recursive: true })
  const put = async (name, data) => writeFile(path.join(directory, name), data)
  for (const command of ['npm', 'git']) {
    await put(`.bin/${command}`, fakeCommand)
    await chmod(path.join(directory, '.bin', command), 0o755)
  }
  await put('package.json', '{"type":"module"}')
  await mkdir(path.join(directory, 'node_modules/pg'), { recursive: true })
  await put('node_modules/pg/package.json', JSON.stringify({type: 'module', main: 'index.js'}))
  await put('node_modules/pg/index.js', `import fs from 'node:fs'; export class Client { constructor(options) { if(process.env.FORGE_PG_RECORD) fs.writeFileSync('probe.json', JSON.stringify(options)) } async connect() { if(process.env.FORGE_PG_FAIL) throw Error('secret-url') } async query() {} async end() {} }`)
  await copyFile(path.join(root, 'scripts/lib/phase09-regression.mjs'), path.join(directory, 'scripts/lib/phase09-regression.mjs'))
  await copyFile(path.join(root, `scripts/p09-${stage}-regression.mjs`), path.join(directory, 'scripts/entry.mjs'))
  await copyFile(path.join(root, `scripts/fixtures/phase09-regression/${stage}.legacy.txt`), path.join(directory, 'legacy.mjs'))
  await put('scripts/p09-d1-output.test.mjs', "import test from 'node:test';test('D1 fixture',()=>{})\n")
  const output = path.join(directory, `docs/architecture/phase-09/${stage}-evidence/regression-results.json`)
  const run = async (entry, env = {}, args = []) => {
    await rm(path.join(directory, 'calls.jsonl'), { force: true })
    let result
    try { result = { ...await execute(process.execPath, [entry, ...args], { cwd: directory, timeout: env.FORGE_HOLD_PIPE ? 8000 : undefined, env: { ...process.env, PATH: `${directory}/.bin${path.delimiter}${process.env.PATH}`, FORGE_REGRESSION_MARKER: 'unchanged fixture environment', DATABASE_URL_TEST: 'postgresql://fixture.invalid/test', ...env } }), code: 0 } }
    catch (error) { result = { code: error.code, stdout: error.stdout, stderr: error.stderr } }
    let report, calls = []
    try { report = JSON.parse(await readFile(output, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    try { calls = (await readFile(path.join(directory, 'calls.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) } catch (error) { if (error.code !== 'ENOENT') throw error }
    if (report) t.after(() => rm(report.logDirectory, { recursive: true, force: true }))
    return { ...result, report, calls }
  }
  return { directory, output, put, run }
}

function normalized(report) {
  return {
    fingerprint: report.codeHash,
    completed: Boolean(report.completedAt),
    rounds: report.rounds.map(({ round, entries }) => ({ round, entries: entries.map(({ seconds, logPath, ...entry }) => ({ ...entry, hasLogPath: Boolean(logPath) })) })),
  }
}

for (const stage of ['c02-02', 'c02-03', 'd1']) {
  test(`${stage}: frozen legacy and new CLI preserve two rounds, argv, environment and report semantics`, async t => {
    const f = await fixture(t, stage)
    const old = await f.run('legacy.mjs')
    const current = await f.run('scripts/entry.mjs')
    assert.equal(old.code, 0, old.stderr)
    assert.equal(current.code, 0, current.stderr)
    assert.deepEqual(current.calls, old.calls)
    assert.deepEqual(normalized(current.report), normalized(old.report))
    const prefix = stage === 'c02-03' ? 'c0203' : stage
    for (const { report } of [old, current]) {
      assert.ok(Number.isFinite(Date.parse(report.startedAt)))
      assert.match(path.basename(report.logDirectory), new RegExp(`^forge-${prefix}-regression-`))
      for (const round of report.rounds) for (const entry of round.entries) {
        const logPath = path.join(report.logDirectory, `round-${round.round}-${entry.name}.log`)
        if (stage !== 'c02-02') assert.equal(entry.logPath, logPath)
        assert.ok((await readFile(logPath, 'utf8')).length > 0)
        assert.equal(typeof entry.seconds, 'number')
      }
    }
    assert.equal(current.report.rounds.length, 2)
    assert.equal(current.report.rounds[0].entries.find(e => e.name === 'unit').tests, stage === 'd1' ? 9 : 2)
    const names = current.report.rounds[0].entries.map(entry => entry.name)
    assert.equal(names.includes('C02-03'), stage !== 'c02-02')
    assert.equal(names[0], stage === 'd1' ? 'D1' : 'unit')
    assert.equal(Boolean(current.report.codeHash), stage !== 'c02-02')
  })

  test(`${stage}: failing or signalled child exits 1 promptly even while a grandchild holds its pipes`, async t => {
    const f = await fixture(t, stage)
    for (const variable of ['FORGE_FAIL_STEP', 'FORGE_SIGNAL_STEP']) {
      const env = { [variable]: 'run lint', FORGE_LONG_LOG: '1', FORGE_HOLD_PIPE: '1' }
      const old = await f.run('legacy.mjs', env)
      const current = await f.run('scripts/entry.mjs', env)
      assert.equal(old.code, 1)
      assert.equal(current.code, 1)
      assert.deepEqual(current.calls, old.calls)
      assert.equal(current.stderr, old.stderr)
      if (variable === 'FORGE_FAIL_STEP') assert.equal(current.stderr.length, stage === 'c02-02' ? 5001 : 6501)
      assert.deepEqual(normalized(current.report), normalized(old.report))
      assert.equal(current.report.rounds.length, 1)
      assert.equal(current.report.rounds[0].entries.at(-1).name, 'lint')
      assert.equal(current.report.rounds[0].entries.at(-1).exitCode, variable === 'FORGE_FAIL_STEP' ? 23 : null)
    }
  })

  test(`${stage}: resume preserves successful checkpoints and rejects changed code only where supported`, async t => {
    const f = await fixture(t, stage)
    const records = []
    for (const entry of ['legacy.mjs', 'scripts/entry.mjs']) {
      await f.run(entry, { FORGE_FAIL_STEP: 'run lint' })
      const resumed = await f.run(entry, {}, ['--resume'])
      assert.equal(resumed.code, 0, resumed.stderr)
      const completed = await f.run(entry, {}, ['--resume'])
      assert.equal(completed.code, 0)
      records.push({ calls: resumed.calls, report: normalized(resumed.report), completedCalls: completed.calls })
    }
    assert.deepEqual(records[0], records[1])
    if (stage !== 'c02-02') assert.deepEqual(records[1].completedCalls, [])
    else assert.equal(records[1].completedCalls.length, 28)
    await f.put('scripts/changed.mjs', 'export const changed = true')
    for (const entry of ['legacy.mjs', 'scripts/entry.mjs']) {
      const result = await f.run(entry, {}, ['--resume'])
      assert.equal(result.code, stage === 'c02-02' ? 0 : 1)
      if (stage !== 'c02-02') { assert.match(result.stderr, /Code changed since checkpoint/); assert.deepEqual(result.calls, []) }
    }
  })
}

test('every selected command is unique and resolves to an existing npm alias or test path', async () => {
  const { scripts } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  for (const stage of ['c02-02', 'c02-03', 'd1']) {
    const steps = phase09Steps(stage)
    assert.equal(new Set(steps.map(([name]) => name)).size, steps.length)
    for (const [, command, args] of steps) {
      if (command === 'npm') assert.ok(scripts[args[0] === 'test' ? 'test' : args[1]])
      else if (command === process.execPath) await readFile(path.join(root, args.at(-1)))
      else assert.deepEqual([command, args], ['git', ['diff', '--check']])
    }
  }
  assert.throws(() => phase09Steps('missing'), /Unknown regression stage/)
})

test('both syntax-check migrations still reach real lint and fail their final acceptance result', async t => {
  for (const name of ['p09-d1-nonmedia-verification.mjs', 'p09-d1-a-gate-verification.mjs']) {
    const f = await fixture(t, 'd1')
    await copyFile(path.join(root, 'scripts', name), path.join(f.directory, 'scripts', name))
    await copyFile(path.join(root, 'scripts/check-script-syntax.mjs'), path.join(f.directory, 'scripts/check-script-syntax.mjs'))
    await mkdir(path.join(f.directory, 'docs/architecture/phase-09/d1-evidence'), { recursive: true })
    await mkdir(path.join(f.directory, 'docs/architecture/phase-09/c02-03-evidence'), { recursive: true })
    await f.put('docs/architecture/phase-09/d1-evidence/nonmedia-fingerprint.json', '{"baselineFiles":[]}')
    for (const script of ['p09-d1-nonmedia.test.mjs', 'p09-d1-a-gate.test.mjs', 'p09-d1-fixes.test.mjs']) await f.put(`scripts/${script}`, '')
    await f.put('scripts/p09-c02-03-browser.mjs', '')
    await f.put('scripts/new invalid script.mjs', 'const = ;')
    const result = await f.run(`scripts/${name}`, { FORGE_REAL_LINT: '1' })
    assert.equal(result.code, 1, result.stderr)
    assert.ok(result.calls.some(call => call.args.join(' ') === 'run lint'))
    const filename = name.includes('nonmedia') ? 'nonmedia-results.json' : 'a-gate-results.json'
    const report = JSON.parse(await readFile(path.join(f.directory, 'docs/architecture/phase-09/d1-evidence', filename), 'utf8'))
    const entries = report.checks ?? report.rounds.flatMap(round => round.entries)
    const lint = entries.filter(entry => entry.name === 'lint')
    assert.equal(lint.length, name.includes('nonmedia') ? 1 : 2)
    for (const entry of lint) {
      assert.equal(entry.exitCode, 1)
      assert.match(await readFile(path.join(f.directory, entry.logPath), 'utf8'), /SyntaxError/)
    }
  }
})

for (const stage of ['c02-02', 'c02-03', 'd1']) {
  test(`${stage}: PG validation precedes checkpoint reads and completed resume reuse`, async t => {
    const f = await fixture(t, stage)
    const completed = await f.run('scripts/entry.mjs')
    assert.equal(completed.code, 0, completed.stderr)
    const before = await readFile(f.output, 'utf8')
    for (const env of [{ DATABASE_URL_TEST: '' }, { FORGE_PG_FAIL: '1' }]) {
      const result = await f.run('scripts/entry.mjs', env, ['--resume'])
      assert.equal(result.code, 1)
      assert.equal(result.stderr.trim(), env.FORGE_PG_FAIL ? 'PG_UNREACHABLE' : 'PG_ENV_MISSING')
      assert.deepEqual(result.calls, [])
      assert.equal(await readFile(f.output, 'utf8'), before)
    }
    await writeFile(f.output, JSON.stringify({ ...JSON.parse(before), codeHash: 'stale checkpoint' }))
    const result = await f.run('scripts/entry.mjs', { FORGE_PG_FAIL: '1' }, ['--resume'])
    assert.equal(result.stderr.trim(), 'PG_UNREACHABLE')
  })
}


test('fixture database and explicit override match the probe and every child without loading other fields', async t => {
  const f = await fixture(t, 'c02-02')
  await f.put('.env.postgres', 'DATABASE_URL_TEST=postgresql://fixture.invalid/fallback\nFORGE_ITEM30_SECRET=synthetic-do-not-load')
  for (const supplied of [undefined, 'postgresql://fixture.invalid/explicit']) {
    const result = await f.run('scripts/entry.mjs', {
      DATABASE_URL_TEST: supplied, FORGE_PG_RECORD: '1', FORGE_ITEM30_SECRET: undefined,
    })
    assert.equal(result.code, 0, result.stderr)
    const expected = supplied ?? 'postgresql://fixture.invalid/fallback'
    assert.equal(JSON.parse(await readFile(path.join(f.directory, 'probe.json'), 'utf8')).connectionString, expected)
    assert.ok(result.calls.length > 0)
    for (const call of result.calls) {
      assert.equal(call.database, expected)
      assert.equal(call.secret, undefined)
    }
    assert.doesNotMatch(result.stdout + result.stderr + JSON.stringify(result.report), /fixture.invalid|synthetic-do-not-load/)
  }
})
