import assert from 'node:assert/strict'

export async function checkStageOneBoard(browser,url,width,height,stableBoard,unobstructed){
  const run=(fn,...args)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')')
  const snap=label=>browser.capture('stage1-'+width+'-'+label,process.env.FORGE_STAGE1_EVIDENCE_DIR,'body')
  const visible=selector=>browser.wait('!!document.querySelector('+JSON.stringify(selector)+')',selector)
  const key=async key=>{
    for(const type of ['keyDown','keyUp'])await browser.call('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:key==='Delete'?46:8})
  }
  const assertStatus=async()=>{
    const boxes=await run(()=>{
      const rect=s=>document.querySelector(s)?.getBoundingClientRect().toJSON()
      return {status:rect('.pp-batch-status'),inspector:rect('#canvas-inspector'),topbar:rect('.canvas-topbar'),dock:rect('.canvas-ai-dock')}
    })
    const s=boxes.status
    assert.ok(s.width>0&&s.left>=0&&s.right<=width&&s.bottom<=height+1,JSON.stringify(boxes))
    for(const r of [boxes.inspector,boxes.topbar,boxes.dock]){
      assert.ok(!r.width||s.top>=r.bottom||s.bottom<=r.top||s.left>=r.right||s.right<=r.left,JSON.stringify(boxes))
    }
  }
  await browser.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<=640})
  await browser.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await browser.navigate(url+'&stage1='+width)
  await stableBoard(browser)
  await unobstructed(browser,width+' initial')

  await browser.activate('打开规划','.pp-overview-open')
  await visible('.pp-dialog-actions')
  assert.equal(await run(()=>document.querySelectorAll('.pp-dialog section li').length),24)
  for(const scroll of [0,400]){
    const footer=await run(async scroll=>{
      const dialog=document.querySelector('.pp-dialog')
      const body=dialog.querySelector('.forge-modal-body')
      body.scrollTop=scroll
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const d=dialog.getBoundingClientRect()
      return {long:body.scrollHeight>body.clientHeight,buttons:[...dialog.querySelectorAll('footer button')].map(b=>{
        const r=b.getBoundingClientRect()
        const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        return {visible:r.top>=d.top&&r.bottom<=d.bottom&&b.contains(hit),box:r.toJSON(),hit:hit?.tagName,dialog:d.toJSON()}
      })}
    },scroll)
    assert.ok(footer.long&&footer.buttons.every(b=>b.visible),JSON.stringify({width,scroll,footer}))
  }
  await snap('overview')
  await browser.click('确认需求并发布版本1','.pp-dialog-actions button')
  await visible('.pp-overview-history')
  await visible('.pp-batch-status span')
  await stableBoard(browser)
  await unobstructed(browser,width+' published')
  await assertStatus()
  const inspectorWasClosed=await run(()=>document.querySelector('#canvas-inspector').classList.contains('closed'))
  if(inspectorWasClosed)await browser.clickSelector('.canvas-topbar button[title="展开属性"]')
  await visible('#canvas-inspector:not(.closed)')
  await assertStatus()
  await snap('status')
  if(inspectorWasClosed)await browser.clickSelector('.canvas-topbar button[title="收起属性"]')

  const card=await run(()=>{
    const btn=document.querySelector('.pp-task-card [data-task]')
    return {snippet:btn.querySelector('.pp-task-preview').textContent.replace(/\s+/g,' ').trim(),rects:[...btn.children].map(el=>el.getBoundingClientRect().toJSON()),
      open:btn.getBoundingClientRect().toJSON(),commands:document.querySelector('.pp-card-commands').getBoundingClientRect().toJSON()}
  })
  assert.equal(card.snippet,'奖励规格 交付内容：保留 reward_id 与 验收规则。')
  for(const [i,r] of card.rects.entries()){
    assert.ok(r.height>0&&r.top>=(i?card.rects[i-1].bottom:card.open.top)-0.1&&r.bottom<=Math.min(card.commands.top,card.open.bottom)+0.1,JSON.stringify(card))
  }
  await browser.clickSelector('.pp-overview-history')
  await visible('.pp-batch-panel .pp-task-toggle')
  const toggle=await run(()=>{
    const toggles=[...document.querySelectorAll('.pp-batch-panel .pp-task-toggle')]
    const button=toggles[0],label=button.querySelector('span').getBoundingClientRect(),rect=button.getBoundingClientRect()
    const next=toggles.map(b=>b.getBoundingClientRect()).find(r=>r.top>rect.top)
    return {lines:label.height/parseFloat(getComputedStyle(button).lineHeight),bottomPadding:rect.bottom-label.bottom,nextGap:next.top-rect.bottom}
  })
  assert.ok(toggle.lines>=1.9&&toggle.bottomPadding>=5&&toggle.nextGap>=4,JSON.stringify(toggle))
  await snap('batch')
  await browser.click('关闭','.pp-batch-panel header button')

  await browser.clickSelector('[data-task="task-0-0"]')
  await browser.click('规划 v1 · 1 项成果','.pp-agent-task button')
  assert.equal(await run(()=>document.querySelector('.pp-agent-output p').textContent.replace(/\s+/g,' ').trim()),card.snippet)
  await browser.click('阅读正文','.pp-agent-output button')
  await visible('.pp-agent-reading pre')
  const reading=await run(()=>{
    const r=document.querySelector('.pp-agent-reading')
    return {client:r.clientWidth,scroll:r.scrollWidth,pre:[...r.querySelectorAll('pre')].map(el=>[el.clientWidth,el.scrollWidth])}
  })
  assert.equal(reading.client,reading.scroll)
  assert.equal(reading.pre.length,2)
  assert.ok(reading.pre.every(([client,scroll])=>client>0&&client<=reading.client&&scroll>client))
  await run(()=>document.querySelector('.pp-agent-reading').scrollIntoView({block:'center'}))
  await snap('reading')
  await run(()=>document.querySelector('.pp-dialog input[name=title]').focus())
  await key('Backspace')
  assert.equal(await run(()=>!!document.querySelector('[role=alertdialog]')),false)
  await browser.click('关闭','.pp-dialog header button')
  await stableBoard(browser)
  await unobstructed(browser,width+' task dialog closed')

  const remove='.canvas-topbar button[aria-label="删除"]'
  for(const [node,shortcut] of [['.pp-overview-open','Delete'],['.pp-stage .pp-handle','Backspace']]){
    await browser.clickSelector(node)
    assert.equal(await run(s=>document.querySelector(s).disabled,remove),false)
    await browser.clickSelector(remove)
    await browser.click('取消','[role=alertdialog] button')
    await run(s=>document.querySelector(s).focus({preventScroll:true}),node)
    await key(shortcut)
    await browser.click('取消','[role=alertdialog] button')
  }
  console.log('PASS Stage 1 '+width+'x'+height+' board, batch, reading and deletion')
}
