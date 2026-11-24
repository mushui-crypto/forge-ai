import {randomUUID} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {normalizeSkill} from '../server/src/modules/asset-skills/contract.ts'
import {runAssetWorker} from '../server/src/modules/asset-skills/worker-client.ts'

const [name,source,output,intent=name] = process.argv.slice(2)
const skill = normalizeSkill(name)
if (!skill || !source || !output) {
  console.error('Usage: node --experimental-strip-types scripts/asset-skill.mjs <skill> <image> <new-output-directory> [intent]')
  process.exit(2)
}
const controller = new AbortController()
process.once('SIGINT', () => controller.abort())
try {
  const dir = resolve(output)
  await mkdir(dir)
  const result = await runAssetWorker({
    key:randomUUID(),skill,assetId:'standalone-source',intent,bytes:await readFile(source),signal:controller.signal,
  })
  await Promise.all([
    writeFile(join(dir,'preview.png'),result.preview,{flag:'wx'}),
    writeFile(join(dir,'assets.zip'),result.bundle,{flag:'wx'}),
    writeFile(join(dir,'manifest.json'),JSON.stringify(result.manifest,null,2),{flag:'wx'}),
  ])
  console.log(JSON.stringify({output:dir,status:result.manifest.status,runId:result.manifest.run_id}))
} catch (error) {
  console.error(error instanceof Error ? error.message : 'ASSET_SKILL_FAILED')
  process.exitCode=1
}
