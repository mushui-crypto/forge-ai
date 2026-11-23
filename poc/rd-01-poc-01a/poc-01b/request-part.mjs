import { randomUUID, createHash } from 'node:crypto'
import { open, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { TokenBoxAdapter, isModelOutcomeUnknown } from '../../../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import { getTokenBoxConfig } from '../../../server/tokenbox-gateway.mjs'

const kind = process.argv[2]
const stages = ['weapon', 'outfit', 'hair']
if (!stages.includes(kind) || process.argv[3] !== '--dispatch-once') {
  throw Error('Specify a supported part and explicit --dispatch-once')
}
const previous = stages[stages.indexOf(kind) - 1]
if (previous) {
  const gate = JSON.parse(await readFile(new URL(`./evidence/${previous}-acceptance.json`, import.meta.url), 'utf8'))
  const accepted = gate.basicValidation === 'passed' && gate.assembly === 'passed'
  const evaluated = accepted || gate.classification === 'rejected'
  if (gate.part !== previous || (kind === 'outfit' ? !accepted : !evaluated)) {
    throw Error('Previous stage gate not satisfied')
  }
}
const config = getTokenBoxConfig()
if (!config.image.configured || config.image.modelId !== 'gpt-image-2.6' ||
    new URL(config.baseUrl).origin !== 'https://tokenbox.you' || process.env.FORGE_AI_ENABLED !== 'true') {
  throw Error('Expected enabled TokenBox gpt-image-2.6 server configuration')
}

const path = name => new URL(name, import.meta.url)
const prompt = (await readFile(path(`./reference/${kind}-prompt.txt`), 'utf8')).trim()
const reference = await readFile(path(`./reference/${kind}.png`))
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const receipt = path(`./raw/${kind}-request.json`)
const asset = path(`./raw/${kind}-original.png`)
const record = {
  provider: 'TokenBox', model: config.image.modelId, kind,
  invocationId: randomUUID(), startedAt: new Date().toISOString(),
  endpoint: '/v1/images/edits',
  input: {n: 1, size: '1024x1024', response_format: 'b64_json', prompt,
    reference: {file: `reference/${kind}.png`, sha256: sha256(reference)}},
  pricing: {publicModelPrice: 0.14, currency: null, unit: null, estimated: null, charged: null},
  status: 'dispatch_pending', requestId: null, usage: null, output: null,
}
// Create the receipt before dispatch. A timeout or process failure never frees this attempt.
const lock = await open(receipt, 'wx')
await lock.writeFile(JSON.stringify(record, null, 2) + '\n')
await lock.close()

let fetchCount = 0
const adapter = new TokenBoxAdapter(process.env, (url, options) => {
  if (fetchCount !== 0) throw Error('Additional generation request blocked')
  fetchCount++
  return fetch(url, options)
})

try {
  const result = await adapter.image({
    projectId: 'rd-01-poc-01b', taskId: kind, source: 'rd01.isolated',
    invocationId: record.invocationId, prompt, size: record.input.size,
    reference: {bytes: reference, mediaType: 'image/png'},
  })
  record.requestId = result.requestId
  record.usage = result.usage
  await writeFile(asset, result.bytes, {flag: 'wx'})
  record.output = {file: `raw/${kind}-original.png`, sha256: sha256(result.bytes), bytes: result.bytes.length}
  record.status = 'response_saved'
  const meta = await sharp(result.bytes).metadata()
  Object.assign(record.output, {format: meta.format, width: meta.width, height: meta.height, hasAlpha: meta.hasAlpha})
} catch (error) {
  if (record.status !== 'response_saved') {
    record.requestId = error.requestId ?? record.requestId
    record.usage = error.usage ?? record.usage
    record.status = fetchCount ? (isModelOutcomeUnknown(error) ? 'outcome_unknown' : 'failed') : 'not_dispatched'
  }
  record.error = error.kind ?? (record.output ? 'output_decode_failed' : 'local_error')
  process.exitCode = 1
} finally {
  record.dispatches = fetchCount
  record.finishedAt = new Date().toISOString()
  await writeFile(receipt, JSON.stringify(record, null, 2) + '\n')
  console.log(JSON.stringify({status: record.status, dispatches: fetchCount, output: record.output}))
}
