import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'
import {join, relative} from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const sourceExtension = /\.(?:[jt]sx?)$/
const nativeDialogs = new Set(['alert', 'confirm', 'prompt'])
const radixModules = new Map([
  ['radix-ui', 'radix'],
  ['@radix-ui/react-dialog', 'Dialog'],
  ['@radix-ui/react-alert-dialog', 'AlertDialog'],
])

function member(namespace, name) {
  if (namespace === 'radix' && ['Dialog', 'AlertDialog'].includes(name)) return name
  if (namespace === 'Dialog' || namespace === 'AlertDialog') {
    if (['Root', 'Content', 'Overlay', namespace, namespace+'Content', namespace+'Overlay'].includes(name)) return 'blocking Radix primitive'
  }
  if (namespace === 'global' && nativeDialogs.has(name)) return 'native dialog'
}

function auditSources(sources) {
  const options = {allowJs:true, noLib:true, noResolve:true, jsx:ts.JsxEmit.Preserve, moduleDetection:ts.ModuleDetectionKind.Force}
  const host = ts.createCompilerHost(options)
  host.getSourceFile = path => sources.has(path) ? ts.createSourceFile(path, sources.get(path), ts.ScriptTarget.Latest, true) : undefined
  const program = ts.createProgram([...sources.keys()], options, host)
  const checker = program.getTypeChecker()
  const failures = []
  function binding(node, seen = new Set()) {
    if (!node || seen.has(node)) return
    seen.add(node)
    if (ts.isPropertyAccessExpression(node)) return member(binding(node.expression, seen), node.name.text)
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      return member(binding(node.expression, seen), node.argumentExpression.text)
    }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return binding(node.expression, seen)
    if (ts.isAwaitExpression(node)) return binding(node.expression, seen)
    if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression
      if (callee.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(callee) && callee.text === 'require' && !checker.getSymbolAtLocation(callee)?.declarations?.length) {
        return radixModules.get(node.arguments[0].text)
      }
    }
    if (!ts.isIdentifier(node)) return
    const declaration = checker.getSymbolAtLocation(node)?.declarations?.[0]
    if (!declaration) {
      if (['window', 'globalThis'].includes(node.text)) return 'global'
      if (nativeDialogs.has(node.text)) return 'native dialog'
      return
    }
    if (ts.isImportSpecifier(declaration)) {
      const source = declaration.parent.parent.parent.moduleSpecifier.text
      return member(radixModules.get(source), (declaration.propertyName ?? declaration.name).text)
    }
    if (ts.isNamespaceImport(declaration)) return radixModules.get(declaration.parent.parent.moduleSpecifier.text)
    if (ts.isVariableDeclaration(declaration)) return binding(declaration.initializer, seen)
    if (ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent)) {
      return destructuredBinding(declaration, seen)
    }
  }
  function destructuredBinding(element, seen) {
    const parent = element.parent.parent
    const source = ts.isBindingElement(parent) ? destructuredBinding(parent, seen) : binding(parent.initializer, seen)
    return member(source, (element.propertyName ?? element.name).text)
  }
  function blockingAssignment(pattern, source) {
    return pattern.properties.some(property => {
      const value = member(source, property.name?.text)
      if (value === 'blocking Radix primitive') return true
      return ts.isPropertyAssignment(property) && ts.isObjectLiteralExpression(property.initializer) && blockingAssignment(property.initializer, value)
    })
  }
  function jsxValue(attributes, name) {
    const attr = attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.text === name)
    if (!attr) return
    if (!attr.initializer) return 'true'
    const value = ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer
    if (value && ts.isStringLiteralLike(value)) return value.text
    if (value?.kind === ts.SyntaxKind.TrueKeyword) return 'true'
  }
  for (const file of program.getSourceFiles()) {
    function visit(node) {
      let reason
      if (ts.isImportSpecifier(node) || ts.isBindingElement(node)) {
        if (binding(node.name) === 'blocking Radix primitive') reason = 'blocking Radix primitive'
      } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        if (binding(node) === 'blocking Radix primitive') reason = 'blocking Radix primitive'
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isObjectLiteralExpression(node.left)) {
        if (blockingAssignment(node.left, binding(node.right))) reason = 'blocking Radix primitive'
      } else if (ts.isCallExpression(node) && binding(node.expression) === 'native dialog') reason = 'native dialog'
      else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (node.tagName.getText() === 'dialog') reason = 'raw <dialog>'
        else if (['dialog','alertdialog'].includes(jsxValue(node.attributes,'role')) && jsxValue(node.attributes,'aria-modal') === 'true') reason = 'hand-written blocking dialog'
      }
      if (reason) {
        const {line} = file.getLineAndCharacterOfPosition(node.getStart(file))
        failures.push(`${file.fileName}:${line+1} — ${reason}. Use ModalDialog, AlertModalDialog or DangerConfirmation.`)
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  return failures
}

