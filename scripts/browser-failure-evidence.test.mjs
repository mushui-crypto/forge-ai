import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createBrowserEvidence,withBrowserFailureEvidence} from './lib/browser-failure-evidence.mjs'

test('bounded evidence excludes payloads and unknown strings, saves only on failure and preserves error identity',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'evidence-contract-'))
 try{
  const evidence=createBrowserEvidence()
  for(let i=0;i<300;i++)evidence.record('cdp',{id:i,method:'Input.dispatchKeyEvent',params:{text:'private'},url:'https://private/?token=secret',consumer:'private',tag:'private'})
  assert.equal(evidence.snapshot().length,256)
  assert.equal(evidence.snapshot()[0].id,44)
  assert.ok(!JSON.stringify(evidence.snapshot()).includes('private'))
  await withBrowserFailureEvidence(async e=>e.record('click',{trusted:true}),{directory})
  assert.deepEqual(await readdir(directory),[])
  const failure=Error('private original error')
  await assert.rejects(withBrowserFailureEvidence(async e=>{e.record('click',{trusted:true});throw failure},{directory}),e=>e===failure)
  const files=await readdir(directory);assert.equal(files.length,1)
  const artifact=JSON.parse(await readFile(join(directory,files[0]),'utf8'))
  assert.equal(artifact.records[0].trusted,true)
  assert.ok(!JSON.stringify(artifact).includes('private'))
 }finally{await rm(directory,{recursive:true,force:true})}
})

test('controlled assertion in a child process stays nonzero and writes a failure attachment',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'evidence-negative-'))
 try{
  const module=new URL('./lib/browser-failure-evidence.mjs',import.meta.url).href
  const result=spawnSync(process.execPath,['--input-type=module','-e',`import assert from 'node:assert/strict';import {withBrowserFailureEvidence} from ${JSON.stringify(module)};await withBrowserFailureEvidence(async e=>{e.record('point',{x:1,y:2});assert.fail('controlled negative')},{directory:${JSON.stringify(directory)}})`],{encoding:'utf8'})
  assert.equal(result.status,1)
  assert.match(result.stderr,/controlled negative/)
  const files=await readdir(directory);assert.equal(files.length,1)
  const {records}=JSON.parse(await readFile(join(directory,files[0]),'utf8'))
  assert.equal(records[0].kind,'point')
 }finally{await rm(directory,{recursive:true,force:true})}
})
