import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {snapshot,violations} from './item29-dependency-snapshot.mjs'
test('classified graph, boundaries and SCC in isolated repository',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'item29-'))
 const sources={
  'src/a.ts':`import {type T,v} from '@/shared/b.js'; export {type T,v} from './shared/b'; import type X = require('./shared/b'); import('./shared/b.ts'); require('./shared/b'); import(new URL('./shared/b.ts',import.meta.url)); function probe(require: any){require('pg')} import './a.css'`,
  'src/shared/b.ts':`export type T = string; export const v=1; import '../a'`,
  'src/a.css':'',
  'server/src/a.ts':`import '../../src/shared/b'`,
  'src/loader.cjs':`function valid(require){const r=require;r('pg')}`,
 }
 try{
  fs.writeFileSync(path.join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{moduleResolution:'bundler',module:'esnext',baseUrl:'.',paths:{'@/*':['src/*']}}}))
  for(const [f,s] of Object.entries(sources)){fs.mkdirSync(path.dirname(path.join(root,f)),{recursive:true});fs.writeFileSync(path.join(root,f),s)}
  const files=Object.keys(sources).filter(f=>/\.(ts|cjs)$/.test(f))
  const g=snapshot(root,files)
  assert.deepEqual(g,snapshot(root,files));assert.equal(g.diagnostics.length,0)
  assert.equal(g.scc.runtime.length,1);assert.equal(g.edges.filter(e=>e.status==='asset').length,1)
  assert.equal(g.edges.filter(e=>e.kind==='type').length,3)
  assert.equal(g.edges.filter(e=>e.form==='loader-call').length,1)
  assert.equal(g.edges.filter(e=>e.form==='dynamic'&&e.status==='internal').length,2)
  assert.deepEqual(violations(g),[])
  fs.writeFileSync(path.join(root,'src/loader.cjs'),`const r=require;r('pg')`)
  assert.ok(violations(snapshot(root,files)).some(e=>e.from==='src/loader.cjs'))
  fs.writeFileSync(path.join(root,'src/loader.cjs'),sources['src/loader.cjs'])
  const negative=[`import 'pg'`,`export * from '../server/src/a'`,`import('@aws-sdk/client-s3')`,`require('../server/src/a')`,`import(target)`,`import './missing'`, `import(new URL('../server/src/a.ts',import.meta.url))`, `export {type T,v} from '../server/src/a'`, `import {type T,v} from '../server/src/a'`, `import {createRequire as make} from 'node:module'; const load=make(import.meta.url);const again=load;again('pg')`, `import('@/../server/src/a.ts')`]
  for(const source of negative){fs.writeFileSync(path.join(root,'src/a.ts'),source);assert.ok(violations(snapshot(root,files)).length,source)}
  const independent=[`const r=require;r('pg')`, `import * as m from 'node:module';const r=m.createRequire(import.meta.url);r('pg')`, `import * as m from 'node:module';const {createRequire:make}=m;const r=make(import.meta.url);r('pg')`, `const {createRequire}=require('node:module');const r=createRequire(import.meta.url);r('pg')`, `const r=require; r(target)`, `consume(require)`, `import * as m from 'node:module'; const make=m[key];make(import.meta.url)('pg')`]
  for(const source of independent){fs.writeFileSync(path.join(root,'src/a.ts'),source);assert.ok(violations(snapshot(root,files)).length,source)}
  for(const source of [`const {createRequire:make}=await import('node:module');const r=make(import.meta.url);r('pg')`, `import * as m from 'node:module'; const box={r:m.createRequire(import.meta.url)};box.r('pg')`]){fs.writeFileSync(path.join(root,'src/a.ts'),source);assert.ok(violations(snapshot(root,files)).length,source)}
  fs.writeFileSync(path.join(root,'src/a.ts'),`function probe(require:any){const r=require;r('pg')} const m={createRequire:()=>()=>1};m.createRequire()('pg'); import type {T} from './shared/b'; import './a.css'`)
  assert.deepEqual(violations(snapshot(root,files)),[])
  fs.writeFileSync(path.join(root,'src/a.ts'),`import type {T} from '../server/src/a'; import '@/shared/b'`)
  assert.deepEqual(violations(snapshot(root,files)),[])
  fs.writeFileSync(path.join(root,'server/src/a.ts'),`import '../../src/services/legacy'`)
  assert.ok(violations(snapshot(root,files)).length)
 }finally{fs.rmSync(root,{recursive:true,force:true})}
})