test('all blocking dialogs use the shared FORGE modal primitives', async () => {
  const sources = new Map()
  for (const entry of await readdir(new URL('../src/', import.meta.url), {recursive:true, withFileTypes:true})) {
    if (!entry.isFile() || !sourceExtension.test(entry.name)) continue
    const path = relative(process.cwd(), join(entry.parentPath, entry.name))
    if (path !== join('src','components','ui','modal.tsx')) sources.set(path, await readFile(path,'utf8'))
  }
  assert.equal(auditSources(sources).join('\n'), '')
})

test('reports blocking primitives and native calls at their source lines across extensions', () => {
  const fixtures = [
    ['aliases.tsx', "import {Dialog as D} from 'radix-ui'\nconst Component = D.Root"],
    ['namespace.js', "import * as R from 'radix-ui'\nconst {AlertDialog: {Overlay: Scrim}} = R"],
    ['named.jsx', "import {Content as Panel} from '@radix-ui/react-dialog'"],
    ['long-name.ts', "import {AlertDialogOverlay as Scrim} from '@radix-ui/react-alert-dialog'"],
    ['chain.ts', "import * as Alert from '@radix-ui/react-alert-dialog'\nconst popup = Alert\nconst {Content: Panel} = popup"],
    ['assignment.js', "import * as R from 'radix-ui'\nlet Panel; ({Dialog: {Content: Panel}} = R)"],
    ['require.js', "const {Root: Direct} = require('@radix-ui/react-dialog')"],
    ['dynamic.ts', "const D = await import('@radix-ui/react-dialog')\nconst Panel = D.Content"],
    ['bracket.js', "import * as D from '@radix-ui/react-dialog'\nconst panel = D['Root']"],
    ['plain.ts', "confirm('sure?')"], ['window.js', 'window.alert()'], ['global.jsx', "globalThis['prompt']()"],
    ['raw.tsx', 'const content = <dialog open/>'], ['role.jsx', 'const content = <div role={"dialog"} aria-modal={true}/>'],
  ]
  for (const [path, code] of fixtures) {
    assert.ok(sourceExtension.test(path))
    const failures = auditSources(new Map([[path,code]]))
    assert.equal(failures.length,1,path)
    assert.ok(failures[0].startsWith(path+':'+code.split('\n').length+' — '),failures[0])
  }
})

test('allows scoped helpers, unrelated objects, allowed Radix parts and non-modal previews', () => {
  const code = `import {Dialog, AlertDialog} from 'radix-ui'
    import {DialogClose as Close} from '@radix-ui/react-dialog'
    const {Cancel, Description} = AlertDialog
    const action = <Dialog.Trigger><Close/><Cancel/><Description/><Dialog.Title/></Dialog.Trigger>
    const floating = <section role="dialog" aria-modal="false"/>
    function confirm() {} confirm()
    function local(prompt, window) { prompt(); window.confirm() }
    const other = {Content:1, Root:2}; other.Content
  `
  assert.deepEqual(auditSources(new Map([['allowed.tsx',code]])),[])
})
