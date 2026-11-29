import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,access} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setImmediate as nextTurn} from 'node:timers/promises'
import {createServer,optimizeDeps,resolveConfig} from 'vite'
import {createMaterialFixture,materialFixtureRuntime} from './lib/item35-browser-fixture.mjs'

test('old shared optimizer replaces files beneath a live fixture and returns 504',{timeout:60000},async t=>{
 const cacheDir=await mkdtemp(join(tmpdir(),'forge-item35-old-cache-'))
 const options={cacheDir,server:{host:'127.0.0.1',port:0},optimizeDeps:{include:['react','react-dom/client'],noDiscovery:true}}
 const first=await createServer({...options,plugins:[{name:'owned-image-http'}]})
 let optimizing
 const entered=Promise.withResolvers(),release=Promise.withResolvers()
 t.after(async()=>{release.resolve();await optimizing;await first.close();await rm(cacheDir,{recursive:true,force:true})})
 await first.listen()
 // This probe moves the cache out of the repo to avoid touching another fixture.
 // Address that actual cache, rather than accidentally requesting the repo default.
 const artifactUrl=first.resolvedUrls.local[0]+'@fs'+cacheDir+'/deps/'
 const original=await fetch(artifactUrl+'react.js')
 assert.equal(original.status,200)
 const dependencyFile=join(cacheDir,'deps','react-dom_client.js')
 await access(dependencyFile)
 assert.ok(first.environments.client.depsOptimizer.metadata.optimized['react-dom/client'])
 const second=await resolveConfig({...options,plugins:[{name:'thumbnail-consumer-http'}],optimizeDeps:{...options.optimizeDeps,esbuildOptions:{plugins:[{
  name:'hold-second-optimizer',setup(build){build.onStart(()=>{entered.resolve();return release.promise})},
 }]}}},'serve')
 optimizing=optimizeDeps(second)
 await entered.promise
 try{
  assert.equal(first.config.cacheDir,second.cacheDir)
  await assert.rejects(access(dependencyFile))
  // React's previously transformed response may still be in the server module graph.
  // ReactDOM is registered by the optimizer but has not yet been requested by this fixture.
  const interrupted=await fetch(artifactUrl+'react-dom_client.js')
  assert.equal(interrupted.status,504)
  assert.equal(interrupted.statusText,'Outdated Optimize Dep')
  console.log(JSON.stringify({oldFixture:{initialReactStatus:original.status,registeredReactDomFileRemoved:true,duringOtherOptimizer:interrupted.status,reason:interrupted.statusText}}))
 }finally{release.resolve()}
})

test('material fixtures own caches and normal runtime graph is ready before navigation',{timeout:60000},async t=>{
 const first=await createMaterialFixture({server:{host:'127.0.0.1',port:0},plugins:[{name:'owned-image-http'}]})
 const second=await createMaterialFixture({server:{host:'127.0.0.1',port:0},plugins:[{name:'thumbnail-consumer-http'}]})
 const dirs=[first.config.cacheDir,second.config.cacheDir]
 t.after(async()=>{await Promise.all([first.close(),second.close()]);for(const dir of dirs)await assert.rejects(access(dir))})
 assert.notEqual(...dirs)
 await Promise.all([first.listen(),second.listen()])
 for(const server of [first,second]){
  const runtime=await fetch(server.resolvedUrls.local[0]+materialFixtureRuntime.slice(1))
  assert.equal(runtime.status,200)
  const code=await runtime.text()
  assert.match(code,/\?v=/)
  const deps=[...code.matchAll(/from "([^"\n]+\?v=[^"\n]+)"/g)].map(match=>match[1])
  assert.ok(deps.length>=2,'React and ReactDOM use normal versioned imports')
  for(const dep of deps)assert.equal((await fetch(new URL(dep,server.resolvedUrls.local[0]))).status,200)
 }
 console.log(JSON.stringify({newFixture:{independentCaches:true,readyVersionedDependencies:true}}))
})

test('failed runtime waits for scan and optimizer shutdown before removing its cache',{timeout:60000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),failed=Promise.withResolvers(),stopped=Promise.withResolvers()
 let scanEnded=false
 const closeObservations=[]
 const server=await createMaterialFixture({server:{host:'127.0.0.1',port:0},optimizeDeps:{include:['react'],esbuildOptions:{plugins:[{
  name:'controlled-scan-lifecycle',setup(build){
   if(build.initialOptions.write===false){
    build.onStart(()=>{entered.resolve();return release.promise})
    build.onEnd(()=>{scanEnded=true})
   }
  },
 }]}},plugins:[{
  name:'runtime-fails-while-scanning',enforce:'pre',
  async load(id){if(id.includes('item35-runtime')){await entered.promise;failed.resolve();throw Error('controlled-runtime-failure')}},
  configureServer(vite){
   const optimizer=vite.environments.client.depsOptimizer,close=optimizer.close.bind(optimizer)
   optimizer.close=async()=>{closeObservations.push(scanEnded);try{await close()}finally{stopped.resolve()}}
  },
 }]})
 t.after(async()=>{release.resolve();await server.close()})
 const startup=server.listen()
 // Observe rejection immediately, without changing which error the test asserts.
 const rejected=assert.rejects(startup,/controlled-runtime-failure/)
 await entered.promise;await failed.promise;await nextTurn()
 assert.deepEqual(closeObservations,[],'scan must settle before optimizer cancellation snapshots its result')
 release.resolve();await rejected;await stopped.promise
 assert.ok(closeObservations.length>0&&closeObservations.every(Boolean))
 await assert.rejects(access(server.config.cacheDir))
 await nextTurn() // lifecycle barrier + a later I/O turn, not an arbitrary sleep window
 await assert.rejects(access(server.config.cacheDir))
})

test('shutdown reports optimizer errors instead of swallowing them',async()=>{
 const expected=Error('controlled-close-failure')
 const server=await createMaterialFixture({plugins:[{name:'close-failure-observer',configureServer(vite){
  const optimizer=vite.environments.client.depsOptimizer,close=optimizer.close.bind(optimizer)
  optimizer.close=async()=>{await close();throw expected}
 }}]})
 await assert.rejects(server.close(),error=>error instanceof AggregateError&&error.errors.includes(expected))
 await assert.rejects(access(server.config.cacheDir))
})
