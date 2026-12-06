import assert from 'node:assert/strict'
import {openTextWorkflowEditor, saveTextWorkflowEditor} from './workflow-fixture-chrome.mjs'

const size = (browser,width,height) => browser.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})

export async function checkComposition(browser,escape) {
  await browser.click('Open level 1')
  await browser.type('[aria-label="Draft"]','中文草稿')
  for (const flags of [{isComposing:true,keyCode:27},{isComposing:false,keyCode:229}]) {
    assert.ok(await browser.evaluate(`(() => {
      const field=document.activeElement
      const key=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,...${JSON.stringify(flags)}})
      field.dispatchEvent(key)
      return key.defaultPrevented && field.isConnected && field.value==='中文草稿'
    })()`))
    assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Level 1 close count"]').value`),'0')
  }
  await checkEscapeOnChildFocus(browser)
  await escape()
  await browser.wait(`!document.querySelector('.forge-modal') && document.querySelector('[aria-label="Level 1 close count"]').value==='1'`,'post-composition Escape closes once')
}

async function checkEscapeOnChildFocus(browser) {
  await browser.evaluate(`document.addEventListener('focusin', function dismissChild(event) {
    if (!event.target.closest('.forge-modal[data-modal-depth="1"]')) return
    document.removeEventListener('focusin',dismissChild,true)
    event.target.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  },true)`)
  await browser.click('Open level 2')
  await browser.wait(`document.querySelectorAll('.forge-modal').length===1 &&
    document.querySelector('[aria-label="Level 2 close count"]')?.value==='1'`,'first child focus Escape closes only level 2 once')
  assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Level 1 close count"]').value`),'0')
  assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Draft"]').value`),'中文草稿')
}

export async function checkLongConfirmation(browser) {
  await size(browser,390,844)
  for (const action of ['取消','Confirm cleanup']) {
    await browser.click('Review cleanup')
    await browser.wait(`!!document.querySelector('.danger-confirmation[aria-describedby]')`,'description associated')
    for (const [entry,atEnd] of [['cleanup-key-1',false],['cleanup-key-90',true]]) {
      await browser.wait(`(() => {
        const modal=document.querySelector('.danger-confirmation')
        const body=modal.querySelector('.forge-modal-body'),bounds=body.getBoundingClientRect()
        const description=document.getElementById(modal.getAttribute('aria-describedby'))
        if (!body.contains(description) || body.scrollHeight<=body.clientHeight) return false
        body.scrollTop=${atEnd?'body.scrollHeight':'0'}
        const text=description.firstChild,start=text.data.indexOf(${JSON.stringify(entry)})
        const range=document.createRange();range.setStart(text,start);range.setEnd(text,start+${entry.length})
        const line=range.getBoundingClientRect()
        return line.top>=bounds.top && line.bottom<=bounds.bottom &&
          [...modal.querySelectorAll('footer button')].every(button=>{
            const r=button.getBoundingClientRect()
            return r.top>=0 && r.bottom<=innerHeight && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
          })
      })()`,entry+' readable with both actions reachable')
    }
    await browser.click(action,'.danger-confirmation footer button')
    await browser.wait('!document.querySelector(".danger-confirmation")','cleanup confirmation dismissed')
  }
  assert.ok(await browser.evaluate(`[...document.querySelectorAll('output')].some(el=>el.value==='Cleanup confirmed')`))
}

export async function checkOutputReader(browser,escape) {
  const bounds = () => browser.evaluate(`(() => {
    const r=document.querySelector('.artifact-reader').getBoundingClientRect()
    return [r.left,r.top,r.right,r.bottom]
  })()`)
  for (const [width,height] of [[1280,800],[390,844]]) {
    await size(browser,width,height)
    await browser.click('Read output')
    await browser.wait('document.querySelectorAll(".artifact-toc button").length===2','output headings scanned')
    const normal=await bounds()
    assert.ok(normal[0]>0 && normal[1]>0 && normal[2]<width && normal[3]<height)
    await browser.click('全屏','.artifact-toolbar button')
    assert.deepEqual(await bounds(),[0,0,width,height])
    await browser.click('退出全屏','.artifact-toolbar button')
    assert.deepEqual(await bounds(),normal)
    await browser.click('全屏','.artifact-toolbar button')
    await browser.evaluate(`window.previousHeadings=[...document.querySelectorAll('.artifact-reader-body :is(h1,h2)')].map(el=>new WeakRef(el)); true`)
    await escape()
    await browser.wait(`!document.querySelector('.artifact-reader') && document.activeElement.getAttribute('aria-label')==='预览Fixture output'`,'reader dismissed and focus restored')
    await browser.click('Update output')
    await browser.call('HeapProfiler.collectGarbage')
    assert.ok(await browser.evaluate('window.previousHeadings.length===2 && window.previousHeadings.every(ref=>!ref.deref())'),'closed Output row released detached headings')
    await browser.click('Read output')
    const version=width===1280?2:3
    const headings=await browser.wait(`(() => {
      const titles=[...document.querySelectorAll('.artifact-toc button')].map(el=>el.textContent)
      return titles.length===2 && titles
    })()`,'reopened reader headings')
    assert.deepEqual(headings,[`Heading ${version}A`,`Heading ${version}B`])
    assert.deepEqual(await bounds(),normal)
    await escape()
  }
  await size(browser,1280,800)
}

