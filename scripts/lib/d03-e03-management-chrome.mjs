import assert from 'node:assert/strict'

export async function checkProductionProposals({waitFor,evaluate,click,request,root,cdp,shot,project,registration}){
  const lineage=process.env.FORGE_D03_E05_CHROME==='true'
  const review=lineage||process.env.FORGE_D03_E04_CHROME==='true'
  const title=lineage?'E05 Chrome Plan':review?'E04 Chrome Plan':'E03 Chrome Plan'
  const {id}=await request(root+'/production-plans','POST',{title})
  const path=root+'/production-plans/'+id
  const task={id:'manual',phase:'production',kind:'manual',title:'Original title',instructions:'',required:true,dependsOn:[],workflowRef:null}
  await request(path+'/draft','PATCH',{expectedDraftVersion:1,title,brief:{intentText:'Review scene',fields:{},materialIds:[]},tasks:[task]})
  await request(path+'/brief','POST',{expectedDraftVersion:2})
  await request(path+'/revisions','POST',{expectedDraftVersion:3})
  const requestId=crypto.randomUUID()
  await request(path+'/proposals','POST',{requestId,baseRevision:1,operation:'adjust',targetTaskIds:[task.id],userInstruction:'Improve title'},requestId)
  if(review){
    const second=crypto.randomUUID()
    await request(path+'/proposals','POST',{requestId:second,baseRevision:1,operation:'adjust',targetTaskIds:[task.id],userInstruction:'Alternate suggestion'},second)
  }

  async function open(expectedStatus='待审核'){
    await cdp('Page.reload')
    await waitFor(`sessionStorage.getItem(${JSON.stringify('forge-server-current-project:'+registration.user.id)})===${JSON.stringify(project.id)}`)
    await click('项目')
    const tile=`[...document.querySelectorAll('.workspace-project-tile')].find(el=>el.querySelector('strong')?.textContent===${JSON.stringify(project.name)})`
    await waitFor(`!!${tile}`)
    await evaluate(`${tile}.click()`)
    await waitFor("!!document.querySelector('.canvas-topbar')")
    await click('跳转')
    await evaluate("[...document.querySelectorAll('.canvas-topbar [role=menuitem]')].find(el=>el.textContent.trim()==='Workflow').click()")
    await click('制作计划')
    await waitFor("!!document.querySelector('.production-proposals summary')")
    await evaluate("document.querySelector('.production-proposals summary').click()")
    await waitFor("!!document.querySelector('.production-proposal-list button')")
    await evaluate("document.querySelector('.production-proposal-list button').focus()")
    assert.equal(await evaluate("document.activeElement===document.querySelector('.production-proposal-list button')"),true)
    await evaluate("document.querySelector('.production-proposal-list button').click()")
    await waitFor("document.querySelector('.production-proposal-columns')?.textContent.includes('Suggested title')")
    const content=await evaluate("document.querySelector('.production-proposals').textContent")
    for(const expected of ['Original title','Suggested title','计划 v1','需求 v1',expectedStatus,'Check the brief'])assert.ok(content.includes(expected))
    assert.equal(await evaluate("[...document.querySelectorAll('.production-proposals button')].some(el=>/执行/.test(el.textContent))"),false)
  }
  if(review){
    async function key(name,code,number){
      await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:name,code,windowsVirtualKeyCode:number,nativeVirtualKeyCode:number,...(name==='Enter'?{text:'\r',unmodifiedText:'\r'}:{text:' ',unmodifiedText:' '})})
      await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:name,code,windowsVirtualKeyCode:number,nativeVirtualKeyCode:number})
    }
    const control=label=>`[...document.querySelectorAll('.production-proposal-review button,.production-proposal-dialog button')].find(el=>el.textContent===${JSON.stringify(label)}&&!el.disabled)`
    await open()
    await cdp('Page.bringToFront')
    await waitFor(`!!${control('采纳建议')}`)
    await evaluate(`${control('采纳建议')}.focus()`)
    await key('Enter','Enter',13)
    await waitFor("!!document.querySelector('.production-proposal-dialog[data-state=open]')")
    assert.equal(await evaluate("document.activeElement.textContent==='取消'"),true)
    await shot('e04-confirm-desktop')
    await evaluate(`${control('确认采纳建议')}.focus()`)
    await key(' ','Space',32)
    await waitFor("document.querySelector('.production-proposal-review [role=status]')?.textContent.startsWith('已采纳')")
    await click('重新读取草稿')
    await waitFor("[...document.querySelectorAll('.production-editor input')].some(el=>el.value==='Suggested title')")
    await open('已采纳')
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
    await waitFor('window.innerWidth===390')
    await evaluate("document.querySelectorAll('.production-proposal-list button')[1].click()")
    await waitFor("document.querySelector('.production-proposal-review [role=status]')?.textContent.startsWith('基准已变化')")
    assert.equal(await evaluate("[...document.querySelectorAll('.production-proposal-review button')].find(el=>el.textContent==='采纳建议').disabled"),true)
    await click('拒绝建议')
    await waitFor("!!document.querySelector('.production-proposal-dialog[data-state=open]')")
    assert.equal(await evaluate("(()=>{const r=document.querySelector('.production-proposal-dialog').getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth})()"),true)
    await shot('e04-reject-390')
    await click('确认拒绝建议')
    await waitFor("document.querySelector('.production-proposal-review [role=status]')?.textContent.startsWith('已拒绝')")
    console.log('E04 Chrome: Enter, Space, focus, apply, reload, stale, rejection and 390px verified')
    if(lineage){
      await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false})
      await click('保存正式版本')
      await waitFor("[...document.querySelectorAll('.production-toolbar select option')].some(option=>option.value==='2')")
      async function openLineage(){
        await evaluate(`(()=>{const select=document.querySelector('.production-toolbar select');select.value='2';select.dispatchEvent(new Event('change',{bubbles:true}))})()`)
        await waitFor("!!document.querySelector('.production-lineage details summary')")
        await evaluate("document.querySelector('.production-lineage details summary').click()")
        await waitFor("document.querySelector('.production-lineage').textContent.includes('与采纳时一致')")
        assert.equal(await evaluate("document.querySelector('.production-lineage').textContent.includes('Suggested title')"),true)
      }
      await openLineage()
      await shot('e05-lineage-desktop')
      await open('已采纳')
      await openLineage()
      await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
      await waitFor('window.innerWidth===390')
      assert.equal(await evaluate("(()=>{const el=document.querySelector('.production-lineage');return el.scrollWidth<=el.clientWidth+1})()"),true)
      await evaluate("document.querySelector('.production-lineage').scrollIntoView({block:'center'})")
      await shot('e05-lineage-390')
      await click('查看原建议')
      await waitFor("document.querySelector('.production-proposals .production-proposal-columns')?.textContent.includes('Suggested title')")
      assert.equal(await evaluate("document.activeElement===document.querySelector('.production-proposals summary')"),true)
      console.log('E05 Chrome: explicit publication, lineage reload, Proposal jump and 390px verified')
    }
    return
  }
  await open()
  await shot('e03-proposal-desktop')
  await open()
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await waitFor('window.innerWidth===390')
  assert.equal(await evaluate("(()=>{const el=document.querySelector('.production-proposals');return el.scrollWidth<=el.clientWidth+1})()"),true)
  await evaluate("document.querySelector('.production-proposal-columns').scrollIntoView({block:'center'})")
  await shot('e03-proposal-390')
  console.log('E03 Chrome: history, keyboard focus, reload and 390px verified')
}
