import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

// Install before the API client captures fetch so a response can be held after PostgreSQL commits.
function instrument(path,objectId){
  const fetch=window.fetch.bind(window)
  const probe=window.historyProbe={patches:[],delay:0,keys:[]}
  window.fetch=async(url,options)=>{
    if(new URL(url,location.href).pathname!==path)return fetch(url,options)
    const unavailable=()=>Response.json({data:null,meta:{},error:{code:'UNAVAILABLE',message:'fixture unavailable',retryable:true}},{status:503})
    if(options?.method!=='PATCH'){
      if(probe.failRead){probe.failRead=false;return unavailable()}
      return fetch(url,options)
    }
    const body=JSON.parse(options.body)
    const patch={revision:body.expectedRevision,body,key:new Headers(options.headers).get('idempotency-key'),finished:false}
    probe.patches.push(patch)
    const fail=probe.failNext,hold=probe.holdNext
    probe.failNext=false
    probe.holdNext=false
    const response=fail?unavailable():await fetch(url,options)
    patch.status=response.status
    if(hold)await new Promise(resolve=>{probe.continuePatch=()=>{delete probe.continuePatch;resolve()}})
    if(probe.delay)await new Promise(resolve=>setTimeout(resolve,probe.delay))
    patch.finished=true
    return response
  }
  addEventListener('pointerup',event=>{probe.release=event.timeStamp},true)
  addEventListener('keydown',event=>{
    if(!(event.metaKey||event.ctrlKey)||!['z','y'].includes(event.key.toLowerCase()))return
    const entry={at:event.timeStamp,state:document.querySelector('.canvas-workspace').dataset.saveState,
      undo:!document.querySelector('.canvas-topbar [aria-label="撤销"]').disabled,
      redo:!document.querySelector('.canvas-topbar [aria-label="重做"]').disabled,
      replace:!document.querySelector('.canvas-topbar [aria-label="替换图片"]').disabled,
      pending:probe.patches.some(p=>!p.finished)}
    probe.keys.push(entry)
    const selector=`[data-canvas-object-id="${objectId}"]`
    const current=document.querySelector(selector)
    if(!current)return
    const before=current.style.left
    const observer=new MutationObserver(()=>{
      const left=document.querySelector(selector)?.style.left
      if(!left||left===before)return
      entry.left=left
      entry.latency=performance.now()-entry.at
      observer.disconnect()
    })
    observer.observe(document.querySelector('.canvas-workspace'),{subtree:true,attributes:true,attributeFilter:['style'],childList:true})
  },true)
}