export async function checkIteration(browser,escape) {
  await openTextWorkflowEditor(browser)
  await saveTextWorkflowEditor(browser,'Modal browser fixture')
  await browser.activate('生成','.canvas-managed-output button[aria-label="生成"]')
  await browser.activate('查看结果历史','.canvas-managed-output button[aria-label="查看结果历史"]')
  await browser.click('迭代版本','.canvas-output-history-entry button')
  await browser.wait('document.querySelector(".canvas-output-continue-dialog")?.dataset.modalDepth==="1"','iteration dialog')
  for (const [width,height] of [[1280,800],[390,844]]) {
    await size(browser,width,height)
    assert.ok(await browser.evaluate(`(() => {
      const comparison=document.querySelector('.canvas-iteration-comparison').getBoundingClientRect()
      const editor=document.querySelector('.canvas-iteration-composer').getBoundingClientRect()
      return ${width>900?'comparison.right<=editor.left+1 && Math.abs(comparison.top-editor.top)<2':'comparison.bottom<=editor.top+1 && Math.abs(comparison.left-editor.left)<2'}
    })()`),'comparison/editor layout at '+width)
  }
  await browser.type('.canvas-iteration-composer textarea','Adjust this result')
  assert.ok(await browser.evaluate(`(() => {
    const button=document.querySelector('button[aria-label="生成迭代版本"]')
    button.scrollIntoView({block:'center'})
    const r=button.getBoundingClientRect()
    return !button.disabled && r.bottom<=innerHeight && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
  })()`),'mobile Generate reachable')
  await browser.clickSelector('.canvas-iteration-pane .output-card-preview')
  for (const [depth,panel] of [[2,'artifact-reader'],[1,'canvas-output-continue-dialog'],[0,'canvas-output-history-dialog']]) {
    await browser.wait(`document.querySelectorAll('.forge-modal').length===${depth+1} && !!document.activeElement.closest('.${panel}[data-modal-depth="${depth}"]')`,panel)
    await escape()
  }
  await browser.wait('!document.querySelector(".forge-modal")','all three levels closed in order')
  await size(browser,1280,800)
}

export async function checkRunOutputCard(browser,escape,origin,projectId) {
  await browser.navigate(origin+'/?view=workflows&project='+encodeURIComponent(projectId))
  await browser.clickSelector('button.workflow-list-entry')
  await browser.wait('!!document.querySelector(".workflow-run-table .output-card-excerpt")','committed result in the execution list')
  await browser.click('查看详情','.workflow-run-table .workflow-record-open')
  const parent='.workflow-run-dialog[data-modal-depth="0"]'
  await browser.clickSelector(parent+' tbody input[type=checkbox]:not(:disabled)')
  await browser.click('加入 Output 卡片',parent+' button')
  await browser.wait(`!!document.activeElement.closest('.output-card-dialog[data-modal-depth="1"]')`,'Output card dialog focused inside Run Detail')
  assert.ok(await browser.evaluate(`Number(getComputedStyle(document.querySelector('.forge-modal-overlay[data-modal-depth="1"]')).zIndex)>
    Number(getComputedStyle(document.querySelector('${parent}')).zIndex)`))
  await escape()
  await browser.wait(`document.querySelectorAll('.forge-modal').length===1 && document.activeElement.closest('${parent}') &&
    document.activeElement.textContent==='加入 Output 卡片'`,'Escape restores the Add to Output card button in Run Detail')
  await browser.click('加入 Output 卡片',parent+' button')
  await browser.type('.output-card-asset-form input','Run detail fixture')
  await browser.click('添加到草稿','.output-card-dialog footer button')
  await browser.wait(`new URLSearchParams(location.search).get('view')==='output' &&
    document.querySelector('[aria-label="选择 Output 卡片"]')?.textContent==='Run detail fixture' &&
    !!document.querySelector('.output-card-content .output-card-preview')`,'saved card selected with its step output')
}

