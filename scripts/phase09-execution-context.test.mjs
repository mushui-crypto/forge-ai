import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp, mkdir, readFile, writeFile, copyFile, chmod, rm} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'

const execute = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const baseline = 'scripts/fixtures/phase09-regression/pre-execution-identity.txt'
const selected = `import test from 'node:test';import {appendFileSync} from 'node:fs';test('selected',()=>appendFileSync('assertions.log','executed\\n'))\n`
const cleanEnvironment = () => {
  const env = {...process.env}
  // Do not let the parent test harness suppress nested Node test execution.
  for (const key of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'npm_config_node_options', 'NPM_CONFIG_NODE_OPTIONS']) delete env[key]
  return env
}

// Real CLI, runner, Git fingerprint and Node test subprocess. Only PG connectivity
// and the boundary before unrelated acceptance suites are substituted here.
async function fixture(t, stage, legacy = false) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'forge-node-context-'))
  t.after(() => rm(directory, {recursive:true, force:true}))
  for (const dir of ['scripts/lib', 'node_modules/pg', '.bin']) await mkdir(path.join(directory, dir), {recursive:true})
  const put = (name, value) => writeFile(path.join(directory, name), value)
  await put('package.json', '{"type":"module"}')
  await put('.gitignore', 'node_modules/\ndocs/\nassertions.log\n.bin/\n')
  await put('node_modules/pg/package.json', '{"type":"module","main":"index.js"}')
  await put('node_modules/pg/index.js', 'export class Client {async connect(){} async query(){} async end(){}}')
  await copyFile(path.join(root, legacy ? baseline : 'scripts/lib/phase09-regression.mjs'), path.join(directory, 'scripts/lib/phase09-regression.mjs'))
  await copyFile(path.join(root, `scripts/p09-${stage}-regression.mjs`), path.join(directory, 'scripts/entry.mjs'))
  await put('scripts/p09-d1-output.test.mjs', selected)
  await put('scripts/selection.test.mjs', selected)
  await put('.bin/npm', `#!${process.execPath}
import {spawnSync} from 'node:child_process'
if(${JSON.stringify(stage)}!=='d1'&&process.argv[2]==='test') {
 const r=spawnSync(process.execPath,['--test','scripts/selection.test.mjs'],{stdio:'inherit'});process.exit(r.status??1)
}
console.error('isolated boundary before remaining acceptance suites');process.exit(23)
`)
  await chmod(path.join(directory, '.bin/npm'), 0o755)
  await execute('git', ['init', '-q'], {cwd:directory})
  await execute('git', ['add', '.'], {cwd:directory})
  const output = path.join(directory, `docs/architecture/phase-09/${stage}-evidence/regression-results.json`)
  async function run(env = {}, resume = false, nodeArgs = []) {
    await rm(path.join(directory, 'assertions.log'), {force:true})
    let result
    const inherited = cleanEnvironment()
    try {
      result = {...await execute(process.execPath, [...nodeArgs, 'scripts/entry.mjs', ...(resume ? ['--resume'] : [])], {
        cwd:directory, timeout:15000,
        env:{...inherited, PATH:`${directory}/.bin${path.delimiter}${process.env.PATH}`, DATABASE_URL_TEST:'postgresql://fixture.invalid/test', ...env},
      }), code:0}
    } catch (error) {result = {code:error.code, stdout:error.stdout, stderr:error.stderr}}
    const report = JSON.parse(await readFile(output, 'utf8'))
    t.after(() => rm(report.logDirectory, {recursive:true, force:true}))
    const assertions = await readFile(path.join(directory, 'assertions.log'), 'utf8').catch(() => '')
    return {...result, report, assertions}
  }
  return {directory, output, run}
}

test('the pre-fix runner baseline is frozen from fc7bc02', async () => {
  assert.equal(createHash('sha256').update(await readFile(path.join(root, baseline))).digest('hex'),
    '015d85503bed23aaddb7231bf303c6d36048592cc2f89e5663d40fd44cdba5ac')
})

