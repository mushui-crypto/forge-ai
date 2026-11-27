import assert from 'node:assert/strict'
import {checkReviewedInteractions} from './lib/agent-canvas-review-browser.mjs'
import {createServer} from 'vite'
import {installDirectorFixture} from './lib/director-browser-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

const vite=await createServer({server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
let browser
try{
  await vite.listen()
  browser=await openChrome()
  await installDirectorFixture(browser,null,'image-delivery')
  await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await browser.navigate(new URL('?view=canvas&project=project&canvas=canvas',vite.resolvedUrls.local[0]))
  const chip=".canvas-agent-reference img",card=".director-delivery-image"
  const image='.canvas-object[data-canvas-object-id="generated-image"]'
  await browser.wait("document.querySelector('.director-delivery-image img')?.naturalWidth===640",'inline image loads')
  assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('.director-delivery-image img')).objectFit"),'contain')
  const ratio=await browser.evaluate("(()=>{const b=document.querySelector('.director-delivery-image img').getBoundingClientRect();return b.width/b.height})()")
  assert.ok(Math.abs(ratio-16/9)<0.02)
  await browser.clickSelector(image)
  await browser.wait(`document.querySelector('${chip}')?.naturalWidth>0 && !!document.querySelector('.canvas-agent-composer textarea')`,'canvas image chip in active Agent chat')
  await browser.clickSelector('.canvas-topbar-ai-tools')
  await browser.wait("document.querySelectorAll('[role=menuitem]').length===4",'AI Tools menu')
  assert.equal(await browser.evaluate("document.querySelectorAll('[role=menuitem][data-disabled]').length"),0)
  await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await browser.clickSelector('[aria-label="移除参考图"]')
  const thumbnail=card+' button:has(img)'
  const lightbox='.forge-modal.director-image-lightbox[role=dialog][data-size=xl]'
  for(const dismiss of ['button','Escape']){
    if(dismiss==='button')await browser.clickSelector(thumbnail)
    else await browser.activate('放大查看 横版场景',thumbnail)
    await browser.wait(`document.querySelector('${lightbox} .forge-modal-body img')?.naturalWidth===640`,'image in the shared preview dialog')
    if(dismiss==='button')await browser.clickSelector(lightbox+' button[aria-label="关闭图片预览"]')
    else{
      const escape={key:'Escape',code:'Escape',windowsVirtualKeyCode:27}
      await browser.call('Input.dispatchKeyEvent',{type:'keyDown',...escape})
      await browser.call('Input.dispatchKeyEvent',{type:'keyUp',...escape})
    }
    await browser.wait(`!document.querySelector('[role=dialog]') && document.activeElement===document.querySelector('${thumbnail}')`,`preview restores thumbnail focus after ${dismiss}`)
  }
  await browser.click('引用此图',card+' button')
  await browser.wait(`document.querySelector('${chip}')?.naturalWidth>0`,'quoted image thumbnail loads')
  await browser.wait("document.activeElement.tagName==='TEXTAREA'",'quote image focuses composer')
  await browser.clickSelector('[aria-label="移除参考图"]')
  await browser.clickSelector('.director-reply-actions [data-action=quote]')
  await browser.wait(`document.querySelector('${chip}')?.naturalWidth && document.body.innerText.includes('已引用回复 · 含图片「横版场景」')`,'reply with thumbnail')
  assert.equal(await browser.evaluate("document.querySelectorAll('.director-suggested-actions button').length"),2)
  await browser.click('生成夜景','.director-suggested-actions button')
  await browser.wait('directorFixture.submissions.length===1','direct follow-up submission')
  const submission=await browser.evaluate('directorFixture.submissions[0]')
  assert.equal(submission.prompt,'把这幅场景改为夜景。')
  assert.equal(submission.quotedReplyId,'final')
  assert.equal(submission.contextObjectId,'generated-image')
  assert.equal(submission.referenceObjectId,'generated-image')
  for(const [layer,pinned] of [['generated-image',false],['current-layer',true],['stale-layer',false]]){
    await browser.wait("!!document.querySelector('.canvas-agent-composer textarea:not([readonly])')",'previous submission settled')
    const count=await browser.evaluate('directorFixture.submissions.length')
    // Use keyboard selection in the layer list even when an object lies outside the viewport.
    if(!await browser.evaluate("Boolean(document.querySelector('#canvas-layers [data-layer-id] button')?.getClientRects().length)"))
      await browser.click('图层','.canvas-topbar-group button')
    await browser.activate('选中图层',`[data-canvas-selection-id="${layer}"]`)
    await browser.clickSelector('.canvas-topbar-ai-tools')
    await browser.click('角色八方向','[aria-label="AI Tools"] [role=menuitem]:not([data-disabled])')
    await browser.wait(`directorFixture.submissions.length===${count+1}`,`asset skill submitted for ${layer}`)
    const request=await browser.evaluate('directorFixture.submissions.at(-1)')
    const args=request.directSkill
    assert.equal(args.skill,'character-multiview')
    for(const key of ['prompt','modelId','imageCount','generationType'])assert.ok(!(key in request))
    assert.equal(args.canvas_id,'canvas')
    assert.equal(args.source_canvas_object_id,pinned?undefined:layer)
    assert.equal(args.source_asset_id,pinned?'scene-asset':undefined)
    assert.equal(args.source_asset_version_id,pinned?'current-version':undefined)
  }
  for(const [id,name] of [['design-note','废土设计'],['generated-image','横版场景']]){
    const count=await browser.evaluate('directorFixture.submissions.length')
    await browser.activate('引用画布对象',`[data-canvas-selection-id="${id}"]`)
    await browser.wait(`document.querySelector('.canvas-agent-reference')?.textContent.includes('${name}')`,'keyboard selection attaches the object')
    await browser.type('.canvas-agent-composer textarea','讨论这个对象')
    await browser.clickSelector('.canvas-agent-composer button[type=submit]')
    await browser.wait(`directorFixture.submissions.length===${count+1} && !document.querySelector('.canvas-agent-reference')`,'ordinary chat clears submitted reference')
    const message=await browser.evaluate('directorFixture.submissions.at(-1)')
    assert.equal(message.contextObjectId,id)
    assert.equal(message.referenceObjectId,id==='generated-image'?id:undefined)
    assert.equal(message.generationType,undefined)
  }
  await checkReviewedInteractions(browser)
  console.log('Canvas selection, image skills, inline preview, image quotes and contextual follow-up passed.')
}finally{
  await browser?.close()
  await vite.close()
}
