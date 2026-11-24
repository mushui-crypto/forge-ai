import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

const vite = await createServer({ server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await vite.listen()
  browser = await openChrome()
  const origin = vite.resolvedUrls.local[0]
  await browser.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const params = new URLSearchParams(location.search);
      const fixture = window.startupFixture = {
        mode: params.get('fixture'), seen: [], requests: [], releases: {}
      };
      const selectors = {
        login: '.server-auth-shell', home: '#home-title', projects: '#workspace-projects-title',
        canvas: '.canvas-workspace', overview: '.server-project-management', library: '#asset-library-title',
        assets: '[data-module=assets]', workflows: '.workflow-management'
      };
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const [view, selector] of Object.entries(selectors)) {
            if (node.matches(selector) || node.querySelector(selector)) fixture.seen.push(view);
          }
        }
      }).observe(document, {childList:true, subtree:true});
      const user = {id:'user', email:'fixture@example.test', displayName:'Fixture'};
      const project = {id:'project', name:'Test project', revision:1, role:'owner', updatedAt:'2026-01-01'};
      const draft = {...project,id:'draft'};
      const canvas = (id, projectId) => ({
        document:{id,projectId,revision:1,objectIds:['node'],createdAt:'',updatedAt:''},
        objects:[{id:'node',projectId,documentId:id,revision:1,kind:'text',
          position:{x:80,y:80},size:{width:200,height:80},content:{text: 'Loaded ' + id},references:[]}]
      });
      const fetchOriginal = window.fetch.bind(window);
      const hold = key => new Promise(resolve => { fixture.releases[key] = resolve });
      const root = '/api/v1/projects/project';
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href).pathname;
        if (!path.startsWith('/api/v1/')) return fetchOriginal(url, options);
        fixture.requests.push(path);
        let status = 200;
        let data = {items:[],assets:[],drafts:[],projects:[],bindings:[],definitions:[],executions:[],runs:[]};
        if (path === '/api/v1/auth/me') {
          if (fixture.mode === 'slow') await hold('auth');
          if (fixture.mode === 'network') throw new TypeError('Offline');
          if (fixture.mode === 'expired') status = 401;
          data = {user};
        } else if (path === '/api/v1/projects') {
          if (['slow','draft-aux'].includes(fixture.mode)) await hold('projects');
          data = {projects:[project]};
        } else if (path === '/api/v1/canvas-drafts') {
          if (['slow','draft-aux'].includes(fixture.mode)) await hold('optionalDrafts');
          data = {drafts:[draft]};
        } else if (path === '/api/v1/canvas-drafts/draft') {
          data = canvas('draft','draft');
        } else if (path === root) {
          data = {project,context:{description:'Project brief',visualStyle:'Industrial',constraints:[]}};
        } else if (path === root + '/canvases/canvas') {
          if (fixture.mode === 'slow') await hold('canvas');
          if (fixture.mode === 'denied') status = 403;
          if (fixture.mode === 'route-expired') status = 401;
          data = canvas('canvas','project');
        } else if (path === root+'/canvases') {
          data = {canvases:[canvas('canvas','project').document]};
        } else if (path === '/api/v1/library/assets') {
          if (fixture.mode === 'library') await hold('library');
          if (fixture.mode === 'route-expired') status = 401;
        } else if (path === root+'/assets') {
          await new Promise(resolve => setTimeout(resolve, 120));
        } else if (path === root+'/storage/uploads') {
          if (fixture.mode === 'asset-aux') await hold('uploads');
          data = {uploads:[]};
        } else if (path === root+'/assets/summary') {
          data = {items:[],count:0,typeCounts:{}};
        } else if (path === root+'/workflows/catalog') {
          if (fixture.mode === 'workflow') await hold('catalog');
          if (fixture.mode === 'route-expired') status = 401;
        } else if (path === root+'/workflows/definitions/flow') {
          if (fixture.mode === 'workflow') await hold('definition');
          data = {kind:'summary',id:'flow',projectId:'project',revision:1,name:'Restored workflow',createdAt:''};
        }
        return Response.json({data,error:status===200?null:{code:'UNAVAILABLE',message:'Route unavailable'},meta:{}},{status});
      };
    })()`,
  })

  const visible = selector => `Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`
  const startup = '.server-canvas-loading'
  const go = search => browser.navigate(new URL(search, origin).href)
  const waitVisible = (selector, label) => browser.wait(visible(selector), label)
  const assertViews = async (...allowed) => {
    const seen = await browser.evaluate('[...new Set(startupFixture.seen)]')
    assert.deepEqual(seen.sort(), allowed.sort())
    assert.equal(await browser.evaluate(visible(startup)), false)
  }
  const reload = async selector => {
    const time = await browser.evaluate('performance.timeOrigin')
    await browser.evaluate('location.reload(); true')
    await browser.wait(`performance.timeOrigin !== ${time} && ${visible(selector)}`, 'target visible after a full reload')
  }
  const cases = [
    ['?view=home','#home-title','home'],
    ['?view=projects','#workspace-projects-title','projects'],
    ['?view=overview&project=project','.server-project-management','overview'],
    ['?view=canvas&project=project&canvas=canvas','[data-canvas-object-id=node]','canvas'],
    ['?view=canvas&draft=draft','.canvas-workspace[data-direct-draft]','canvas'],
    ['?view=library','#asset-library-title','library'],
    ['?view=assets&project=project','[data-module=assets]','assets'],
    ['?view=workflows&project=project','.workflow-management','workflows'],
  ]
  for (const [search, selector, view] of cases) {
    await go(search)
    await waitVisible(selector, view)
    await assertViews(view)
    await reload(selector)
    await assertViews(view)
  }
  console.log('PASS: eight routes restore directly on navigation and refresh.')

  const slow = '?view=canvas&project=project&canvas=canvas&fixture=slow'
  await go(slow)
  await browser.wait('Boolean(startupFixture.releases.auth)', 'session check pending')
  await waitVisible(startup, 'shared loader during auth')
  assert.deepEqual(await browser.evaluate('startupFixture.seen'), [])
  await browser.evaluate('startupFixture.releases.auth(); true')
  await browser.wait('Boolean(startupFixture.releases.projects && startupFixture.releases.optionalDrafts)', 'parallel project and draft requests')
  assert.equal(await browser.evaluate(visible(startup)), true)
  assert.deepEqual(await browser.evaluate('startupFixture.seen'), [])
  await browser.evaluate('startupFixture.releases.projects(); true')
  await browser.wait('Boolean(startupFixture.releases.canvas)', 'direct canvas read before optional list settles')
  assert.equal(await browser.evaluate(visible(startup)), true)
  assert.deepEqual(await browser.evaluate('startupFixture.seen'), [])
  await browser.evaluate('startupFixture.releases.canvas(); true')
  await waitVisible('[data-canvas-object-id=node]', 'canvas ready while optional drafts remain pending')
  assert.equal(await browser.evaluate("startupFixture.requests.includes('/api/v1/projects/project/canvases')"), false)
  await assertViews('canvas')
  await browser.evaluate('startupFixture.releases.optionalDrafts(); true')
  console.log('PASS: gated slow auth, projects and canvas reads use one loader, with optional drafts in parallel.')

  await go('?view=canvas&draft=draft&fixture=draft-aux')
  await browser.wait('Boolean(startupFixture.releases.projects && startupFixture.releases.optionalDrafts)', 'workspace lists pending')
  await waitVisible('.canvas-workspace[data-direct-draft]', 'draft ready independently of lists')
  await assertViews('canvas')
  await browser.evaluate('startupFixture.releases.projects(); startupFixture.releases.optionalDrafts(); true')

  await go('?view=library&fixture=library')
  await browser.wait('Boolean(startupFixture.releases.library)', 'library first page pending')
  await waitVisible(startup, 'shared loader for the library first page')
  assert.deepEqual(await browser.evaluate('startupFixture.seen'), [])
  await browser.evaluate('startupFixture.releases.library(); true')
  await waitVisible('#asset-library-title', 'library first page visible')
  await assertViews('library')
  console.log('PASS: private drafts load independently, and the library waits for its first page.')

  await go('?view=workflows&project=project&workflow=flow&fixture=workflow')
  await browser.wait('Boolean(startupFixture.releases.catalog && startupFixture.releases.definition)', 'parallel Workflow catalog and selected definition')
  await waitVisible(startup, 'shared loader for Workflow data')
  assert.equal(await browser.evaluate(visible('.workflow-management')), false)
  await browser.evaluate('startupFixture.releases.catalog(); true')
  assert.equal(await browser.evaluate(visible(startup)), true)
  await browser.evaluate('startupFixture.releases.definition(); true')
  await waitVisible('.workflow-management', 'selected Workflow visible')
  assert.equal(await browser.evaluate("document.querySelector('.workflow-management').textContent.includes('Restored workflow')"), true)
  await assertViews('workflows')

  await go('?view=assets&project=project&fixture=asset-aux')
  await browser.wait('Boolean(startupFixture.releases.uploads)', 'secondary upload list pending')
  await waitVisible('[data-module=assets]', 'assets ready without secondary uploads')
  await assertViews('assets')
  await browser.evaluate('startupFixture.releases.uploads(); true')
  console.log('PASS: Workflow awaits its catalog and selection, while project assets do not await upload history.')

  await go('?view=canvas&project=missing&canvas=canvas')
  await waitVisible('#workspace-projects-title', 'missing project fallback')
  assert.equal(await browser.evaluate("document.querySelector('[role=alert]').textContent.includes('不可访问')"), true)
  await assertViews('projects')

  const target = '?view=canvas&project=project&canvas=canvas&fixture='
  for (const expiredRoute of [target+'expired',target+'route-expired','?view=library&fixture=route-expired','?view=workflows&project=project&fixture=route-expired']) {
    await go(expiredRoute)
    await waitVisible('.server-auth-shell', 'confirmed expired session')
    const seen = await browser.evaluate('startupFixture.seen')
    assert.equal(seen.includes('home'), false)
    assert.equal(seen.at(-1), 'login')
    assert.equal(await browser.evaluate(visible(startup)), false)
  }
  for (const mode of ['network','denied']) {
    await go(target+mode)
    await waitVisible('.workspace-route-not-found [role=alert]', 'recoverable startup error')
    await assertViews()
    await browser.evaluate("startupFixture.mode = 'ok'; true")
    await browser.click('重试')
    await waitVisible('[data-canvas-object-id=node]', 'retry restores the original route')
    await assertViews('canvas')
  }
  console.log('PASS: expired sessions, missing projects, permission denial and network retry reach a terminal view.')
} finally {
  await browser?.close()
  await vite.close()
}
