import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,preview} from 'vite'
import {productEntry} from './item29-dependency-snapshot.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

test('shipped product entry removes retired switches while retaining invitations and Local data', {timeout:90000}, async t=>{
 const outDir=await mkdtemp(join(tmpdir(),'forge-entry-build-'))
 let server,browser
 t.after(async()=>{
  try{await browser?.close()}finally{
   try{if(server)await server.close()}finally{await rm(outDir,{recursive:true,force:true})}
  }
 })
 await build({build:{outDir},logLevel:'error'})
 server=await preview({build:{outDir},preview:{host:'127.0.0.1',port:0},logLevel:'error',plugins:[{
  name:'signed-out-entry-fixture',
  configurePreviewServer(vite){
   vite.middlewares.use('/api/v1',(_req,res)=>{
    res.writeHead(401,{'content-type':'application/json'})
    res.end(JSON.stringify({data:null,error:{code:'UNAUTHENTICATED',message:'Signed out',retryable:false},meta:{requestId:'entry-fixture'}}))
   })
  },
 }]})
 const origin=server.resolvedUrls.local[0]
 browser=await openChrome()
 await browser.navigate(origin+'missing-page')
 await browser.wait('document.querySelector(".workspace-route-not-found h1")?.textContent==="找不到页面"','unknown route')
 // Bind the graph root to the executable scripts of the authored HTML; Vite rewrites their URLs during build.
 const html=await readFile('index.html','utf8')
 const entries=await browser.evaluate(`Array.from(new DOMParser().parseFromString(${JSON.stringify(html)},'text/html').scripts)
   .filter(script=>!['application/json','application/ld+json'].includes(script.type))
   .map(script=>[script.type,script.getAttribute('src'),script.textContent.trim()])`)
 assert.deepEqual(entries,[['module','/'+productEntry,'']])
 await browser.evaluate("localStorage.setItem('forge-demo-data-v1','historical bytes')")
 await browser.navigate(origin+'?mode=local&phase03=1&forge-reset=1&invite=fixture-token#section')
 await browser.wait('document.querySelector(".server-auth-card")!==null','canonical server login')
 assert.deepEqual(await browser.evaluate('[location.search,location.hash,localStorage.getItem("forge-demo-data-v1")]'),
  ['?invite=fixture-token','#section','historical bytes'])
 await browser.navigate(origin+'admin/')
 await browser.wait('document.querySelector("h2")?.textContent==="请先登录"','site admin route')
})
