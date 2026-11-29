import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

test('mounted MaterialThumbnail bounds bad-object signing and manual retry recovers',{timeout:60000},async t=>{
 let signs=0,objects=0,good=false,pending=false,ttl=180,stable=false,version='v1',apiDenied=false
 const vite=await createServer({server:{host:'127.0.0.1',port:0},plugins:[{name:'owned-image-http',configureServer(server){
 server.middlewares.use((req,res,next)=>{
  if(req.url==='/item35'){res.setHeader('content-type','text/html');res.end('<div id="root"></div>');return}
  if(req.url?.startsWith('/api/v1/projects/')){signs++;res.setHeader('content-type','application/json');if(apiDenied){res.statusCode=403;res.end(JSON.stringify({data:null,error:{code:'FORBIDDEN',message:'fixture denied',retryable:false},meta:{requestId:'fixture'}}));return}res.end(JSON.stringify({data:{state:pending?'pending':'ready',url:pending?undefined:'/bad-object?n='+(stable?'same':signs),expiresIn:pending?undefined:ttl,resourceVersion:version},error:null,meta:{requestId:'fixture'}}));return}
  if(req.url?.startsWith('/bad-object')){objects++;res.setHeader('cache-control','no-store');if(good){res.setHeader('content-type','image/gif');res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'))}else{res.statusCode=403;res.end('fixture object denied')}return}
  next()
 })}}]})
 let browser
 t.after(async()=>{await browser?.close();await vite.close()})
 await vite.listen();browser=await openChrome();await browser.navigate(vite.resolvedUrls.local[0]+'item35')
 await browser.evaluate(`(async()=>{const refresh=await import("/@react-refresh");refresh.default.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;const React=await import('/node_modules/.vite/deps/react.js');const {default:{createRoot}}=await import('/node_modules/.vite/deps/react-dom_client.js');const {MaterialThumbnail}=await import('/src/server-mode/MaterialThumbnail.tsx');(window.firstRoot=createRoot(document.getElementById('root'))).render(React.default.createElement(MaterialThumbnail,{projectId:'p',materialId:'m'}));return true})()`)
 if(process.env.ITEM35_BASELINE){await browser.wait('document.querySelector("img")!==null','mounted image');await new Promise(r=>setTimeout(r,1200));assert.ok(signs>=3);console.log(JSON.stringify({baseline:true,signs,objects}));return}
 await browser.wait('Boolean(document.querySelector("button[data-image-retry][data-image-failed]"))','bounded failure')
 assert.equal(signs,2);assert.equal(objects,2)
 good=true;await browser.clickSelector('button[aria-label="重新加载图片"]')
 await browser.wait('document.querySelector("img")?.naturalWidth===1','manual recovery')
 assert.equal(signs,3)
 await new Promise(resolve=>setTimeout(resolve,100))
 good=false
 await browser.evaluate(`document.querySelector('img').src='/bad-object?forced'`)
 await browser.wait('Boolean(document.querySelector("button[data-image-retry][data-image-failed]"))','successful recovery clears budget')
 assert.equal(signs,4)
 await new Promise(resolve=>setTimeout(resolve,300));assert.equal(signs,4)
 await browser.evaluate(`(async()=>{
 window.firstRoot.unmount()
 const React=(await import('/node_modules/.vite/deps/react.js')).default
 const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default
 const {MaterialThumbnail}=await import('/src/server-mode/MaterialThumbnail.tsx')
 const {useMaterialResource}=await import('/src/app/service-access/material-preview.ts')
 function Probe({projectId,materialId,variant}){
 const resource=useMaterialResource(projectId,materialId,variant)
 window.probe=resource
 return resource.imageFailed?React.createElement('button',{'data-image-retry':true,onClick:resource.retry},'retry'):resource.url?React.createElement('img',{src:resource.url,onError:resource.reportImageError,onLoad:resource.reportImageLoad}):null
 }
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 window.mount=(projectId,count=1)=>root.render(React.createElement(React.Fragment,null,...Array.from({length:count},(_,key)=>React.createElement(MaterialThumbnail,{projectId,materialId:'shared',key}))))
 window.host=host;window.mount('concurrent',2)
 let generation=0
 window.probeMount=(materialId,variant)=>root.render(React.createElement(Probe,{projectId:'probe-project',materialId,variant,key:++generation}))
 })()`)
 await browser.wait('window.host.querySelectorAll("button[data-image-retry][data-image-failed]").length===2','concurrent failures')
 assert.equal(signs,6)
 stable=true
 await browser.evaluate(`window.mount('different-project',2)`)
 await browser.wait('window.host.querySelectorAll("button[data-image-retry][data-image-failed]").length===2','stable signed URL project reset')
 // Wait for the new project effect before inspecting the result.
 await new Promise(resolve=>setTimeout(resolve,300));assert.equal(signs,8)
 good=true;pending=true
 await browser.evaluate(`window.mount('pending-project')`)
 await new Promise(resolve=>setTimeout(resolve,250))
 pending=false
 await browser.wait('window.host.querySelector("img")?.naturalWidth===1','pending polling unchanged')
 ttl=15
 await browser.evaluate(`window.mount('ttl-project')`)
 await browser.wait('window.host.querySelector("img")?.naturalWidth===1','TTL initial image')
 const beforeTtl=signs
 await new Promise(resolve=>setTimeout(resolve,1400));assert.ok(signs>beforeTtl)
 const beforeScope=signs
 await browser.evaluate(`import('/src/app/service-access/material-preview.ts').then(m=>m.setMaterialPreviewAccessScope('new-session'))`)
 await new Promise(resolve=>setTimeout(resolve,300));assert.ok(signs>beforeScope)
 ttl=180;good=false;stable=false
 await browser.evaluate(`window.probeMount('material-a','preview')`)
 await browser.wait('window.probe?.imageFailed','probe terminal')
 const beforeVariant=signs
 await browser.evaluate(`window.probeMount('material-a','original')`)
 await new Promise(resolve=>setTimeout(resolve,300));assert.equal(signs,beforeVariant+2)
 const beforeMaterial=signs
 await browser.evaluate(`window.probeMount('material-b','original')`)
 await new Promise(resolve=>setTimeout(resolve,300));assert.equal(signs,beforeMaterial+2)
 // Refreshing a changed derivative version gets a fresh failure budget.
 version='v2'
 const beforeVersion=signs
 await browser.evaluate(`import('/src/app/service-access/material-preview.ts').then(m=>{m.invalidateMaterialResource('probe-project','material-b');window.probeMount('material-b','original')})`)
 await new Promise(resolve=>setTimeout(resolve,300));assert.equal(signs,beforeVersion+2)
 const beforeDenied=signs;apiDenied=true
 await browser.evaluate(`window.probeMount('denied','thumbnail')`)
 await browser.wait('Boolean(window.probe?.error)','API 403 remains an API failure')
 await new Promise(resolve=>setTimeout(resolve,300));assert.equal(signs,beforeDenied+1)
 apiDenied=false
 await browser.evaluate(`(async()=>{
 const React=(await import('/node_modules/.vite/deps/react.js')).default
 const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default
 const {CanvasResourceLibrary}=await import('/src/components/canvas/CanvasResourceLibrary.tsx')
 const {GlobalAssetLibrary}=await import('/src/server-mode/CreationHome.tsx')
 const container=document.createElement('div');document.body.append(container)
 window.cardActions=0
 createRoot(container).render(React.createElement(React.Fragment,null,
 React.createElement(CanvasResourceLibrary,{projectId:'cards',items:[{assetId:'a',assetName:'Fixture asset',versionId:'v',materialId:'card-material'}],selected:[],query:'',onQuery:()=>{},onToggle:()=>window.cardActions++,onAdd:()=>{},onClose:()=>{},onDragStart:()=>{},onDragEnd:()=>{},loading:false,error:'',disabled:false}),
 React.createElement(GlobalAssetLibrary,{assets:[{id:'a',projectId:'cards',name:'Fixture asset',type:'concept',updatedAt:new Date().toISOString(),currentMaterial:{id:'cover-material',mediaType:'image/png',mock:false}}],projects:[],loaded:true,hasMore:false,loadingMore:false,onLoadMore:()=>{},onAsset:()=>window.cardActions++})))
 })()`)
 await browser.wait('Boolean(document.querySelector(".canvas-resource-card [data-image-retry]") && document.querySelector(".server-library-cover button"))','real card failures')
 assert.equal(await browser.evaluate('document.querySelectorAll("button button").length'),0)
 await browser.clickSelector('.canvas-resource-card [data-image-retry]')
 assert.equal(await browser.evaluate('window.cardActions'),0)
 await browser.activate('resource selection','.canvas-resource-item')
 assert.equal(await browser.evaluate('window.cardActions'),1)
 console.log(JSON.stringify({signs,objects}))
})
