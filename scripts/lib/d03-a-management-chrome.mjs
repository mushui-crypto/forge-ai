import assert from 'node:assert/strict'

export async function checkProductionPlans({waitFor,evaluate,click,request,nativeValue,openCanvas,root,cdp,shot,boundDefinitionId}){
  async function open(){
    await click('跳转')
    await evaluate("[...document.querySelectorAll('.canvas-topbar [role=menuitem]')].find(item=>item.textContent.trim()==='Workflow').click()")
    await waitFor("!!document.querySelector('.server-tabbar')")
    await click('制作计划')
    await waitFor("!!document.querySelector('.production-plans')")
  }
  const notice=text=>waitFor(`document.querySelector('.production-notice')?.textContent.includes(${JSON.stringify(text)})`)
  const field=(label,selector='input')=>`[...document.querySelectorAll('.production-plans label')].find(label=>label.firstChild.textContent.trim()===${JSON.stringify(label)})?.querySelector(${JSON.stringify(selector)})`
  const select=async(label,value)=>{
    const target=field(label,'select')
    await waitFor(`[...${target}?.options??[]].some(option=>option.value===${JSON.stringify(value)})`)
    await evaluate(`(()=>{const el=${target};el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  }

  await open()
  await nativeValue('.production-header form input','D03-A Chrome Plan')
  await click('新建计划')
  await waitFor("!!document.querySelector('.production-section textarea')")
  await nativeValue('.production-section textarea','Create a small playable level')
  await click('确认需求')
  await notice('已确认')
  await click('新增创作规划任务')
  await nativeValue('.production-phase details[open] input','Prepare art direction')
  await click('新增素材生产任务')
  await nativeValue('.production-phase:nth-of-type(2) details[open] input','Build scene')
  const typeSelect=".production-phase:nth-of-type(2) details[open] select"
  await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(typeSelect)});el.value='workflow';el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await select('Workflow',boundDefinitionId)
  await select('Workflow 固定版本','1')
  await evaluate(`[...document.querySelectorAll('.production-phase:nth-of-type(2) .production-check')].find(item=>item.textContent.includes('Prepare art direction')).querySelector('input').click()`)
  await click('保存正式版本')
  await notice('正式计划版本已保存')
  const api=root+'/production-plans'
  const {plans:[plan]}=await request(api)
  const path=api+'/'+plan.id
  const first=await request(path+'/revisions/1')
  assert.equal(first.brief_revision,1)
  const [planning,production]=first.snapshot.tasks
  assert.equal(planning.title,'Prepare art direction')
  assert.deepEqual(production.dependsOn,[planning.id])
  assert.deepEqual(production.workflowRef,{definitionId:boundDefinitionId,revision:1})

  await cdp('Page.reload')
  await openCanvas()
  await open()
  await waitFor("document.querySelector('.production-toolbar')?.textContent.includes('正式版本 v1')")
  assert.equal(await evaluate("document.querySelector('.production-section textarea').value"),'Create a small playable level')
  await nativeValue('.production-section textarea','Create a new playable scene')
  await click('确认需求')
  await notice('已确认')
  await click('保存正式版本')
  await notice('正式计划版本已保存')
  await select('历史版本','1')
  await waitFor("document.querySelector('.production-section h3')?.textContent.includes('版本 v1')")
  assert.equal(await evaluate("document.querySelector('.production-section')?.textContent.includes('Create a small playable level')"),true)
  assert.deepEqual(await request(path+'/revisions/1'),first)
  assert.equal((await request(path+'/revisions/2')).brief_revision,2)
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  assert.equal(await evaluate("(()=>{const el=document.querySelector('.production-plans');return el.scrollWidth<=el.clientWidth+1})()"),true)
  await shot('d03-a-history-390')
  assert.equal(await evaluate("!![...document.querySelectorAll('.production-plans button')].find(b=>/执行|批次|提案|接管/.test(b.textContent))"),false)
  console.log('PASS D03-A Chrome Plan creation, fixed historical Workflow Revision, dependency, reload and immutable history at 390px')
}
