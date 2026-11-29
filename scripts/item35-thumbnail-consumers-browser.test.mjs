import {withBrowserFailureEvidence,materialEvidencePlugin} from './lib/browser-failure-evidence.mjs'
import {fixtureKeyParams} from './lib/fixture-keyboard.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createMaterialFixture} from './lib/item35-browser-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

test('real styled thumbnail consumers keep recovery outside their primary actions',{timeout:90000},async t=>withBrowserFailureEvidence(async evidence=>{
 const signs=new Map(),held=[]
 const signingGets=[],keyPhases=[]
 let good=false,hold=false
 const phase=(name,data={})=>{const entry={time:Date.now(),phase:name,...data,hold,held:held.length,signs:Object.fromEntries(signs)};keyPhases.push(entry);console.log('item35-key-phase',JSON.stringify(entry))}
 const plan={id:'plan',title:'Fixture plan',draft_version:1,head_revision:1,draft:{brief:{intentText:'fixture',fields:{},materialIds:[]},tasks:[{id:'task',groupId:'group',title:'Fixture task',instructions:'Keep task action separate',phase:'production',kind:'manual',required:true,dependsOn:[],workflowRef:null}],board:{canvasId:'canvas',source:'fixture',goal:'fixture',x:0,y:0,groups:[{id:'group',title:'Fixture stage',description:'',parentGroupId:null,x:0,y:120,collapsed:false}],pins:[{taskId:'task',primary:true,materialId:'board-image',name:'Image',versionNumber:1}]}},results:{}}
 const vite=await createMaterialFixture({server:{host:'127.0.0.1',port:0},plugins:[materialEvidencePlugin(),{name:'thumbnail-consumer-http',configureServer(server){server.middlewares.use((req,res,next)=>{
  if(req.url==='/item35-consumers'){res.setHeader('content-type','text/html');res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" class="app-shell"></div>');return}
  const reply=data=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({data,error:null,meta:{requestId:'fixture'}}))}
  if(req.url?.includes('/storage/materials/')){
   const id=req.url.split('/materials/')[1].split('/')[0];signs.set(id,(signs.get(id)??0)+1)
   evidence.record('sign-http',{count:signs.get(id),consumer:id==='board-image'?'board':id==='composer-image'?'composer':'cover'});const send=()=>reply({state:'ready',url:'/object/'+id+'?n='+signs.get(id),expiresIn:180,resourceVersion:'v1'})
   if(hold)held.push(send);else send();return
  }
  if(req.url?.startsWith('/object/')){res.setHeader('cache-control','no-store');if(good){res.setHeader('content-type','image/gif');res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'))}else{res.statusCode=403;res.end('owned bad object')}return}
  if(req.url?.includes('/production-plans/')){reply({plans:[plan],productionBatchEnabled:false});return}
  next()
 })}}]})
 let browser
 t.after(async()=>{held.splice(0).forEach(send=>send());await browser?.close();await vite.close()})
 await vite.listen();browser=await openChrome({evidence})
 console.log('browser-product',(await browser.call('Browser.getVersion')).product)
 browser.onEvent('Network.requestWillBeSent',event=>{if(event.request.method==='GET'&&event.request.url.includes('/storage/materials/'))signingGets.push({time:Date.now(),id:event.requestId,method:event.request.method,url:event.request.url})})
 await browser.navigate(vite.resolvedUrls.local[0]+'item35-consumers')
 await browser.evaluate(`(()=>{window.__item35Keys=[];for(const type of ['keydown','keyup','pointerdown','pointerup','click','focusin','focusout'])document.addEventListener(type,event=>{const e=document.activeElement;window.__item35Keys.push({time:Date.now(),type,key:event.key,trusted:event.isTrusted,target:event.target?.outerHTML?.slice(0,600),focus:e?.outerHTML?.slice(0,600),disabled:e?.disabled});if(window.__item35Keys.length>100)window.__item35Keys.shift()},{capture:true,passive:true})})()`)
 const diagnose=async label=>{
  console.error('item35-input-state',JSON.stringify({label,keyPhases,signingGets,signs:Object.fromEntries(signs),hold,held:held.length}))
  try{console.error('item35-native-input',JSON.stringify(await browser.evaluate('window.__item35Keys')))}catch(error){console.error('input-diagnostic-error',error.message)}
 }
 await browser.evaluate(`(async()=>{
 const refresh=await import('/@react-refresh');refresh.default.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true
 await Promise.all(['/src/index.css','/src/design-system/tokens.css','/src/components/ui/button.css','/src/home.css','/src/design-system/workspace-glass.css','/src/server-mode/server-mode.css','/src/components/canvas/canvas.css'].map(path=>import(path)))
 const {React}=await import('/__item35/runtime.mjs')
 const {createRoot}=await import('/__item35/runtime.mjs')
 const {AgentComposer}=await import('/src/components/canvas/AgentComposer.tsx')
 const {ProductionBoard}=await import('/src/components/canvas/ProductionBoard.tsx')
 const {GlobalAssetLibrary}=await import('/src/server-mode/CreationHome.tsx')
 const root=createRoot(document.getElementById('root')),noop=()=>{}
 function Fixture(){
 const [locked,setLocked]=React.useState(false);window.lock=setLocked
 return React.createElement(React.Fragment,null,
 React.createElement('div',{style:{width:'min(100%,420px)',padding:16}},React.createElement(AgentComposer,{label:'Fixture composer',value:'',onChange:noop,onSend:noop,disabled:false,readOnly:locked,projectId:'p',canvasImages:[{id:'image',name:'Fixture reference',kind:'image',materialId:'composer-image'}],onReference:()=>window.referenceActions++})),
 React.createElement('div',{style:{position:'relative',height:620,overflow:'auto'}},React.createElement(ProductionBoard,{projectId:'p',canvasId:'canvas',zoom:1,canEdit:false,statusHost:null,selectedNodes:[],refreshVersion:0,onReturnToPlan:noop,onPlans:noop,onLocate:noop,onSelectTask:()=>window.taskActions++,onSelectNode:()=>window.nodeActions++,onRemoveNode:noop,onMoveNodes:async()=>{}})),
 React.createElement(GlobalAssetLibrary,{assets:[{id:'a',projectId:'p',name:'Styled asset name',type:'concept',updatedAt:new Date().toISOString(),currentMaterial:{id:'cover-image',mediaType:'image/png',mock:false}}],projects:[],loaded:true,hasMore:false,loadingMore:false,onLoadMore:noop,onAsset:()=>window.assetActions++}))
 }
 window.mount=()=>{window.referenceActions=0;window.taskActions=0;window.nodeActions=0;window.assetActions=0;root.render(React.createElement(Fixture))};window.mount()
 })()`)
 const retry='.director-image-choice>.material-thumbnail-retry'
 const boardRetry='.pp-task-card>.material-thumbnail-retry'
 const key=async(selector,key)=>{
  phase('focus-start',{selector,key})
  assert.equal(await browser.evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});b.focus();return document.activeElement===b})()`),true)
  phase('focus-ready',{selector,key})
  const params=fixtureKeyParams(key)
  for(const type of ['keyDown','keyUp']){
   phase('dispatch-start',{selector,key,type})
   try{await browser.call('Input.dispatchKeyEvent',{type,...params,...(type==='keyDown'&&key==='Enter'?{text:'\r'}:{})});phase('dispatch-ack',{selector,key,type})}
   catch(error){phase('dispatch-error',{selector,key,type,error:error.message});await diagnose('dispatch-error');throw error}
  }
 }
 await browser.wait('Boolean(document.querySelector(".pp-task-card>.material-thumbnail-retry[data-image-failed]"))','real ProductionBoard failure')
 assert.equal(signs.get('board-image'),2)
 await browser.clickSelector('button[aria-label="添加参考图"]')
 await browser.wait('Boolean(document.querySelector(".director-image-choice>.material-thumbnail-retry[data-image-failed]"))','real AgentComposer failure')
 assert.equal(signs.get('composer-image'),2)
 for(const width of [1280,390]){
  await browser.call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<640})
  await browser.wait('Boolean(document.querySelector(".director-image-choice"))','picker remains mounted')
  assert.equal(await browser.evaluate('document.querySelectorAll("button button").length'),0)
  const geometry=await browser.evaluate(`(()=>{const b=document.querySelector('${retry}'),r=b.getBoundingClientRect(),s=getComputedStyle(b);return {width:r.width,height:r.height,left:r.left,right:r.right,border:s.borderStyle}})()`)
  assert.ok(geometry.width>=23.5&&geometry.height>=23.5&&geometry.left>=0&&geometry.right<=width,JSON.stringify(geometry))
  await browser.capture('picker-failure-'+width,'/tmp/item35-consumers-evidence','body')
 }
 await browser.evaluate('window.lock(true)')
 await browser.wait('document.querySelector(".director-image-choice>button").disabled && document.querySelector(".director-image-choice>.material-thumbnail-retry").disabled','locked controls')
 await browser.evaluate('window.lock(false)')
 await browser.wait('!document.querySelector(".director-image-choice>.material-thumbnail-retry").disabled','unlocked retry')
 hold=true;good=true
 // Keep early CDP rejection observable while the independent HTTP observation is pending.
 const activation=key(retry,'Space').then(()=>({}),error=>({error}))
 let observationError
 try{
  phase('held-wait-start')
  await until(()=>held.length>0,'held signing HTTP request');phase('held-http-received')
  phase('busy-observe-start')
  await browser.wait('document.querySelector(".director-image-choice>.material-thumbnail-retry").getAttribute("aria-busy")==="true"','held signing loading state');phase('busy-observed')
  assert.equal(await browser.evaluate('window.referenceActions'),0)
 }catch(error){observationError=error;phase('held-observation-error',{error:error.message})}
 finally{hold=false;held.splice(0).forEach(send=>send());phase('held-released')}
 const activated=await activation
 if(observationError){await diagnose('held-observation-error');throw observationError}
 if(activated.error)throw activated.error
 await browser.wait('window.__forgeImagePredicate("composer",document.querySelector(".director-image-choice img"),document.querySelector(".director-image-choice>.material-thumbnail-retry"))','manual Space recovery')
 assert.equal(signs.get('composer-image'),3)
 assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('${retry}')`),true)
 await key(retry,'Enter')
 await until(()=>signs.get('composer-image')===4,'Enter signing request')
 await browser.wait('window.__forgeImagePredicate("composer",document.querySelector(".director-image-choice img"),document.querySelector(".director-image-choice>.material-thumbnail-retry"))','manual Enter recovery')
 await browser.wait('!document.querySelector(".director-image-choice>.material-thumbnail-retry").disabled','Enter recovery idle')
 await browser.clickSelector(retry)
 await until(()=>signs.get('composer-image')===5,'pointer signing request')
 await browser.wait('window.__forgeImagePredicate("composer",document.querySelector(".director-image-choice img"),document.querySelector(".director-image-choice>.material-thumbnail-retry"))','manual pointer recovery')
 await browser.wait('!document.querySelector(".director-image-choice>.material-thumbnail-retry").disabled','pointer recovery idle')
 assert.equal(await browser.evaluate('window.referenceActions'),0)
 await key('.director-image-choice>button:first-child','Enter')
 await browser.wait('!document.querySelector(".director-image-picker")','reference selected')
 assert.equal(await browser.evaluate('window.referenceActions'),1)
 await browser.wait('document.activeElement?.tagName==="TEXTAREA"','composer close focus')
 await browser.evaluate(`document.querySelector('${boardRetry}').scrollIntoView({block:'center'})`)
 await key(boardRetry,'Enter')
 await browser.wait('window.__forgeImagePredicate("board",document.querySelector(".pp-task-card img"),document.querySelector(".pp-task-card>.material-thumbnail-retry"))','board manual recovery')
 assert.equal(signs.get('board-image'),3)
 await key(boardRetry,'Space')
 await until(()=>signs.get('board-image')===4,'board Space signing request')
 await browser.wait('window.__forgeImagePredicate("board",document.querySelector(".pp-task-card img"),document.querySelector(".pp-task-card>.material-thumbnail-retry"))','board Space retry')
 await browser.wait('!document.querySelector(".pp-task-card>.material-thumbnail-retry").disabled','board idle')
 await browser.clickSelector(boardRetry)
 await until(()=>signs.get('board-image')===5,'board pointer signing request').catch(async error=>{
  // Observe only on failure; keep the original pointer and strict count contract.
  console.error('board-pointer-failure',JSON.stringify({signs:Object.fromEntries(signs),signingGets}))
  try{console.error('board-pointer-dom',JSON.stringify(await browser.evaluate(`(()=>{const b=document.querySelector('.pp-task-card>.material-thumbnail-retry'),r=b?.getBoundingClientRect();return {button:b?.outerHTML,rect:r?.toJSON(),hit:r?document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML:null,focus:document.activeElement?.outerHTML?.slice(0,2000),point:window.__fixturePointMiss,actions:[window.taskActions,window.nodeActions]}})()`)))}catch(diagnosticError){console.error('failure-dom',diagnosticError.message)}
  try{await browser.capture('board-pointer-failure',process.env.FORGE_W01_EVIDENCE_DIR??'/tmp/item35-consumers-evidence','body')}catch(captureError){console.error('failure-capture',captureError.message)}
  throw error
 })
 await browser.wait('window.__forgeImagePredicate("board",document.querySelector(".pp-task-card img"),document.querySelector(".pp-task-card>.material-thumbnail-retry"))','board pointer retry')
 await browser.wait('!document.querySelector(".pp-task-card>.material-thumbnail-retry").disabled','board pointer idle')
 assert.deepEqual(await browser.evaluate('[window.taskActions,window.nodeActions]'),[0,0])
 await browser.capture('board-recovered-390','/tmp/item35-consumers-evidence','body')
 for(const width of [390,1280]){
  await browser.call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<640})
  const style=await browser.evaluate(`(()=>{const b=document.querySelector('.server-library-meta>button');b.scrollIntoView({block:'center'});b.focus();const s=getComputedStyle(b);return {focus:document.activeElement===b,outline:s.outlineStyle,border:s.borderTopWidth,inside:b.getBoundingClientRect().width<=b.closest('article').getBoundingClientRect().width}})()`)
  assert.ok(style.focus&&style.outline!=='none'&&style.border==='0px'&&style.inside,JSON.stringify(style))
  await browser.capture('asset-focus-'+width,'/tmp/item35-consumers-evidence','.server-library-meta>button')
 }
 await key('.pp-task-card>button[data-task]','Space')
 assert.equal(await browser.evaluate('window.taskActions'),1)
 assert.equal(await browser.evaluate('document.querySelectorAll("button button").length'),0)
 console.log('browser-evidence-summary',JSON.stringify(evidence.summary()))
 console.log(JSON.stringify({signs:Object.fromEntries(signs),css:true,widths:[1280,390]}))
},{signal:t.signal}))