export async function checkProjectDeletion(browser,origin,projectId) {
  await browser.navigate(origin+'/?view=overview&project='+encodeURIComponent(projectId))
  await browser.click('编辑','.server-project-management button')
  assert.equal(await browser.evaluate('!!document.querySelector(".server-project-editor-delete")'),false,'project editor must not contain deletion')
  await browser.click('取消','.server-project-editor footer button')
  await browser.clickSelector('button[aria-label="项目操作"]')
  await browser.click('删除项目','[role=menuitem]')
  await browser.wait('document.activeElement.textContent==="取消"','safe default focus')
  await browser.click('取消','.danger-confirmation footer button')
  await browser.wait("document.activeElement.getAttribute('aria-label')==='返回项目列表'",'cancel restores connected fallback after menu closes')
  await browser.clickSelector('button[aria-label="项目操作"]')
  await browser.click('删除项目','[role=menuitem]')
  await browser.click('永久删除','.danger-confirmation footer button')
  await browser.wait(`!document.querySelector('.server-project-editor,.danger-confirmation') && document.activeElement.getAttribute('aria-label')==='返回项目列表'`,'successful deletion restores project list control')
}

// Only the fixture image bytes are local. Canvas reads, writes and the inspector use their normal entry points.
export async function checkImageFill(browser,pool,materialId,projectId,canvasId) {
  const uri='forge-material:///'+materialId
  const material={id:materialId,uri,mediaType:'image/png',mock:false}
  await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,payload) VALUES($1,$2,$1,$3,$4)',
    [materialId,projectId,uri,{materialId,projectId,uri,mediaType:material.mediaType,storageState:'verified'}])
  const path='/api/v1/projects/'+projectId+'/canvases/'+canvasId
  const {id,revision}=await browser.evaluate(`(async()=>{
    const {apiClient}=await import('/src/api/client.ts')
    const path=${JSON.stringify(path)}, {document:canvas}=await apiClient.get(path), id=crypto.randomUUID()
    const object={id,projectId:canvas.projectId,documentId:canvas.id,kind:'image',position:{x:50,y:50},size:{width:180,height:180},
      content:{name:'Fill fixture',material:${JSON.stringify(material)}},references:[],source:{kind:'manual'}}
    const result=await apiClient.patch(path,{expectedRevision:canvas.revision,upsert:[object],deleteIds:[]})
    return {id,revision:result.document.revision}
  })()`)
  await browser.call('Page.reload')
  const layer='[data-canvas-object-id="'+id+'"]'
  await browser.wait(`document.querySelector('${layer} img')?.naturalWidth>0`,'Canvas image decoded')
  await browser.activate('Select image',layer)
  // The canvas workspace persists the inspector state across reloads. Reopen it
  // before addressing its tabs so a previous closed-panel state cannot make the
  // selector wait on a button that is not mounted in the viewport.
  if (!await browser.evaluate('document.querySelector(".canvas-inspector-tabs")?.getClientRects().length')) {
    await browser.clickSelector('button[title="展开属性"]')
  }
  await browser.wait('document.querySelector(".canvas-inspector-tabs")?.getClientRects().length','Canvas inspector')
  if (!await browser.evaluate('!!document.querySelector(\'button[aria-label="图片填充方式"]\')')) {
    await browser.activate('属性','.canvas-inspector-tabs button')
  }
  await browser.wait('!!document.querySelector(\'button[aria-label="图片填充方式"]\')','Image properties')
  await browser.clickSelector('button[aria-label="图片填充方式"]')
  await browser.clickSelector('[aria-label="填充方式"]')
  assert.ok(await browser.evaluate(`(() => {
    const preview=document.querySelector('.canvas-fill-preview').getBoundingClientRect()
    const option=[...document.querySelectorAll('[role=option]')].find(el=>el.textContent==='适应')
    const r=option.getBoundingClientRect()
    const x=(Math.max(r.left,preview.left)+Math.min(r.right,preview.right))/2
    const y=(Math.max(r.top,preview.top)+Math.min(r.bottom,preview.bottom))/2
    return x>preview.left && x<preview.right && y>preview.top && y<preview.bottom && option.contains(document.elementFromPoint(x,y))
  })()`),'overlapping image-fill option is in front of the preview')
  await browser.click('适应','[role=option]')
  await browser.wait(`document.querySelector('.canvas-fill-preview img')?.style.objectFit==='contain'`,'updated fill preview')
  await browser.wait(`fetch(${JSON.stringify(path)}).then(r=>r.json()).then(({data})=>data.document.revision>${revision} && data.objects.find(el=>el.id===${JSON.stringify(id)})?.content.imageFillMode==='fit')`,'image fill mode persisted')
  await browser.clickSelector('[aria-label="关闭图片填充"]')
}
