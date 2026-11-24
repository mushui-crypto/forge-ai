import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, createPostgresRepositories, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* isolated URL can be supplied by the caller */ }
const connectionString = process.env.DATABASE_URL_TEST
const origin = 'http://127.0.0.1:4173'

test('D4 provisions one ordinary default project, protects scope, and replaces a renamed default after deletion', { skip: !connectionString }, async t => {
  const pool = createPostgresPool(connectionString, { max: 8 })
  t.after(() => pool.end())
  await migratePostgres(pool)
  const server = createForgeServer({
    host: '127.0.0.1', port: 0, environment: 'test', corsOrigins: new Set([origin]), maxBodyBytes: 65536,
    apiOnly: true, sessionTtlSeconds: 3600, sessionIdleSeconds: 1800,
    loginFailureLimit: 5, loginFailureWindowSeconds: 60, registrationEnabled: true,
  }, pool)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}/api/v1`

  async function request(path, user, method = 'GET', body, csrf = user?.csrf) {
    const response = await fetch(base + path, {
      method,
      headers: {
        origin, 'content-type': 'application/json', 'Idempotency-Key': randomUUID(),
        ...(user ? { cookie: user.cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { response, ...(await response.json()) }
  }
  async function register() {
    const { response, data } = await request('/auth/register', null, 'POST', {
      email: `d4-${randomUUID()}@forge.example`, displayName: 'D4 Test',
      password: 'D4-Project-Entry-Test-Password-42!',
    })
    assert.equal(response.status, 201)
    return { cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; '), csrf: data.csrfToken }
  }

  const owner = await register()
  const other = await register()
  assert.equal((await request('/projects/default', null, 'POST', {})).response.status, 401)
  assert.equal((await request('/projects/default', owner, 'POST', {}, '')).response.status, 403)
  const registered = (await request('/projects', owner)).data.projects
  assert.equal(registered.length, 1)
  const [otherDefault] = (await request('/projects', other)).data.projects
  const attempts = await Promise.all(Array.from({ length: 5 }, () => request('/projects/default', owner, 'POST', {})))
  const [first] = attempts[0].data.projects
  assert.equal(first.id, registered[0].id)
  assert.equal(first.name, 'My First Project')
  assert.equal(first.role, 'owner')
  for (const { response, data } of attempts) {
    assert.equal(response.status, 200)
    assert.deepEqual(data.projects.map(project => project.id), [first.id])
  }

  const route = `/projects/${first.id}`
  const { data: { canvases } } = await request(route + '/canvases', owner)
  assert.equal(canvases.length, 1)
  assert.equal(canvases[0].projectId, first.id)
  assert.deepEqual(canvases[0].objectIds, [])
  assert.equal((await request(route + '/assets?paged=true', other)).response.status, 404)
  assert.equal((await request(route, other, 'DELETE')).response.status, 404)

  const { data: { project: second } } = await request('/projects', owner, 'POST', { name: 'Second project' })
  assert.equal((await request('/projects/default', owner, 'POST', {})).data.projects.length, 2)
  const { data: { project: existing } } = await request('/projects', other, 'POST', { name: 'Existing project' })
  assert.deepEqual(new Set((await request('/projects/default', other, 'POST', {})).data.projects.map(project => project.id)), new Set([otherDefault.id, existing.id]))

  const repositories = createPostgresRepositories(pool)
  const stamp = new Date().toISOString()
  const prefix = randomUUID()
  const seededAssets = Array.from({ length: 52 }, (_, index) => ({
    id: `${prefix}-${String(index).padStart(2, '0')}`, projectId: second.id, name: `Asset ${index}`,
    type: 'concept', currentVersionId: null, revision: 1, createdAt: stamp, updatedAt: stamp,
    deletedAt: index === 0 ? stamp : null,
  }))
  for (const asset of seededAssets) await repositories.assets.save(second.id, asset)
  const assetsRoute = `/projects/${second.id}/assets?paged=true`
  const { data: pageOne } = await request(assetsRoute, owner)
  assert.equal(pageOne.assets.length, 50)
  const { data: pageTwo } = await request(assetsRoute + '&cursor=' + encodeURIComponent(pageOne.nextCursor), owner)
  assert.deepEqual(pageTwo.assets.map(asset => asset.id), [seededAssets[1].id])
  assert.equal(pageTwo.nextCursor, null)
  assert.deepEqual((await request(route + '/assets?paged=true', owner)).data.assets, [])
  assert.equal((await request(assetsRoute, other)).response.status, 404)

  assert.equal((await request(route, owner, 'PATCH', {
    expectedRevision: first.revision, name: 'Renamed default', description: '', visualStyle: '', constraints: [],
  })).response.status, 200)
  assert.equal((await request(route, owner, 'DELETE')).response.status, 202)
  for(let attempt=0;attempt<40&&(await pool.query('SELECT 1 FROM projects WHERE id=$1',[first.id])).rowCount;attempt++)
    await new Promise(resolve=>setTimeout(resolve,200))
  const { data: { projects } } = await request('/projects', owner)
  assert.equal(projects.length, 2)
  const replacement = projects.find(project => project.id !== second.id)
  assert.equal(replacement.name, 'My First Project')
  assert.notEqual(replacement.id, first.id)
  assert.equal((await request(route + '/canvases', owner)).response.status, 404)
  assert.equal((await request(`/projects/${replacement.id}/canvases`, owner)).data.canvases.length, 1)
})
