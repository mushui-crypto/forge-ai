import { chmod, lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const production = 'https://forge.stellaxtrade.com'
const [mode, origin, file] = process.argv.slice(2)
const cookieNames = ['__Host-forge_session', 'forge_csrf']
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
class WrongAccount extends Error {}

async function request(path, cookies) {
  return fetch(origin + '/api/v1/' + path, {
    headers: { cookie: cookies.join('; ') },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
}

async function verify(qa, cookies) {
  const me = await request('auth/me', cookies)
  if (me.status === 401) return null
  if (!me.ok) throw Error('Identity endpoint failed')
  const identity = (await me.json()).data
  if (!uuid.test(identity?.user?.id) || (qa.userId && qa.userId !== identity.user.id)) {
    throw new WrongAccount()
  }
  const projects = await request('projects', cookies)
  if (!projects.ok) throw Error('Could not verify QA project ownership')
  const listing = (await projects.json()).data.projects
  if (!listing.some(project => project.id === qa.project && project.role === 'owner')) {
    throw new WrongAccount()
  }
  return identity
}

async function save(qa, cookies, identity) {
  const temp = await mkdtemp(join(dirname(file), '.ag-rec-session-'))
  const next = join(temp, 'qa.json')
  try {
    await writeFile(next, JSON.stringify({ ...qa, cookies, csrf: identity.csrfToken, userId: identity.user.id }) + '\n', { mode: 0o600 })
    await rename(next, file)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

async function main() {
  if (!['check', 'recover'].includes(mode) || origin !== production || !file) {
    throw Error('Usage: node scripts/release/ag-rec-session.mjs <check|recover> https://forge.stellaxtrade.com <private QA JSON>')
  }
  if (!(await lstat(file)).isFile()) throw Error('A regular private QA file is required')
  await chmod(file, 0o600)
  const qa = JSON.parse(await readFile(file, 'utf8'))
  if (!uuid.test(qa.project)) throw Error('Existing AG-REC QA project required')
  if (Array.isArray(qa.cookies) && await verify(qa, qa.cookies)) {
    console.log('AG-REC QA session valid. Project owner verified.')
    return
  }
  if (mode === 'check') {
    console.error('AG-REC QA session expired. Run the recover command before opening the release window.')
    process.exitCode = 3
    return
  }

  const { openChrome } = await import('../lib/workflow-fixture-chrome.mjs')
  const browser = await openChrome({ headed: true })
  try {
    await browser.call('Page.bringToFront')
    await browser.call('Page.navigate', { url: origin + '/?view=projects' })
    console.log('AG-REC QA login opened in Chrome. Waiting for manual sign-in.')
    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      const { cookies } = await browser.call('Network.getCookies', { urls: [origin + '/'] })
      const selected = cookieNames.map(name => cookies.find(cookie =>
        cookie.name === name && cookie.domain === new URL(origin).hostname && cookie.path === '/' && cookie.secure))
      if (selected.every(Boolean)) {
        const values = selected.map(cookie => cookie.name + '=' + cookie.value)
        const identity = await verify(qa, values)
        if (identity) {
          await save(qa, values, identity)
          console.log('AG-REC QA session restored. Project owner verified.')
          return
        }
      }
      await new Promise(resolve => setTimeout(resolve, 1500))
    }
    throw Error('Manual QA sign-in timed out')
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  if (error instanceof WrongAccount) {
    console.error('The signed-in account does not own the existing AG-REC QA project.')
    process.exitCode = 4
    return
  }
  console.error('AG-REC QA session check or recovery failed. Verify the private QA file, network and QA account.')
  process.exitCode = 1
})
