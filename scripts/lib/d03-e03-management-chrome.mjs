import assert from 'node:assert/strict'

export async function checkProductionProposals({waitFor,evaluate,click,request,root,cdp,shot,project,registration}){
  const title='E03 Chrome Plan'
  const {id}=await request(root+'/production-plans','POST',{title})
  const path=root+'/production-plans/'+id
  const task={id:'manual',phase:'production',kind:'manual',title:'Original title',instructions:'',required:true,dependsOn:[],workflowRef:null}
  await request(path+'/draft','PATCH',{expectedDraftVersion:1,title,brief:{intentText:'Review scene',fields:{},materialIds:[]},tasks:[task]})
  await request(path+'/brief','POST',{expectedDraftVersion:2})
  await request(path+'/revisions','POST',{expectedDraftVersion:3})
  const requestId=crypto.randomUUID()
  await request(path+'/proposals','POST',{requestId,baseRevision:1,operation:'adjust',targetTaskIds:[task.id],userInstruction:'Improve title'},requestId)

  async function open(){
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
    for(const expected of ['Original title','Suggested title','计划 v1','需求 v1','待审核','Check the brief'])assert.ok(content.includes(expected))
    assert.equal(await evaluate("[...document.querySelectorAll('.production-proposals button')].some(el=>/采纳|拒绝|执行/.test(el.textContent))"),false)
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
