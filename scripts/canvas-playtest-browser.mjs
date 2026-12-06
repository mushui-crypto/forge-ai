import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

/**
 * Clicking 画布试玩 on a character must never take down the workspace, whatever state its sequence frames are in:
 * no frames, a running job, a failed job with some sheets missing, old 128px frames, either perspective, or a
 * project without a stored perspective.
 */
const fixture=`(() => {
  document.cookie='forge_csrf=fixture-token; path=/'
  const scenario=new URLSearchParams(location.search).get('scenario')
  const now=new Date().toISOString(), past=new Date(Date.now()-60000).toISOString()
  const user={id:'user',email:'fixture@example.test',displayName:'Fixture'}
  const project={id:'project',name:'像素冒险',revision:1,role:'owner',updatedAt:now}
  const material={id:'hero-material',uri:'forge://hero-material',mediaType:'image/png',mock:false}
  const ref=id=>'material:'+id
  const refs=(prefix,count)=>Array.from({length:count},(_,i)=>ref(prefix+'-'+i))
  const legacyFrames={anchorId:'hero',perspective:'side',facing:'right',frameWidth:128,frameHeight:128,pivot:{x:64,y:123},updatedAt:past,
    actions:{idle:{frameIds:refs('idle',4),frameCount:4},move:{frameIds:refs('move',6),frameCount:6},action:{frameIds:refs('act',6),frameCount:6}}}
  const sheet=(direction,action,state,extra={})=>({direction,action,frameCount:action==='idle'?4:6,state,attempts:1,mirrorOf:direction==='left'?'right':null,
    frameRefs:state==='succeeded'?refs(direction+'-'+action,action==='idle'?4:6):[],error:null,startedAt:past,finishedAt:state==='succeeded'?now:null,...extra})
  const sideSheets=states=>['right','left'].flatMap(direction=>['idle','move','action'].map((action,i)=>sheet(direction,action,states[i])))
  const topdownDirections=['front','front_right','right','back_right','back','back_left','left','front_left']
  const mirrors={left:'right',back_left:'back_right',front_left:'front_right'}
  const topdownSheets=()=>topdownDirections.flatMap(direction=>['idle','move','action'].map(action=>sheet(direction,action,'pending',{mirrorOf:mirrors[direction]??null})))
  const job=(state,sheets,extra={})=>({id:'job-'+scenario,assetId:'hero',state,perspective:'side',facing:'right',mirrored:true,frameSize:512,anchorId:'hero-material',
    directions:['right','left'],sheets,error:state==='failed'?'SheetSliceError: sheet could not be sliced':null,createdAt:past,updatedAt:now,finishedAt:state==='running'?null:now,now,result:null,...extra})
  const withResult=value=>{
    const actions={},directionActions={},directions=[]
    for(const direction of value.directions){
      for(const item of value.sheets.filter(s=>s.direction===direction&&s.frameRefs.length)){
        const entry={frameIds:item.frameRefs,frameCount:item.frameRefs.length}
        actions[direction+':'+item.action]=entry
        directionActions[direction]={...directionActions[direction],[item.action]:entry}
      }
      if(directionActions[direction])directions.push(direction)
    }
    value.result=directions.length?{anchorId:value.anchorId,perspective:value.perspective,facing:value.facing,frameWidth:value.frameSize,frameHeight:value.frameSize,
      pivot:{x:256,y:492},actions,directionActions,directions,direction:directions[0],mode:'2d',jobId:value.id,updatedAt:now}:null
    return value
  }
  const scenarios={
    'no-frames':{jobs:[],viewpoint:{perspective:'side',source:'model'}},
    'no-viewpoint':{jobs:[],viewpoint:null,viewpointStatus:404},
    'running':{jobs:[withResult(job('running',sideSheets(['succeeded','running','pending'])))],viewpoint:{perspective:'side',source:'model'}},
    'failed-slice':{jobs:[withResult(job('failed',sideSheets(['succeeded','failed','succeeded'])))],viewpoint:{perspective:'side',source:'model'}},
    'failed-empty':{jobs:[withResult(job('failed',sideSheets(['failed','failed','failed'])))],viewpoint:{perspective:'side',source:'model'}},
    'legacy-128':{jobs:[],viewpoint:null,frames:legacyFrames},
    'legacy-128-topdown':{jobs:[],viewpoint:{perspective:'topdown',source:'manual'},frames:legacyFrames},
    'topdown':{jobs:[],viewpoint:{perspective:'topdown',source:'manual'}},
    'complete':{jobs:[withResult(job('succeeded',sideSheets(['succeeded','succeeded','succeeded'])))],viewpoint:{perspective:'side',source:'model'}},
    'jobs-unavailable':{jobs:null,viewpoint:{perspective:'side',source:'model'}},
    // Breaks the server contract (no sheets) so the play bar throws while rendering: only the canvas may recover.
    'malformed-job':{jobs:[{...job('running',[]),sheets:undefined}],viewpoint:{perspective:'side',source:'model'}},
  }
  const current=scenarios[scenario]
  const playtest=window.playtestFixture={started:[],cancelled:[]}
  const hero={id:'hero',projectId:'project',documentId:'canvas',kind:'image',revision:1,position:{x:240,y:160},size:{width:160,height:160},
    content:{name:'像素骑士',material,...(current.frames?{sequenceFrames:current.frames}:{})},references:[]}
  const ground={id:'ground',projectId:'project',documentId:'canvas',kind:'text',revision:1,position:{x:120,y:360},size:{width:480,height:60},content:{name:'地面',text:'地面'},references:[]}
  const objects=[hero,ground]
  const doc={id:'canvas',projectId:'project',revision:1,objectIds:objects.map(o=>o.id),createdAt:now,updatedAt:now}
  const art=()=>{const c=document.createElement('canvas');c.width=128;c.height=128;const g=c.getContext('2d');g.fillStyle='#e58d50';g.fillRect(40,20,48,96);return c.toDataURL()}
  const base=window.fetch.bind(window)
  window.fetch=async(url,options)=>{
    const path=new URL(url,location.href).pathname
    if(!path.startsWith('/api/v1/'))return base(url,options)
    const method=options?.method??'GET'
    let status=200,data={items:[],assets:[],drafts:[],projects:[],bindings:[],definitions:[],executions:[],runs:[],plans:[]}
    if(path.endsWith('/auth/me'))data={user}
    else if(path==='/api/v1/projects')data={projects:[project]}
    else if(path==='/api/v1/projects/project')data={project,context:{description:'像素横版冒险',visualStyle:'像素',constraints:[]}}
    else if(path.endsWith('/canvases'))data={canvases:[doc]}
    else if(path.endsWith('/canvases/canvas')){
      if(method==='PATCH'){
        const patch=JSON.parse(options.body),byId=new Map(objects.map(o=>[o.id,o]))
        for(const id of patch.deleteIds??[])byId.delete(id)
        for(const o of patch.upsert)byId.set(o.id,o)
        objects.splice(0,objects.length,...patch.objectIds.map(id=>byId.get(id)))
        doc.revision++;doc.objectIds=patch.objectIds
      }
      data={document:doc,objects}
    }
    else if(path.includes('/storage/materials/'))data={state:'ready',url:art(),expiresIn:300}
    else if(path.endsWith('/sequence-frames/viewpoint')){status=current.viewpointStatus??200;data={viewpoint:current.viewpoint}}
    else if(path.endsWith('/sequence-frames/infer-viewpoint'))data={perspective:current.viewpoint?.perspective??'side',perspectiveSource:'model',facing:'right',symmetric:true,reason:''}
    else if(path.endsWith('/sequence-frames/jobs')&&method==='POST'){
      if(scenario==='jobs-unavailable')return Response.json({data:null,error:{code:'UNAVAILABLE',message:'暂时无法生成'},meta:{}},{status:503})
      const body=JSON.parse(options.body);playtest.started.push(body)
      const topdown=body.perspective==='topdown'
      data={job:withResult(job('running',topdown?topdownSheets():sideSheets(['running','pending','pending']),{id:'job-new',perspective:body.perspective,directions:topdown?topdownDirections:['right','left']})),created:true}
    }
    else if(path.endsWith('/sequence-frames/jobs')){
      if(current.jobs===null)status=404
      data={jobs:current.jobs??[]}
    }
    else if(/\\/sequence-frames\\/jobs\\/[^/]+\\/cancel$/.test(path)){playtest.cancelled.push(path);data={job:{...current.jobs[0],state:'cancelled'}}}
    else if(/\\/sequence-frames\\/jobs\\/[^/]+\\/resume$/.test(path)){data={job:{...current.jobs[0],state:'running'}}}
    else if(path.endsWith('/node-manifests'))data={manifests:[],models:{}}
    else if(path.endsWith('/agent-models'))data={text:'fixture-text',image:'fixture-image'}
    return Response.json({data,error:status===200?null:{code:'NOT_FOUND',message:'Unavailable'},meta:{}},{status})
  }
})()`

