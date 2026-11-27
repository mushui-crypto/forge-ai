import assert from 'node:assert/strict'
import test from 'node:test'
import {createServer} from 'vite'
import {installDirectorFixture} from './lib/director-browser-fixture.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

const material={id:'generated-material',uri:'forge://generated-material',mediaType:'image/png',mock:false}
function layer(id,name,content,x=0,y=0){
  return {id,projectId:'project',documentId:'canvas',revision:1,kind:content.material?'image':'text',
    position:{x,y},size:{width:180,height:80},content:{name,...content},source:{kind:'manual'},references:[]}
}
const objects=[
  layer('image','顶层图片',{material},360,130),
  // A child may precede its container in canvas stacking order.
  layer('background','Background',{parentId:'group',material},360,260),
  layer('group','游戏界面图层',{container:'group'}),
  layer('character','Horned armored enemy silhouette',{parentId:'group',material},560,260),
  layer('health','Top-left red health bar',{parentId:'group',material},360,355),
  layer('hud','战斗 HUD',{parentId:'group',container:'group'}),
  layer('label','生命值',{parentId:'hud',text:'HP 100 / 100'},560,355),
]
const depths={image:0,group:0,background:1,character:1,health:1,hud:1,label:2}
const row=id=>`[data-layer-id="${id}"]`
const names=id=>row(id)+' .canvas-layer-item'
const q=selector=>'document.querySelector('+JSON.stringify(selector)+')'

function readGeometry(){
  const list=document.querySelector('.canvas-layers-list')
  return [...list.querySelectorAll('[data-layer-id]')].map(el=>{
    const icon=el.querySelector('.canvas-layer-type-icon svg').getBoundingClientRect()
    const text=el.querySelector('.inline-name-text')
    const buttons=[...el.querySelectorAll('.canvas-layer-actions button')].map(b=>b.getBoundingClientRect())
    return {id:el.dataset.layerId,depth:Number(getComputedStyle(el).getPropertyValue('--layer-depth')),
      indent:parseFloat(getComputedStyle(el.querySelector('.canvas-layer-item')).paddingInlineStart),icon:icon.x,text:text.getBoundingClientRect().x,
      lock:buttons[0].x,eye:buttons[1].x,right:buttons[1].right,listRight:list.getBoundingClientRect().right,
      truncated:text.scrollWidth>text.clientWidth&&getComputedStyle(text).textOverflow==='ellipsis',
      expanded:el.querySelector('.canvas-layer-disclosure')?.ariaExpanded??null}
  })
}

const point=(browser,selector,fraction=.5)=>browser.evaluate(`(()=>{const r=${q(selector)}.getBoundingClientRect();
  return {x:r.x+r.width/2,y:r.y+r.height*${fraction}}})()`)

async function dragLayer(browser,from,to,position){
  const start=await point(browser,names(from)),end=await point(browser,names(to),position==='inside'?.5:.1)
  let data
  const unsubscribe=browser.onEvent('Input.dragIntercepted',event=>{data=event.data})
  await browser.call('Input.setInterceptDrags',{enabled:true})
  try{
    await browser.call('Input.dispatchMouseEvent',{type:'mousePressed',...start,button:'left',buttons:1,clickCount:1})
    await browser.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:start.x+10,y:start.y,button:'left',buttons:1})
    await browser.call('Input.dispatchMouseEvent',{type:'mouseMoved',...end,button:'left',buttons:1})
    await until(()=>data,'native layer drag')
    assert.ok(data.items.some(item=>item.mimeType==='application/x-forge-layer'&&item.data===from))
    for(const type of ['dragEnter','dragOver'])await browser.call('Input.dispatchDragEvent',{type,...end,data})
    const target=q(row(to))
    await browser.wait(`${target}.dataset.layerDrop===${JSON.stringify(position)}`,'drop preview '+position)
    const indicator=await browser.evaluate(`(()=>{const el=${target},line=getComputedStyle(el,'::after');
      return {start:el.getBoundingClientRect().x+parseFloat(line.insetInlineStart),width:line.borderBlockStartWidth,
        icon:el.querySelector('.canvas-layer-type-icon svg').getBoundingClientRect().x}})()`)
    assert.equal(indicator.width,'2px')
    assert.equal(indicator.start,indicator.icon+(position==='inside'?16:0))
    await browser.call('Input.dispatchDragEvent',{type:'drop',...end,data})
    await browser.wait(`!${q('[data-layer-drop]')}`,'drop preview cleared')
  }finally{
    unsubscribe()
    await browser.call('Input.setInterceptDrags',{enabled:false})
    await browser.call('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1})
  }
}

