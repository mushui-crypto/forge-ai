import assert from 'node:assert/strict'
import {readFile, readdir} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import ts from 'typescript'
import {createImportBoundaryGuard} from './lib/import-boundary.mjs'
import {snapshot} from './item29-dependency-snapshot.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const legacy = path.join(root, 'src/infrastructure/repository/shared.ts')
const shared = path.join(root, 'src/shared/value-identity.ts')
const guard = createImportBoundaryGuard({root, forbidden: legacy, globals: new Map([
  ['Record', []], ['Object', ['keys']], ['Array', ['isArray']], ['JSON', ['stringify']],
])})
const detached = [
  'server/src/api/business-router.ts', 'src/app/providers/useCanvasController.ts',
  'src/components/canvas/canvas-history.ts', 'src/server-mode/canvas-save-changes.ts',
  'src/server-mode/useServerCanvasController.ts',
]
const repositories = ['asset', 'canvas', 'export', 'project', 'review', 'task', 'workflow']
  .map(name => `src/infrastructure/repository/${name}-repository.ts`)
const consumers = [...detached, ...repositories, 'src/infrastructure/repository/shared.ts',
  'src/infrastructure/repository/operation-journal.ts']

function closure(edges, entry) {
  const found = new Set(), pending = [entry]
  while (pending.length) {
    const file = pending.pop()
    if (found.has(file)) continue
    found.add(file)
    for (const edge of edges.filter(e => e.from === file && e.kind === 'runtime')) {
      assert.equal(edge.status, 'internal', `unresolved or external canvas-history edge: ${JSON.stringify(edge)}`)
      pending.push(edge.to)
    }
  }
  return [...found].sort()
}
const storageEdge = files => files.filter(file => /^src\/infrastructure\/(?:database|identity|concurrency)\//.test(file) ||
  file === 'src/infrastructure/repository/shared.ts')

test('resolved runtime closure of canvas history stays outside Local storage, including indirect edges', async () => {
  const files = (await readdir(path.join(root, 'src'), {recursive: true})).filter(name => /\.tsx?$/.test(name)).map(name => 'src/' + name)
  const graph = snapshot(root, files), entry = 'src/components/canvas/canvas-history.ts'
  assert.deepEqual(graph.diagnostics, [])
  const resolved = closure(graph.edges, entry)
  assert.ok(resolved.includes('src/shared/value-identity.ts'))
  assert.deepEqual(storageEdge(resolved), [])
  // An intermediary reintroducing storage is caught even if the entry's imports stay clean.
  const injected = [...graph.edges, {from: 'src/presentation/canvas-mapper.ts',
    to: 'src/infrastructure/database/database.ts', kind: 'runtime', status: 'internal'}]
  assert.ok(storageEdge(closure(injected, entry)).includes('src/infrastructure/database/database.ts'))
})

function restoredDefinitions(source) {
  const ast = ts.createSourceFile('owner.ts', source, ts.ScriptTarget.Latest, true)
  const errors = []
  for (const node of ast.statements) {
    const names = ts.isVariableStatement(node) ? node.declarationList.declarations.map(d => d.name.getText(ast))
      : ts.isFunctionDeclaration(node) ? [node.name?.text] : []
    for (const name of names) if (['stable', 'same', 'isObject', 'canonical'].includes(name)) errors.push(name)
    if (ts.isExportDeclaration(node) && (!node.exportClause || ts.isNamedExports(node.exportClause) &&
      node.exportClause.elements.some(e => ['stable', 'same', 'isObject', 'canonical'].includes(e.name.text)))) errors.push('re-export')
  }
  return errors
}

test('all fourteen consumers import the shared leaf; old owners cannot duplicate or re-export it', async () => {
  for (const name of consumers) {
    const file = path.join(root, name), source = await readFile(file, 'utf8')
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    assert.ok(ast.statements.some(node => ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly &&
      node.moduleSpecifier.text.endsWith('/shared/value-identity.ts')), `${name}: missing direct value import`)
  }
  for (const name of ['src/infrastructure/repository/shared.ts', 'src/infrastructure/repository/operation-journal.ts']) {
    assert.deepEqual(restoredDefinitions(await readFile(path.join(root, name), 'utf8')), [], name)
  }
})

test('server and detached canvas consumers cannot load the Local repository helper', async () => {
  const server = (await readdir(path.join(root, 'server/src'), {recursive: true}))
    .filter(name => /\.tsx?$/.test(name)).map(name => 'server/src/' + name)
  for (const name of new Set([...server, ...detached])) {
    const file = path.join(root, name)
    assert.deepEqual(guard(await readFile(file, 'utf8'), file), [], name)
  }
  assert.deepEqual(guard(await readFile(shared, 'utf8'), shared, true), [])
})

test('negative controls catch restored bodies, forwarding, legacy edges and impure leaves', () => {
  for (const source of [
    'export const stable=(x)=>JSON.stringify(x)', 'function canonical(x){return x}',
    "export {same} from '../../shared/value-identity.ts'", "export * from '../../shared/value-identity.ts'",
  ]) assert.ok(restoredDefinitions(source).length, source)
  assert.deepEqual(restoredDefinitions("import {same} from '../../shared/value-identity.ts'; export const unrelated=1"), [])
  const file = path.join(root, 'server/src/example.ts')
  for (const source of [
    "import {stable} from '@/infrastructure/repository/shared'",
    "export * from '../../src/infrastructure/repository/../repository/shared.js'",
    "await import('@/infrastructure/repository/'+'shared.ts')",
  ]) assert.ok(guard(source, file).length, source)
  for (const source of ["import x from 'node:fs'", "type X=import('pg').Pool", 'process.env.KEY',
    "fetch('/api/v1/projects')", 'globalThis.indexedDB', "export * from '../infrastructure/repository/shared.ts'"])
    assert.ok(guard(source, shared, true).length, source)
  assert.deepEqual(guard("const process={env:1}; const x=process.env; JSON.stringify(x); Object.keys({}); Array.isArray(x)", shared, true), [])
})
