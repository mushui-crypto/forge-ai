import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {createBrowserEvidence} from './lib/browser-failure-evidence.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

test('document evidence distinguishes a controlled reload without recording its URL',{timeout:30000},async t=>{
 const server=createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end('<button>fixture</button>')})
 let browser
 t.after(async()=>{await browser?.close();await new Promise(resolve=>server.close(resolve))})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const evidence=createBrowserEvidence()
 browser=await openChrome({evidence})
 await browser.navigate(`http://127.0.0.1:${server.address().port}/?private=excluded`)
 await until(()=>evidence.summary().documents===1,'first document marker')
 const before=await browser.evaluate('performance.timeOrigin')
 await browser.reload()
 await until(()=>evidence.summary().documents===2,'reloaded document marker')
 assert.notEqual(await browser.evaluate('performance.timeOrigin'),before)
 assert.equal(evidence.summary().reloads,1)
 assert.equal(evidence.summary().navigationCommits,2)
 assert.ok(!JSON.stringify(evidence.snapshot()).includes('private'))
 console.log('controlled-reload-evidence',JSON.stringify({summary:evidence.summary(),records:evidence.snapshot().filter(row=>['document-start','navigation'].includes(row.kind))}))
})
