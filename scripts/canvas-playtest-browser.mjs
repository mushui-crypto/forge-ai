import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

/**
 * Clicking 画布试玩 on a character must never take down the workspace, whatever state its sequence frames are in:
 * no frames, a running job, a failed job with some sheets missing, old 128px frames, either perspective, or a
 * project without a stored perspective.
 */
import {playtestFixture as fixture} from './lib/canvas-playtest-fixture.mjs'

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
