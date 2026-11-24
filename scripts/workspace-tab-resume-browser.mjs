import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

const vite = await createServer({ server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await vite.listen()
  browser = await openChrome()
  browser.onEvent('Runtime.consoleAPICalled', event => { if (event.type === 'error') console.error(event.args.map(arg => arg.description ?? arg.value).join(' ')) })
  const origin = vite.resolvedUrls.local[0]
  await browser.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const fixture = window.resumeFixture = { hidden: false, requests: [], mode: 'ok' };
      Object.defineProperty(document, 'hidden', {get: () => fixture.hidden});
      fixture.visibility = hidden => {
        fixture.hidden = hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const user = {id:'user', email:'fixture@example.test', displayName:'Fixture'};
      const project = {id:'project', name:'Test project', revision:1, role:'owner', updatedAt:'2026-01-01'};
      const doc = {id:'canvas', projectId:project.id, revision:1, objectIds:['node'], createdAt:'', updatedAt:''};
      const obj = {id:'node', projectId:project.id, documentId:doc.id, revision:1, kind:'text',
        position:{x:100,y:100}, size:{width:200,height:80}, content:{text:'Original node'}, references:[]};
      const base = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href).pathname;
        if (!path.startsWith('/api/v1/')) return base(url, options);
        fixture.requests.push(path);
        let status = 200;
        let data = {items:[], assets:[], drafts:[], projects:[], bindings:[], definitions:[], executions:[], runs:[]};
        if (path.endsWith('/auth/me')) {
          if (fixture.mode === 'offline') throw new TypeError('Offline');
          if (fixture.mode === 'pending') await new Promise(resolve => { fixture.release = resolve });
          if (fixture.mode === 'expired') status = 401;
          data = {user};
        }
        else if (path.endsWith('/projects')) data = {projects:[project]};
        else if (path.endsWith('/canvas-drafts')) data = {drafts:[{...project,id:'draft'}]};
        else if (path.endsWith('/canvas-drafts/draft')) data = {document:{...doc,id:'draft',projectId:'draft'}, objects:[{...obj,projectId:'draft',documentId:'draft'}]};
        else if (path.endsWith('/canvases')) data = {canvases:[doc]};
        else if (path.endsWith('/canvases/canvas')) data = {document:doc, objects:[obj]};
        else if (path.endsWith('/workflow-bindings')) data = {definitions:[], bindings:[]};
        else if (path.endsWith('/workflow-output-cards') || path.endsWith('/outputs')) data = {items:[], outputs:[]};
        else if (path.endsWith('/node-manifests')) data = {manifests:[], models:{}};
        else if (path.endsWith('/conversations')) data = {conversations:[]};
        else if (path.endsWith('/generations')) data = {runs:[]};
        return Response.json({data, error: status === 401 ? {code:'UNAUTHORIZED',message:'Expired'} : null, meta:{}}, {status});
      };
    })()`,
  })
  const url = new URL('?view=canvas&project=project&canvas=canvas', origin).href
  await browser.navigate(url)
  const node = 'document.querySelector("[data-canvas-object-id=node]")'
  await browser.wait(`Boolean(${node})`, 'existing canvas and node')
  const initialTransform = await browser.evaluate("document.querySelector('.canvas-world').style.transform")
  await browser.evaluate(`document.querySelector('.canvas-zoom button[aria-label="放大"]').click(); true`)
  await browser.wait(`document.querySelector('.canvas-world').style.transform !== ${JSON.stringify(initialTransform)}`, 'changed canvas viewport')
  await browser.clickSelector('[data-canvas-object-id=node]')
  await browser.wait(`${node}?.classList.contains('selected')`, 'selected canvas node')
  await browser.evaluate(`resumeFixture.transform = document.querySelector('.canvas-world').style.transform; resumeFixture.node = ${node}; resumeFixture.requests = []; resumeFixture.mode = 'pending'; true`)
  await browser.evaluate(`resumeFixture.visibility(true); resumeFixture.visibility(false);
    resumeFixture.visibility(true); resumeFixture.visibility(false); true`)
  await browser.wait('Boolean(resumeFixture.release)', 'single pending session check')
  assert.equal(await browser.evaluate(`${node} === resumeFixture.node`), true)
  assert.equal(await browser.evaluate(`${node}.classList.contains('selected') && document.querySelector('.canvas-world').style.transform === resumeFixture.transform`), true)
  assert.deepEqual(await browser.evaluate('resumeFixture.requests.filter(p => /auth\\/me|projects$|canvases$|canvases\\/canvas$/.test(p))'), ['/api/v1/auth/me'])
  await browser.evaluate("resumeFixture.mode = 'ok'; resumeFixture.release(); true")
  await browser.evaluate('new Promise(resolve => setTimeout(resolve, 100))')

  await browser.evaluate("resumeFixture.mode = 'offline'; resumeFixture.visibility(true); resumeFixture.visibility(false); true")
  await browser.wait("resumeFixture.requests.filter(p => p.endsWith('/auth/me')).length === 2", 'offline session check')
  assert.equal(await browser.evaluate(`${node} === resumeFixture.node`), true)
  await browser.evaluate("resumeFixture.mode = 'expired'; resumeFixture.visibility(true); resumeFixture.visibility(false); true")
  await browser.wait('Boolean(document.querySelector(".server-auth-shell"))', 'expired session enters login')
  assert.equal(await browser.evaluate(`Boolean(${node})`), false)

  await browser.evaluate("location.reload(); true")
  await browser.wait(`Boolean(${node})`, 'full reload restores project canvas')
  const draftUrl = new URL('?view=canvas&draft=draft', origin).href
  await browser.navigate(draftUrl)
  await browser.wait(`Boolean(${node})`, 'opened private draft')
  await browser.evaluate("location.reload(); true")
  await browser.wait(`Boolean(${node}) && resumeFixture.requests.includes('/api/v1/canvas-drafts/draft')`, 'full reload restores private draft')
  console.log('PASS: tab resume keeps the canvas mounted, deduplicates checks, tolerates a failed request, signs out on 401, and restores on reload.')
} finally {
  await browser?.close()
  await vite.close()
}
