import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {readFile,readdir,access} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import ts from 'typescript'

const root=fileURLToPath(new URL('../',import.meta.url))
const legacy=path.join(root,'src/services/export')
const shared=path.join(root,'src/shared/export-file-builder.ts')
const config=ts.readConfigFile(path.join(root,'tsconfig.json'),ts.sys.readFile)
const options=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options
function violations(source,file,pure=false){
  // Repository files are ESM; preserve that lexical scope for standalone probes.
  const ast=ts.createSourceFile(file,source+'\nexport {}',ts.ScriptTarget.Latest,true)
  // A single-file checker supplies lexical bindings, without loading domain or
  // platform libraries. This is a narrow regression gate, not a JS sandbox.
  const host=ts.createCompilerHost({noLib:true,noResolve:true})
  host.getSourceFile=name=>name===file?ast:undefined
  const checker=ts.createProgram([file],{noLib:true,noResolve:true},host).getTypeChecker()
  const errors=[]
  const unwrap=node=>{
    while(node&&(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isTypeAssertionExpression(node)||ts.isNonNullExpression(node)||ts.isSatisfiesExpression(node)))node=node.expression
    return node
  }
  function symbol(node){
    return ts.isShorthandPropertyAssignment(node.parent)?checker.getShorthandAssignmentValueSymbol(node.parent):checker.getSymbolAtLocation(node)
  }
  const bound=node=>!!symbol(node)?.declarations?.some(d=>d.getSourceFile()===ast)
  function value(raw,seen=new Set()){
    const node=unwrap(raw)
    if(!node||seen.has(node)||seen.size>20)return undefined
    const next=new Set([...seen,node])
    if(ts.isStringLiteralLike(node))return node.text
    if(ts.isIdentifier(node)){
      const declaration=symbol(node)?.valueDeclaration
      if(declaration&&ts.isVariableDeclaration(declaration)&&ts.isVariableDeclarationList(declaration.parent)&&(declaration.parent.flags&ts.NodeFlags.Const)){
        const initial=value(declaration.initializer,next)
        // const freezes a binding, not a URL object. Only primitive strings can
        // cross variable references; object mutation/escape needs no dataflow.
        return typeof initial==='string'?initial:undefined
      }
    }
    if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken){
      const left=value(node.left,next),right=value(node.right,next)
      if(typeof left==='string'&&typeof right==='string')return left+right
    }
    if(ts.isTemplateExpression(node)){
      let text=node.head.text
      for(const span of node.templateSpans){const part=value(span.expression,next);if(typeof part!=='string')return undefined;text+=part+span.literal.text}
      return text
    }
    if(ts.isPropertyAccessExpression(node)&&node.name.text==='url'&&ts.isMetaProperty(node.expression)&&node.expression.keywordToken===ts.SyntaxKind.ImportKeyword)return pathToFileURL(file).href
    if(ts.isNewExpression(node)&&ts.isIdentifier(unwrap(node.expression))&&unwrap(node.expression).text==='URL'&&!bound(unwrap(node.expression))){
      const input=value(node.arguments?.[0],next),base=value(node.arguments?.[1],next)
      if(typeof input==='string'&&(node.arguments?.length===1||typeof base==='string'||base instanceof URL)){
        try{return new URL(input,base)}catch{return undefined}
      }
    }
    return undefined
  }
  function edge(expression,urlOnly=false){
    const input=value(expression)
    if(input===undefined){
      if(!urlOnly)errors.push('unresolved module reference: use a static string/const string or direct URL expression; URL variables require review')
      return
    }
    let target
    try{
      if(input instanceof URL||/^[a-z][a-z\d+.-]*:/i.test(input)){
        const url=input instanceof URL?input:new URL(input)
        if(url.protocol!=='file:')return
        target=fileURLToPath(url)
      }else if(!urlOnly){
        const resolved=ts.resolveModuleName(input,file,options,ts.sys).resolvedModule?.resolvedFileName
        target=resolved??(input.startsWith('@/')?path.join(root,'src',input.slice(2)):path.resolve(path.dirname(file),input))
      }
    }catch{errors.push('invalid file module URL');return}
    if(target&&(target===legacy||target.startsWith(legacy+path.sep)))errors.push(String(input))
  }
  // Only globals needed by the unchanged 26-line builder. Members are checked
  // at their free root; instance methods on locally bound values remain normal.
  const globals=new Map([
    ['Blob',[]],['BlobPart',[]],['TextEncoder',[]],['Uint8Array',[]],['DataView',[]],
    ['Error',[]],['Promise',[]],['Record',[]],['Array',['from']],['crypto',['subtle.digest']],
  ])
  function access(raw){
    const node=unwrap(raw)
    if(ts.isIdentifier(node))return {root:node,parts:[]}
    if(ts.isPropertyAccessExpression(node)||ts.isElementAccessExpression(node)){
      const base=access(node.expression)
      if(!base)return undefined
      const key=ts.isPropertyAccessExpression(node)?node.name.text:value(node.argumentExpression)
      return {root:base.root,parts:[...base.parts,typeof key==='string'?key:'<computed>']}
    }
  }
  function reference(node){
    const parent=node.parent
    if((ts.isPropertyAccessExpression(parent)&&parent.name===node)||
      ((ts.isPropertyAssignment(parent)||ts.isMethodDeclaration(parent)||ts.isPropertySignature(parent)||ts.isPropertyDeclaration(parent))&&parent.name===node&&!ts.isComputedPropertyName(parent.name)))return false
    return true
  }
  function inspect(node){
    if(!pure){
      if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier)edge(node.moduleSpecifier)
      if(ts.isExternalModuleReference(node))edge(node.expression)
      if(ts.isImportTypeNode(node)&&ts.isLiteralTypeNode(node.argument))edge(node.argument.literal)
      if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||(ts.isIdentifier(unwrap(node.expression))&&unwrap(node.expression).text==='require'&&!bound(unwrap(node.expression)))))edge(node.arguments[0])
      if(ts.isNewExpression(node)&&ts.isIdentifier(unwrap(node.expression))&&unwrap(node.expression).text==='URL'&&!bound(unwrap(node.expression))){
        const resolved=value(node)
        if(resolved instanceof URL)edge(node,true)
        // Unknown file-relative URLs need review; ordinary runtime network URL
        // construction is outside this module-edge gate. import(variable) above
        // always fails closed, including when the variable holds an unknown URL.
        else {
          const base=value(node.arguments?.[1])
          if(base instanceof URL?base.protocol==='file:':typeof base==='string'&&base.startsWith('file:'))errors.push('unresolved file URL reference')
        }
      }
    }else{
      if(ts.isImportDeclaration(node)||ts.isImportEqualsDeclaration(node)||ts.isImportTypeNode(node)||(ts.isExportDeclaration(node)&&node.moduleSpecifier))errors.push('module dependency')
      if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword)errors.push('dynamic dependency')
      if(ts.isIdentifier(node)&&reference(node)&&!bound(node)){
        let outer=node
        while(outer.parent&&(
          ((ts.isPropertyAccessExpression(outer.parent)||ts.isElementAccessExpression(outer.parent))&&outer.parent.expression===outer)||
          (unwrap(outer.parent)===unwrap(outer)&&outer.parent!==ast)
        ))outer=outer.parent
        const chain=access(outer)
        let name=node.text,parts=chain?.parts??[]
        if(name==='globalThis'){name=parts[0];parts=parts.slice(1)}
        if(!globals.has(name)||((parts.length||name==='crypto'||name==='Array')&&!globals.get(name).includes(parts.join('.'))))errors.push(`unapproved global/API: ${name}.${parts.join('.')}`)
      }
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

