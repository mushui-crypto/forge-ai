import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFile,writeFile,unlink} from 'node:fs/promises'

const frozen=await readFile(new URL('../fixtures/resource-router-17c878a.ts.txt',import.meta.url),'utf8')
assert.equal(createHash('sha256').update(frozen).digest('hex'),'a8aca4089ea67efd388183a42da8f0ee32dfdecc1e44f0be1175b73b61acbe03')
// Import exact base bytes beside the original dependencies, including on shallow CI clones.
const baselineURL=new URL(`../../server/src/api/.resource-baseline-${randomUUID()}.ts`,import.meta.url)
let baseline
try{await writeFile(baselineURL,frozen);baseline=await import(baselineURL.href)}finally{await unlink(baselineURL).catch(()=>{})}
export const createFrozenBusinessApiHandler=baseline.createBusinessApiHandler
