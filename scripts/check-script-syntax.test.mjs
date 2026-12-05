import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, symlink, readdir, lstat, copyFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkScriptSyntax, scriptFiles } from './check-script-syntax.mjs'

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'forge-script-syntax-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('real CLI resolves symlink directory and file entries for success and syntax failures', async t => {
  const directory = await fixture(t)
  const actual = path.join(directory, 'actual scripts')
  await mkdir(actual)
  const checker = path.join(actual, 'checker.mjs')
  await copyFile(fileURLToPath(new URL('./check-script-syntax.mjs', import.meta.url)), checker)
  const alias = path.join(directory, 'directory alias')
  const fileAlias = path.join(directory, 'entry alias.mjs')
  await symlink(actual, alias, 'dir')
  await symlink(checker, fileAlias)
  const entries = [checker, path.join(alias, 'checker.mjs'), fileAlias]
  for (const entry of entries) {
    const result = spawnSync(process.execPath, [entry], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /1 checked, 0 failed/)
  }
  await writeFile(path.join(actual, 'new broken script.mjs'), 'const = ;')
  for (const entry of entries) {
    const result = spawnSync(process.execPath, [entry], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /2 checked, 1 failed/)
    assert.match(result.stderr, /new broken script.mjs/)
    assert.match(result.stderr, /SyntaxError/)
  }
})

test('import through a symlink has no CLI output or syntax-check side effects', async t => {
  const directory = await fixture(t)
  const checker = path.join(directory, 'checker.mjs')
  await copyFile(fileURLToPath(new URL('./check-script-syntax.mjs', import.meta.url)), checker)
  await writeFile(path.join(directory, 'broken.mjs'), 'const = ;')
  const alias = `${directory}-alias`
  await symlink(directory, alias, 'dir')
  t.after(() => rm(alias, { force: true }))
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(path.join(alias, 'checker.mjs')).href)})`], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
})

test('checks nested scripts and spaced paths without executing their code', async t => {
  const directory = await fixture(t)
  await mkdir(path.join(directory, 'nested directory'))
  await writeFile(path.join(directory, 'nested directory', 'valid script.mjs'), 'throw new Error("must not execute")\n')
  await writeFile(path.join(directory, 'ignored.txt'), 'invalid syntax {{{')
  assert.deepEqual(await checkScriptSyntax(directory), { checked: 1, failures: [] })
})

test('reports every syntax failure and still checks remaining files', async t => {
  const directory = await fixture(t)
  for (const filename of ['a.mjs', 'b.mjs']) await writeFile(path.join(directory, filename), 'const = ;')
  await writeFile(path.join(directory, 'c.mjs'), 'export const valid = true')
  const result = await checkScriptSyntax(directory)
  assert.equal(result.checked, 3)
  assert.deepEqual(result.failures.map(failure => path.basename(failure.filename)), ['a.mjs', 'b.mjs'])
  for (const failure of result.failures) assert.match(failure.diagnostic, /SyntaxError/)
})

test('fails closed for missing, empty or symlink script inputs', async t => {
  const directory = await fixture(t)
  await assert.rejects(checkScriptSyntax(path.join(directory, 'missing')), /ENOENT/)
  await assert.rejects(checkScriptSyntax(directory), /No .mjs scripts/)
  await writeFile(path.join(directory, 'target.txt'), '')
  await symlink('target.txt', path.join(directory, 'linked.mjs'))
  await assert.rejects(checkScriptSyntax(directory), /Expected a regular script file/)
})

test('discovery covers repository scripts once, including the three retired manual selections', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const files = (await scriptFiles(path.join(root, 'scripts'))).map(filename => path.relative(root, filename).split(path.sep).join('/'))
  assert.equal(new Set(files).size, files.length)
  // Independent native recursive enumeration also works in source archives without .git.
  const candidates = await readdir(path.join(root, 'scripts'), { recursive: true })
  const expected = []
  for (const filename of candidates.filter(filename => filename.endsWith('.mjs'))) {
    if ((await lstat(path.join(root, 'scripts', filename))).isFile()) expected.push(`scripts/${filename.split(path.sep).join('/')}`)
  }
  expected.sort()
  assert.deepEqual(files, expected)
  // Historical coverage evidence only; discovery never consumes this list.
  for (const legacy of ['scripts/p09-d1-nonmedia.test.mjs', 'scripts/p09-d1-a-gate.test.mjs', 'scripts/p09-d1-a-gate-verification.mjs']) {
    assert.ok(files.includes(legacy), `Retired manual check must remain covered: ${legacy}`)
  }
})
