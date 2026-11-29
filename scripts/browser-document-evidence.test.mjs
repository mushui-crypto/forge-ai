import test from 'node:test'
import assert from 'node:assert/strict'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {createMaterialFixture} from './lib/item35-browser-fixture.mjs'
import {createBrowserEvidence,materialEvidencePlugin} from './lib/browser-failure-evidence.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

test('document evidence distinguishes controlled Vite reload and execution context replacement',{timeout:30000},async t=>{
 const server=await createMaterialFixture({server:{host:'127.0.0.1',port:0},plugins:[materialEvidencePlugin(),{name:'controlled-reload-page',configureServer(vite){vite.middlewares.use(async(req,res,next)=>{
  if(!req.url?.startsWith('/evidence-reload'))return next()
  res.setHeader('content-type','text/html')
  res.end(await vite.transformIndexHtml('/evidence-reload','<html><body><div id="root"></div><script type="module">import {React,createRoot,MaterialThumbnail} from "/__item35/runtime.mjs";createRoot(document.getElementById("root")).render(React.createElement(MaterialThumbnail,{projectId:"fixture",materialId:"composer-image"}))</script></body></html>'))
 })}}]})
 let browser
 t.after(async()=>{await browser?.close();await server.close()})
 await server.listen()
 const evidence=createBrowserEvidence()
 browser=await openChrome({evidence})
 await browser.navigate(server.resolvedUrls.local[0]+'evidence-reload?private=excluded')
 await browser.wait('window.__forgeViteEvidenceReady===true','Vite observer installed')
 await until(()=>evidence.summary().documents===1,'first document marker')
 await until(()=>evidence.snapshot().some(row=>row.kind==='react-commit'),'actual React layout commit observed')
 const before=await browser.evaluate('performance.timeOrigin')
 server.ws.send({type:'full-reload',path:'*'})
 await until(()=>evidence.summary().documents===2,'reloaded document marker')
 assert.notEqual(await browser.evaluate('performance.timeOrigin'),before)
 assert.equal(evidence.summary().reloads,1)
 assert.equal(evidence.summary().navigationCommits,2)
 assert.equal(evidence.summary().viteReloads,1)
 const starts=evidence.snapshot().filter(row=>row.kind==='document-start')
 assert.notEqual(starts[0].context,starts[1].context)
 assert.ok(evidence.snapshot().some(row=>row.kind==='contexts-cleared'||row.kind==='context-destroyed'))
 for(const row of evidence.snapshot().filter(row=>row.documentEpoch&&row.context))assert.equal(row.documentEpoch,starts.find(start=>start.context===row.context)?.documentEpoch)
 const sync=evidence.snapshot().find(row=>row.kind==='clock-sync');assert.ok(sync.rendererEpoch>=sync.nodeStart-1&&sync.rendererEpoch<=sync.nodeEnd+1)
 assert.ok(!JSON.stringify(evidence.snapshot()).includes('private'))
 console.log('controlled-reload-evidence',JSON.stringify({summary:evidence.summary(),records:evidence.snapshot().filter(row=>['document-start','navigation'].includes(row.kind))}))
})
