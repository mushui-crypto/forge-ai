import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {performance} from 'node:perf_hooks'
import {setTimeout as delay} from 'node:timers/promises'
import {openChrome} from '../lib/workflow-fixture-chrome.mjs'

const [origin,qaFile,view,folder]=process.argv.slice(2)
assert.ok(['canvas','assets','workflows'].includes(view))
const qa=JSON.parse(await readFile(qaFile,'utf8'))
const scope=new URL(origin)
assert.ok(scope.origin==='https://forge.stellaxtrade.com'||['localhost','127.0.0.1'].includes(scope.hostname))
const url=new URL('/',scope)
url.searchParams.set('view',view)
url.searchParams.set('project',qa.project)
if(view==='canvas')url.searchParams.set('canvas',qa.canvas)

async function verify(attempt){
  const browser=await openChrome(), pending=new Map(), failures=[]
  const start=performance.now()
  let firstApi=false
  try{
    browser.onEvent('Network.requestWillBeSent',e=>{
      const path=new URL(e.request.url).pathname
      if(path.startsWith('/api/v1/')){firstApi=true;pending.set(e.requestId,{path,at:e.timestamp,started:performance.now()})}
    })
    browser.onEvent('Network.responseReceived',e=>{
      const req=pending.get(e.requestId)
      if(!req)return
      const ms=Math.round(1000*(e.timestamp-req.at)), status=e.response.status
      console.log(JSON.stringify({view,attempt,path:req.path,status,ms,id:Object.entries(e.response.headers).find(([key])=>key.toLowerCase()==='x-request-id')?.[1]}))
      if(status>=400||ms>=15000)failures.push({path:req.path,status,ms})
    })
    browser.onEvent('Network.loadingFinished',e=>{
      const req=pending.get(e.requestId)
      if(req && e.timestamp-req.at>=15)failures.push({path:req.path,ms:Math.round(1000*(e.timestamp-req.at))})
      pending.delete(e.requestId)
    })
    browser.onEvent('Network.loadingFailed',e=>{
      const req=pending.get(e.requestId)
      if(req&&(!e.canceled||e.timestamp-req.at>=14.9))failures.push({path:req.path,error:e.errorText,ms:Math.round(1000*(e.timestamp-req.at))})
      pending.delete(e.requestId)
    })
    for(const cookie of qa.cookies){
      const i=cookie.indexOf('=')
      const {success}=await browser.call('Network.setCookie',{name:cookie.slice(0,i),value:cookie.slice(i+1),url:scope.origin,path:'/',secure:true})
      assert.ok(success,'QA cookie unavailable')
    }
    await browser.call('Emulation.setDeviceMetricsOverride',{width:1500,height:950,deviceScaleFactor:1,mobile:false})
    const nav=await browser.call('Page.navigate',{url:url.href})
    assert.ok(!nav.errorText,nav.errorText)
    // Static bootstrap precedes business requests on a fresh browser profile.
    const bootstrapDeadline=performance.now()+40000
    while(!firstApi && performance.now()<bootstrapDeadline)await delay(50)
    assert.ok(firstApi,'static bootstrap did not reach the API')
    if(view==='canvas'){
      await browser.wait('document.querySelectorAll(".pp-stage").length===3','three production stages')
      await browser.clickSelector('.pp-overview')
      await browser.click('原始需求全文','.pp-dialog button')
      await browser.wait('document.querySelector(".pp-dialog")?.textContent.includes("AG-REC-02 发布验收")','persisted QA source')
    }else if(view==='assets'){
      await browser.wait('document.querySelector(\'[data-module="assets"]\')?.innerText.includes("验收文本样本")','persisted asset')
    }else{
      await browser.clickSelector('input[aria-label="搜索 Workflow 名称"]')
      await browser.wait('document.querySelector(\'[data-module="workflows"]\')?.innerText.includes("暂无 Workflow")','loaded empty catalog')
    }
    await browser.capture(view,folder,'body')
    assert.deepEqual(browser.errors,[])
    assert.deepEqual(failures,[])
    console.log(JSON.stringify({view,attempt,ms:Math.round(performance.now()-start),page:await browser.evaluate('document.readyState'),result:'passed'}))
  }catch(error){
    for(const request of pending.values()){
      const ms=Math.round(performance.now()-request.started)
      if(ms>=15000)failures.push({path:request.path,ms,error:'request still outstanding'})
    }
    console.error(JSON.stringify({view,attempt,stage:"browser failure",pending:[...pending.values()].map(r=>r.path),page:await browser.evaluate('({state:document.readyState,title:document.title,resources:performance.getEntriesByType("resource").map(r=>({path:new URL(r.name).pathname,ms:Math.round(r.duration)})).slice(-12)})').catch(()=>null),exceptions:browser.errors}))
    if(failures.length)throw new Error('Business request failed: '+JSON.stringify(failures),{cause:error})
    throw error
  }finally{await browser.close()}
}
try{await verify(1)}catch(error){
  if(!/^CDP timeout:/.test(error.message))throw error
  console.error(JSON.stringify({view,gate:'browser transport',attempt:1,error:error.message}))
  await verify(2)
}
