import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile,readdir,access} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'

const root=fileURLToPath(new URL('../',import.meta.url))
const legacy=path.join(root,'src/services/export')
const shared=path.join(root,'src/shared/export-file-builder.ts')
const config=ts.readConfigFile(path.join(root,'tsconfig.json'),ts.sys.readFile)
const options=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options
function violations(source,file,pure=false){
  const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true)
  const errors=[]
  function inspect(node){
    // Inspect literals in import/export, dynamic import, require and URL forms;
    // normalized fallback also catches deleted paths and .js runtime spelling.
    const parent=node.parent
    const moduleLiteral=ts.isStringLiteralLike(node)&&(
      ((ts.isImportDeclaration(parent)||ts.isExportDeclaration(parent))&&parent.moduleSpecifier===node)||
      ts.isExternalModuleReference(parent)||
      (ts.isLiteralTypeNode(parent)&&ts.isImportTypeNode(parent.parent))||
      (ts.isCallExpression(parent)&&parent.arguments[0]===node&&(parent.expression.kind===ts.SyntaxKind.ImportKeyword||parent.expression.getText(ast)==='require'))||
      (ts.isNewExpression(parent)&&parent.arguments?.[0]===node&&parent.expression.getText(ast)==='URL')
    )
    if(moduleLiteral){
      const specifier=node.text
      const resolved=ts.resolveModuleName(specifier,file,options,ts.sys).resolvedModule?.resolvedFileName
      const fallback=specifier.startsWith('@/')?path.join(root,'src',specifier.slice(2)):path.resolve(path.dirname(file),specifier)
      const target=resolved??fallback
      if(!pure&&(target===legacy||target.startsWith(legacy+path.sep)))errors.push(specifier)
    }
    if(pure){
      if(ts.isImportDeclaration(node)||ts.isImportEqualsDeclaration(node)||ts.isImportTypeNode(node)||(ts.isExportDeclaration(node)&&node.moduleSpecifier))errors.push('module dependency')
      if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||node.expression.getText(ast)==='require'))errors.push('dynamic dependency')
      if(ts.isIdentifier(node)&&['process','Buffer','require','module','exports','global','window','document','localStorage','indexedDB','fetch','XMLHttpRequest','WebSocket','Worker','eval','Function'].includes(node.text))errors.push(node.text)
    }
    ts.forEachChild(node,inspect)
  }
  inspect(ast)
  return errors
}
test('server cannot return to Local export services; shared builder stays dependency-free',async()=>{
  await assert.rejects(access(path.join(legacy,'file-builder.ts')),{code:'ENOENT'})
  for(const relative of await readdir(path.join(root,'server/src'),{recursive:true})){
    if(!/\.[cm]?[jt]sx?$/.test(relative))continue
    const file=path.join(root,'server/src',relative)
    assert.deepEqual(violations(await readFile(file,'utf8'),file),[],relative)
  }
  assert.deepEqual(violations(await readFile(shared,'utf8'),shared,true),[])
})
test('guard rejects static, alias, normalized, dynamic and URL legacy edges without blocking existing unrelated imports',()=>{
  const file=path.join(root,'server/src/modules/example.ts')
  for(const source of [
    "import {zip} from '../../../src/services/export/file-builder.ts'",
    "export * from '@/services/export/file-builder.js'",
    "await import('../../../src/services/export/../export/file-builder.js')",
    "require('@/services/export/export-service.ts')",
    "new URL('../../../src/services/export/file-builder.ts',import.meta.url)",
  ])assert.ok(violations(source,file).length,source)
  assert.deepEqual(violations("import {x} from '../../../src/services/workflow/contract.ts'",file),[])
  assert.deepEqual(violations("const historicalPath='../../../src/services/export/file-builder.ts'",file),[])
  for(const source of ["import x from 'node:fs'","export * from '../services/shared.ts'","type Pool = import('pg').Pool","await import('pg')","require('pg')","process.env.KEY","fetch('https://example.test')","new Function('return 1')"] )assert.ok(violations(source,shared,true).length,source)
})
