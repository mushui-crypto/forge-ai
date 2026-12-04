import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import sharp from 'sharp'
import { CreateBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

process.loadEnvFile('.env')
process.loadEnvFile('.env.postgres')

if (process.env.P085_D_CHARACTER_MULTIVIEW_LIVE !== '1') {
  throw new Error('Set P085_D_CHARACTER_MULTIVIEW_LIVE=1 to authorize this live acceptance script.')
}
if (!process.env.TOKENBOX_BASE_URL || !process.env.TOKENBOX_LLM_API_KEY || !process.env.TOKENBOX_IMAGE_API_KEY) {
  throw new Error('TOKENBOX_BASE_URL, TOKENBOX_LLM_API_KEY and TOKENBOX_IMAGE_API_KEY are required.')
}
if (!process.env.TOKENBOX_IMAGE_MODEL_ID) throw new Error('TOKENBOX_IMAGE_MODEL_ID is required.')
process.env.FORGE_S3_ENDPOINT ||= 'http://127.0.0.1:9000'
process.env.FORGE_S3_REGION ||= 'us-east-1'
process.env.FORGE_S3_BUCKET ||= 'forge-p085d-generated-assets'
process.env.FORGE_S3_ACCESS_KEY_ID ||= 'forge-local-s3'
process.env.FORGE_S3_SECRET_ACCESS_KEY ||= 'forge-local-only-secret'
process.env.FORGE_S3_FORCE_PATH_STYLE ||= 'true'

const port = Number(process.env.FORGE_ASSET_WORKER_PORT || 4318)
const token = `local-multiview-${randomUUID()}-acceptance-token`
process.env.FORGE_ASSET_WORKER_URL = `http://127.0.0.1:${port}`
process.env.FORGE_ASSET_WORKER_TOKEN = token
const workerEnv = {
  ...process.env,
  FORGE_AI_ENABLED: 'true',
  FORGE_ASSET_WORKER_PORT: String(port),
  FORGE_ASSET_WORKER_TOKEN: token,
  TOKENBOX_IMAGE_MODEL_ID: process.env.TOKENBOX_IMAGE_MODEL_ID,
}
const worker = spawn(process.execPath, ['--experimental-strip-types', 'server/src/modules/asset-skills/worker.ts'], {
  cwd: process.cwd(), env: workerEnv, stdio: ['ignore', 'pipe', 'pipe'],
})
let workerError = ''
worker.stderr.on('data', chunk => { workerError += String(chunk) })
const stopWorker = () => { if (!worker.killed) worker.kill('SIGTERM') }
process.once('exit', stopWorker)
try {
  const healthUrl = `http://127.0.0.1:${port}/health`
  let health
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch(healthUrl, { headers: { authorization: `Bearer ${token}` } })
      if (response.ok) { health = await response.json(); break }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  assert.equal(health?.configured, true, JSON.stringify({ health, workerError }))
  assert.ok(health.skills?.includes('character-multiview'), JSON.stringify(health))

  const source = await sharp({
    create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: Buffer.from('<svg width="512" height="512"><circle cx="256" cy="170" r="64" fill="#e5a06a"/><rect x="170" y="230" width="172" height="190" rx="48" fill="#6d8cff"/><rect x="118" y="280" width="52" height="28" rx="14" fill="#6d8cff"/><rect x="342" y="280" width="52" height="28" rx="14" fill="#6d8cff"/><rect x="190" y="410" width="46" height="82" rx="20" fill="#26324f"/><rect x="276" y="410" width="46" height="82" rx="20" fill="#26324f"/></svg>') }]).png().toBuffer()

  const { runAssetWorker } = await import('../server/src/modules/asset-skills/worker-client.ts')
  const result = await runAssetWorker({
    key: `p085d-multiview-${randomUUID()}`,
    skill: 'character-multiview',
    assetId: `local-source-${randomUUID()}`,
    intent: 'Generate and validate all eight directions for this character reference: front, front_right, right, back_right, back, back_left, left, front_left. Keep one consistent character, pose, camera and scale.',
    bytes: source,
    signal: AbortSignal.timeout(20 * 60 * 1000),
  })

  assert.equal(result.manifest.skill, 'character-multiview')
  assert.ok(['passed', 'needs_review'].includes(result.manifest.status))
  assert.equal(result.layers.length, 8)
  const directions = result.layers.map(layer => layer.direction)
  const storage = new S3Client({
    region: process.env.FORGE_S3_REGION, endpoint: process.env.FORGE_S3_ENDPOINT, forcePathStyle: true,
    credentials: { accessKeyId: process.env.FORGE_S3_ACCESS_KEY_ID, secretAccessKey: process.env.FORGE_S3_SECRET_ACCESS_KEY },
  })
  const bucket = process.env.FORGE_S3_BUCKET
  await storage.send(new CreateBucketCommand({ Bucket: bucket })).catch(error => {
    if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error?.name)) throw error
  })
  const storagePrefix = `p085d-character-multiview/${randomUUID()}`
  const objects = [
    { name: 'preview.png', bytes: result.preview, type: 'image/png' },
    { name: 'bundle.zip', bytes: result.bundle, type: 'application/zip' },
    ...result.layers.map(layer => ({ name: `${layer.direction}.png`, bytes: layer.bytes, type: 'image/png' })),
  ]
  for (const object of objects) {
    const key = `${storagePrefix}/${object.name}`
    await storage.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: object.bytes, ContentType: object.type }))
    const head = await storage.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    assert.equal(Number(head.ContentLength), object.bytes.length, `${object.name} storage size mismatch`)
  }
  console.log(JSON.stringify({ storage: 'rustfs', bucket, prefix: storagePrefix, objects: objects.length }))
  assert.deepEqual(new Set(directions).size, 8)
  for (const layer of result.layers) {
    const metadata = await sharp(layer.bytes).metadata()
    assert.equal(metadata.format, 'png')
    assert.equal(metadata.hasAlpha, true)
    const { data, info } = await sharp(layer.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let opaque = 0
    let transparent = 0
    for (let index = 3; index < data.length; index += info.channels) {
      if (data[index] === 0) transparent++
      if (data[index] === 255) opaque++
    }
    assert.ok(opaque > 0, `${layer.direction} has no opaque pixels`)
    assert.ok(transparent > 0, `${layer.direction} has no transparent pixels`)
    console.log(JSON.stringify({ direction: layer.direction, bytes: layer.bytes.length, width: metadata.width, height: metadata.height, alpha: { opaque, transparent } }))
  }
  console.log(JSON.stringify({ stage: 'character_multiview_live', status: result.manifest.status, directions, previewBytes: result.preview.length, bundleBytes: result.bundle.length }))
} finally {
  stopWorker()
  await once(worker, 'exit').catch(() => {})
}
