import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFile,writeFile,unlink} from 'node:fs/promises'

const frozen=await readFile(new URL('../fixtures/canvas-output-router-ff171af.ts.txt',import.meta.url),'utf8')
assert.equal(createHash('sha256').update(frozen).digest('hex'),'52904cbc45f66e5daed7a67c11ec32cb10d8dfe5133885e43627e8ca1400b77b')
// Import exact base bytes beside the original dependencies, including on shallow CI clones.
const baselineURL=new URL(`../../server/src/api/.trace-baseline-${randomUUID()}.ts`,import.meta.url)
let baseline
try{await writeFile(baselineURL,frozen);baseline=await import(baselineURL.href)}finally{await unlink(baselineURL).catch(()=>{})}
export const createFrozenBusinessApiHandler=baseline.createBusinessApiHandler
