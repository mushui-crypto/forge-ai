import assert from 'node:assert/strict'
import {fakeRuntime} from './p09-b05-r1-fixture.mjs'

export async function checkProductionTaskExecution({waitFor,evaluate,click,request,root,cdp,shot,project,registration}){
  const {manifest}=fakeRuntime('test')
  const workflow=await request(root+'/workflows/definitions','POST',{schemaVersion:2,name:'D03-B Fixture Workflow',edges:[],
    nodes:[{id:'source',type:manifest.typeId,parameters:{label:'Captured Fixture output',delayMs:900},
      nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs}]})
  const task=(kind,workflowRef=null,dependsOn=[])=>({id:crypto.randomUUID(),kind,workflowRef,dependsOn,title:kind==='manual'?'Review brief':'Build scene',
    phase:'production',instructions:'',required:true})
  const manual=task('manual')
  const work=task('workflow',{definitionId:workflow.id,revision:1},[manual.id])
  const title='D03-B Chrome Plan'
  const {id}=await request(root+'/production-plans','POST',{title})
  const plan=root+'/production-plans/'+id
  await request(plan+'/draft','PATCH',{expectedDraftVersion:1,title,brief:{intentText:'Build scene',fields:{},materialIds:[]},tasks:[manual,work]})
  await request(plan+'/brief','POST',{expectedDraftVersion:2})
  await request(plan+'/revisions','POST',{expectedDraftVersion:3})
  const runs=plan+'/revisions/1/tasks/'+work.id+'/runs'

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
    const versions="[...document.querySelectorAll('.production-toolbar select')][0]"
    await waitFor(`[...${versions}?.options??[]].some(el=>el.value==='1')`)
    await evaluate(`(()=>{const el=${versions};el.value='1';el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await waitFor("document.querySelector('.production-section h3')?.textContent.includes('版本 v1')")
  }
  const openRuns=async()=>{
    await waitFor("[...document.querySelectorAll('.production-section summary')].some(el=>el.textContent==='运行记录')")
    await evaluate("[...document.querySelectorAll('.production-section summary')].find(el=>el.textContent==='运行记录').click()")
  }
  await open()
  await click('确认人工任务完成')
  await waitFor("document.querySelector('.production-section').textContent.includes('已人工确认')")
  await openRuns()
  await click('配置 Fixture 执行')
  await click('执行预检')
  await waitFor("document.querySelector('[role=dialog]').textContent.includes('预检通过')")
  await shot('d03-b-preflight')
  await click('确认并运行')
  await waitFor("document.querySelector('.production-section').textContent.includes('执行请求已接受')")
  await waitFor("document.querySelector('.production-section').textContent.includes('查看已有 Output')")
  await click('查看已有 Output')
  await click('text · 1')
  await waitFor("document.querySelector('.production-section').textContent.includes('Captured Fixture output')")
  const first=(await request(runs)).runs[0]
  assert.equal(first.jobState,'completed')
  await open()
  await openRuns()
  await waitFor(`document.querySelector('.production-section').textContent.includes(${JSON.stringify(first.executionId)})`)
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  assert.equal(await evaluate("(()=>{const el=document.querySelector('.production-plans');return el.scrollWidth<=el.clientWidth+1})()"),true)
  await shot('d03-b-history-390')
  await click('重新执行 Fixture')
  await click('执行预检')
  await click('确认并运行')
  await waitFor("document.querySelector('.production-section').textContent.includes('查看已有 Output')")
  const latest=(await request(runs)).runs
  assert.equal(latest.length,2)
  assert.equal(latest[1].executionId,first.executionId)
  assert.notEqual(latest[0].executionId,first.executionId)
  console.log('PASS D03-B Chrome manual confirmation, preflight, acceptance, successful Output, reload and explicit rerun')
}
