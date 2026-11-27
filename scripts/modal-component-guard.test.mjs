import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'
import {join, relative} from 'node:path'
import test from 'node:test'
import ts from 'typescript'

test('all blocking dialogs use the shared FORGE modal primitives', async () => {
  const failures = []
  const root = new URL('../src/', import.meta.url)
  for (const entry of await readdir(root, {recursive: true, withFileTypes: true})) {
    if (!entry.isFile() || !entry.name.endsWith('.tsx')) continue
    const path = relative(process.cwd(), join(entry.parentPath, entry.name))
    if (path === join('src','components','ui','modal.tsx')) continue
    const file = ts.createSourceFile(path, await readFile(path,'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const namespaces = new Set(['Dialog','AlertDialog'])
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      const bindings = statement.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const item of bindings.elements) {
          if (namespaces.has((item.propertyName ?? item.name).text)) namespaces.add(item.name.text)
        }
      }
      if (bindings && ts.isNamespaceImport(bindings) && /^@radix-ui\/react-(alert-)?dialog$/.test(statement.moduleSpecifier.text)) namespaces.add(bindings.name.text)
    }
    function visit(node) {
      const rawDialog = (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'dialog'
      const radix = ts.isPropertyAccessExpression(node) && namespaces.has(node.expression.getText()) && ['Content','Overlay'].includes(node.name.text)
      const confirm = ts.isCallExpression(node) && node.expression.getText() === 'window.confirm'
      if (rawDialog || radix || confirm) {
        const {line} = file.getLineAndCharacterOfPosition(node.getStart())
        failures.push(`${path}:${line + 1} — use ModalDialog, AlertModalDialog or DangerConfirmation.`)
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  assert.equal(failures.join('\n'), '')
})