const normal=['no-frames','no-viewpoint','running','failed-slice','failed-empty','legacy-128','legacy-128-topdown','topdown','complete','jobs-unavailable']
const selected=process.argv.slice(2).length?process.argv.slice(2):[...normal,'malformed-job']
const vite=await createServer({server:{host:'127.0.0.1',port:0,watch:null,hmr:false},logLevel:'error'})
try{
  await vite.listen()
  const browser=await openChrome()
  try{
    const consoleErrors=[]
    browser.onEvent('Runtime.consoleAPICalled',event=>{
      if(event.type==='error')consoleErrors.push(event.args.map(arg=>arg.description??arg.value??arg.preview?.description).join(' '))
    })
    await browser.call('Page.addScriptToEvaluateOnNewDocument',{source:fixture})
    await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
    const playbar='[aria-label="画布试玩控制条"]',hero='[data-canvas-object-id="hero"]'
    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
    for(const scenario of selected){
      browser.errors.length=0;consoleErrors.length=0
      await browser.navigate(new URL('?view=canvas&project=project&canvas=canvas&scenario='+scenario,vite.resolvedUrls.local[0]).href)
      await browser.wait(`document.querySelector(${JSON.stringify(hero+' img')})?.naturalWidth>0`,'hero image loaded')
      await browser.clickSelector(hero)
      if(scenario==='no-frames'){
        await browser.clickSelector('button[aria-label="AI 工具"]')
        await browser.wait('!!document.querySelector("[role=menu]")','AI menu opened by click')
        assert.equal(await browser.evaluate('!!document.querySelector("[role=dialog]")'),false,'AI trigger only opens menu')
        await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      }
      await browser.clickSelector('button[aria-label="画布试玩"]')
      const crashed='Boolean(document.querySelector(".workspace-route-not-found"))'
      if(scenario==='malformed-job'){
        await browser.wait(`document.querySelector('.canvas-toast')?.textContent==='试玩出错，已退回画布'`,'play error notice')
        assert.equal(await browser.evaluate(crashed),false,'only the canvas recovers, the workspace stays')
        assert.equal(await browser.evaluate(`Boolean(document.querySelector(${JSON.stringify(playbar)}))`),false,'back on the canvas')
        assert.ok(await browser.evaluate(`Boolean(document.querySelector(${JSON.stringify(hero+' img')}))`),'canvas objects still shown')
        assert.ok(consoleErrors.some(entry=>entry.includes('[canvas] render error')),'the error is logged')
        console.log(scenario+' · play error stays in the canvas: notice shown, play exited, error logged')
        continue
      }
      // Profile inference, job polling and the frame loop all re-render play; then move and act so every frame path is drawn.
      await browser.wait(`Boolean(document.querySelector(${JSON.stringify(playbar)}))||${crashed}`,'play started')
      await pause(800)
      for(const key of ['d','a','w','s','j']){
        await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key,code:'Key'+key.toUpperCase(),text:key})
        await pause(150)
        await browser.call('Input.dispatchKeyEvent',{type:'keyUp',key,code:'Key'+key.toUpperCase()})
      }
      await pause(400)
      const state=await browser.evaluate(`({crashed:${crashed},playbar:Boolean(document.querySelector(${JSON.stringify(playbar)})),badge:document.querySelector('.canvas-playbar-badge')?.textContent?.trim()??null})`)
      const errors=[...browser.errors,...consoleErrors]
      assert.equal(state.crashed,false,scenario+': workspace crashed\n'+errors.join('\n'))
      assert.equal(state.playbar,true,scenario+': play controls missing\n'+errors.join('\n'))
      assert.deepEqual(errors,[],scenario+': errors while playing')
      console.log(scenario+' · '+(state.badge??'no badge')+' · played without errors')
      if(scenario==='running'){
        await browser.click('停止生成',playbar+' button')
        await browser.wait('window.playtestFixture.cancelled.length===1','server cancellation')
        assert.equal(await browser.evaluate(`!!document.querySelector(${JSON.stringify(playbar)})`),true,'stop leaves user in play')
      }
      if(scenario==='jobs-unavailable'){
        assert.match(await browser.evaluate(`document.querySelector(${JSON.stringify(playbar)}).textContent`),/序列帧未就绪，当前以原图试玩/)
        assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(playbar+' button')})).some(button=>button.textContent==='重试生成')`),true)
      }
      if(scenario==='no-frames'){
        const before=await browser.evaluate('window.playtestFixture.started.length')
        await browser.click('俯视角',playbar+' button')
        await browser.wait('!!document.querySelector("[role=alertdialog]")','cost review')
        assert.match(await browser.evaluate('document.querySelector("[role=alertdialog]").textContent'),/15 张图 · 约 10 分钟/)
        assert.equal(await browser.evaluate('window.playtestFixture.started.length'),before,'switch does not generate before confirmation')
        await browser.click('取消','[role=alertdialog] button')
        assert.equal(await browser.evaluate('window.playtestFixture.started.length'),before,'cancel preserves current perspective')
      }
      await browser.clickSelector('.canvas-playbar-btn.is-exit')
      await browser.wait(`!document.querySelector(${JSON.stringify(playbar)})`,'left play')
    }
  }catch(error){console.error(await browser.evaluate('document.body.innerText'));console.error(browser.errors);throw error}finally{await browser.close()}
}finally{await vite.close()}