for (const stage of ['c02-03', 'd1']) {
  test(`${stage}: real test selection changes reproduce baseline reuse and candidate rejects it`, async t => {
    for (const legacy of [true, false]) {
      const f = await fixture(t, stage, legacy)
      const first = await f.run({NODE_OPTIONS:'--test-name-pattern=__no_matching_test__'})
      assert.equal(first.code, 1) // runner maps the explicit boundary's 23 to 1
      assert.equal(first.assertions, '')
      assert.equal(first.report.rounds[0].entries[0].exitCode, 0)
      const log = await readFile(first.report.rounds[0].entries[0].logPath, 'utf8')
      assert.doesNotMatch(log, /✔ selected|ok \d+ - selected/)
      const before = await readFile(f.output, 'utf8')
      const resumed = await f.run({NODE_OPTIONS:'--test-name-pattern=selected'}, true)
      assert.equal(resumed.code, 1)
      assert.equal(resumed.assertions, '')
      if (legacy) assert.match(resumed.stderr, /isolated boundary/)
      else {
        assert.match(resumed.stderr, /Node execution context changed or is missing/)
        assert.equal(await readFile(f.output, 'utf8'), before)
      }
      // Independent observable oracle: the same real Node test does execute
      // its assertion when the new selection is actually launched.
      await execute(process.execPath, ['--test', '--test-name-pattern=selected', 'scripts/selection.test.mjs'], {cwd:f.directory, env:cleanEnvironment()})
      assert.equal(await readFile(path.join(f.directory, 'assertions.log'), 'utf8'), 'executed\n')
    }
  })

  test(`${stage}: same context reuses success; missing identity rejects old reports`, async t => {
    const f = await fixture(t, stage)
    const first = await f.run({NODE_OPTIONS:'--test-name-pattern=selected'})
    assert.equal(first.assertions, 'executed\n')
    assert.match(first.report.executionHash, /^[a-f0-9]{64}$/)
    const resumed = await f.run({NODE_OPTIONS:'--test-name-pattern=selected'}, true)
    assert.equal(resumed.assertions, '')
    assert.match(resumed.stderr, /isolated boundary/)
    const {executionHash, ...oldReport} = resumed.report
    assert.ok(executionHash)
    await writeFile(f.output, JSON.stringify(oldReport))
    const old = await f.run({NODE_OPTIONS:'--test-name-pattern=selected'}, true)
    assert.match(old.stderr, /Node execution context changed or is missing/)
    assert.equal(old.assertions, '')
    assert.equal(await readFile(f.output, 'utf8'), JSON.stringify(oldReport))
  })
}

test('npm option spellings and Node startup argv are part of resume identity without exposing values', async t => {
  for (const key of ['npm_config_node_options', 'NPM_CONFIG_NODE_OPTIONS', 'argv']) {
    const f = await fixture(t, 'c02-03')
    await f.run()
    const secret = 'private-preload-marker'
    const result = await f.run(key === 'argv' ? {} : {[key]:`--conditions=${secret}`}, true,
      key === 'argv' ? [`--conditions=${secret}`] : [])
    assert.match(result.stderr, /Node execution context changed or is missing/)
    assert.equal(result.assertions, '')
    assert.doesNotMatch(JSON.stringify(result.report) + result.stderr, new RegExp(secret))
  }
})

test('C02-02 remains non-checkpoint and executes its selected test on each invocation', async t => {
  const f = await fixture(t, 'c02-02')
  await f.run({NODE_OPTIONS:'--test-name-pattern=__no_matching_test__'})
  const result = await f.run({NODE_OPTIONS:'--test-name-pattern=selected'}, true)
  assert.equal(result.assertions, 'executed\n')
  assert.equal(result.report.executionHash, undefined)
  assert.match(result.stderr, /isolated boundary/)
})

test('all historical CLIs continue to delegate selection and execution to the guarded owner', async () => {
  for (const stage of ['c02-02', 'c02-03', 'd1']) {
    const source = await readFile(path.join(root, `scripts/p09-${stage}-regression.mjs`), 'utf8')
    assert.match(source, /import \{ runPhase09Regression \} from '\.\/lib\/phase09-regression\.mjs'/)
    assert.ok(source.includes(`process.exitCode = await runPhase09Regression('${stage}')`))
    assert.doesNotMatch(source, /spawn|exitCode\s*===\s*0|readFile|createHash/)
  }
})
