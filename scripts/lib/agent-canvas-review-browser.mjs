import assert from 'node:assert/strict'

export async function checkReviewedInteractions(browser){
  const input='.canvas-agent-composer textarea', reference='.canvas-agent-reference'
  const read=expression=>browser.evaluate(expression)
  const q=selector=>'document.querySelector('+JSON.stringify(selector)+')'
  const wait=(expression,label)=>browser.wait(expression,label)
  const layer=id=>'#canvas-layers [data-canvas-selection-id="'+id+'"]'
  const select=async id=>{
    if(!await read(q(layer(id))+'?.getClientRects().length>0'))await browser.click('图层','.canvas-topbar-group button')
    await browser.activate('选择图层',layer(id))
    await wait(q(reference)+' !== null','selection attached '+id)
  }
  const type=async value=>{
    await wait(q(input)+' && !'+q(input)+'.readOnly','composer editable')
    await read(q(input)+'.focus();'+q(input)+'.select();true')
    await browser.call('Input.insertText',{text:value})
  }
  const submit=async value=>{
    await type(value)
    const before=await read('directorFixture.submissions.length')
    await browser.clickSelector('.canvas-agent-composer button[type=submit]')
    await wait('directorFixture.submissions.length==='+String(before+1)+' && '+q(input)+"?.value===''",'composer submission acknowledged')
    return read('directorFixture.submissions.at(-1)')
  }
  const assertClear=async label=>{
    await wait('!'+q(reference),'reference cleared after '+label)
    const request=await submit(label)
    for(const key of ['contextObjectId','referenceObjectId','referenceMaterialId'])assert.equal(request[key],undefined,label)
  }
  const mouse=(type,x,y,extra={})=>browser.call('Input.dispatchMouseEvent',{type,x,y,...extra})
  // Start on a hit-tested blank part of the canvas. A drag across empty space also exercises marquee release.
  const blank=async drag=>{
    const start=await read(`(()=>{for(let y=200;y<innerHeight-100;y+=30)for(let x=350;x<innerWidth-470;x+=30){
      if([0,35].every(d=>document.elementFromPoint(x+d,y+d)?.matches('.canvas-world,.canvas-world-space,.canvas-stage-scroll')))return {x,y}
    }})()`)
    assert.ok(start)
    await mouse('mousePressed',start.x,start.y,{button:'left',clickCount:1})
    if(drag)await mouse('mouseMoved',start.x+35,start.y+35,{buttons:1})
    await mouse('mouseReleased',start.x+(drag?35:0),start.y+(drag?35:0),{button:'left',clickCount:1})
  }
  for(const operation of ['空白点击','框选','Shift 多选','Escape']){
    await select('generated-image')
    if(operation==='空白点击'||operation==='框选')await blank(operation==='框选')
    else if(operation==='Shift 多选'){
      const {x,y}=await read('(()=>{const b='+q(layer('design-note'))+'.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()')
      for(const event of ['mousePressed','mouseReleased'])await mouse(event,x,y,{button:'left',clickCount:1,modifiers:8})
    }else{
      await read("document.querySelector('.canvas-stage-scroll').focus();true")
      await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',windowsVirtualKeyCode:27})
    }
    await assertClear(operation)
  }
  await browser.click('引用此图','.director-delivery-image button')
  await blank(false)
  const manual=await submit('引用图片仍在')
  assert.equal(manual.referenceObjectId,'generated-image')
  assert.equal(manual.referenceMaterialId,'generated-material')

  const attachFile=async (selector,fileName,mediaType,content)=>{
    await read(`(async()=>{
      const data=new DataTransfer()
      const part=${JSON.stringify(mediaType)}==='image/png'?await new Promise(resolve=>document.createElement('canvas').toBlob(resolve)):${JSON.stringify(content)}
      data.items.add(new File([part],${JSON.stringify(fileName)},{type:${JSON.stringify(mediaType)}}))
      const field=${q(selector)}
      field.files=data.files;field.dispatchEvent(new Event('change',{bubbles:true}));return true
    })()`)
  }
  const brief=()=>attachFile('.canvas-agent-composer input[type=file]','brief.md','text/markdown','剧本交付要求')
  await select('generated-image')
  await brief()
  await wait(q(reference)+"?.textContent.includes('brief.md') && !"+q(reference+' img'),'brief replaces image')
  assert.deepEqual(await submit('拆解文件'),{prompt:'拆解文件',productionSource:'剧本交付要求'})
  await brief()
  await wait(q(reference)+"?.textContent.includes('brief.md')",'brief loaded')
  await select('generated-image')
  await wait(q(reference+' img')+' && !'+q(reference)+"?.textContent.includes('brief.md')",'image replaces brief')
  assert.equal((await submit('按图讨论')).productionSource,undefined)

  await attachFile('[aria-label="导入图片文件"]','upload.png','image/png','')
  const uploaded=await wait("directorFixture.canvasPatch?.upsert.find(o=>o.content.name==='upload')?.id",'project upload persists')
  assert.equal(await read("directorFixture.canvasPatch.upsert.find(o=>o.id==="+JSON.stringify(uploaded)+").kind"),'reference')
  await browser.click('Agent 对话','#canvas-inspector button')
  await select(uploaded)
  assert.equal((await submit('查看上传图片')).referenceObjectId,uploaded)
  await browser.click('资源','.canvas-topbar-group button')
  await browser.activate('选中资源','[data-canvas-resource-id="scene-asset"] .canvas-resource-item[aria-disabled="false"]')
  await browser.activate('添加资源','.canvas-resource-footer button:not(:disabled)')
  const library=await wait("directorFixture.canvasPatch?.upsert.find(o=>o.content.name==='图库场景')?.id",'resource library persists')
  assert.equal(await read("directorFixture.canvasPatch.upsert.find(o=>o.id==="+JSON.stringify(library)+").kind"),'reference')
  for(const current of [true,false]){
    await read('directorFixture.currentVersion='+JSON.stringify(current?'current-version':'new-version')+';true')
    await select(library)
    const before=await read('directorFixture.submissions.length')
    await browser.clickSelector('.canvas-topbar-ai-tools')
    await browser.click('角色八方向','[aria-label="AI Tools"] [role=menuitem]:not([data-disabled])')
    await wait('directorFixture.submissions.length==='+String(before+1),'run library skill')
    const request=await read('directorFixture.submissions.at(-1)')
    const args=request.directSkill
    assert.equal(args.skill,'character-multiview')
    for(const key of ['prompt','modelId','imageCount','generationType'])assert.ok(!(key in request))
    assert.equal(args.source_canvas_object_id,current?undefined:library)
    assert.equal(args.source_asset_version_id,current?'current-version':undefined)
  }
  await select(uploaded)
  await read("document.querySelector('.canvas-stage-scroll').focus();true")
  await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Delete',code:'Delete',windowsVirtualKeyCode:46})
  await assertClear('删除选区')

  const draft='未发送的独立草稿'
  await type(draft)
  await read('directorFixture.dropResponse=true;true')
  await browser.click('生成夜景','.director-suggested-actions button')
  await wait(q('[aria-label="重试发送"]')+' !== null','accepted POST lost its response')
  assert.equal(await read('directorFixture.submissions.at(-1).referenceMaterialId'),'generated-material')
  await browser.clickSelector('[aria-label="重试发送"]')
  await wait(q(input)+'?.value==='+JSON.stringify(draft)+' && !'+q(input)+'.readOnly','unrelated draft survives retry')
  const retries=await read('({keys:directorFixture.keys.slice(-2),requests:directorFixture.submissions.slice(-2)})')
  assert.ok(retries.keys[0]);assert.equal(retries.keys[0],retries.keys[1])
  assert.deepEqual(retries.requests[0],retries.requests[1])

  const versions=[{id:'v1',name:'角色图集',kind:'asset-version',version:1,materialId:'v1-material'},{id:'v2',name:'角色图集',kind:'asset-candidate',version:2,materialId:'v2-material'}]
  await read('directorFixture.deliveries='+JSON.stringify(versions)+';true')
  for(const [index,version] of versions.entries()){
    const card='.director-delivery-image'
    await wait("Array.from(document.querySelectorAll('"+card+" figcaption')).some(el=>el.textContent.includes("+JSON.stringify(index?'角色图集 · v2 · 候选':'角色图集 · v1')+"))",'asset version caption')
    const buttons=await read("Array.from(document.querySelectorAll('"+card+"')).map(el=>el.querySelector('button[aria-label]')?.getAttribute('aria-label'))")
    assert.equal(buttons.length,2)
    await read("Array.from(document.querySelectorAll('"+card+"'))["+index+"].querySelector('figcaption button').click();true")
    const request=await submit('引用版本 '+version.version)
    assert.equal(request.referenceMaterialId,version.materialId)
    assert.equal(request.referenceObjectId,undefined)
  }
  const sendKey=async (keyName,code)=>{
    await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:keyName,code:keyName,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code})
    await browser.call('Input.dispatchKeyEvent',{type:'keyUp',key:keyName,code:keyName,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code})
  }
  const selectTextCommand=async()=>{
    const menu='[role="listbox"][aria-label="快捷指令"]'
    await type('/text')
    await wait(q(menu)+'?.querySelectorAll("[role=option]").length===1','/text command menu')
    await sendKey('Enter',13)
    await wait('!'+q(menu)+' && '+q('.canvas-agent-command-tags')+'?.textContent.includes("文本创作")','/text tag selected')
  }
  const clickQuote=async index=>{
    const card='.director-delivery-image'
    await read(`Array.from(document.querySelectorAll('${card}')).at(${index}).querySelector('figcaption button').click();true`)
    await wait(q(reference)+' !== null','quoted image chip attached')
  }
  const textAlert='.canvas-agent-composer small[role="alert"]'
  const submitButton='.canvas-agent-composer button[type=submit]'
  // Order 1: 引用此图 -> /text (asset-version card)
  await clickQuote(0)
  await selectTextCommand()
  await wait(q(reference)+'?.textContent.includes("角色图集") && '+q(textAlert)+'?.textContent.includes("文本创作（/text）不支持引用图片素材") && '+q(submitButton)+'?.disabled===true','incompatible image blocks /text submit (quote -> /text)')
  await type('描述所引用的版本图')
  const countBeforeQuoteText=await read('directorFixture.submissions.length')
  await sendKey('Enter',13)
  await read('new Promise(resolve=>setTimeout(resolve,80))')
  assert.equal(await read('directorFixture.submissions.length'),countBeforeQuoteText,'Enter does not submit /text with quoted image')
  await browser.clickSelector('[aria-label="移除创作工具"]')
  await wait('!'+q(textAlert)+' && '+q(submitButton)+'?.disabled===false','removing /text unlocks submit')
  await browser.clickSelector(submitButton)
  await wait(`directorFixture.submissions.length===${countBeforeQuoteText+1} && !${q(reference)}`,'quote submits as ordinary chat after removing /text')
  assert.deepEqual(await read('directorFixture.submissions.at(-1)'),{prompt:'描述所引用的版本图',referenceMaterialId:'v1-material'})

  // Order 2: /text -> 引用此图 (asset-candidate card)
  await selectTextCommand()
  await clickQuote(1)
  await wait(q('.canvas-agent-command-tags')+'?.textContent.includes("文本创作") && '+q(reference)+'?.textContent.includes("角色图集") && '+q(textAlert)+' !== null && '+q(submitButton)+'?.disabled===true','incompatible image blocks /text submit (/text -> quote)')
  await type('纯文本创作')
  const countBeforeTextQuote=await read('directorFixture.submissions.length')
  await sendKey('Enter',13)
  await read('new Promise(resolve=>setTimeout(resolve,80))')
  assert.equal(await read('directorFixture.submissions.length'),countBeforeTextQuote,'Enter does not submit /text after quoting image')
  await browser.clickSelector('[aria-label="移除参考图"]')
  await wait('!'+q(reference)+' && !'+q(textAlert)+' && '+q('.canvas-agent-command-tags')+'?.textContent.includes("文本创作") && '+q(submitButton)+'?.disabled===false','removing image chip clears block while preserving /text')
  await browser.clickSelector(submitButton)
  await wait(`directorFixture.submissions.length===${countBeforeTextQuote+1}`,'/text submits cleanly once image chip is removed')
  assert.deepEqual(await read('directorFixture.submissions.at(-1)'),{prompt:'纯文本创作',generationType:'text'})

  // Post-replacement historical image deliveries (unlinked & still-linked layer ID)
  const replacedDeliveries=[
    {id:'replaced-unlinked',name:'替换后历史图',kind:'image',materialId:'original-material-unlinked',canvasObjectId:null},
    {id:'generated-image',name:'原位图层图',kind:'image',materialId:'original-material-linked',canvasObjectId:'generated-image'},
  ]
  await read('directorFixture.deliveries='+JSON.stringify(replacedDeliveries)+';true')
  await wait(`Array.from(document.querySelectorAll('.director-delivery-image figcaption')).some(el=>el.textContent.includes('替换后历史图'))`,'post-replacement deliveries rendered')
  for(const [index,delivery] of replacedDeliveries.entries()){
    await clickQuote(index)
    await selectTextCommand()
    await wait(q(reference)+'?.textContent.includes('+JSON.stringify(delivery.name)+') && '+q(textAlert)+' !== null && '+q(submitButton)+'?.disabled===true','/text blocks '+delivery.name)
    await type('核对历史图 '+delivery.name)
    const before=await read('directorFixture.submissions.length')
    await sendKey('Enter',13)
    await read('new Promise(resolve=>setTimeout(resolve,80))')
    assert.equal(await read('directorFixture.submissions.length'),before,'blocked submit sends nothing for '+delivery.name)
    await browser.clickSelector('[aria-label="移除创作工具"]')
    await wait('!'+q(textAlert)+' && '+q(submitButton)+'?.disabled===false','removing /text enables pinned historical quote')
    await browser.clickSelector(submitButton)
    await wait(`directorFixture.submissions.length===${before+1} && !${q(reference)}`,'ordinary chat submits pinned historical material')
    const sent=await read('directorFixture.submissions.at(-1)')
    assert.deepEqual(sent,{
      prompt:'核对历史图 '+delivery.name,
      ...(delivery.canvasObjectId?{contextObjectId:delivery.canvasObjectId,referenceObjectId:delivery.canvasObjectId}:{}),
      referenceMaterialId:delivery.materialId,
    })
  }

  await read("directorFixture.deliveries=[{id:'design-note',kind:'text',canvasObjectId:'design-note',name:'验收条件'}];true")
  await wait(q('[aria-label="文本产物"]')+' !== null','text delivery')
  await browser.click('提取任务清单','.director-suggested-actions button')
  await wait("directorFixture.submissions.at(-1).contextObjectId==='design-note'",'quick action sends full canvas text context')
}
