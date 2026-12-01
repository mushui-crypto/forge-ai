import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {snapshot} from './item29-dependency-snapshot.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const readers=['output-reader','output-card-canvas','output-card-export'].map(name=>`server/src/modules/workflow-runtime/${name}.ts`)
const leaf='server/src/shared/byte-sha256.ts'

test('Workflow read and export runtime closures exclude staging and quota ownership',()=>{
 const graph=snapshot(root)
 for(const start of readers){
  const seen=new Set([start]),pending=[start]
  while(pending.length){
   const current=pending.pop()
   for(const edge of graph.edges)if(edge.from===current&&edge.kind==='runtime'&&edge.status==='internal'&&!seen.has(edge.to)){
    seen.add(edge.to);pending.push(edge.to)
   }
  }
  assert.ok(seen.has(leaf),`${start} must use the byte owner`)
  for(const forbidden of ['output-staging.ts','output-quota.ts'])
   assert.ok(![...seen].some(file=>file.endsWith('/'+forbidden)),`${start} reaches ${forbidden}`)
  if(start!=='server/src/modules/workflow-runtime/output-reader.ts')
   assert.ok(!seen.has('server/src/persistence/postgres.ts'),`${start} must accept its injected DB without loading the PG composition`)
 }
 const edges=graph.edges.filter(edge=>edge.from===leaf)
 assert.equal(edges.length,1)
 assert.equal(edges[0].spec,'node:crypto')
 const staging=readFileSync(path.join(root,'server/src/modules/workflow-runtime/output-staging.ts'),'utf8')
 assert.doesNotMatch(staging,/export\s+(?:const|function|\{)[^\n]*\bmediaSha\b/,'old digest export must remain deleted')
})

test('Actual stripped-type read imports do not load staging or require PG for injected Card consumers',()=>{
 for(const file of readers){
  const script=`import {registerHooks} from 'node:module';
registerHooks({resolve(specifier,context,next){
 if(${file.includes('output-card-')}&&specifier==='pg')throw Error('read import required PG composition');
 return next(specifier,context);
},load(url,context,next){
 if(/\\/(output-staging|output-quota)\\.ts$/.test(url))throw Error('read import evaluated writer '+url);
 return next(url,context);
}});
await import(${JSON.stringify(pathToFileURL(path.join(root,file)).href)});`
  const result=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',script],{cwd:root,encoding:'utf8'})
  assert.equal(result.status,0,`${file}\n${result.stderr}`)
 }
})
