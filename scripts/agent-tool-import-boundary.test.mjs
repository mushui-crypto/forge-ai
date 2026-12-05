import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile,readdir} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import ts from 'typescript'
import {createImportBoundaryGuard} from './lib/import-boundary.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const local=path.join(root,'src/services/agent/tool-registry.ts')
const shared=path.join(root,'src/shared/agent-tool-input.ts')
const violations=createImportBoundaryGuard({root,forbidden:local,globals:new Map([
  ['Record',[]],['Object',['keys']],['Array',['isArray']],['Number',['()','isFinite']],
])})

test('all server modules avoid the Local executor; shared predicate has no dependencies or platform APIs',async()=>{
  for(const relative of await readdir(path.join(root,'server/src'),{recursive:true})){
    if(!/\.[cm]?[jt]sx?$/.test(relative))continue
    const file=path.join(root,'server/src',relative)
    assert.deepEqual(violations(await readFile(file,'utf8'),file),[],relative)
  }
  assert.deepEqual(violations(await readFile(shared,'utf8'),shared,true),[])
  // No export alias or re-export shim may preserve the old predicate surface.
  const old=await import('../src/services/agent/tool-registry.ts')
  assert.deepEqual(Object.keys(old),['createToolRegistry'])
  for(const relative of ['src/services/agent/tool-registry.ts','src/services/agent/agent-service.ts','server/src/modules/agent-runtime/plan.ts','server/src/modules/agent-runtime/server-tool-contract.ts']){
    const file=path.join(root,relative),source=await readFile(file,'utf8')
    const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true)
    assert.ok(ast.statements.some(node=>ts.isImportDeclaration(node)&&node.moduleSpecifier.text.endsWith('/shared/agent-tool-input.ts')&&node.importClause?.namedBindings?.elements?.some(element=>element.name.text==='validateToolInput')),relative)
  }
})

test('exact Local path guard handles aliases, static/dynamic/URL edges and finite expressions',()=>{
  const file=path.join(root,'server/src/modules/example.ts')
  for(const source of [
    "import {validateToolInput} from '@/services/agent/tool-registry.ts'",
    "export * from '../../../src/services/agent/tool-registry.js'",
    "import type {X} from '@/services/agent/tool-registry.ts'",
    "type X=import('@/services/agent/tool-registry.ts').X",
    "await import('../../../src/services/agent/../agent/tool-registry.ts')",
    "await import('../../../src/services/agent/tool-registry.ts?version=1')",
    "await import('../../../src/services/agent/tool-registry.js#same-file')",
    "await import('../../../src/services/%61gent/tool-registry.ts')",
    "const base='@/services/agent/';await import(base+'tool-registry.ts')",
    "const base='@/services/agent/';await import(`${base}tool-registry.ts`)",
    "require(('@/services/agent/tool-registry.ts'))",
    "import x = require('@/services/agent/tool-registry.ts')",
    "new URL('../../../src/services/%61gent/tool-registry.ts',import.meta.url)",
    `await import(${JSON.stringify(pathToFileURL(local).href)})`,
    "await import(getPath())",
    "require(getPath())",
    "new URL(getPath(),import.meta.url)",
    "const url=new URL('../../../src/shared/agent-tool-input.ts',import.meta.url);url.pathname='/changed';await import(url)",
  ])assert.ok(violations(source,file).length,source)
  for(const source of [
    "import {validateToolInput} from '@/shared/agent-tool-input.ts'",
    "import {x} from '@/services/agent/agent-service.ts'",
    "const historicalPath='@/services/agent/tool-registry.ts'",
    "const name='@/shared/agent-tool-input.ts';await import(name)",
    "await import('@/shared/agent-tool-input.ts?version=1')",
    "await import(new URL('../../../src/shared/agent-tool-input.ts',import.meta.url))",
    "function f(require){require(getPath())}",
    "function f(URL){return new URL('../../../src/services/agent/tool-registry.ts')}",
    "const loader={require:()=>0};loader.require(getPath())",
    "new URL('../../../src/services/agent/tool-registry.ts','https://example.test/')",
  ])assert.deepEqual(violations(source,file),[],source)
})

test('pure boundary rejects dependencies and free platform roots, respecting local names and properties',()=>{
  for(const source of [
    "import type {PlannedTool} from '../infrastructure/repository/agent-runtime-repository.ts'",
    "export * from '../services/agent/tool-registry.ts'",
    "await import('node:fs')","require('pg')","process.env.KEY","fetch('https://example.test')",
    "globalThis['fetch']('https://example.test')","const x={fetch}","new Date()","new WeakMap()",
    "Object.assign({}, {})","Array.from([])","const api=Object;api.keys({})","const api=Number;api.isFinite(1)",
  ])assert.ok(violations(source,shared,true).length,source)
  for(const source of [
    "function f(fetch){return fetch}",
    "const x={fetch:1,process:2};const y=x.fetch+x.process",
    "const x={fetch:1};const {fetch}=x;const y=fetch",
    "const globalThis={fetch:()=>1};globalThis['fetch']()",
    "const process={env:{}};const y=process.env",
    "Object.keys({});Array.isArray([]);Number.isFinite(1);Number(1)",
  ])assert.deepEqual(violations(source,shared,true),[],source)
})

test('public type remains the five-name union and preserves predicate narrowing and PlannedTool alias',()=>{
  const file=path.join(root,'scripts/fixtures/p08-tool-input-type-contract.ts')
  const config=ts.readConfigFile(path.join(root,'tsconfig.json'),ts.sys.readFile)
  const options=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options
  const diagnostics=ts.getPreEmitDiagnostics(ts.createProgram([file],options))
  assert.equal(diagnostics.length,0,ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCanonicalFileName:x=>x,getCurrentDirectory:()=>root,getNewLine:()=> '\n'}))
})
