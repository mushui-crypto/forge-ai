import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {installDirectorFixture} from './lib/director-browser-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

const vite=await createServer({server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
try{
  await vite.listen()
  for(const width of [1440,390]){
    const browser=await openChrome()
    try{
      const errors=browser.errors
      browser.onEvent('Runtime.consoleAPICalled',event=>{
        if(event.type==='error')errors.push(event.args.map(arg=>arg.description??arg.value).join(' '))
      })
      await installDirectorFixture(browser,null,'image-delivery')
      await browser.call('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:900,deviceScaleFactor:1,mobile:width===390})
      await browser.navigate(new URL('?view=canvas&project=project&canvas=canvas',vite.resolvedUrls.local[0]))
      const panel='.server-director-messages',card=panel+' [data-run-id="new-run"]'
      const q=selector=>'document.querySelector('+JSON.stringify(selector)+')'
      await browser.wait(q(panel+' .is-user')+' !== null','normal chat loaded')
      await browser.evaluate('directorFixture.trackSkillTurn=true')
      for(const [skill,label,trigger,cancelOutcome] of [['game-ui-layer-reconstruction','游戏界面重建','.canvas-topbar-ai-tools'],
        ['character-layer-separation','人物图层拆分','.canvas-agent-tools-trigger'],
        ['game-ui-layer-reconstruction','游戏界面重建','.canvas-topbar-ai-tools','cancelled'],
        ['game-ui-layer-reconstruction','游戏界面重建','.canvas-topbar-ai-tools','expired']]){
        const layer='[data-canvas-selection-id="generated-image"]'
        if(!await browser.evaluate(q(layer)+'?.getClientRects().length'))await browser.click('图层','.canvas-topbar-group button')
        await browser.activate('选择图片',layer)
        const retry=width===1440 && skill==='character-layer-separation'
        if(retry)await browser.evaluate('directorFixture.dropResponse=true')
        await browser.clickSelector(trigger)
        await browser.click(label,'[role=menuitem]:not([data-disabled])')
        if(retry){
          await browser.wait(q('button[aria-label="重试发送"]')+' !== null','unconfirmed tool submission')
          await browser.clickSelector('button[aria-label="重试发送"]')
          await browser.wait('directorFixture.keys.length>=3','same tool resubmitted')
          const replay=await browser.evaluate('({keys:directorFixture.keys.slice(-2),bodies:directorFixture.submissions.slice(-2)})')
          assert.ok(replay.keys[0])
          assert.equal(replay.keys[0],replay.keys[1])
          assert.deepEqual(replay.bodies[0],replay.bodies[1])
        }
        await browser.wait(q(card+' [role=status]')+'?.textContent==='+JSON.stringify('正在执行 '+label),'running skill status')
        const request=await browser.evaluate('directorFixture.submissions.at(-1)')
        assert.deepEqual(request,{canvasId:'canvas',directSkill:{skill,source_canvas_object_id:'generated-image',canvas_id:'canvas',sourceName:'横版场景'}})
        assert.equal(await browser.evaluate('document.querySelectorAll('+JSON.stringify(panel+' .is-user')+').length'),1)
        assert.equal(await browser.evaluate(q(card+' .director-progress')+'.open'),false)
        const controls='.canvas-agent-composer .director-run-controls'
        assert.equal(await browser.evaluate(q(card+' .director-run-controls')+'===null'),true)
        for(const action of ['pause','cancel']){
          const button=q(controls+' button[data-action="'+action+'"]')
          assert.ok(await browser.evaluate(button+'?.getClientRects().length && !'+button+'.disabled'))
        }
        assert.ok(await browser.evaluate(q(card+' .director-elapsed')+'?.textContent'))
        await browser.clickSelector(card+' details summary')
        assert.ok(await browser.evaluate(q(card+' details')+'.innerText.includes('+JSON.stringify('正在执行 '+label)+')'))
        await browser.clickSelector(card+' details summary')
        if(cancelOutcome){
          if(cancelOutcome==='expired')await browser.evaluate('directorFixture.skillTurn.expireOnCancel=true')
          const controlStart=await browser.evaluate('directorFixture.skillControls?.length??0')
          const pause=controls+' button[data-action="pause"]',cancel=controls+' button[data-action="cancel"]'
          await browser.clickSelector(pause)
          await browser.wait(q(card+' [role=status]')+'?.textContent==='+JSON.stringify(label+' · 等待当前步骤完成后暂停'),'pause pending')
          assert.equal(await browser.evaluate(q(pause)+'.disabled'),true)
          assert.ok(await browser.evaluate(q(cancel)+'?.getClientRects().length && !'+q(cancel)+'.disabled'))
          await browser.clickSelector(cancel)
          const expected=label+(cancelOutcome==='expired'?' · 执行中断':' · 已取消')
          await browser.wait(q(card+' [role=status]')+'?.textContent==='+JSON.stringify(expected),'settled control result')
          assert.equal(await browser.evaluate(q(controls)+'===null'),true)
          assert.deepEqual(await browser.evaluate('directorFixture.skillControls.slice('+controlStart+')'),['pause','cancel'].map(action=>({
            path:'/api/v1/projects/project/runs/new-run/control',body:{action},
          })))
          console.log(width+'px · pause POST, waiting state, cancel POST · '+expected+' · no pending controls')
          continue
        }
        await browser.evaluate('directorFixture.skillTurn.finished=true')
        await browser.wait(q(card+' [role=status]')+'?.textContent==='+JSON.stringify('已完成 '+label),'completed skill status')
        await browser.wait(q(card+' .director-delivery-image img')+'?.naturalWidth>0','delivered asset preview')
        assert.equal(await browser.evaluate('document.querySelectorAll('+JSON.stringify(card+' .director-suggested-actions button')+').length'),2)
        console.log(width+'px · '+label+' · request, status, controls, disclosure, delivery and suggestions passed')
      }
      assert.deepEqual(errors,[])
    }finally{await browser.close()}
  }
}finally{await vite.close()}
