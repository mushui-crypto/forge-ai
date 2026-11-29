import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFile,writeFile,unlink} from 'node:fs/promises'

const frozen=await readFile(new URL('../fixtures/project-trace-router-2cf567f.ts.txt',import.meta.url),'utf8')
assert.equal(createHash('sha256').update(frozen).digest('hex'),'f9bfc72965ad5e6d777db2ca60cee0d959e06e2639fe69213cc9526a310ec1d5')
// Import exact base bytes beside the original dependencies, including on shallow CI clones.
const baselineURL=new URL(`../../server/src/api/.trace-baseline-${randomUUID()}.ts`,import.meta.url)
let baseline
try{await writeFile(baselineURL,frozen);baseline=await import(baselineURL.href)}finally{await unlink(baselineURL).catch(()=>{})}
export const createFrozenBusinessApiHandler=baseline.createBusinessApiHandler
