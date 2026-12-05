import {browserEvidenceScript} from './browser-failure-evidence.mjs'
import {fixtureKeyParams} from './fixture-keyboard.mjs'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {until} from './p09-c02-03-fixture.mjs'

const textInput='.workflow-canvas-editor textarea[aria-label="Text 输入"]'

export async function openProjectList(browser){
  if(await browser.evaluate('Boolean(document.querySelector("#workspace-projects-title"))'))return
  if(await browser.evaluate('innerWidth<=800')){
    if(!await browser.evaluate('Boolean(document.querySelector(".sidebar.open"))'))
      await browser.clickSelector('button[aria-label="打开导航"]')
    await browser.wait('Boolean(document.querySelector(".sidebar.open")?.getBoundingClientRect().left>=-0.5)','mobile navigation open')
  }
  await browser.click('项目','.server-global-nav button')
  await browser.wait('Boolean(document.querySelector("#workspace-projects-title"))','project and draft list')
}

export async function openTextWorkflowEditor(browser){
  await browser.clickSelector('button[data-canvas-workflow-graph]')
  await browser.wait(`Boolean(document.querySelector(${JSON.stringify(textInput)}))`,'Workflow editor')
}

export async function saveTextWorkflowEditor(browser,prompt,name='未命名 Workflow'){
  await browser.type(textInput,prompt)
  await browser.clickSelector('.workflow-canvas-editor button[aria-label="在右侧添加节点"]')
  await browser.click('Output · 文本','[role=menuitem]')
  await browser.click('作为流程结果','.workflow-canvas-editor button.workflow-port-output-action')
  await browser.click('保存到画布','.workflow-canvas-editor button')
  const result=await browser.wait(`(()=>{
    const editor=document.querySelector('.workflow-canvas-editor')
    const message=editor?.querySelector('[role="alert"].server-error')?.textContent
    return message?{error:message}:editor?null:{saved:true}
  })()`,'Workflow editor save result')
  assert.ok(result.saved,result.error)
  const place=`button[aria-label="放到画布 ${name}"]:not(:disabled)`
  const state=await browser.wait(`document.querySelector('.canvas-managed-output')?'placed':
    document.querySelector(${JSON.stringify(place)})?'library':null`,'managed Output or ready placement action')
  if(state==='library')await browser.clickSelector(place)
  await browser.wait('!!document.querySelector(".canvas-managed-output")','placed managed Output')

}