export async function instantCanvasHistory({call,run,wait,key,mouse,path,id,api,open,reload,errors,dialogs,until,button}){
  const {identifier}=await call('Page.addScriptToEvaluateOnNewDocument',{source:`(${instrument})(${JSON.stringify(path)},${JSON.stringify(id)})`})
  const layer=`[data-canvas-object-id="${id}"]`
  const mod=process.platform==='darwin'?4:2
  const saved=()=>wait(()=>document.querySelector('.canvas-workspace')?.dataset.saveState==='Saved','canvas saved')
  const start=ms=>run(ms=>{historyProbe.delay=ms;historyProbe.patches=[];historyProbe.keys=[]},ms)
  const select=()=>run(s=>{document.querySelector(s).click();document.querySelector('.canvas-stage-scroll').focus()},layer)
  const left=()=>run(s=>document.querySelector(s).style.left,layer)
  const checkPosition=async expected=>{
    const {left,latency}=await run(()=>historyProbe.keys.at(-1))
    assert.equal(left,expected)
    assert.equal(await run(s=>document.querySelector(s).style.left,layer),expected)
    assert.ok(latency>=0&&latency<100,'key to observed position '+latency+'ms')
    return latency
  }
  const checks=async count=>{
    await saved()
    const patches=await run(()=>historyProbe.patches)
    assert.equal(patches.length,count,JSON.stringify(patches))
    assert.ok(patches.every((p,i)=>p.finished&&p.status===200&&(!i||patches[i-1].revision+1===p.revision)),JSON.stringify(patches))
    return patches.map(p=>p.revision)
  }
  await open()
  await saved()
  const errorsBefore=errors.length
  await select()
  assert.equal(await run(()=>document.querySelector('.canvas-topbar [aria-label="替换图片"]').disabled),false)
  await key('2','Digit2',8)
  await run(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
  const initial=await left()
  await run(()=>document.querySelector('.canvas-agent-tab > button').click())
  await wait(()=>document.querySelector('#canvas-inspector')?.dataset.panel==='agent','Agent conversation open')
  await run(async()=>{
    await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
  })
  await start(700)
  const point=await run(s=>{
    const layer=document.querySelector(s)
    const r=layer.getBoundingClientRect()
    const x=r.x+r.width*.4,y=r.y+r.height*.55
    if(!layer.contains(document.elementFromPoint(x,y)))throw Error('Drag point outside the visible layer: '+JSON.stringify({x,y,hit:document.elementFromPoint(x,y)?.className}))
    return {x,y}
  },layer)
  await mouse('mousePressed',point)
  const end={x:point.x+30,y:point.y+12}
  await mouse('mouseMoved',end)
  const moved=await left()
  assert.notEqual(moved,initial)
  await Promise.all([mouse('mouseReleased',end),key('z','KeyZ',mod)])
  const undoMs=await checkPosition(initial)
  await key('Z','KeyZ',mod|8)
  const redoMs=await checkPosition(moved)
  const {release,keys}=await run(()=>historyProbe)
  assert.equal(keys.length,2)
  assert.deepEqual(keys.map(k=>[k.state,k.pending,k.undo,k.redo]),[['Saving',true,true,false],['Saving',true,false,true]])
  assert.equal(keys[0].replace,false)
  const dispatchMs=keys[0].at-release
  assert.ok(dispatchMs>=0&&dispatchMs<50,'pointerup to Undo '+dispatchMs+'ms')
  assert.equal(await run(()=>document.querySelector('#canvas-inspector').dataset.panel),'agent')
  const noOp=await checks(1)
  const final=(await api(path)).data.objects.find(o=>o.id===id).position
  await reload()
  await saved()
  assert.equal(await left(),moved)
  assert.equal(parseFloat(moved),final.x+50)
  assert.equal(await run(s=>parseFloat(document.querySelector(s).style.top),layer),final.y+68)
  console.log('PASS 700ms drag/undo/redo',JSON.stringify({dispatchMs,undoMs,redoMs,expectedRevisions:noOp,position:final}))

  await start(600)
  await select()
  await key('ArrowRight','ArrowRight')
  await key('z','KeyZ',mod)
  assert.equal(await left(),moved)
  assert.equal(await run(()=>historyProbe.keys[0].pending),true)
  const two=await checks(2)
  assert.deepEqual((await api(path)).data.objects.find(o=>o.id===id).position,final)
  console.log('PASS 600ms edit/undo',JSON.stringify({expectedRevisions:two,position:final}))

  await start(600)
  await select()
  for(let i=0;i<3;i++)await key('ArrowRight','ArrowRight')
  for(let i=0;i<2;i++)await key('z','KeyZ',mod)
  assert.equal(parseFloat(await left()),parseFloat(moved)+1)
  assert.equal(await run(()=>historyProbe.keys.every(k=>k.pending)),true)
  const burst=await checks(1)
  assert.equal((await api(path)).data.objects.find(o=>o.id===id).position.x,final.x+1)
  console.log('PASS three edits/two undos',JSON.stringify({expectedRevisions:burst}))

  await select()
  await key('c','KeyC',mod)
  await key('v','KeyV',mod)
  await saved()
  await key('a','KeyA',mod)
  await start(600)
  await key('g','KeyG',mod)
  await key('z','KeyZ',mod)
  assert.equal(await run(()=>document.querySelectorAll('[data-canvas-object-id]').length),2)
  await key('y','KeyY',2)
  const ids=await run(()=>[...document.querySelectorAll('[data-layer-id]')].map(e=>e.dataset.layerId))
  assert.equal(ids.length,3)
  assert.ok(ids.every(value=>!value.startsWith('draft:')))
  assert.equal(await run(()=>historyProbe.keys.every(k=>k.pending)),true)
  await checks(1)
  const grouped=(await api(path)).data
  const parentId=grouped.objects.find(o=>o.content.container==='group').id
  assert.ok(ids.includes(parentId))
  assert.ok(grouped.objects.filter(o=>o.id!==parentId).every(o=>o.content.parentId===parentId))
  assert.deepEqual(new Set(grouped.document.objectIds),new Set(ids))
  await key('z','KeyZ',mod)
  await saved()
  assert.equal((await api(path)).data.document.objectIds.length,2)
  await key('z','KeyZ',mod)
  await saved()
  assert.deepEqual((await api(path)).data.document.objectIds,[id])
  assert.deepEqual(errors.slice(errorsBefore),[])
  console.log('PASS draft group undo/redo in flight; unique persisted parent and child; 0 browser errors')

  const read=async()=>(await api(path)).data
  const geometry=async()=>{const object=(await read()).objects.find(o=>o.id===id);return {...object.position,...object.size}}
  const ui=()=>run(s=>{
    const {left,top,width,height}=document.querySelector(s).style
    return {x:parseFloat(left)-50,y:parseFloat(top)-68,width:parseFloat(width),height:parseFloat(height)}
  },layer)
  const assertGeometry=(actual,expected)=>{
    for(const key of ['x','y','width','height'])assert.ok(Math.abs(actual[key]-expected[key])<.001,
      key+' exceeds CSS serialization precision: '+JSON.stringify({actual,expected}))
  }
  const configure=flags=>run(flags=>{Object.assign(historyProbe,flags)},flags)
  const held=()=>wait(()=>!!historyProbe.continuePatch,'PATCH response paused')
  const releasePatch=()=>run(()=>historyProbe.continuePatch())
  const arrow=()=>key('ArrowRight','ArrowRight')
  const undo=()=>key('z','KeyZ',mod)
  const redo=()=>key('Z','KeyZ',mod|8)
  const dirty=()=>run(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))
  const error=()=>wait(()=>document.querySelector('.canvas-workspace')?.dataset.saveState==='Error','save failed')
  await start(0)
  for(const resize of [false,true]){
    await select();await arrow();await saved()
    await configure({holdNext:true});await undo();await held()
    await select();await key('2','Digit2',8)
    await run(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const before=await ui()
    const point=await run((s,resize)=>{
      const layer=document.querySelector(s)
      const handle=resize?document.querySelector('.canvas-resize[aria-label^="从右下"]'):layer
      const r=handle.getBoundingClientRect()
      return {x:r.x+r.width*.5,y:r.y+r.height*.5}
    },layer,resize)
    const end={x:point.x+65,y:point.y+24}
    await mouse('mousePressed',point);await mouse('mouseMoved',end)
    const preview=await ui()
    assert.notEqual(preview[resize?'width':'x'],before[resize?'width':'x'])
    await releasePatch();await saved()
    assert.deepEqual(await ui(),preview,'confirmation retains the active gesture')
    await mouse('mouseReleased',end);await saved()
    assertGeometry(await geometry(),preview)
    console.log('PASS acknowledgement during '+(resize?'resize':'drag'),JSON.stringify({before,preview,persisted:await geometry()}))
  }

  await select()
  const origin=await geometry()
  await configure({holdNext:true});await arrow();await held();await undo()
  assert.equal((await geometry()).x,origin.x+1)
  assert.equal((await ui()).x,origin.x)
  assert.equal(await dirty(),true)
  const dialogCount=dialogs.length
  await run(()=>{setTimeout(()=>location.reload(),0)})
  await until(()=>dialogs.length===dialogCount+1,'native beforeunload prompt')
  assert.equal(dialogs.at(-1),'beforeunload')
  assert.equal((await ui()).x,origin.x)
  await releasePatch();await saved()
  assert.deepEqual(await geometry(),origin)
  assert.equal(await dirty(),false)
  await reload();await saved()
  assert.equal(dialogs.length,dialogCount+1)
  console.log('PASS cancel native reload while undo queued; clean reload after save',JSON.stringify({queued:origin.x+1,persisted:(await geometry()).x,dialogs:1}))

  // The failed undo and a subsequently queued local edit must both survive the failure.
  await select();await configure({holdNext:true});await arrow();await held();await undo()
  await configure({failNext:true,holdNext:true});await releasePatch();await held()
  await select();await key('ArrowDown','ArrowDown')
  const desired=await ui()
  await releasePatch();await error()
  assert.equal(await dirty(),true)
  assert.equal((await geometry()).x,origin.x+1)
  await configure({failRead:true})
  await button('放弃修改并重新读取')
  await wait(()=>!historyProbe.failRead&&document.querySelector('.canvas-workspace').dataset.saveState==='Error','failed reread settled')
  assert.equal(await dirty(),true)
  assert.deepEqual(await ui(),desired)
  await button('重试保存');await saved()
  const attempts=await run(()=>historyProbe.patches)
  assert.deepEqual(attempts.map(p=>p.status),[200,503,200,200])
  assert.equal(attempts[1].key,attempts[2].key)
  assert.deepEqual(attempts[1].body,attempts[2].body)
  assert.equal(attempts[3].revision,attempts[2].revision+1)
  assertGeometry(await geometry(),desired)
  await undo();await saved()
  assert.deepEqual(await geometry(),origin,'failed reread kept undo history')
  console.log('PASS retry same undo payload/key after failed reread then drain next edit',JSON.stringify({statuses:attempts.map(p=>p.status),revisions:attempts.map(p=>p.revision),desired}))
  await select();await configure({failNext:true});await arrow();await error()
  await button('放弃修改并重新读取');await saved()
  assertGeometry(await ui(),origin)
  assert.equal(await run(()=>document.querySelector('.canvas-topbar [aria-label="撤销"]').disabled),true)

  const base=await read(),bId=randomUUID()
  const b={...base.objects.find(o=>o.id===id),id:bId,kind:'text',position:{x:600,y:170},content:{name:'Result',generationNode:true,text:'draft text'},source:{kind:'manual'}}
  const put=async(object,revision,objectIds)=>{
    const update=await api(path,'PATCH',{expectedRevision:revision,upsert:[object],deleteIds:[],objectIds})
    assert.equal(update.status,200)
    return update.data
  }
  // Persist a stack order different from the repository's ID-sorted rows.
  const order=[id,bId].sort().reverse()
  const created=await put(b,base.document.revision,order)
  await reload();await saved()
  const movedB={...b,position:{...b.position,x:700}}
  const remote=await put(movedB,created.document.revision)
  assert.deepEqual(remote.document.objectIds,order)
  const published={...movedB,content:{...b.content,text:'published text',result:true},source:{kind:'task',taskId:randomUUID(),taskRunId:randomUUID()}}
  const confirmed=await put(published,remote.document.revision)
  assert.deepEqual(confirmed.document.objectIds,order)
  await select();await start(0)
  const results=[]
  for(const [action,expected] of [[arrow,origin.x+1],[undo,origin.x],[redo,origin.x+1]]){
    await action();await saved()
    const snapshot=await read(),other=snapshot.objects.find(o=>o.id===bId)
    assert.equal(snapshot.objects.find(o=>o.id===id).position.x,expected)
    assert.deepEqual(other,confirmed.objects.find(o=>o.id===bId))
    results.push({revision:snapshot.document.revision,a:expected,b:other.position.x,text:other.content.text,source:other.source.kind})
  }
  const requests=await run(()=>historyProbe.patches)
  assert.deepEqual(requests.map(p=>p.status),[409,200,200,200])
  assert.ok(requests.every(p=>p.body.upsert.length===1&&p.body.upsert[0].id===id))
  console.log('PASS 409 retry, undo and redo touch only A',JSON.stringify(results))
  await call('Page.removeScriptToEvaluateOnNewDocument',{identifier})
}
