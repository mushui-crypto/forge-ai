import assert from 'node:assert/strict'
import {randomUUID, createHash} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import test from 'node:test'
import sharp from 'sharp'
import {createForgeApi} from '../server/src/app.ts'
import {ModelProviderError, TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {createPostgresPool, migratePostgres} from '../server/src/persistence/postgres.ts'
import {createD2TextRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {NodeExecutorRegistry} from '../server/src/modules/workflow-runtime/executor.ts'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'

const database = process.env.FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE
const textModel = 'fixture-output-text'
const imageModel = 'gpt-image-2.6'
const usage = {inputTokens: 3, outputTokens: 5, totalTokens: 8}
const sourceText = '一个输入。Original premise.'
const instructionText = '修改输入 C. Add a second sentence.'
const changedInstruction = '输入 C 已更新. Preserve the opening.'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  })
}

async function startStorage(t) {
  const objects = new Map()
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (req.method === 'PUT') {
      if (req.headers['x-amz-copy-source']) {
        const source = '/' + decodeURIComponent(req.headers['x-amz-copy-source']).replace(/^\//, '')
        const bytes = objects.get(source)
        if (!bytes) return res.writeHead(404).end()
        objects.set(path, bytes)
        res.setHeader('content-type', 'application/xml')
        res.end('<CopyObjectResult><ETag>"fixture"</ETag><LastModified>2026-01-01T00:00:00Z</LastModified></CopyObjectResult>')
        return
      }
      if (path !== '/forge-phase-b-fixture') {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        objects.set(path, Buffer.concat(chunks))
      }
      res.end()
      return
    }
    const bytes = objects.get(path)
    if (req.method === 'GET' && bytes) {
      res.setHeader('content-length', bytes.length)
      res.end(bytes)
      return
    }
    res.writeHead(404).end()
  })
  const settings = {
    FORGE_S3_ENDPOINT: await listen(server), FORGE_S3_BUCKET: 'forge-phase-b-fixture',
    FORGE_S3_ACCESS_KEY_ID: 'fixture-key', FORGE_S3_SECRET_ACCESS_KEY: 'fixture-secret',
    FORGE_S3_FORCE_PATH_STYLE: 'true', FORGE_OUTPUT_RUN_MEDIA_BYTES: '1048576',
    FORGE_OUTPUT_PROJECT_MEDIA_BYTES: '4194304', FORGE_OUTPUT_PROJECT_STAGING_BYTES: '1048576',
  }
  const previous = new Map(Object.keys(settings).map(name => [name, process.env[name]]))
  Object.assign(process.env, settings)
  t.after(async () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await close(server)
  })
  return objects
}

