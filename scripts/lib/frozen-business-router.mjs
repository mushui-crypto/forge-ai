import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFile,writeFile,unlink} from 'node:fs/promises'

const snapshots={
  'canvas-output':['canvas-output-router-ff171af.ts.txt','52904cbc45f66e5daed7a67c11ec32cb10d8dfe5133885e43627e8ca1400b77b'],
  'project-trace':['project-trace-router-2cf567f.ts.txt','f9bfc72965ad5e6d777db2ca60cee0d959e06e2639fe69213cc9526a310ec1d5'],
  resource:['resource-router-17c878a.ts.txt','a8aca4089ea67efd388183a42da8f0ee32dfdecc1e44f0be1175b73b61acbe03'],
}

export async function loadFrozenBusinessApiHandler(name){
  const [filename,digest]=snapshots[name]
  const frozen=await readFile(new URL('../fixtures/'+filename,import.meta.url),'utf8')
  assert.equal(createHash('sha256').update(frozen).digest('hex'),digest)
  // All three revisions used the byte-identical stable() kept by this independent test fixture.
  const oldImport="import {stable} from '../../../src/infrastructure/repository/shared.ts'"
  assert.ok(frozen.startsWith(oldImport+'\n'))
  const fixtureImport="import {stable} from '../../../scripts/fixtures/value-identity-baseline.ts'"
  const url=new URL('../../server/src/api/.router-baseline-'+randomUUID()+'.ts',import.meta.url)
  await writeFile(url,fixtureImport+frozen.slice(oldImport.length),{flag:'wx'})
  try{return (await import(url.href)).createBusinessApiHandler}
  finally{await unlink(url)}
}
