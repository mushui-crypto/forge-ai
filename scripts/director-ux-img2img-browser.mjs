import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {installDirectorFixture} from './lib/director-browser-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

const probe='/director-typewriter-test.js'
const hookProbe={
  name:'director-typewriter-test',
  resolveId(id){if(id===probe)return id},
  load(id){
    if(id!==probe)return
    return `
      import {createElement} from 'react'
      import {createRoot} from 'react-dom/client'
      import {flushSync} from 'react-dom'
      import {useTypewriterText} from '/src/server-mode/useTypewriterText.ts'
      const host=document.body.appendChild(document.createElement('output'))
      const root=createRoot(host)
      function Probe({target,live}){return useTypewriterText(target,live)}
      export function show(target,live,key){flushSync(()=>root.render(createElement(Probe,{key,target,live})));return host.textContent}
      export const read=()=>host.textContent
    `
  },
}
const vite=await createServer({plugins:[hookProbe],server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
let browser
try{
  await vite.listen()
  browser=await openChrome()
  await installDirectorFixture(browser,null,'image-delivery')
  for(const [width,height] of [[1440,900],[390,844]]){
    await browser.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<500})
    await browser.navigate(new URL('?view=canvas&project=project&canvas=canvas',vite.resolvedUrls.local[0]))
    await browser.wait("document.querySelector('.director-suggested-actions button')?.textContent==='生成夜景'",'historical image reply')
    for(const theme of ['dark','light']){
      await browser.evaluate('document.documentElement.dataset.theme='+JSON.stringify(theme))
      assert.deepEqual(await browser.evaluate("Array.from(document.querySelectorAll('.director-action-icon'),el=>[el.title,el.textContent.trim()])"),[['复制',''],['添加到画布',''],['引用回复',''],['完整阅读','']])
      assert.ok(await browser.evaluate("Array.from(document.querySelectorAll('.director-reply-bubble,.server-director-messages')).every(el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth+1)"))
      await browser.capture(theme+'-'+width,process.env.FORGE_DIRECTOR_EVIDENCE_DIR,'.director-reply-bubble')
    }
    await browser.clickSelector('button[aria-label="添加参考图"]')
    await browser.wait("document.querySelector('.director-image-picker')?.textContent.includes('上传本地图片')",'upload available')
    await browser.clickSelector('.director-image-picker button:has(img)')
    await browser.wait("document.querySelector('.canvas-agent-reference')?.textContent.includes('以图生图横版场景')",'image attached')
    await browser.evaluate(`(async()=>{
      const blob=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve))
      const transfer=new DataTransfer()
      transfer.items.add(new File([blob],'local.png',{type:'image/png'}))
      const input=document.querySelector('input[accept=".png,.jpg,.jpeg,.webp"]')
      input.files=transfer.files
      input.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
    await browser.wait("document.querySelector('.canvas-agent-reference')?.textContent.includes('local.png')",'verified upload replaces canvas image')
    await browser.type('textarea[aria-label="继续对话"]','扩展图片背景')
    await browser.clickSelector('.canvas-agent-composer button[type="submit"]')
    await browser.wait("directorFixture.submissions.at(-1)?.referenceMaterialId==='generated-material'",'uploaded reference submitted')
    assert.equal(await browser.evaluate("Boolean(directorFixture.submissions.at(-1)?.referenceObjectId)"),false)
    await browser.evaluate("sessionStorage.setItem('fixture-mode','image-delivery')")
  }
  await browser.evaluate("import('/director-typewriter-test.js').then(module=>{window.hookProbe=module})")
  const target='战士🛡️'.repeat(300)
  assert.equal(await browser.evaluate(`hookProbe.show(${JSON.stringify(target)},false,'history')`),target)
  assert.equal(await browser.evaluate(`hookProbe.show(${JSON.stringify(target)},true,'live')`),'')
  const frames=await browser.evaluate(`(async()=>{
    const start=performance.now(), frames=[]
    do{
      await new Promise(requestAnimationFrame)
      frames.push(hookProbe.read())
    }while(frames.at(-1)!==${JSON.stringify(target)}&&performance.now()-start<1500)
    return frames
  })()`)
  assert.ok(frames.some(value=>value.length>0&&value.length<target.length))
  assert.ok(frames.every(value=>value.isWellFormed()&&target.startsWith(value)))
  assert.equal(frames.at(-1),target)
  await browser.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  assert.equal(await browser.evaluate(`hookProbe.show(${JSON.stringify(target)},true,'reduced')`),target)
}finally{
  await browser?.close()
  await vite.close()
}