test('independent review regressions: static expressions and standard file URLs',()=>{
  const file=path.join(root,'server/src/modules/example.ts')
  const local=pathToFileURL(path.join(legacy,'export-service.ts')).href
  for(const source of [
    "await import(('@/services/export/export-service.ts'))",
    "await import('@/services/export/' + 'export-service.ts')",
    "const directory='@/services/export/'; const name='export-service.ts'; await import((directory+name))",
    "const directory='@/services/export/'; await import(`${directory}export-service.ts`)",
    `await import(${JSON.stringify(local)})`,
    `new URL(${JSON.stringify(local)})`,
    "new URL('../../../src/services/%65xport/export-service.ts',import.meta.url)",
    "new (URL)('../../../src/services/%65xport/export-service.ts',import.meta.url)",
    "const url=new URL('../../../src/services/export/export-service.ts',import.meta.url); await import(url)",
    "const base=import.meta.url; const relative='../../../src/services/%65xport/export-service.ts'; await import(new URL(relative,base))",
    "const fileName=getName(); await import(fileName)",
    "new URL(getName(),import.meta.url)",
  ])assert.ok(violations(source,file).length,source)
  for(const source of [
    "const base='https://example.test/'; new URL('../../../src/services/%65xport/export-service.ts',base)",
    "await import(('@/services/workflow/contract.ts'))",
    "const path='@/services/workflow/'; await import(path+'contract.ts')",
    "function load(require){require(getName())}",
    "function make(URL){return new URL('../../../src/services/export/export-service.ts')}",
  ])assert.deepEqual(violations(source,file),[],source)
})

