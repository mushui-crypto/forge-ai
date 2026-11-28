import test from 'node:test'
import assert from 'node:assert/strict'
import {createResourcePagination} from '../src/server-mode/resource-pagination.ts'
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function fixture(){let epoch=1;const accepted=[],errors=[],loading=[];const read=deferred();return {read,accepted,errors,loading,switch:()=>++epoch,options:()=>({cursor:'a /?',epoch,currentEpoch:()=>epoch,read:()=>read.promise,accept:p=>accepted.push(p),failure:e=>errors.push(e),loading:v=>loading.push(v)})}}
test('append preserves response and synchronous double activation reads once',async()=>{const f=fixture(),load=createResourcePagination();let reads=0;const options={...f.options(),read:()=>{reads++;return f.read.promise}};const a=load(options);await load(options);assert.equal(reads,1);f.read.resolve({items:[1,1],nextCursor:'next'});await a;assert.deepEqual(f.accepted,[{items:[1,1],nextCursor:'next'}]);assert.deepEqual(f.loading,[true,false])})
test('project switch or refresh suppresses stale success and releases loading',async()=>{const f=fixture(),load=createResourcePagination();const a=load(f.options());f.switch();f.read.resolve('old');await a;assert.deepEqual(f.accepted,[]);assert.deepEqual(f.loading,[true,false])})
test('old finally cannot unlock a new route request; stale error is silent',async()=>{const f=fixture(),load=createResourcePagination();const a=load(f.options());f.switch();const next=deferred();const b=load({...f.options(),read:()=>next.promise});f.read.reject(Error('old'));await a;assert.deepEqual(f.loading,[true,true]);assert.deepEqual(f.errors,[]);next.resolve('new');await b;assert.deepEqual(f.accepted,['new']);assert.deepEqual(f.loading,[true,true,false])})
test('current failure preserves error identity, releases lock and permits retry',async()=>{const f=fixture(),load=createResourcePagination(),error=Error('offline');const a=load(f.options());f.read.reject(error);await a;assert.deepEqual(f.errors,[error]);await load({...f.options(),read:async()=> 'retry'});assert.deepEqual(f.accepted,['retry'])})
test('empty cursor never requests or changes loading; resource locks are independent',async()=>{const f=fixture();await createResourcePagination()({...f.options(),cursor:null});assert.deepEqual(f.loading,[]);const a=createResourcePagination()(f.options());await createResourcePagination()({...f.options(),read:async()=> 'material'});f.read.resolve('asset');await a;assert.deepEqual(f.accepted,['material','asset'])})

test('workspace consumers share the executor while retaining routes, cursor encoding and route reset',async()=>{
  const {readFile}=await import('node:fs/promises')
  const source=await readFile(new URL('../src/server-mode/ServerModeWorkspace.tsx',import.meta.url),'utf8')
  assert.equal((source.match(/useRef\(createResourcePagination\(\)\)/g)||[]).length,2)
  assert.match(source,/assets\?limit=50&cursor=\$\{encodeURIComponent\(cursor\)\}/)
  assert.match(source,/storage\/materials\?limit=50&cursor=\$\{encodeURIComponent\(cursor\)\}/)
  assert.match(source,/if\(tab==='assets'\)\{setLoadingAssetPage\(false\);setLoadingMaterialPage\(false\)/)
  assert.doesNotMatch(source,/loadingAssetPage\)return|loadingMaterialPage\)return/)
})