export async function openChrome({headed=false,evidence}={}){
  const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(file=>file&&existsSync(file))
  assert.ok(chrome,'Chrome executable required')
  const profile=await mkdtemp(join(tmpdir(),'forge-fixture-chrome-'))
  const platformArgs=process.platform==='darwin'?['--use-mock-keychain']:[]
  const child=spawn(chrome,[...(headed?[]:['--headless=new']),'--no-first-run','--no-default-browser-check','--disable-background-networking',...platformArgs,
    '--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']})
  let socket
  async function close(){
    socket?.close()
    if(child.exitCode===null&&child.signalCode===null){
      const closed=once(child,'exit')
      child.kill()
      await closed
    }
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }
  try{
    child.stderr.resume()
    const port=await until(async()=>{
      assert.ok(child.exitCode===null&&child.signalCode===null,'Chrome exited before exposing its debugging port')
      try{
        const activePort=await readFile(join(profile,'DevToolsActivePort'),'utf8')
        return /^(\d+)\r?\n/.exec(activePort)?.[1]
      }catch(error){if(error.code!=='ENOENT')throw error}
    },'Chrome debugging port',45_000)
    const response=await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})
    assert.ok(response.ok,`Chrome fixture tab creation failed: ${response.status}`)
    const target=await response.json()
    assert.equal(target.type,'page')
    assert.ok(target.webSocketDebuggerUrl)
    socket=new WebSocket(target.webSocketDebuggerUrl)
    await once(socket,'open')
    const pending=new Map(),listeners=new Map(),requests=[],errors=[]
    let sequence=0
    const inputCalls=new Set()
    let documentCount=0,lastDocumentEpoch
    const contexts=new Map(),networkDocuments=new Map()
    let networkClock
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data),reply=pending.get(message.id)
      if(inputCalls.delete(message.id))evidence?.record('cdp',{id:message.id,phase:message.error?'error':'reply'})
      if(evidence&&message.method==='Runtime.executionContextCreated'&&message.params.context.auxData?.isDefault){
        const context=message.params.context.id;contexts.set(context,{});if(contexts.size>64)contexts.delete(contexts.keys().next().value)
        evidence.record('context-created',{context})
      }
      if(evidence&&message.method==='Runtime.executionContextDestroyed'){
        const context=message.params.executionContextId;if(contexts.has(context))evidence.record('context-destroyed',{context,...contexts.get(context)});contexts.delete(context)
      }
      if(evidence&&message.method==='Runtime.executionContextsCleared'){evidence.record('contexts-cleared');contexts.clear()}
      if(message.method==='Runtime.bindingCalled'&&message.params.name==='__forgeEvidence'){try{
        const {kind,data}=JSON.parse(message.params.payload),context=message.params.executionContextId
        if(typeof data.documentEpoch==='number'){contexts.set(context,{documentEpoch:data.documentEpoch});if(contexts.size>64)contexts.delete(contexts.keys().next().value);lastDocumentEpoch=data.documentEpoch}
        evidence?.record(kind,{...data,context})
      }catch{}}
      if(evidence&&['Network.requestWillBeSent','Network.responseReceived'].includes(message.method)){
        const response=message.method==='Network.responseReceived'
        const payload=response?message.params.response:message.params.request
        const url=new URL(payload.url)
        const category=url.pathname.includes('/storage/materials/')?'signing':url.pathname.startsWith('/object/')?'object':null
        if(category){
          const requestId=message.params.requestId
          if(!response){networkDocuments.set(requestId,lastDocumentEpoch);if(networkDocuments.size>128)networkDocuments.delete(networkDocuments.keys().next().value);if(message.params.wallTime!==undefined)networkClock={epoch:message.params.wallTime*1000,mono:message.params.timestamp*1000}}
          const cdpMono=message.params.timestamp*1000
          evidence.record('network',{phase:response?'response':'request',category,documentEpoch:networkDocuments.get(requestId),cdpMono,sourceEpoch:networkClock?networkClock.epoch+cdpMono-networkClock.mono:undefined,...(response?{status:payload.status}:{})})
          if(response)networkDocuments.delete(requestId)
        }
      }
      if(message.method==='Page.frameNavigated'&&!message.params.frame.parentId)evidence?.record('navigation',{phase:'commit',count:++documentCount})
      if(reply){
        pending.delete(message.id)
        if(message.error)reply.reject(Error(message.error.message))
        else reply.resolve(message.result)
      }
      if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.text)
      const r=message.params?.request
      if(message.method==='Network.requestWillBeSent'&&r.method==='POST')
        requests.push({path:new URL(r.url).pathname,key:r.headers['Idempotency-Key']??r.headers['idempotency-key']})
      listeners.get(message.method)?.forEach(listener=>listener(message.params))
    })
    function onEvent(method,listener){
      const handlers=listeners.get(method)??new Set()
      listeners.set(method,handlers)
      handlers.add(listener)
      return ()=>handlers.delete(listener)
    }
    function call(method,params={}){
      const id=++sequence
      if(['Page.navigate','Page.reload'].includes(method))evidence?.record('navigation',{phase:method==='Page.reload'?'reload':'navigate'})
      if(evidence&&method.startsWith('Input.')){inputCalls.add(id);evidence.record('cdp',{id,method,phase:'send'})}
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);inputCalls.delete(id);evidence?.record('cdp',{id,phase:'timeout'});reject(Error(`CDP timeout: ${method}`))},10000)
        pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}})
        socket.send(JSON.stringify({id,method,params}))
      })
    }
    const evaluate=async expression=>{
      for(let attempt=0;;attempt++){
        try{
          const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
          if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
          return result.result.value
        }catch(error){
          if(!/Inspected target navigated or closed/.test(error?.message??'')||attempt>=2)throw error
          await new Promise(resolve=>setTimeout(resolve,50))
        }
      }
    }
    const clockSync=async()=>{const nodeStart=Date.now();const data=await evaluate('({documentEpoch:performance.timeOrigin,rendererEpoch:performance.timeOrigin+performance.now()})');evidence.record('clock-sync',{nodeStart,nodeEnd:Date.now(),...data})}
    const wait=(expression,label)=>until(()=>evaluate(expression),label)
    async function reload(){
      const {frameTree:{frame}}=await call('Page.getFrameTree')
      let loaded=false
      const unsubscribe=onEvent('Page.lifecycleEvent',event=>{
        if(event.frameId===frame.id&&event.loaderId!==frame.loaderId&&event.name==='load')loaded=true
      })
      try{
        await call('Page.reload',{ignoreCache:true})
        await until(()=>loaded,'reloaded main frame')
        if(evidence)await clockSync()
      }finally{unsubscribe()}
    }
    async function navigate(url){
      const target=new URL(url).href,loaded=new Set()
      const unsubscribe=onEvent('Page.lifecycleEvent',event=>{
        if(event.name==='load')loaded.add(event.loaderId)
      })
      try{
        const {loaderId,errorText}=await call('Page.navigate',{url:target})
        assert.ok(!errorText,errorText)
        if(loaderId)await until(()=>loaded.has(loaderId),'fixture document loaded: '+target)
        else await wait('location.href==='+JSON.stringify(target),'same-document navigation: '+target)
        if(evidence)await clockSync()
      }finally{unsubscribe()}
    }
    const point=async expression=>await wait(`(() => {
      const element=${expression};
      if(!element||element.disabled||!element.getClientRects().length){window.__fixturePointMiss={exists:Boolean(element),disabled:element?.disabled??null,rects:element?.getClientRects().length??0};return null}
      element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
      const r=element.getBoundingClientRect()
      const x=r.x+r.width/2,y=r.y+r.height/2
      const hit=document.elementFromPoint(x,y),ok=Boolean(hit&&element.contains(hit))
      window.__fixturePointMiss={ok,rect:{x:r.x,y:r.y,width:r.width,height:r.height},hit:hit?{tag:hit.tagName,className:String(hit.className||''),text:hit.textContent?.slice(0,100)}:null}
      return ok?{x,y}:null
    })()`,'visible enabled control: '+expression)
    async function press(expression){
      const coordinates=await point(expression)
      evidence?.record('point',coordinates)
      await call('Input.dispatchMouseEvent',{type:'mousePressed',...coordinates,button:'left',clickCount:1})
      await call('Input.dispatchMouseEvent',{type:'mouseReleased',...coordinates,button:'left',clickCount:1})
    }
    const click=(text,selector='button',partial=false)=>press(
      `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&
        ${partial?'e.textContent.trim().includes('+JSON.stringify(text)+')':'e.textContent.trim()==='+JSON.stringify(text)})`)
    const clickSelector=selector=>press(`document.querySelector(${JSON.stringify(selector)})`)
    async function activate(label,selector){
      const lookup=selector?`document.querySelector(${JSON.stringify(selector)})`:
        `[...document.querySelectorAll('button')].find(element=>element.textContent.trim()===${JSON.stringify(label)}&&!element.disabled&&element.getClientRects().length)`
      const focused=await wait(`(() => {
        const button=${lookup}
        if(!button||button.disabled||!button.getClientRects().length)return false
        button.focus()
        return document.activeElement===button
      })()`, 'focus enabled control: '+label)
      assert.ok(focused)
      const enter=fixtureKeyParams('Enter')
      await call('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r'})
      await call('Input.dispatchKeyEvent',{type:'keyUp',...enter})
    }
    const type=async(selector,text)=>{
      await clickSelector(selector)
      await call('Input.insertText',{text})
    }
    const capture=async(name,folder=process.env.FORGE_W01_EVIDENCE_DIR,selector='.execution-text-output')=>{
      if(!folder)return
      await mkdir(folder,{recursive:true})
      await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center'})`)
      const {data}=await call('Page.captureScreenshot',{format:'png'})
      await writeFile(join(folder,name+'.png'),Buffer.from(data,'base64'))
    }
    for(const domain of ['Page','Runtime','Network'])await call(domain+'.enable')
    await call('Page.setLifecycleEventsEnabled',{enabled:true})
    if(evidence){await call('Runtime.addBinding',{name:'__forgeEvidence'});await call('Page.addScriptToEvaluateOnNewDocument',{source:browserEvidenceScript})}
    return {call,onEvent,evaluate,wait,navigate,reload,click,clickSelector,activate,type,capture,requests,errors,close}
  }catch(error){
    await close()
    throw error
  }
}
