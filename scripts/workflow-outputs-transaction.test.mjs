import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createPostgresPool, migratePostgres, createPostgresRepositories} from '../server/src/persistence/postgres.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {NodeExecutorRegistry, createFakeExecutor} from '../server/src/modules/workflow-runtime/executor.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {createBusinessApiHandler} from '../server/src/api/business-router.ts'

test('outputs reuse the request transaction with a real single-connection pool', {timeout: 120000}, async t => {
  if (!process.env.DATABASE_URL_TEST) process.loadEnvFile(new URL('../.env.postgres', import.meta.url))
  const url = new URL(process.env.DATABASE_URL_TEST)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === '54330', 'Only the isolated local test cluster is accepted')
  const admin = createPostgresPool(url.href, {max: 1}), name = `forge_outputs_tx_${randomUUID().replaceAll('-', '')}`
  let owned = false, setup, pool
  t.after(async () => {
    await pool?.end()
    await setup?.end()
    try { if (owned) await admin.query(`DROP DATABASE "${name}"`) } finally { await admin.end() }
  })
  await admin.query(`CREATE DATABASE "${name}"`)
  owned = true
  url.pathname = `/${name}`
  setup = createPostgresPool(url.href)
  await migratePostgres(setup)
  const config = {environment: 'test', corsOrigins: new Set(['http://localhost']), sessionTtlSeconds: 3600, sessionIdleSeconds: 1800, loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true}
  const identity = new IdentityService(setup, config)
  const issued = await identity.register(`outputs-${randomUUID()}@forge.example`, 'Outputs-Transaction-42!', 'Outputs test')
  const session = await identity.authenticate(issued.token), actor = issued.user.id
  const repos = createPostgresRepositories(setup), projectId = randomUUID(), contextId = randomUUID(), at = new Date().toISOString()
  await repos.projects.save({id: projectId, name: 'Outputs transaction', currentContextId: contextId, currentGameSpecId: null, revision: 1, createdAt: at, updatedAt: at})
  await repos.contexts.save(projectId, {id: contextId, projectId, revision: 1, description: '', visualStyle: '', constraints: [], createdAt: at})
  await setup.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')", [randomUUID(), projectId, actor])
  const outputs = [{id: 'text', name: 'text', direction: 'output', dataType: 'text@1', required: true}]
  const manifest = {typeId: 'test.outputs-tx@1', nodeSchemaVersion: 1, registryVersion: 'outputs-tx-v1', category: 'processing', title: 'Text', inputs: [], outputs, configSchema: {id: 'outputs-tx', digest: 'a'.repeat(64), properties: {}}, capability: 'local-mock', availability: 'available', executable: true, executorId: 'test.outputs-tx', adapterVersion: 'fake-v1', permissions: ['workflow.execute'], providerRequirement: null, errorClassification: ['validation']}
  const registry = createNodeRegistry([manifest]).value
  const definition = {id: randomUUID(), projectId, revision: 1, name: 'Text', schemaVersion: 2, createdAt: at, nodes: [{id: 'text', type: manifest.typeId, parameters: {}, nodeSchemaVersion: 1, registryVersion: manifest.registryVersion, inputs: [], outputs}], edges: []}
  await repos.workflows.saveDefinition(projectId, definition, null, {schemaVersion: 2, registry})
  const created = await new WorkflowExecutionApi(setup, identity, {registry}).create(projectId, actor, session, randomUUID(), {definitionId: definition.id, definitionRevision: 1, scope: {kind: 'all', nodeIds: []}, inputs: [], modelOverrides: []}, randomUUID())
  const fake = createFakeExecutor(manifest, {outputs: {text: 'committed text'}})
  const worker = new WorkflowScheduler(setup, {executors: new NodeExecutorRegistry(registry, [fake.executor])})
  await worker.runOnce(projectId)
  assert.equal((await worker.state.read(created.result.job)).execution.status, 'succeeded')
  const executionId = created.result.execution.id

  pool = createPostgresPool(url.href, {max: 1, connectionTimeoutMillis: 200})
  let active = 0, nestedBorrows = 0
  const queries = [], connect = pool.connect
  pool.connect = function (...args) {
    if (active) nestedBorrows++
    return connect.apply(this, args)
  }
  pool.on('acquire', () => active++)
  pool.on('release', () => active--)
  pool.on('connect', client => {
    const query = client.query
    client.query = function (...args) {
      queries.push({sql: args[0], parameters: args[1]})
      return query.apply(this, args)
    }
  })
  const handler = createBusinessApiHandler(pool, new IdentityService(pool, config), config)
  const request = async (targetProject = projectId, query = '', environment = 'test') => {
    queries.length = 0
    nestedBorrows = 0
    const path = `/api/v1/projects/${targetProject}/workflows/executions/${executionId}/outputs`
    const current = environment === 'test' ? handler : createBusinessApiHandler(pool, new IdentityService(pool, config), {...config, environment})
    const response = await current({method: 'GET', url: path + query, headers: {cookie: `${environment === 'production' ? '__Host-forge_session' : 'forge_session'}=${issued.token}`}}, path, {}, randomUUID())
    assert.equal(nestedBorrows, 0, `no second pool borrow while the request transaction is held (HTTP ${response.status})`)
    assert.equal(active, 0, 'request releases its transaction')
    return response
  }
  for (const role of ['owner', 'editor', 'admin', 'viewer']) {
    await t.test(`${role} reads committed output metadata using the held client`, async () => {
      await setup.query('UPDATE project_memberships SET role=$2 WHERE project_id=$1', [projectId, role])
      const response = await request(projectId, '?includeTextPromotion=true')
      assert.equal(response.status, 200, JSON.stringify(response.error))
      assert.equal(response.data.readModelVersion, 1)
      assert.equal(response.data.items.length, 1)
      assert.equal(response.data.items[0].slots[0].dataType, 'text@1')
      const begin = queries.findIndex(q => q.sql === 'BEGIN'), commit = queries.findIndex(q => q.sql === 'COMMIT')
      const authorizations = queries.map((q, i) => q.sql.includes('SELECT m.role') ? i : -1).filter(i => i >= 0)
      const outputRead = queries.findIndex(q => q.sql.includes('SELECT a.node_run_id,a.attempt,a.outputs'))
      assert.equal(authorizations.length, 2, 'router and standalone API authorization are both preserved')
      assert.ok(authorizations.every(i => i > begin && i < outputRead) && outputRead < commit)
      assert.deepEqual(queries[outputRead].parameters.slice(-2), [true, role === 'owner' || role === 'editor'])
    })
  }
  await t.test('production suppresses text promotion even when requested', async () => {
    assert.equal((await request(projectId, '?includeTextPromotion=true', 'production')).status, 200)
    assert.deepEqual(queries.find(q => q.sql.includes('SELECT a.node_run_id,a.attempt,a.outputs')).parameters.slice(-2), [false, false])
  })
  await t.test('an authorized project cannot read another project execution', async () => {
    const other = randomUUID()
    await repos.projects.save({id: other, name: 'Other', currentContextId: randomUUID(), currentGameSpecId: null, revision: 1, createdAt: at, updatedAt: at})
    await setup.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')", [randomUUID(), other, actor])
    const response = await request(other)
    assert.equal(response.status, 404)
    assert.equal(response.error.code, 'NOT_FOUND')
  })
  await t.test('standalone API still authorizes its supplied executor and rejects removed membership', async () => {
    const api = new WorkflowExecutionApi(pool, identity)
    assert.equal((await api.outputs(projectId, executionId, actor, pool, new URLSearchParams())).items.length, 1)
    await setup.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1", [projectId])
    await assert.rejects(api.outputs(projectId, executionId, actor, pool, new URLSearchParams()), error => error.status === 404 && error.code === 'NOT_FOUND')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await assert.rejects(api.outputs(projectId, executionId, actor, client, new URLSearchParams()), error => error.status === 404 && error.code === 'NOT_FOUND')
      assert.equal(nestedBorrows, 0, 'standalone authorization also uses the supplied transaction')
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
    const response = await request()
    assert.equal(response.status, 404)
    assert.equal(response.error.code, 'NOT_FOUND')
  })
})