test('Canvas Workflow Output phase B uses the normal API, Scheduler and committed slots', {
  skip: database ? false : 'A fresh isolated FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE is required', timeout: 120_000,
}, async t => {
  const url = new URL(database)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/forge_output_b_fixture_[a-f0-9]{16}$/)
  assert.equal(process.env.NODE_ENV, 'test')
  const pool = createPostgresPool(database, {max: 12})
  t.after(() => pool.end())
  assert.equal((await pool.query("SELECT to_regclass('public.projects') AS projects")).rows[0].projects, null,
    'Requires an empty disposable database')
  await migratePostgres(pool)

  const objects = await startStorage(t)
  let beforeTextReturn
  const textCalls = []
  const imageCalls = []
  const pngs = await Promise.all(['#246385','#a9376b','#338f48'].map(background =>
    sharp({create: {width: 3, height: 2, channels: 3, background}}).png().toBuffer()))
  const textProvider = {async generateText(input) {
    const text = `Fixture text ${textCalls.length + 1} Café`
    textCalls.push({prompt: input.prompt, image: input.image, text})
    if (input.prompt.includes('Reject fixture dispatch.')) throw new ModelProviderError('rejected')
    if (input.prompt.includes('Uncertain fixture dispatch.')) throw new ModelProviderError('unavailable')
    await beforeTextReturn?.()
    return {text, requestId: `fixture-text-${textCalls.length}`, usage}
  }}
  let rejectImage = false
  const image = {model: imageModel, dispatchLimit: 60, referenceImages: true, resolutionSelection: true, async generate(input) {
    const bytes = pngs[imageCalls.length % pngs.length]
    imageCalls.push({prompt: input.prompt, reference: input.reference, size: input.size, bytes})
    if (rejectImage) throw new ModelProviderError('rejected')
    return {bytes, modelId: imageModel, requestId: `fixture-image-${imageCalls.length}`, usage}
  }}
  const maxPromptBytes = 8192
  const {registry, executors} = createD2TextRuntime(textProvider,
    {projectId: null, model: textModel, dispatchLimit: 60, maxPromptBytes, maxOutputTokens: 64, timeoutMs: 8000}, 'stub', image)
  const corsOrigins = new Set()
  const adapter = new TokenBoxAdapter({}, async () => assert.fail('Unexpected external provider invocation'))
  const api = createForgeApi({environment: 'test', corsOrigins, registrationEnabled: true, maxBodyBytes: 262_144,
    sessionTtlSeconds: 3600, sessionIdleSeconds: 1800, loginFailureLimit: 5, loginFailureWindowSeconds: 60},
  pool, undefined, {registry, projectId: null, model: textModel, imageModel, maxPromptBytes,
    simulation: true, multiImageFixture: true, dispatchLimits: {text: 60, image: 60}}, adapter)
  const http = createServer((req, res) => {
    void api.handle(req, res).then(handled => {
      if (!handled) res.writeHead(404).end()
    }).catch(error => res.writeHead(500).end(error.name))
  })
  const origin = await listen(http)
  corsOrigins.add(origin)
  t.after(() => close(http))

  async function request(path, {actor, body, method = body === undefined ? 'GET' : 'POST', key = randomUUID()} = {}) {
    const response = await fetch(origin + path, {method, headers: {origin, 'content-type': 'application/json',
      'idempotency-key': key, ...(actor ? {cookie: actor.cookie, 'x-csrf-token': actor.csrfToken} : {})},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}), signal: AbortSignal.timeout(15_000)})
    return {status: response.status, headers: response.headers, ...await response.json()}
  }

  async function expect(path, status, options) {
    const response = await request(path, options)
    assert.equal(response.status, status, `${options?.method ?? (options?.body === undefined ? 'GET' : 'POST')} ${path}: ${JSON.stringify(response.error)}`)
    return response.data
  }

  async function register() {
    const response = await request('/api/v1/auth/register', {body: {email: `output-b-${randomUUID()}@example.test`,
      password: 'Fixture-Only-Output-Password-42!', displayName: 'Output Phase B Fixture'}})
    assert.equal(response.status, 201, JSON.stringify(response.error))
    return {...response.data, cookie: response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')}
  }

  function node(type, parameters, version = 1) {
    const manifest = registry.manifests.find(candidate => candidate.typeId === type &&
      candidate.nodeSchemaVersion === version && candidate.executable)
    assert.ok(manifest, `${type} schema ${version}`)
    const {nodeSchemaVersion, registryVersion, inputs, outputs} = manifest
    return {id: randomUUID(), type, nodeSchemaVersion, registryVersion, inputs, outputs, parameters}
  }

  function connect(source, sourcePortId, target, targetPortId) {
    return {id: randomUUID(), relationType: 'data', from: {nodeId: source.id, portId: sourcePortId},
      to: {nodeId: target.id, portId: targetPortId}}
  }

  const actor = await register()
  const outsider = await register()
  const worker = () => new WorkflowScheduler(pool, {executors, heartbeatMs: 30})

  async function setup(name, kind = 'text', prompt = sourceText, declaredOutput = false, formalProject = false) {
    const createKey=randomUUID()
    const privateDraft = !formalProject && process.env.FORGE_OUTPUT_PHASE_B_PRIVATE_DRAFT === 'true'
    const draftId = randomUUID()
    const draft = privateDraft ? await expect('/api/v1/canvas-drafts/' + draftId, 201,
      {actor, body: {expectedRevision: 0, objects: [{id: randomUUID(), kind: 'text',
        position: {x: 0, y: 0}, size: {width: 100, height: 60}, content: {text: name}, references: []}]}, key: createKey}) : null
    const {project} = privateDraft ? {project: {id: draftId}} : await expect('/api/v1/projects', 201, {actor, body: {name},key:createKey})
    const projectPath = `/api/v1/projects/${project.id}`
    const canvas = draft ? draft.canvas.document : await expect(projectPath + '/canvases', 201, {actor, body: {}})
    const canvasPath = `${projectPath}/canvases/${canvas.id}`
    const outputPath = canvasPath + '/workflow-outputs'
    const workflowsPath = projectPath + '/workflows/definitions'
    const readCanvas = () => expect(canvasPath, 200, {actor})
    const canvasRevision = async () => (await readCanvas()).document.revision
    const source = node('asset.text@1', {text: prompt})
    const target = kind === 'text' ? node('ai.text.generate@1', {model: textModel}, 2)
      : node('ai.image.generate@1', {model: imageModel}, 2)
    const original = await expect(workflowsPath, 201, {actor, body: {name, schemaVersion: 2,
      nodes: [source, target], edges: [connect(source, 'text', target, 'prompt')],
      ...(declaredOutput ? {workflowOutputs: [{nodeId: target.id, portId: kind, name: 'Legacy declaration'}]} : {}),
      placeOnCanvas: canvas.id, expectedCanvasRevision: canvas.revision}})
    const definitionPath = `${workflowsPath}/${original.id}`
    const readDefinition = () => expect(definitionPath, 200, {actor})
    const executionPath = executionId => `${projectPath}/workflows/executions/${executionId}`
    const output = id => expect(`${outputPath}/${id}`, 200, {actor})
    const history = async (id, suffix = '') => (await expect(`${outputPath}/${id}/history${suffix}`, 200, {actor})).items
    const attach = async (definitionNode, generationType) => {
      const definition = await readDefinition()
      return (await expect(outputPath, 201, {actor, body: {version: 1, definitionId: definition.id,
        definitionRevision: definition.revision, nodeId: definitionNode.id, generationType,
        expectedCanvasRevision: await canvasRevision()}})).output
    }
    const changeType = async (id, generationType, status = 200) => expect(`${outputPath}/${id}`, status, {actor,
      method: 'PATCH', body: {version: 1, generationType, expectedCanvasRevision: await canvasRevision()}})
    const commandBody = async (action, fields = {}) => ({version: 1, action, expectedCanvasRevision: await canvasRevision(), ...fields})
    const submit = (id, body, status = 202, key) => expect(`${outputPath}/${id}/executions`, status, {actor, body, key})
    const select = (id, previous, result, status = 200) => expect(`${outputPath}/${id}/selection`, status, {actor, method: 'PATCH',
      body: {version: 1, expectedSelectionRevision: previous.selectionRevision, executionId: result.executionId, outputId: result.outputId}})
    const detail = executionId => expect(executionPath(executionId), 200, {actor})
    const cancel = async (executionId, status = 200) => expect(executionPath(executionId) + '/cancel', status,
      {actor, body: {expectedRevision: (await detail(executionId)).revision}})
    const finish = async (executionId, status = 'succeeded') => {
      assert.equal(await worker().runOnce(project.id), true)
      const actual = await detail(executionId)
      assert.equal(actual.execution.status, status, JSON.stringify(actual.nodes))
      return actual
    }
    const snapshot = async executionId => (await pool.query(`SELECT payload, content_hash FROM workflow_execution_snapshots
      WHERE project_id=$1 AND execution_id=$2`, [project.id, executionId])).rows[0]
    const save = async (nodes, edges, status = 200) => {
      const current = await readDefinition()
      return expect(`${canvasPath}/workflows/${original.id}`, status, {actor, method: 'PATCH', body: {schemaVersion: 2,
        name, expectedRevision: current.revision, expectedCanvasRevision: await canvasRevision(), nodes, edges}})
    }
    return {projectId: project.id, projectPath, createKey, canvasPath, canvasRevision, outputPath, original, source, target, readCanvas,
      readDefinition, executionPath, output, history, attach, changeType, commandBody, submit, select, detail, cancel, finish, snapshot, save}
  }

  async function withInstruction(fixture, prompt = instructionText) {
    const current = await fixture.readDefinition()
    const source = node('asset.text@1', {text: prompt})
    const edge = connect(source, 'text', fixture.target, 'prompt')
    await fixture.save([...current.nodes, source], [...current.edges, edge])
    return {source, edge}
  }

  const reference = output => ({executionId: output.currentExecutionId, outputId: output.currentOutputId})
  const continuation = (output, edge) => ({baseResult: reference(output), expectedSelectionRevision: output.selectionRevision,
    instructionEdgeIds: [edge.id]})

  await t.test('pre-success type changes, failed and cancelled Runs, and unknown dispatch leave history empty', async () => {
    const fixture = await setup('type and terminal states', 'text', 'Reject fixture dispatch.')
    const output = await fixture.attach(fixture.target, 'text')
    const empty = await fixture.output(output.id)
    assert.equal(empty.typeLocked, false)
    assert.equal(empty.currentOutputId, null)
    assert.deepEqual(await fixture.history(output.id), [])

    await fixture.changeType(output.id, 'image')
    assert.equal((await fixture.output(output.id)).generationType, 'image')
    await fixture.changeType(output.id, 'text')
    const failed = await fixture.submit(output.id, await fixture.commandBody('generate'))
    await fixture.finish(failed.executionId, 'failed')
    assert.equal((await fixture.output(output.id)).typeLocked, false)
    assert.deepEqual(await fixture.history(output.id), [])
    await fixture.changeType(output.id, 'image')
    await fixture.changeType(output.id, 'text')

    const callsBeforeCancel = textCalls.length
    const queued = await fixture.submit(output.id, await fixture.commandBody('generate'))
    await fixture.cancel(queued.executionId)
    assert.equal((await fixture.detail(queued.executionId)).execution.status, 'cancelled')
    assert.equal(await worker().runOnce(fixture.projectId), false)
    assert.equal(textCalls.length, callsBeforeCancel)
    assert.equal((await fixture.output(output.id)).typeLocked, false)
    assert.deepEqual(await fixture.history(output.id), [])
    await fixture.changeType(output.id, 'image')

    const uncertain = await setup('uncertain provider outcome', 'text', 'Uncertain fixture dispatch.')
    const pending = await uncertain.attach(uncertain.target, 'text')
    const command = await uncertain.commandBody('generate'), key = randomUUID()
    const interrupted = await uncertain.submit(pending.id, command, 202, key)
    const before = textCalls.length
    assert.equal((await uncertain.finish(interrupted.executionId, 'paused')).recoveryState, 'outcome_unknown')
    assert.equal((await uncertain.output(pending.id)).typeLocked, false)
    assert.deepEqual(await uncertain.history(pending.id), [])
    const replay = await uncertain.submit(pending.id, command, 200, key)
    assert.equal(replay.executionId, interrupted.executionId)
    assert.equal(await worker().runOnce(uncertain.projectId), false)
    assert.equal(textCalls.length, before + 1)
  })

  await t.test('rerun creates a separate Output and prompt iterations wait for adoption', async () => {
    const fixture = await setup('rerun and prompt iterations')
    const {id} = await fixture.attach(fixture.target, 'text')
    const initial = await fixture.submit(id, await fixture.commandBody('generate'))
    await fixture.finish(initial.executionId)
    const first = await fixture.output(id)
    const baseText = textCalls.at(-1).text
    const rerunBody = await fixture.commandBody('regenerate')
    const key = randomUUID()
    const rerun = await fixture.submit(id, rerunBody, 202, key)
    assert.notEqual(rerun.outputInstanceId, id)
    assert.equal((await fixture.submit(id, rerunBody, 200, key)).outputInstanceId, rerun.outputInstanceId)
    await fixture.finish(rerun.executionId)
    assert.equal(textCalls.at(-1).prompt, sourceText)
    assert.deepEqual(reference(await fixture.output(id)), reference(first))
    assert.equal((await fixture.history(rerun.outputInstanceId)).length, 1)

    for (const instruction of ['Make it shorter.', 'Keep the original ending.']) {
      const preview = await fixture.submit(id, await fixture.commandBody('iterate', {
        baseResult: reference(first), expectedSelectionRevision: first.selectionRevision, instruction,
      }))
      await fixture.finish(preview.executionId)
      assert.ok(textCalls.at(-1).prompt.includes(baseText))
      assert.ok(textCalls.at(-1).prompt.includes(instruction))
      assert.deepEqual(reference(await fixture.output(id)), reference(first))
    }
    const lost=await fixture.submit(id,await fixture.commandBody('iterate',{
      baseResult:reference(first),expectedSelectionRevision:first.selectionRevision,instruction:'Uncertain fixture dispatch.',
    }))
    await fixture.finish(lost.executionId,'paused')
    const unknown=await fixture.output(id)
    assert.equal(unknown.retryIteration.instruction,'Uncertain fixture dispatch.')
    assert.deepEqual(unknown.retryIteration.baseResult,reference(first))
    const retry=await fixture.submit(id,await fixture.commandBody('iterate',{
      baseResult:reference(first),expectedSelectionRevision:first.selectionRevision,instruction:'Recover this version.',
    }))
    assert.equal(retry.outputInstanceId,id)
    await fixture.finish(retry.executionId)
    assert.deepEqual(reference(await fixture.output(id)),reference(first))
    const historyAfterRecovery=await fixture.history(id)
    assert.equal(historyAfterRecovery.length,4)
    const [,latest, previous] = historyAfterRecovery
    assert.deepEqual([latest.version, previous.version], [3, 2])
    await fixture.select(id, first, previous)
    assert.equal((await fixture.output(id)).currentVersion, 2)
    const historical = await fixture.submit(id, await fixture.commandBody('iterate', {
      baseResult: reference(first), expectedSelectionRevision: (await fixture.output(id)).selectionRevision,
      instruction: 'Change the first version.',
    }))
    await fixture.finish(historical.executionId)
    assert.ok(textCalls.at(-1).prompt.includes(baseText))
    assert.equal((await fixture.output(id)).currentVersion, 2)
  })

  await t.test('single Input, immutable B history, D branch, actual downstream reads, and fixed asset Promotion', async () => {
    const fixture = await setup('continuous text creation')
    const firstOutput = await fixture.attach(fixture.target, 'text')
    const id = firstOutput.id
    const key = randomUUID(), body = await fixture.commandBody('generate')
    const callsBefore = textCalls.length
    const managed = await fixture.readDefinition()
    const genericStart = await request(fixture.canvasPath + '/workflow-executions', {actor, body: {
      definitionId: managed.id, definitionRevision: managed.revision, scope: {kind: 'all', nodeIds: []},
      inputs: [], modelOverrides: [], expectedCanvasRevision: body.expectedCanvasRevision,
    }})
    assert.equal(genericStart.status, 422)
    assert.equal(genericStart.error.code, 'OUTPUT_COMMAND_REQUIRED')
    const starts = await Promise.all([1, 2].map(() => request(`${fixture.outputPath}/${id}/executions`, {actor, body, key})))
    assert.deepEqual(starts.map(response => response.status).sort(), [200, 202], JSON.stringify(starts.map(response => response.error)))
    const firstRun = starts[0].data
    assert.equal(starts[1].data.executionId, firstRun.executionId)
    assert.equal((await request(`${fixture.outputPath}/${id}/executions`, {actor, body})).status, 409)
    const conflicting = await request(`${fixture.outputPath}/${id}/executions`, {actor, key,
      body: {...body, expectedCanvasRevision: body.expectedCanvasRevision + 1}})
    assert.equal(conflicting.status, 409)
    assert.equal(conflicting.error.code, 'IDEMPOTENCY_CONFLICT')
    const firstDetail = await fixture.finish(firstRun.executionId)
    assert.equal(firstDetail.nodes.length, 1)
    assert.equal(textCalls.length, callsBefore + 1)
    assert.equal(textCalls.at(-1).prompt, sourceText)
    const firstText = textCalls.at(-1).text
    const first = await fixture.output(id)
    assert.equal(first.typeLocked, true)
    assert.equal(first.generationType, 'text')
    assert.equal(first.currentExecutionId, firstRun.executionId)
    await fixture.changeType(id, 'image', 409)
    assert.equal((await request(`${fixture.outputPath}/${id}`, {actor: outsider})).status, 404)

    const {source, edge} = await withInstruction(fixture)
    const secondRun = await fixture.submit(id, await fixture.commandBody('iterate', continuation(first, edge)))
    await fixture.finish(secondRun.executionId)
    assert.ok(textCalls.at(-1).prompt.includes(firstText))
    assert.ok(textCalls.at(-1).prompt.includes(instructionText))
    assert.ok(!textCalls.at(-1).prompt.includes(sourceText))
    const secondText = textCalls.at(-1).text
    const second = await fixture.output(id)
    const [version2, version1] = await fixture.history(id)
    assert.deepEqual([version2.version, version1.version], [2, 1])
    assert.deepEqual(reference(second), {executionId: version2.executionId, outputId: version2.outputId})
    assert.deepEqual(reference(first), {executionId: version1.executionId, outputId: version1.outputId})
    await assert.rejects(pool.query(`UPDATE workflow_canvas_output_results SET created_at=now()
      WHERE project_id=$1 AND instance_id=$2 AND version=1`, [fixture.projectId, id]),
    /immutable/i)
    await assert.rejects(pool.query(`UPDATE workflow_canvas_outputs SET current_version=999, selection_revision=selection_revision+1
      WHERE project_id=$1 AND id=$2`, [fixture.projectId, id]), {code: '23503'})
    const frozen = await fixture.submit(id, await fixture.commandBody('iterate', continuation(second, edge)))
    const beforeChanges = await fixture.snapshot(frozen.executionId)

    const entered = Promise.withResolvers(), release = Promise.withResolvers()
    const generateText = textProvider.generateText
    textProvider.generateText = async input => {
      entered.resolve()
      await release.promise
      return generateText(input)
    }
    const running = worker().runOnce(fixture.projectId)
    try {
      await Promise.race([entered.promise, running.then(() => assert.fail('Run ended before reaching the fixture provider'))])
      await fixture.select(id, second, version1)
      const current = await fixture.readDefinition()
      await fixture.save(current.nodes.map(item => item.id === source.id ? {...item, parameters: {text: changedInstruction}} : item), current.edges)
      const canvas = await fixture.readCanvas()
      const layer = canvas.objects.find(item => item.content?.workflowBinding?.nodeId === source.id)
      await expect(fixture.canvasPath, 200, {actor, method: 'PATCH', body: {expectedRevision: canvas.document.revision,
        deleteIds: [], upsert: [{...layer, position: {x: -220, y: 490}}]}})
    } finally {
      release.resolve()
      await running
      textProvider.generateText = generateText
    }
    assert.equal((await fixture.detail(frozen.executionId)).execution.status, 'succeeded')
    assert.deepEqual(await fixture.snapshot(frozen.executionId), beforeChanges)
    assert.ok(textCalls.at(-1).prompt.includes(secondText))
    assert.ok(textCalls.at(-1).prompt.includes(instructionText))
    assert.ok(!textCalls.at(-1).prompt.includes(changedInstruction))
    assert.deepEqual(reference(await fixture.output(id)), reference(first), 'A manual selection wins over successful completion')
    assert.equal((await fixture.history(id)).length, 3)
    const staleContinuation = await request(`${fixture.outputPath}/${id}/executions`, {actor,
      body: await fixture.commandBody('iterate', continuation(second, edge))})
    assert.equal(staleContinuation.status, 409)
    assert.equal(staleContinuation.error.code, 'OUTPUT_SELECTION_CONFLICT')

    const branchKey = randomUUID()
    const selected = await fixture.output(id)
    const branchBody = await fixture.commandBody('branch', {...continuation(selected, edge), name: 'Branch D'})
    const branch = await fixture.submit(id, branchBody, 202, branchKey)
    const branchId = branch.outputInstanceId
    assert.notEqual(branchId, id)
    assert.deepEqual(await fixture.history(branchId), [])
    const branchReplay = await fixture.submit(id, branchBody, 200, branchKey)
    assert.equal(branchReplay.executionId, branch.executionId)
    assert.equal(branchReplay.outputInstanceId, branchId)
    await fixture.finish(branch.executionId)
    assert.ok(textCalls.at(-1).prompt.includes(firstText))
    assert.ok(textCalls.at(-1).prompt.includes(changedInstruction))
    const fork = await fixture.output(branchId)
    const definition = await fixture.readDefinition()
    const parentEdge = definition.edges.find(item => item.from.nodeId === fixture.target.id && item.to.nodeId === fork.nodeId)
    assert.equal(parentEdge?.from.portId, first.resultPortId)
    assert.equal(parentEdge.to.portId, 'prompt')
    assert.equal(parentEdge.relationType, 'data')
    assert.equal(fork.typeLocked, true)
    assert.equal(fork.generationType, 'text')
    assert.equal((await fixture.history(branchId)).length, 1)
    assert.equal((await fixture.history(id)).length, 3)
    assert.deepEqual(reference(await fixture.output(id)), reference(first))
    assert.equal(fork.sourcesUpdated, false)

    const beforeSelectionCalls = textCalls.length
    const beforeSelectionRuns = (await pool.query('SELECT count(*)::int AS count FROM server_workflow_jobs WHERE project_id=$1', [fixture.projectId])).rows[0].count
    await fixture.select(id, await fixture.output(id), version2)
    assert.equal((await fixture.output(branchId)).sourcesUpdated, true)
    assert.deepEqual(reference(await fixture.output(branchId)), reference(fork))
    assert.equal(await worker().runOnce(fixture.projectId), false)
    assert.equal(textCalls.length, beforeSelectionCalls)
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM server_workflow_jobs WHERE project_id=$1', [fixture.projectId])).rows[0].count, beforeSelectionRuns)

    const refresh = await fixture.submit(branchId, await fixture.commandBody('generate'))
    await fixture.finish(refresh.executionId)
    const refreshed = await fixture.output(branchId)
    assert.equal(refreshed.sourcesUpdated, false)
    assert.ok(textCalls.at(-1).prompt.includes(secondText))
    const forkText = textCalls.at(-1).text
    const forkSnapshot = await fixture.snapshot(refresh.executionId)
    assert.ok(JSON.stringify(forkSnapshot.payload).includes(version2.outputId), 'Snapshot records the precise upstream Output version')
    assert.equal((await fixture.history(branchId)).length, 2)

    const consumer = node('ai.text.generate@1', {model: textModel}, 2)
    const latest = await fixture.readDefinition()
    await fixture.save([...latest.nodes, consumer], [...latest.edges, connect({id: fork.nodeId}, fork.resultPortId, consumer, 'prompt')])
    const consumerOutput = await fixture.attach(consumer, 'text')
    const consumeBranch = await fixture.submit(consumerOutput.id, await fixture.commandBody('generate'))
    await fixture.finish(consumeBranch.executionId)
    assert.equal(textCalls.at(-1).prompt, forkText)
    assert.ok(JSON.stringify((await fixture.snapshot(consumeBranch.executionId)).payload).includes(refreshed.currentOutputId))
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM asset_versions WHERE project_id=$1', [fixture.projectId])).rows[0].count, 0)

    const crossSelection = await request(`${fixture.outputPath}/${id}/selection`, {actor, method: 'PATCH', body: {version: 1,
      expectedSelectionRevision: (await fixture.output(id)).selectionRevision, ...reference(refreshed)}})
    assert.equal(crossSelection.status, 404)
    assert.equal(crossSelection.error.code, 'OUTPUT_RESULT_NOT_FOUND')
    const historicalPath = `${fixture.executionPath(version1.executionId)}/outputs/${version1.outputId}`
    assert.equal((await expect(historicalPath + '/content', 200, {actor})).value, firstText)
    const promoted = await expect(historicalPath + '/promote', 201, {actor, body: {name: 'First committed version', outputId: version1.outputId}})
    assert.equal(promoted.sourceOutput.outputId, version1.outputId)
    assert.equal(promoted.sourceOutput.executionId, version1.executionId)
    assert.deepEqual(reference(await fixture.output(id)), reference(second))

    const branchInstruction = (await fixture.readDefinition()).edges.find(item =>
      item.from.nodeId === source.id && item.to.nodeId === fork.nodeId)
    const branchIterate = await fixture.submit(branchId, await fixture.commandBody('iterate', continuation(refreshed, branchInstruction)))
    await fixture.finish(branchIterate.executionId)
    assert.ok(textCalls.at(-1).prompt.includes(forkText))
    assert.ok(textCalls.at(-1).prompt.includes(changedInstruction))
    assert.equal((await fixture.history(branchId)).length, 3)
    assert.equal((await fixture.output(consumerOutput.id)).sourcesUpdated, true)
    assert.deepEqual(reference(await fixture.output(id)), reference(second))
  })

  await t.test('D2 checks the selected result against its consumed inputs without advancing other Outputs', async () => {
    const fixture = await setup('Freshness of consumed inputs')
    const ordered = await fixture.readDefinition()
    const extra = node('asset.text@1', {text: instructionText})
    const unrelated = node('asset.text@1', {text: 'Separate prompt.'})
    const parallelNode = node('ai.text.generate@1', {model: textModel}, 2)
    const downstreamNode = node('ai.text.generate@1', {model: textModel}, 2)
    const extraEdge = connect(extra, 'text', fixture.target, 'prompt')
    const parallelEdge = connect(fixture.source, 'text', parallelNode, 'prompt')
    const unrelatedEdge = connect(unrelated, 'text', parallelNode, 'prompt')
    const downstreamEdge = connect(fixture.target, 'text', downstreamNode, 'prompt')
    const edges = [...ordered.edges, extraEdge, parallelEdge, unrelatedEdge, downstreamEdge]
    await fixture.save([...ordered.nodes, extra, unrelated, parallelNode, downstreamNode], edges)
    const direct = await fixture.attach(fixture.target, 'text')
    const parallel = await fixture.attach(parallelNode, 'text')
    const downstream = await fixture.attach(downstreamNode, 'text')
    const outputs = [direct, parallel, downstream]

    async function saveText(source, text) {
      const graph = await fixture.readDefinition()
      await fixture.save(graph.nodes.map(item => item.id === source.id ? {...item, parameters: {text}} : item), graph.edges)
    }
    async function saveEdges(next) {
      const graph = await fixture.readDefinition()
      await fixture.save(graph.nodes, next)
    }
    async function state(expected, context) {
      const {items} = await expect(fixture.outputPath, 200, {actor})
      assert.deepEqual(outputs.map(output => items.find(item => item.id === output.id).sourcesUpdated), expected, context)
      assert.equal((await fixture.output(direct.id)).sourcesUpdated, expected[0], context)
    }
    async function generate(output) {
      const run = await fixture.submit(output.id, await fixture.commandBody('generate'))
      await fixture.finish(run.executionId)
      return run.executionId
    }
    async function jobCount() {
      const {rows: [row]} = await pool.query(
        'SELECT count(*)::int AS count FROM server_workflow_jobs WHERE project_id=$1', [fixture.projectId],
      )
      return row.count
    }

    const firstRun = await generate(direct)
    await generate(parallel)
    await generate(downstream)
    const first = await fixture.output(direct.id)
    const firstSnapshot = await fixture.snapshot(firstRun)
    const firstCalls = textCalls.length
    const firstJobs = await jobCount()
    await state([false, false, false], 'every current result reflects its consumed inputs')

    await saveText(fixture.source, sourceText)
    const canvas = await fixture.readCanvas()
    const layer = canvas.objects.find(item => item.content?.workflowBinding?.nodeId === fixture.source.id)
    await expect(fixture.canvasPath, 200, {actor, method: 'PATCH', body: {
      expectedRevision: canvas.document.revision, deleteIds: [],
      upsert: [{...layer, position: {x: 140, y: 960}, content: {...layer.content, name: 'Moved input'}}],
    }})
    await state([false, false, false], 'an identical save and layer metadata edits are fresh')

    await saveText(fixture.source, '')
    await state([true, true, false], 'clearing a consumed Input marks direct consumers only')
    await fixture.submit(direct.id, await fixture.commandBody('generate'), 422)
    await saveText(fixture.source, sourceText)
    await state([false, false, false], 'reverting an Input to its frozen content clears the hint')

    await saveEdges(edges.filter(edge => edge.id !== unrelatedEdge.id))
    await state([false, true, false], 'disconnecting a parallel input does not change the other results')
    await saveEdges([extraEdge, ...edges.filter(edge => edge.id !== extraEdge.id)])
    await state([true, false, false], 'reordering consumed inputs changes the direct result input sequence')
    const graph = await fixture.readDefinition()
    await fixture.save(graph.nodes.filter(item => item.id !== extra.id), edges.filter(edge => edge.id !== extraEdge.id))
    await state([true, false, false], 'deleting a consumed Input remains a readable stale result')
    await fixture.save(graph.nodes, edges)
    await state([false, false, false], 'restoring the same input edge and value clears the hint')
    assert.equal(textCalls.length, firstCalls, 'editing and reading never dispatch generation')
    assert.equal(await jobCount(), firstJobs, 'editing and reading never enqueue generation')

    const submittedText = 'Value frozen at the time of submission.'
    await saveText(fixture.source, submittedText)
    await state([true, true, false], 'a replacement is stale only on direct consumers')
    const queued = await fixture.submit(direct.id, await fixture.commandBody('generate'))
    const frozen = await fixture.snapshot(queued.executionId)
    assert.equal((await fixture.detail(queued.executionId)).execution.status, 'pending')
    assert.ok(frozen.payload.canvasOutput.inputs.some(input => input.value === submittedText))
    await saveText(fixture.source, 'Changed while the Run was pending.')
    await state([true, true, false], 'pending execution cannot refresh the selected result')

    const entered = Promise.withResolvers(), release = Promise.withResolvers()
    const generateText = textProvider.generateText
    textProvider.generateText = async input => {
      entered.resolve()
      await release.promise
      return generateText(input)
    }
    const running = worker().runOnce(fixture.projectId)
    try {
      await Promise.race([entered.promise, running.then(() => assert.fail('Run ended before the fixture provider was reached'))])
      await saveText(fixture.source, 'Changed while the Run was running.')
      await state([true, true, false], 'a running command leaves the selected result and its downstream consumers in place')
      assert.deepEqual(reference(await fixture.output(direct.id)), reference(first))
      assert.deepEqual(await fixture.snapshot(queued.executionId), frozen)
    } finally {
      release.resolve()
      try { await running } finally { textProvider.generateText = generateText }
    }
    assert.equal((await fixture.detail(queued.executionId)).execution.status, 'succeeded')
    assert.ok(textCalls.at(-1).prompt.includes(submittedText))
    assert.doesNotMatch(textCalls.at(-1).prompt, /Changed while/)
    assert.deepEqual(await fixture.snapshot(queued.executionId), frozen)
    const second = await fixture.output(direct.id)
    assert.notEqual(second.currentOutputId, first.currentOutputId)
    await state([true, true, true], 'publishing from older frozen input leaves that result stale and updates its direct consumer')
    await saveText(fixture.source, submittedText)
    await state([false, true, true], 'the newly selected result is fresh only when the consumed values match')

    await saveText(fixture.source, 'Reject fixture dispatch.')
    const failed = await fixture.submit(direct.id, await fixture.commandBody('generate'))
    await fixture.finish(failed.executionId, 'failed')
    await state([true, true, true], 'a failed rerun cannot clear the selected result hint')
    assert.deepEqual(reference(await fixture.output(direct.id)), reference(second))
    const cancelled = await fixture.submit(direct.id, await fixture.commandBody('generate'))
    await fixture.cancel(cancelled.executionId)
    assert.equal((await fixture.detail(cancelled.executionId)).execution.status, 'cancelled')
    await state([true, true, true], 'a cancelled rerun cannot clear the selected result hint')
    assert.deepEqual(reference(await fixture.output(direct.id)), reference(second))
    assert.deepEqual((await fixture.history(direct.id)).map(result => result.version), [2, 1])

    const [version2, version1] = await fixture.history(direct.id)
    await fixture.select(direct.id, await fixture.output(direct.id), version1)
    await state([true, true, false], 'selecting historical output affects only consumers of that exact slot')
    await saveText(fixture.source, sourceText)
    await state([false, false, false], 'historical selections use their own frozen run when the original input is restored')
    await fixture.select(direct.id, await fixture.output(direct.id), version2)
    await state([true, false, true], 'selecting another history version compares that version’s frozen input')
    assert.deepEqual(await fixture.snapshot(firstRun), firstSnapshot)

    const selected = await fixture.output(direct.id)
    const iterate = await fixture.submit(direct.id, await fixture.commandBody('iterate', continuation(selected, extraEdge)))
    await fixture.finish(iterate.executionId)
    await generate(downstream)
    await state([false, false, false], 'the selected iteration uses its base and its chosen instruction only')
    await saveText(fixture.source, 'Input that the iteration did not consume.')
    await state([false, true, false], 'unconsumed changes cannot mark the selected iteration stale')
    await saveText(extra, changedInstruction)
    await state([true, true, false], 'changing the selected iteration’s actual instruction updates only its consumer')
  })

  await t.test('D1 places managed Outputs independently and rolls back failed initialization', async () => {
    const fixture = await setup('Reusable managed Output')
    const source = await fixture.attach(fixture.target, 'text')
    const sourceRun = await fixture.submit(source.id, await fixture.commandBody('generate'))
    await fixture.finish(sourceRun.executionId)
    const definition = await fixture.readDefinition()
    const initialSource = await fixture.output(source.id)
    const initialHistory = await fixture.history(source.id)
    assert.equal(initialSource.typeLocked, true)
    assert.equal(initialHistory.length, 1)

    const read = canvasPath => expect(canvasPath, 200, {actor})
    const instances = async canvasPath => (await expect(canvasPath + '/workflow-outputs', 200, {actor})).items
    const place = async (canvasPath, target, {key, position, status = 200, current} = {}) => {
      const revision = current ?? (await read(canvasPath)).document.revision
      return expect(canvasPath + '/workflow-placement', status, {actor, key, body: {
        definitionId: target.id, definitionRevision: target.revision, expectedCanvasRevision: revision,
        ...(position && {position}), reuseLegacyDefinition: true,
      }})
    }
    const checkPlacement = async (canvasPath, placed) => {
      const outputs = (await instances(canvasPath)).filter(item => item.definitionId === placed.definitionId)
      assert.equal(outputs.length, 1)
      const target = outputs[0]
      const boundObjects = placed.objects.filter(object => object.content?.workflowBinding?.workflowDefinitionId === placed.definitionId)
      assert.equal(boundObjects.length, 2)
      const binding = boundObjects.find(object => object.id === target.objectId)?.content.workflowBinding
      assert.equal(binding?.definitionRevision, target.definitionRevision)
      assert.equal(binding?.nodeId, target.nodeId)
      assert.deepEqual(await pool.query(
        'SELECT definition_revision FROM workflow_canvas_outputs WHERE project_id=$1 AND canvas_id=$2 AND id=$3',
        [fixture.projectId, placed.document.id, target.id],
      ).then(result => result.rows), [{definition_revision:target.definitionRevision}])
      const current = await expect(fixture.projectPath + '/workflows/definitions/' + placed.definitionId, 200, {actor})
      assert.deepEqual(current.nodes.find(node => node.id === target.nodeId), definition.nodes.find(node => node.id === source.nodeId))
      assert.notEqual(target.id, source.id)
      assert.equal(target.generationType, source.generationType)
      assert.equal(target.typeLocked, false)
      assert.equal(target.currentVersion, null)
      assert.equal(target.currentOutputId, null)
      assert.equal(target.lastExecutionId, null)
      const historyPath = canvasPath + '/workflow-outputs/' + target.id + '/history'
      assert.deepEqual((await expect(historyPath, 200, {actor})).items, [])
      const started = await expect(canvasPath + '/workflow-outputs/' + target.id + '/executions', 202, {actor, body: {
        version: 1, action: 'generate', expectedCanvasRevision: placed.document.revision,
      }})
      await fixture.finish(started.executionId)
      const [result] = (await expect(historyPath, 200, {actor})).items
      assert.equal(result.version, 1)
      assert.notEqual(result.outputId, initialSource.currentOutputId)
      return target
    }

    const sameCanvasRevision = await fixture.canvasRevision()
    const key = randomUUID()
    const point = {x: 1200, y: 160}
    const sameCanvas = await place(fixture.canvasPath, definition, {key, position: point, current: sameCanvasRevision})
    assert.notEqual(sameCanvas.definitionId, definition.id)
    assert.deepEqual(await place(fixture.canvasPath, definition, {key, position: point, current: sameCanvasRevision}), sameCanvas)
    assert.equal((await request(fixture.canvasPath + '/workflow-placement', {actor, body: {
      definitionId: definition.id, definitionRevision: definition.revision, expectedCanvasRevision: sameCanvasRevision,
      position: {x: 0, y: 0}, reuseLegacyDefinition: true,
    }, key})).error.code, 'IDEMPOTENCY_CONFLICT')
    const firstClone = await checkPlacement(fixture.canvasPath, sameCanvas)
    await place(fixture.canvasPath, definition, {status: 409, current: sameCanvasRevision})
    await place(fixture.canvasPath, {...definition, revision: definition.revision - 1}, {status: 409})

    const canvasId = randomUUID()
    const at = new Date().toISOString()
    const second = {id: canvasId, projectId: fixture.projectId, revision: 1, objectIds: [], createdAt: at, updatedAt: at}
    // A separate test document is required because the project canvas creation entry returns its primary document.
    await pool.query('INSERT INTO canvas_documents(id,project_id,revision,created_at,updated_at,payload) VALUES($1,$2,1,$3,$3,$4)',
      [canvasId, fixture.projectId, at, second])
    const otherPath = fixture.projectPath + '/canvases/' + canvasId
    const rollbackKey = randomUUID()
    // Inject a failure after binding writes, without changing the fixture's application schema or protected records.
    await pool.query("ALTER TABLE workflow_canvas_outputs ADD CONSTRAINT stage_d1_fixture_reject_output CHECK (generation_type <> 'text') NOT VALID")
    try {
      await place(otherPath, definition, {key: rollbackKey, status: 422})
      assert.deepEqual((await read(otherPath)).objects, [])
      assert.equal((await read(otherPath)).document.revision, 1)
      assert.deepEqual(await instances(otherPath), [])
    } finally {
      await pool.query('ALTER TABLE workflow_canvas_outputs DROP CONSTRAINT stage_d1_fixture_reject_output')
    }
    const otherCanvas = await place(otherPath, definition, {key: rollbackKey})
    assert.equal(otherCanvas.definitionId, definition.id)
    const otherOutput = await checkPlacement(otherPath, otherCanvas)
    assert.notEqual(otherOutput.id, firstClone.id)

    const removed = await expect(otherPath, 200, {actor, method: 'PATCH', body: {
      expectedRevision: (await read(otherPath)).document.revision, upsert: [], deleteIds: otherCanvas.objects.map(object => object.id),
    }})
    assert.deepEqual(removed.objects, [])
    assert.deepEqual(await instances(otherPath), [])
    assert.equal((await pool.query('SELECT retired_at FROM workflow_canvas_outputs WHERE project_id=$1 AND canvas_id=$2 AND id=$3',
      [fixture.projectId, canvasId, otherOutput.id])).rows[0].retired_at instanceof Date, true)
    const reapplied = await checkPlacement(otherPath, await place(otherPath, definition))
    assert.notEqual(reapplied.id, otherOutput.id)

    const copied = await expect(fixture.projectPath + '/workflows/definitions/' + definition.id + '/copy', 201, {
      actor, body: {name: 'Catalog copy', expectedRevision: definition.revision},
    })
    await checkPlacement(otherPath, await place(otherPath, copied))
    const originalCanvas = await fixture.readCanvas()
    const layerId = randomUUID()
    const withLayer = await expect(fixture.canvasPath, 200, {actor, method:'PATCH', body: {
      expectedRevision:originalCanvas.document.revision, deleteIds:[], upsert:[{
        id:layerId, projectId:fixture.projectId, documentId:originalCanvas.document.id, kind:'text',
        position:{x:40,y:1250}, size:{width:200,height:96}, revision:1, content:{text:'Existing layer'},
        references:[], source:{kind:'manual'},
      }],
    }})
    const manualPath = fixture.canvasPath + '/workflow-bindings/' + layerId
    const manual = {expectedRevision:withLayer.document.revision, workflowDefinitionId:copied.id,
      definitionRevision:copied.revision, nodeId:source.nodeId}
    await expect(manualPath, 200, {actor, body:manual})
    const [manualOutput] = (await instances(fixture.canvasPath)).filter(item => item.objectId === layerId)
    assert.equal(manualOutput.definitionRevision, copied.revision)
    assert.equal(manualOutput.currentOutputId, null)
    await expect(manualPath, 409, {actor, body:manual})
    assert.equal((await instances(fixture.canvasPath)).filter(item => item.objectId === layerId).length, 1)
    const {project: foreign} = await expect('/api/v1/projects', 201, {actor, body: {name: 'Other D1 project'}})
    const foreignCanvas = await expect('/api/v1/projects/' + foreign.id + '/canvases', 201, {actor, body: {}})
    await place('/api/v1/projects/' + foreign.id + '/canvases/' + foreignCanvas.id, definition, {status:404})
    assert.deepEqual(await fixture.output(source.id), initialSource)
    assert.deepEqual(await fixture.history(source.id), initialHistory)

    const imageFixture = await setup('Reusable Image Output', 'image')
    const imageSource = await imageFixture.attach(imageFixture.target, 'image')
    const imageDefinition = await imageFixture.readDefinition()
    const configured = imageDefinition.nodes.map(node => node.id === imageSource.nodeId
      ? {...node, parameters: {...node.parameters, size: '2048x2048'}}
      : node)
    const saved = await imageFixture.save(configured, imageDefinition.edges)
    const imagePlacement = await place(imageFixture.canvasPath, saved)
    const imageClone = await expect(imageFixture.projectPath + '/workflows/definitions/' + imagePlacement.definitionId, 200, {actor})
    const [imageTarget] = (await instances(imageFixture.canvasPath)).filter(item => item.definitionId === imageClone.id)
    assert.notEqual(imageTarget.id, imageSource.id)
    assert.equal(imageTarget.generationType, 'image')
    assert.equal(imageTarget.typeLocked, false)
    assert.equal(imageTarget.currentOutputId, null)
    assert.deepEqual(imageClone.nodes.find(node => node.id === imageTarget.nodeId), configured.find(node => node.id === imageSource.nodeId))
    assert.deepEqual(await imageFixture.history(imageTarget.id), [])
  })

  await t.test('lease recovery after slot publication finalizes exactly once without another call', async () => {
    const fixture = await setup('recover committed slot')
    const output = await fixture.attach(fixture.target, 'text')
    const command = await fixture.commandBody('generate'), key = randomUUID()
    const run = await fixture.submit(output.id, command, 202, key)
    const callsBefore = textCalls.length
    const interrupted = worker()
    const finalize = interrupted.state.finalize.bind(interrupted.state)
    interrupted.state.finalize = async (job, workerId, status) => {
      if (job.execution_id === run.executionId && status === 'succeeded') throw Error('Fixture interrupted the terminal write')
      return finalize(job, workerId, status)
    }
    await assert.rejects(interrupted.runOnce(fixture.projectId), error =>
      error.cause?.message === 'Fixture interrupted the terminal write')
    assert.equal((await fixture.detail(run.executionId)).committedOutputCount, 1)
    assert.deepEqual(await fixture.history(output.id), [])
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE execution_id=$1", [run.executionId])
    await fixture.finish(run.executionId)
    assert.equal(textCalls.length, callsBefore + 1)
    assert.equal((await fixture.submit(output.id, command, 200, key)).executionId, run.executionId)
    assert.equal(await worker().runOnce(fixture.projectId), false)
    const history = await fixture.history(output.id)
    assert.equal(history.length, 1)
    assert.equal(history[0].executionId, run.executionId)

    const selected = await fixture.output(output.id)
    const cancelRun = await fixture.submit(output.id, await fixture.commandBody('generate'))
    const beforeCancel = textCalls.length
    const cancelling = worker()
    cancelling.state.finalize = async () => { throw Error('Fixture stopped before cancellation could reach terminal state') }
    await assert.rejects(cancelling.runOnce(fixture.projectId), error =>
      error.cause?.message === 'Fixture stopped before cancellation could reach terminal state')
    assert.equal((await fixture.detail(cancelRun.executionId)).committedOutputCount, 1)
    await fixture.cancel(cancelRun.executionId, 202)
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE execution_id=$1", [cancelRun.executionId])
    assert.equal(await worker().runOnce(fixture.projectId), false)
    assert.equal((await fixture.detail(cancelRun.executionId)).execution.status, 'cancelled')
    assert.equal(textCalls.length, beforeCancel + 1)
    assert.deepEqual(await fixture.history(output.id), history)
    assert.deepEqual(reference(await fixture.output(output.id)), reference(selected))

    const ackRun = await fixture.submit(output.id, await fixture.commandBody('generate'))
    const losingAck = worker()
    const finalizeWithAck = losingAck.state.finalize.bind(losingAck.state)
    losingAck.state.finalize = async (...args) => {
      await finalizeWithAck(...args)
      throw Error('Fixture lost the terminal COMMIT acknowledgement')
    }
    assert.equal(await losingAck.runOnce(fixture.projectId), true)
    assert.equal((await fixture.detail(ackRun.executionId)).execution.status, 'succeeded')
    assert.equal((await fixture.history(output.id)).length, 2)
    assert.equal(await worker().runOnce(fixture.projectId), false)
    assert.equal(textCalls.length, beforeCancel + 2)
  })

  await t.test('a legacy executor registry cannot dispatch a new managed Output binding', async () => {
    const fixture = await setup('old executor registry')
    const output = await fixture.attach(fixture.target, 'text')
    const queued = await fixture.submit(output.id, await fixture.commandBody('generate'))
    const manifest = registry.resolve(fixture.target.type, fixture.target.nodeSchemaVersion, fixture.target.registryVersion)
    const built = createNodeRegistry([manifest])
    assert.equal(built.ok, true)
    const originalBinding = {nodeId: fixture.target.id, type: manifest.typeId, nodeSchemaVersion: manifest.nodeSchemaVersion,
      registryVersion: manifest.registryVersion, executorId: manifest.executorId, executorVersion: manifest.adapterVersion, manifest}
    const oldExecutors = new NodeExecutorRegistry(built.value, [executors.resolve(originalBinding)])
    const managed = (await fixture.snapshot(queued.executionId)).payload.executionPlan.bindings[0]
    assert.equal(managed.type, originalBinding.type)
    assert.notEqual(managed.registryVersion, originalBinding.registryVersion)
    assert.notEqual(managed.executorVersion, originalBinding.executorVersion)
    assert.throws(() => oldExecutors.resolve(managed), {classification: 'executor_unavailable'})
    const before = textCalls.length
    const oldWorker = new WorkflowScheduler(pool, {executors: oldExecutors})
    assert.equal(await oldWorker.runOnce(fixture.projectId), true)
    assert.equal((await fixture.detail(queued.executionId)).execution.status, 'failed')
    assert.equal(textCalls.length, before)
    assert.deepEqual(await fixture.history(output.id), [])
    assert.equal((await fixture.output(output.id)).typeLocked, false)
  })

  await t.test('legacy formal Workflow still executes without opting into Output state', async () => {
    const fixture = await setup('legacy text Workflow', 'text', sourceText, true)
    const legacyRun = await expect(fixture.canvasPath + '/workflow-executions', 202, {actor, body: {
      definitionId: fixture.original.id, definitionRevision: fixture.original.revision, scope: {kind: 'all', nodeIds: []},
      inputs: [], modelOverrides: [], expectedCanvasRevision: await fixture.canvasRevision(),
    }})
    await fixture.finish(legacyRun.executionId)
    assert.equal(textCalls.at(-1).prompt, sourceText)
    assert.deepEqual((await fixture.readDefinition()).workflowOutputs, fixture.original.workflowOutputs)
    assert.deepEqual((await expect(fixture.outputPath, 200, {actor})).items, [])
  })

  const mediaAvailable = await assertMediaIsolation().then(() => true, () => false)
  if (process.env.FORGE_OUTPUT_PHASE_B_REQUIRE_MEDIA === 'true') assert.ok(mediaAvailable, 'A real delegated decoder cgroup is required')
  await t.test('an image AssetVersion is frozen before the Asset head advances', {
    skip: mediaAvailable ? false : 'No delegated Linux cgroup v2 decoder environment',
  }, async () => {
    const fixture = await setup('fixed asset version input', 'image')
    async function uploadImage(bytes) {
      const route = fixture.projectPath + '/storage/uploads'
      const upload = await expect(route, 201, {actor, body: {fileName: 'reference.png', mediaType: 'image/png', sizeBytes: bytes.length}})
      const stored = await fetch(upload.uploadUrl, {method: 'PUT', headers: upload.headers, body: bytes})
      assert.equal(stored.status, 200)
      await stored.arrayBuffer()
      return (await expect(`${route}/${upload.uploadId}/complete`, 201, {actor, body: {}})).material
    }
    const material = await uploadImage(pngs[0])
    const assetsPath = fixture.projectPath + '/assets'
    const {asset, version} = await expect(assetsPath, 201, {actor, body: {name: 'Fixed reference', type: 'image',
      materialId: material.materialId, specification: {usage: 'Workflow input', visualStyle: '',
        target: {width: null, height: null, format: 'png', engine: null}, constraints: [], referenceAssetIds: []},
      source: {kind: 'manual'}, changeNote: 'First reference version'}})
    const imageNode = node('asset.image@1', {assetId: asset.id, versionId: version.id})
    const referenceEdge = connect(imageNode, 'image', fixture.target, 'reference')
    const original = await fixture.readDefinition()
    await fixture.save([...original.nodes, imageNode], [...original.edges, referenceEdge])
    const output = await fixture.attach(fixture.target, 'image')
    const bound = await fixture.readDefinition()
    const invalidType = connect(fixture.source, 'text', fixture.target, 'reference')
    await fixture.save(bound.nodes, [...bound.edges.filter(item => item.id !== referenceEdge.id), invalidType], 422)
    const secondImageNode = node('asset.image@1', {assetId: asset.id, versionId: version.id})
    await fixture.save([...bound.nodes, secondImageNode], [...bound.edges, connect(secondImageNode, 'image', fixture.target, 'reference')], 422)
    assert.deepEqual(await fixture.readDefinition(), bound)
    const run = await fixture.submit(output.id, await fixture.commandBody('generate'))
    const frozen = await fixture.snapshot(run.executionId)
    const input = frozen.payload.canvasOutput.inputs.find(item => item.edgeId === referenceEdge.id)
    assert.equal(input.source.kind, 'asset')
    assert.equal(input.source.versionId, version.id)
    assert.equal(input.source.assetId, asset.id)
    assert.equal(input.value.sha256, createHash('sha256').update(pngs[0]).digest('hex'))
    const nextMaterial = await uploadImage(pngs[1])
    const next = await expect(`${assetsPath}/${asset.id}/versions`, 201, {actor, body: {expectedRevision: asset.revision,
      materialId: nextMaterial.materialId, source: {kind: 'manual'}, changeNote: 'Second reference version'}})
    assert.equal(next.asset.currentVersionId, next.version.id)
    assert.notEqual(next.version.id, version.id)
    await fixture.finish(run.executionId)
    assert.deepEqual(await fixture.snapshot(run.executionId), frozen)
    assert.deepEqual(Buffer.from(imageCalls.at(-1).reference.bytes), pngs[0])
  })

  await t.test('Image base is read from its exact committed Slot and survives failed branch generation', {
    skip: mediaAvailable ? false : 'No delegated Linux cgroup v2 decoder environment',
  }, async () => {
    const fixture = await setup('continuous image creation', 'image')
    const output = await fixture.attach(fixture.target, 'image')
    const decoderRoot = process.env.FORGE_OUTPUT_CGROUP_ROOT
    const localMedia = process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA
    delete process.env.FORGE_OUTPUT_CGROUP_ROOT
    delete process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA
    try {
      const result = await request(`${fixture.outputPath}/${output.id}/executions`, {actor, body: await fixture.commandBody('generate')})
      assert.equal(result.status, 503)
      assert.equal(result.error.code, 'WORKFLOW_MEDIA_UNAVAILABLE')
      assert.deepEqual(await fixture.history(output.id), [])
    } finally {
      if (decoderRoot !== undefined) process.env.FORGE_OUTPUT_CGROUP_ROOT = decoderRoot
      if (localMedia !== undefined) process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA = localMedia
    }
    const firstRun = await fixture.submit(output.id, await fixture.commandBody('generate'))
    await fixture.finish(firstRun.executionId)
    assert.equal(imageCalls.at(-1).prompt, sourceText)
    assert.equal(imageCalls.at(-1).reference, undefined)
    const bytes = imageCalls.at(-1).bytes
    assert.ok([...objects.values()].some(item => item.equals(bytes)))
    const first = await fixture.output(output.id)
    const pinned = await fixture.readDefinition()
    const earlierRun = await fixture.snapshot(firstRun.executionId)
    const original = await fixture.save(pinned.nodes.map(node => node.id === output.nodeId
      ? {...node, parameters:{...node.parameters, size:'2048x2048'}}
      : node), pinned.edges)
    assert.equal(original.revision, pinned.revision+1)
    assert.deepEqual(await fixture.output(output.id), {...first, definitionRevision:original.revision, imageDefaults:{resolutionSelection:true,size:'2048x2048'}})
    assert.deepEqual(await fixture.snapshot(firstRun.executionId), earlierRun)
    const placed = await expect(fixture.canvasPath + '/workflow-placement', 200, {actor, body: {
      definitionId: original.id, definitionRevision: original.revision, expectedCanvasRevision: await fixture.canvasRevision(),
    }})
    const [fresh] = (await expect(fixture.outputPath, 200, {actor})).items.filter(item => item.definitionId === placed.definitionId)
    assert.notEqual(fresh.id, first.id)
    assert.equal(fresh.generationType, 'image')
    assert.equal(fresh.typeLocked, false)
    assert.deepEqual(await fixture.history(fresh.id), [])
    const copyRun=await fixture.submit(fresh.id, await fixture.commandBody('generate', {
      aspectRatio:'16:9', imageSize:'1024x1024',
    }))
    await fixture.finish(copyRun.executionId)
    assert.equal(imageCalls.at(-1).size, '1024x1024')
    assert.match(imageCalls.at(-1).prompt, /aspect ratio 16:9/)
    const {canvasOutput}=(await fixture.snapshot(copyRun.executionId)).payload
    assert.equal(canvasOutput.aspectRatio, '16:9')
    assert.equal(canvasOutput.imageSize, '1024x1024')
    const dimensions=await Promise.all([...objects.values()].filter(bytes=>bytes[0]===137).map(bytes=>sharp(bytes).metadata()))
    assert.ok(dimensions.some(({width,height})=>width===1024&&height===576))
    assert.equal((await fixture.history(fresh.id)).length, 1)
    assert.deepEqual(reference(await fixture.output(first.id)), reference(first))
    const {edge} = await withInstruction(fixture)
    const iterate = await fixture.submit(output.id, await fixture.commandBody('iterate', continuation(first, edge)))
    await fixture.finish(iterate.executionId)
    assert.equal(imageCalls.at(-1).prompt, instructionText)
    assert.deepEqual(Buffer.from(imageCalls.at(-1).reference.bytes), bytes)
    const updated = await fixture.output(output.id)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const frozen = JSON.stringify((await fixture.snapshot(iterate.executionId)).payload)
    assert.ok(frozen.includes(first.currentOutputId) && frozen.includes(sha256))
    assert.equal((await fixture.history(output.id)).length, 2)
    const branch = await fixture.submit(output.id, await fixture.commandBody('branch', continuation(updated, edge)))
    rejectImage = true
    try { await fixture.finish(branch.executionId, 'failed') }
    finally { rejectImage = false }
    assert.deepEqual(reference(await fixture.output(output.id)), reference(updated))
    assert.deepEqual(await fixture.history(branch.outputInstanceId), [])
    assert.equal((await fixture.output(branch.outputInstanceId)).typeLocked, false)
    const retry = await fixture.submit(branch.outputInstanceId, await fixture.commandBody('generate'))
    await fixture.finish(retry.executionId)
    assert.equal((await fixture.history(branch.outputInstanceId)).length, 1)
    await fixture.changeType(output.id, 'text', 409)
    const branchOutput = await fixture.output(branch.outputInstanceId)
    const branchBytes = imageCalls.at(-1).bytes
    const vision = node('ai.text.generate@1', {model: textModel}, 2)
    const current = await fixture.readDefinition()
    await fixture.save([...current.nodes, vision], [...current.edges, connect({id: branchOutput.nodeId}, branchOutput.resultPortId, vision, 'image')])
    const visionOutput = await fixture.attach(vision, 'text')
    const visualText = await fixture.submit(visionOutput.id, await fixture.commandBody('generate'))
    await fixture.finish(visualText.executionId)
    assert.deepEqual(Buffer.from(textCalls.at(-1).image.bytes), branchBytes)
    assert.equal((await fixture.output(visionOutput.id)).generationType, 'text')
    const lineage = (await fixture.snapshot(visualText.executionId)).payload.canvasOutput.inputs
    assert.ok(JSON.stringify(lineage).includes(branchOutput.currentOutputId))
  })

  await t.test('legacy output.canvas@1 still projects its result using the old writeback receipt', {
    skip: mediaAvailable ? false : 'No delegated Linux cgroup v2 decoder environment',
  }, async () => {
    const fixture = await setup('legacy Canvas Output')
    const canvas = await fixture.readCanvas()
    const canvasId = canvas.document.id
    const source = node('asset.text@1', {text: sourceText})
    const generator = node('ai.image.generate@1', {model: imageModel}, 2)
    const sink = node('output.canvas@1', {canvasId, strategy: 'auto'})
    const nodes = [source, generator, sink]
    const edges = [connect(source, 'text', generator, 'prompt'), connect(generator, 'image', sink, 'image')]
    const definition = await expect(fixture.projectPath + '/workflows/definitions', 201, {actor,
      body: {name: 'Old projection', schemaVersion: 2, nodes, edges}})
    assert.deepEqual(definition.nodes.find(item => item.id === sink.id).outputs, [])
    const bindings = nodes.map((item, index) => ({id: randomUUID(), projectId: fixture.projectId, documentId: canvasId,
      kind: 'text', position: {x: 250 * index, y: 0}, size: {width: 180, height: 100}, revision: 1,
      content: {text: item.type, workflowBinding: {workflowDefinitionId: definition.id, definitionRevision: definition.revision,
        nodeId: item.id, bindingVersion: 1}}, references: [], source: {kind: 'manual'}}))
    const saved = await expect(fixture.canvasPath, 200, {actor, method: 'PATCH',
      body: {expectedRevision: canvas.document.revision, deleteIds: [], upsert: bindings}})
    const run = await expect(fixture.canvasPath + '/workflow-executions', 202, {actor, body: {
      definitionId: definition.id, definitionRevision: definition.revision, scope: {kind: 'all', nodeIds: []},
      inputs: [], modelOverrides: [], expectedCanvasRevision: saved.document.revision,
    }})
    await fixture.finish(run.executionId)
    const projected = await expect(`${fixture.canvasPath}/workflow-executions/${run.executionId}/projection`, 200, {actor})
    assert.equal(projected.items[0].status, 'projected')
    assert.equal(projected.items[0].sinkNodeId, sink.id)
    assert.ok(projected.items[0].projectionReceipt)
    assert.deepEqual((await expect(fixture.outputPath, 200, {actor})).items, [])
  })
  await t.test('project deletion waits for active Workflows, rejects writes and retries a database failure',async()=>{
    const {MembershipService}=await import('../server/src/modules/membership/service.ts')
    const fixture=await setup('Concurrent project deletion', 'text', sourceText, false, true)
    const output=await fixture.attach(fixture.target,'text')
    const body=await fixture.commandBody('generate')
    const run=await fixture.submit(output.id,body)
    await pool.query(`UPDATE server_workflow_jobs SET state='running',lease_owner='fixture interrupted worker',
      lease_expires_at=now()+interval '1 hour' WHERE project_id=$1`,[fixture.projectId])
    const projectBefore=await expect(fixture.projectPath,200,{actor})
    const editor=await pool.connect()
    let deletion
    try{
      await editor.query('BEGIN')
      await editor.query('SELECT 1 FROM projects WHERE id=$1 FOR UPDATE',[fixture.projectId])
      deletion=request(fixture.projectPath,{actor,method:'DELETE'})
      await editor.query('UPDATE projects SET name=$2 WHERE id=$1',[fixture.projectId,'Concurrent project edit'])
      await editor.query('COMMIT')
    }finally{await editor.query('ROLLBACK');editor.release()}
    assert.equal((await deletion).status,202)
    assert.equal((await pool.query('SELECT name FROM projects WHERE id=$1',[fixture.projectId])).rows[0].name,'Concurrent project edit')
    const service=new MembershipService(pool)
    assert.equal(await service.processProjectDeletion(),false)
    await expect('/api/v1/projects',409,{actor,key:fixture.createKey,body:{name:'Concurrent project deletion'}})
    await expect(fixture.projectPath,409,{actor,method:'PATCH',body:{expectedRevision:projectBefore.project.revision,name:'Too late'}})
    await fixture.submit(output.id,body,409)

    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE project_id=$1",[fixture.projectId])
    assert.equal(await worker().runOnce(fixture.projectId),false)
    assert.equal((await pool.query("SELECT 1 FROM server_workflow_jobs WHERE project_id=$1 AND state='running'",[fixture.projectId])).rowCount,0)
    const key='fixture-db-failure-'+randomUUID()
    await pool.query("INSERT INTO storage_orphan_objects(id,project_id,storage_key,reason) VALUES($1,$2,$3,'fixture')",[randomUUID(),fixture.projectId,key])
    // The failure occurs inside the purge transaction before storage deletion.
    await pool.query(`CREATE FUNCTION reject_fixture_purge() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Fixture database failure'; END $$;
      CREATE TRIGGER reject_fixture_purge BEFORE DELETE ON projects FOR EACH ROW EXECUTE FUNCTION reject_fixture_purge();`)
    const deleted=[]
    const storage={delete:async key=>{deleted.push(key)}}
    try{
      assert.equal(await service.processProjectDeletion(storage),true)
      assert.deepEqual(deleted,[])
      assert.equal((await pool.query("SELECT payload#>>'{deletion,attempts}' AS attempts FROM projects WHERE id=$1",[fixture.projectId])).rows[0].attempts,'1')
    }finally{
      await pool.query('DROP TRIGGER reject_fixture_purge ON projects; DROP FUNCTION reject_fixture_purge()')
    }
    await pool.query("UPDATE projects SET payload=jsonb_set(payload,'{deletion,nextAttemptAt}',to_jsonb('2000-01-01T00:00:00Z'::text)) WHERE id=$1",[fixture.projectId])
    assert.equal(await new MembershipService(pool).processProjectDeletion(storage),true)
    assert.deepEqual(deleted,[key])
    assert.equal(await worker().runOnce(fixture.projectId),false)
    await expect(fixture.executionPath(run.executionId),404,{actor})
    await expect('/api/v1/projects',404,{actor,key:fixture.createKey,body:{name:'Concurrent project deletion'}})
    const receipt=(await pool.query('SELECT result_snapshot FROM command_receipts WHERE idempotency_key=$1',[fixture.createKey])).rows[0]
    assert.deepEqual(receipt.result_snapshot,{project:{id:fixture.projectId}})
  })

  await t.test('a derivative Worker claimed before deletion cannot publish a late result',async()=>{
    const {MembershipService}=await import('../server/src/modules/membership/service.ts')
    const {MaterialDerivativeRunner}=await import('../server/src/modules/storage/derivative-runner.ts')
    const fixture=await setup('Late derivative Worker result', 'text', sourceText, false, true)
    const materialId=randomUUID(), image=pngs[0]
    await pool.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload)
      VALUES($1,$2,$1,$3,$4,$5,$6,$7)`,[materialId,fixture.projectId,`forge-material://test/${materialId}`,'late-fixture-original',
        createHash('sha256').update(image).digest('hex'),image.length,{storageState:'referenced',mediaType:'image/png'}])
    await pool.query("UPDATE material_derivative_jobs SET next_attempt_at='infinity' WHERE project_id<>$1 AND state IN ('queued','retry')",[fixture.projectId])
    const reading=Promise.withResolvers()
    const release=Promise.withResolvers()
    const writes=[]
    const runner=new MaterialDerivativeRunner(pool,{
      readObject:async()=>{reading.resolve();await release.promise;return image},
      putObject:async key=>{writes.push(key)},
    })
    const running=runner.runOnce()
    const claimed=await Promise.race([reading.promise.then(()=>true),running.then(()=>false)])
    assert.equal(claimed,true)
    try{
      await expect(fixture.projectPath,202,{actor,method:'DELETE'})
      const purged=await new MembershipService(pool).processProjectDeletion({delete:async()=>{}})
      assert.equal(purged,true)
    }finally{release.resolve();await running}
    assert.deepEqual(writes,[])
    assert.equal((await pool.query('SELECT 1 FROM material_derivatives WHERE project_id=$1',[fixture.projectId])).rowCount,0)
    assert.equal((await pool.query('SELECT 1 FROM material_derivative_jobs WHERE project_id=$1',[fixture.projectId])).rowCount,0)
  })

  await t.test('project deletion waits until a previously signed upload can no longer write',async()=>{
    const {MembershipService}=await import('../server/src/modules/membership/service.ts')
    const fixture=await setup('Project with a signed upload', 'text', sourceText, false, true)
    const upload=await expect(fixture.projectPath+'/storage/uploads',201,{actor,body:{fileName:'fixture.txt',mediaType:'text/plain',sizeBytes:3}})
    const retry=await expect(fixture.projectPath+'/storage/uploads/'+upload.uploadId+'/retry',200,{actor,body:{}})
    const signedExpiry=url=>Number(new URL(url).searchParams.get('X-Amz-Expires'))
    assert.ok(signedExpiry(upload.uploadUrl)>0)
    assert.ok(signedExpiry(retry.uploadUrl)<=signedExpiry(upload.uploadUrl))
    const {rows:[session]}=await pool.query('SELECT staging_key,presign_bounded FROM storage_upload_sessions WHERE id=$1',[upload.uploadId])
    assert.equal(session.presign_bounded,true)
    await expect(fixture.projectPath,202,{actor,method:'DELETE'})
    await expect(fixture.projectPath+'/storage/uploads/'+upload.uploadId+'/retry',409,{actor,body:{}})
    const service=new MembershipService(pool)
    const deleted=[]
    const storage={delete:async key=>{deleted.push(key)}}
    assert.equal(await service.processProjectDeletion(storage),false)
    assert.deepEqual(deleted,[])
    await pool.query("UPDATE storage_upload_sessions SET expires_at=now()-interval '2 minutes' WHERE id=$1",[upload.uploadId])
    assert.equal(await service.processProjectDeletion(storage),true)
    assert.deepEqual(deleted,[session.staging_key])
  })

  await t.test('project purge retains shared objects and retries partial storage cleanup', async () => {
    const {MembershipService}=await import('../server/src/modules/membership/service.ts')
    const memberships=new MembershipService(pool)
    const fixture=await setup('Project pending deletion', 'text', sourceText, false, true)
    const output=await fixture.attach(fixture.target,'text')
    const run=await fixture.submit(output.id,await fixture.commandBody('generate'))
    await fixture.finish(run.executionId)
    const published=await fixture.output(output.id)
    assert.ok(published.currentOutputId)
    const survivor=await setup('Project not being deleted', 'text', sourceText, false, true)
    const prefix=`projects/${fixture.projectId}/objects/`
    const [first,second,shared]=['a-project','b-project','shared'].map(name=>prefix+name)
    for(const key of [first,second,shared]){
      await pool.query("INSERT INTO storage_orphan_objects(id,project_id,storage_key,reason) VALUES($1,$2,$3,'fixture')",
        [randomUUID(),fixture.projectId,key])
    }
    const foreignId=randomUUID()
    await pool.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,payload)
      VALUES($1,$2,$1,$3,$4,$5)`,[foreignId,survivor.projectId,`forge-material://test/${foreignId}`,shared,{storageState:'referenced',mediaType:'text/plain',originalFileName:'shared.txt'}])

    const originalId=randomUUID()
    const originalKey=prefix+'original'
    await pool.query(`INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload)
      VALUES($1,$2,$1,$3,$4,$5,3,$6)`,
      [originalId,fixture.projectId,`forge-material://test/${originalId}`,originalKey,'a'.repeat(64),
        {storageState:'referenced',mediaType:'image/png'}])
    const derivatives=(await pool.query(
      'SELECT storage_key FROM material_derivatives WHERE project_id=$1 ORDER BY storage_key',[fixture.projectId])).rows.map(row=>row.storage_key)
    assert.equal(derivatives.length,2)
    const [sharedDerivative]=derivatives
    await pool.query(
      "INSERT INTO storage_orphan_objects(id,project_id,storage_key,reason) VALUES($1,$2,$3,'shared derivative fixture')",
      [randomUUID(),survivor.projectId,sharedDerivative])
    const bucketKey=key=>'/forge-phase-b-fixture/'+key
    for(const key of [first,second,shared,originalKey,...derivatives])objects.set(bucketKey(key),Buffer.from('abc'))
    const exclusiveKeys=[first,second,originalKey,...derivatives.filter(key=>key!==sharedDerivative)].sort()
    const sharedPreviewPath=`${survivor.projectPath}/storage/materials/${foreignId}/preview`
    const signed=await expect(sharedPreviewPath,200,{actor})
    const expires=Number(new URL(signed.url).searchParams.get('X-Amz-Expires'))
    assert.equal(expires,signed.expiresIn)
    assert.ok(expires>=30&&expires<=600)
    await expect(sharedPreviewPath,404,{actor:outsider})
    assert.equal(await (await fetch(signed.url)).text(),'abc')

    await expect(fixture.projectPath,401,{method:'DELETE'})
    await expect(fixture.projectPath,404,{actor:outsider,method:'DELETE'})
    for(const role of ['admin','editor','viewer']){
      await pool.query(`INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')
        ON CONFLICT (project_id,user_id) WHERE status='active' DO UPDATE SET role=excluded.role`,
        [randomUUID(),fixture.projectId,outsider.user.id,role])
      await expect(fixture.projectPath,404,{actor:outsider,method:'DELETE'})
    }

    const siteAdminBefore=process.env.FORGE_SITE_ADMIN_USER_IDS
    try{
      process.env.FORGE_SITE_ADMIN_USER_IDS=outsider.user.id
      await expect(fixture.projectPath,404,{actor:outsider,method:'DELETE'})
    }finally{
      if(siteAdminBefore===undefined)delete process.env.FORGE_SITE_ADMIN_USER_IDS
      else process.env.FORGE_SITE_ADMIN_USER_IDS=siteAdminBefore
    }

    const submitted=await expect(fixture.projectPath,202,{actor,method:'DELETE'})
    assert.equal(submitted.state,'pending')
    assert.deepEqual(await expect(fixture.projectPath,202,{actor,method:'DELETE'}),submitted)
    await expect(fixture.projectPath+'/members/me',409,{actor:outsider,method:'DELETE'})
    assert.equal((await request(fixture.projectPath,{actor})).error.code,'PROJECT_DELETION_PENDING')
    const {MaterialDerivativeRunner}=await import('../server/src/modules/storage/derivative-runner.ts')
    await pool.query("UPDATE material_derivative_jobs SET next_attempt_at='infinity' WHERE project_id<>$1 AND state IN ('queued','retry')",[fixture.projectId])
    const runner=new MaterialDerivativeRunner(pool,{readObject:async()=>assert.fail('Deleting project must not dispatch')})
    assert.equal(await runner.runOnce(),false)

    const attempts=[]
    for(let attempt=0;attempt<3;attempt++){
      await pool.query("UPDATE projects SET payload=jsonb_set(payload,'{deletion,nextAttemptAt}','\"2000-01-01T00:00:00Z\"') WHERE id=$1",[fixture.projectId])
      assert.equal(await memberships.processProjectDeletion({delete:async key=>{
        attempts.push(key)
        if(key===second)throw Error('Fixture storage failure')
        objects.delete(bucketKey(key))
      }}),true)
    }
    const keysUntilFailure=exclusiveKeys.slice(0,exclusiveKeys.indexOf(second)+1)
    assert.deepEqual(attempts,Array.from({length:3},()=>keysUntilFailure).flat())
    const list=await expect('/api/v1/projects',200,{actor})
    assert.equal(list.projects.find(project=>project.id===fixture.projectId).deletionState,'failed')
    assert.equal((await pool.query('SELECT 1 FROM workflow_canvas_output_results WHERE project_id=$1',[fixture.projectId])).rowCount,1)
    assert.equal((await pool.query('SELECT 1 FROM material_derivatives WHERE project_id=$1',[fixture.projectId])).rowCount,2)
    await expect(fixture.projectPath,202,{actor,method:'DELETE'})
    const restarted=new MembershipService(pool)
    const deleted=[]
    assert.equal(await restarted.processProjectDeletion({delete:async key=>{deleted.push(key);objects.delete(bucketKey(key))}}),true)
    assert.deepEqual(deleted,exclusiveKeys)
    for(const key of exclusiveKeys)assert.equal(objects.has(bucketKey(key)),false)
    for(const key of [shared,sharedDerivative])assert.deepEqual(objects.get(bucketKey(key)),Buffer.from('abc'))
    assert.equal((await pool.query('SELECT 1 FROM material_derivatives WHERE project_id=$1',[fixture.projectId])).rowCount,0)
    assert.equal((await pool.query('SELECT 1 FROM projects WHERE id=$1',[fixture.projectId])).rowCount,0)
    assert.equal((await pool.query('SELECT 1 FROM material_metadata WHERE id=$1',[foreignId])).rowCount,1)
    await expect(fixture.projectPath,404,{actor})
    await expect(`${fixture.projectPath}/storage/materials/${originalId}/preview`,404,{actor})
    await expect(fixture.projectPath,404,{actor,method:'DELETE'})
    assert.equal(await (await fetch(signed.url)).text(),'abc')
    const refreshed=await expect(sharedPreviewPath,200,{actor})
    assert.equal(await (await fetch(refreshed.url)).text(),'abc')
    const audit=(await pool.query(
      'SELECT result FROM security_audit_events WHERE project_id=$1 AND action LIKE $2 ORDER BY id',
      [fixture.projectId,'project.delete.%'])).rows.map(row=>row.result)
    assert.deepEqual(audit,['allowed','failure','failure','failure','allowed','success'])
  })

  if(process.env.FORGE_OUTPUT_PHASE_B_PRIVATE_DRAFT === 'true') await t.test('private scope rejects forged membership and revoked worker actors without publishing', async()=>{
    const fixture=await setup('Private authorization')
    const output=await fixture.attach(fixture.target,'text')
    const initial=await fixture.submit(output.id,await fixture.commandBody('generate'))
    await fixture.finish(initial.executionId)
    const selected=await fixture.output(output.id)
    const count=async()=> (await pool.query(`SELECT
      (SELECT count(*) FROM workflow_executions WHERE project_id=$1)::int executions,
      (SELECT count(*) FROM command_receipts WHERE project_id=$1)::int receipts,
      (SELECT count(*) FROM workflow_canvas_output_results WHERE project_id=$1)::int results`,[fixture.projectId])).rows[0]
    await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'editor','active')",[randomUUID(),fixture.projectId,outsider.user.id])
    const previousAdmin=process.env.FORGE_SITE_ADMIN_USER_IDS
    process.env.FORGE_SITE_ADMIN_USER_IDS=outsider.user.id
    const before=await count()
    try{
      for(const path of [fixture.outputPath,fixture.outputPath+'/'+output.id,fixture.outputPath+'/'+output.id+'/history'])await expect(path,404,{actor:outsider})
      await expect(fixture.outputPath,404,{actor:outsider,body:{version:1,definitionId:fixture.original.id,definitionRevision:1,nodeId:fixture.target.id,generationType:'text',expectedCanvasRevision:await fixture.canvasRevision()}})
      await expect(fixture.outputPath+'/'+output.id,404,{actor:outsider,method:'PATCH',body:{version:1,generationType:'text',expectedCanvasRevision:await fixture.canvasRevision()}})
      await expect(fixture.outputPath+'/'+output.id+'/selection',404,{actor:outsider,method:'PATCH',body:{version:1,expectedSelectionRevision:selected.selectionRevision,...reference(selected)}})
      await expect(fixture.outputPath+'/'+output.id+'/regeneration-draft',404,{actor:outsider,body:{version:1,expectedCanvasRevision:await fixture.canvasRevision()}})
      await expect(fixture.outputPath+'/'+output.id+'/executions',404,{actor:outsider,body:await fixture.commandBody('generate')})
      assert.deepEqual(await count(),before)
    }finally{if(previousAdmin===undefined)delete process.env.FORGE_SITE_ADMIN_USER_IDS;else process.env.FORGE_SITE_ADMIN_USER_IDS=previousAdmin}
    for(const revoke of ['session','membership','owner','during-provider']){
      const target=await fixture.submit(output.id,await fixture.commandBody('regenerate'))
      const calls=textCalls.length
      const sessions=(await pool.query("SELECT id,revoked_at FROM identity_sessions WHERE user_id=$1",[actor.user.id])).rows
      const invalidate=async()=>{
        if(revoke==='membership')await pool.query("UPDATE project_memberships SET role='viewer' WHERE project_id=$1 AND user_id=$2",[fixture.projectId,actor.user.id])
        else if(revoke==='owner')await pool.query("UPDATE projects SET payload=jsonb_set(payload,'{canvasDraftOwnerId}',to_jsonb($2::text)) WHERE id=$1",[fixture.projectId,outsider.user.id])
        else await pool.query("UPDATE identity_sessions SET revoked_at=now() WHERE user_id=$1",[actor.user.id])
      }
      if(revoke==='during-provider')beforeTextReturn=invalidate;else await invalidate()
      try{assert.equal(await worker().runOnce(fixture.projectId),true)}finally{
        beforeTextReturn=undefined
        await pool.query("UPDATE project_memberships SET role='owner' WHERE project_id=$1 AND user_id=$2",[fixture.projectId,actor.user.id])
        await pool.query("UPDATE projects SET payload=jsonb_set(payload,'{canvasDraftOwnerId}',to_jsonb($2::text)) WHERE id=$1",[fixture.projectId,actor.user.id])
        for(const session of sessions)await pool.query("UPDATE identity_sessions SET revoked_at=$2 WHERE id=$1",[session.id,session.revoked_at])
      }
      assert.equal(textCalls.length,calls+(revoke==='during-provider'?1:0))
      assert.equal((await fixture.detail(target.executionId)).execution.status,revoke==='during-provider'?'paused':'failed')
      assert.deepEqual(await fixture.history(target.outputInstanceId),[])
      assert.equal((await pool.query("SELECT count(*)::int n FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2",[fixture.projectId,target.executionId])).rows[0].n,0)
    }
  })

  if(process.env.FORGE_OUTPUT_PHASE_B_PRIVATE_DRAFT === 'true') await t.test('revoked private session cannot publish history when its slot committed before terminal interruption',async()=>{
    const fixture=await setup('private committed-slot authorization')
    const output=await fixture.attach(fixture.target,'text')
    const run=await fixture.submit(output.id,await fixture.commandBody('generate'))
    const interrupted=worker(),callsBefore=textCalls.length
    const finalize=interrupted.state.finalize.bind(interrupted.state)
    interrupted.state.finalize=async(job,workerId,status)=>{
      if(job.execution_id===run.executionId&&status==='succeeded')throw Error('Private terminal interruption')
      return finalize(job,workerId,status)
    }
    await assert.rejects(interrupted.runOnce(fixture.projectId),error=>error.cause?.message==='Private terminal interruption')
    const slotsBefore=(await pool.query('SELECT * FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 ORDER BY output_id',[fixture.projectId,run.executionId])).rows
    assert.equal(slotsBefore.length,1)
    assert.deepEqual(await fixture.history(output.id),[])
    const sessions=(await pool.query('SELECT id,revoked_at FROM identity_sessions WHERE user_id=$1',[actor.user.id])).rows
    await pool.query('UPDATE identity_sessions SET revoked_at=now() WHERE user_id=$1',[actor.user.id])
    await pool.query("UPDATE server_workflow_jobs SET lease_expires_at=now()-interval '1 second' WHERE execution_id=$1",[run.executionId])
    try{await worker().runOnce(fixture.projectId)}catch(error){
      let cause=error;while(cause&&cause.classification!=='authorization')cause=cause.cause
      assert.equal(cause?.classification,'authorization')
    }finally{
      for(const session of sessions)await pool.query('UPDATE identity_sessions SET revoked_at=$2 WHERE id=$1',[session.id,session.revoked_at])
    }
    assert.equal(textCalls.length,callsBefore+1)
    assert.deepEqual((await pool.query('SELECT * FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 ORDER BY output_id',[fixture.projectId,run.executionId])).rows,slotsBefore)
    assert.deepEqual(await fixture.history(output.id),[])
    assert.notEqual((await fixture.detail(run.executionId)).execution.status,'succeeded')
    console.log('PRIVATE_SLOT_REVOKED_RECOVERY','slot retained byte-for-byte; no terminal success/history; no redispatch')
  })

})
