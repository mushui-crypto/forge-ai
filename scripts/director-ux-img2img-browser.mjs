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
      assert.deepEqual(await browser.evaluate("Array.from(document.querySelectorAll('.director-action-icon'),el=>[el.getAttribute('aria-label'),el.textContent.trim()])"),[['复制',''],['添加到画布',''],['引用回复',''],['完整阅读','']])
      assert.ok(await browser.evaluate("Array.from(document.querySelectorAll('.director-reply-bubble,.server-director-messages')).every(el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth+1)"))
      await browser.capture(theme+'-'+width,process.env.FORGE_DIRECTOR_EVIDENCE_DIR,'.director-reply-bubble')
    }
    await browser.evaluate(`(()=>{
      const log=document.querySelector('.server-director-messages')
      const row=document.querySelector('[aria-label="回复操作"]')
      if(!row.previousElementSibling.matches('.director-reply-bubble')||!row.nextElementSibling.matches('.director-suggested-actions'))throw Error('Action bars must follow the reply bubble')
      const spacer=document.createElement('div')
      spacer.id='tooltip-scroll-fixture'
      spacer.style.minHeight=log.clientHeight+'px'
      log.appendChild(spacer)
      if(innerWidth<=390)row.style.justifyContent='flex-end'
      log.scrollTop+=row.getBoundingClientRect().top-log.getBoundingClientRect().top-2
      log.style.scrollBehavior='auto'
    })()`)
    await browser.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))).then(()=>document.querySelector('[data-action=quote]').focus({preventScroll:true}))")
    for(const type of ['keyDown','keyUp'])await browser.call('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
    await browser.wait("document.activeElement.matches('[data-action=read]:focus-visible') && Boolean(document.querySelector('.director-tooltip'))",'keyboard tooltip opens').catch(async error=>{console.error(width,await browser.evaluate("[document.activeElement.outerHTML,document.querySelector('.director-tooltip')?.outerHTML,document.activeElement.getBoundingClientRect().toJSON()]"));throw error})
    await browser.wait(`(()=>{
      const tip=document.querySelector('.director-tooltip'),log=document.querySelector('.server-director-messages')
      if(!tip||log.contains(tip))return false
      const r=tip.getBoundingClientRect(),panel=log.parentElement.getBoundingClientRect()
      window.tooltipGeometry={r:r.toJSON(),panel:panel.toJSON(),width:innerWidth,height:innerHeight,viewport:visualViewport.width,trigger:document.activeElement.getBoundingClientRect().toJSON()}
      return r.width>0&&r.left>=Math.max(0,panel.left)+7&&r.right<=Math.min(innerWidth,panel.right)-7&&r.top>=Math.max(0,panel.top)+7&&r.bottom<=Math.min(innerHeight,panel.bottom)-7
    })()`,'tooltip fits the panel and viewport at the top scroll edge').catch(async error=>{console.error(await browser.evaluate('window.tooltipGeometry'));throw error})
    await browser.capture('tooltip-'+width,process.env.FORGE_DIRECTOR_EVIDENCE_DIR,'.director-tooltip')
    await browser.evaluate("document.activeElement.blur();document.querySelector('#tooltip-scroll-fixture').remove()")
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
