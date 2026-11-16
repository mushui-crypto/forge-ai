import assert from 'node:assert/strict'
import {fakeRuntime} from './p09-b05-r1-fixture.mjs'

export async function checkProductionBatches({waitFor,evaluate,click,request,root,cdp,shot,project,registration}){
  const {manifest}=fakeRuntime('test')
  const workflow=await request(root+'/workflows/definitions','POST',{schemaVersion:2,name:'Batch Fixture Workflow',edges:[],
    nodes:[{id:'source',type:manifest.typeId,parameters:{label:'Batch Output',delayMs:2200},
      nodeSchemaVersion:1,registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs}]})
  const task=(title,dependsOn,workflowRef=null)=>({id:crypto.randomUUID(),title,kind:workflowRef?'workflow':'manual',
    workflowRef,dependsOn,phase:'production',instructions:'',required:true})
  const ref={definitionId:workflow.id,revision:1}
  const manual=task('审核需求',[])
  const first=task('制作场景',[manual.id],ref)
  const next=task('制作变体',[first.id],ref)
  const title='D03-C Chrome Plan'
  const {id}=await request(root+'/production-plans','POST',{title})
  const plan=root+'/production-plans/'+id
  await request(plan+'/draft','PATCH',{expectedDraftVersion:1,title,brief:{intentText:'Make a scene',fields:{},materialIds:[]},tasks:[manual,first,next]})
  await request(plan+'/brief','POST',{expectedDraftVersion:2})
  await request(plan+'/revisions','POST',{expectedDraftVersion:3})
  const path=plan+'/revisions/1/batches'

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
    await waitFor("!!document.querySelector('[aria-label=制作批次] fieldset')")
  }
  const batchText=text=>waitFor(`document.querySelector('[aria-label=批次记录]')?.textContent.includes(${JSON.stringify(text)})`)
  await open()
  await evaluate("[...document.querySelectorAll('[aria-label=制作批次] fieldset label')].find(el=>el.textContent==='制作变体').querySelector('input').click()")
  await click('补选前置任务')
  await click('预检批次')
  await waitFor("document.querySelector('[aria-label=确认批次]')?.textContent.includes('2 个 Workflow Run')")
  await shot('d03-c-preflight')
  await click('确认启动批次')
  await click('暂停批次')
  await batchText('批次 · 已暂停')
  await click('确认人工任务完成')
  const before=(await request(path)).batches[0]
  assert.ok(before.items.every(item=>!item.executionId))
  await click('恢复批次')
  await batchText('查看批次 Run')
  await click('取消批次')
  await batchText('批次 · 已取消')
  const after=(await request(path)).batches[0]
  assert.equal(after.items[1].state,'succeeded')
  assert.equal(after.items[2].executionId,null)
  await open()
  await batchText('批次 · 已取消')
  await click('查看批次 Run')
  await click('查看已有 Output')
  await click('text · 1')
  await batchText('Batch Output')
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  assert.equal(await evaluate("(()=>{const el=document.querySelector('.production-plans');return el.scrollWidth<=el.clientWidth+1})()"),true)
  await evaluate("document.querySelector('[aria-label=批次记录]').scrollIntoView()")
  await shot('d03-c-history-390')
  console.log('PASS D03-C Chrome dependency selection, preflight, pause, resume, cancel without stopping Run, Output and reload at 390px')
}