test('canvas layer tree aligns siblings, preserves nested disclosures and previews reparenting',async t=>{
  const vite=await createServer({
    server:{host:'127.0.0.1',port:0,watch:null,hmr:false},
    plugins:[{name:'fixture-favicon',transformIndexHtml:()=>[{tag:'link',attrs:{rel:'icon',href:'data:,'}}]}],
  })
  t.after(()=>vite.close())
  await vite.listen()
  const browser=await openChrome()
  t.after(()=>browser.close())
  const errors=browser.errors
  browser.onEvent('Runtime.consoleAPICalled',event=>{
    if(event.type==='error')errors.push(event.args.map(arg=>arg.value??arg.description).join(' '))
  })
  browser.onEvent('Log.entryAdded',({entry})=>{if(entry.level==='error')errors.push([entry.url,entry.text].join(' '))})
  await browser.call('Log.enable')
  await browser.call('Page.addScriptToEvaluateOnNewDocument',{source:
    `if(!sessionStorage.getItem('fixture-canvas-objects'))sessionStorage.setItem('fixture-canvas-objects',${JSON.stringify(JSON.stringify(objects))})`})
  await installDirectorFixture(browser,null,'done')
  const url=new URL('?view=canvas&project=project&canvas=canvas',vite.resolvedUrls.local[0])
  const readRows=()=>browser.evaluate(`(${readGeometry})()`)
  const listCount=n=>browser.wait(`document.querySelectorAll('[data-layer-id]').length===${n}`,'visible layers '+n)
  const disclosure=id=>row(id)+' .canvas-layer-disclosure'
  async function openLayers(){
    const toggle='button[aria-controls="canvas-layers"]'
    await browser.wait(`!!${q(toggle)}`,'canvas panel controls')
    if(!await browser.evaluate(`!!${q('#canvas-layers')}`))await browser.clickSelector(toggle)
  }
  for(const [width,height,name] of [[1440,900,'desktop'],[768,800,'narrow']]){
    await browser.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
    await browser.navigate(url)
    assert.equal(await browser.evaluate("matchMedia('(max-width:800px)').matches"),width<=800)
    await openLayers()
    await listCount(objects.length)
    await browser.wait(`!!${q(names('image')+' .lucide-image-plus')}`,'image preview loaded')
    const rows=await readRows(),root=rows[0]
    assert.deepEqual(rows.map(r=>r.id),Object.keys(depths))
    for(const r of rows){
      const depth=depths[r.id]
      assert.equal(r.depth,depth,r.id)
      assert.equal(r.indent,20+depth*16,r.id)
      assert.equal(r.icon,root.icon+depth*16,r.id)
      assert.equal(r.text,root.text+depth*16,r.id)
      assert.equal(r.lock,root.lock)
      assert.equal(r.eye,root.eye)
      assert.ok(r.right<=r.listRight)
      assert.equal(r.expanded,['group','hud'].includes(r.id)?'true':null)
    }
    assert.ok(rows.find(r=>r.id==='character').truncated)
    t.diagnostic(`${width}×${height}: icon x = ${[root.icon,rows[2].icon,rows.at(-1).icon]}, actions x = ${root.lock},${root.eye}`)
    await browser.clickSelector(names('image'))
    await browser.wait(`${q('[data-canvas-object-id="image"]')}?.getAttribute('aria-pressed')==='true'`,'canvas object selected')
    await openLayers()
    assert.equal(await browser.evaluate(`${q(names('image'))}.ariaPressed`),'true')
    const closeInspector='button[aria-label="关闭右侧面板"]'
    if(await browser.evaluate(`!!${q(closeInspector)}?.getClientRects().length`))await browser.activate('关闭右侧面板',closeInspector)
    if(process.env.FORGE_LAYER_EVIDENCE_DIR)await browser.capture(name,process.env.FORGE_LAYER_EVIDENCE_DIR,'#canvas-layers')
    await browser.clickSelector(disclosure('hud'))
    await listCount(6)
    await browser.clickSelector(disclosure('group'))
    await listCount(2)
    await browser.activate('展开游戏界面图层',disclosure('group'))
    await listCount(6)
    assert.equal(await browser.evaluate(`${q(disclosure('hud'))}.ariaExpanded`),'false')
    await browser.activate('展开战斗 HUD',disclosure('hud'))
    await listCount(7)
    await dragLayer(browser,'image','group','inside')
    await browser.wait(`${q(row('group'))}.nextElementSibling?.dataset.layerId==='image'`,'first child of group')
    assert.equal((await readRows()).find(r=>r.id==='image').icon,root.icon+16)
    await browser.wait("JSON.parse(sessionStorage.getItem('fixture-canvas-objects')).find(o=>o.id==='image').content.parentId==='group'",'group parent saved')
    await dragLayer(browser,'image','group','before')
    await browser.wait(`${q(row('image'))}.nextElementSibling?.dataset.layerId==='group'`,'restored root order')
    assert.equal((await readRows())[0].icon,root.icon)
    await browser.wait("JSON.parse(sessionStorage.getItem('fixture-canvas-objects')).find(o=>o.id==='image').content.parentId==null",'root parent saved')
    if(width>800){
      const icon=await point(browser,names('character')+' .canvas-layer-type-icon')
      await browser.call('Input.dispatchMouseEvent',{type:'mouseMoved',...icon})
      await browser.wait(`!!${q('[data-canvas-label-id="character"].is-hovered')}`,'hover highlights matching canvas label')
      const transform=await browser.evaluate(`${q('.canvas-world')}.style.transform`)
      for(const clickCount of [1,2])for(const type of ['mousePressed','mouseReleased'])
        await browser.call('Input.dispatchMouseEvent',{type,...icon,button:'left',clickCount})
      await browser.wait(`${q('.canvas-world')}.style.transform!==${JSON.stringify(transform)} && ${q(names('character'))}.ariaPressed==='true'`,'double-click frames layer')
    }
  }
  const character=row('character')
  await browser.clickSelector(character+' [aria-label^="锁定 "]')
  await browser.wait(`!${q(character)}.draggable`,'locked layer cannot be dragged')
  await browser.clickSelector(character+' [aria-label^="解锁 "]')
  await browser.clickSelector(character+' [aria-label^="隐藏 "]')
  await browser.wait(`!${q('[data-canvas-object-id="character"]')}`,'hidden on canvas')
  await browser.clickSelector(character+' [aria-label^="显示 "]')
  await browser.wait(`!!${q('[data-canvas-object-id="character"]')}`,'visible on canvas')
  await browser.evaluate(`${q(names('character'))}.focus()`)
  await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:'F2',code:'F2',windowsVirtualKeyCode:113})
  await browser.wait(`!!${q(character+' input')}`,'sidebar name editor')
  await browser.call('Input.insertText',{text:'重命名角色'})
  await browser.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await browser.wait(`${q(names('character'))}?.textContent==='重命名角色'`,'renamed layer')
  await browser.wait("JSON.parse(sessionStorage.getItem('fixture-canvas-objects')).find(o=>o.id==='character').content.name==='重命名角色'",'rename saved')
  const deepLayers=Array.from({length:15},(_,i)=>layer('deep-'+i,'第 '+i+' 层',{
    ...(i?{parentId:'deep-'+(i-1)}:{}),...(i===14?{text:'叶子'}:{container:i%2?'group':'frame'}),
  }))
  await browser.evaluate(`sessionStorage.setItem('fixture-canvas-objects',${JSON.stringify(JSON.stringify(deepLayers))})`)
  await browser.reload()
  await openLayers()
  await listCount(deepLayers.length)
  for(const scroll of [0,10000]){
    await browser.evaluate(`${q('.canvas-layers-list')}.scrollLeft=${scroll}`)
    const rows=await readRows()
    for(const [i,r] of rows.entries()){
      assert.equal(r.icon,rows[0].icon+i*16)
      assert.equal(r.lock,rows[0].lock)
      assert.equal(r.eye,rows[0].eye)
      assert.ok(r.right<=r.listRight)
    }
  }
  assert.ok(await browser.evaluate(`${q('.canvas-layers-list')}.scrollLeft>0`))
  assert.deepEqual(errors,[])
})