test('independent review regressions: shared free globals and members respect lexical scope',()=>{
  for(const source of [
    "globalThis['fetch']('https://example.test')",
    "navigator.sendBeacon('https://example.test','x')",
    "globalThis.setImmediate(()=>{})",
    "globalThis['setImmediate'](()=>{})",
    "const api=globalThis; api.fetch('https://example.test')",
    "const {fetch:send}=globalThis; send('https://example.test')",
    "const send=fetch; send('https://example.test')",
    "const x={fetch}",
    "crypto.getRandomValues(new Uint8Array(1))",
    "(crypto).getRandomValues(new Uint8Array(1))",
    "const api=crypto; api.getRandomValues(new Uint8Array(1))",
    "const subtle=crypto.subtle; subtle.encrypt()",
    "Array.from.constructor('return process')()",
  ])assert.ok(violations(source,shared,true).length,source)
  for(const source of [
    "const x={fetch:1}; const {fetch}=x; const y=fetch",
    "function f(fetch){return fetch}; f(1)",
    "const globalThis={fetch:()=>1}; globalThis['fetch']()",
    "const navigator={sendBeacon:()=>1}; navigator.sendBeacon()",
    "const x={fetch:()=>1}; x.fetch()",
    "const x={['fetch']:1}; const y=x['fetch']",
    "const parts:BlobPart[]=[]; const x=new Blob(parts); Array.from(new Uint8Array(1)); crypto.subtle.digest('SHA-256',new Uint8Array(1))",
    "globalThis['crypto'].subtle.digest('SHA-256',new Uint8Array(1))",
    "(crypto).subtle.digest('SHA-256',new Uint8Array(1))",
  ])assert.deepEqual(violations(source,shared,true),[],source)
})

for(const [label,source,pure] of [
  ['HTTPS URL is not a repository file',"new URL('../../../src/services/export/export-service.ts','https://example.test/')",false],
  ['ordinary object property is not a platform global',"const x={fetch:1}; const y=x.fetch",true],
])test(`independent review positive control: ${label}`,()=>{
  assert.deepEqual(violations(source,pure?shared:path.join(root,'server/src/modules/example.ts'),pure),[])
})

test('mutable const URL really loads Local service and must fail closed at import',()=>{
  const source=`const url=new URL(${JSON.stringify(pathToFileURL(shared).href)}); url.pathname=${JSON.stringify(path.join(legacy,'export-service.ts'))}; const loaded=await import(url); console.log(typeof loaded.createExportService)`
  // Real Node import proves the changed URL loads the still-existing module;
  // no service is instantiated and no business data is read or written.
  const result=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','--eval',source],{encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.equal(result.stdout.trim(),'function')
  const errors=violations(source,path.join(root,'server/src/modules/example.ts'))
  assert.ok(errors.some(error=>error.startsWith('unresolved module reference')),JSON.stringify(errors))
})

test('URL object variables are conservatively unresolved; direct URLs and const strings stay supported',()=>{
  const file=path.join(root,'server/src/modules/example.ts')
  for(const source of [
    "const url=new URL('../../../src/shared/export-file-builder.ts',import.meta.url); await import(url)",
    "const url=new URL('../../../src/shared/export-file-builder.ts',import.meta.url); const alias=url; alias.pathname='/changed'; await import(url)",
    "const base=new URL('../../../src/shared/',import.meta.url); base.pathname='/changed'; await import(new URL('export-file-builder.ts',base))",
    "const url=new URL('https://example.test/safe'); url.href='file:///changed'; await import(url)",
  ])assert.ok(violations(source,file).some(error=>error.startsWith('unresolved module reference')),source)
  for(const source of [
    "await import(new URL('../../../src/shared/export-file-builder.ts',import.meta.url))",
    "const name='../../../src/shared/export-file-builder.ts'; await import(new URL(name,import.meta.url))",
    "const base=import.meta.url; const name='../../../src/shared/export-file-builder.ts'; await import(name); await import(new URL(name,base))",
    "await import(new URL('export-file-builder.ts',new URL('../../../src/shared/',import.meta.url)))",
    "new URL('../../../src/services/export/export-service.ts','https://example.test/')",
    "await import(new URL('https://example.test/module.js'))",
  ])assert.deepEqual(violations(source,file),[],source)
})
