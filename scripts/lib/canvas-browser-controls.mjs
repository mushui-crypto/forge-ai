import assert from 'node:assert/strict'

export const textToolSelector = 'button[aria-label="添加画布文本"]'
export const canvasFileInputSelector = 'input[aria-label="导入图片文件"]'

export async function openCanvasFilePicker({call,evaluate,until,onEvent}){
  await until(`!!document.querySelector(${JSON.stringify(canvasFileInputSelector)})`)
  await call('Page.enable')
  await call('Page.setInterceptFileChooserDialog',{enabled:true})
  let chooser
  const unsubscribe=onEvent?.('Page.fileChooserOpened',event=>{chooser=event})
  if(!onEvent)await evaluate(`(() => {
    window.canvasFilePickerOpened=false
    document.querySelector(${JSON.stringify(canvasFileInputSelector)})
      .addEventListener('click',()=>{window.canvasFilePickerOpened=true},{once:true})
  })()`)
  const trigger=`[...document.querySelectorAll('.canvas-topbar button')].find(button=>button.textContent.trim()==='文件')`
  const importItem=`[...document.querySelectorAll('.canvas-file-menu [role="menuitem"]:not([data-disabled])')].find(item=>item.textContent.trim()==='导入')`
  async function press(expression){
    const point=await until(`(()=>{
      const item=${expression}
      if(!item||!item.getClientRects().length)return null
      item.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
      const rect=item.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2
      return item.contains(document.elementFromPoint(x,y))?{x,y}:null
    })()`)
    await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1})
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1})
  }
  try{
    if(!await evaluate(`${trigger}?.getAttribute('aria-expanded')==='true'`))await press(trigger)
    await press(importItem)
    if(onEvent){
      // The event confirms Chrome opened the chooser off the real pointer click.
      for(let attempt=0;attempt<80&&!chooser;attempt++)await new Promise(resolve=>setTimeout(resolve,25))
      assert.ok(chooser?.backendNodeId,'Chrome file chooser event was not emitted')
    }else await until('window.canvasFilePickerOpened')
    await until(`!document.querySelector('.canvas-file-menu [role="menuitem"]')`)
    return chooser
  }finally{unsubscribe?.()}
}

const blankCanvasPoint=(until,x,y)=>until(`(()=>{
  const board=document.querySelector('.canvas-stage-scroll'),r=board.getBoundingClientRect()
  const blocked='.canvas-object,.canvas-layer-label,.canvas-selection-toolbar,.connection-anchor'
  for(const [left,top] of [[${x},${y}],[390,110],[390,280],[260,430],[535,105]]){
    const x=r.left+left,y=r.top+top,hit=document.elementFromPoint(x,y)
    if(x+170<r.right&&y+65<r.bottom&&board.contains(hit)&&!hit.closest(blocked))return {x,y}
  }
  return null
})()`)

// The toolbar selects a tool. Dragging on the canvas creates the text editor.
export async function drawCanvasText({call,evaluate,until},text,{x=395,y=195}={}){
  assert.ok(await evaluate(`document.querySelector(${JSON.stringify(textToolSelector)})?.getAttribute('aria-pressed')==='false'`))
  await evaluate(`document.querySelector(${JSON.stringify(textToolSelector)}).click()`)
  await until(`document.querySelector(${JSON.stringify(textToolSelector)})?.getAttribute('aria-pressed')==='true'`)
  const point=await blankCanvasPoint(until,x,y)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1})
  const end={x:point.x+170,y:point.y+65}
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...end,button:'left',buttons:1})
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1})
  await until(`document.activeElement?.matches('textarea[aria-label="输入新图层文本"]')`)
  await call('Input.insertText',{text})
  await evaluate('document.activeElement.blur()')
  await until(`[...document.querySelectorAll('[data-canvas-object-id]:not([data-canvas-object-id^="draft:"]) .canvas-text-edit')].some(e=>e.innerText===${JSON.stringify(text)})`)
}

export async function canvasHistoryCommand({call,evaluate,until},label){
  const point=await blankCanvasPoint(until,370,110)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'right',buttons:2,clickCount:1})
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'right',clickCount:1})
  const item=`[...document.querySelectorAll('.canvas-context-menu [role="menuitem"]:not([aria-disabled="true"])')].find(e=>e.innerText.trim()===${JSON.stringify(label)})`
  await until(`!!${item}`)
  await evaluate(`${item}.click()`)
  await until(`!document.querySelector('.canvas-context-menu')`)
}
