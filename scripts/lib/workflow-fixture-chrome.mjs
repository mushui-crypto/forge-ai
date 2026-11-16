import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {until} from './p09-c02-03-fixture.mjs'

export async function openChrome(){
  const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(file=>file&&existsSync(file))
  assert.ok(chrome,'Chrome executable required')
  const profile=await mkdtemp(join(tmpdir(),'forge-w01-chrome-'))
  const child=spawn(chrome,['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']})
  let socket
  async function close(){
    socket?.close()
    if(child.exitCode===null&&child.signalCode===null){
      const closed=once(child,'exit')
      child.kill()
      await closed
    }
    await rm(profile,{recursive:true,force:true})
  }
  try{
    let port
    child.stderr.on('data',chunk=>{port??=String(chunk).match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]})
    await until(()=>port,'Chrome port')
    const [target]=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    socket=new WebSocket(target.webSocketDebuggerUrl)
    await once(socket,'open')
    const pending=new Map(),requests=[],errors=[]
    let sequence=0
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data),reply=pending.get(message.id)
      if(reply){
        pending.delete(message.id)
        if(message.error)reply.reject(Error(message.error.message))
        else reply.resolve(message.result)
      }
      if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.text)
      const r=message.params?.request
      if(message.method==='Network.requestWillBeSent'&&r.method==='POST')
        requests.push({path:new URL(r.url).pathname,key:r.headers['Idempotency-Key']??r.headers['idempotency-key']})
    })
    function call(method,params={}){
      const id=++sequence
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(Error(`CDP timeout: ${method}`))},10000)
        pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}})
        socket.send(JSON.stringify({id,method,params}))
      })
    }
    const evaluate=async expression=>{
      const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
      return result.result.value
    }
    const wait=(expression,label)=>until(()=>evaluate(expression),label)
    const point=async expression=>await wait(`(() => {
      const element=${expression};
      if(!element||element.disabled||!element.getClientRects().length)return null
      element.scrollIntoView({block:'center',inline:'nearest'})
      const r=element.getBoundingClientRect()
      return {x:r.x+r.width/2,y:r.y+r.height/2}
    })()`,'visible enabled control: '+expression)
    async function press(expression){
      const coordinates=await point(expression)
      await call('Input.dispatchMouseEvent',{type:'mousePressed',...coordinates,button:'left',clickCount:1})
      await call('Input.dispatchMouseEvent',{type:'mouseReleased',...coordinates,button:'left',clickCount:1})
    }
    const click=(text,selector='button',partial=false)=>press(
      `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&
        ${partial?'e.textContent.trim().includes('+JSON.stringify(text)+')':'e.textContent.trim()==='+JSON.stringify(text)})`)
    const clickSelector=selector=>press(`document.querySelector(${JSON.stringify(selector)})`)
    async function activate(label){
      const focused=await wait(`(() => {
        const button=[...document.querySelectorAll('button')].find(element=>
          element.textContent.trim()===${JSON.stringify(label)}&&!element.disabled&&element.getClientRects().length)
        if(!button)return false
        button.focus()
        return document.activeElement===button
      })()`, 'focus enabled control: '+label)
      assert.ok(focused)
      const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13}
      await call('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r'})
      await call('Input.dispatchKeyEvent',{type:'keyUp',...enter})
    }
    const type=async(selector,text)=>{
      await clickSelector(selector)
      await call('Input.insertText',{text})
    }
    const capture=async(name,folder=process.env.FORGE_W01_EVIDENCE_DIR,selector='.execution-text-output')=>{
      if(!folder)return
      await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center'})`)
      const {data}=await call('Page.captureScreenshot',{format:'png'})
      await writeFile(join(folder,name+'.png'),Buffer.from(data,'base64'))
    }
    for(const domain of ['Page','Runtime','Network'])await call(domain+'.enable')
    return {call,evaluate,wait,click,clickSelector,activate,type,capture,requests,errors,close}
  }catch(error){
    await close()
    throw error
  }
}
