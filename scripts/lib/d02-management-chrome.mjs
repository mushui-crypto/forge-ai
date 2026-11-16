import assert from 'node:assert/strict'

export async function checkWorkflowManagement({waitFor,evaluate,click,nativeValue,request,root,cdp,shot,openCanvas,canvasId,boundDefinitionId}){
  const open=async()=>{
    const tab="([...document.querySelectorAll('.server-tabbar [role=tab], .canvas-topbar [role=menuitem]')].find(item=>item.textContent.trim()==='Workflow'&&item.getClientRects().length))"
    await waitFor("!!document.querySelector('.canvas-topbar, .server-tabbar')")
    if(await evaluate("!!document.querySelector('.canvas-topbar')")) await click('跳转')
    await waitFor(`!!${tab}`)
    await evaluate(`${tab}.click()`)
    await waitFor("!!document.querySelector('.workflow-management')")
  }
  const select=async(label,option)=>{
    const locate=`[...document.querySelectorAll('.d02-editor label')].find(item=>item.firstChild.textContent===${JSON.stringify(label)})?.querySelector('select')`
    const pick=`[...${locate}?.options??[]].find(item=>item.textContent.includes(${JSON.stringify(option)})&&item.value)`
    await waitFor(`!!${pick}`)
    await evaluate(`(()=>{const el=${locate};el.value=${pick}.value;el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  }
  async function pickWorkflow(name){
    const item=`[...document.querySelectorAll('.d02-index button')].find(item=>item.querySelector('strong').textContent===${JSON.stringify(name)})`
    await waitFor(`!!${item}`)
    await evaluate(`${item}.click()`)
    await waitFor(`document.querySelector('[aria-label="Workflow 详情"] h3')?.textContent===${JSON.stringify(name)}`)
  }

  await open()
  await click('新建 Workflow')
  await nativeValue('.d02-editor>label input','D02 Chrome Workflow')
  await select('节点类型','asset.text@1 · forge-workflow-d2-stub-v1')
  await click('添加节点')
  await nativeValue('[aria-label="节点 1"] input','D02 Chrome Text')
  await select('节点类型','ai.video.generate@1')
  await click('添加节点')
  await select('输出端口','asset.text@1')
  await select('输入端口','ai.video.generate@1')
  await click('连接')
  await click('保存 Definition')
  await waitFor("document.querySelector('.workflow-management [role=status]')?.textContent.includes('已创建')")
  const catalog=await request(root+'/workflows/catalog?q=D02%20Chrome%20Workflow')
  assert.equal(catalog.items.length,1)
  const {id}=catalog.items[0]
  const path=root+'/workflows/definitions/'+id
  const first=await request(path)
  assert.equal(first.revision,1)
  assert.equal(first.nodes.length,2)
  assert.equal(first.edges.length,1)
  assert.equal(first.nodes[0].parameters.text,'D02 Chrome Text')

  await cdp('Page.reload')
  await openCanvas()
  await open()
  await pickWorkflow('D02 Chrome Workflow')
  await click('编辑 Definition')
  await waitFor("!!document.querySelector('[aria-label=\"节点 1\"] input')")
  assert.equal(await evaluate("document.querySelector('[aria-label=\"节点 1\"] input').value"),'D02 Chrome Text')
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Definition 编辑器\"] .d02-rows li').textContent.includes('prompt')"),true)
  await click('断开')
  await waitFor("!!document.querySelector('button[aria-label=\"删除节点 2\"]')")
  await evaluate("document.querySelector('button[aria-label=\"删除节点 2\"]').click()")
  await nativeValue('[aria-label="节点 1"] input','D02 New Revision')
  await click('保存 Definition')
  await waitFor("document.querySelector('.workflow-management [role=status]')?.textContent.includes('Definition 已保存')")
  const second=await request(path)
  assert.equal(second.revision,2)
  assert.equal(second.nodes.length,1)
  assert.equal(second.edges.length,0)
  assert.equal(second.nodes[0].parameters.text,'D02 New Revision')
  assert.deepEqual(await request(path+'?revision=1'),first)

  await click('检查运行条件')
  await waitFor("document.querySelector('.workflow-management')?.textContent.includes('最多派发 0 次模型调用')")
  await click('确认运行')
  await waitFor("document.querySelector('.workflow-management [role=status]')?.textContent.includes('已提交运行')")
  await click('查看 Run')
  await waitFor("document.querySelector('[aria-label=\"Run 只读详情\"]')?.textContent.includes('v2')")
  const runs=await request(root+'/workflows/executions?definitionId='+id)
  assert.equal(runs.items.length,1)
  assert.equal(runs.items[0].definitionRevision,2)
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  assert.equal(await evaluate("(()=>{const el=document.querySelector('.workflow-management');return el.scrollWidth<=el.clientWidth+1})()"),true)
  await shot('d02-management-narrow')
  await cdp('Emulation.clearDeviceMetricsOverride')

  await click('复制')
  await click('创建副本')
  await waitFor("document.querySelector('.workflow-management [role=status]')?.textContent.includes('副本已创建')")
  const copies=await request(root+'/workflows/catalog?q=D02%20Chrome%20Workflow')
  const copy=copies.items.find(item=>item.id!==id)
  assert.ok(copy)
  assert.equal((await request(root+'/workflows/definitions/'+copy.id)).nodes[0].parameters.text,'D02 New Revision')
  assert.equal((await request(root+'/workflows/executions?definitionId='+copy.id)).items.length,0)

  await pickWorkflow('D02 Chrome Workflow')
  await click('归档')
  await click('确认归档')
  await waitFor("document.querySelector('.workflow-management [role=status]')?.textContent.includes('已归档')")
  assert.equal(await evaluate("!!document.querySelector('.d02-filters input[type=checkbox]:checked')"),true)
  assert.equal((await request(root+'/workflows/catalog?archived=true')).items.some(item=>item.id===id),true)
  assert.equal((await request(root+'/workflows/executions?definitionId='+id)).items[0].id,runs.items[0].id)
  await shot('d02-archived-run')

  await evaluate("document.querySelector('.d02-filters input[type=checkbox]').click()")
  await pickWorkflow('D01 Fixture Graph')
  const originalCanvas=await request(root+'/canvases/'+canvasId)
  await click('打开 Canvas')
  await waitFor("!!document.querySelector('.canvas-workspace')")
  assert.deepEqual(await request(root+'/canvases/'+canvasId),originalCanvas)
  assert.ok(boundDefinitionId)
  assert.ok((await request(root+'/workflows/definitions/'+boundDefinitionId+'/canvas-locations?revision=3')).items.some(item=>item.id===canvasId))
  console.log('PASS D02 Chrome graph creation, reload, second Revision, guarded run, 390px layout, copy and archive')
}
