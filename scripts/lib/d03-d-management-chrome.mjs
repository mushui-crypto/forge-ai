import assert from 'node:assert/strict'
import {fakeRuntime} from './p09-b05-r1-fixture.mjs'

export async function checkProductionResults({waitFor,evaluate,click,nativeValue,request,root,cdp,shot,project,registration}){
  const {manifest}=fakeRuntime('test')
  const workflow=await request(root+'/workflows/definitions','POST',{schemaVersion:2,name:'Selection Fixture Workflow',edges:[],
    nodes:['Concept A','Concept B','Concept C'].map((label,index)=>({id:'concept-'+index,type:manifest.typeId,parameters:{label},
      nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs}))})
  const task={id:crypto.randomUUID(),kind:'workflow',workflowRef:{definitionId:workflow.id,revision:1},dependsOn:[],title:'Concepts',
    phase:'production',instructions:'',required:true}
  const title='D03-D Chrome Plan'
  const {id}=await request(root+'/production-plans','POST',{title})
  const plan=root+'/production-plans/'+id
  await request(plan+'/draft','PATCH',{expectedDraftVersion:1,title,brief:{intentText:'Compare options',fields:{},materialIds:[]},tasks:[task]})
  await request(plan+'/brief','POST',{expectedDraftVersion:2})
  await request(plan+'/revisions','POST',{expectedDraftVersion:3})
  const taskPath=plan+'/revisions/1/tasks/'+task.id
  const confirmation=await request(taskPath+'/runs/preflight','POST',{})
  await request(taskPath+'/runs','POST',{confirmationId:confirmation.id})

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
    const versions="document.querySelector('.production-toolbar select')"
    await waitFor(`[...${versions}?.options??[]].some(el=>el.value==='1')`)
    await evaluate(`(()=>{const el=${versions};el.value='1';el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await waitFor("[...document.querySelectorAll('.production-section summary')].some(el=>el.textContent==='成果管理')")
    await evaluate("[...document.querySelectorAll('.production-section summary')].find(el=>el.textContent==='成果管理').click()")
    await waitFor("document.querySelectorAll('.production-candidates > li').length===3")
  }
  async function choose(title,action){
    const item=`[...document.querySelectorAll('.production-candidates > li')].find(el=>el.querySelector('p')?.textContent===${JSON.stringify(title)})`
    const button=`[...${item}?.querySelectorAll('button')??[]].find(b=>b.textContent===${JSON.stringify(action)}&&!b.disabled)`
    await waitFor(`!!${button}`)
    await evaluate(`${button}.click()`)
  }
  const saved=()=>waitFor("document.querySelector('.production-results [role=status]')?.textContent.includes('成果选择已保存')")
  await open()
  await choose('Concept A','设为主方案')
  await choose('Concept B','加入备选')
  await choose('Concept C','加入备选')
  await nativeValue('.production-results textarea','Clear composition')
  await click('保存成果选择')
  await saved()
  const first=(await request(taskPath+'/results/selection')).current
  assert.equal(first.reason,'Clear composition')
  assert.equal(first.choices.filter(row=>row.role==='alternative').length,2)
  await choose('Concept B','设为主方案')
  await click('保存成果选择')
  await saved()
  const second=(await request(taskPath+'/results/selection')).current
  assert.notEqual(second.choices.find(row=>row.role==='primary').outputId,first.choices.find(row=>row.role==='primary').outputId)
  await open()
  await waitFor("document.querySelector('.production-results').textContent.includes('主方案 · Concept B')")
  await choose('Concept B','查看来源')
  await waitFor("document.querySelector('.production-results').textContent.includes('Workflow Run')")
  await evaluate("[...document.querySelectorAll('.production-results summary')].find(el=>el.textContent==='选择历史').click()")
  await waitFor("document.querySelector('.production-results').textContent.includes('选择 v1')")
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  assert.equal(await evaluate("(()=>{const el=document.querySelector('.production-results');return el.scrollWidth<=el.clientWidth+1})()"),true)
  await evaluate("document.querySelector('.production-results').scrollIntoView()")
  await shot('d03-d-results-390')
  for(const label of ['Concept A','Concept B','Concept C'])await choose(label,'移除选择')
  await click('保存成果选择')
  await saved()
  const history=await request(taskPath+'/results/selection')
  assert.deepEqual(history.current.choices,[])
  assert.deepEqual(history.versions[2],first)
  assert.equal((await request(taskPath+'/results')).items.length,3)
  console.log('PASS D03-D Chrome primary, alternatives, replacement, source, notes, history, clear and reload at 390px')
}
