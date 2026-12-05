import assert from 'node:assert/strict'
import test from 'node:test'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'

// Install before the API client captures fetch. Keep the production router, both
// persistence queues, node hook, canvas view and binding effects mounted.
function installFixture(){
  const baseFetch=window.fetch.bind(window)
  document.cookie='forge_csrf=fixture; path=/'
  const probe=window.probe={reads:[],writes:[]}
  const projects=['first','second'].map(id=>({id,name:id,role:'owner',revision:1,updatedAt:'2026-01-01'}))
  const canvases=new Map()
  function getCanvas(id,projectId){
    if(!canvases.has(id)){
      const binding={workflowDefinitionId:'workflow',definitionRevision:1,nodeId:'text',bindingVersion:1}
      const object={id:'note',kind:'text',projectId,documentId:id,revision:1,references:[],content:{workflowBinding:binding},
        position:{x:10,y:10},size:{width:180,height:100},source:{kind:'manual'}}
      canvases.set(id,{document:{id,projectId,revision:3,objectIds:['note'],createdAt:'',updatedAt:''},objects:[object]})
    }
    return canvases.get(id)
  }
  window.fetch=async(url,options)=>{
    const path=new URL(url,location.href).pathname
    if(!path.startsWith('/api/v1/'))return baseFetch(url,options)
    const method=options?.method??'GET'
    const parts=path.split('/'),id=parts.at(-1)
    let data={items:[],runs:[],plans:[],nodes:[],edges:[],executions:[],definitions:[],bindings:[],manifests:[],models:{},conversations:[],drafts:[]}
    if(path.endsWith('/auth/me'))data={user:{id:'actor',displayName:'Fixture'}}
    else if(id==='projects')data={projects}
    else if(parts.at(-2)==='canvas-drafts'||parts.at(-2)==='canvases'){
      data=getCanvas(id,parts.at(-2)==='canvas-drafts'?id:parts[4])
      if(method==='PATCH'){
        const body=JSON.parse(options.body)
        probe.writes.push({path,revision:body.expectedRevision})
        await new Promise(resolve=>{probe.releaseWrite=resolve})
        data.objects=body.upsert
        data.document.revision++
      }else if(probe.holdRead===id){
        delete probe.holdRead
        const ok=await new Promise(resolve=>{probe.releaseRead=resolve})
        if(ok==='advance')data.document.revision++
        if(!ok)return Response.json({data:null,meta:{},error:{code:'READ_FAILED',message:'fixture read failed'}},{status:500})
      }
    }else if(id==='workflow-bindings'&&new Error().stack.includes('/useServerCanvasController.ts')){
      // The execution panel independently reads this URL when canvasSaved changes.
      probe.reads.push(parts.at(-2))
    }
    return Response.json({data,meta:{},error:null})
  }
  probe.navigate=query=>{
    history.pushState(null,'','/?'+query)
    dispatchEvent(new PopStateEvent('popstate'))
  }
  probe.settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
}

test('Workflow edit admission and binding refresh through both canvas routes',async t=>{
  // Observe actual callbacks passed to the canvas view. A retained callback lets
  // us reproduce events from an earlier render while a write is still pending.
  const server=await createServer({server:{host:'127.0.0.1',port:0},plugins:[{
    name:'observe-workflow-consumer',enforce:'pre',transform(code,id){
      if(!id.endsWith('/CanvasWorkspace.tsx'))return
      const anchor=/const\s+\[textImageId,\s*setTextImageId\]/
      assert.ok(anchor.test(code))
      return code.replace(anchor,' window.probe.view={canvas,server};\n$&')
    },
  }]})
  t.after(()=>server.close())
  await server.listen()
  const chrome=await openChrome()
  t.after(()=>chrome.close())
  const {evaluate,wait}=chrome
  await chrome.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+installFixture+')()'})
  const app=server.resolvedUrls.local[0]
  for(const direct of [true,false]){
    await t.test(direct?'DirectCanvas':'CloudCanvas',async()=>{
      const route=(id,project)=>direct?'view=canvas&draft='+id:'view=canvas&project='+project+'&canvas='+id
      const first=direct?'draft-a':'canvas-a',second=direct?'draft-b':'canvas-b'
      await chrome.navigate(app+'?'+route(first,'first'))
      await wait('probe.view?.server.workflowNodes && probe.reads.length>0','mounted canvas')
      await evaluate('probe.settle()')
      assert.equal(await evaluate('probe.view.server.workflowNodes.prepare()'),3)
      await evaluate(`window.oldPrepare=probe.view.server.workflowNodes.prepare
        probe.view.canvas.persist(probe.view.canvas.objects.map(item=>({...item,x:20})))`)
      await wait('Boolean(probe.releaseWrite)','held PATCH')
      assert.equal(await evaluate('oldPrepare().catch(e=>e.message)'),'请先等待画布保存。')
      assert.deepEqual(await evaluate('probe.writes'),[{path:'/api/v1/projects/'+(direct?first:'first')+'/canvases/'+first,revision:3}])
      await evaluate('probe.releaseWrite()')
      await wait('probe.view.canvas.document.revision===4 && !probe.view.canvas.isSavePending()','committed revision')
      assert.equal(await evaluate('oldPrepare()'),3)
      assert.equal(await evaluate('probe.view.server.workflowNodes.prepare()'),4)
      await evaluate('probe.settle()')
      const count=id=>evaluate('probe.reads.filter(id=>id==='+JSON.stringify(id)+').length')
      async function hold(){
        await evaluate(`probe.holdRead=${JSON.stringify(first)}
          delete probe.releaseRead
          probe.refresh=probe.view.server.workflowNodes.refresh({canvasRevision:probe.view.canvas.document.revision+1}).then(()=>'ok',e=>e.message)
          void 0`)
        await wait('Boolean(probe.releaseRead)','held canvas GET')
      }
      const before=await count(first)
      for(const [result,increment] of [[true,1],['advance',2]]){
        await hold()
        assert.equal(await count(first),before+increment-1)
        await evaluate('probe.releaseRead('+JSON.stringify(result)+');probe.refresh')
        await wait('probe.reads.length>='+String(before+increment),'binding refresh')
        await evaluate('probe.settle()')
        assert.equal(await count(first),before+increment)
      }
      await hold()
      const result=await evaluate('probe.releaseRead(false);probe.refresh')
      assert.equal(result,direct?'fixture read failed':'ok')
      await evaluate('probe.settle()')
      assert.equal(await count(first),before+2)
      if(!direct){
        assert.equal(await evaluate('probe.view.canvas.saveState'),'Error')
        assert.equal(await evaluate('probe.view.canvas.discardChanges()'),true)
      }
      await hold()
      await evaluate('probe.navigate('+JSON.stringify(route(second,'second'))+')')
      await wait('probe.view?.canvas.document.id==='+JSON.stringify(second)+' && probe.reads.includes('+JSON.stringify(second)+')','new canvas mounted')
      await evaluate('probe.settle()')
      const previous=await count(first),current=await count(second)
      await evaluate('probe.releaseRead(true);probe.refresh')
      await evaluate('probe.settle()')
      assert.deepEqual([await count(first),await count(second)],[previous,current])
      assert.equal(await evaluate('probe.view.server.workflowNodes.prepare()'),3)
      assert.equal(await evaluate('probe.view.canvas.document.id'),second)
    })
  }
})
