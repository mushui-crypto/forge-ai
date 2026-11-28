import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {readFile,readdir,access} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createImportBoundaryGuard} from './lib/import-boundary.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const legacy=path.join(root,'src/services/export')
const shared=path.join(root,'src/shared/export-file-builder.ts')
const violations=createImportBoundaryGuard({root,forbidden:legacy,globals:new Map([
    ['Blob',[]],['BlobPart',[]],['TextEncoder',[]],['Uint8Array',[]],['DataView',[]],
    ['Error',[]],['Promise',[]],['Record',[]],['Array',['from']],['crypto',['subtle.digest']],
  ])})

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
